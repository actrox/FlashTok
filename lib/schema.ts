import { z } from "zod";

/* -------------------------------------------------------------------------- */
/* Core data model                                                            */
/* -------------------------------------------------------------------------- */

export const CARD_TYPES = ["qa", "cloze", "mcq"] as const;
export type CardType = (typeof CARD_TYPES)[number];

export const CARD_TYPE_LABELS: Record<CardType, string> = {
  qa: "问答",
  cloze: "挖空",
  mcq: "选择",
};

export const REVIEW_RATINGS = [1, 2, 3, 4] as const;
export type ReviewRating = (typeof REVIEW_RATINGS)[number];

export const RATING_LABELS: Record<ReviewRating, string> = {
  1: "Again",
  2: "Hard",
  3: "Good",
  4: "Easy",
};

export type SrsStateNumber = 0 | 1 | 2 | 3;

export interface SrsSnapshot {
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: SrsStateNumber;
  lastReview?: number;
  /** ts-fsrs v6 needs the learning step counter to schedule learning cards correctly. */
  learningSteps?: number;
}

export interface SourceDoc {
  id: string;
  title: string;
  content: string;
  contentHash: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  charCount: number;
  tags: string[];
  archived?: boolean;
}

export interface SourceChunk {
  id: string;
  sourceId: string;
  order: number;
  headingPath: string[];
  text: string;
  hash: string;
  charCount: number;
  sourceRevision: number;
  truncated?: boolean;
}

export interface StudyCard {
  id: string;
  sourceId: string;
  chunkId?: string;
  type: CardType;
  question: string;
  answer: string;
  options?: [string, string, string, string];
  answerIndex?: 0 | 1 | 2 | 3;
  explanation: string;
  quote: string;
  tags: string[];
  difficulty: 1 | 2 | 3;

  source: "ai" | "seed" | "manual";
  model?: string;
  generationId?: string;
  sourceRevision: number;
  headingPath?: string[];
  contentHash: string;
  createdAt: number;

  stale?: boolean;
  flagged?: boolean;
  suspended?: boolean;
  editedAt?: number;
  lastShownAt?: number;

  due: number;
  srs: SrsSnapshot;
}

export interface Review {
  id: string;
  cardId: string;
  at: number;
  rating: ReviewRating;
  correct: boolean | null;
  wasNew: boolean;
  elapsedMs: number;
}

export type GenerationStatus = "running" | "ok" | "partial" | "failed";

export interface GenerationRecord {
  id: string;
  at: number;
  provider: string;
  baseUrlHost: string;
  model: string;
  params: {
    sourceIds: string[];
    chunkIds: string[];
    types: CardType[];
    cardsPerChunk: number | "auto";
    promptVersion: string;
  };
  status: GenerationStatus;
  cardIds: string[];
  failedChunkIds?: string[];
  rejected?: { reason: string; count: number }[];
  tokens?: { input?: number; output?: number };
  error?: string;
}

export interface KvEntry {
  key: string;
  value: unknown;
}

/* -------------------------------------------------------------------------- */
/* AI output shape (semantic rules live in lib/ai/validate.ts)                */
/* -------------------------------------------------------------------------- */

export interface GeneratedCard {
  type: CardType;
  question: string;
  answer: string;
  options?: string[];
  answerIndex?: number;
  explanation: string;
  quote: string;
  tags: string[];
  difficulty: 1 | 2 | 3;
}

export const GeneratedCardEnvelopeSchema = z.object({
  cards: z.array(z.unknown()).max(40),
});

/* -------------------------------------------------------------------------- */
/* Zod schemas — backup import + AI output                                    */
/* -------------------------------------------------------------------------- */

const idSchema = z.string().min(1).max(160);
const titleSchema = z.string().min(1).max(400);
const timestampSchema = z.number().finite().nonnegative();
const tagSchema = z.string().max(60);

const srsSchema = z.object({
  stability: z.number().finite().nonnegative(),
  difficulty: z.number().finite().nonnegative(),
  elapsedDays: z.number().finite().nonnegative().default(0),
  scheduledDays: z.number().finite().nonnegative().default(0),
  reps: z.number().int().nonnegative().default(0),
  lapses: z.number().int().nonnegative().default(0),
  state: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  lastReview: timestampSchema.optional(),
  learningSteps: z.number().int().nonnegative().optional(),
});

export const SourceDocSchema = z.object({
  id: idSchema,
  title: titleSchema,
  content: z.string().max(2_000_000),
  contentHash: z.string().min(1).max(128),
  revision: z.number().int().nonnegative(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  charCount: z.number().int().nonnegative(),
  tags: z.array(tagSchema).max(30).default([]),
  archived: z.boolean().optional(),
});

export const StudyCardSchema = z.object({
  id: idSchema,
  sourceId: idSchema,
  chunkId: idSchema.optional(),
  type: z.enum(CARD_TYPES),
  question: z.string().min(1).max(1000),
  answer: z.string().min(1).max(2000),
  options: z.tuple([z.string().max(500), z.string().max(500), z.string().max(500), z.string().max(500)]).optional(),
  answerIndex: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]).optional(),
  explanation: z.string().max(3000),
  quote: z.string().max(1000),
  tags: z.array(tagSchema).max(20).default([]),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  source: z.enum(["ai", "seed", "manual"]),
  model: z.string().max(300).optional(),
  generationId: idSchema.optional(),
  sourceRevision: z.number().int().nonnegative(),
  headingPath: z.array(z.string().max(400)).max(20).optional(),
  contentHash: z.string().min(1).max(128),
  createdAt: timestampSchema,
  stale: z.boolean().optional(),
  flagged: z.boolean().optional(),
  suspended: z.boolean().optional(),
  editedAt: timestampSchema.optional(),
  lastShownAt: timestampSchema.optional(),
  due: timestampSchema,
  srs: srsSchema,
});

export const ReviewSchema = z.object({
  id: idSchema,
  cardId: idSchema,
  at: timestampSchema,
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  correct: z.boolean().nullable(),
  wasNew: z.boolean(),
  elapsedMs: z.number().finite().nonnegative(),
});

export const GenerationRecordSchema = z.object({
  id: idSchema,
  at: timestampSchema,
  provider: z.string().max(200),
  baseUrlHost: z.string().max(300),
  model: z.string().max(300),
  params: z.object({
    sourceIds: z.array(idSchema).max(2000),
    chunkIds: z.array(idSchema).max(2000),
    types: z.array(z.enum(CARD_TYPES)).max(3),
    cardsPerChunk: z.union([z.number().int().min(1).max(8), z.literal("auto")]),
    promptVersion: z.string().max(40),
  }),
  status: z.enum(["running", "ok", "partial", "failed"]),
  cardIds: z.array(idSchema).max(20_000),
  failedChunkIds: z.array(idSchema).max(2000).optional(),
  rejected: z.array(z.object({ reason: z.string().max(80), count: z.number().int().nonnegative() })).max(100).optional(),
  tokens: z
    .object({
      input: z.number().int().nonnegative().optional(),
      output: z.number().int().nonnegative().optional(),
    })
    .optional(),
  error: z.string().max(2000).optional(),
});

/** Top-level backup envelope. Items are validated one by one during import so a few
 *  corrupted entries are skipped rather than rejecting the whole file. */
export const BackupEnvelopeSchema = z.object({
  app: z.literal("FlashTok"),
  schemaVersion: z.literal(1),
  exportedAt: z.string().optional(),
  sources: z.array(z.unknown()).max(1000),
  cards: z.array(z.unknown()).max(50_000),
  reviews: z.array(z.unknown()).max(200_000),
  generations: z.array(z.unknown()).max(5000).optional(),
});

export interface FlashTokBackup {
  app: "FlashTok";
  schemaVersion: 1;
  exportedAt: string;
  sources: SourceDoc[];
  cards: StudyCard[];
  reviews: Review[];
  generations: GenerationRecord[];
}

export type ParsedBackup = {
  sources: SourceDoc[];
  cards: StudyCard[];
  reviews: Review[];
  generations: GenerationRecord[];
  skipped: { sources: number; cards: number; reviews: number; generations: number };
  problems: string[];
};
