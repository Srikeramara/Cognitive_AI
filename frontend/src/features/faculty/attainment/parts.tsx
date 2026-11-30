/** Small display pieces shared by the attainment page, the institute roll-up and the printed course file. */
import clsx from "clsx";

import { Badge } from "@/components/ui";

import { level, share, standing, STANDING_LABEL, STANDING_TONE, type Part } from "./api";

/** A level out of 3 with the share of students behind it, e.g. "2" over "66.7% of 60". */
export function PartCell({ part, unit = "attain" }: { part: Part | null | undefined; unit?: "attain" | "agree" }) {
  if (!part) return <span className="text-slate-400">–</span>;
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      <span className="font-semibold text-slate-900 tabular-nums">{part.level}</span>
      <span className="text-[11px] text-slate-500 tabular-nums" title={`${part.students} students, ${share(part.attained_pct)} ${unit}`}>
        {share(part.attained_pct)}
      </span>
    </span>
  );
}

export function LevelValue({ value, target, bold }: { value: number | null | undefined; target: number; bold?: boolean }) {
  const s = standing(value, target);
  return (
    <span
      className={clsx(
        "tabular-nums",
        bold && "text-base font-bold",
        s === "met" && "text-green-700",
        s === "close" && "text-amber-700",
        s === "short" && "text-rose-700",
        s === "none" && "text-slate-400",
      )}
    >
      {level(value)}
    </span>
  );
}

export function StandingBadge({ value, target }: { value: number | null | undefined; target: number }) {
  const s = standing(value, target);
  return <Badge tone={STANDING_TONE[s]}>{STANDING_LABEL[s]}</Badge>;
}

/** Mapping strength as the usual 1 / 2 / 3, with its meaning for screen readers. */
export function Strength({ value }: { value: number }) {
  return (
    <span className="tabular-nums" title={["", "Low", "Medium", "High"][value]}>
      {value}
    </span>
  );
}
