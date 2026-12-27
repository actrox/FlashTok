import { isQueueActive } from "./learning/queue";
import type { Review, SourceDoc, StudyCard } from "./schema";
import {
  addLocalDays,
  endOfLocalDay,
  localDayKey,
  startOfLocalDay,
} from "./time";

export interface DayCount {
  key: string;
  label: string;
  count: number;
  isToday: boolean;
}

export interface SourceStat {
  sourceId: string;
  title: string;
  cardCount: number;
  dueNow: number;
  dueToday: number;
  staleCount: number;
  suspendedCount: number;
  flaggedCount: number;
  distribution: { new: number; learning: number; review: number };
}

export interface StatsSummary {
  totalCards: number;
  dueNow: number;
  /** Non-new cards due at any time today (queue prefers due-now cards). */
  todayDue: number;
  reviewedToday: number;
  newToday: number;
  /** Active new cards waiting in the library (before the daily limit is applied). */
  pendingNew: number;
  totalReviews: number;
  rememberRate: number | null;
  mcqAttempted: number;
  mcqCorrect: number;
  mcqFirstAccuracy: number | null;
  streak: number;
  last7Days: DayCount[];
  perSource: SourceStat[];
}

export interface StatsInput {
  cards: StudyCard[];
  reviews: Review[];
  sources: SourceDoc[];
  now: number;
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

export function computeStreak(reviews: Review[], now: number): number {
  const days = new Set(
    reviews.filter((review) => review.at <= now).map((review) => localDayKey(review.at)),
  );
  let cursor = now;
  if (!days.has(localDayKey(cursor))) {
    cursor = addLocalDays(cursor, -1);
    if (!days.has(localDayKey(cursor))) return 0;
  }
  let streak = 0;
  while (days.has(localDayKey(cursor)) && streak < 10_000) {
    streak += 1;
    cursor = addLocalDays(cursor, -1);
  }
  return streak;
}

/** First-attempt accuracy for MCQ cards. Each card's earliest review is its first answer. */
export function computeMcqFirstAccuracy(
  cards: StudyCard[],
  reviews: Review[],
): { attempted: number; correct: number; accuracy: number | null } {
  const mcqIds = new Set(cards.filter((card) => card.type === "mcq").map((card) => card.id));
  const firstByCard = new Map<string, Review>();
  for (const review of reviews) {
    if (!mcqIds.has(review.cardId) || review.correct === null) continue;
    const previous = firstByCard.get(review.cardId);
    if (!previous || review.at < previous.at) firstByCard.set(review.cardId, review);
  }
  const attempted = firstByCard.size;
  let correct = 0;
  for (const review of firstByCard.values()) if (review.correct) correct += 1;
  return { attempted, correct, accuracy: attempted > 0 ? correct / attempted : null };
}

export function computeStats({ cards, reviews, sources, now }: StatsInput): StatsSummary {
  const start = startOfLocalDay(now);
  const end = endOfLocalDay(now);
  const reviewsToday = reviews.filter((review) => review.at >= start && review.at < end);
  const reviewedToday = reviewsToday.length;
  const newToday = reviewsToday.filter((review) => review.wasNew).length;
  const pendingNew = cards.filter((card) => isQueueActive(card) && card.srs.state === 0).length;
  const totalReviews = reviews.length;
  const remembered = reviews.filter((review) => review.rating >= 3).length;

  const dueNow = cards.filter(
    (card) => isQueueActive(card) && card.srs.state !== 0 && card.due <= now,
  ).length;
  const todayDue = cards.filter(
    (card) => isQueueActive(card) && card.srs.state !== 0 && card.due <= end,
  ).length;

  const activeForMcq = computeMcqFirstAccuracy(cards, reviews);

  const last7Days: DayCount[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const dayStart = startOfLocalDay(addLocalDays(now, offset));
    const dayEnd = endOfLocalDay(dayStart);
    const dayReviews = reviews.filter((review) => review.at >= dayStart && review.at < dayEnd);
    last7Days.push({
      key: localDayKey(dayStart),
      label: WEEKDAYS[new Date(dayStart).getDay()],
      count: dayReviews.length,
      isToday: offset === 0,
    });
  }

  const perSource: SourceStat[] = sources.map((source) => {
    const own = cards.filter((card) => card.sourceId === source.id);
    const active = own.filter(isQueueActive);
    return {
      sourceId: source.id,
      title: source.title,
      cardCount: own.length,
      dueNow: active.filter((card) => card.srs.state !== 0 && card.due <= now).length,
      dueToday: active.filter((card) => card.srs.state !== 0 && card.due <= end).length,
      staleCount: own.filter((card) => card.stale).length,
      suspendedCount: own.filter((card) => card.suspended).length,
      flaggedCount: own.filter((card) => card.flagged).length,
      distribution: {
        new: own.filter((card) => card.srs.state === 0).length,
        learning: own.filter((card) => card.srs.state === 1 || card.srs.state === 3).length,
        review: own.filter((card) => card.srs.state === 2).length,
      },
    };
  });
  perSource.sort((a, b) => b.dueNow - a.dueNow || b.cardCount - a.cardCount || a.title.localeCompare(b.title));

  return {
    totalCards: cards.length,
    dueNow,
    todayDue,
    reviewedToday,
    newToday,
    pendingNew,
    totalReviews,
    rememberRate: totalReviews > 0 ? remembered / totalReviews : null,
    mcqAttempted: activeForMcq.attempted,
    mcqCorrect: activeForMcq.correct,
    mcqFirstAccuracy: activeForMcq.accuracy,
    streak: computeStreak(reviews, now),
    last7Days,
    perSource,
  };
}

export function formatPercent(value: number | null): string {
  if (value === null || Number.isNaN(value)) return "—";
  return `${Math.round(value * 100)}%`;
}
