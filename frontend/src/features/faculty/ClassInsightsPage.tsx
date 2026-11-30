import { BarChart3, ClipboardList, Clock, Flag, Layers, ListChecks, PlayCircle, RefreshCw, Target, Users } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";

import {
  Badge,
  Button,
  ButtonLink,
  Callout,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  StatCard,
  Switch,
} from "@/components/ui";
import { formatDateTime, hoursMinutes, marks, pct } from "@/lib/format";
import { ITEM_FLAG_LABEL, patternMeta } from "@/lib/patterns";
import { useCourse } from "@/lib/queries";

import { AccuracyPaceScatter } from "./insights/AccuracyPaceScatter";
import {
  isNotAnalysed,
  useAssessmentDetail,
  useClassInsights,
  useItemStatistics,
  useOffering,
  useRunAnalysis,
  type ClassInsights,
  type ItemStatistic,
} from "./insights/api";
import { CoAttainmentTable, MentoringList, PatternFilter, TopicHeatmap } from "./insights/ClassInsightsParts";
import { TeachingPlan } from "./insights/TeachingPlan";
import { assessmentName } from "./insights/todo";

const INITIAL_SUGGESTIONS = 6;

interface NextStep {
  key: string;
  icon: ReactNode;
  title: string;
  evidence: string;
  action?: ReactNode;
}

export default function ClassInsightsPage() {
  const { assessmentId } = useParams();
  const assessment = useAssessmentDetail(assessmentId);
  const offering = useOffering(assessment.data?.offering_id);
  const course = useCourse(offering.data?.course_id);
  const insights = useClassInsights(assessmentId);
  const items = useItemStatistics(insights.data || isNotAnalysed(insights.error) ? assessmentId : undefined);
  const run = useRunAnalysis(assessmentId);

  const [pattern, setPattern] = useState<string | null>(null);
  const [persistentOnly, setPersistentOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const mentoringRef = useRef<HTMLDivElement>(null);

  const a = assessment.data;
  const o = offering.data;
  const title = a ? assessmentName(a) : "Class insights";
  const breadcrumbs = [
    { label: "Home", to: "/faculty" },
    { label: "Assessments", to: "/faculty/assessments" },
    { label: a?.short_code ?? "Insights" },
  ];

  const focusMentoring = (p: string | null, persistent = false) => {
    setPattern(p);
    setPersistentOnly(persistent);
    setShowAll(false);
    mentoringRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const steps = useMemo(
    () => (insights.data ? buildNextSteps(insights.data, items.data ?? [], assessmentId!, focusMentoring) : []),
    // focusMentoring only touches state setters and a ref.
    [insights.data, items.data, assessmentId],
  );

  if (assessment.error) return <ErrorState error={assessment.error} onRetry={() => assessment.refetch()} />;

  const header = (
    <PageHeader
      breadcrumbs={breadcrumbs}
      eyebrow={o && <Badge tone="brand">{`${o.course_code} · Section ${o.section} · ${o.term_name}`}</Badge>}
      title={title}
      description={
        insights.data
          ? `${insights.data.submissions} of ${insights.data.enrolled} enrolled students submitted. Patterns are rule-based indicators for your review, not diagnoses.`
          : "Class-level patterns, topic gaps, CO attainment and suggested mentoring sessions."
      }
      actions={
        <>
          <ButtonLink to={`/faculty/assessments/${assessmentId}/items`} variant="secondary" size="sm" icon={<ListChecks className="size-4" />}>
            Item analysis
          </ButtonLink>
          <ButtonLink to={`/faculty/assessments/${assessmentId}`} variant="ghost" size="sm" icon={<ClipboardList className="size-4" />}>
            Assessment page
          </ButtonLink>
          {insights.data && (
            <Button
              variant="secondary"
              size="sm"
              loading={run.isPending}
              onClick={() => run.mutate(undefined)}
              icon={<RefreshCw className="size-4" />}
              title="Recompute with the latest responses. Your feedback on individual insights is kept."
            >
              Re-run analysis
            </Button>
          )}
        </>
      }
    />
  );

  if (insights.isLoading || assessment.isLoading) {
    return (
      <>
        {header}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="mt-5 h-80" />
      </>
    );
  }

  if (insights.error) {
    if (!isNotAnalysed(insights.error)) {
      return (
        <>
          {header}
          <ErrorState error={insights.error} onRetry={() => insights.refetch()} />
        </>
      );
    }
    const canRun = a?.status === "closed" || a?.status === "results_released";
    const ranEmpty = !!items.data;
    return (
      <>
        {header}
        <Card>
          <EmptyState
            icon={<BarChart3 className="size-6" />}
            title={ranEmpty ? "No submissions to analyse" : canRun ? "No analysis yet" : a?.status === "draft" ? "This assessment is still a draft" : "This assessment is still open"}
            description={
              ranEmpty
                ? "The analysis ran, but no student has submitted this assessment, so there are no patterns to show. Re-run it if late submissions arrive."
                : canRun
                ? "Run the analysis to see learning patterns, topic gaps, CO attainment and suggested mentoring sessions. It takes a few seconds."
                : a?.status === "draft"
                  ? "Publish it and let students take it. Insights appear once it is closed and analysed."
                  : `Students can submit until ${formatDateTime(a?.closes_at)}. Close it from the assessment page, then run the analysis here.`
            }
            action={
              canRun ? (
                <Button loading={run.isPending} onClick={() => run.mutate(undefined)} icon={<PlayCircle className="size-4" />}>
                  {ranEmpty ? "Re-run analysis" : "Run analysis"}
                </Button>
              ) : (
                <ButtonLink to={`/faculty/assessments/${assessmentId}`} variant="secondary">
                  Go to the assessment page
                </ButtonLink>
              )
            }
          />
        </Card>
      </>
    );
  }

  const d = insights.data!;
  const suggestions = d.mentoring_suggestions.filter(
    (m) => (!pattern || m.pattern === pattern) && (!persistentOnly || m.persistence >= 2),
  );
  const shown = showAll ? suggestions : suggestions.slice(0, INITIAL_SUGGESTIONS);
  const gap =
    d.concept_accuracy !== null && d.application_accuracy !== null
      ? Math.round((d.application_accuracy - d.concept_accuracy) * 100)
      : null;
  const statements: Record<string, { statement: string; bloom_label: string }> = {};
  course.data?.outcomes.forEach((co) => (statements[co.code] = co));
  const scatterPoints = d.scatter.map((s) => ({
    id: s.attempt_id,
    label: `${s.full_name}${s.roll_number ? ` (${s.roll_number})` : ""}`,
    accuracy: s.accuracy,
    timeRatio: s.time_ratio,
    pattern: s.pattern,
    href: `/faculty/attempts/${s.attempt_id}`,
    marks: marks(s.marks_obtained, s.max_marks),
  }));

  return (
    <>
      {header}
      {a?.status === "closed" && (
        <Callout tone="amber" className="mb-5" title="Results not released yet">
          Students can't see their marks or feedback until you release results. Check the flagged questions first, then release from
          your home page or the assessment page.
        </Callout>
      )}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard label="Class average" value={d.average_pct === null ? "—" : `${Math.round(d.average_pct)}%`} />
        <StatCard
          label="Median time"
          value={d.median_minutes === null ? "—" : `${Math.round(d.median_minutes)} min`}
          hint={a ? `of ${hoursMinutes(a.duration_minutes)} allowed` : undefined}
          tone="slate"
        />
        <StatCard
          label="Submissions"
          value={`${d.submissions}/${d.enrolled}`}
          hint={d.enrolled > d.submissions ? `${d.enrolled - d.submissions} did not submit` : "Everyone submitted"}
          tone="teal"
        />
        <StatCard
          label="Concept vs application"
          value={`${pct(d.concept_accuracy)} / ${pct(d.application_accuracy)}`}
          hint={gap === null ? "Accuracy by question type" : gap < 0 ? `Application ${Math.abs(gap)} pts lower` : `Application ${gap} pts higher`}
          tone={gap !== null && gap <= -10 ? "amber" : "violet"}
        />
      </div>

      <TeachingPlan assessmentId={assessmentId!} />

      {steps.length > 0 && (
        <Card className="mt-5">
          <CardHeader title="Other checks" description="Housekeeping for this assessment, each with the evidence behind it." />
          <ol className="space-y-3">
            {steps.map((s, i) => (
              <li key={s.key} className="flex flex-col gap-3 rounded-xl border border-slate-100 bg-slate-50/60 p-3.5 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 gap-3">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-white text-xs font-bold text-brand-700 ring-1 ring-brand-100">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <span className="text-slate-400" aria-hidden>{s.icon}</span>
                      {s.title}
                    </p>
                    <p className="mt-0.5 text-[13px] text-slate-600">{s.evidence}</p>
                  </div>
                </div>
                {s.action && <div className="shrink-0 pl-10 sm:pl-0">{s.action}</div>}
              </li>
            ))}
          </ol>
        </Card>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader
            title="Students by accuracy and pace"
            description="Time is relative to each student's expected time, adjusted for PwD compensatory time. Select a dot to open that student's insight."
          />
          <div className="mb-3">
            <PatternFilter counts={d.pattern_counts} value={pattern} onChange={setPattern} />
          </div>
          <AccuracyPaceScatter points={scatterPoints} activePattern={pattern} />
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Topic performance" description="Class accuracy on concept and application questions in each topic." />
          <TopicHeatmap cells={d.heatmap} />
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="CO attainment" description="Direct attainment from this assessment, for your NBA course file." />
        <CoAttainmentTable rows={d.co_attainment} statements={statements} />
      </Card>

      <div ref={mentoringRef} className="scroll-mt-6">
        <Card className="mt-5">
          <CardHeader
            title="Suggested mentoring sessions"
            description="Students whose pattern may benefit from a conversation, most persistent first. Evidence, not labels: you decide."
          />
          <div className="mb-2 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <PatternFilter
              counts={Object.fromEntries(
                ["correct_but_slow", "fast_but_error_prone", "slow_and_incorrect"].map((p) => [
                  p,
                  d.mentoring_suggestions.filter((m) => m.pattern === p).length,
                ]),
              )}
              value={pattern}
              onChange={setPattern}
            />
            <div className="md:w-64">
              <Switch
                id="persistent-only"
                checked={persistentOnly}
                onChange={setPersistentOnly}
                label="Persistent only"
                description="Same pattern in 2 or more assessments"
              />
            </div>
          </div>
          {suggestions.length ? (
            <>
              <p className="text-xs text-slate-500" aria-live="polite">
                Showing {shown.length} of {suggestions.length}
                {pattern ? ` · ${patternMeta(pattern).label}` : ""}
                {persistentOnly ? " · persistent only" : ""}
              </p>
              <MentoringList items={shown} />
              {suggestions.length > INITIAL_SUGGESTIONS && (
                <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? "Show fewer" : `Show all ${suggestions.length}`}
                </Button>
              )}
            </>
          ) : (
            <EmptyState
              className="py-8"
              title={d.mentoring_suggestions.length ? "No students match these filters" : "No mentoring sessions suggested"}
              description={
                d.mentoring_suggestions.length
                  ? "Try another pattern or turn off “Persistent only”."
                  : "Every analysed student is fluent or has too little data for a pattern."
              }
              action={
                d.mentoring_suggestions.length ? (
                  <Button variant="secondary" size="sm" onClick={() => focusMentoring(null)}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          )}
        </Card>
      </div>
    </>
  );
}

function buildNextSteps(
  d: ClassInsights,
  items: ItemStatistic[],
  assessmentId: string,
  focus: (pattern: string | null, persistent?: boolean) => void,
): NextStep[] {
  const steps: NextStep[] = [];
  const flagged = items.filter((i) => i.flags.some((f) => f !== "insufficient_responses" && f !== "low_discrimination"));
  const quality = flagged.length ? flagged : items.filter((i) => i.flags.includes("low_discrimination"));
  if (quality.length) {
    const first = quality[0];
    const labels = first.flags.filter((f) => f !== "insufficient_responses").map((f) => ITEM_FLAG_LABEL[f]?.label ?? f);
    steps.push({
      key: "items",
      icon: <Flag className="size-4" />,
      title:
        quality.length === 1
          ? `Check Q${first.label || first.number} before re-teaching ${first.topic}`
          : `Check ${quality.length} flagged questions, starting with Q${first.label || first.number}`,
      evidence: `Q${first.label || first.number}: ${labels.join(", ").toLowerCase()}. ${pct(first.difficulty_index)} answered correctly. The difficulty may be in the question, not the learning.`,
      action: (
        <ButtonLink to={`/faculty/assessments/${assessmentId}/items?flagged=1&item=${first.number}`} size="sm" variant="secondary">
          Open item analysis
        </ButtonLink>
      ),
    });
  }
  const weakest = [...d.heatmap]
    .filter((c) => c.accuracy !== null && c.responses >= 10 && c.accuracy < 0.7)
    .sort((x, y) => (x.accuracy ?? 0) - (y.accuracy ?? 0))[0];
  if (weakest) {
    steps.push({
      key: "topic",
      icon: <Layers className="size-4" />,
      title: `Revisit ${weakest.topic} (${weakest.demand} questions) with a worked example`,
      evidence: `${pct(weakest.accuracy)} class accuracy across ${weakest.responses} responses${weakest.time_ratio ? `, at ${weakest.time_ratio.toFixed(1)}× the expected time` : ""}.`,
      action: (
        <ButtonLink
          to={`/faculty/assessments/${assessmentId}/items?topic=${encodeURIComponent(weakest.topic)}`}
          size="sm"
          variant="secondary"
        >
          See its questions
        </ButtonLink>
      ),
    });
  }
  const slow = d.pattern_counts.correct_but_slow ?? 0;
  if (slow >= 3) {
    steps.push({
      key: "slow",
      icon: <Clock className="size-4" />,
      title: `Timed fluency practice for ${slow} students who are correct but slow`,
      evidence: "They reach at least 70% accuracy but take more than 1.2× the expected time. Practice is likely more useful than re-teaching.",
      action: (
        <Button size="sm" variant="secondary" onClick={() => focus("correct_but_slow")}>
          Show these students
        </Button>
      ),
    });
  }
  const persistent = d.mentoring_suggestions.filter((m) => m.persistence >= 2).length;
  if (persistent) {
    steps.push({
      key: "persistent",
      icon: <Users className="size-4" />,
      title: `${persistent} student${persistent === 1 ? " shows" : "s show"} the same pattern across 2 or more assessments`,
      evidence: "A repeated pattern is stronger evidence than a single test. A short mentoring conversation can find the reason.",
      action: (
        <Button size="sm" variant="secondary" onClick={() => focus(null, true)}>
          See persistent patterns
        </Button>
      ),
    });
  }
  const lowCo = (d.co_attainment as { code: string; attainment_level: number; students_attained_pct: number }[]).filter(
    (c) => c.attainment_level < 2,
  );
  for (const co of lowCo) {
    steps.push({
      key: `co-${co.code}`,
      icon: <Target className="size-4" />,
      title: `${co.code} is at attainment level ${co.attainment_level}`,
      evidence: `${Math.round(co.students_attained_pct)}% of students scored 60% or more on its questions; level 2 needs 60% of students.`,
    });
  }
  return steps.slice(0, 5);
}
