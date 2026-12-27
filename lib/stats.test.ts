import { describe, expect, it } from "vitest";
import type { SourceDoc } from "./schema";
import { computeMcqFirstAccuracy, computeStreak, computeStats, formatPercent } from "./stats";
import { makeCard, makeReview, srsFor } from "../tests/fixtures";

const NOW = new Date(2026, 0, 15, 12, 0, 0).getTime();
const MIN = 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

const sourceA: SourceDoc = {
  id: "source-1",
  title: "资料一",
  content: "",
  contentHash: "h1",
  revision: 1,
  createdAt: NOW,
  updatedAt: NOW,
  charCount: 0,
  tags: [],
};
const sourceB: SourceDoc = { ...sourceA, id: "source-2", title: "资料二", contentHash: "h2" };

function card(overrides: Parameters<typeof makeCard>[0]) {
  return makeCard({ createdAt: NOW, ...overrides });
}

const cards = [
  card({
    id: "a",
    sourceId: "source-1",
    type: "qa",
    due: NOW + 60 * MIN, // due later today
    srs: srsFor({ state: 2, reps: 2 }),
  }),
  card({
    id: "b",
    sourceId: "source-2",
    type: "mcq",
    due: NOW - 1000,
    srs: srsFor({ state: 2, reps: 2 }),
  }),
  card({ id: "c", sourceId: "source-1", type: "qa" }), // new
  card({
    id: "d",
    sourceId: "source-1",
    type: "qa",
    due: NOW - DAY,
    stale: true,
    srs: srsFor({ state: 2, reps: 2 }),
  }),
  card({
    id: "e",
    sourceId: "source-1",
    type: "qa",
    due: NOW - 1000,
    suspended: true,
    srs: srsFor({ state: 2, reps: 2 }),
  }),
  card({
    id: "f",
    sourceId: "source-2",
    type: "mcq",
    due: NOW + DAY,
    srs: srsFor({ state: 2, reps: 2 }),
  }),
  card({
    id: "g",
    sourceId: "source-2",
    type: "qa",
    due: NOW - DAY,
    srs: srsFor({ state: 3, reps: 3 }),
  }),
];

const reviews = [
  makeReview({ cardId: "b", at: NOW - 3 * DAY, rating: 1, correct: false }),
  makeReview({ cardId: "b", at: NOW - 1000, rating: 4, correct: true }),
  makeReview({ cardId: "a", at: NOW - DAY, rating: 3 }),
  makeReview({ cardId: "c", at: NOW - 500, rating: 2, wasNew: true }),
  makeReview({ cardId: "g", at: NOW - 200, rating: 3 }),
];

describe("computeStats", () => {
  const stats = computeStats({ cards, reviews, sources: [sourceA, sourceB], now: NOW });

  it("counts due cards excluding new, stale, suspended and future cards", () => {
    expect(stats.dueNow).toBe(2); // b and g
    expect(stats.todayDue).toBe(3); // a, b, g
  });

  it("counts today's reviews and new cards", () => {
    expect(stats.reviewedToday).toBe(3);
    expect(stats.newToday).toBe(1);
    expect(stats.pendingNew).toBe(1);
    expect(stats.totalReviews).toBe(5);
  });

  it("calculates remember rate as Good+Easy / all reviews", () => {
    expect(stats.rememberRate).toBeCloseTo(3 / 5);
    expect(formatPercent(stats.rememberRate)).toBe("60%");
    expect(formatPercent(null)).toBe("—");
  });

  it("calculates first-attempt MCQ accuracy", () => {
    expect(stats.mcqAttempted).toBe(1);
    expect(stats.mcqCorrect).toBe(0);
    expect(stats.mcqFirstAccuracy).toBe(0);
  });

  it("calculates a consecutive-day streak ending today or yesterday", () => {
    expect(stats.streak).toBe(2);
    expect(computeStreak([], NOW)).toBe(0);
    expect(
      computeStreak([makeReview({ at: NOW - DAY, rating: 3 })], NOW),
    ).toBe(1);
    expect(
      computeStreak(
        [
          makeReview({ at: NOW - 2 * DAY, rating: 3 }),
          makeReview({ at: NOW - 3 * DAY, rating: 3 }),
        ],
        NOW,
      ),
    ).toBe(0);
    expect(
      computeStreak(
        [
          makeReview({ at: NOW - DAY, rating: 3 }),
          makeReview({ at: NOW - 2 * DAY, rating: 3 }),
          makeReview({ at: NOW - 3 * DAY, rating: 3 }),
        ],
        NOW,
      ),
    ).toBe(3);
  });

  it("builds the last 7 days series", () => {
    expect(stats.last7Days).toHaveLength(7);
    expect(stats.last7Days.map((day) => day.count)).toEqual([0, 0, 0, 1, 0, 1, 3]);
    expect(stats.last7Days[6].isToday).toBe(true);
  });

  it("aggregates per-source counts and distributions", () => {
    expect(stats.perSource.map((source) => source.sourceId)).toEqual(["source-2", "source-1"]);
    const one = stats.perSource.find((source) => source.sourceId === "source-1")!;
    expect(one.cardCount).toBe(4);
    expect(one.dueNow).toBe(0);
    expect(one.dueToday).toBe(1);
    expect(one.staleCount).toBe(1);
    expect(one.suspendedCount).toBe(1);
    expect(one.distribution).toEqual({ new: 1, learning: 0, review: 3 });
    const two = stats.perSource.find((source) => source.sourceId === "source-2")!;
    expect(two.cardCount).toBe(3);
    expect(two.dueNow).toBe(2);
    expect(two.distribution).toEqual({ new: 0, learning: 1, review: 2 });
  });
});

describe("computeMcqFirstAccuracy", () => {
  it("uses the earliest review per MCQ card", () => {
    const mcq = card({ id: "m", type: "mcq", srs: srsFor({ state: 2, reps: 2 }) });
    const result = computeMcqFirstAccuracy(
      [mcq],
      [
        makeReview({ cardId: "m", at: NOW, rating: 4, correct: true }),
        makeReview({ cardId: "m", at: NOW - DAY, rating: 1, correct: false }),
      ],
    );
    expect(result).toEqual({ attempted: 1, correct: 0, accuracy: 0 });
  });

  it("ignores non-MCQ cards and reviews without automatic correctness", () => {
    const qa = card({ id: "q", type: "qa", srs: srsFor({ state: 2, reps: 2 }) });
    const mcq = card({ id: "m", type: "mcq", srs: srsFor({ state: 2, reps: 2 }) });
    const result = computeMcqFirstAccuracy(
      [qa, mcq],
      [
        makeReview({ cardId: "q", at: NOW, correct: true }),
        makeReview({ cardId: "m", at: NOW, correct: null }),
      ],
    );
    expect(result).toEqual({ attempted: 0, correct: 0, accuracy: null });
  });
});
