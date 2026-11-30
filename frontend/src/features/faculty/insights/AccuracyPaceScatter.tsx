/**
 * Accuracy × pace scatter drawn at the container's real pixel width, so labels stay readable on phones.
 * Same visual language as the shared QuadrantScatter, plus dimming for a selected pattern.
 */
import { useState } from "react";
import { Link } from "react-router-dom";

import { patternMeta } from "@/lib/patterns";

import { useElementWidth } from "./useElementWidth";

export interface ScatterDot {
  id: string;
  label: string;
  accuracy: number | null;
  timeRatio: number | null;
  pattern: string;
  href: string;
  marks?: string;
}

export function AccuracyPaceScatter({
  points,
  activePattern,
  accuracyThreshold = 0.7,
  slowThreshold = 1.2,
}: {
  points: ScatterDot[];
  activePattern?: string | null;
  accuracyThreshold?: number;
  slowThreshold?: number;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [hover, setHover] = useState<ScatterDot | null>(null);
  const narrow = width < 520;
  const W = width;
  const H = narrow ? 300 : 360;
  const L = narrow ? 36 : 44;
  const R = W - 8;
  const T = 22;
  const B = H - (narrow ? 34 : 38);
  const xMin = 0.3;
  const xMax = 2.6;
  const X = (v: number) => L + ((Math.min(Math.max(v, xMin), xMax) - xMin) / (xMax - xMin)) * (R - L);
  const Y = (v: number) => B - Math.max(0, Math.min(1, v)) * (B - T);
  const font = narrow ? 10 : 12;
  const plotted = points.filter((p) => p.accuracy !== null && p.timeRatio !== null);
  const hidden = points.length - plotted.length;
  const xs = X(slowThreshold);
  const ya = Y(accuracyThreshold);
  const quads = [
    { x: L, y: T, w: xs - L, h: ya - T, fill: "#f0fdf4", label: "Fluent", colour: "#15803d", tx: L + 6, ty: T + font + 4, anchor: "start" },
    { x: xs, y: T, w: R - xs, h: ya - T, fill: "#fffbeb", label: "Correct but slow", colour: "#b45309", tx: R - 6, ty: T + font + 4, anchor: "end" },
    { x: L, y: ya, w: xs - L, h: B - ya, fill: "#fff1f2", label: narrow ? "Fast, error-prone" : "Fast but error-prone", colour: "#be123c", tx: L + 6, ty: B - 6, anchor: "start" },
    { x: xs, y: ya, w: R - xs, h: B - ya, fill: "#f5f3ff", label: "Slow and incorrect", colour: "#6d28d9", tx: R - 6, ty: B - 6, anchor: "end" },
  ] as const;
  const xTicks = narrow ? [0.5, 1, 1.5, 2, 2.5] : [0.5, 1, 1.5, 2, 2.5];
  const r = narrow ? 5 : 5.5;

  return (
    <div ref={ref} className="relative">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        className="block max-w-full"
        role="img"
        aria-label={`Students by accuracy and pace: ${plotted.length} plotted`}
      >
        {quads.map((q) => (
          <g key={q.label}>
            <rect x={q.x} y={q.y} width={Math.max(0, q.w)} height={Math.max(0, q.h)} fill={q.fill} />
            <text x={q.tx} y={q.ty} fontSize={font} fontWeight={700} fill={q.colour} textAnchor={q.anchor}>
              {q.label}
            </text>
          </g>
        ))}
        <line x1={X(1)} x2={X(1)} y1={T} y2={B} stroke="#94a3b8" strokeDasharray="3 3" />
        <line x1={L} x2={R} y1={B} y2={B} stroke="#cbd5e1" />
        <line x1={L} x2={L} y1={T} y2={B} stroke="#cbd5e1" />
        {xTicks.map((v) => (
          <text key={v} x={X(v)} y={B + 14} fontSize={font} fill="#64748b" textAnchor="middle">
            {v}×
          </text>
        ))}
        {[0.25, 0.5, 0.75, 1].map((v) => (
          <text key={v} x={L - 6} y={Y(v) + 4} fontSize={font} fill="#64748b" textAnchor="end">
            {v * 100}%
          </text>
        ))}
        <text x={(L + R) / 2} y={H - 4} fontSize={font} fill="#475569" textAnchor="middle">
          Time taken vs expected → (dashed line = expected)
        </text>
        <text x={4} y={12} fontSize={font} fill="#475569">
          ↑ Accuracy
        </text>
        {plotted.map((p) => {
          const dim = !!activePattern && p.pattern !== activePattern;
          return (
            <Link
              key={p.id}
              to={p.href}
              aria-label={`${p.label}: ${Math.round(p.accuracy! * 100)}% accuracy, ${p.timeRatio!.toFixed(1)}× expected time. Open insight`}
              onMouseEnter={() => setHover(p)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(p)}
              onBlur={() => setHover(null)}
              tabIndex={dim ? -1 : 0}
              data-pattern={p.pattern}
            >
              <circle
                cx={X(p.timeRatio!)}
                cy={Y(p.accuracy!)}
                r={hover?.id === p.id ? r + 2 : r}
                fill={patternMeta(p.pattern).colour}
                fillOpacity={dim ? 0.12 : 0.75}
                stroke="#fff"
                strokeWidth={1.2}
                className="cursor-pointer"
              />
            </Link>
          );
        })}
      </svg>
      {hover && (
        <div className="pointer-events-none absolute top-2 left-1/2 max-w-[90%] -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-1.5 text-center text-xs text-white shadow-pop">
          <b>{hover.label}</b> · {Math.round((hover.accuracy ?? 0) * 100)}% · {(hover.timeRatio ?? 0).toFixed(1)}× time
          {hover.marks && ` · ${hover.marks}`}
        </div>
      )}
      {hidden > 0 && (
        <p className="mt-2 text-xs text-slate-500">
          {hidden} student{hidden === 1 ? "" : "s"} not plotted: no timing data (interaction capture not consented) or too few
          answered questions.
        </p>
      )}
    </div>
  );
}
