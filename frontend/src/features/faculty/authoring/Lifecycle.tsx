import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { BarChart3, Check, Lock, PenLine, PlayCircle, Send, Sparkles, Table2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import { Button, ButtonLink, Callout, Card, ConfirmDialog, useToast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { qk } from "@/lib/queries";

import { ak, type AssessmentDetail, type AssessmentStatus } from "./api";

const ORDER: AssessmentStatus[] = ["draft", "published", "closed", "results_released"];

/** Status timeline plus the single next action for a published, closed or released assessment. */
export function Lifecycle({ a }: { a: AssessmentDetail }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<"close" | "release" | null>(null);
  const [analysis, setAnalysis] = useState<Schemas["AnalysisRunResult"] | null>(null);
  const at = ORDER.indexOf(a.status);
  const now = Date.now();
  const upcoming = a.status === "published" && a.opens_at && new Date(a.opens_at).getTime() > now;
  const windowOver = a.status === "published" && a.closes_at && new Date(a.closes_at).getTime() < now;
  // Persisted by the backend, so "analysis done" survives a reload.
  const analysedAt = analysis?.computed_at ?? a.analysed_at ?? null;
  const paper = a.delivery === "paper";
  const hasWritten = a.items.some((i) => i.question_type === "short_answer" || i.question_type === "long_answer");
  const marking = useQuery({
    queryKey: ["marking", a.id],
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/marking", { params: { path: { assessment_id: a.id } } })),
    enabled: !paper && hasWritten && a.status !== "draft",
  });
  const toMark = marking.data?.remaining ?? 0;

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: qk.assessment(a.id) });
    void qc.invalidateQueries({ queryKey: qk.assessments(a.offering_id) });
    void qc.invalidateQueries({ queryKey: ak.blueprint(a.id) });
  };
  const close = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/assessments/{assessment_id}/close", { params: { path: { assessment_id: a.id } } })),
    onSuccess: async () => {
      setDialog(null);
      await refresh();
      toast.success("Assessment closed. Run the analysis next.");
    },
    onError: (e) => {
      setDialog(null);
      toast.error(e);
    },
  });
  const analyse = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/assessments/{assessment_id}/analysis", { params: { path: { assessment_id: a.id } } })),
    onSuccess: (r) => {
      setAnalysis(r);
      void qc.invalidateQueries({ queryKey: ["assessment", a.id] });
      toast.success(`Analysis complete: ${r.attempts_analysed} attempts and ${r.items_analysed} questions analysed.`);
    },
    onError: toast.error,
  });
  const release = useMutation({
    mutationFn: () =>
      unwrap(api.POST("/api/v1/assessments/{assessment_id}/release-results", { params: { path: { assessment_id: a.id } } })),
    onSuccess: async () => {
      setDialog(null);
      await refresh();
      toast.success("Results released. Students can now see their marks and feedback.");
    },
    onError: (e) => {
      setDialog(null);
      toast.error(e);
    },
  });

  const steps = [
    { label: "Draft", when: a.created_at },
    { label: "Published", when: a.published_at },
    { label: "Closed", when: at >= 2 ? a.closes_at : null },
    { label: "Results released", when: a.results_released_at },
  ];

  return (
    <Card>
      <ol className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Lifecycle">
        {steps.map((s, i) => {
          const done = i <= at;
          return (
            <li key={s.label} className="flex items-start gap-2" aria-current={i === at ? "step" : undefined}>
              <span
                className={clsx(
                  "grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold",
                  i === at ? "bg-brand-600 text-white" : done ? "bg-teal-100 text-teal-700" : "bg-slate-100 text-slate-400",
                )}
              >
                {done && i < at ? <Check className="size-3.5" aria-hidden /> : i + 1}
              </span>
              <div className="min-w-0">
                <p className={clsx("text-sm font-semibold", done ? "text-slate-900" : "text-slate-400")}>{s.label}</p>
                <p className="text-xs text-slate-500">{done && s.when ? formatDateTime(s.when) : "—"}</p>
              </div>
            </li>
          );
        })}
      </ol>

      {a.status === "published" && paper && (
        <div className="flex flex-col gap-3 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center">
          <div className="flex-1 text-sm text-slate-700">
            <p className="font-semibold text-slate-900">Written on paper</p>
            <p>Enter each student's question-wise marks from the answer scripts. Close it when every script is entered.</p>
          </div>
          <ButtonLink to={`/faculty/assessments/${a.id}/marks`} icon={<Table2 className="size-4" />}>
            Enter marks
          </ButtonLink>
          <Button variant="secondary" icon={<Lock className="size-4" />} onClick={() => setDialog("close")}>
            Finish marks entry
          </Button>
        </div>
      )}

      {toMark > 0 && (a.status === "published" || a.status === "closed") && (
        <div className="mb-3 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center">
          <div className="flex-1 text-sm text-amber-900">
            <p className="font-semibold">
              {toMark} written answer{toMark === 1 ? "" : "s"} to mark
            </p>
            <p>Marked question by question on anonymous scripts. Results can be released once every answer is marked.</p>
          </div>
          <ButtonLink to={`/faculty/assessments/${a.id}/marking`} icon={<PenLine className="size-4" />}>
            Mark written answers
          </ButtonLink>
        </div>
      )}

      {a.status === "published" && !paper && (
        <div className="flex flex-col gap-3 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center">
          <div className="flex-1 text-sm text-slate-700">
            <p className="font-semibold text-slate-900">
              {upcoming ? "Scheduled" : windowOver ? "The window has ended" : "Live now"}
            </p>
            <p>
              {upcoming
                ? `Opens ${formatDateTime(a.opens_at)} and closes ${formatDateTime(a.closes_at)}.`
                : windowOver
                  ? "Close it to finalise attempts and run the analysis."
                  : `Students can take it until ${formatDateTime(a.closes_at)}.`}
            </p>
          </div>
          <Button variant={windowOver ? "primary" : "secondary"} icon={<Lock className="size-4" />} onClick={() => setDialog("close")}>
            {upcoming ? "Cancel and close" : "Close now"}
          </Button>
        </div>
      )}

      {a.status === "closed" && (
        <div className="space-y-3">
          {paper && (
            <div className="flex flex-col gap-3 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center">
              <div className="flex-1 text-sm text-slate-700">
                <p className="font-semibold text-slate-900">Marks entered on paper</p>
                <p>You can still correct marks until results are released.</p>
              </div>
              <ButtonLink to={`/faculty/assessments/${a.id}/marks`} variant="secondary" icon={<Table2 className="size-4" />}>
                Edit marks
              </ButtonLink>
            </div>
          )}
          <div className="flex flex-col gap-3 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center">
            <div className="flex-1 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">1. Run the analysis</p>
              <p>Works out each student's learning pattern and the item statistics. You can re-run it any time.</p>
            </div>
            <Button
              variant={analysedAt ? "secondary" : "primary"}
              icon={<Sparkles className="size-4" />}
              onClick={() => analyse.mutate()}
              loading={analyse.isPending}
            >
              {analysedAt ? "Re-run analysis" : "Run analysis"}
            </Button>
          </div>
          {analysedAt && (
            <Callout tone="green" icon={<Check className="size-4" />}>
              {analysis
                ? `Analysed ${analysis.attempts_analysed} attempts and ${analysis.items_analysed} questions at `
                : "Last analysed at "}
              {formatDateTime(analysedAt)}.{" "}
              <Link className="font-semibold underline" to={`/faculty/assessments/${a.id}/insights`}>
                Preview class insights
              </Link>
            </Callout>
          )}
          <div className="flex flex-col gap-3 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center">
            <div className="flex-1 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">2. Release results</p>
              <p>Students see their marks, worked explanations and personal feedback.</p>
            </div>
            <Button variant={analysedAt ? "success" : "secondary"} icon={<Send className="size-4" />} onClick={() => setDialog("release")}>
              Release results
            </Button>
          </div>
        </div>
      )}

      {a.status === "results_released" && (
        <div className="flex flex-col gap-3 rounded-xl bg-teal-50 p-4 sm:flex-row sm:items-center">
          <div className="flex-1 text-sm text-teal-900">
            <p className="font-semibold">Results are out</p>
            <p>See how the class did and which questions worked.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <ButtonLink to={`/faculty/assessments/${a.id}/insights`} icon={<BarChart3 className="size-4" />}>
              View class insights
            </ButtonLink>
            <ButtonLink to={`/faculty/assessments/${a.id}/items`} variant="secondary" icon={<Table2 className="size-4" />}>
              Item analysis
            </ButtonLink>
            <Button variant="ghost" icon={<PlayCircle className="size-4" />} onClick={() => analyse.mutate()} loading={analyse.isPending}>
              Re-run analysis
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={dialog === "close"}
        onClose={() => setDialog(null)}
        onConfirm={() => close.mutate()}
        loading={close.isPending}
        tone="danger"
        title={`Close ${a.short_code ?? a.title} now?`}
        confirmLabel="Close now"
        message={
          <>
            <p>
              {upcoming
                ? "It hasn't opened yet, so no student has started it. Closing cancels it."
                : "The window ends immediately and no one can start a new attempt."}
            </p>
            <p className="mt-2">
              Any attempt still in progress is <strong>submitted automatically</strong> with the answers saved so far. This
              can't be undone.
            </p>
          </>
        }
      />
      <ConfirmDialog
        open={dialog === "release"}
        onClose={() => setDialog(null)}
        onConfirm={() => release.mutate()}
        loading={release.isPending}
        tone="success"
        title="Release results to students?"
        confirmLabel="Release results"
        message={
          <>
            <p>Students will see their marks and the worked explanations{a.insight_release_policy === "after_results" ? ", plus their personal feedback" : ""}.</p>
            {!analysedAt && <p className="mt-2">Tip: run the analysis first so personal feedback is ready.</p>}
            <p className="mt-2">This can't be undone.</p>
          </>
        }
      />
    </Card>
  );
}
