import { useQuery } from "@tanstack/react-query";
import { Scale } from "lucide-react";

import { api, unwrap, type Schemas } from "@/api/client";
import { Badge, Card, DataTable, EmptyState, ErrorState, PageHeader, Spinner, StatCard, type Column, type Tone } from "@/components/ui";
import { formatDateTime, pct } from "@/lib/format";

type Row = Schemas["AssessmentQualityRow"];

const VERDICT_TONE: Record<string, Tone> = {
  Sound: "green",
  "Weak reliability: combine with other evidence": "amber",
  "Not enough data": "slate",
  "Low reliability: marks are imprecise": "rose",
  "Too long for the time allowed": "amber",
  "Many low-effort attempts": "amber",
};

const columns: Column<Row>[] = [
  {
    key: "test",
    header: "Assessment",
    cell: (r) => (
      <div className="min-w-0">
        <p className="font-semibold text-slate-900">{r.short_code ? `${r.short_code} · ` : ""}{r.title}</p>
        <p className="text-xs text-slate-500">{r.course_code} · {r.students} students{r.analysed_at ? ` · ${formatDateTime(r.analysed_at)}` : ""}</p>
      </div>
    ),
  },
  { key: "verdict", header: "Verdict", cell: (r) => <Badge tone={VERDICT_TONE[r.verdict] ?? "slate"}>{r.verdict}</Badge> },
  {
    key: "kr20",
    header: "Reliability",
    cell: (r) => (
      <span title="KR-20: how consistently the questions measure the same thing (0.7+ is acceptable for a class test)">
        {r.kr20 === null ? "—" : r.kr20.toFixed(2)}
        {r.sem_marks !== null && r.max_marks ? <span className="ml-1 text-xs text-slate-500">±{r.sem_marks.toFixed(1)}/{r.max_marks}</span> : null}
      </span>
    ),
  },
  { key: "speed", header: "Ran out of time", cell: (r) => pct(r.speededness), hideOnMobile: true },
  { key: "effort", header: "Low effort", cell: (r) => pct(r.low_effort_share), hideOnMobile: true },
  {
    key: "pwd",
    header: "PwD time trouble",
    hideOnMobile: true,
    cell: (r) =>
      r.pwd_students ? (
        <span title="Do compensatory-time students still run out of time more than others?">
          {pct(r.pwd_time_trouble_rate)} <span className="text-xs text-slate-500">vs {pct(r.others_time_trouble_rate)}</span>
        </span>
      ) : (
        <span className="text-slate-400">—</span>
      ),
  },
  { key: "review", header: "Questions to review", cell: (r) => r.items_needing_review || <span className="text-slate-400">0</span>, hideOnMobile: true },
  { key: "move", header: "Top teaching move", cell: (r) => <span className="text-[13px] text-slate-600">{r.top_move ?? "—"}</span>, hideOnMobile: true },
];

export default function AssessmentQualityPage() {
  const q = useQuery({ queryKey: ["admin", "assessment-quality"], queryFn: () => unwrap(api.GET("/api/v1/admin/assessment-quality")) });
  const rows = q.data ?? [];
  const reliable = rows.filter((r) => r.kr20 !== null && r.kr20 >= 0.7).length;
  const speeded = rows.filter((r) => (r.speededness ?? 0) >= 0.25).length;
  const pwdGap = rows.filter((r) => r.pwd_students && (r.pwd_time_trouble_rate ?? 0) > (r.others_time_trouble_rate ?? 0) + 0.15).length;

  return (
    <>
      <PageHeader
        title="Assessment quality"
        description="Is each analysed test reliable, fair on time, and fair to students with compensatory time? Read this before comparing marks across classes."
      />
      {q.isPending ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard label="Analysed tests" value={rows.length} icon={<Scale className="size-5" />} />
            <StatCard label="Reliable (KR-20 ≥ 0.7)" value={`${reliable}/${rows.length}`} tone="teal" />
            <StatCard label="Too long for the time" value={speeded} tone={speeded ? "amber" : "slate"} hint="≥ 25% ran out of time" />
            <StatCard label="PwD timing gaps" value={pwdGap} tone={pwdGap ? "rose" : "slate"} hint="extra time not enough" />
          </div>
          <Card className="mt-5" padded={false}>
            <DataTable
              columns={columns}
              rows={rows}
              rowKey={(r) => r.assessment_id}
              caption="Assessment quality"
              empty={<EmptyState icon={<Scale className="size-6" />} title="No analysed assessments yet" description="Quality appears once faculty run the analysis on a closed test." />}
            />
          </Card>
        </>
      )}
    </>
  );
}
