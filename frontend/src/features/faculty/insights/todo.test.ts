import { describe, expect, it } from "vitest";

import type { AssessmentOut, OfferingOut } from "./api";
import { buildTodos } from "./todo";

const offering = { id: "o1", course_id: "c1" } as OfferingOut;
const base = { offering_id: "o1", delivery: "online", pending_marking: 0, pending_revaluations: 0, analysed_at: null, opens_at: null, closes_at: null } as unknown as AssessmentOut;
const todos = (a: Partial<AssessmentOut>, analysed: boolean | undefined = false) =>
  buildTodos({
    offerings: [offering],
    assessments: { o1: [{ ...base, id: "a1", ...a } as AssessmentOut] },
    analysed: { a1: analysed },
    reviewCounts: {},
    now: Date.parse("2026-11-29T00:00:00Z"),
  }).map((t) => [t.kind, t.count]);

describe("buildTodos", () => {
  it("asks for marking, not analysis or release, while written answers wait", () => {
    expect(todos({ status: "closed", pending_marking: 22 })).toEqual([["mark", 22]]);
    expect(todos({ status: "closed" })).toEqual([
      ["analyse", undefined],
      ["release", undefined],
    ]);
  });

  it("asks for marks entry once a paper test has been written, never to close a window", () => {
    const paper = { status: "published", delivery: "paper", opens_at: "2026-11-27T04:30:00Z", closes_at: "2026-11-27T07:30:00Z" } as const;
    expect(todos(paper)).toEqual([["marks_entry", undefined]]);
    expect(todos({ ...paper, opens_at: "2026-12-02T04:30:00Z" })).toEqual([]); // exam not written yet
  });

  it("asks to answer re-mark requests, and lists moderation work for colleagues until it's done", () => {
    expect(todos({ status: "results_released", pending_revaluations: 2 }, true)).toEqual([["revaluation", 2]]);
    const assigned = [
      { assessment_id: "x", title: "Class Test 2", short_code: "CT-2", teacher: "Dr. Meera Iyer", sample_total: 7, second_marked: 0 },
      { assessment_id: "y", title: "Written Test 1", short_code: "WT-1", teacher: "Dr. Meera Iyer", sample_total: 18, second_marked: 18 },
    ];
    const list = buildTodos({ offerings: [], assessments: {}, analysed: {}, reviewCounts: {}, moderation: assigned });
    expect(list.map((t) => [t.kind, t.moderation?.name])).toEqual([["moderate", "CT-2 · Class Test 2"]]);
  });
});
