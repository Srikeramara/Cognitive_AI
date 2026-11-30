/** Vocabulary for authoring screens, so a status or tag always reads and looks the same. */
import type { Tone } from "@/components/ui";

import type { AssessmentStatus, CourseDetail, QuestionStatus, QuestionType, Readiness } from "./api";

export const QUESTION_TYPE_LABEL: Record<QuestionType, string> = {
  mcq_single: "Single-correct MCQ",
  mcq_multi: "Multi-correct MCQ",
  numeric: "Numeric answer",
  short_answer: "Short answer",
  true_false: "True / false",
  assertion_reason: "Assertion–reason",
  long_answer: "Long answer",
};

export const QUESTION_TYPE_HINT: Record<QuestionType, string> = {
  mcq_single: "Students pick one option",
  mcq_multi: "Students pick every correct option",
  numeric: "Students type a number; auto-marked with a tolerance",
  short_answer: "A word or a few lines; auto-marked if it matches an accepted answer, otherwise by you",
  true_false: "Students choose True or False",
  assertion_reason: "Assertion (A) and Reason (R) with the four standard options (CBSE / NEET style)",
  long_answer: "Derivations, explanations, essays (2- to 16-mark answers); marked by you against a rubric",
};

export const DIFFICULTY_LABEL = { easy: "Easy", medium: "Medium", hard: "Hard" } as const;
export const DIFFICULTY_TONE: Record<string, Tone> = { easy: "teal", medium: "sky", hard: "violet" };
export const DEMAND_LABEL = { concept: "Concept", application: "Application" } as const;

export const QUESTION_STATUS: Record<QuestionStatus, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "slate" },
  in_review: { label: "In review", tone: "amber" },
  approved: { label: "Approved", tone: "green" },
  retired: { label: "Retired", tone: "rose" },
};

/** The inline actions offered for each status, in the order shown (first is the main one). */
export const QUESTION_ACTIONS: Record<QuestionStatus, { to: QuestionStatus; label: string }[]> = {
  draft: [
    { to: "in_review", label: "Send for review" },
    { to: "approved", label: "Approve" },
    { to: "retired", label: "Retire" },
  ],
  in_review: [
    { to: "approved", label: "Approve" },
    { to: "draft", label: "Back to draft" },
    { to: "retired", label: "Retire" },
  ],
  approved: [{ to: "retired", label: "Retire" }],
  retired: [{ to: "draft", label: "Restore" }],
};

export const ASSESSMENT_STATUS: Record<AssessmentStatus, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "slate" },
  published: { label: "Live", tone: "brand" },
  closed: { label: "Closed", tone: "amber" },
  results_released: { label: "Results released", tone: "teal" },
};

export const INSIGHT_POLICY_LABEL = {
  after_results: "With results (recommended)",
  immediately: "Immediately after submission",
  never: "Never (faculty only)",
} as const;

/** 90 → "1:30" */
export function mss(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return "—";
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/* ---------- Course readiness ---------- */

export type CourseTab = "syllabus" | "outcomes" | "materials";

export interface ReadinessStep {
  key: string;
  label: string;
  detail: string;
  done: boolean;
  tab: CourseTab;
  /** Link to another screen instead of a course tab. */
  to?: string;
  action: string;
}

/** Turn the readiness counters (and the course detail when available) into a setup checklist. */
export function readinessSteps(r: Readiness, course?: CourseDetail, materials?: number): ReadinessStep[] {
  const topics = course?.units.flatMap((u) => u.topics) ?? [];
  const unlinkedTopics = topics.filter((t) => t.course_outcome_ids.length === 0).length;
  const mappedCos = new Set(course?.co_po_mappings.map((m) => m.course_outcome_id) ?? []);
  const unmappedCos = course ? course.outcomes.filter((o) => !mappedCos.has(o.id)).length : 0;
  const unapprovedTopics = Math.round(r.topics - (r.topics * r.topics_approved_pct) / 100);
  const steps: ReadinessStep[] = [
    {
      key: "units",
      label: "Add syllabus units and topics",
      detail: r.units ? `${r.units} units · ${r.topics} topics` : "No units yet",
      done: r.units > 0 && r.topics > 0,
      tab: "syllabus",
      action: r.units ? "Add topics" : "Add a unit",
    },
    {
      key: "outcomes",
      label: "Define course outcomes (COs)",
      detail: r.outcomes ? `${r.outcomes} COs, ${Math.round(r.outcomes_approved_pct)}% approved` : "No COs yet",
      done: r.outcomes > 0 && r.outcomes_approved_pct >= 100,
      tab: "outcomes",
      action: "Add a CO",
    },
  ];
  if (course) {
    steps.push(
      {
        key: "topic-co",
        label: "Link every topic to a CO",
        detail: unlinkedTopics ? `${unlinkedTopics} topic(s) without a CO` : topics.length ? "All topics linked" : "No topics yet",
        done: topics.length > 0 && unlinkedTopics === 0,
        tab: "syllabus",
        action: "Review topics",
      },
      {
        key: "co-po",
        label: "Map COs to programme outcomes",
        detail: course.outcomes.length
          ? unmappedCos
            ? `${unmappedCos} CO(s) not mapped to any PO`
            : "Every CO is mapped"
          : "Add COs first",
        done: course.outcomes.length > 0 && unmappedCos === 0,
        tab: "outcomes",
        action: "Edit CO–PO matrix",
      },
    );
  }
  steps.push({
    key: "questions",
    label: "Build a tagged question bank",
    detail: r.questions
      ? `${r.questions} questions, ${Math.round(r.questions_fully_tagged_pct)}% mapped to a CO`
      : "No questions yet",
    done: r.questions >= 10 && r.questions_fully_tagged_pct >= 100,
    tab: "syllabus",
    to: course ? `/faculty/questions?course=${course.id}` : undefined,
    action: r.questions ? "Open question bank" : "Write questions",
  });
  if (materials !== undefined) {
    steps.push({
      key: "materials",
      label: "Upload course material (optional)",
      detail: materials ? `${materials} file(s) uploaded` : "Syllabus, notes or slides",
      done: materials > 0,
      tab: "materials",
      action: "Upload material",
    });
  }
  if (unapprovedTopics > 0) {
    const first = steps[0];
    first.detail += ` · ${unapprovedTopics} awaiting approval`;
  }
  return steps;
}
