/**
 * Question numbering as printed on the paper: internal-choice alternatives share a number with letters
 * (Q1–Q4, 5(a), 5(b), 6). Same rule as the backend (pathwise/modules/assessments/numbering.py); the API
 * sends `label` on items and `question_labels` (only where a number differs) in analysis payloads.
 */
import { createContext, useContext } from "react";

export type QuestionLabels = Record<string, string>;

/** Choice groups in paper order → a label per position ("1", "2", "3(a)", "3(b)", "4"). */
export function itemLabels(groups: (string | null | undefined)[]): string[] {
  const sizes = new Map<string, number>();
  groups.forEach((g) => g && sizes.set(g, (sizes.get(g) ?? 0) + 1));
  const numberOf = new Map<string, number>();
  const seen = new Map<string, number>();
  let n = 0;
  return groups.map((g) => {
    if (g && (sizes.get(g) ?? 0) > 1) {
      if (!numberOf.has(g)) numberOf.set(g, ++n);
      const i = seen.get(g) ?? 0;
      seen.set(g, i + 1);
      return `${numberOf.get(g)}(${String.fromCharCode(97 + i)})`;
    }
    return String(++n);
  });
}

/** The labels for the attempt or report on screen; empty means every question is just its number. */
export const QuestionLabelsContext = createContext<QuestionLabels>({});

export function useQuestionLabels(): QuestionLabels {
  return useContext(QuestionLabelsContext);
}

/** 6 → "Q5(b)" on a paper with internal choice, "Q6" otherwise. */
export function qLabel(n: number, labels: QuestionLabels = {}): string {
  return `Q${labels[String(n)] ?? n}`;
}
