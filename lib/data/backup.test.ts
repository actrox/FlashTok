import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FlashTokDB } from "../db";
import { createSource, putGeneration, rateCard, saveGeneratedCards } from "../db-actions";
import type { GeneratedCard, GenerationRecord } from "../schema";
import {
  createBackup,
  formatImportReport,
  importBackup,
  parseBackup,
  parseBackupObject,
} from "./backup";

const CONTENT = `# 资料

## 一、自注意力

自注意力对输入顺序不敏感，因此需要位置编码注入顺序信息。

## 二、采样

temperature 越低，分布越尖锐，输出越保守。`;
const QUOTE = "自注意力对输入顺序不敏感，因此需要位置编码注入顺序信息。";

const draft: GeneratedCard = {
  type: "qa",
  question: "没有位置编码的 Transformer 为什么分不清词序？",
  answer: "因为自注意力对输入顺序不敏感，需要位置编码注入顺序信息。",
  explanation: "自注意力按内容相关性聚合信息，本身不含位置；位置编码补上了顺序信息。",
  quote: QUOTE,
  tags: ["位置编码"],
  difficulty: 2,
};

const databases: FlashTokDB[] = [];

function newDb(): FlashTokDB {
  const database = new FlashTokDB(`flashtok-backup-test-${Math.random().toString(36).slice(2)}`);
  databases.push(database);
  return database;
}

beforeEach(() => {
  databases.length = 0;
});

afterEach(async () => {
  await Promise.all(databases.map((database) => database.delete()));
});

async function seedDatabase(database: FlashTokDB) {
  const source = await createSource({ title: "测试资料", content: CONTENT }, database);
  const [chunk] = await database.chunks.where("sourceId").equals(source.id).sortBy("order");
  const saved = await saveGeneratedCards(
    [draft],
    {
      sourceId: source.id,
      chunkId: chunk.id,
      sourceRevision: source.revision,
      headingPath: chunk.headingPath,
      source: "ai",
      model: "mock",
      generationId: "gen-1",
    },
    database,
  );
  const card = saved.cards[0];
  await rateCard(card.id, { rating: 3, now: new Date(2026, 0, 10, 9).getTime() }, database);
  const generation: GenerationRecord = {
    id: "gen-1",
    at: new Date(2026, 0, 10, 8).getTime(),
    provider: "mock",
    baseUrlHost: "mock.test",
    model: "mock-model",
    params: {
      sourceIds: [source.id],
      chunkIds: [chunk.id],
      types: ["qa"],
      cardsPerChunk: 1,
      promptVersion: "v1",
    },
    status: "ok",
    cardIds: [card.id],
  };
  await putGeneration(generation, database);
  return { source, chunk, card, generation };
}

describe("export", () => {
  it("exports sources, cards, reviews and generations but never chunks or an API key", async () => {
    const sourceDb = newDb();
    const { source, card } = await seedDatabase(sourceDb);
    const backup = await createBackup(sourceDb, new Date(2026, 0, 12).getTime());
    const json = JSON.stringify(backup);
    expect(backup.app).toBe("FlashTok");
    expect(backup.schemaVersion).toBe(1);
    expect(backup.exportedAt).toBe(new Date(2026, 0, 12).toISOString());
    expect(backup.sources.map((item) => item.id)).toEqual([source.id]);
    expect(backup.cards.map((item) => item.id)).toEqual([card.id]);
    expect(backup.reviews).toHaveLength(1);
    expect(backup.generations).toHaveLength(1);
    expect("chunks" in backup).toBe(false);
    expect(json).not.toContain("apiKey");
    expect(json).not.toContain("sk-");
    expect(json).not.toContain('"chunks"');
  });
});

describe("parse", () => {
  it("parses a valid backup and skips corrupted entries individually", async () => {
    const sourceDb = newDb();
    await seedDatabase(sourceDb);
    const backup = await createBackup(sourceDb);
    const raw = JSON.parse(JSON.stringify(backup)) as {
      cards: unknown[];
      sources: unknown[];
      reviews: unknown[];
    };
    raw.cards.push({ id: "bad-card" });
    raw.sources.push({ id: "bad-source" });
    raw.reviews.push({ id: "bad-review" });
    const parsed = parseBackupObject(raw);
    expect(parsed.cards).toHaveLength(1);
    expect(parsed.sources).toHaveLength(1);
    expect(parsed.reviews).toHaveLength(1);
    expect(parsed.skipped).toEqual({ sources: 1, cards: 1, reviews: 1, generations: 0 });
    expect(parsed.problems.length).toBe(3);
  });

  it("rejects non-JSON, wrong app names and unsupported schema versions", () => {
    expect(() => parseBackup("not json")).toThrow(/JSON/);
    expect(() =>
      parseBackupObject({ app: "Other", schemaVersion: 1, sources: [], cards: [], reviews: [] }),
    ).toThrow();
    expect(() =>
      parseBackupObject({ app: "FlashTok", schemaVersion: 2, sources: [], cards: [], reviews: [] }),
    ).toThrow(/schemaVersion/);
  });
});

describe("import", () => {
  it("merges into an empty database, rebuilding chunks", async () => {
    const sourceDb = newDb();
    const { source, card } = await seedDatabase(sourceDb);
    const backup = await createBackup(sourceDb);
    const targetDb = newDb();

    const report = await importBackup(parseBackup(JSON.stringify(backup)), "merge", targetDb);
    expect(report.sourcesAdded).toBe(1);
    expect(report.cardsAdded).toBe(1);
    expect(report.reviewsAdded).toBe(1);
    expect(report.generationsAdded).toBe(1);
    expect(await targetDb.sources.get(source.id)).toBeDefined();
    expect(await targetDb.cards.get(card.id)).toBeDefined();
    expect(await targetDb.chunks.where("sourceId").equals(source.id).count()).toBeGreaterThan(0);
    expect(await targetDb.reviews.count()).toBe(1);
    expect(formatImportReport(report)).toContain("新增卡片 1");
  });

  it("is idempotent when importing the same backup twice", async () => {
    const sourceDb = newDb();
    await seedDatabase(sourceDb);
    const backup = await createBackup(sourceDb);
    const targetDb = newDb();
    await importBackup(parseBackup(JSON.stringify(backup)), "merge", targetDb);
    const report = await importBackup(parseBackup(JSON.stringify(backup)), "merge", targetDb);
    expect(report.sourcesAdded).toBe(0);
    expect(report.sourcesSkipped).toBe(1);
    expect(report.cardsAdded).toBe(0);
    expect(report.cardsSkipped).toBe(1);
    expect(report.reviewsAdded).toBe(0);
    expect(report.reviewsSkipped).toBe(1);
    expect(report.generationsAdded).toBe(0);
    expect(report.generationsSkipped).toBe(1);
    expect(await targetDb.sources.count()).toBe(1);
    expect(await targetDb.cards.count()).toBe(1);
    expect(await targetDb.reviews.count()).toBe(1);
  });

  it("creates a copy on id conflict with different content and remaps cards/reviews", async () => {
    const sourceDb = newDb();
    const { source, card } = await seedDatabase(sourceDb);
    const backup = await createBackup(sourceDb);
    const targetDb = newDb();
    await importBackup(parseBackup(JSON.stringify(backup)), "merge", targetDb);

    const parsed = parseBackup(JSON.stringify(backup));
    const modified = {
      ...parsed,
      sources: parsed.sources.map((item) => ({
        ...item,
        content: `${item.content}\n\n## 三、新增\n\n这是一段新加入的内容，和原来的资料不同。`,
      })),
      cards: parsed.cards.map((item) => ({
        ...item,
        question: "这是冲突副本里的新问题是什么？",
        contentHash: item.contentHash,
      })),
      reviews: [
        ...parsed.reviews,
        {
          ...parsed.reviews[0],
          id: "review-new",
          cardId: card.id,
        },
      ],
    };
    const report = await importBackup(modified, "merge", targetDb);
    expect(report.sourcesAdded).toBe(1);
    expect(report.cardsAdded).toBe(1);
    expect(report.reviewsAdded).toBe(1);

    const sources = await targetDb.sources.toArray();
    expect(sources).toHaveLength(2);
    const copy = sources.find((item) => item.id !== source.id)!;
    expect(copy.title).toContain("导入副本");
    const newCard = (await targetDb.cards.toArray()).find(
      (item) => item.question === "这是冲突副本里的新问题是什么？",
    )!;
    expect(newCard.sourceId).toBe(copy.id);
    expect(newCard.id).not.toBe(card.id);
    const newReview = await targetDb.reviews.get("review-new");
    expect(newReview?.cardId).toBe(newCard.id);
    expect(await targetDb.chunks.where("sourceId").equals(copy.id).count()).toBeGreaterThan(0);
  });

  it("skips cards that duplicate an existing question across different ids", async () => {
    const sourceDb = newDb();
    const { source } = await seedDatabase(sourceDb);
    const backup = await createBackup(sourceDb);
    const targetDb = newDb();
    await importBackup(parseBackup(JSON.stringify(backup)), "merge", targetDb);

    const parsed = parseBackup(JSON.stringify(backup));
    const duplicate = parsed.cards[0];
    const report = await importBackup(
      { ...parsed, cards: [{ ...duplicate, id: "different-card-id" }] },
      "merge",
      targetDb,
    );
    expect(report.cardsAdded).toBe(0);
    expect(report.cardsSkipped).toBe(1);
    expect(await targetDb.cards.count()).toBe(1);
    expect((await targetDb.cards.toArray())[0].id).toBe(duplicate.id);
  });

  it("clears existing content in replace mode", async () => {
    const sourceDb = newDb();
    await seedDatabase(sourceDb);
    const backup = await createBackup(sourceDb);
    const targetDb = newDb();
    await createSource({ title: "将被替换", content: "# 旧文档\n\n旧的内容在这里。" }, targetDb);
    const report = await importBackup(parseBackup(JSON.stringify(backup)), "replace", targetDb);
    expect(report.mode).toBe("replace");
    expect(report.sourcesAdded).toBe(1);
    const titles = (await targetDb.sources.toArray()).map((item) => item.title);
    expect(titles).not.toContain("将被替换");
    expect(titles).toContain("测试资料");
  });
});
