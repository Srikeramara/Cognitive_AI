import clsx from "clsx";
import { ArrowRight, Lightbulb } from "lucide-react";
import { useParams } from "react-router-dom";

import { heatClass, PatternBadge } from "@/components/charts";
import {
  Avatar,
  Badge,
  ButtonLink,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  type Column,
} from "@/components/ui";
import { patternStreak } from "@/features/analysis/model";
import { formatDate, pct, ratio } from "@/lib/format";
import { patternMeta } from "@/lib/patterns";

import { useAccommodations, useOffering, useStudentProgress, useUserById, type ProgressPoint } from "./insights/api";
import { firstName } from "./insights/copy";
import { MentoringNotes } from "./insights/MentoringNotes";
import { TrendChart } from "./insights/TrendChart";

interface TopicRow {
  key: string;
  label: string;
  correct: number;
  gradable: number;
  accuracy: number | null;
}

export default function StudentProfilePage() {
  const { offeringId, studentId } = useParams();
  const student = useUserById(studentId);
  const offering = useOffering(offeringId);
  const progress = useStudentProgress(studentId, offeringId);
  const accommodations = useAccommodations(studentId);

  if (student.error) return <ErrorState error={student.error} onRetry={() => student.refetch()} />;

  const s = student.data;
  const o = offering.data;
  const name = s?.full_name ?? "Student";
  const points = progress.data?.points ?? [];
  const label = (p: ProgressPoint) => p.short_code ?? p.title;
  const today = new Date().toISOString().slice(0, 10);
  const activeProvision = accommodations.data?.find(
    (x) => x.valid_from <= today && (!x.valid_to || x.valid_to >= today) && (x.time_multiplier ?? 1) > 1,
  );

  const columns: Column<ProgressPoint>[] = [
    {
      key: "assessment",
      header: "Assessment",
      cell: (p) => (
        <div>
          <p className="font-semibold text-slate-900">{label(p)}</p>
          <p className="text-xs text-slate-500">{p.title}</p>
        </div>
      ),
    },
    { key: "date", header: "Date", cell: (p) => formatDate(p.opens_at), hideOnMobile: true },
    { key: "marks", header: "Marks", cell: (p) => <span className="font-semibold">{p.percentage === null ? "—" : `${Math.round(p.percentage)}%`}</span> },
    { key: "time", header: "Time", cell: (p) => ratio(p.time_ratio), hideOnMobile: true },
    {
      key: "pattern",
      header: "Pattern",
      cell: (p) => (p.pattern ? <PatternBadge pattern={p.pattern} /> : <span className="text-xs text-slate-400">Not analysed</span>),
    },
    {
      key: "open",
      header: <span className="sr-only">Insight</span>,
      cell: (p) =>
        p.pattern ? (
          <ButtonLink to={`/faculty/attempts/${p.attempt_id}`} size="sm" variant="ghost" aria-label={`Open ${label(p)} insight`}>
            Insight <ArrowRight className="size-3.5" />
          </ButtonLink>
        ) : (
          <ButtonLink to={`/faculty/assessments/${p.assessment_id}/insights`} size="sm" variant="ghost" aria-label={`Open ${label(p)} class insights`}>
            Class view
          </ButtonLink>
        ),
    },
  ];

  const analysed = points.filter((p) => p.topics.length);
  const topicMap = new Map<string, string>();
  analysed.forEach((p) => (p.topics as unknown as TopicRow[]).forEach((t) => topicMap.set(t.key, t.label)));
  const topicCell = (p: ProgressPoint, key: string) => (p.topics as unknown as TopicRow[]).find((t) => t.key === key);

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "Students", to: `/faculty/students?class=${offeringId}` },
          { label: name },
        ]}
        title={
          <span className="flex items-center gap-3">
            <Avatar name={name} />
            {name}
          </span>
        }
        description={[
          s?.student_profile?.roll_number && `Roll no. ${s.student_profile.roll_number}`,
          o && `${o.course_code} ${o.course_title} · Section ${o.section}`,
          o?.term_name,
        ]
          .filter(Boolean)
          .join(" · ")}
        eyebrow={
          activeProvision ? (
            <Badge tone="sky">PwD compensatory time {activeProvision.time_multiplier?.toFixed(2)}× · included in expected times</Badge>
          ) : undefined
        }
        actions={
          <ButtonLink to={`/faculty/students?class=${offeringId}`} variant="secondary" size="sm">
            All students
          </ButtonLink>
        }
      />

      {progress.isLoading ? (
        <Skeleton className="h-72" />
      ) : progress.error ? (
        <ErrorState error={progress.error} onRetry={() => progress.refetch()} />
      ) : !points.length ? (
        <Card>
          <EmptyState title="No submitted assessments yet" description={`Progress appears here once ${firstName(name)} submits an assessment in this class.`} />
        </Card>
      ) : (
        <>
          <ProgressSummary points={points} name={firstName(name)} />
          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Marks across assessments" />
              <TrendChart
                title="Marks (%)"
                labels={points.map(label)}
                values={points.map((p) => p.percentage)}
                colour="var(--color-brand-600)"
                max={100}
                format={(v) => `${Math.round(v)}%`}
              />
            </Card>
            <Card>
              <CardHeader title="Pace across assessments" />
              <TrendChart
                title="Time taken vs expected"
                labels={points.map(label)}
                values={points.map((p) => p.time_ratio)}
                colour="var(--color-pattern-slow)"
                max={Math.max(2, ...points.map((p) => (p.time_ratio ?? 0) + 0.3))}
                format={(v) => `${v.toFixed(1)}×`}
                reference={{ value: 1, label: "expected time" }}
              />
            </Card>
          </div>

          <Card className="mt-5" padded={false}>
            <div className="p-5 pb-3">
              <CardHeader title="Assessments" description="Open an insight for the evidence behind each pattern." className="mb-0" />
            </div>
            <DataTable caption="Assessments taken" columns={columns} rows={points} rowKey={(p) => p.attempt_id} />
          </Card>

          <Card className="mt-5">
            <CardHeader title="Topic mastery over time" description="Accuracy in each topic, per assessment. Blank where a topic wasn't assessed." />
            {analysed.length && topicMap.size ? (
              <div className="overflow-x-auto scrollbar-thin">
                <table className="w-full border-separate border-spacing-1 text-[13px]">
                  <caption className="sr-only">Topic accuracy by assessment</caption>
                  <thead>
                    <tr className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                      <th scope="col" className="px-1 text-left">Topic</th>
                      {analysed.map((p) => (
                        <th key={p.attempt_id} scope="col" className="w-20 text-center">
                          {label(p)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...topicMap.entries()].map(([key, topicLabel]) => (
                      <tr key={key}>
                        <th scope="row" className="px-1 py-1 text-left font-medium text-slate-700">{topicLabel}</th>
                        {analysed.map((p) => {
                          const c = topicCell(p, key);
                          return (
                            <td
                              key={p.attempt_id}
                              className={clsx("rounded-lg py-2 text-center font-semibold", c ? heatClass(c.accuracy) : "text-slate-300")}
                              title={c ? `${topicLabel} in ${label(p)}: ${c.correct}/${c.gradable} correct` : "Not assessed"}
                            >
                              {c ? pct(c.accuracy) : "·"}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">No analysed assessments yet.</p>
            )}
          </Card>
        </>
      )}

      {studentId && <MentoringNotes className="mt-5" studentId={studentId} offeringId={offeringId} studentName={firstName(name)} />}
    </>
  );
}

function ProgressSummary({ points, name }: { points: ProgressPoint[]; name: string }) {
  // Trends use analysed assessments only, so an unanalysed quiz doesn't swing the story.
  const base = points.some((p) => p.pattern) ? points.filter((p) => p.pattern) : points;
  const withMarks = base.filter((p) => p.percentage !== null);
  const first = withMarks[0];
  const last = withMarks[withMarks.length - 1];
  const { latest, streak } = patternStreak(points);
  const delta = first && last && first !== last ? Math.round((last.percentage ?? 0) - (first.percentage ?? 0)) : null;

  const sentences: string[] = [];
  if (delta !== null && first && last) {
    sentences.push(
      delta > 0
        ? `Marks rose from ${Math.round(first.percentage!)}% (${first.short_code ?? first.title}) to ${Math.round(last.percentage!)}% (${last.short_code ?? last.title}).`
        : delta < 0
          ? `Marks fell from ${Math.round(first.percentage!)}% (${first.short_code ?? first.title}) to ${Math.round(last.percentage!)}% (${last.short_code ?? last.title}).`
          : `Marks are steady at ${Math.round(last.percentage!)}%.`,
    );
  }
  if (latest?.pattern && latest.pattern !== "insufficient_data") {
    const meta = patternMeta(latest.pattern);
    sentences.push(
      streak >= 2
        ? `“${meta.label}” has repeated in the last ${streak} analysed assessments. ${meta.faculty}`
        : `Latest indicator: “${meta.label}”. ${meta.faculty}`,
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Card>
        <p className="text-[13px] font-medium text-slate-500">Latest marks{last ? ` · ${last.short_code ?? last.title}` : ""}</p>
        <p className="mt-1 text-2xl font-bold text-slate-900">{last?.percentage != null ? `${Math.round(last.percentage)}%` : "—"}</p>
        {delta !== null && (
          <p className={clsx("text-xs font-semibold", delta >= 0 ? "text-teal-700" : "text-rose-700")}>
            {delta >= 0 ? "▲" : "▼"} {Math.abs(delta)} pts since {first?.short_code ?? first?.title}
          </p>
        )}
      </Card>
      <Card>
        <p className="text-[13px] font-medium text-slate-500">Latest pattern</p>
        <div className="mt-2">{latest?.pattern ? <PatternBadge pattern={latest.pattern} /> : "—"}</div>
        <p className="mt-1 text-xs text-slate-500">{latest ? `${latest.short_code ?? latest.title} · indicator, not a label` : "No analysis yet"}</p>
      </Card>
      <Card className="sm:col-span-1">
        <p className="flex items-center gap-1.5 text-[13px] font-medium text-slate-500">
          <Lightbulb className="size-4 text-amber-500" aria-hidden /> What this suggests
        </p>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-700">
          {sentences.length ? sentences.join(" ") : `Not enough analysed assessments to see a trend for ${name} yet.`}
        </p>
      </Card>
    </div>
  );
}
