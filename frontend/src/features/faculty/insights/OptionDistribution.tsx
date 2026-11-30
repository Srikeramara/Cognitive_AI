import clsx from "clsx";
import { Check } from "lucide-react";

interface Distribution {
  all?: Record<string, number>;
  upper?: Record<string, number>;
  lower?: Record<string, number>;
  correct_labels?: string[];
}

const GROUPS = [
  { key: "all", label: "All students" },
  { key: "upper", label: "Top 27% of the class" },
  { key: "lower", label: "Bottom 27% of the class" },
] as const;

/** Share of each group choosing each option; the key is marked with a tick, not colour alone. */
export function OptionDistribution({ distribution, highlightDistractor }: { distribution: Distribution; highlightDistractor?: boolean }) {
  const correct = new Set(distribution.correct_labels ?? []);
  const labels = [
    ...new Set(GROUPS.flatMap((g) => Object.keys(distribution[g.key] ?? {}))),
  ].sort((a, b) => (a === "blank" ? 1 : b === "blank" ? -1 : a.localeCompare(b)));
  const upper = distribution.upper ?? {};
  const strongDistractor = highlightDistractor
    ? labels.filter((l) => !correct.has(l) && l !== "blank").sort((a, b) => (upper[b] ?? 0) - (upper[a] ?? 0))[0]
    : undefined;

  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {GROUPS.map((g) => {
        const dist = distribution[g.key] ?? {};
        return (
          <div key={g.key} role="group" aria-label={`${g.label}: answer choices`}>
            <p className="mb-2 text-xs font-semibold text-slate-600">{g.label}</p>
            {Object.keys(dist).length === 0 ? (
              <p className="text-xs text-slate-400">Not enough students in this group.</p>
            ) : (
              <ul className="space-y-1.5">
                {labels.map((l) => {
                  const v = dist[l] ?? 0;
                  const isKey = correct.has(l);
                  const isStrong = l === strongDistractor && g.key === "upper";
                  return (
                    <li key={l} className="grid grid-cols-[3.25rem_1fr_2.75rem] items-center gap-2 text-[13px]">
                      <span className={clsx("flex items-center gap-1 font-semibold", isKey ? "text-teal-700" : "text-slate-700")}>
                        {l === "blank" ? "Blank" : l}
                        {isKey && (
                          <>
                            <Check className="size-3.5" aria-hidden />
                            <span className="sr-only">(correct answer)</span>
                          </>
                        )}
                      </span>
                      <span className="h-3 overflow-hidden rounded-full bg-slate-100">
                        <span
                          className={clsx("block h-full rounded-full", isKey ? "bg-teal-500" : isStrong ? "bg-amber-500" : "bg-slate-400")}
                          style={{ width: `${Math.min(1, v) * 100}%` }}
                        />
                      </span>
                      <span className="text-right font-semibold text-slate-800 tabular-nums">{Math.round(v * 100)}%</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
