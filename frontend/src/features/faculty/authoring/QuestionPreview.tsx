import clsx from "clsx";
import { Check, Clock, Eye, EyeOff } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui";

import type { QuestionType } from "./api";
import { fmtNumber, mss } from "./labels";

export interface PreviewData {
  question_type: QuestionType;
  stem: string;
  options: { body: string; is_correct: boolean }[];
  numeric_answer: string;
  numeric_tolerance: string;
  assertion?: string;
  reason?: string;
  word_limit?: string;
  answer_unit: string;
  expected_time_seconds: string;
  default_marks: string;
  explanation: string;
}

const LETTERS = "ABCDEFGH";

/** What a student sees in the exam, rendered live from the editor. */
export function QuestionPreview({ data }: { data: PreviewData }) {
  const [showAnswer, setShowAnswer] = useState(false);
  const isMcq = ["mcq_single", "mcq_multi", "true_false", "assertion_reason"].includes(data.question_type);
  const stem =
    data.question_type === "assertion_reason"
      ? `Assertion (A): ${data.assertion ?? ""}\nReason (R): ${data.reason ?? ""}`
      : data.stem;
  const marks = Number(data.default_marks);
  return (
    <div aria-label="Student preview" role="region">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
            {marks > 0 ? `${fmtNumber(marks)} mark${marks === 1 ? "" : "s"}` : "— marks"}
          </span>
          <span className="flex items-center gap-1">
            <Clock className="size-3.5" aria-hidden />
            about {mss(Number(data.expected_time_seconds) || 0)}
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setShowAnswer((v) => !v)}
          icon={showAnswer ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        >
          {showAnswer ? "Hide answer" : "Show answer"}
        </Button>
      </div>
      <p className="text-[15px] leading-relaxed whitespace-pre-wrap text-slate-900">
        {stem.trim() || <span className="text-slate-400">Your question stem appears here.</span>}
      </p>
      {data.question_type === "mcq_multi" && <p className="mt-1 text-xs text-slate-500">Select all that apply.</p>}
      {isMcq && (
        <ul className="mt-4 space-y-2">
          {data.options.map((o, i) => {
            const correct = showAnswer && o.is_correct;
            return (
              <li
                key={i}
                className={clsx(
                  "flex items-start gap-3 rounded-xl border px-3 py-2.5 text-sm",
                  correct ? "border-teal-300 bg-teal-50" : "border-slate-200 bg-white",
                )}
              >
                <span
                  className={clsx(
                    "grid size-6 shrink-0 place-items-center text-xs font-bold",
                    data.question_type === "mcq_multi" ? "rounded-md" : "rounded-full",
                    correct ? "bg-teal-600 text-white" : "bg-slate-100 text-slate-600",
                  )}
                >
                  {correct ? <Check className="size-3.5" aria-label="Correct" /> : LETTERS[i]}
                </span>
                <span className="min-w-0 pt-0.5 whitespace-pre-wrap text-slate-800">
                  {o.body.trim() || <span className="text-slate-400">Option {LETTERS[i]}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {data.question_type === "numeric" && (
        <div className="mt-4 flex items-center gap-2">
          <div className="h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-400">
            {showAnswer && data.numeric_answer !== "" ? (
              <span className="font-semibold text-teal-700">
                {data.numeric_answer}
                {data.numeric_tolerance ? ` ± ${data.numeric_tolerance}` : ""}
              </span>
            ) : (
              "Enter a number"
            )}
          </div>
          {data.answer_unit && <span className="text-sm font-medium text-slate-600">{data.answer_unit}</span>}
        </div>
      )}
      {data.question_type === "long_answer" && (
        <div className="mt-4 min-h-32 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-400">
          Write your answer…{data.word_limit ? ` (about ${data.word_limit} words)` : ""}
        </div>
      )}
      {data.question_type === "short_answer" && (
        <div className="mt-4 min-h-20 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-400">
          Type your answer…
        </div>
      )}
      {showAnswer && data.explanation.trim() && (
        <div className="mt-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-900">
          <p className="text-xs font-semibold tracking-wide uppercase">Worked explanation</p>
          <p className="mt-1 whitespace-pre-wrap">{data.explanation}</p>
        </div>
      )}
    </div>
  );
}
