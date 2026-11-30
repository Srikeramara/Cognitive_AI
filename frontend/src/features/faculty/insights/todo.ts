/** Builds the faculty to-do list from classes, assessments, analysis status and review queues. Pure, so it is easy to reason about. */
import type { AssessmentOut, OfferingOut } from "./api";

export type TodoKind = "close" | "mark" | "marks_entry" | "revaluation" | "moderate" | "analyse" | "release" | "review" | "draft" | "live";

export interface Todo {
  id: string;
  kind: TodoKind;
  assessment?: AssessmentOut;
  offering?: OfferingOut;
  courseId?: string;
  count?: number;
  /** Moderation for a colleague: what to second-mark. */
  moderation?: { assessmentId: string; name: string; teacher: string; done: number; total: number };
}

export interface ModerationAssignment {
  assessment_id: string;
  title: string;
  short_code: string | null;
  teacher: string;
  sample_total: number;
  second_marked: number;
}

const ORDER: Record<TodoKind, number> = { close: 0, mark: 1, marks_entry: 2, revaluation: 3, moderate: 4, analyse: 5, release: 6, review: 7, draft: 8, live: 9 };

export function buildTodos({
  offerings,
  assessments,
  analysed,
  reviewCounts,
  moderation = [],
  now = Date.now(),
}: {
  offerings: OfferingOut[];
  assessments: Record<string, AssessmentOut[] | undefined>;
  /** assessmentId → true (analysed), false (no analysis yet), undefined (still checking). */
  analysed: Record<string, boolean | undefined>;
  reviewCounts: Record<string, number | undefined>;
  moderation?: ModerationAssignment[];
  now?: number;
}): Todo[] {
  const out: Todo[] = [];
  for (const offering of offerings) {
    for (const a of assessments[offering.id] ?? []) {
      const closes = a.closes_at ? new Date(a.closes_at).getTime() : null;
      const opens = a.opens_at ? new Date(a.opens_at).getTime() : null;
      if (a.status === "draft") out.push({ id: `draft-${a.id}`, kind: "draft", assessment: a, offering });
      else if (a.status === "published" && a.delivery === "paper") {
        // Written in the exam hall: once the exam date has passed, the next step is entering marks.
        if (opens === null || opens <= now) out.push({ id: `marks-${a.id}`, kind: "marks_entry", assessment: a, offering });
      } else if (a.status === "published") {
        if (closes !== null && closes < now) out.push({ id: `close-${a.id}`, kind: "close", assessment: a, offering });
        else if (opens === null || opens <= now) out.push({ id: `live-${a.id}`, kind: "live", assessment: a, offering });
      } else if (a.status === "closed" && a.pending_marking > 0) {
        // Results can't be released (and the analysis would miss marks) until every written answer is marked.
        out.push({ id: `mark-${a.id}`, kind: "mark", assessment: a, offering, count: a.pending_marking });
      } else if (a.status === "closed") {
        if (analysed[a.id] === false) out.push({ id: `analyse-${a.id}`, kind: "analyse", assessment: a, offering });
        out.push({ id: `release-${a.id}`, kind: "release", assessment: a, offering });
      } else if (a.status === "results_released") {
        if (a.pending_revaluations > 0)
          out.push({ id: `revaluation-${a.id}`, kind: "revaluation", assessment: a, offering, count: a.pending_revaluations });
        if (analysed[a.id] === false) out.push({ id: `analyse-${a.id}`, kind: "analyse", assessment: a, offering });
      }
    }
  }
  for (const m of moderation) {
    if (m.second_marked >= m.sample_total) continue;
    out.push({
      id: `moderate-${m.assessment_id}`,
      kind: "moderate",
      moderation: {
        assessmentId: m.assessment_id,
        name: m.short_code ? `${m.short_code} · ${m.title}` : m.title,
        teacher: m.teacher,
        done: m.second_marked,
        total: m.sample_total,
      },
    });
  }
  const seenCourses = new Set<string>();
  for (const offering of offerings) {
    if (seenCourses.has(offering.course_id)) continue;
    seenCourses.add(offering.course_id);
    const count = reviewCounts[offering.course_id];
    if (count) out.push({ id: `review-${offering.course_id}`, kind: "review", offering, courseId: offering.course_id, count });
  }
  return out.sort((x, y) => ORDER[x.kind] - ORDER[y.kind]);
}

/** Assessments worth checking for analysis: closed or released. */
export function needsAnalysisCheck(a: AssessmentOut): boolean {
  return a.status === "closed" || a.status === "results_released";
}

export function assessmentName(a: Pick<AssessmentOut, "short_code" | "title">): string {
  return a.short_code ? `${a.short_code} · ${a.title}` : a.title;
}

export function greeting(name: string, now = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(now));
  const part = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const m = name.match(/^(Dr|Prof)\.?\s+(.+)$/i);
  const display = m ? `${m[1]}. ${m[2].split(/\s+/).slice(-1)[0]}` : name.split(/\s+/)[0];
  return `${part}, ${display}`;
}
