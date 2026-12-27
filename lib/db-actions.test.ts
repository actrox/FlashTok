import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FlashTokDB } from "./db";
import {
  clearAllData,
  createSource,
  deleteCard,
  deleteSource,
  markCardShown,
  putGeneration,
  rateCard,
  saveGeneratedCards,
  setCardFlags,
  updateCardContent,
  updateGeneration,
  updateSource,
} from "./db-actions";
import type { GeneratedCard, GenerationRecord } from "./schema";

const QUOTE = "自注意力对输入顺序不敏感：如果把 token 换序，输出也会随之换序，但模型无法区分原始顺序。";
const CONTENT = `# 文档

## 一、自注意力

**自注意力**对输入顺序不敏感：如果把 token 换序，输出也会随之换序，但模型无法区分原始顺序。因此 Transformer 需要位置编码提供顺序信息。

## 二、其他

这是一个独立的小节，用来保证分块不会把不同章节混在一起。这里的文字需要足够长一些，避免被合并。`;

const draft: GeneratedCard = {
  type: "qa",
  question: "没有位置编码的 Transformer 为什么分不清词序？",
  answer: "因为自注意力对输入顺序不敏感，需要位置编码注入顺序信息。",
  explanation: "自注意力按内容相关性聚合信息，本身不含位置；位置编码补上了顺序信息。",
  quote: QUOTE,
  tags: ["位置编码"],
  difficulty: 2,
};

const clozeDraft: GeneratedCard = {
  type: "cloze",
  question: "Transformer 需要 {{c1::位置编码}} 注入顺序信息。",
  answer: "位置编码",
  explanation: "位置编码把顺序信息注入表示，弥补自注意力对顺序不敏感的不足。",
  quote: QUOTE,
  tags: [],
  difficulty: 1,
};

const mcqDraft: GeneratedCard = {
  type: "mcq",
  question: "以下哪一项为 Transformer 提供顺序信息？",
  answer: "位置编码",
  options: ["位置编码", "梯度裁剪", "学习率预热", "权重共享"],
  answerIndex: 0,
  explanation: "自注意力本身不包含位置，位置编码负责把绝对或相对位置信息加入表示。",
  quote: QUOTE,
  tags: [],
  difficulty: 2,
};

let database: FlashTokDB;

beforeEach(() => {
  database = new FlashTokDB(`flashtok-test-${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  await database.delete();
});

async function sourceWithChunk() {
  const source = await createSource({ title: "测试资料", content: CONTENT }, database);
  const chunks = await database.chunks.where("sourceId").equals(source.id).sortBy("order");
  return { source, chunks };
}

async function addCard(sourceId: string, chunkId: string, card: GeneratedCard = draft) {
  const source = (await database.sources.get(sourceId))!;
  const chunk = (await database.chunks.get(chunkId))!;
  const result = await saveGeneratedCards(
    [card],
    {
      sourceId,
      chunkId,
      sourceRevision: source.revision,
      headingPath: chunk.headingPath,
      source: "ai",
      model: "mock",
    },
    database,
  );
  return result.cards[0];
}

describe("sources and chunks", () => {
  it("creates a source with content hashes and ordered chunks", async () => {
    const { source, chunks } = await sourceWithChunk();
    expect(source.revision).toBe(1);
    expect(source.charCount).toBeGreaterThan(0);
    expect(source.contentHash).toHaveLength(64);
    expect(chunks.map((chunk) => chunk.order)).toEqual([0, 1]);
    expect(chunks[0].headingPath).toEqual(["一、自注意力"]);
    expect(chunks[0].sourceRevision).toBe(1);
    expect(chunks[0].text).toContain("自注意力");
  });

  it("rebuilds chunks and marks cards stale when the quote disappears", async () => {
    const { source, chunks } = await sourceWithChunk();
    const card = await addCard(source.id, chunks[0].id);
    expect(card.stale).toBeUndefined();

    const removed = await updateSource(
      source.id,
      { content: "# 文档\n\n## 一、自注意力\n\n这里已经完全改写，没有任何旧句子。\n" },
      database,
    );
    expect(removed.contentChanged).toBe(true);
    expect(removed.source.revision).toBe(2);
    expect(removed.staleCount).toBe(1);
    expect((await database.cards.get(card.id))?.stale).toBe(true);

    const restored = await updateSource(source.id, { content: CONTENT }, database);
    expect(restored.contentChanged).toBe(true);
    expect(restored.source.revision).toBe(3);
    expect(restored.staleCount).toBe(0);
    const refreshed = (await database.cards.get(card.id))!;
    expect(refreshed.stale).toBe(false);
    expect(refreshed.sourceRevision).toBe(3);
    expect(refreshed.chunkId).toBe(restored.chunks[0].id);
  });

  it("does not bump revision for title-only edits", async () => {
    const { source } = await sourceWithChunk();
    const result = await updateSource(source.id, { title: "新标题" }, database);
    expect(result.source.revision).toBe(1);
    expect(result.contentChanged).toBe(false);
    expect(result.source.title).toBe("新标题");
    expect((await database.sources.get(source.id))?.title).toBe("新标题");
  });

  it("falls back to a default title when the title is empty", async () => {
    const { source } = await sourceWithChunk();
    const result = await updateSource(source.id, { title: "   " }, database);
    expect(result.source.title).toBe("未命名文档");
  });

  it("deletes a source together with its cards and reviews by default", async () => {
    const { source, chunks } = await sourceWithChunk();
    const card = await addCard(source.id, chunks[0].id);
    await rateCard(card.id, { rating: 3 }, database);
    await deleteSource(source.id, {}, database);
    expect(await database.sources.get(source.id)).toBeUndefined();
    expect(await database.chunks.where("sourceId").equals(source.id).count()).toBe(0);
    expect(await database.cards.get(card.id)).toBeUndefined();
    expect(await database.reviews.where("cardId").equals(card.id).count()).toBe(0);
  });

  it("can delete a source while keeping its cards", async () => {
    const { source, chunks } = await sourceWithChunk();
    const card = await addCard(source.id, chunks[0].id);
    await deleteSource(source.id, { deleteCards: false }, database);
    expect(await database.sources.get(source.id)).toBeUndefined();
    expect(await database.cards.get(card.id)).toBeDefined();
  });
});

describe("cards", () => {
  it("saves generated cards and deduplicates by question hash", async () => {
    const { source, chunks } = await sourceWithChunk();
    const first = await saveGeneratedCards(
      [draft, draft],
      { sourceId: source.id, chunkId: chunks[0].id, sourceRevision: 1, source: "ai" },
      database,
    );
    expect(first.cards).toHaveLength(1);
    expect(first.rejected).toHaveLength(1);
    expect(first.rejected[0].reason).toBe("duplicate");
    expect(first.cards[0].due).toBeGreaterThan(0);
    expect(first.cards[0].srs.state).toBe(0);

    const second = await saveGeneratedCards(
      [draft],
      { sourceId: source.id, chunkId: chunks[0].id, sourceRevision: 1, source: "ai" },
      database,
    );
    expect(second.cards).toHaveLength(0);
    expect(await database.cards.count()).toBe(1);
  });

  it("rateCard updates FSRS, writes a review and marks new cards", async () => {
    const { source, chunks } = await sourceWithChunk();
    const card = await addCard(source.id, chunks[0].id, mcqDraft);
    const now = new Date(2026, 0, 10, 9).getTime();
    const first = await rateCard(
      card.id,
      { rating: 3, correct: false, elapsedMs: 1234, now },
      database,
    );
    expect(first.review.wasNew).toBe(true);
    expect(first.review.correct).toBe(false);
    expect(first.review.elapsedMs).toBe(1234);
    expect(first.review.at).toBe(now);
    expect(first.card.srs.state).toBe(1);
    expect(first.card.srs.lastReview).toBe(now);
    expect(first.card.due).toBeGreaterThan(now);
    expect(first.card.lastShownAt).toBe(now);

    const second = await rateCard(card.id, { rating: 4, correct: true, now: now + 60_000 }, database);
    expect(second.review.wasNew).toBe(false);
    expect(second.review.correct).toBe(true);
    expect(second.card.srs.reps).toBe(2);
    expect(await database.reviews.count()).toBe(2);
  });

  it("records correct as null for QA / cloze reviews", async () => {
    const { source, chunks } = await sourceWithChunk();
    const card = await addCard(source.id, chunks[0].id, draft);
    const result = await rateCard(card.id, { rating: 3, correct: true }, database);
    expect(result.review.correct).toBeNull();
  });

  it("marks a card as shown without changing its schedule", async () => {
    const { source, chunks } = await sourceWithChunk();
    const card = await addCard(source.id, chunks[0].id);
    const when = Date.now();
    await markCardShown(card.id, when, database);
    await markCardShown("missing", when, database);
    const updated = (await database.cards.get(card.id))!;
    expect(updated.lastShownAt).toBe(when);
    expect(updated.due).toBe(card.due);
    expect(updated.srs.reps).toBe(0);
  });

  it("edits card content, recomputes the hash and rejects duplicates", async () => {
    const { source, chunks } = await sourceWithChunk();
    const card = await addCard(source.id, chunks[0].id);
    const edited = await updateCardContent(
      card.id,
      {
        question: "编辑后的自包含问题是什么？",
        answer: "编辑后的答案。",
        explanation: "这是一段足够长的编辑后解析。",
      },
      database,
    );
    expect(edited.question).toBe("编辑后的自包含问题是什么？");
    expect(edited.contentHash).not.toBe(card.contentHash);
    expect(edited.quote).toBe(card.quote);
    expect(edited.editedAt).toBeGreaterThan(0);

    await addCard(source.id, chunks[0].id, clozeDraft);
    await expect(
      updateCardContent(
        card.id,
        {
          question: clozeDraft.question,
          answer: "x",
          explanation: "这是一段足够长的编辑后解析。",
          options: [],
          answerIndex: 0,
        },
        database,
      ),
    ).rejects.toThrow();
    expect((await database.cards.get(card.id))?.question).toBe("编辑后的自包含问题是什么？");
  });

  it("rejects invalid cloze edits and edits to another card's question", async () => {
    const { source, chunks } = await sourceWithChunk();
    const cloze = await addCard(source.id, chunks[0].id, clozeDraft);
    await expect(
      updateCardContent(
        cloze.id,
        {
          question: "没有挖空的问题",
          answer: "位置编码",
          explanation: "这是一段足够长的编辑后解析。",
        },
        database,
      ),
    ).rejects.toThrow();

    await addCard(source.id, chunks[0].id, draft);
    const second = await addCard(source.id, chunks[0].id, {
      ...draft,
      question: "第二个独立的问题是什么？",
    });
    await expect(
      updateCardContent(
        second.id,
        {
          question: draft.question,
          answer: draft.answer,
          explanation: draft.explanation,
        },
        database,
      ),
    ).rejects.toThrow();
  });

  it("toggles flags and deletes a card with its review history", async () => {
    const { source, chunks } = await sourceWithChunk();
    const card = await addCard(source.id, chunks[0].id);
    await setCardFlags(card.id, { flagged: true, suspended: true }, database);
    expect((await database.cards.get(card.id))?.flagged).toBe(true);
    expect((await database.cards.get(card.id))?.suspended).toBe(true);

    await rateCard(card.id, { rating: 3 }, database);
    await deleteCard(card.id, database);
    expect(await database.cards.get(card.id)).toBeUndefined();
    expect(await database.reviews.where("cardId").equals(card.id).count()).toBe(0);
  });

  it("persists and updates generation records", async () => {
    const record: GenerationRecord = {
      id: "gen-1",
      at: Date.now(),
      provider: "mock",
      baseUrlHost: "mock.test",
      model: "mock-model",
      params: {
        sourceIds: ["source-1"],
        chunkIds: ["chunk-1"],
        types: ["qa"],
        cardsPerChunk: 2,
        promptVersion: "v1",
      },
      status: "running",
      cardIds: [],
    };
    await putGeneration(record, database);
    await updateGeneration("gen-1", { status: "ok", cardIds: ["card-1"] }, database);
    const stored = await database.generations.get("gen-1");
    expect(stored?.status).toBe("ok");
    expect(stored?.cardIds).toEqual(["card-1"]);
  });

  it("clears all content tables without touching other DBs", async () => {
    const { source, chunks } = await sourceWithChunk();
    const card = await addCard(source.id, chunks[0].id);
    await rateCard(card.id, { rating: 3 }, database);
    await clearAllData(database);
    expect(await database.sources.count()).toBe(0);
    expect(await database.chunks.count()).toBe(0);
    expect(await database.cards.count()).toBe(0);
    expect(await database.reviews.count()).toBe(0);
    expect(await database.generations.count()).toBe(0);
    expect(await database.kv.count()).toBe(0);
  });
});
