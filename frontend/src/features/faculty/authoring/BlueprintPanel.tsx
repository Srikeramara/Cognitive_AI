import clsx from "clsx";
import { AlertTriangle, Check, CheckCircle2 } from "lucide-react";

import { Badge, Callout, ErrorState, Meter, Skeleton } from "@/components/ui";
import { pct } from "@/lib/format";

import type { BlueprintCheck, CourseDetail } from "./api";
import { fmtNumber } from "./labels";

/** Live coverage and effort check for the paper as saved. */
export function BlueprintPanel({
  check,
  error,
  loading,
  course,
  blueprint,
}: {
  check?: BlueprintCheck;
  error?: unknown;
  loading?: boolean;
  course?: CourseDetail;
  blueprint: Record<string, unknown>;
}) {
  if (error) return <ErrorState error={error} />;
  if (!check || loading) return <Skeleton className="h-72" />;
  const target = (blueprint.difficulty_mix ?? {}) as Record<string, number>;
  const minApp = blueprint.min_application_share as number | undefined;
  const overTime = check.expected_minutes > check.duration_minutes;
  const cells = new Map(check.coverage.map((c) => [c.unit_sequence, c]));
  const units = course?.units.length
    ? course.units.map((u) => ({ seq: u.sequence, roman: u.roman, title: u.title }))
    : check.coverage.map((c) => ({ seq: c.unit_sequence, roman: String(c.unit_sequence), title: c.unit_title }));

  return (
    <div className="space-y-5 text-sm" aria-label="Blueprint check" role="region">
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-slate-50 p-2">
          <dt className="text-[11px] text-slate-500">Questions</dt>
          <dd className="text-lg font-bold text-slate-900">{check.item_count}</dd>
        </div>
        <div className="rounded-xl bg-slate-50 p-2">
          <dt className="text-[11px] text-slate-500">Total marks</dt>
          <dd className="text-lg font-bold text-slate-900">{fmtNumber(check.total_marks)}</dd>
        </div>
        <div className={clsx("rounded-xl p-2", overTime ? "bg-amber-50" : "bg-slate-50")}>
          <dt className="text-[11px] text-slate-500">Expected</dt>
          <dd className={clsx("text-lg font-bold", overTime ? "text-amber-800" : "text-slate-900")}>
            {fmtNumber(check.expected_minutes)}m
          </dd>
        </div>
      </dl>

      <div>
        <div className="mb-1 flex justify-between text-xs">
          <span className="font-semibold text-slate-700">Expected time vs duration</span>
          <span className={overTime ? "font-semibold text-amber-800" : "text-slate-600"}>
            {fmtNumber(check.expected_minutes)} of {check.duration_minutes} min
          </span>
        </div>
        <Meter
          value={check.duration_minutes ? check.expected_minutes / check.duration_minutes : 0}
          tone={overTime ? "amber" : "teal"}
          label="Expected time as a share of the duration"
        />
        {!overTime && check.item_count > 0 && check.expected_minutes < check.duration_minutes * 0.5 && (
          <p className="mt-1 text-xs text-slate-500">Well under the duration; consider adding questions or shortening it.</p>
        )}
      </div>

      <div>
        <p className="mb-1.5 text-xs font-semibold text-slate-700">Coverage by unit and difficulty</p>
        <table className="w-full text-xs">
          <caption className="sr-only">Questions per unit and difficulty</caption>
          <thead>
            <tr className="text-slate-500">
              <th scope="col" className="py-1 text-left font-medium">
                Unit
              </th>
              <th scope="col" className="w-10 py-1 font-medium">
                E
                <span className="sr-only">asy</span>
              </th>
              <th scope="col" className="w-10 py-1 font-medium">
                M<span className="sr-only">edium</span>
              </th>
              <th scope="col" className="w-10 py-1 font-medium">
                H<span className="sr-only">ard</span>
              </th>
              <th scope="col" className="w-10 py-1 font-medium">
                All
              </th>
            </tr>
          </thead>
          <tbody>
            {units.map((u) => {
              const c = cells.get(u.seq);
              return (
                <tr key={u.seq} className="border-t border-slate-100">
                  <th scope="row" className="max-w-0 truncate py-1.5 pr-2 text-left font-medium text-slate-700" title={u.title}>
                    {u.roman} · {u.title}
                  </th>
                  {(["easy", "medium", "hard"] as const).map((k) => (
                    <td key={k} className="py-1 text-center">
                      <span
                        className={clsx(
                          "inline-block min-w-6 rounded-md px-1 py-0.5 font-semibold",
                          c?.[k] ? "bg-brand-100 text-brand-800" : "text-slate-300",
                        )}
                      >
                        {c?.[k] ?? 0}
                      </span>
                    </td>
                  ))}
                  <td className={clsx("py-1 text-center font-bold", c?.total ? "text-slate-900" : "text-amber-700")}>
                    {c?.total ?? 0}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div>
        <p className="mb-1.5 text-xs font-semibold text-slate-700">Difficulty mix</p>
        <ul className="space-y-1.5">
          {(["easy", "medium", "hard"] as const).map((k) => {
            const actual = check.difficulty_mix[k] ?? 0;
            const t = target[k];
            const off = t !== undefined && Math.abs(actual - t) > 0.1;
            return (
              <li key={k} className="grid grid-cols-[4rem_1fr_auto] items-center gap-2 text-xs">
                <span className="text-slate-600 capitalize">{k}</span>
                <Meter value={actual} tone={off ? "amber" : "brand"} label={`${k} share`} />
                <span className={clsx("w-24 text-right", off ? "font-semibold text-amber-800" : "text-slate-600")}>
                  {pct(actual)}
                  {t !== undefined && <span className="text-slate-400"> / {pct(t)}</span>}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 grid grid-cols-[4rem_1fr_auto] items-center gap-2 text-xs">
          <span className="text-slate-600">Applic.</span>
          <Meter
            value={check.application_share}
            tone={minApp !== undefined && check.application_share < minApp ? "amber" : "violet"}
            label="Application share"
          />
          <span className="w-24 text-right text-slate-600">
            {pct(check.application_share)}
            {minApp !== undefined && <span className="text-slate-400"> / ≥{pct(minApp)}</span>}
          </span>
        </div>
      </div>

      <div>
        <p className="mb-1.5 text-xs font-semibold text-slate-700">Course outcomes</p>
        <div className="flex flex-wrap gap-1.5">
          {check.outcomes_covered.map((c) => (
            <Badge key={c} tone="teal">
              <Check className="size-3" aria-hidden />
              {c}
              <span className="sr-only"> covered</span>
            </Badge>
          ))}
          {check.outcomes_missing.map((c) => (
            <Badge key={c} tone="amber">
              {c} missing
            </Badge>
          ))}
          {!check.outcomes_covered.length && !check.outcomes_missing.length && (
            <span className="text-xs text-slate-500">No COs defined for this course.</span>
          )}
        </div>
      </div>

      {check.warnings.length ? (
        <ul className="space-y-2" aria-label="Blueprint warnings">
          {check.warnings.map((w) => (
            <li key={w}>
              <Callout tone="amber" icon={<AlertTriangle className="size-4" />}>
                {w}
              </Callout>
            </li>
          ))}
        </ul>
      ) : (
        <Callout tone="green" icon={<CheckCircle2 className="size-4" />}>
          The paper matches its blueprint.
        </Callout>
      )}
    </div>
  );
}
