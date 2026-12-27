import { db, type FlashTokDB } from "./db";
import { cardContentHash, makeId, sha256Hex } from "./hash";
import { createNewCardTiming, scheduleReview } from "./learning/fsrs";
import {
  chunkMarkdown,
  countPlainChars,
  extractTitle,
  quoteSupported,
  quoteSupportedInSource,
} from "./markdown";
import type {
  GeneratedCard,
  GenerationRecord,
  Review,
  ReviewRating,
  SourceChunk,
  SourceDoc,
  StudyCard,
} from "./schema";
import { validateEditedCard } from "./ai/validate";

/* -------------------------------------------------------------------------- */
/* Sources                                                                    */
/* -------------------------------------------------------------------------- */

export interface NewSourceInput {
  title?: string;
  content: string;
  tags?: string[];
}

export async function createSource(
  input: NewSourceInput,
  database: FlashTokDB = db,
): Promise<SourceDoc> {
  const now = Date.now();
  const id = makeId("source");
  const content = input.content ?? "";
  const title = (input.title?.trim() || extractTitle(content) || "未命名文档").slice(0, 400);
  const source: SourceDoc = {
    id,
    title,
    content,
    contentHash: sha256Hex(content),
    revision: 1,
    createdAt: now,
    updatedAt: now,
    charCount: countPlainChars(content),
    tags: input.tags ?? [],
  };
  const chunks = buildChunksForSource(source);
  await database.transaction("rw", database.sources, database.chunks, async () => {
    await database.sources.put(source);
    if (chunks.length > 0) await database.chunks.bulkPut(chunks);
  });
  return source;
}

function buildChunksForSource(source: SourceDoc): SourceChunk[] {
  return chunkMarkdown(source.id, source.content).map((chunk) => ({
    ...chunk,
    sourceRevision: source.revision,
  }));
}

export interface UpdateSourceInput {
  title?: string;
  content?: string;
  tags?: string[];
}

export interface UpdateSourceResult {
  source: SourceDoc;
  contentChanged: boolean;
  chunks: SourceChunk[];
  staleCount: number;
}

/**
 * Save title/content edits. When the content hash changes, revision increments,
 * chunks are rebuilt and every card quote is re-checked:
 *   found   → clear stale, refresh sourceRevision, relocate chunkId/headingPath
 *   missing → mark stale (cards leave the queue by default)
 */
export async function updateSource(
  id: string,
  patch: UpdateSourceInput,
  database: FlashTokDB = db,
): Promise<UpdateSourceResult> {
  const existing = await database.sources.get(id);
  if (!existing) throw new Error("资料不存在或已被删除");

  const now = Date.now();
  const content = patch.content !== undefined ? patch.content : existing.content;
  const title = (
    patch.title !== undefined ? patch.title.trim() || "未命名文档" : existing.title
  ).slice(0, 400);
  const tags = patch.tags ?? existing.tags;
  const contentHash = sha256Hex(content);
  const contentChanged = contentHash !== existing.contentHash;
  const revision = contentChanged ? existing.revision + 1 : existing.revision;

  const next: SourceDoc = {
    ...existing,
    title,
    content,
    tags,
    contentHash,
    revision,
    updatedAt: now,
    charCount: countPlainChars(content),
  };

  let chunks: SourceChunk[] = [];
  let staleCount = 0;

  await database.transaction(
    "rw",
    database.sources,
    database.chunks,
    database.cards,
    async () => {
      await database.sources.put(next);
      if (!contentChanged) {
        chunks = await database.chunks.where("sourceId").equals(id).sortBy("order");
        staleCount = (await database.cards.where("sourceId").equals(id).toArray()).filter(
          (card) => card.stale,
        ).length;
        return;
      }

      chunks = buildChunksForSource(next);
      await database.chunks.where("sourceId").equals(id).delete();
      if (chunks.length > 0) await database.chunks.bulkPut(chunks);

      const cards = await database.cards.where("sourceId").equals(id).toArray();
      for (const card of cards) {
        const match = chunks.find((chunk) => quoteSupported(card.quote, chunk.text));
        if (match) {
          await database.cards.update(card.id, {
            stale: false,
            sourceRevision: next.revision,
            chunkId: match.id,
            headingPath: match.headingPath,
          });
        } else if (quoteSupportedInSource(card.quote, content)) {
          // The quote is still in the document but no longer inside a body chunk
          // (e.g. it was a heading or a tiny section). Keep it valid.
          await database.cards.update(card.id, {
            stale: false,
            sourceRevision: next.revision,
            chunkId: undefined,
          });
        } else {
          await database.cards.update(card.id, { stale: true });
        }
      }
      staleCount = (await database.cards.where("sourceId").equals(id).toArray()).filter(
        (card) => card.stale,
      ).length;
    },
  );

  return { source: next, contentChanged, chunks, staleCount };
}

export interface DeleteSourceOptions {
  /** Default true (MVP). If false, cards and their review history are kept. */
  deleteCards?: boolean;
}

export async function deleteSource(
  id: string,
  { deleteCards = true }: DeleteSourceOptions = {},
  database: FlashTokDB = db,
): Promise<void> {
  await database.transaction(
    "rw",
    database.sources,
    database.chunks,
    database.cards,
    database.reviews,
    async () => {
      if (deleteCards) {
        const cards = await database.cards.where("sourceId").equals(id).toArray();
        const cardIds = cards.map((card) => card.id);
        if (cardIds.length > 0) {
          await database.reviews.where("cardId").anyOf(cardIds).delete();
          await database.cards.bulkDelete(cardIds);
        }
      }
      await database.chunks.where("sourceId").equals(id).delete();
      await database.sources.delete(id);
    },
  );
}

export async function deleteCardsForSource(
  sourceId: string,
  database: FlashTokDB = db,
): Promise<number> {
  return database.transaction("rw", database.cards, database.reviews, async () => {
    const cards = await database.cards.where("sourceId").equals(sourceId).toArray();
    const ids = cards.map((card) => card.id);
    if (ids.length > 0) {
      await database.reviews.where("cardId").anyOf(ids).delete();
      await database.cards.bulkDelete(ids);
    }
    return ids.length;
  });
}

/* -------------------------------------------------------------------------- */
/* Cards                                                                      */
/* -------------------------------------------------------------------------- */

export interface GeneratedCardMeta {
  sourceId: string;
  chunkId?: string;
  sourceRevision: number;
  headingPath?: string[];
  model?: string;
  generationId?: string;
  source?: "ai" | "seed" | "manual";
}

export interface SaveGeneratedCardsResult {
  cards: StudyCard[];
  rejected: { reason: "duplicate"; message: string }[];
}

/**
 * Insert accepted cards. De-duplicates by normalized question hash across the
 * database and within the batch. Everything happens in one transaction.
 */
export async function saveGeneratedCards(
  drafts: GeneratedCard[],
  meta: GeneratedCardMeta,
  database: FlashTokDB = db,
): Promise<SaveGeneratedCardsResult> {
  return database.transaction("rw", database.cards, async () => {
    const now = Date.now();
    const inserted: StudyCard[] = [];
    const rejected: { reason: "duplicate"; message: string }[] = [];
    const seen = new Set<string>();

    for (const draft of drafts) {
      const contentHash = cardContentHash(draft.question);
      if (seen.has(contentHash)) {
        rejected.push({ reason: "duplicate", message: `重复问题：${draft.question.slice(0, 40)}` });
        continue;
      }
      const existing = await database.cards.where("contentHash").equals(contentHash).first();
      if (existing) {
        rejected.push({ reason: "duplicate", message: `重复问题：${draft.question.slice(0, 40)}` });
        continue;
      }
      seen.add(contentHash);
      const timing = createNewCardTiming(now);
      const card: StudyCard = {
        id: makeId("card"),
        sourceId: meta.sourceId,
        ...(meta.chunkId ? { chunkId: meta.chunkId } : {}),
        type: draft.type,
        question: draft.question,
        answer: draft.answer,
        ...(draft.options ? { options: draft.options as [string, string, string, string] } : {}),
        ...(draft.answerIndex !== undefined
          ? { answerIndex: draft.answerIndex as 0 | 1 | 2 | 3 }
          : {}),
        explanation: draft.explanation,
        quote: draft.quote,
        tags: draft.tags,
        difficulty: draft.difficulty,
        source: meta.source ?? "ai",
        ...(meta.model ? { model: meta.model } : {}),
        ...(meta.generationId ? { generationId: meta.generationId } : {}),
        sourceRevision: meta.sourceRevision,
        ...(meta.headingPath ? { headingPath: meta.headingPath } : {}),
        contentHash,
        createdAt: now,
        due: timing.due,
        srs: timing.srs,
      };
      await database.cards.put(card);
      inserted.push(card);
    }
    return { cards: inserted, rejected };
  });
}

export interface RateCardInput {
  rating: ReviewRating;
  /** Only stored for MCQ; ignored for qa / cloze. */
  correct?: boolean | null;
  elapsedMs?: number;
  now?: number;
}

export interface RateCardResult {
  card: StudyCard;
  review: Review;
}

export async function rateCard(
  cardId: string,
  input: RateCardInput,
  database: FlashTokDB = db,
): Promise<RateCardResult> {
  const now = input.now ?? Date.now();
  return database.transaction("rw", database.cards, database.reviews, async () => {
    const card = await database.cards.get(cardId);
    if (!card) throw new Error("卡片不存在或已被删除");
    const wasNew = card.srs.state === 0;
    const scheduled = scheduleReview(card, input.rating, now);
    const review: Review = {
      id: makeId("review"),
      cardId,
      at: now,
      rating: input.rating,
      correct: card.type === "mcq" ? (input.correct ?? null) : null,
      wasNew,
      elapsedMs: Math.max(0, Math.round(input.elapsedMs ?? 0)),
    };
    const updated: StudyCard = {
      ...card,
      due: scheduled.due,
      srs: scheduled.srs,
      lastShownAt: now,
    };
    await database.cards.put(updated);
    await database.reviews.put(review);
    return { card: updated, review };
  });
}

export async function markCardShown(
  cardId: string,
  now = Date.now(),
  database: FlashTokDB = db,
): Promise<void> {
  const card = await database.cards.get(cardId);
  if (!card) return;
  await database.cards.update(cardId, { lastShownAt: now });
}

export interface EditCardInput {
  question: string;
  answer: string;
  explanation: string;
  options?: string[];
  answerIndex?: number;
  tags?: string[];
  difficulty?: number;
}

/** Edit the user-facing content. Type and quote are read-only. */
export async function updateCardContent(
  cardId: string,
  input: EditCardInput,
  database: FlashTokDB = db,
): Promise<StudyCard> {
  const existing = await database.cards.get(cardId);
  if (!existing) throw new Error("卡片不存在或已被删除");

  const validation = validateEditedCard({
    type: existing.type,
    question: input.question,
    answer: input.answer,
    explanation: input.explanation,
    quote: existing.quote,
    options: existing.type === "mcq" ? input.options ?? existing.options ?? [] : undefined,
    answerIndex:
      existing.type === "mcq" ? input.answerIndex ?? existing.answerIndex ?? 0 : undefined,
    tags: input.tags ?? existing.tags,
    difficulty: input.difficulty ?? existing.difficulty,
  });
  if (!validation.ok) throw new Error(validation.error);
  const fields = validation.fields;
  const contentHash = cardContentHash(fields.question);

  return database.transaction("rw", database.cards, async () => {
    const duplicate = await database.cards.where("contentHash").equals(contentHash).first();
    if (duplicate && duplicate.id !== cardId) {
      throw new Error("已有相同的问题，未保存（避免重复卡片）");
    }
    const updated: StudyCard = {
      ...existing,
      type: fields.type,
      question: fields.question,
      answer: fields.answer,
      explanation: fields.explanation,
      tags: fields.tags,
      difficulty: fields.difficulty,
      contentHash,
      editedAt: Date.now(),
    };
    if (fields.options) {
      updated.options = fields.options;
      updated.answerIndex = fields.answerIndex;
    } else {
      delete updated.options;
      delete updated.answerIndex;
    }
    await database.cards.put(updated);
    return updated;
  });
}

export async function setCardFlags(
  cardId: string,
  flags: { flagged?: boolean; suspended?: boolean },
  database: FlashTokDB = db,
): Promise<void> {
  await database.cards.update(cardId, flags);
}

export async function deleteCard(cardId: string, database: FlashTokDB = db): Promise<void> {
  await database.transaction("rw", database.cards, database.reviews, async () => {
    await database.reviews.where("cardId").equals(cardId).delete();
    await database.cards.delete(cardId);
  });
}

/* -------------------------------------------------------------------------- */
/* Generations & maintenance                                                  */
/* -------------------------------------------------------------------------- */

export async function putGeneration(
  record: GenerationRecord,
  database: FlashTokDB = db,
): Promise<void> {
  await database.generations.put(record);
}

export async function updateGeneration(
  id: string,
  patch: Partial<GenerationRecord>,
  database: FlashTokDB = db,
): Promise<void> {
  await database.generations.update(id, patch);
}

export async function clearAllData(database: FlashTokDB = db): Promise<void> {
  await database.transaction(
    "rw",
    [database.sources, database.chunks, database.cards, database.reviews, database.generations, database.kv],
    async () => {
      await database.sources.clear();
      await database.chunks.clear();
      await database.cards.clear();
      await database.reviews.clear();
      await database.generations.clear();
      await database.kv.clear();
    },
  );
}
