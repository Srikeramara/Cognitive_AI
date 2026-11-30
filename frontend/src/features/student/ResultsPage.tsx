import { BarChart3, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

import { Badge, Card, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { ASSESSMENT_TYPE_LABEL, formatDate, marks } from "@/lib/format";
import { groupAssessments, useMyAssessments, useResult, type MyAssessment } from "./hooks";

function ResultRow({ a }: { a: MyAssessment }) {
  const result = useResult(a.latest_attempt_id ?? undefined);
  const pct = result.data?.percentage;
  return (
    <Link
      to={`/student/results/${a.latest_attempt_id}`}
      className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-card transition hover:border-brand-200"
    >
      <div className="grid size-14 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
        {result.isPending ? <Skeleton className="size-8" /> : <span className="text-lg font-bold">{pct !== null && pct !== undefined ? `${Math.round(pct)}%` : "—"}</span>}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-slate-900">{a.title}</p>
        <p className="text-[13px] text-slate-500">
          {a.course_code} · {ASSESSMENT_TYPE_LABEL[a.assessment_type]} · {formatDate(a.opens_at)}
        </p>
      </div>
      <div className="hidden text-right sm:block">
        <p className="font-semibold">{marks(result.data?.marks_obtained, result.data?.max_marks)}</p>
        <p className="text-xs text-slate-500">marks</p>
      </div>
      <ChevronRight className="size-5 text-slate-400" />
    </Link>
  );
}

export default function ResultsPage() {
  const mine = useMyAssessments();
  const groups = mine.data ? groupAssessments(mine.data) : null;
  return (
    <>
      <PageHeader title="Results" description="Marks and personal feedback for your tests." />
      {mine.isError && <ErrorState error={mine.error} onRetry={() => mine.refetch()} />}
      {!groups ? (
        <div className="space-y-3"><Skeleton className="h-20" /><Skeleton className="h-20" /></div>
      ) : (
        <div className="space-y-6">
          {groups.released.length ? (
            <div className="space-y-3">{groups.released.map((a) => <ResultRow key={a.assessment_id} a={a} />)}</div>
          ) : (
            <Card><EmptyState icon={<BarChart3 className="size-6" />} title="No results yet" description="Results appear here once your faculty releases them." /></Card>
          )}
          {groups.awaiting.length > 0 && (
            <Card>
              <h2 className="mb-3 text-[15px] font-semibold">Waiting for results</h2>
              <ul className="space-y-2">
                {groups.awaiting.map((a) => (
                  <li key={a.assessment_id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate">{a.title}</span>
                    <Badge tone="brand">Submitted</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
