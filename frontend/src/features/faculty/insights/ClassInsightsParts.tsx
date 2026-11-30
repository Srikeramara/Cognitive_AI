/** Building blocks of the class insights screen. */
import clsx from "clsx";
import { ArrowRight, Info, Repeat } from "lucide-react";
import { Link } from "react-router-dom";

import type { Schemas } from "@/api/client";
import { heatClass, PatternBadge } from "@/components/charts";
import { Avatar, Badge, ButtonLink } from "@/components/ui";
import { marks, pct, ratio } from "@/lib/format";
import { patternMeta } from "@/lib/patterns";

import type { ClassInsights } from "./api";
import { CO_LEVEL_TONE, CO_RULE, PATTERN_ORDER } from "./copy";

/* ---------- Pattern legend / filter ---------- */

export function PatternFilter({
  counts,
  value,
  onChange,
}: {
  counts: Record<string, number>;
  value: string | null;
  onChange: (p: string | null) => void;
}) {
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by learning pattern">
      <FilterChip active={value === null} onClick={() => onChange(null)} label="All students" count={total} />
      {PATTERN_ORDER.filter((p) => counts[p]).map((p) => (
        <FilterChip
          key={p}
          active={value === p}
          onClick={() => onChange(value === p ? null : p)}
          label={patternMeta(p).label}
          count={counts[p]}
          colour={patternMeta(p).colour}
        />
      ))}
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  label,
  count,
  colour,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
  colour?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors",
        active ? "border-brand-300 bg-brand-50 text-brand-800" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300",
      )}
    >
      {colour && <span className="size-2 rounded-full" style={{ background: colour }} aria-hidden />}
      {label}
      <span className="rounded-full bg-slate-100 px-1.5 text-[11px] text-slate-700">{count}</span>
    </button>
  );
}

/* ---------- Topic × demand heatmap ---------- */

export function TopicHeatmap({ cells }: { cells: Schemas["HeatCell"][] }) {
  const topics = [...new Set(cells.map((c) => c.topic))];
  const find = (t: string, d: string) => cells.find((c) => c.topic === t && c.demand === d);
  const timeOf = (t: string) => {
    const own = cells.filter((c) => c.topic === t && c.time_ratio !== null);
    if (!own.length) return null;
    const w = own.reduce((s, c) => s + c.responses, 0);
    return own.reduce((s, c) => s + (c.time_ratio ?? 0) * c.responses, 0) / (w || 1);
  };
  if (!topics.length) return <p className="text-sm text-slate-500">No topic data in this analysis.</p>;
  return (
    <div>
      <table className="w-full border-separate border-spacing-1 text-[13px]">
        <caption className="sr-only">Class accuracy by topic and question type</caption>
        <thead>
          <tr className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            <th scope="col" className="px-1 text-left">Topic</th>
            <th scope="col" className="w-[22%] text-center">Concept</th>
            <th scope="col" className="w-[22%] text-center">Application</th>
            <th scope="col" className="w-[16%] text-center">Time</th>
          </tr>
        </thead>
        <tbody>
          {topics.map((t) => {
            const time = timeOf(t);
            return (
              <tr key={t}>
                <th scope="row" className="px-1 py-1 text-left font-medium text-slate-700">{t}</th>
                {(["concept", "application"] as const).map((d) => {
                  const c = find(t, d);
                  return (
                    <td
                      key={d}
                      className={clsx("rounded-lg py-2 text-center font-semibold", heatClass(c?.accuracy))}
                      title={c ? `${t} · ${d}: ${pct(c.accuracy)} correct across ${c.responses} responses` : "No questions of this type"}
                    >
                      {c ? pct(c.accuracy) : <span className="font-normal">—</span>}
                    </td>
                  );
                })}
                <td
                  className={clsx(
                    "rounded-lg py-2 text-center font-semibold",
                    time !== null && time > 1.2 ? "bg-amber-50 text-amber-800" : "text-slate-600",
                  )}
                  title="Time spent on this topic vs expected time"
                >
                  {ratio(time)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
        <span>Accuracy:</span>
        {[0.45, 0.55, 0.65, 0.75, 0.85, 0.95].map((v, i) => (
          <span key={v} className={clsx("rounded px-1.5 py-0.5 font-semibold", heatClass(v))}>
            {["<50", "50–59", "60–69", "70–79", "80–89", "90+"][i]}%
          </span>
        ))}
        <span className="ml-1">Time above 1.2× is highlighted.</span>
      </div>
    </div>
  );
}

/* ---------- CO attainment ---------- */

interface CoRow {
  code: string;
  students: number;
  students_attained_pct: number;
  attainment_level: number;
  target_score_pct: number;
}

export function CoAttainmentTable({
  rows,
  statements,
}: {
  rows: ClassInsights["co_attainment"];
  statements: Record<string, { statement: string; bloom_label: string } | undefined>;
}) {
  const data = rows as unknown as CoRow[];
  if (!data.length) return <p className="text-sm text-slate-500">No questions in this assessment are tagged with a course outcome.</p>;
  return (
    <div>
      <ul className="divide-y divide-slate-100">
        {data.map((r) => {
          const s = statements[r.code];
          return (
            <li key={r.code} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3" data-co={r.code}>
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-sm font-semibold text-slate-900">
                  {r.code}
                  {s && <span className="ml-2 text-xs font-medium text-slate-500">{s.bloom_label}</span>}
                </p>
                {s && <p className="mt-0.5 text-[13px] text-slate-600">{s.statement}</p>}
              </div>
              <div className="w-32 text-[13px] text-slate-600">
                <span className="text-base font-bold text-slate-900">{Math.round(r.students_attained_pct)}%</span> of {r.students}
                <span className="block text-[11px] text-slate-500">scored ≥ {r.target_score_pct}%</span>
              </div>
              <Badge tone={CO_LEVEL_TONE[r.attainment_level] ?? "slate"}>Level {r.attainment_level}</Badge>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 flex gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
        <Info className="mt-0.5 size-4 shrink-0 text-slate-400" aria-hidden />
        <span>
          {CO_RULE} This is one assessment&apos;s direct attainment; combine it with other assessments for the final CO
          attainment.
        </span>
      </p>
    </div>
  );
}

/* ---------- Mentoring suggestions ---------- */

export function MentoringList({ items }: { items: Schemas["MentoringSuggestion"][] }) {
  return (
    <ul className="divide-y divide-slate-100" aria-label="Suggested mentoring sessions">
      {items.map((m) => (
        <li key={m.attempt_id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start" data-pattern={m.pattern}>
          <div className="flex min-w-0 flex-1 gap-3">
            <Avatar name={m.full_name} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Link to={`/faculty/attempts/${m.attempt_id}`} className="font-semibold text-slate-900 hover:text-brand-700 hover:underline">
                  {m.full_name}
                </Link>
                <span className="text-xs text-slate-500">{m.roll_number}</span>
                <PatternBadge pattern={m.pattern} />
                <span className="text-xs font-semibold text-slate-700">{marks(m.marks_obtained, m.max_marks)}</span>
              </div>
              <ul className="mt-1.5 space-y-0.5 text-[13px] text-slate-600">
                {m.evidence.map((e) => (
                  <li key={e} className="flex gap-1.5">
                    <span aria-hidden className="text-slate-300">•</span>
                    {e}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-xs text-slate-500">{patternMeta(m.pattern).faculty}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 pl-12 sm:flex-col sm:items-end sm:pl-0">
            <Badge tone={m.persistence >= 2 ? "amber" : "slate"}>
              <Repeat className="size-3" aria-hidden /> Seen in {m.persistence} assessment{m.persistence === 1 ? "" : "s"}
            </Badge>
            <ButtonLink to={`/faculty/attempts/${m.attempt_id}`} size="sm" variant="secondary">
              Open insight <ArrowRight className="size-3.5" />
            </ButtonLink>
          </div>
        </li>
      ))}
    </ul>
  );
}
