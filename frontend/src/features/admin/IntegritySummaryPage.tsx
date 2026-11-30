/** Admin: writing-integrity counts for every online assessment with written answers, across the institute. */
import { useQuery } from "@tanstack/react-query";
import { Info, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";

import { api, unwrap } from "@/api/client";
import { Callout, Card, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";

export default function IntegritySummaryPage() {
  const rows = useQuery({
    queryKey: ["integrity-summary"],
    queryFn: () => unwrap(api.GET("/api/v1/institution/integrity")),
  });
  return (
    <>
      <PageHeader
        title="Writing integrity"
        description="Where written answers show signs of being pasted, copied or chatbot-written, assessment by assessment."
      />
      <Callout tone="sky" icon={<Info className="size-4" />} className="mb-4">
        Counts of answers by the strength of the evidence. They point faculty to conversations; they never change marks or
        label a student. Text style alone is never treated as more than a weak sign.
      </Callout>
      {rows.isPending ? (
        <Skeleton className="h-48" />
      ) : rows.isError ? (
        <ErrorState error={rows.error} onRetry={() => rows.refetch()} />
      ) : !rows.data.length ? (
        <Card>
          <EmptyState icon={<ShieldCheck className="size-6" />} title="No written answers yet" description="Online tests with written questions appear here once students submit." />
        </Card>
      ) : (
        <Card padded={false}>
          <table className="w-full text-sm" aria-label="Writing integrity by assessment">
            <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500 uppercase">
              <tr>
                <th scope="col" className="px-4 py-2">Assessment</th>
                <th scope="col" className="px-4 py-2 text-right">Answers</th>
                <th scope="col" className="px-4 py-2 text-right">Strong</th>
                <th scope="col" className="px-4 py-2 text-right">Some</th>
                <th scope="col" className="px-4 py-2 text-right">Weak</th>
              </tr>
            </thead>
            <tbody>
              {rows.data.map((r) => (
                <tr key={r.assessment_id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5">
                    <Link to={`/admin/integrity/${r.assessment_id}`} className="font-semibold text-brand-700 hover:underline">
                      {r.short_code ? `${r.short_code} · ` : ""}
                      {r.title}
                    </Link>
                    <span className="ml-2 text-xs text-slate-500">{r.course_code}</span>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{r.answers_checked}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-rose-700 tabular-nums">{r.strong || "–"}</td>
                  <td className="px-4 py-2.5 text-right text-amber-700 tabular-nums">{r.moderate || "–"}</td>
                  <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">{r.weak || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
