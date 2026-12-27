import type { CardType, Review, StudyCard } from "../schema";
import { startOfLocalDay } from "../time";

export const COOLDOWN_MS = 10 * 60 * 1000;

export interface QueueFilter {
  sourceIds?: string[];
  types?: CardType[];
}

export interface BuildQueueOptions {
  cards: StudyCard[];
  reviews: Review[];
  now: number;
  dailyNewLimit: number;
  filters?: QueueFilter;
  cooldownMs?: number;
  /** Cards skipped in this session should not come back even before IndexedDB catches up. */
  excludeIds?: Iterable<string>;
}

export function isQueueActive(card: StudyCard): boolean {
  return !card.suspended && !card.stale && !card.flagged;
}

export function matchesQueueFilter(card: StudyCard, filters?: QueueFilter): boolean {
  if (!filters) return true;
  if (filters.sourceIds && filters.sourceIds.length > 0 && !filters.sourceIds.includes(card.sourceId)) {
    return false;
  }
  if (filters.types && filters.types.length > 0 && !filters.types.includes(card.type)) {
    return false;
  }
  return true;
}

export function isCoolingDown(card: StudyCard, now: number, cooldownMs = COOLDOWN_MS): boolean {
  return typeof card.lastShownAt === "number" && now - card.lastShownAt < cooldownMs;
}

export function reviewedNewToday(reviews: Review[], now: number): number {
  const start = startOfLocalDay(now);
  return reviews.filter((review) => review.wasNew && review.at >= start && review.at <= now).length;
}

export function eligibleNewCards(
  cards: StudyCard[],
  { now, filters, cooldownMs = COOLDOWN_MS, excludeIds }: Omit<BuildQueueOptions, "reviews" | "dailyNewLimit" | "cards">,
): StudyCard[] {
  const excluded = new Set(excludeIds ?? []);
  return cards
    .filter(
      (card) =>
        card.srs.state === 0 &&
        isQueueActive(card) &&
        matchesQueueFilter(card, filters) &&
        card.due <= now &&
        !isCoolingDown(card, now, cooldownMs) &&
        !excluded.has(card.id),
    )
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function dueCards(
  cards: StudyCard[],
  { now, filters, cooldownMs = COOLDOWN_MS, excludeIds }: Omit<BuildQueueOptions, "reviews" | "dailyNewLimit" | "cards">,
): StudyCard[] {
  const excluded = new Set(excludeIds ?? []);
  return cards
    .filter(
      (card) =>
        card.srs.state !== 0 &&
        isQueueActive(card) &&
        matchesQueueFilter(card, filters) &&
        card.due <= now &&
        !isCoolingDown(card, now, cooldownMs) &&
        !excluded.has(card.id),
    )
    .sort((a, b) => a.due - b.due || a.id.localeCompare(b.id));
}

/**
 * Daily queue: due cards first (due ascending), then new cards limited by the
 * daily allowance. Stale / suspended / flagged / recently shown cards are excluded.
 */
export function buildQueue(options: BuildQueueOptions): StudyCard[] {
  const { cards, reviews, now, dailyNewLimit } = options;
  const due = dueCards(cards, options);
  const newToday = reviewedNewToday(reviews, now);
  const allowance = Math.max(0, dailyNewLimit - newToday);
  const fresh = eligibleNewCards(cards, options).slice(0, allowance);
  return [...due, ...fresh];
}

/** How many MORE new cards could be introduced if the daily limit were raised. */
export function remainingNewCards(options: BuildQueueOptions): number {
  const { cards, reviews, now, dailyNewLimit } = options;
  const fresh = eligibleNewCards(cards, options);
  const newToday = reviewedNewToday(reviews, now);
  const allowance = Math.max(0, dailyNewLimit - newToday);
  return Math.max(0, fresh.length - allowance);
}
