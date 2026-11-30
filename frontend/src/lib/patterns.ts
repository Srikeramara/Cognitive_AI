/** Learning-pattern vocabulary, shared by every screen so a pattern always reads and looks the same. */

export type Pattern =
  | "fluent"
  | "correct_but_slow"
  | "fast_but_error_prone"
  | "slow_and_incorrect"
  | "low_effort"
  | "insufficient_data";

interface PatternMeta {
  label: string;
  short: string;
  tone: "green" | "amber" | "rose" | "violet" | "slate";
  colour: string;
  faculty: string;
  student: string;
  /** Student-facing chip text: describes the work, never labels the student. */
  studentShort: string;
}

export const PATTERNS: Record<Pattern, PatternMeta> = {
  fluent: {
    label: "Fluent",
    short: "Fluent",
    tone: "green",
    colour: "var(--color-pattern-fluent)",
    faculty: "Accurate at a comfortable pace. Offer extension problems.",
    student: "Accurate and at a comfortable pace",
    studentShort: "On track",
  },
  correct_but_slow: {
    label: "Correct but slow",
    short: "Slow",
    tone: "amber",
    colour: "var(--color-pattern-slow)",
    faculty: "Understands the concepts; needs fluency practice on multi-step problems.",
    student: "Mostly right, but some questions took longer",
    studentShort: "Work on speed",
  },
  fast_but_error_prone: {
    label: "Fast but error-prone",
    short: "Rushed",
    tone: "rose",
    colour: "var(--color-pattern-error)",
    faculty: "Not slow, but under 70% correct. The findings below show where the marks went.",
    student: "A steady pace, with marks to win back",
    studentShort: "Marks to win back",
  },
  slow_and_incorrect: {
    label: "Slow and incorrect",
    short: "Struggling",
    tone: "violet",
    colour: "var(--color-pattern-struggling)",
    faculty: "Likely a concept gap. Consider guided revision or a mentoring session.",
    student: "Some topics need another look",
    studentShort: "Topics to revisit",
  },
  low_effort: {
    label: "Low effort",
    short: "Low effort",
    tone: "slate",
    colour: "var(--color-pattern-unknown)",
    faculty: "Most answers given within seconds. The marks don't show what they know; talk first.",
    student: "This test probably doesn't show what you know",
    studentShort: "Not a true picture",
  },
  insufficient_data: {
    label: "Not enough data",
    short: "No data",
    tone: "slate",
    colour: "var(--color-pattern-unknown)",
    faculty: "Too few items or no interaction-capture consent.",
    student: "Not enough information for detailed feedback",
    studentShort: "Not enough data",
  },
};

export function patternMeta(p?: string | null): PatternMeta {
  return PATTERNS[(p as Pattern) ?? "insufficient_data"] ?? PATTERNS.insufficient_data;
}

export const ITEM_FLAG_LABEL: Record<string, { label: string; tone: "rose" | "amber" | "violet" | "slate" | "sky" }> = {
  possibly_ambiguous: { label: "Possibly ambiguous", tone: "rose" },
  low_discrimination: { label: "Low discrimination", tone: "amber" },
  negative_discrimination: { label: "Negative discrimination", tone: "rose" },
  very_difficult: { label: "Very difficult", tone: "violet" },
  easier_than_tagged: { label: "Easier than tagged", tone: "sky" },
  harder_than_tagged: { label: "Harder than tagged", tone: "amber" },
  slow_for_class: { label: "Slow for the class", tone: "amber" },
  insufficient_responses: { label: "Too few responses", tone: "slate" },
};
