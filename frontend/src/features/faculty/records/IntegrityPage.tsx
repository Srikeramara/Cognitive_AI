/**
 * Writing integrity for one assessment's written answers: evidence that an answer wasn't written in the exam
 * box (pasted in, copied from a classmate, chatbot leftovers), each with how strong it is and why. It is a
 * reason for a conversation, never a verdict: nothing here changes marks, and students are never labelled.
 */
import { useQuery } from "@tanstack/react-query";
import { ClipboardPaste, Copy, Info, ShieldCheck, Type } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import { Callout, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";

import { IntegrityLevelBadge } from "./ExamRecords";

type Report = Schemas["IntegrityReport"];
const FAMILY_ICON = {
  process: <ClipboardPaste className="size-3.5" aria-hidden />,
  similarity: <Copy className="size-3.5" aria-hidden />,
  text: <Type className="size-3.5" aria-hidden />,
};

export default function IntegrityPage({ audience = "faculty" }: { audience?: "faculty" | "admin" }) {
  const { assessmentId = "" } = useParams();
  const report = useQuery({
    queryKey: ["integrity", assessmentId],
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/integrity", { params: { path: { assessment_id: assessmentId } } })),
  });
  const crumbs =
    audience === "admin"
      ? [{ label: "Writing integrity", to: "/admin/integrity" }, { label: "Assessment" }]
      : [
          { label: "Assessments", to: "/faculty/assessments" },
          { label: "Assessment", to: `/faculty/assessments/${assessmentId}` },
          { label: "Writing integrity" },
        ];
  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title="Writing integrity"
        description="Signs that a written answer wasn't written by the student in the exam box, with how strong each sign is and why."
      />
      {report.isPending ? <Skeleton className="h-72" /> : report.isError ? <ErrorState error={report.error} onRetry={() => report.refetch()} /> : <Body r={report.data} audience={audience} />}
    </>
  );
}

function Body({ r, audience }: { r: Report; audience: "faculty" | "admin" }) {
  if (!r.written_items) {
    return (
      <Card>
        <EmptyState icon={<ShieldCheck className="size-6" />} title="No written answers to check" description="Objective questions are auto-marked; paper tests have no typed answers." />
      </Card>
    );
  }
  const total = r.counts.strong + r.counts.moderate + r.counts.weak;
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Answers checked" value={String(r.answers_checked)} hint={`${r.with_process_data} with a writing record`} />
        <Stat label="Strong evidence" value={String(r.counts.strong)} hint="Talk to the student" tone="text-rose-700" />
        <Stat label="Some evidence" value={String(r.counts.moderate)} hint="Worth a closer look" tone="text-amber-700" />
        <Stat label="Weak signs" value={String(r.counts.weak)} hint="Usually innocent" />
      </div>

      <Callout tone="sky" icon={<Info className="size-4" />} title="What this can and can't tell you">
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {r.limits.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Callout>

      {r.pairs.length > 0 && (
        <Card>
          <CardHeader title="Answers that share unusual wording" description="Phrases from the question, the model answer, the rubric or used by several classmates are ignored." />
          <ul className="space-y-3" aria-label="Similar answers">
            {r.pairs.map((p) => (
              <li key={`${p.a.response_id}-${p.b.response_id}`} className="rounded-xl border border-slate-200 p-3">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                  <IntegrityLevelBadge level={p.level} />
                  {p.a.full_name} and {p.b.full_name}
                  <span className="font-normal text-slate-500">
                    · Q{p.label} · {p.shared_words} shared words ({Math.round(p.overlap_pct)}% of the shorter answer)
                  </span>
                </p>
                <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-slate-700 italic">“{p.excerpt}”</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader title="Answers with a sign" description={total ? "Strongest first. Each reason says what was seen; none of them is proof." : undefined} />
        {total === 0 ? (
          <p className="flex items-center gap-2 text-sm text-teal-800">
            <ShieldCheck className="size-4" aria-hidden /> Nothing stood out in {r.answers_checked} written answers.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100" aria-label="Answers with a sign">
            {r.answers.map((a) => (
              <li key={a.response_id} className="py-3">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <IntegrityLevelBadge level={a.level} />
                  {audience === "faculty" ? (
                    <Link to={`/faculty/attempts/${a.attempt_id}`} className="font-semibold text-brand-700 hover:underline">
                      {a.full_name}
                    </Link>
                  ) : (
                    <span className="font-semibold text-slate-900">{a.full_name}</span>
                  )}
                  <span className="text-slate-500">
                    {a.roll_number} · Q{a.label} · {a.words} words
                  </span>
                </p>
                <ul className="mt-1.5 space-y-1">
                  {a.signals.map((s) => (
                    <li key={s.code} className="flex items-start gap-1.5 text-[13px] text-slate-700">
                      <span className="mt-0.5 text-slate-400">{FAMILY_ICON[s.family]}</span>
                      <span>
                        <span className="font-medium text-slate-900">{s.level === "strong" ? "Strong" : s.level === "moderate" ? "Some" : "Weak"}:</span> {s.text}
                      </span>
                    </li>
                  ))}
                </ul>
                {!a.process_recorded && <p className="mt-1 text-xs text-slate-500">No writing record (no consent to interaction capture).</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value, hint, tone = "text-slate-900" }: { label: string; value: string; hint: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tone}`}>{value}</p>
      <p className="text-xs text-slate-500">{hint}</p>
    </div>
  );
}
