import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Check, CircleSlash, Minus } from "lucide-react";

import { api, unwrap } from "@/api/client";
import { useToast } from "@/components/ui";

import { iqk } from "./api";
import { FEEDBACK_LABEL } from "./copy";

type Feedback = "matches" | "partly" | "does_not_fit";

const OPTIONS: { value: Feedback; icon: typeof Check; active: string }[] = [
  { value: "matches", icon: Check, active: "border-teal-300 bg-teal-50 text-teal-800" },
  { value: "partly", icon: Minus, active: "border-amber-300 bg-amber-50 text-amber-900" },
  { value: "does_not_fit", icon: CircleSlash, active: "border-rose-300 bg-rose-50 text-rose-800" },
];

export function FeedbackButtons({
  insightId,
  attemptId,
  value,
}: {
  insightId: string;
  attemptId: string;
  value: string | null | undefined;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (feedback: Feedback) =>
      unwrap(api.POST("/api/v1/insights/{insight_id}/feedback", { params: { path: { insight_id: insightId } }, body: { feedback } })),
    onSuccess: async (r) => {
      toast.success(r.message);
      await qc.invalidateQueries({ queryKey: iqk.insight(attemptId) });
    },
    onError: toast.error,
  });
  const current = save.isPending ? save.variables : value;
  return (
    <div>
      <p className="text-sm font-semibold text-slate-900">Does this match what you know about the student?</p>
      <p className="mt-0.5 text-[13px] text-slate-500">Your answer helps tune the rules. It is never shown to the student.</p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Your feedback on this insight">
        {OPTIONS.map((o) => {
          const Icon = o.icon;
          const on = current === o.value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              disabled={save.isPending}
              onClick={() => save.mutate(o.value)}
              className={clsx(
                "inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-sm font-semibold transition-colors disabled:opacity-70",
                on ? o.active : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
              )}
            >
              <Icon className="size-4" aria-hidden />
              {FEEDBACK_LABEL[o.value]}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-slate-500" aria-live="polite" data-testid="feedback-state">
        {value ? (
          <>
            Saved: <b className="text-slate-700">{FEEDBACK_LABEL[value]}</b>. You can change it any time.
          </>
        ) : (
          "No feedback given yet."
        )}
      </p>
    </div>
  );
}
