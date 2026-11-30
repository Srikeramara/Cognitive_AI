/** Plain-language explanations shown next to analytics so faculty know what a number means and what to do. */

export const FLAG_EXPLANATION: Record<string, { what: string; next: string }> = {
  possibly_ambiguous: {
    what: "Strong students split between the key and one distractor: a wrong option drew at least 25% of the top group and at least half as many of them as the correct answer.",
    next: "Review the wording and options before re-teaching. The difficulty may be in the question, not the learning; consider accepting both answers.",
  },
  low_discrimination: {
    what: "Students who did well overall and those who struggled answered this about equally well (discrimination below 0.20).",
    next: "Check whether the question tests what it intends to. It adds little information about who has understood the topic.",
  },
  negative_discrimination: {
    what: "Students in the bottom 27% did better on this than students in the top 27%.",
    next: "Check the answer key first, then the wording. This usually points to a keying error or a trick question.",
  },
  very_difficult: {
    what: "Fewer than 30% of students answered correctly.",
    next: "If the item is fair, the topic likely needs re-teaching; compare with the option distribution to see which misconception is common.",
  },
  easier_than_tagged: {
    what: "Over 90% answered correctly although it is tagged medium or hard.",
    next: "Consider re-tagging it as easy so future blueprints balance difficulty correctly.",
  },
  harder_than_tagged: {
    what: "Under 45% answered correctly although it is tagged easy.",
    next: "Consider re-tagging it, or check whether a prerequisite step makes it harder than intended.",
  },
  slow_for_class: {
    what: "The class took a median of more than 1.8× the expected time.",
    next: "Revisit the expected time, or the reading load of the stem. Long stems slow students who read in a second language.",
  },
  insufficient_responses: {
    what: "Fewer than 10 graded responses, so the statistics are not reliable yet.",
    next: "No action needed. Look again once more students have answered.",
  },
};

export const DIFFICULTY_TONE: Record<string, "green" | "amber" | "rose" | "slate"> = {
  easy: "green",
  medium: "amber",
  hard: "rose",
};

export const CO_RULE =
  "NBA direct attainment: a student attains a CO when they score at least 60% of that CO's marks. " +
  "Level 3 when at least 70% of students attain it, level 2 at 60%, level 1 at 50%, otherwise level 0.";

export const CO_LEVEL_TONE: Record<number, "teal" | "brand" | "amber" | "rose"> = {
  3: "teal",
  2: "brand",
  1: "amber",
  0: "rose",
};

export const PATTERN_ORDER = [
  "fluent",
  "correct_but_slow",
  "fast_but_error_prone",
  "slow_and_incorrect",
  "low_effort",
  "insufficient_data",
] as const;

export const FEEDBACK_LABEL: Record<string, string> = {
  matches: "Matches",
  partly: "Partly",
  does_not_fit: "Doesn't fit",
};

/** Tone for an accuracy value; never used without the number next to it. */
export function accuracyTone(acc: number | null | undefined): "teal" | "brand" | "amber" | "rose" {
  if (acc === null || acc === undefined) return "brand";
  if (acc >= 0.85) return "teal";
  if (acc >= 0.6) return "brand";
  if (acc >= 0.45) return "amber";
  return "rose";
}

export function firstName(name: string): string {
  return name.replace(/^(Dr|Prof|Mr|Ms|Mrs)\.?\s+/i, "").split(/\s+/)[0] ?? name;
}
