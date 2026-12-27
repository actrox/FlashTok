import Dexie, { type Table } from "dexie";
import type { GenerationRecord, KvEntry, Review, SourceChunk, SourceDoc, StudyCard } from "./schema";

export class FlashTokDB extends Dexie {
  sources!: Table<SourceDoc, string>;
  chunks!: Table<SourceChunk, string>;
  cards!: Table<StudyCard, string>;
  reviews!: Table<Review, string>;
  generations!: Table<GenerationRecord, string>;
  kv!: Table<KvEntry, string>;

  constructor(name = "flashtok") {
    super(name);
    this.version(1).stores({
      sources: "id, updatedAt, contentHash, archived",
      chunks: "id, sourceId, order, hash",
      cards: "id, due, sourceId, chunkId, contentHash, type, sourceRevision, createdAt",
      reviews: "id, cardId, at",
      generations: "id, at, status",
      kv: "key",
    });
  }
}

export const db = new FlashTokDB();

/** Tables commonly needed for clearing / backups. */
export const ALL_TABLES = ["sources", "chunks", "cards", "reviews", "generations", "kv"] as const;
