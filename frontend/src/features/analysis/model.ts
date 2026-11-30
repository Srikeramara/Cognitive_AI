/** Engine v2 shapes and vocabulary, shared by the student, faculty and admin views. */
import { qLabel, type QuestionLabels } from "@/lib/numbering";

export type Audience = "student" | "faculty";

export interface Finding {
  id: string;
  code: string;
  severity: "high" | "medium" | "low";
  confidence?: "high" | "medium" | "low";
  impact_marks: number;
  items: number[];
  positive: boolean;
  topic?: string | null;
  audience?: string[];
  evidence?: Record<string, unknown>;
  student_text?: string;
  student_action?: string;
  faculty_text?: string;
  faculty_action?: string;
  /** Student-safe view uses these two instead. */
  text?: string;
  action?: string;
}

export interface MarksImpact {
  total_lost: number;
  recoverable: number;
  causes: { cause: string; marks: number; items: number[] }[];
}

export interface Mastery {
  topic: string;
  label: "secure" | "developing" | "not_yet" | "insufficient";
  mean: number;
  lower: number;
  upper: number;
  evidence: number;
  trend: "improving" | "slipping" | "steady" | null;
  now: number | null;
  before?: number | null;
}

export interface RootCause {
  root: string;
  dependents: string[];
  root_accuracy?: number | null;
}

export interface Misconception {
  tag: string;
  hits: number;
  exposures: number;
  items: number[];
  topics: string[];
  high_confidence?: number;
  p_value?: number;
}

export interface V2Details {
  engine?: string;
  findings?: Finding[];
  marks_impact?: MarksImpact;
  mastery?: Mastery[];
  root_causes?: RootCause[];
  misconceptions?: Misconception[];
  calibration?: { label?: string; rated?: number; accuracy_when_sure?: number | null; accuracy_when_unsure?: number | null; bias?: number } | null;
  changes?: { wrong_to_right?: number; right_to_wrong?: number; wrong_to_wrong?: number; net_marks?: number };
  pacing?: { available?: boolean; time_used?: number | null; time_trouble?: boolean; unreached_items?: number[]; rushed_items?: number[]; allocation_rho?: number | null };
  stamina?: { available?: boolean; decline?: boolean; ambiguous?: boolean; first_half?: number; second_half?: number; drop?: number; competing_topics?: string[] } | null;
  effort?: { low_effort?: boolean; rapid?: number; answered?: number; capture_enabled?: boolean; rte?: number; selective_give_up?: boolean };
  fit?: { estimated?: boolean; band?: string; lz?: number | null; unusual_pattern?: boolean; theta?: number; theta_se?: number };
  speed?: { time_ratio?: number | null; application_ratio?: number | null; concept_ratio?: number | null };
  /** Only on papers with internal choice: position → "5(a)". */
  question_labels?: QuestionLabels;
}

/** Where marks went, in the order the engine attributes them. */
export const CAUSES: Record<string, { student: string; faculty: string; colour: string; recoverable: boolean; hint: string }> = {
  not_reached: { student: "Ran out of time", faculty: "Not reached", colour: "bg-slate-400", recoverable: true, hint: "Questions never opened before time ran out." },
  left_blank: { student: "Left blank", faculty: "Left blank", colour: "bg-slate-300", recoverable: false, hint: "Opened but not answered." },
  rapid_guess: { student: "Answered in a few seconds", faculty: "Rapid guesses", colour: "bg-sky-400", recoverable: true, hint: "Answered faster than anyone could read the question." },
  changed_right_answer: { student: "Changed a right answer", faculty: "Changed right → wrong", colour: "bg-amber-400", recoverable: true, hint: "The first answer was right; the final one wasn't." },
  slip: { student: "Slips on questions you know", faculty: "Slips (likely known)", colour: "bg-orange-400", recoverable: true, hint: "Easy for this student's level, answered quickly, and wrong." },
  misconception: { student: "A recurring trap", faculty: "Misconception", colour: "bg-violet-500", recoverable: true, hint: "The same tempting wrong idea, chosen again and again." },
  recurring_error: { student: "A mistake you keep making", faculty: "Recurring written error", colour: "bg-fuchsia-500", recoverable: true, hint: "The same mistake ticked on several written answers (e.g. missing units)." },
  partly_right: { student: "Marks dropped in partly-right answers", faculty: "Partial credit lost", colour: "bg-amber-300", recoverable: false, hint: "Written answers that were mostly right but lost some marks." },
  prerequisite_gap: { student: "An earlier topic to revisit", faculty: "Prerequisite gap", colour: "bg-rose-500", recoverable: false, hint: "Lost on topics built on a weak earlier topic." },
  not_yet_learned: { student: "Still to learn", faculty: "Not yet learned", colour: "bg-rose-300", recoverable: false, hint: "Genuinely not known yet. Needs teaching and practice." },
};

export function causeMeta(cause: string) {
  return CAUSES[cause] ?? { student: cause, faculty: cause, colour: "bg-slate-300", recoverable: false, hint: "" };
}

export const FINDING_LABEL: Record<string, string> = {
  LOW_EFFORT: "Low effort",
  SELECTIVE_GIVE_UP: "Gives up on hard questions",
  TIME_TROUBLE: "Time trouble",
  MISCONCEPTION: "Misconception",
  ROOT_CAUSE: "Prerequisite root cause",
  TOPIC_GAP: "Topic gap",
  RECURRING_ERROR: "Recurring written error",
  GUESSING_COST: "Guessing under negative marking",
  SLIPS: "Slips",
  SECOND_GUESSING: "Second-guessing",
  REVIEW_HELPS: "Reviewing helps",
  OVERCONFIDENT: "Overconfident",
  UNDERCONFIDENT: "Underconfident",
  CONFIDENCE_UNINFORMATIVE: "Confidence not informative",
  STAMINA_DROP: "Second-half drop",
  APPLICATION_GAP: "Application gap",
  SLOW_APPLICATION: "Slow on multi-step problems",
  FRAGILE: "Fragile knowledge",
  SLIPPING_TOPIC: "Slipping topic",
  STRENGTH: "Strengths",
  UNUSUAL_PATTERN: "Unusual response pattern",
};

export const MASTERY: Record<Mastery["label"], { label: string; tone: "green" | "amber" | "rose" | "slate"; bar: string }> = {
  secure: { label: "Secure", tone: "green", bar: "bg-green-500" },
  developing: { label: "Developing", tone: "amber", bar: "bg-amber-500" },
  not_yet: { label: "Not yet", tone: "rose", bar: "bg-rose-500" },
  insufficient: { label: "Too little evidence", tone: "slate", bar: "bg-slate-300" },
};

/** [5, 6] → "Q5, Q6", or "Q5(a), Q5(b)" with the labels of a paper that has internal choice. */
export const questions = (items: number[] | undefined, max = 8, labels: QuestionLabels = {}) =>
  !items?.length ? "" : items.slice(0, max).map((q) => qLabel(q, labels)).join(", ") + (items.length > max ? "…" : "");

export const fmtMarks = (m: number | null | undefined) =>
  m === null || m === undefined ? "—" : Number.isInteger(m) ? String(m) : m.toFixed(1);

/** Evidence keys the engine stores that are internal ids, never worth showing. */
const HIDDEN_EVIDENCE = new Set(["item_ids", "dependent_ids", "root_topic_id", "topic_id"]);

export function evidenceRows(evidence: Record<string, unknown> | undefined): [string, string][] {
  if (!evidence) return [];
  return Object.entries(evidence)
    .filter(([k, v]) => !HIDDEN_EVIDENCE.has(k) && v !== null && v !== undefined && v !== "")
    .map(([k, v]) => [k.replaceAll("_", " "), formatEvidence(v)]);
}

function formatEvidence(v: unknown): string {
  if (Array.isArray(v)) return v.map(formatEvidence).join(", ");
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) < 1 ? 3 : 2);
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (v && typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/**
 * How many analysed assessments in a row (counting back from the latest) share the latest pace pattern.
 * A paper test, or one taken without interaction capture, has no timing and so no pattern
 * ("insufficient_data"): it is skipped, not allowed to break the streak.
 */
export function patternStreak<T extends { pattern?: string | null }>(points: T[]): { latest: T | undefined; streak: number } {
  const timed = points.filter((p) => p.pattern && p.pattern !== "insufficient_data");
  const latest = timed[timed.length - 1];
  let streak = 0;
  for (let i = timed.length - 1; i >= 0 && timed[i].pattern === latest?.pattern; i--) streak++;
  return { latest, streak };
}
