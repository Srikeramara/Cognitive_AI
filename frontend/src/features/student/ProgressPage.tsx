import { LineChart as LineChartIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { useUser } from "@/auth/AuthProvider";
import { heatClass, LineChart, PatternBadge } from "@/components/charts";
import { Card, CardHeader, EmptyState, ErrorState, Field, PageHeader, Select, Skeleton, StatCard } from "@/components/ui";
import { formatDate, ratio } from "@/lib/format";
import { useOfferings } from "@/lib/queries";
import { useProgress } from "./hooks";

interface TopicRow {
  label: string;
  accuracy: number | null;
}

export default function ProgressPage() {
  const user = useUser();
  const offerings = useOfferings();
  const [selected, setSelected] = useState<string>();
  const offeringId = selected ?? offerings.data?.[0]?.id;
  const progress = useProgress(user.id, offeringId);
  const points = progress.data?.points ?? [];
  const first = points[0];
  const last = points.at(-1);

  const topicNames = Array.from(new Set(points.flatMap((p) => (p.topics as unknown as TopicRow[]).map((t) => t.label))));

  return (
    <>
      <PageHeader
        title="Your progress"
        description="Every test adds to the picture: not just marks, but how you work."
        actions={
          offerings.data && offerings.data.length > 1 ? (
            <Field label="Course" htmlFor="course" className="w-64">
              <Select id="course" value={offeringId} onChange={(e) => setSelected(e.target.value)}>
                {offerings.data.map((o) => (
                  <option key={o.id} value={o.id}>{o.course_code} · {o.course_title}</option>
                ))}
              </Select>
            </Field>
          ) : offerings.data?.[0] ? (
            <span className="text-sm font-medium text-slate-600">{offerings.data[0].course_code} · {offerings.data[0].course_title}</span>
          ) : null
        }
      />
      {progress.isError && <ErrorState error={progress.error} onRetry={() => progress.refetch()} />}
      {progress.isPending && offeringId ? (
        <Skeleton className="h-72" />
      ) : points.length === 0 ? (
        <Card><EmptyState icon={<LineChartIcon className="size-6" />} title="No released results yet" description="Your progress chart appears after your first result is released." /></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Score" value={`${Math.round(first?.percentage ?? 0)}% → ${Math.round(last?.percentage ?? 0)}%`} hint={`${first?.short_code} to ${last?.short_code}`} />
            <StatCard label="Pace (time vs expected)" value={`${ratio(first?.time_ratio)} → ${ratio(last?.time_ratio)}`} hint="Closer to 1.0× is comfortable pace" tone="teal" />
            <StatCard label="Tests analysed" value={points.length} tone="violet" />
            <StatCard label="Latest test" value={<PatternBadge pattern={last?.pattern} student />} tone="amber" />
          </div>

          <Card className="mt-5">
            <CardHeader title="Score and pace across tests" description="Score in blue, time taken vs expected in teal (lower is quicker)." />
            <LineChart
              labels={points.map((p) => p.short_code ?? p.title)}
              series={[
                { name: "Score", values: points.map((p) => (p.percentage === null ? null : p.percentage / 100)), colour: "var(--color-brand-600)", format: (v) => `${Math.round(v * 100)}%` },
                { name: "Pace", values: points.map((p) => p.time_ratio ?? null), colour: "#0d9488", max: 2.5, format: (v) => `${v.toFixed(1)}×` },
              ]}
            />
          </Card>

          <div className="mt-5 grid gap-5 lg:grid-cols-[1.3fr_1fr]">
            <Card padded={false}>
              <div className="p-5 pb-3"><CardHeader title="Topic mastery over time" className="mb-0" /></div>
              <div className="overflow-x-auto px-5 pb-5 scrollbar-thin">
                <table className="w-full min-w-[420px] border-separate border-spacing-1 text-xs">
                  <thead>
                    <tr>
                      <th className="text-left font-medium text-slate-500" />
                      {points.map((p) => <th key={p.attempt_id} className="font-semibold text-slate-500">{p.short_code}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {topicNames.map((name) => (
                      <tr key={name}>
                        <td className="pr-2 text-[13px] text-slate-700">{name}</td>
                        {points.map((p) => {
                          const t = (p.topics as unknown as TopicRow[]).find((x) => x.label === name);
                          return (
                            <td key={p.attempt_id} className={`rounded-md py-2 text-center font-semibold ${heatClass(t?.accuracy)}`}>
                              {t?.accuracy === null || t?.accuracy === undefined ? "—" : `${Math.round(t.accuracy * 100)}%`}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card>
              <CardHeader title="Test by test" />
              <ul className="divide-y divide-slate-100">
                {points.map((p) => (
                  <li key={p.attempt_id}>
                    <Link to={`/student/results/${p.attempt_id}`} className="flex items-center justify-between gap-3 py-2.5 hover:text-brand-700">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{p.title}</span>
                        <span className="text-xs text-slate-500">{formatDate(p.opens_at)}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <PatternBadge pattern={p.pattern} student />
                        <b className="w-11 text-right text-sm">{p.percentage !== null ? `${Math.round(p.percentage)}%` : "—"}</b>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
