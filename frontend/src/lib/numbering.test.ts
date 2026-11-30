import { describe, expect, it } from "vitest";

import { itemLabels, qLabel } from "./numbering";

describe("itemLabels", () => {
  it("numbers either/or alternatives 5(a), 5(b) without using up a number (same rule as the API)", () => {
    expect(itemLabels([null, null, null, null, "5", "5", null])).toEqual(["1", "2", "3", "4", "5(a)", "5(b)", "6"]);
    expect(itemLabels(["A", "B", "A", "lonely", "B", "A"])).toEqual(["1(a)", "2(a)", "1(b)", "3", "2(b)", "1(c)"]);
  });

  it("formats a position with the labels the analysis sends", () => {
    expect(qLabel(6, { "5": "5(a)", "6": "5(b)" })).toBe("Q5(b)");
    expect(qLabel(3)).toBe("Q3");
  });
});
