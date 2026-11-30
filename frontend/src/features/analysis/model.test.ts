import { describe, expect, it } from "vitest";

import { patternStreak } from "./model";

describe("patternStreak", () => {
  it("skips tests without timing (paper, capture off) instead of breaking the streak", () => {
    // Arjun: UT-2, UT-3 and MSE-1 were "correct but slow"; WT-1 and the paper UT-4P had no timing.
    const points = ["slow_and_incorrect", "correct_but_slow", "insufficient_data", "insufficient_data", "correct_but_slow", "correct_but_slow"].map(
      (pattern) => ({ pattern }),
    );
    expect(patternStreak(points)).toEqual({ latest: { pattern: "correct_but_slow" }, streak: 3 });
  });

  it("stops at a different pattern and ignores unanalysed tests", () => {
    const points = [{ pattern: "fluent" }, { pattern: null }, { pattern: "correct_but_slow" }];
    expect(patternStreak(points).streak).toBe(1);
    expect(patternStreak([{ pattern: "insufficient_data" }])).toEqual({ latest: undefined, streak: 0 });
  });
});
