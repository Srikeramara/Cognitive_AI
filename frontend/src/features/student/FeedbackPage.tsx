import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowRight, CheckCircle2, Clock, MessageCircleQuestion, MinusCircle, Sparkles, XCircle } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router-dom";

import { api, ApiError, unwrap, type Schemas } from "@/api/client";
import { QuestionLabelsContext } from "@/lib/numbering";
import { BarList, PathStrip, PatternBadge, Ring } from "@/components/charts";
import {
  Button,
  Callout,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Modal,
  PageHeader,
  Spinner,
  Textarea,
  useToast,
} from "@/components/ui";
import { ActionSteps, EffortBanner, Habits, type HabitsData, MarksImpact, MasteryList, RootCauseChain } from "@/features/analysis/parts";
import { type Finding, type MarksImpact as Impact, type Mastery, type Misconception, questions, type RootCause } from "@/features/analysis/model";
import { duration, formatDateTime, marks } from "@/lib/format";
import { patternMeta } from "@/lib/patterns";
import { NEXT_STEPS, useFeedback, useMyAssessments, useResult } from "./hooks";

export default function FeedbackPage() {
  const { attemptId = "" } = useParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const feedback = useFeedback(attemptId);
  const result = useResult(attemptId);
  const mine = useMyAssessments();
  const [flagOpen, setFlagOpen] = useState(false);
  const [flagged, setFlagged] = useState(false);
  const [revalue, setRevalue] = useState<Schemas["ItemResult"] | null>(null);
  const [reason, setReason] = useState("");
  const askRemark = useMutation({
    mutationFn: (item: Schemas["ItemResult"]) =>
      unwrap(
        api.POST("/api/v1/attempts/{attempt_id}/items/{item_id}/revaluation", {
          params: { path: { attempt_id: attemptId, item_id: item.item_id } },
          body: { reason },
        }),
      ),
    onSuccess: () => {
      setRevalue(null);
      setReason("");
      toast.success("Sent. Your faculty will re-mark the answer and reply here.");
      void queryClient.invalidateQueries({ queryKey: ["result", attemptId] });
    },
    onError: toast.error,
  });
  const assessment = mine.data?.find((a) => a.latest_attempt_id === attemptId);
  const flag = useMutation({
    mutationFn: (insightId: string) =>
      unwrap(api.POST("/api/v1/insights/{insight_id}/flag", { params: { path: { insight_id: insightId } } })),
    onSuccess: () => {
      setFlagged(true);
      setFlagOpen(false);
      toast.success("Thanks for telling us. Your faculty will see this.");
      void queryClient.invalidateQueries({ queryKey: ["feedback", attemptId] });
    },
    onError: toast.error,
  });

  const crumbs = [{ label: "Results", to: "/student/results" }, { label: assessment?.title ?? "Feedback" }];
  if (result.isPending || feedback.isPending) return <Spinner />;
  if (result.error instanceof ApiError && result.error.status === 403)
    return (
      <>
        <PageHeader title="Feedback" breadcrumbs={crumbs} />
        <Card><EmptyState icon={<Clock className="size-6" />} title="Results aren't released yet" description="Your faculty will release marks and feedback soon." /></Card>
      </>
    );
  if (result.isError) return <ErrorState error={result.error} onRetry={() => result.refetch()} />;

  const r = result.data;
  const f = feedback.data;
  const meta = patternMeta(f?.pattern);
  const actions = (f?.actions ?? []) as unknown as Finding[];
  const strengths = actions.filter((a) => a.positive && a.text);
  const roots = (f?.root_causes ?? []) as unknown as RootCause[];
  const traps = (f?.misconceptions ?? []) as unknown as Misconception[];
  const mastery = ((f?.mastery ?? []) as unknown as Mastery[]).filter((m) => m.label !== "insufficient");
  const topicRows = (f?.topics ?? []) as { label: string; accuracy: number | null; time_ratio: number | null; correct: number; gradable: number }[];
  const paper = assessment?.delivery === "paper"; // no timing on paper
  // Internal choice: "5(a)", "5(b)" wherever a question number is shown (the result items carry the labels).
  const labels = Object.fromEntries(r.items.filter((i) => i.label && i.label !== String(i.number)).map((i) => [String(i.number), i.label]));

  return (
    <QuestionLabelsContext.Provider value={labels}>
      <PageHeader
        breadcrumbs={crumbs}
        title={assessment?.title ?? "Your feedback"}
        description="What went well, where you got stuck, and what to try next."
      />

      <div className="grid gap-5 lg:grid-cols-[auto_1fr]">
        <Card className="flex items-center gap-5 lg:min-w-80">
          <Ring value={(r.percentage ?? 0) / 100} label={`${Math.round(r.percentage ?? 0)}%`} sub={`${marks(r.marks_obtained, r.max_marks)} marks`} colour={meta.colour} />
          <div>
            {f && <PatternBadge pattern={f.pattern} student />}
            <p className="mt-2 text-sm text-slate-600">{f ? meta.student : "Marks only"}</p>
            {r.pending_manual_evaluation > 0 && <p className="mt-1 text-xs text-amber-700">{r.pending_manual_evaluation} answer(s) still being evaluated</p>}
          </div>
        </Card>
        {f ? (
          <Card className="border-violet-100 bg-gradient-to-br from-violet-50/60 to-white">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-violet-700"><Sparkles className="size-4" />The short version</p>
            <p className="mt-2 text-[15px] leading-relaxed text-slate-800">{f.summary}</p>
            {f.summary_source === "ai" && (
              <p className="mt-2 text-xs text-slate-500">Worded with AI from your results (no name or answers shared), and checked against them.</p>
            )}
          </Card>
        ) : (
          <Callout tone="sky" title="Detailed feedback isn't available for this test">{feedback.error instanceof Error ? feedback.error.message : null}</Callout>
        )}
      </div>

      {f && (
        <>
          <EffortBanner effort={f.effort} audience="student" />

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Where your marks went" description="Every mark you lost, and why. Quick wins are habits you can fix before the next test." />
              <MarksImpact impact={f.marks_impact as unknown as Impact | null} audience="student" />
            </Card>
            <Card className="border-t-4 border-t-brand-500">
              <h2 className="flex items-center gap-2 font-semibold"><ArrowRight className="size-5 text-brand-600" />Your plan for the next test</h2>
              <div className="mt-3">
                {actions.some((a) => !a.positive && a.action) ? (
                  <ActionSteps actions={actions} />
                ) : (
                  <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
                    {(NEXT_STEPS[f.pattern] ?? NEXT_STEPS.insufficient_data).map((s) => <li key={s}>{s}</li>)}
                  </ul>
                )}
              </div>
              {(strengths.length > 0 || f.strengths.length > 0) && (
                <div className="mt-4 rounded-xl bg-teal-50/70 p-3 text-[13px] text-teal-900">
                  <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 className="size-4" />What you're doing well</p>
                  <p className="mt-1">{strengths[0]?.text ?? f.strengths.join(", ")}</p>
                </div>
              )}
            </Card>
          </div>

          {(roots.length > 0 || traps.length > 0) && (
            <div className={clsx("mt-5 grid gap-5", roots.length > 0 && traps.length > 0 && "lg:grid-cols-2")}>
              {roots.length > 0 && (
                <Card>
                  <CardHeader title="Start here" description="One earlier topic is holding up the later ones." />
                  <RootCauseChain causes={roots} audience="student" />
                </Card>
              )}
              {traps.length > 0 && (
                <Card>
                  <CardHeader title="A pattern in your wrong answers" description="The same tempting idea, chosen more than once. Fixing the idea fixes all these questions." />
                  <ul className="space-y-3">
                    {traps.map((m) => (
                      <li key={m.tag} className="rounded-xl border border-violet-100 bg-violet-50/50 p-3.5 text-[13px]">
                        <p className="font-semibold text-violet-900">The option that {m.tag}</p>
                        <p className="mt-1 text-slate-700">
                          You chose it on {m.hits} of {m.exposures} questions where it appeared: {questions(m.items, 8, labels)}.
                        </p>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )}

          <Card className="mt-5">
            <CardHeader title="Your exam habits" description="How you used your time, your answer changes, and how well your 'very sure' matched your results." />
            <Habits habits={f.habits as unknown as HabitsData} audience="student" />
          </Card>

          <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_1.4fr]">
            <Card>
              <CardHeader title="How well you know each topic" description="From this test and your earlier ones, recent tests counting more. The grey band is how sure we can be." />
              {mastery.length ? (
                <MasteryList mastery={mastery} audience="student" />
              ) : (
                <BarList
                  rows={topicRows.map((t) => ({
                    label: t.label,
                    value: t.accuracy,
                    hint: `${t.correct}/${t.gradable}`,
                    tone: t.accuracy === null ? "brand" : t.accuracy >= 0.85 ? "green" : t.accuracy < 0.6 ? "rose" : "amber",
                  }))}
                />
              )}
            </Card>
            <Card>
              <CardHeader title="Your path through the test" description="Bar height is the time you spent on each question; the dashed line is the expected time." />
              <PathStrip items={f.item_path as never} showCauses />
            </Card>
          </div>

          <Card className="mt-5">
            <CardHeader title="How we got this feedback" />
            <div className="flex flex-wrap gap-1.5">
              {f.signals_used.map((s) => (
                <span key={s} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">{s}</span>
              ))}
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-slate-500">
              Every point above was worked out from your answers by fixed, checkable rules, and each one has to clear a
              statistical bar before it's shown. These are patterns in this test, not a judgement of you. Time can reflect
              many things, like careful reading or a noisy room. If something doesn't fit, tell us.
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              icon={<MessageCircleQuestion className="size-4" />}
              disabled={flagged}
              onClick={() => setFlagOpen(true)}
            >
              {flagged ? "Sent to your faculty" : "This doesn't sound like me"}
            </Button>
          </Card>
        </>
      )}

      <Card className="mt-5" padded={false}>
        <div className="p-5 pb-2">
          <CardHeader title="Question review" description="Your result for each question, with the worked solution." className="mb-0" />
          {r.revaluation_until && new Date(r.revaluation_until).getTime() > Date.now() && r.items.some((i) => i.can_request_revaluation) && (
            <p className="mt-2 text-[13px] text-slate-600">
              Think an answer deserved more? You can ask your faculty to re-mark it until {formatDateTime(r.revaluation_until)}. Marks can go up or down.
            </p>
          )}
        </div>
        <ul className="divide-y divide-slate-100">
          {r.items.map((it) => {
            const written = it.question_type === "short_answer" || it.question_type === "long_answer";
            const partly = written && it.marks_awarded !== null && it.marks_awarded > 0 && it.marks_awarded < it.marks;
            return (
              <li key={it.item_id} className="flex gap-3 px-5 py-3">
                {it.chosen_instead ? (
                  <MinusCircle className="mt-0.5 size-5 shrink-0 text-slate-400" aria-label="Not chosen" />
                ) : it.is_correct === null ? (
                  <Clock className="mt-0.5 size-5 shrink-0 text-amber-500" aria-label="Being marked" />
                ) : it.is_correct ? (
                  <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-teal-600" />
                ) : partly ? (
                  <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-amber-500" />
                ) : (
                  <XCircle className="mt-0.5 size-5 shrink-0 text-rose-500" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-800">
                    Question {it.label || it.number}
                    <span className="ml-2 font-normal text-slate-500">
                      {it.chosen_instead
                        ? `not attempted: you answered ${it.chosen_instead} (internal choice, so nothing lost)`
                        : it.is_correct === null
                          ? "being marked"
                          : marks(it.marks_awarded, it.marks)}
                      {it.marks_awarded !== null && it.marks_awarded < 0 ? " (negative marking for a wrong answer)" : ""}
                      {written || paper || it.chosen_instead ? "" : ` · ${it.time_spent_ms ? duration(it.time_spent_ms) : "time not recorded"}`}
                    </span>
                  </p>
                  {(it.rubric_feedback ?? []).length > 0 && (
                    <ul className="mt-2 space-y-1 text-[13px]" aria-label={`How question ${it.label || it.number} was marked`}>
                      {(it.rubric_feedback ?? []).map((f) => (
                        <li key={f.label} className="flex items-start gap-1.5">
                          {f.kind === "criterion" ? (
                            f.met ? (
                              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-teal-600" aria-label="Done" />
                            ) : (
                              <XCircle className="mt-0.5 size-3.5 shrink-0 text-slate-400" aria-label="Missing" />
                            )
                          ) : (
                            <XCircle className="mt-0.5 size-3.5 shrink-0 text-rose-500" aria-label="Mistake" />
                          )}
                          <span className={f.kind === "error" ? "text-rose-800" : f.met ? "text-slate-700" : "text-slate-500"}>
                            {f.kind === "error" ? `Mistake noted: ${f.label}` : f.label}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {it.marker_comment && (
                    <p className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-[13px] text-sky-900">Your faculty: {it.marker_comment}</p>
                  )}
                  {it.revaluation && (
                    <p
                      className={clsx(
                        "mt-2 rounded-lg px-3 py-2 text-[13px]",
                        it.revaluation.status === "resolved" ? "bg-teal-50 text-teal-900" : "bg-amber-50 text-amber-900",
                      )}
                    >
                      {it.revaluation.status === "resolved"
                        ? `Re-marked: ${marks(it.revaluation.marks_before, it.marks)} → ${marks(it.revaluation.marks_after, it.marks)}. ${it.revaluation.reply ?? ""}`
                        : `You asked for a re-mark on ${formatDateTime(it.revaluation.created_at)}. Your faculty will reply here.`}
                    </p>
                  )}
                  {it.can_request_revaluation && (
                    <Button size="sm" variant="ghost" className="mt-1 -ml-2" onClick={() => setRevalue(it)}>
                      Ask for a re-mark
                    </Button>
                  )}
                  {it.explanation && <p className="mt-1 text-[13px] text-slate-600">{it.explanation}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <ConfirmDialog
        open={flagOpen}
        onClose={() => setFlagOpen(false)}
        onConfirm={() => f && flag.mutate(f.id)}
        loading={flag.isPending}
        title="Tell your faculty this doesn't fit?"
        message="Your faculty will see that you think this feedback doesn't describe you. You can also talk to them in a mentoring session."
        confirmLabel="Send"
      />
      <Modal
        open={!!revalue}
        onClose={() => setRevalue(null)}
        title={`Ask for question ${revalue?.label || revalue?.number} to be re-marked`}
        description="Say what you think was missed. Your faculty re-marks it with the same rubric and replies; marks can go up, stay or go down."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRevalue(null)}>
              Cancel
            </Button>
            <Button loading={askRemark.isPending} disabled={reason.trim().length < 10} onClick={() => revalue && askRemark.mutate(revalue)}>
              Send request
            </Button>
          </>
        }
      >
        <Field label="What should your faculty look at again?" htmlFor="revaluation-reason" hint="At least 10 characters. One request per answer.">
          <Textarea id="revaluation-reason" rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </Modal>
    </QuestionLabelsContext.Provider>
  );
}
