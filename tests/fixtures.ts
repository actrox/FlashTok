import { cardContentHash } from "../lib/hash";
import { newSrsSnapshot, scheduleReview } from "../lib/learning/fsrs";
import type { Review, ReviewRating, SrsSnapshot, StudyCard } from "../lib/schema";

let idCounter = 0;

export function makeCard(overrides: Partial<StudyCard> = {}): StudyCard {
  const now = overrides.createdAt ?? Date.now();
  const question = overrides.question ?? `测试问题 ${idCounter + 1} 的核心知识点是什么？`;
  const base: StudyCard = {
    id: overrides.id ?? `card-${++idCounter}`,
    sourceId: "source-1",
    chunkId: "chunk-1",
    type: "qa",
    question,
    answer: "这是一个测试答案。",
    explanation: "这是一段足够长的测试解析，用来说明知识点的原因。",
    quote: "这是一段来自资料的原文引用内容。",
    tags: ["测试"],
    difficulty: 2,
    source: "manual",
    sourceRevision: 1,
    contentHash: cardContentHash(question),
    createdAt: now,
    due: now,
    srs: newSrsSnapshot(now),
  };
  return {
    ...base,
    ...overrides,
    srs: overrides.srs ? { ...base.srs, ...overrides.srs } : base.srs,
    contentHash: overrides.contentHash ?? cardContentHash(overrides.question ?? question),
  };
}

export function srsFor(overrides: Partial<SrsSnapshot> = {}): SrsSnapshot {
  const base = newSrsSnapshot(Date.now());
  return { ...base, ...overrides };
}

export function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    id: overrides.id ?? `review-${++idCounter}`,
    cardId: overrides.cardId ?? "card-1",
    at: overrides.at ?? Date.now(),
    rating: (overrides.rating ?? 3) as ReviewRating,
    correct: overrides.correct ?? null,
    wasNew: overrides.wasNew ?? false,
    elapsedMs: overrides.elapsedMs ?? 1000,
  };
}

export function reviewWith(
  card: StudyCard,
  rating: ReviewRating,
  now: number,
): { card: StudyCard; review: Review } {
  const scheduled = scheduleReview(card, rating, now);
  return {
    card: { ...card, due: scheduled.due, srs: scheduled.srs, lastShownAt: now },
    review: makeReview({ cardId: card.id, at: now, rating, wasNew: card.srs.state === 0 }),
  };
}
