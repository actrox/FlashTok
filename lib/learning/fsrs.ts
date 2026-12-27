import { Rating, State, createEmptyCard, fsrs, type Card, type Grade } from "ts-fsrs";
import type { ReviewRating, SrsSnapshot, SrsStateNumber, StudyCard } from "../schema";

/** Deterministic scheduler: intervals are not fuzzed, so previews match the stored result. */
const scheduler = fsrs({ enable_fuzz: false });

export const DAY_MS = 24 * 60 * 60 * 1000;

function nodeToCard(card: Pick<StudyCard, "due" | "srs">): Card {
  const state = card.srs.state as unknown as State;
  return {
    due: new Date(card.due),
    stability: card.srs.stability,
    difficulty: card.srs.difficulty,
    scheduled_days: card.srs.scheduledDays,
    learning_steps: card.srs.learningSteps ?? 0,
    reps: card.srs.reps,
    lapses: card.srs.lapses,
    state,
    ...(typeof card.srs.lastReview === "number" ? { last_review: new Date(card.srs.lastReview) } : {}),
  };
}

function cardToSrs(card: Card, previous?: SrsSnapshot, now = Date.now()): SrsSnapshot {
  return {
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: previous?.lastReview
      ? Math.max(0, Math.floor((now - previous.lastReview) / DAY_MS))
      : 0,
    scheduledDays: card.scheduled_days,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as unknown as SrsStateNumber,
    ...(card.last_review ? { lastReview: card.last_review.getTime() } : {}),
    learningSteps: card.learning_steps,
  };
}

export function newSrsSnapshot(now: number): SrsSnapshot {
  const empty = createEmptyCard(new Date(now));
  return {
    stability: empty.stability,
    difficulty: empty.difficulty,
    elapsedDays: 0,
    scheduledDays: empty.scheduled_days,
    reps: empty.reps,
    lapses: empty.lapses,
    state: empty.state as unknown as SrsStateNumber,
    learningSteps: empty.learning_steps,
  };
}

export interface ScheduleResult {
  due: number;
  srs: SrsSnapshot;
}

export function scheduleReview(
  card: Pick<StudyCard, "due" | "srs">,
  rating: ReviewRating,
  now: number,
): ScheduleResult {
  const preview = scheduler.repeat(nodeToCard(card), new Date(now));
  const item = preview[rating as Grade];
  return {
    due: item.card.due.getTime(),
    srs: cardToSrs(item.card, card.srs, now),
  };
}

export interface PreviewInterval {
  due: number;
  label: string;
  scheduledDays: number;
  minutes: number;
}

export function formatInterval(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小时`;
  const days = Math.round(ms / DAY_MS);
  if (days < 30) return `${days} 天`;
  if (days < 365) return `${Math.round(days / 30)} 个月`;
  return `${Math.round(days / 365)} 年`;
}

/** Next interval for each rating, using the same deterministic scheduler. */
export function previewIntervals(
  card: Pick<StudyCard, "due" | "srs">,
  now: number,
): Record<ReviewRating, PreviewInterval> {
  const preview = scheduler.repeat(nodeToCard(card), new Date(now));
  const out = {} as Record<ReviewRating, PreviewInterval>;
  for (const rating of [1, 2, 3, 4] as const) {
    const item = preview[rating as Grade];
    const due = item.card.due.getTime();
    out[rating] = {
      due,
      label: formatInterval(due - now),
      scheduledDays: item.card.scheduled_days,
      minutes: Math.max(1, Math.round((due - now) / 60_000)),
    };
  }
  return out;
}

/** Convenience for new cards. */
export function createNewCardTiming(now: number): { due: number; srs: SrsSnapshot } {
  return { due: now, srs: newSrsSnapshot(now) };
}
