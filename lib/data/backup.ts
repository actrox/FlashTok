import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { db, type FlashTokDB } from "../db";
import { cardContentHash, makeId, sha256Hex } from "../hash";
import { chunkMarkdown, countPlainChars, quoteSupported } from "../markdown";
import {
  BackupEnvelopeSchema,
  GenerationRecordSchema,
  ReviewSchema,
  SourceDocSchema,
  StudyCardSchema,
  type FlashTokBackup,
  type GenerationRecord,
  type ParsedBackup,
  type Review,
  type SourceChunk,
  type SourceDoc,
  type StudyCard,
} from "../schema";

export interface ImportReport {
  mode: "merge" | "replace";
  sourcesAdded: number;
  sourcesSkipped: number;
  cardsAdded: number;
  cardsSkipped: number;
  reviewsAdded: number;
  reviewsSkipped: number;
  generationsAdded: number;
  generationsSkipped: number;
  invalid: ParsedBackup["skipped"];
  problems: string[];
}

/* -------------------------------------------------------------------------- */
/* Export                                                                     */
/* -------------------------------------------------------------------------- */

export async function createBackup(
  database: FlashTokDB = db,
  now = Date.now(),
): Promise<FlashTokBackup> {
  const [sources, cards, reviews, generations] = await Promise.all([
    database.sources.toArray(),
    database.cards.toArray(),
    database.reviews.toArray(),
    database.generations.toArray(),
  ]);
  // Deliberately excludes chunks and the API key. Only these serialisable fields leave.
  return {
    app: "FlashTok",
    schemaVersion: 1,
    exportedAt: new Date(now).toISOString(),
    sources: sources.map((source) => ({
      id: source.id,
      title: source.title,
      content: source.content,
      contentHash: source.contentHash,
      revision: source.revision,
      createdAt: source.createdAt,
      updatedAt: source.updatedAt,
      charCount: source.charCount,
      tags: source.tags,
      ...(source.archived ? { archived: true } : {}),
    })),
    cards: cards.map((card) => ({ ...card })),
    reviews: reviews.map((review) => ({ ...review })),
    generations: generations.map((generation) => ({ ...generation })),
  };
}

export function backupFileName(now = Date.now()): string {
  const date = new Date(now);
  const pad = (value: number) => `${value}`.padStart(2, "0");
  return `flashtok-backup-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}.json`;
}

export type ExportResult = "downloaded" | "shared" | "cancelled";

/**
 * Export as a JSON download on the web, or through the Android share sheet
 * inside the Capacitor APK (WebView blob downloads are not reliable).
 */
export async function exportBackupFile(backup: FlashTokBackup): Promise<ExportResult> {
  const filename = backupFileName();
  const json = JSON.stringify(backup, null, 2);

  if (Capacitor.isNativePlatform()) {
    const file = await Filesystem.writeFile({
      path: filename,
      data: json,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    try {
      await Share.share({
        title: "FlashTok 数据备份",
        text: "FlashTok 本地数据备份（不含 API Key）",
        files: [file.uri],
        dialogTitle: "保存或分享备份文件",
      });
      return "shared";
    } catch (error) {
      if (error instanceof Error && /cancel/i.test(error.message)) return "cancelled";
      throw error;
    }
  }

  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return "downloaded";
}

/* -------------------------------------------------------------------------- */
/* Parse with per-item validation                                             */
/* -------------------------------------------------------------------------- */

function pushProblem(problems: string[], message: string): void {
  if (problems.length < 20) problems.push(message);
}

export function parseBackup(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("备份文件不是合法 JSON");
  }
  return parseBackupObject(raw);
}

export function parseBackupObject(raw: unknown): ParsedBackup {
  const envelope = BackupEnvelopeSchema.safeParse(raw);
  if (!envelope.success) {
    const issue = envelope.error.issues[0];
    throw new Error(
      `备份文件格式不受支持：${issue?.message ?? "缺少 FlashTok 字段"}（需要 schemaVersion: 1）`,
    );
  }
  const data = envelope.data;
  const parsed: ParsedBackup = {
    sources: [],
    cards: [],
    reviews: [],
    generations: [],
    skipped: { sources: 0, cards: 0, reviews: 0, generations: 0 },
    problems: [],
  };

  data.sources.forEach((item, index) => {
    const result = SourceDocSchema.safeParse(item);
    if (result.success) parsed.sources.push(result.data);
    else {
      parsed.skipped.sources += 1;
      pushProblem(parsed.problems, `资料 #${index + 1}：${result.error.issues[0]?.message ?? "损坏"}`);
    }
  });
  data.cards.forEach((item, index) => {
    const result = StudyCardSchema.safeParse(item);
    if (result.success) parsed.cards.push(result.data as StudyCard);
    else {
      parsed.skipped.cards += 1;
      pushProblem(parsed.problems, `卡片 #${index + 1}：${result.error.issues[0]?.message ?? "损坏"}`);
    }
  });
  data.reviews.forEach((item, index) => {
    const result = ReviewSchema.safeParse(item);
    if (result.success) parsed.reviews.push(result.data);
    else {
      parsed.skipped.reviews += 1;
      pushProblem(parsed.problems, `复习记录 #${index + 1}：${result.error.issues[0]?.message ?? "损坏"}`);
    }
  });
  (data.generations ?? []).forEach((item, index) => {
    const result = GenerationRecordSchema.safeParse(item);
    if (result.success) parsed.generations.push(result.data);
    else {
      parsed.skipped.generations += 1;
      pushProblem(parsed.problems, `生成记录 #${index + 1}：${result.error.issues[0]?.message ?? "损坏"}`);
    }
  });
  return parsed;
}

/* -------------------------------------------------------------------------- */
/* Import (merge / replace)                                                   */
/* -------------------------------------------------------------------------- */

function buildChunksFor(source: SourceDoc): SourceChunk[] {
  return chunkMarkdown(source.id, source.content).map((chunk) => ({
    ...chunk,
    sourceRevision: source.revision,
  }));
}

/**
 * Merge:
 *  - source with same id + same contentHash → skip source
 *  - source with same id but different content → create a copy and remap cards/reviews
 *  - cards dedupe by question contentHash; reviews dedupe by id
 *  - chunks are rebuilt for newly added sources
 * Replace: clear local content tables first (API key/settings are NOT touched).
 */
export async function importBackup(
  parsed: ParsedBackup,
  mode: "merge" | "replace",
  database: FlashTokDB = db,
): Promise<ImportReport> {
  return database.transaction(
    "rw",
    database.sources,
    database.chunks,
    database.cards,
    database.reviews,
    database.generations,
    async () => {
      if (mode === "replace") {
        await database.sources.clear();
        await database.chunks.clear();
        await database.cards.clear();
        await database.reviews.clear();
        await database.generations.clear();
      }

      const report: ImportReport = {
        mode,
        sourcesAdded: 0,
        sourcesSkipped: 0,
        cardsAdded: 0,
        cardsSkipped: 0,
        reviewsAdded: 0,
        reviewsSkipped: 0,
        generationsAdded: 0,
        generationsSkipped: 0,
        invalid: { ...parsed.skipped },
        problems: [...parsed.problems],
      };

      const sourceIdMap = new Map<string, string>();
      const newChunksBySource = new Map<string, SourceChunk[]>();
      const existingSources = await database.sources.toArray();
      const existingSourceById = new Map(existingSources.map((source) => [source.id, source]));

      for (const incoming of parsed.sources) {
        const normalized: SourceDoc = {
          ...incoming,
          contentHash: sha256Hex(incoming.content),
          charCount: countPlainChars(incoming.content),
        };
        const existing = existingSourceById.get(normalized.id);
        if (sourceIdMap.has(normalized.id)) {
          // Duplicate id inside the same backup: keep the first occurrence.
          report.sourcesSkipped += 1;
          continue;
        }
        if (existing) {
          if (existing.contentHash === normalized.contentHash) {
            sourceIdMap.set(normalized.id, existing.id);
            report.sourcesSkipped += 1;
            continue;
          }
          const copyId = makeId("source");
          const title = `${normalized.title}（导入副本）`.slice(0, 400);
          const copy: SourceDoc = { ...normalized, id: copyId, title };
          await database.sources.put(copy);
          const chunks = buildChunksFor(copy);
          if (chunks.length > 0) await database.chunks.bulkPut(chunks);
          newChunksBySource.set(copy.id, chunks);
          sourceIdMap.set(normalized.id, copyId);
          report.sourcesAdded += 1;
          continue;
        }
        await database.sources.put(normalized);
        const chunks = buildChunksFor(normalized);
        if (chunks.length > 0) await database.chunks.bulkPut(chunks);
        newChunksBySource.set(normalized.id, chunks);
        sourceIdMap.set(normalized.id, normalized.id);
        existingSourceById.set(normalized.id, normalized);
        report.sourcesAdded += 1;
      }

      const existingCards = await database.cards.toArray();
      const existingCardById = new Map(existingCards.map((card) => [card.id, card]));
      const existingByHash = new Map(existingCards.map((card) => [card.contentHash, card]));
      const cardIdMap = new Map<string, string>();

      for (const incoming of parsed.cards) {
        const contentHash = cardContentHash(incoming.question);
        const mappedSourceId = sourceIdMap.get(incoming.sourceId) ?? incoming.sourceId;
        const duplicate = existingByHash.get(contentHash);
        if (duplicate) {
          cardIdMap.set(incoming.id, duplicate.id);
          report.cardsSkipped += 1;
          continue;
        }

        let targetId = incoming.id;
        if (existingCardById.has(targetId) || cardIdMap.has(targetId)) {
          targetId = makeId("card");
        }
        let chunkId = incoming.chunkId;
        let headingPath = incoming.headingPath;
        const rebuiltChunks = newChunksBySource.get(mappedSourceId);
        if (rebuiltChunks) {
          const chunk = rebuiltChunks.find((item) => quoteSupported(incoming.quote, item.text));
          if (chunk) {
            chunkId = chunk.id;
            headingPath = chunk.headingPath;
          } else {
            chunkId = undefined;
          }
        } else if (chunkId) {
          const currentChunk = await database.chunks.get(chunkId);
          if (!currentChunk || currentChunk.sourceId !== mappedSourceId) chunkId = undefined;
        }

        const next: StudyCard = {
          ...incoming,
          id: targetId,
          sourceId: mappedSourceId,
          contentHash,
          ...(chunkId ? { chunkId } : {}),
          ...(headingPath ? { headingPath } : {}),
        };
        if (!chunkId) delete next.chunkId;
        await database.cards.put(next);
        existingCardById.set(targetId, next);
        existingByHash.set(contentHash, next);
        cardIdMap.set(incoming.id, targetId);
        report.cardsAdded += 1;
      }

      const existingReviewIds = new Set(
        (await database.reviews.toArray()).map((review) => review.id),
      );
      for (const incoming of parsed.reviews) {
        if (existingReviewIds.has(incoming.id)) {
          report.reviewsSkipped += 1;
          continue;
        }
        const mappedCardId = cardIdMap.get(incoming.cardId) ?? incoming.cardId;
        const cardExists =
          existingCardById.has(mappedCardId) || Boolean(await database.cards.get(mappedCardId));
        if (!cardExists) {
          report.reviewsSkipped += 1;
          continue;
        }
        const review: Review = { ...incoming, cardId: mappedCardId };
        await database.reviews.put(review);
        existingReviewIds.add(review.id);
        report.reviewsAdded += 1;
      }

      const existingGenerationIds = new Set(
        (await database.generations.toArray()).map((generation) => generation.id),
      );
      for (const incoming of parsed.generations) {
        if (existingGenerationIds.has(incoming.id)) {
          report.generationsSkipped += 1;
          continue;
        }
        const remapped: GenerationRecord = {
          ...incoming,
          params: {
            ...incoming.params,
            sourceIds: incoming.params.sourceIds.map((id) => sourceIdMap.get(id) ?? id),
            chunkIds: incoming.params.chunkIds.filter((id) => Boolean(id)),
          },
          cardIds: incoming.cardIds
            .map((id) => cardIdMap.get(id))
            .filter((id): id is string => Boolean(id)),
          ...(incoming.failedChunkIds ? { failedChunkIds: [] } : {}),
        };
        await database.generations.put(remapped);
        existingGenerationIds.add(remapped.id);
        report.generationsAdded += 1;
      }

      report.problems = [...parsed.problems];
      return report;
    },
  );
}

export function formatImportReport(report: ImportReport): string {
  const parts = [
    `新增资料 ${report.sourcesAdded}`,
    `新增卡片 ${report.cardsAdded}`,
    `新增复习记录 ${report.reviewsAdded}`,
  ];
  if (report.sourcesSkipped > 0 || report.cardsSkipped > 0) {
    parts.push(`跳过已存在 ${report.sourcesSkipped + report.cardsSkipped} 项`);
  }
  const invalid =
    report.invalid.sources + report.invalid.cards + report.invalid.reviews + report.invalid.generations;
  if (invalid > 0) parts.push(`损坏条目 ${invalid} 项已跳过`);
  return parts.join(" · ");
}
