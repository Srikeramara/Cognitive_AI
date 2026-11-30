import clsx from "clsx";
import { ArrowRight, CheckCircle2, Circle } from "lucide-react";

import { Button, Meter } from "@/components/ui";

import type { ReadinessStep } from "./labels";

export function readinessScore(steps: ReadinessStep[]) {
  const required = steps.filter((s) => s.key !== "materials");
  const done = required.filter((s) => s.done).length;
  return { done, total: required.length, value: required.length ? done / required.length : 0 };
}

export function ReadinessMeter({ steps, compact }: { steps: ReadinessStep[]; compact?: boolean }) {
  const { done, total, value } = readinessScore(steps);
  const ready = done === total;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[13px]">
        <span className="font-semibold text-slate-700">{ready ? "Ready for analysis" : "Setup progress"}</span>
        <span className={clsx("font-semibold", ready ? "text-teal-700" : "text-slate-900")}>
          {done} of {total} steps
        </span>
      </div>
      <Meter value={value} tone={ready ? "teal" : "brand"} label={`Course setup ${Math.round(value * 100)}% complete`} />
      {!compact && !ready && (
        <p className="mt-1.5 text-xs text-slate-500">Complete setup so analysis can map results to topics and COs.</p>
      )}
    </div>
  );
}

/** Checklist with one obvious next step. */
export function ReadinessChecklist({
  steps,
  onAction,
}: {
  steps: ReadinessStep[];
  onAction: (step: ReadinessStep) => void;
}) {
  const next = steps.find((s) => !s.done && s.key !== "materials") ?? steps.find((s) => !s.done);
  return (
    <div className="space-y-4">
      <ReadinessMeter steps={steps} />
      <ul className="space-y-2.5">
        {steps.map((s) => (
          <li key={s.key} className="flex items-start gap-2.5">
            {s.done ? (
              <CheckCircle2 className="mt-0.5 size-4.5 shrink-0 text-teal-600" aria-label="Done" />
            ) : (
              <Circle className="mt-0.5 size-4.5 shrink-0 text-slate-300" aria-label="To do" />
            )}
            <div className="min-w-0 flex-1">
              <p className={clsx("text-sm font-medium", s.done ? "text-slate-600" : "text-slate-900")}>{s.label}</p>
              <p className="text-xs text-slate-500">{s.detail}</p>
            </div>
            {!s.done && s !== next && (
              <button
                type="button"
                onClick={() => onAction(s)}
                className="shrink-0 text-xs font-semibold text-brand-700 hover:underline"
              >
                {s.action}
              </button>
            )}
          </li>
        ))}
      </ul>
      {next ? (
        <div className="rounded-xl bg-brand-50 p-3">
          <p className="text-xs font-semibold tracking-wide text-brand-700 uppercase">Next step</p>
          <p className="mt-0.5 text-sm text-brand-900">{next.label}</p>
          <Button size="sm" className="mt-2" onClick={() => onAction(next)} icon={<ArrowRight className="size-4" />}>
            {next.action}
          </Button>
        </div>
      ) : (
        <p className="rounded-xl bg-teal-50 p-3 text-sm text-teal-900">
          This course is fully set up. Build an assessment whenever you are ready.
        </p>
      )}
    </div>
  );
}
