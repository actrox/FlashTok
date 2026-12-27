import { afterEach, describe, expect, it } from "vitest";
import { FlashTokDB } from "../db";
import { cardContentHash, sha256Hex } from "../hash";
import { quoteSupported } from "../markdown";
import { StudyCardSchema } from "../schema";
import { validateGeneratedCards } from "../ai/validate";
import {
  SEED_CARD_DEFINITIONS,
  SEED_SOURCE_DEFINITIONS,
  buildSeedBundle,
  importSeedDeck,
} from "./seed";

const databases: FlashTokDB[] = [];

function newDb(): FlashTokDB {
  const database = new FlashTokDB(`flashtok-seed-test-${Math.random().toString(36).slice(2)}`);
  databases.push(database);
  return database;
}

afterEach(async () => {
  await Promise.all(databases.map((database) => database.delete()));
  databases.length = 0;
});

describe("built-in sample deck", () => {
  it("has two example documents and cards covering all three card types", () => {
    expect(SEED_SOURCE_DEFINITIONS).toHaveLength(2);
    expect(SEED_CARD_DEFINITIONS.length).toBeGreaterThanOrEqual(12);
    const types = new Set(SEED_CARD_DEFINITIONS.map((definition) => definition.draft.type));
    expect(types).toEqual(new Set(["qa", "cloze", "mcq"]));
  });

  it("every sample card passes the same validation as AI output and quotes its source", () => {
    const seen = new Set<string>();
    for (const definition of SEED_CARD_DEFINITIONS) {
      const source = SEED_SOURCE_DEFINITIONS.find((item) => item.id === definition.sourceId);
      expect(source, definition.seedId).toBeDefined();
      const result = validateGeneratedCards([definition.draft], {
        chunkText: source!.content,
        existingHashes: seen,
      });
      expect(result.rejected, definition.seedId).toEqual([]);
      expect(result.accepted, definition.seedId).toHaveLength(1);
      const hash = cardContentHash(result.accepted[0].question);
      expect(seen.has(hash)).toBe(false);
      seen.add(hash);
      expect(quoteSupported(definition.draft.quote, source!.content)).toBe(true);
    }
  });

  it("builds schema-valid sources, chunks, cards and a generation record", () => {
    const now = new Date(2026, 0, 10, 9).getTime();
    const bundle = buildSeedBundle(now);
    expect(bundle.sources).toHaveLength(2);
    for (const source of bundle.sources) {
      expect(source.contentHash).toBe(sha256Hex(source.content));
      expect(source.revision).toBe(1);
      expect(source.charCount).toBeGreaterThan(500);
    }
    expect(bundle.chunks.length).toBeGreaterThanOrEqual(4);
    expect(bundle.cards).toHaveLength(SEED_CARD_DEFINITIONS.length);
    for (const card of bundle.cards) {
      expect(StudyCardSchema.safeParse(card).success).toBe(true);
      expect(card.source).toBe("seed");
      expect(card.due).toBe(now);
      expect(card.srs.state).toBe(0);
      expect(card.id.startsWith("seed-card-")).toBe(true);
      const chunks = bundle.chunks.filter((chunk) => chunk.sourceId === card.sourceId);
      expect(chunks.some((chunk) => quoteSupported(card.quote, chunk.text))).toBe(true);
    }
    expect(bundle.generation.status).toBe("ok");
    expect(bundle.generation.cardIds).toEqual(bundle.cards.map((card) => card.id));
    expect(bundle.chunks.every((chunk) => chunk.sourceRevision === 1)).toBe(true);
  });

  it("imports into a fresh database and is idempotent on re-import", async () => {
    const database = newDb();
    const now = new Date(2026, 0, 10, 9).getTime();
    const first = await importSeedDeck(database, now);
    expect(first.sourcesAdded).toBe(2);
    expect(first.cardsAdded).toBe(SEED_CARD_DEFINITIONS.length);
    expect(await database.sources.count()).toBe(2);
    expect(await database.cards.count()).toBe(SEED_CARD_DEFINITIONS.length);
    expect(await database.chunks.count()).toBeGreaterThanOrEqual(4);
    expect(await database.generations.get("seed-generation")).toBeDefined();

    const second = await importSeedDeck(database, now + 1000);
    expect(second.sourcesAdded).toBe(0);
    expect(second.cardsAdded).toBe(0);
    expect(second.cardsSkipped).toBe(SEED_CARD_DEFINITIONS.length);
    expect(await database.cards.count()).toBe(SEED_CARD_DEFINITIONS.length);
    expect(await database.generations.count()).toBe(1);
  });

  it("leaves a card active when its quote is still present after re-import", async () => {
    const database = newDb();
    const now = new Date(2026, 0, 10, 9).getTime();
    await importSeedDeck(database, now);
    const cards = await database.cards.toArray();
    expect(cards.every((card) => !card.stale)).toBe(true);
    expect(cards.every((card) => card.sourceRevision === 1)).toBe(true);
  });
});
