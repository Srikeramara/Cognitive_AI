import { describe, expect, it } from "vitest";

import { level, share, standing } from "./api";
import { parseMarks } from "./EndSemesterModal";

describe("end-semester marks pasted from a spreadsheet", () => {
  it("reads tab, comma or space separated lines, and skips a header row and blank lines", () => {
    const parsed = parseMarks("Roll No\tMarks\n24CSE1001\t72\n\n24CSE1002, 45.5\n24CSE1003 60\n", 100);
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows).toEqual([
      { roll_number: "24CSE1001", marks: 72 },
      { roll_number: "24CSE1002", marks: 45.5 },
      { roll_number: "24CSE1003", marks: 60 },
    ]);
  });

  it("treats an empty mark, AB or a dash as no result, so the student is cleared rather than given 0", () => {
    const parsed = parseMarks("24CSE1001\t\n24CSE1002\tAB\n24CSE1003 -\n24CSE1004 0", 100);
    expect(parsed.rows.map((r) => r.marks)).toEqual([null, null, null, 0]);
  });

  it("names the line when a mark is above the maximum, not a number, or the line has too many parts", () => {
    const parsed = parseMarks("24CSE1001 130\n24CSE1002 sixty\n24CSE1003 40 50", 100);
    expect(parsed.rows).toEqual([]);
    expect(parsed.problems).toEqual([
      "Line 1: 24CSE1001 has 130, above the maximum of 100.",
      'Line 2: "sixty" is not a mark.',
      'Line 3: expected a roll number and one mark, found "24CSE1003 40 50".',
    ]);
  });
});

describe("attainment against the target", () => {
  it("is met at the target, close within half a level, and short beyond that", () => {
    expect(standing(2, 2)).toBe("met");
    expect(standing(1.8, 2)).toBe("close");
    expect(standing(1.5, 2)).toBe("close");
    expect(standing(1.28, 2)).toBe("short");
    expect(standing(null, 2)).toBe("none");
  });

  it("prints levels and shares without noise", () => {
    expect([level(2), level(1.28), level(null), share(66.7), share(60), share(undefined)]).toEqual(["2", "1.28", "–", "66.7%", "60%", "–"]);
  });
});
