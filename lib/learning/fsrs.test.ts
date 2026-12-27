import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  createNewCardTiming,
  formatInterval,
  newSrsSnapshot,
  previewIntervals,
  scheduleReview,
} from "./fsrs";

const NOW = new Date(2026, 0, 10, 9, 0, 0).getTime();

describe("FSRS adapter", () => {
  it("creates an empty new card snapshot", () => {
    const timing = createNewCardTiming(NOW);
    expect(timing.due).toBe(NOW);
    expect(timing.srs.state).toBe(0);
    expect(timing.srs.reps).toBe(0);
    expect(timing.srs.stability).toBe(0);
    expect(timing.srs.difficulty).toBe(0);
    expect(timing.srs.learningSteps).toBe(0);
    expect(timing.srs.lastReview).toBeUndefined();
  });

  it("schedules all four ratings and keeps the rating order of intervals", () => {
    const srs = newSrsSnapshot(NOW);
    const dueByRating = [1, 2, 3, 4].map(
      (rating) => scheduleReview({ due: NOW, srs }, rating as 1 | 2 | 3 | 4, NOW).due,
    );
    expect(dueByRating[0]).toBeLessThan(dueByRating[1]);
    expect(dueByRating[1]).toBeLessThan(dueByRating[2]);
    expect(dueByRating[2]).toBeLessThan(dueByRating[3]);
    expect(dueByRating[0]).toBeGreaterThan(NOW);
  });

  it("maps the schedule back into the serialisable snapshot", () => {
    const srs = newSrsSnapshot(NOW);
    const good = scheduleReview({ due: NOW, srs }, 3, NOW);
    expect(good.srs.state).toBe(1);
    expect(good.srs.reps).toBe(1);
    expect(good.srs.lastReview).toBe(NOW);
    expect(good.srs.learningSteps).toBe(1);
    expect(good.due).toBe(NOW + 10 * 60 * 1000);
    expect(good.srs.scheduledDays).toBe(0);

    const again = scheduleReview({ due: NOW, srs }, 1, NOW);
    expect(again.srs.state).toBe(1);
    expect(again.srs.lapses).toBe(0);

    const easy = scheduleReview({ due: NOW, srs }, 4, NOW);
    expect(easy.srs.state).toBe(2);
    expect(easy.srs.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(easy.due).toBeGreaterThan(NOW + DAY_MS * 2);
  });

  it("accumulates reviews and preserves FSRS state across calls", () => {
    const srs = newSrsSnapshot(NOW);
    const first = scheduleReview({ due: NOW, srs }, 3, NOW);
    const second = scheduleReview({ due: first.due, srs: first.srs }, 3, NOW + 20 * 60 * 1000);
    expect(second.srs.reps).toBe(2);
    expect(second.srs.state).toBe(2);
    expect(second.srs.lastReview).toBe(NOW + 20 * 60 * 1000);
    expect(second.due).toBeGreaterThan(NOW + 20 * 60 * 1000);
    expect(second.srs.elapsedDays).toBe(0);
  });

  it("previews the same intervals that will be stored", () => {
    const srs = newSrsSnapshot(NOW);
    const previews = previewIntervals({ due: NOW, srs }, NOW);
    for (const rating of [1, 2, 3, 4] as const) {
      const scheduled = scheduleReview({ due: NOW, srs }, rating, NOW);
      expect(previews[rating].due).toBe(scheduled.due);
      expect(previews[rating].minutes).toBeGreaterThan(0);
    }
    expect(previews[3].label).toContain("分钟");
    expect(previews[4].label).toContain("天");
  });

  it("formats intervals in minutes, hours, days, months and years", () => {
    expect(formatInterval(60_000)).toBe("1 分钟");
    expect(formatInterval(10 * 60_000)).toBe("10 分钟");
    expect(formatInterval(3 * 60 * 60_000)).toBe("3 小时");
    expect(formatInterval(2 * DAY_MS)).toBe("2 天");
    expect(formatInterval(45 * DAY_MS)).toBe("2 个月");
    expect(formatInterval(400 * DAY_MS)).toBe("1 年");
  });

  it("fuzz is disabled so previews are deterministic", () => {
    const srs = newSrsSnapshot(NOW);
    const first = previewIntervals({ due: NOW, srs }, NOW)[3].due;
    const second = previewIntervals({ due: NOW, srs }, NOW)[3].due;
    expect(first).toBe(second);
  });
});
