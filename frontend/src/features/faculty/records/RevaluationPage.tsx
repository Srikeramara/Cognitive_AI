/**
 * Revaluation requests for one assessment: the student's reason, their answer, and the same rubric (or a marks
 * box for paper scripts) to re-mark it. The reply goes back to the student with the outcome.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { CheckCircle2, MessageSquareQuote } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, PageHeader, Skeleton, Textarea, useToast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { qk } from "@/lib/queries";

import { useAssessmentDetail } from "../insights/api";
import { rubricMarks } from "../MarkingPage";

type Request = Schemas["RevaluationOut"];
interface RubricLine {
  id: string;
  label: string;
  kind: "criterion" | "error";
  points: number;
}
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

export default function RevaluationPage() {
  const { assessmentId = "" } = useParams();
  const assessment = useAssessmentDetail(assessmentId);
  const requests = useQuery({
    queryKey: ["revaluations", assessmentId],
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/revaluations", { params: { path: { assessment_id: assessmentId } } })),
  });
  const a = assessment.data;
  const pending = requests.data?.filter((r) => r.status === "pending") ?? [];
  const done = requests.data?.filter((r) => r.status === "resolved") ?? [];

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "Assessments", to: "/faculty/assessments" },
          { label: a?.short_code ?? "Assessment", to: `/faculty/assessments/${assessmentId}` },
          { label: "Revaluation" },
        ]}
        title="Revaluation requests"
        description="Re-mark with the same rubric and reply. Marks may go up, stay the same, or go down; the student sees your reply."
      />
      {requests.isPending ? (
        <Skeleton className="h-64" />
      ) : requests.isError ? (
        <ErrorState error={requests.error} onRetry={() => requests.refetch()} />
      ) : !requests.data.length ? (
        <Card>
          <EmptyState icon={<MessageSquareQuote className="size-6" />} title="No requests" description="Students haven't asked for any answer to be re-marked." />
        </Card>
      ) : (
        <div className="space-y-4">
          {pending.map((r) => (
            <RequestCard key={r.id} r={r} assessmentId={assessmentId} />
          ))}
          {done.length > 0 && <h2 className="pt-2 text-sm font-semibold text-slate-700">Answered</h2>}
          {done.map((r) => (
            <RequestCard key={r.id} r={r} assessmentId={assessmentId} />
          ))}
        </div>
      )}
    </>
  );
}

function RequestCard({ r, assessmentId }: { r: Request; assessmentId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const rubric = (r.rubric ?? []) as unknown as RubricLine[];
  const [ticked, setTicked] = useState<string[]>(r.rubric_selection);
  const [adjustment, setAdjustment] = useState(String(r.adjustment || 0));
  const [marks, setMarks] = useState(r.current_marks === null ? "" : String(r.current_marks));
  const [reply, setReply] = useState("");
  const preview = rubric.length ? rubricMarks(rubric, ticked, r.marks, Number(adjustment) || 0) : Number(marks) || 0;
  const resolve = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT("/api/v1/revaluations/{request_id}", {
          params: { path: { request_id: r.id } },
          body: rubric.length
            ? { rubric_item_ids: ticked, adjustment: Number(adjustment) || 0, reply }
            : { marks: Number(marks), adjustment: 0, reply },
        }),
      ),
    onSuccess: (done) => {
      void qc.invalidateQueries({ queryKey: ["revaluations", assessmentId] });
      void qc.invalidateQueries({ queryKey: qk.assessment(assessmentId) });
      void qc.invalidateQueries({ queryKey: ["assessments"] });
      toast.success(`Re-marked: ${fmt(done.marks_before)} → ${fmt(done.marks_after)}. The student can see your reply.`);
    },
    onError: toast.error,
  });
  const resolved = r.status === "resolved";

  return (
    <Card aria-label={`Request from ${r.full_name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold text-slate-900">
          {r.full_name}
          {r.roll_number && <span className="ml-1.5 font-normal text-slate-500">{r.roll_number}</span>}
        </p>
        <Badge tone="slate">Q{r.label} · {fmt(r.marks)} mark{r.marks === 1 ? "" : "s"}</Badge>
        {resolved ? <Badge tone="teal">Answered</Badge> : <Badge tone="amber">Waiting</Badge>}
        <span className="ml-auto text-xs text-slate-500">Asked {formatDateTime(r.created_at)}</span>
      </div>
      <blockquote className="mt-3 rounded-lg border-l-4 border-amber-300 bg-amber-50/60 px-3 py-2 text-[13px] text-slate-800">“{r.reason}”</blockquote>
      <p className="mt-3 text-xs font-medium text-slate-500">Question</p>
      <p className="text-[13px] whitespace-pre-line text-slate-800">{r.stem}</p>
      {r.text_value ? (
        <>
          <p className="mt-3 text-xs font-medium text-slate-500">Student's answer</p>
          <div className="mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 p-3 text-[14px] whitespace-pre-wrap text-slate-900">{r.text_value}</div>
        </>
      ) : (
        <p className="mt-3 text-[13px] text-slate-600">Written on paper: re-check the answer script, then enter the marks.</p>
      )}

      {resolved ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg bg-teal-50 p-3 text-[13px] text-teal-900">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            {fmt(r.marks_before)} → <strong>{fmt(r.marks_after)}</strong>. {r.reply}
          </p>
        </div>
      ) : (
        <form
          className="mt-4 grid gap-4 lg:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            resolve.mutate();
          }}
        >
          {rubric.length ? (
            <fieldset>
              <legend className="text-sm font-semibold text-slate-900">Rubric (current marking ticked)</legend>
              <ul className="mt-2 space-y-1.5">
                {rubric.map((line) => (
                  <li key={line.id}>
                    <label
                      className={clsx(
                        "flex cursor-pointer items-start gap-2.5 rounded-lg border p-2 text-[13px]",
                        ticked.includes(line.id) ? (line.kind === "criterion" ? "border-teal-300 bg-teal-50" : "border-rose-300 bg-rose-50") : "border-slate-200",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 accent-brand-600"
                        checked={ticked.includes(line.id)}
                        onChange={() => setTicked((t) => (t.includes(line.id) ? t.filter((x) => x !== line.id) : [...t, line.id]))}
                      />
                      <span>
                        {line.label}
                        <span className="ml-1 text-xs text-slate-500">{line.kind === "criterion" ? `+${line.points}` : line.points ? `−${line.points}` : "mistake"}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <Field label="Adjustment (marks)" htmlFor={`adj-${r.id}`} className="mt-2">
                <Input id={`adj-${r.id}`} type="number" step={0.5} value={adjustment} onChange={(e) => setAdjustment(e.target.value)} className="w-28" />
              </Field>
            </fieldset>
          ) : (
            <Field label={`Marks after re-checking (out of ${fmt(r.marks)})`} htmlFor={`marks-${r.id}`}>
              <Input id={`marks-${r.id}`} type="number" min={0} max={r.marks} step={0.5} value={marks} onChange={(e) => setMarks(e.target.value)} className="w-28" />
            </Field>
          )}
          <div className="flex flex-col gap-3">
            <Field label="Reply to the student" htmlFor={`reply-${r.id}`} required>
              <Textarea id={`reply-${r.id}`} rows={3} maxLength={1000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="What you found, in a sentence or two." />
            </Field>
            <p className="text-sm text-slate-700" aria-live="polite">
              {fmt(r.current_marks)} → <strong className="text-lg text-slate-900">{fmt(preview)}</strong> / {fmt(r.marks)}
            </p>
            <Button type="submit" className="self-start" loading={resolve.isPending} disabled={reply.trim().length < 3}>
              Save outcome
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
