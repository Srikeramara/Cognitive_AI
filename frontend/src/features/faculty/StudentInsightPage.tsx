import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BarChart3, CheckCircle2, HelpCircle, Info, UserRound } from "lucide-react";
import { useParams } from "react-router-dom";

import { api, ApiError, unwrap } from "@/api/client";
import { BarList, PathStrip, PatternBadge, type PathItem } from "@/components/charts";
import {
  Avatar,
  Badge,
  ButtonLink,
  Callout,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from "@/components/ui";
import { formatDateTime, marks, pct, ratio } from "@/lib/format";
import { qLabel, QuestionLabelsContext, useQuestionLabels } from "@/lib/numbering";
import { patternMeta } from "@/lib/patterns";
import type { V2Details } from "@/features/analysis/model";
import { AiPreviewPanel, EffortBanner, FindingCard, Habits, MarksImpact, MasteryList } from "@/features/analysis/parts";

import { iqk, useAssessmentDetail, useUserById } from "./insights/api";
import { accuracyTone, firstName } from "./insights/copy";
import { FeedbackButtons } from "./insights/FeedbackButtons";
import { MentoringNotes } from "./insights/MentoringNotes";
import { ReplayTimeline } from "./insights/ReplayTimeline";

interface Breakdown {
  key: string;
  label: string;
  correct: number;
  gradable: number;
  accuracy: number | null;
  time_ratio: number | null;
}

interface InsightDetails extends V2Details {
  topics?: Breakdown[];
  demand?: Breakdown[];
  strengths?: string[];
  focus_areas?: string[];
  confidence?: Record<string, number[]>;
  behaviour?: { revisits?: number; answer_changes?: number; unanswered?: number; capture_enabled?: boolean; time_multiplier?: number };
  item_path?: (PathItem & { visits?: number; changes?: number; confidence?: string | null })[];
  evidence?: string[];
  alternative_explanations?: string[];
}

export default function StudentInsightPage() {
  const { attemptId } = useParams();
  const insight = useQuery({
    queryKey: iqk.insight(attemptId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/attempts/{attempt_id}/insight", { params: { path: { attempt_id: attemptId! } } })),
    enabled: !!attemptId,
  });
  const replay = useQuery({
    queryKey: iqk.replay(attemptId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/attempts/{attempt_id}/replay", { params: { path: { attempt_id: attemptId! } } })),
    enabled: !!insight.data,
  });
  const result = useQuery({
    queryKey: iqk.result(attemptId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/attempts/{attempt_id}/result", { params: { path: { attempt_id: attemptId! } } })),
    enabled: !!insight.data,
  });
  const aiPreview = useQuery({
    queryKey: ["ai-preview", "attempt", attemptId],
    queryFn: () => unwrap(api.GET("/api/v1/attempts/{attempt_id}/ai-preview", { params: { path: { attempt_id: attemptId! } } })),
    enabled: !!insight.data,
  });
  const assessment = useAssessmentDetail(insight.data?.assessment_id);
  const student = useUserById(insight.data?.student_id);

  if (insight.isLoading) {
    return (
      <>
        <Skeleton className="mb-6 h-16 w-72" />
        <div className="grid gap-5 lg:grid-cols-3">
          <Skeleton className="h-80 lg:col-span-2" />
          <Skeleton className="h-80" />
        </div>
      </>
    );
  }
  if (insight.error) {
    const notFound = insight.error instanceof ApiError && insight.error.status === 404;
    return (
      <>
        <PageHeader breadcrumbs={[{ label: "Home", to: "/faculty" }, { label: "Student insight" }]} title="Student insight" />
        {notFound ? (
          <Card>
            <EmptyState
              icon={<BarChart3 className="size-6" />}
              title="No insight for this attempt yet"
              description="Insights are created when you run the analysis on a closed assessment. If the assessment is still open, close it first, then run the analysis from its class insights page."
              action={
                <ButtonLink to="/faculty/students" variant="secondary">
                  Back to students
                </ButtonLink>
              }
            />
          </Card>
        ) : (
          <ErrorState error={insight.error} onRetry={() => insight.refetch()} />
        )}
      </>
    );
  }

  const ins = insight.data!;
  const d = ins.details as InsightDetails;
  const a = assessment.data;
  const s = student.data;
  const name = s?.full_name ?? "Student";
  const roll = s?.student_profile?.roll_number;
  const offeringId = a?.offering_id;
  const meta = patternMeta(ins.pattern);
  const r = result.data;
  const behaviour = d.behaviour ?? {};
  const conf = d.confidence ?? {};
  const anyConfidence = Object.values(conf).some((v) => v?.length);
  const topics = (d.topics ?? []).filter((t) => t.gradable > 0);
  const findings = d.findings ?? [];
  const concerns = findings.filter((f) => !f.positive);
  const positives = findings.filter((f) => f.positive);
  const mastery = (d.mastery ?? []).filter((m) => m.label !== "insufficient");
  const fit = d.fit ?? {};

  return (
    <QuestionLabelsContext.Provider value={d.question_labels ?? {}}>
      <PageHeader
        breadcrumbs={[
          { label: "Home", to: "/faculty" },
          { label: a?.short_code ?? "Assessment", to: `/faculty/assessments/${ins.assessment_id}/insights` },
          { label: name },
        ]}
        eyebrow={<Badge tone="brand">{a ? `${a.short_code ?? ""} ${a.title}`.trim() : "Student insight"}</Badge>}
        title={
          <span className="flex items-center gap-3">
            <Avatar name={name} />
            {name}
          </span>
        }
        description={`${roll ? `Roll no. ${roll} · ` : ""}Analysed ${formatDateTime(ins.computed_at)} · ${ins.engine_version}`}
        actions={
          <>
            {offeringId && (
              <ButtonLink to={`/faculty/classes/${offeringId}/students/${ins.student_id}`} size="sm" icon={<UserRound className="size-4" />}>
                Student profile
              </ButtonLink>
            )}
            <ButtonLink to={`/faculty/assessments/${ins.assessment_id}/insights`} size="sm" variant="secondary" icon={<BarChart3 className="size-4" />}>
              Class insights
            </ButtonLink>
          </>
        }
      />

      {ins.student_flagged_inaccurate && (
        <Callout tone="amber" icon={<AlertTriangle className="size-4" />} className="mb-5" title={`${firstName(name)} said this doesn't sound like them`}>
          The student flagged their feedback as inaccurate. Treat the pattern with extra caution and ask about it in a conversation.
        </Callout>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <PatternBadge pattern={ins.pattern} />
                <span className="text-xs font-medium text-slate-500">Deterministic engine · for faculty review, not a diagnosis</span>
              </div>
              <p className="mt-2 text-sm text-slate-600">{meta.faculty}</p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold text-slate-900">{r ? marks(r.marks_obtained, r.max_marks) : "—"}</p>
              <p className="text-xs text-slate-500">{r?.percentage !== null && r?.percentage !== undefined ? `${Math.round(r.percentage)}% marks` : "Marks"}</p>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="Accuracy" value={pct(ins.accuracy)} />
            <Metric label="Time vs expected" value={ratio(ins.time_ratio)} />
            <Metric label="Own earlier average" value={ratio(ins.baseline_time_ratio)} hint="time vs expected" />
            <Metric
              label="Compensatory time"
              value={behaviour.time_multiplier && behaviour.time_multiplier !== 1 ? `${behaviour.time_multiplier.toFixed(2)}×` : "None"}
              hint={behaviour.time_multiplier && behaviour.time_multiplier !== 1 ? "already in expected times" : undefined}
            />
          </dl>

          <div className="mt-4 rounded-xl bg-slate-50 p-3.5 text-sm leading-relaxed text-slate-700">
            <p className="mb-1 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">Summary for you</p>
            <p>{ins.summary_for_faculty}</p>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <section aria-labelledby="evidence-h" className="rounded-xl border border-teal-100 bg-teal-50/50 p-3.5">
              <h3 id="evidence-h" className="flex items-center gap-1.5 text-sm font-semibold text-teal-900">
                <CheckCircle2 className="size-4" aria-hidden /> Can these marks be trusted?
              </h3>
              <ul className="mt-2 space-y-1.5 text-[13px] text-slate-700">
                <EvidenceLine>
                  Effort: {d.effort?.capture_enabled === false ? "not measured (no interaction consent)" : d.effort?.low_effort ? `low, ${d.effort.rapid} rapid guesses` : `${pct(d.effort?.rte ?? null)} of answers given with real effort`}
                </EvidenceLine>
                {fit.estimated && (
                  <EvidenceLine>
                    Ability: {fit.band ?? "estimated"} (θ {fit.theta?.toFixed(2)} ± {fit.theta_se?.toFixed(2)})
                  </EvidenceLine>
                )}
                {fit.lz !== null && fit.lz !== undefined && (
                  <EvidenceLine>
                    Response pattern: {fit.unusual_pattern ? "unusual (misses easy, gets hard). Check before acting" : "consistent with the student's level"} (lz {fit.lz.toFixed(2)})
                  </EvidenceLine>
                )}
                {(d.evidence ?? []).slice(0, 2).map((e) => (
                  <EvidenceLine key={e}>{e}</EvidenceLine>
                ))}
              </ul>
            </section>
            <section aria-labelledby="alt-h" className="rounded-xl border border-violet-100 bg-violet-50/50 p-3.5">
              <h3 id="alt-h" className="flex items-center gap-1.5 text-sm font-semibold text-violet-900">
                <HelpCircle className="size-4" aria-hidden /> Other possible explanations
              </h3>
              <ul className="mt-2 space-y-1.5 text-[13px] text-slate-700">
                {(d.alternative_explanations ?? []).map((e) => (
                  <li key={e} className="flex gap-1.5">
                    <span aria-hidden className="text-violet-400">•</span>
                    {e}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-slate-500">Worth asking about in a mentoring conversation.</p>
            </section>
          </div>

          <div className="mt-5 border-t border-slate-100 pt-4">
            <FeedbackButtons insightId={ins.id} attemptId={ins.attempt_id} value={ins.faculty_feedback} />
          </div>
        </Card>

        <Card>
          <CardHeader
            title={mastery.length ? "Topic mastery" : "Topics"}
            description={mastery.length ? "This test plus earlier ones (recent counts more), with an 80% range." : "Accuracy and time in each topic of this assessment."}
          />
          {mastery.length ? (
            <MasteryList mastery={mastery} audience="faculty" />
          ) : topics.length ? (
            <BarList
              rows={topics.map((t) => ({
                label: t.label,
                value: t.accuracy,
                tone: accuracyTone(t.accuracy),
                hint: `${t.correct}/${t.gradable}${t.time_ratio ? ` · ${t.time_ratio.toFixed(1)}×` : ""}`,
              }))}
            />
          ) : (
            <p className="text-sm text-slate-500">No graded questions.</p>
          )}
          {!!(d.strengths?.length || d.focus_areas?.length) && (
            <div className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-[13px]">
              {!!d.strengths?.length && (
                <p>
                  <span className="font-semibold text-teal-800">Strong in: </span>
                  {d.strengths.join(", ")}
                </p>
              )}
              {!!d.focus_areas?.length && (
                <p>
                  <span className="font-semibold text-amber-800">Focus next: </span>
                  {d.focus_areas.join(", ")}
                </p>
              )}
            </div>
          )}
        </Card>
      </div>

      <EffortBanner effort={d.effort} audience="faculty" />

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardHeader
            title="What the engine found"
            description="Ranked by marks at stake. Each finding passed a statistical test before it was shown; open one to see how it was decided."
          />
          {concerns.length ? (
            <ul className="space-y-3">
              {concerns.map((f) => (
                <FindingCard key={f.id} f={f} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Nothing that clears the evidence bar. That is a result too: no concerns to act on.</p>
          )}
          {positives.length > 0 && (
            <ul className="mt-3 space-y-3">
              {positives.map((f) => (
                <FindingCard key={f.id} f={f} />
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Where the marks went" description="Each lost mark is given one cause, most specific first." />
            <MarksImpact impact={d.marks_impact} audience="faculty" />
          </Card>
          <Card>
            <CardHeader title="Exam habits" />
            <Habits
              stacked
              audience="faculty"
              habits={{
                calibration: d.calibration,
                changes: d.changes,
                pacing: d.pacing?.available ? { time_trouble: d.pacing.time_trouble, unreached: d.pacing.unreached_items?.length ?? 0, time_used: d.pacing.time_used } : null,
                stamina_drop: !!d.stamina?.decline && !d.stamina.ambiguous,
              }}
            />
          </Card>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Question by question" description="Bar height is time spent; the dashed line is the expected time. Wrong answers are coloured by cause. Numbered in the order the student saw them." />
          {d.item_path?.length ? <PathStrip items={d.item_path} showCauses /> : <p className="text-sm text-slate-500">No per-question data.</p>}
        </Card>
        <Card>
          <CardHeader title="Confidence calibration" description="How sure the student felt vs whether they were right." />
          {anyConfidence ? (
            <div className="grid grid-cols-2 gap-2 text-[13px]">
              <ConfidenceCell title="Sure and correct" qs={conf.confident_correct} tone="teal" />
              <ConfidenceCell title="Sure but incorrect" qs={conf.confident_incorrect} tone="rose" note="Possible misconception" />
              <ConfidenceCell title="Unsure but correct" qs={conf.unsure_correct} tone="brand" note="Fragile knowledge" />
              <ConfidenceCell title="Unsure and incorrect" qs={conf.unsure_incorrect} tone="amber" note="Knows what they don't know" />
            </div>
          ) : (
            <p className="text-sm text-slate-500">The student didn't rate their confidence on any question.</p>
          )}
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="Attempt replay" description="Every visit to a question, in the order it happened. Time alone is never treated as proof of a gap." />
        {replay.isLoading ? (
          <Skeleton className="h-40" />
        ) : replay.error ? (
          <ErrorState error={replay.error} onRetry={() => replay.refetch()} />
        ) : replay.data?.archived ? (
          <p className="text-sm text-slate-500">
            The step-by-step record of this attempt was archived a year after results were released, to keep storage lean. The analysis above was
            computed from it and is unchanged.
          </p>
        ) : replay.data ? (
          <ReplayTimeline segments={replay.data.segments} totalMs={replay.data.total_ms} />
        ) : null}
      </Card>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <MentoringNotes className="lg:col-span-2" studentId={ins.student_id} offeringId={offeringId} studentName={firstName(name)} />
        <Card>
          <CardHeader title={`What ${firstName(name)} sees`} description="Their feedback after results are released." />
          <p className="text-sm leading-relaxed text-slate-700">{ins.summary_for_student}</p>
          <p className="mt-3 flex gap-1.5 text-xs text-slate-500">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Students never see pattern names, evidence wording or your notes.
          </p>
          <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-4 text-center">
            <Metric label="Revisits" value={String(behaviour.revisits ?? 0)} />
            <Metric label="Changes" value={String(behaviour.answer_changes ?? 0)} />
            <Metric label="Unanswered" value={String(behaviour.unanswered ?? 0)} />
          </dl>
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader
          title="What an AI model would see"
          description="The engine does the analysis. An AI model, if your institution turns one on, would only reword these facts."
        />
        {aiPreview.isLoading ? <Skeleton className="h-24" /> : <AiPreviewPanel preview={aiPreview.data} />}
      </Card>
    </QuestionLabelsContext.Provider>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2">
      <dt className="text-[11px] font-medium text-slate-500">{label}</dt>
      <dd className="text-base font-bold text-slate-900">{value}</dd>
      {hint && <dd className="text-[11px] text-slate-500">{hint}</dd>}
    </div>
  );
}

function ConfidenceCell({
  title,
  qs,
  tone,
  note,
}: {
  title: string;
  qs?: number[];
  tone: "teal" | "rose" | "brand" | "amber";
  note?: string;
}) {
  const labels = useQuestionLabels();
  const tones = {
    teal: "border-teal-100 bg-teal-50/60",
    rose: "border-rose-100 bg-rose-50/60",
    brand: "border-brand-100 bg-brand-50/60",
    amber: "border-amber-100 bg-amber-50/60",
  };
  return (
    <div className={`rounded-xl border p-2.5 ${tones[tone]}`}>
      <p className="font-semibold text-slate-800">{title}</p>
      <p className="text-xl font-bold text-slate-900">{qs?.length ?? 0}</p>
      <p className="text-xs text-slate-600">{qs?.length ? qs.map((q) => qLabel(q, labels)).join(", ") : "None"}</p>
      {note && !!qs?.length && <p className="mt-0.5 text-[11px] text-slate-500">{note}</p>}
    </div>
  );
}

function EvidenceLine({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-1.5">
      <span aria-hidden className="text-teal-400">•</span>
      <span>{children}</span>
    </li>
  );
}
