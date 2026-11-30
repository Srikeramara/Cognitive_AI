/** Small responsive line chart (real pixel width so text stays legible on a phone). */
import { useElementWidth } from "./useElementWidth";

export function TrendChart({
  title,
  labels,
  values,
  colour,
  max,
  format,
  reference,
  height = 170,
}: {
  title: string;
  labels: string[];
  values: (number | null)[];
  colour: string;
  max: number;
  format: (v: number) => string;
  reference?: { value: number; label: string };
  height?: number;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const W = width;
  const H = height;
  const L = 16;
  const R = W - 16;
  const T = 26;
  const B = H - 26;
  const n = labels.length;
  const X = (i: number) => (n <= 1 ? (L + R) / 2 : L + 18 + (i * (R - L - 36)) / (n - 1));
  const Y = (v: number) => B - Math.max(0, Math.min(1, v / max)) * (B - T);
  const pts = values.map((v, i) => (v === null ? null : ([X(i), Y(v), v] as const)));
  const d = pts
    .filter((p): p is readonly [number, number, number] => p !== null)
    .map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`)
    .join(" ");
  const labelEvery = Math.max(1, Math.ceil((n * 56) / Math.max(1, R - L)));
  const described = values
    .map((v, i) => `${labels[i]}: ${v === null ? "no data" : format(v)}`)
    .join(", ");
  return (
    <div ref={ref}>
      <p className="mb-1 text-[13px] font-semibold text-slate-700">{title}</p>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full" role="img" aria-label={`${title}. ${described}`}>
        {[0, 0.5, 1].map((g) => (
          <line key={g} x1={L} x2={R} y1={B - g * (B - T)} y2={B - g * (B - T)} stroke="#eef0f5" />
        ))}
        {reference && (
          <g>
            <line x1={L} x2={R} y1={Y(reference.value)} y2={Y(reference.value)} stroke="#94a3b8" strokeDasharray="4 3" />
            <text x={R} y={Y(reference.value) - 4} fontSize={11} fill="#64748b" textAnchor="end">
              {reference.label}
            </text>
          </g>
        )}
        {labels.map((l, i) =>
          i % labelEvery === 0 || i === n - 1 ? (
            <text key={`${l}-${i}`} x={X(i)} y={H - 6} fontSize={12} fill="#64748b" textAnchor="middle">
              {l}
            </text>
          ) : null,
        )}
        <path d={d} fill="none" stroke={colour} strokeWidth={2.5} strokeLinejoin="round" />
        {pts.map((p, i) =>
          p ? (
            <g key={i}>
              <circle cx={p[0]} cy={p[1]} r={4.5} fill="#fff" stroke={colour} strokeWidth={2.5} />
              <text x={p[0]} y={p[1] - 9} fontSize={12} fontWeight={700} fill={colour} textAnchor="middle">
                {format(p[2])}
              </text>
            </g>
          ) : null,
        )}
      </svg>
    </div>
  );
}
