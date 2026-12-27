import { describe, expect, it } from "vitest";
import { makeCard, makeReview, srsFor } from "../../tests/fixtures";
import {
  COOLDOWN_MS,
  buildQueue,
  eligibleNewCards,
  isCoolingDown,
  remainingNewCards,
  reviewedNewToday,
} from "./queue";

const NOW = new Date(2026, 0, 15, 12, 0, 0).getTime();
const MIN = 60 * 1000;

function card(overrides: Parameters<typeof makeCard>[0] = {}) {
  return makeCard({ createdAt: NOW, due: NOW, ...overrides });
}

describe("buildQueue", () => {
  it("puts due cards first in due-ascending order, then new cards", () => {
    const dueLater = card({
      id: "due-later",
      due: NOW - 1000,
      srs: srsFor({ state: 2, reps: 3 }),
    });
    const dueEarlier = card({
      id: "due-earlier",
      due: NOW - 5000,
      srs: srsFor({ state: 2, reps: 3 }),
    });
    const newLate = card({ id: "new-late", createdAt: NOW - 1000 });
    const newEarly = card({ id: "new-early", createdAt: NOW - 3000 });
    const future = card({
      id: "future",
      due: NOW + MIN,
      srs: srsFor({ state: 2, reps: 1 }),
    });

    const queue = buildQueue({
      cards: [newLate, dueLater, future, newEarly, dueEarlier],
      reviews: [],
      now: NOW,
      dailyNewLimit: 10,
    });
    expect(queue.map((item) => item.id)).toEqual([
      "due-earlier",
      "due-later",
      "new-early",
      "new-late",
    ]);
  });

  it("limits new cards by the daily allowance and counts reviews with wasNew", () => {
    const cards = [
      card({ id: "new-1", createdAt: NOW - 3000 }),
      card({ id: "new-2", createdAt: NOW - 2000 }),
      card({ id: "new-3", createdAt: NOW - 1000 }),
    ];
    const reviews = [makeReview({ wasNew: true, at: NOW - 1000 })];

    const queue = buildQueue({ cards, reviews, now: NOW, dailyNewLimit: 2 });
    expect(queue.map((item) => item.id)).toEqual(["new-1"]);
    expect(reviewedNewToday(reviews, NOW)).toBe(1);
    expect(remainingNewCards({ cards, reviews, now: NOW, dailyNewLimit: 2 })).toBe(2);
  });

  it("returns no new cards when the allowance is exhausted", () => {
    const cards = [card({ id: "new-1" })];
    const reviews = [
      makeReview({ wasNew: true, at: NOW - 1000 }),
      makeReview({ wasNew: true, at: NOW - 500 }),
    ];
    expect(buildQueue({ cards, reviews, now: NOW, dailyNewLimit: 2 })).toEqual([]);
    expect(remainingNewCards({ cards, reviews, now: NOW, dailyNewLimit: 2 })).toBe(1);
  });

  it("only counts new-card reviews from today", () => {
    const yesterday = NOW - 24 * 60 * 60 * 1000;
    const reviews = [
      makeReview({ wasNew: true, at: yesterday }),
      makeReview({ wasNew: false, at: NOW - 1000 }),
    ];
    expect(reviewedNewToday(reviews, NOW)).toBe(0);
  });

  it("excludes stale, suspended, flagged and recently shown cards", () => {
    const cards = [
      card({ id: "ok", createdAt: NOW - 3000 }),
      card({ id: "stale", stale: true }),
      card({ id: "suspended", suspended: true }),
      card({ id: "flagged", flagged: true }),
      card({ id: "cooling", lastShownAt: NOW - 5 * MIN }),
      card({ id: "cooled", lastShownAt: NOW - COOLDOWN_MS - 1, createdAt: NOW - 1000 }),
    ];
    const queue = buildQueue({ cards, reviews: [], now: NOW, dailyNewLimit: 10 });
    expect(queue.map((item) => item.id)).toEqual(["ok", "cooled"]);
  });

  it("applies source and type filters", () => {
    const a = card({ id: "a", sourceId: "s1", type: "qa" });
    const b = card({ id: "b", sourceId: "s2", type: "qa" });
    const c = card({ id: "c", sourceId: "s1", type: "mcq" });
    const queue = buildQueue({
      cards: [a, b, c],
      reviews: [],
      now: NOW,
      dailyNewLimit: 10,
      filters: { sourceIds: ["s1"], types: ["mcq"] },
    });
    expect(queue.map((item) => item.id)).toEqual(["c"]);
  });

  it("honours excludeIds for cards skipped in this session", () => {
    const cards = [card({ id: "a" }), card({ id: "b" })];
    const queue = buildQueue({
      cards,
      reviews: [],
      now: NOW,
      dailyNewLimit: 10,
      excludeIds: new Set(["a"]),
    });
    expect(queue.map((item) => item.id)).toEqual(["b"]);
  });

  it("filters due cards by cooldown as well", () => {
    const due = card({
      id: "due",
      due: NOW - 1000,
      srs: srsFor({ state: 2, reps: 2 }),
      lastShownAt: NOW - MIN,
    });
    expect(isCoolingDown(due, NOW)).toBe(true);
    expect(buildQueue({ cards: [due], reviews: [], now: NOW, dailyNewLimit: 10 })).toEqual([]);
  });

  it("exposes eligible new cards before the daily limit", () => {
    const cards = [card({ id: "a" }), card({ id: "b", lastShownAt: NOW - MIN })];
    expect(eligibleNewCards(cards, { now: NOW }).map((item) => item.id)).toEqual(["a"]);
  });
});
