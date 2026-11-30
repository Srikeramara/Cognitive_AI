/** Lightweight SVG charts tuned for Pathwise data. No chart library: small bundle, full control. */
import clsx from "clsx";
import { useState } from "react";
import { Link } from "react-router-dom";

import { qLabel, useQuestionLabels } from "@/lib/numbering";
import { patternMeta, type Pattern } from "@/lib/patterns";
import { Badge } from "./ui";

export function PatternBadge({ pattern, short, student }: { pattern?: string | null; short?: boolean; student?: boolean }) {
  const meta = patternMeta(pattern);
  return (
    <Badge tone={meta.tone} dot>
      {student ? meta.studentShort : short ? meta.short : meta.label}
    </Badge>
  );
}

/* ---------- Ring (score donut) ---------- */
export function Ring({
  value,
  label,
  sub,
  size = 120,
  colour = "var(--color-brand-600)",
}: {
  value: number;
  label: string;
  sub?: string;
  size?: number;
  colour?: string;
}) {
  const r = size / 2 - 10;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}${sub ? `, ${sub}` : ""}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef0f5" strokeWidth={10} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={colour}
          strokeWidth={10}
          strokeLinecap="round"
          strokeDasharray={`${c * v} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-2xl leading-none font-bold text-slate-900">{label}</div>
          {sub && <div className="mt-1 text-[11px] font-medium text-slate-500">{sub}</div>}
        </div>
      </div>
    </div>
  );
}

/* ---------- Horizontal bar list ---------- */
export function BarList({
  rows,
  max = 1,
  format = (v: number) => `${Math.round(v * 100)}%`,
}: {
  rows: { label: string; value: number | null; tone?: "brand" | "teal" | "amber" | "rose" | "green"; hint?: string }[];
  max?: number;
  format?: (v: number) => string;
}) {
  const tones = { brand: "bg-brand-500", teal: "bg-teal-500", amber: "bg-amber-500", rose: "bg-rose-500", green: "bg-green-500" };
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
            <span className="min-w-0 font-medium break-words text-slate-700">{r.label}</span>
            <span className="shrink-0 font-semibold text-slate-900">
              {r.value === null ? "—" : format(r.value)}
              {r.hint && <span className="ml-1.5 font-normal text-slate-500">{r.hint}</span>}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100">
            <div
              className={clsx("h-full rounded-full", tones[r.tone ?? "brand"])}
              style={{ width: `${r.value === null ? 0 : Math.min(1, r.value / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Accuracy heat cell ---------- */
export function heatClass(acc: number | null | undefined): string {
  if (acc === null || acc === undefined) return "bg-slate-50 text-slate-400";
  if (acc < 0.5) return "bg-rose-100 text-rose-900";
  if (acc < 0.6) return "bg-orange-100 text-orange-900";
  if (acc < 0.7) return "bg-amber-100 text-amber-900";
  if (acc < 0.8) return "bg-lime-100 text-lime-900";
  if (acc < 0.9) return "bg-green-100 text-green-900";
  return "bg-green-200 text-green-900";
}

/* ---------- Accuracy × pace quadrant scatter ---------- */
export interface ScatterPoint {
  id: string;
  label: string;
  accuracy: number | null;
  timeRatio: number | null;
  pattern: string;
  href?: string;
  highlight?: boolean;
}

export function QuadrantScatter({
  points,
  accuracyThreshold = 0.7,
  slowThreshold = 1.2,
}: {
  points: ScatterPoint[];
  accuracyThreshold?: number;
  slowThreshold?: number;
}) {
  const [hover, setHover] = useState<ScatterPoint | null>(null);
  const W = 640, H = 360, L = 48, R = 620, T = 16, B = 320;
  const xMax = 2.6, xMin = 0.3;
  const X = (v: number) => L + ((Math.min(Math.max(v, xMin), xMax) - xMin) / (xMax - xMin)) * (R - L);
  const Y = (v: number) => B - Math.max(0, Math.min(1, v)) * (B - T);
  const plotted = points.filter((p) => p.accuracy !== null && p.timeRatio !== null);
  const quad = [
    { x: L, y: T, w: X(slowThreshold) - L, h: Y(accuracyThreshold) - T, fill: "#f0fdf4", label: "Fluent", colour: "#15803d", ax: L + 10, ay: T + 18, anchor: "start" },
    { x: X(slowThreshold), y: T, w: R - X(slowThreshold), h: Y(accuracyThreshold) - T, fill: "#fffbeb", label: "Correct but slow", colour: "#b45309", ax: R - 10, ay: T + 18, anchor: "end" },
    { x: L, y: Y(accuracyThreshold), w: X(slowThreshold) - L, h: B - Y(accuracyThreshold), fill: "#fff1f2", label: "Fast but error-prone", colour: "#be123c", ax: L + 10, ay: B - 10, anchor: "start" },
    { x: X(slowThreshold), y: Y(accuracyThreshold), w: R - X(slowThreshold), h: B - Y(accuracyThreshold), fill: "#f5f3ff", label: "Slow and incorrect", colour: "#6d28d9", ax: R - 10, ay: B - 10, anchor: "end" },
  ] as const;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Students by accuracy and pace">
        {quad.map((q) => (
          <g key={q.label}>
            <rect x={q.x} y={q.y} width={q.w} height={q.h} fill={q.fill} />
            <text x={q.ax} y={q.ay} fontSize={12} fontWeight={700} fill={q.colour} textAnchor={q.anchor}>
              {q.label}
            </text>
          </g>
        ))}
        <line x1={X(1)} x2={X(1)} y1={T} y2={B} stroke="#94a3b8" strokeDasharray="3 3" />
        <text x={X(1) + 4} y={B - 4} fontSize={10} fill="#94a3b8">expected time</text>
        <line x1={L} x2={R} y1={B} y2={B} stroke="#cbd5e1" />
        <line x1={L} x2={L} y1={T} y2={B} stroke="#cbd5e1" />
        {[0.5, 1, 1.5, 2, 2.5].map((v) => (
          <text key={v} x={X(v)} y={B + 16} fontSize={11} fill="#94a3b8" textAnchor="middle">{v}×</text>
        ))}
        {[0.25, 0.5, 0.75, 1].map((v) => (
          <text key={v} x={L - 8} y={Y(v) + 4} fontSize={11} fill="#94a3b8" textAnchor="end">{v * 100}%</text>
        ))}
        <text x={(L + R) / 2} y={H - 2} fontSize={11.5} fill="#64748b" textAnchor="middle">Time taken vs expected →</text>
        <text transform={`translate(12 ${(T + B) / 2}) rotate(-90)`} fontSize={11.5} fill="#64748b" textAnchor="middle">Accuracy →</text>
        {plotted.map((p) => {
          const dot = (
            <circle
              cx={X(p.timeRatio!)}
              cy={Y(p.accuracy!)}
              r={p.highlight ? 7 : 5}
              fill={patternMeta(p.pattern as Pattern).colour}
              fillOpacity={p.highlight ? 1 : 0.6}
              stroke="#fff"
              strokeWidth={p.highlight ? 2 : 1}
              onMouseEnter={() => setHover(p)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(p)}
              onBlur={() => setHover(null)}
              tabIndex={p.href ? -1 : 0}
              className={p.href ? "cursor-pointer" : undefined}
            >
              <title>{`${p.label}: ${Math.round(p.accuracy! * 100)}% accuracy, ${p.timeRatio!.toFixed(1)}× time`}</title>
            </circle>
          );
          return p.href ? (
            <Link key={p.id} to={p.href} aria-label={`${p.label}: open insight`}>
              {dot}
            </Link>
          ) : (
            <g key={p.id}>{dot}</g>
          );
        })}
      </svg>
      {hover && (
        <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-1.5 text-xs text-white shadow-pop">
          <b>{hover.label}</b> · {Math.round((hover.accuracy ?? 0) * 100)}% · {(hover.timeRatio ?? 0).toFixed(1)}× time
        </div>
      )}
    </div>
  );
}

/* ---------- Line chart for progress ---------- */
export function LineChart({
  labels,
  series,
  height = 240,
}: {
  labels: string[];
  series: { name: string; values: (number | null)[]; colour: string; format?: (v: number) => string; max?: number }[];
  height?: number;
}) {
  const W = 640, H = height, L = 40, R = 620, T = 24, B = H - 34;
  const n = labels.length;
  const X = (i: number) => (n <= 1 ? (L + R) / 2 : L + (i * (R - L)) / (n - 1));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={series.map((s) => s.name).join(" and ") + " over time"}>
      {[0, 0.25, 0.5, 0.75, 1].map((g) => (
        <line key={g} x1={L} x2={R} y1={B - g * (B - T)} y2={B - g * (B - T)} stroke="#eef0f5" />
      ))}
      {labels.map((l, i) => (
        <text key={`${l}-${i}`} x={X(i)} y={H - 10} fontSize={12} fill="#64748b" textAnchor="middle">{l}</text>
      ))}
      {series.map((s) => {
        const max = s.max ?? 1;
        const Y = (v: number) => B - Math.min(1, v / max) * (B - T);
        const pts = s.values.map((v, i) => (v === null ? null : ([X(i), Y(v)] as const)));
        const d = pts.filter(Boolean).map((p, i) => `${i ? "L" : "M"}${p![0]},${p![1]}`).join(" ");
        return (
          <g key={s.name}>
            <path d={d} fill="none" stroke={s.colour} strokeWidth={3} strokeLinejoin="round" />
            {pts.map((p, i) =>
              p ? (
                <g key={i}>
                  <circle cx={p[0]} cy={p[1]} r={5} fill="#fff" stroke={s.colour} strokeWidth={2.5} />
                  <text x={p[0]} y={p[1] - 11} fontSize={11.5} fontWeight={700} fill={s.colour} textAnchor="middle">
                    {s.format ? s.format(s.values[i]!) : s.values[i]}
                  </text>
                </g>
              ) : null,
            )}
          </g>
        );
      })}
    </svg>
  );
}

/* ---------- Question-by-question path ---------- */
export interface PathItem {
  number: number;
  is_correct: boolean | null;
  answered: boolean;
  time_ms: number;
  expected_ms: number;
  topic?: string;
  /** Engine v2: why the mark was lost (misconception, slip, …). */
  cause?: string | null;
}

/** Colour and label for each cause of a lost mark, matching "Where the marks went". */
const CAUSE_BAR: Record<string, [string, string]> = {
  misconception: ["bg-violet-500", "Recurring trap"],
  slip: ["bg-orange-400", "Slip"],
  rapid_guess: ["bg-sky-400", "Rapid guess"],
  changed_right_answer: ["bg-amber-400", "Changed a right answer"],
  recurring_error: ["bg-fuchsia-500", "Recurring mistake"],
  partly_right: ["bg-amber-300", "Partly right"],
  prerequisite_gap: ["bg-rose-500", "Prerequisite gap"],
  not_yet_learned: ["bg-rose-300", "Not yet learned"],
};

export function PathStrip({ items, showCauses = false }: { items: PathItem[]; showCauses?: boolean }) {
  const labels = useQuestionLabels();
  const max = Math.max(1, ...items.map((i) => Math.max(i.time_ms, i.expected_ms)));
  const causes = showCauses ? [...new Set(items.map((i) => i.cause).filter((c): c is string => !!c && c in CAUSE_BAR))] : [];
  return (
    <div>
      <div className="flex h-36 items-end gap-[3px]" role="img" aria-label="Time spent on each question, coloured by result">
        {items.map((it) => {
          const h = it.time_ms ? (it.time_ms / max) * 100 : 3;
          const tone = !it.answered
            ? "bg-slate-300"
            : it.is_correct
              ? "bg-brand-400"
              : showCauses && it.cause && CAUSE_BAR[it.cause]
                ? CAUSE_BAR[it.cause][0]
                : "bg-rose-400";
          return (
            <div key={it.number} className="relative flex h-full flex-1 flex-col justify-end">
              <div
                className="absolute inset-x-0 border-t-2 border-dashed border-slate-400"
                style={{ bottom: `${(it.expected_ms / max) * 100}%` }}
                aria-hidden
              />
              <div
                className={clsx("rounded-t-[3px]", tone)}
                style={{ height: `${h}%` }}
                title={`${qLabel(it.number, labels)}${it.topic ? ` · ${it.topic}` : ""}: ${Math.round(it.time_ms / 1000)}s (expected ${Math.round(it.expected_ms / 1000)}s)${showCauses && it.cause && CAUSE_BAR[it.cause] ? ` · ${CAUSE_BAR[it.cause][1]}` : ""}`}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex gap-[3px] text-center text-[10px] text-slate-400">
        {items.map((it) => (
          <span key={it.number} className="flex-1">{labels[String(it.number)] ?? it.number}</span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500">
        <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-brand-400" />Correct</span>
        {causes.length ? (
          causes.map((c) => (
            <span key={c} className="flex items-center gap-1.5"><i className={clsx("size-2.5 rounded-sm", CAUSE_BAR[c][0])} />{CAUSE_BAR[c][1]}</span>
          ))
        ) : (
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-rose-400" />Incorrect</span>
        )}
        <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-slate-300" />Not answered</span>
        <span className="flex items-center gap-1.5"><i className="w-4 border-t-2 border-dashed border-slate-400" />Expected time</span>
      </div>
    </div>
  );
}
