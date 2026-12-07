import { describe, expect, it, vi } from "vitest";
import { countByDay, dayKey, streaks } from "./streak";

// local-time helpers, so the tests mean the same thing in every time zone
const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);
const iso = (y: number, m: number, d: number, h = 12) => day(y, m, d, h).toISOString();
const solvedOn = (...days: [number, number, number][]) => countByDay(days.map(([y, m, d]) => iso(y, m, d)));
const NOW = day(2026, 12, 7, 18);

describe("countByDay", () => {
  it("counts solves per local day and skips empty or broken dates", () => {
    const by = countByDay([iso(2026, 12, 7, 9), iso(2026, 12, 7, 21), iso(2026, 12, 6), null, undefined, "not a date"]);
    expect(by.get("2026-12-07")).toBe(2);
    expect(by.get("2026-12-06")).toBe(1);
    expect(by.size).toBe(2);
  });

  it("files a solve under the visitor's own day, not UTC's", () => {
    vi.stubEnv("TZ", "Asia/Kolkata");
    // 20:00 UTC on the 6th is 01:30 on the 7th in India
    expect([...countByDay(["2026-12-06T20:00:00.000Z"]).keys()]).toEqual(["2026-12-07"]);
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect([...countByDay(["2026-12-06T20:00:00.000Z"]).keys()]).toEqual(["2026-12-06"]);
  });
});

describe("streaks", () => {
  it("counts the run of days ending today", () => {
    expect(streaks(solvedOn([2026, 12, 5], [2026, 12, 6], [2026, 12, 7]), NOW)).toEqual({ current: 3, longest: 3, today: true });
  });

  it("keeps a streak alive until today ends", () => {
    expect(streaks(solvedOn([2026, 12, 4], [2026, 12, 5], [2026, 12, 6]), NOW)).toEqual({ current: 3, longest: 3, today: false });
  });

  it("loses the streak after a whole day without a solve", () => {
    expect(streaks(solvedOn([2026, 12, 4], [2026, 12, 5]), NOW).current).toBe(0);
  });

  it("remembers the longest run", () => {
    const by = solvedOn([2026, 11, 1], [2026, 11, 2], [2026, 11, 3], [2026, 11, 4], [2026, 12, 6], [2026, 12, 7]);
    expect(streaks(by, NOW)).toEqual({ current: 2, longest: 4, today: true });
  });

  it("runs across the end of a month and a year", () => {
    expect(streaks(solvedOn([2026, 11, 30], [2026, 12, 1]), day(2026, 12, 1)).current).toBe(2);
    expect(streaks(solvedOn([2026, 12, 31], [2027, 1, 1]), day(2027, 1, 1)).current).toBe(2);
  });

  it("is not fooled by a 25-hour day when the clocks change", () => {
    vi.stubEnv("TZ", "America/New_York");
    // clocks went back on 1 November 2026 in New York
    const by = countByDay([iso(2026, 10, 31, 23), iso(2026, 11, 1, 23), iso(2026, 11, 2, 1)]);
    expect(streaks(by, day(2026, 11, 2, 20))).toEqual({ current: 3, longest: 3, today: true });
  });

  it("is all zeros with no solves", () => {
    expect(streaks(new Map(), NOW)).toEqual({ current: 0, longest: 0, today: false });
  });

  it("names days as YYYY-MM-DD", () => {
    expect(dayKey(day(2026, 1, 5))).toBe("2026-01-05");
  });
});
