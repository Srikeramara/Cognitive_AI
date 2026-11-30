import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  FilePen,
  FileQuestion,
  Flag,
  Lock,
  Megaphone,
  PenLine,
  PlayCircle,
  Radio,
  Scale,
  Sparkles,
  Table2,
  UserCheck,
  Users,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { api, unwrap } from "@/api/client";
import { useUser } from "@/auth/AuthProvider";
import { PatternBadge } from "@/components/charts";
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  useToast,
} from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import { patternMeta } from "@/lib/patterns";
import { qk, useOfferings } from "@/lib/queries";

import {
  fetchClassInsights,
  fetchItemStatistics,
  iqk,
  isNotAnalysed,
  useRunAnalysis,
  type AssessmentOut,
  type ClassInsights,
  type OfferingOut,
} from "./insights/api";
import { PATTERN_ORDER } from "./insights/copy";
import { assessmentName, buildTodos, greeting, needsAnalysisCheck, type Todo } from "./insights/todo";

type Pending = { kind: "close" | "release"; assessment: AssessmentOut } | null;

export default function HomePage() {
  const user = useUser();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const offerings = useOfferings();
  const classes = useMemo(() => offerings.data ?? [], [offerings.data]);

  const assessmentQueries = useQueries({
    queries: classes.map((o) => ({
      queryKey: qk.assessments(o.id),
      queryFn: () => unwrap(api.GET("/api/v1/assessments", { params: { query: { offering_id: o.id } } })),
    })),
  });
  const assessmentsByOffering: Record<string, AssessmentOut[] | undefined> = {};
  classes.forEach((o, i) => (assessmentsByOffering[o.id] = assessmentQueries[i]?.data));
  const allAssessments = classes.flatMap((o) => (assessmentsByOffering[o.id] ?? []).map((a) => ({ a, o })));

  // Only assessments the server says were analysed are worth asking about; the rest are simply not analysed.
  const toCheck = allAssessments.filter(({ a }) => needsAnalysisCheck(a) && a.analysed_at);
  const insightQueries = useQueries({
    queries: toCheck.map(({ a }) => ({
      queryKey: iqk.classInsights(a.id),
      queryFn: () => fetchClassInsights(a.id),
    })),
  });
  // A 422 means no student insights. If item statistics exist, the analysis ran on zero submissions: nothing to do.
  const unanalysed = toCheck.filter((_, i) => isNotAnalysed(insightQueries[i]?.error));
  const statsQueries = useQueries({
    queries: unanalysed.map(({ a }) => ({
      queryKey: iqk.itemStats(a.id),
      queryFn: () => fetchItemStatistics(a.id),
    })),
  });
  const analysed: Record<string, boolean | undefined> = {};
  allAssessments.forEach(({ a }) => {
    if (needsAnalysisCheck(a) && !a.analysed_at) analysed[a.id] = false;
  });
  const insightsById: Record<string, ClassInsights> = {};
  toCheck.forEach(({ a }, i) => {
    const q = insightQueries[i];
    if (q?.data) {
      analysed[a.id] = true;
      insightsById[a.id] = q.data;
    }
  });
  unanalysed.forEach(({ a }, i) => {
    const q = statsQueries[i];
    if (q?.data) analysed[a.id] = true;
    else if (q?.error && isNotAnalysed(q.error)) analysed[a.id] = false;
  });

  const courseIds = [...new Set(classes.map((o) => o.course_id))];
  const reviewQueries = useQueries({
    queries: courseIds.map((courseId) => ({
      queryKey: iqk.reviewCount(courseId),
      queryFn: () =>
        unwrap(
          api.GET("/api/v1/questions", { params: { query: { course_id: courseId, status: "in_review", limit: 1 } } }),
        ),
    })),
  });
  const reviewCounts: Record<string, number | undefined> = {};
  courseIds.forEach((id, i) => (reviewCounts[id] = reviewQueries[i]?.data?.total));

  const moderation = useQuery({ queryKey: ["my-moderation"], queryFn: () => unwrap(api.GET("/api/v1/me/moderation")) });
  const todos = buildTodos({ offerings: classes, assessments: assessmentsByOffering, analysed, reviewCounts, moderation: moderation.data });
  const loadingTodos = offerings.isLoading || assessmentQueries.some((q) => q.isLoading);

  const highlight = allAssessments
    .filter(({ a }) => insightsById[a.id])
    .sort((x, y) => (y.a.closes_at ?? y.a.opens_at ?? "").localeCompare(x.a.closes_at ?? x.a.opens_at ?? ""))[0];

  const [pending, setPending] = useState<Pending>(null);
  const transition = useMutation({
    mutationFn: ({ kind, assessment }: NonNullable<Pending>) =>
      unwrap(
        kind === "close"
          ? api.POST("/api/v1/assessments/{assessment_id}/close", { params: { path: { assessment_id: assessment.id } } })
          : api.POST("/api/v1/assessments/{assessment_id}/release-results", {
              params: { path: { assessment_id: assessment.id } },
            }),
      ),
    onSuccess: async (a, { kind }) => {
      toast.success(
        kind === "close"
          ? `${a.short_code ?? a.title} is closed. Run the analysis next.`
          : `Results released for ${a.short_code ?? a.title}. Students can now see their marks and feedback.`,
      );
      setPending(null);
      await qc.invalidateQueries({ queryKey: qk.assessments(a.offering_id) });
      await qc.invalidateQueries({ queryKey: qk.assessment(a.id) });
    },
    onError: toast.error,
  });
  const [analysingId, setAnalysingId] = useState<string | null>(null);
  const runAnalysis = useRunAnalysis(undefined, (r) => {
    setAnalysingId(null);
    if (r.attempts_analysed > 0) navigate(`/faculty/assessments/${r.assessment_id}/insights`);
  });

  if (offerings.error) return <ErrorState error={offerings.error} onRetry={() => offerings.refetch()} />;

  return (
    <>
      <PageHeader
        title={greeting(user.full_name)}
        description={
          todos.filter((t) => t.kind !== "live").length
            ? "Here's what needs you next. Each item links straight to the step."
            : "You're all caught up. Insights from your latest assessment are below."
        }
        actions={
          <ButtonLink to="/faculty/assessments/new" icon={<FilePen className="size-4" />}>
            New assessment
          </ButtonLink>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3 lg:items-start">
        <Card className="lg:col-span-2" padded={false}>
          <div className="p-5 pb-2">
            <CardHeader title="To do" description="Worked out from your classes, assessments and question review queue." className="mb-0" />
          </div>
          {loadingTodos ? (
            <div className="space-y-2 p-5 pt-2">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : todos.length ? (
            <ul aria-label="To-do list" className="divide-y divide-slate-100">
              {todos.map((t) => (
                <TodoRow
                  key={t.id}
                  todo={t}
                  analysing={runAnalysis.isPending && analysingId === t.assessment?.id}
                  onClose={(a) => setPending({ kind: "close", assessment: a })}
                  onRelease={(a) => setPending({ kind: "release", assessment: a })}
                  onAnalyse={(a) => {
                    setAnalysingId(a.id);
                    runAnalysis.mutate(a.id);
                  }}
                />
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={<CheckCircle2 className="size-6" />}
              title="Nothing waiting on you"
              description="No drafts, overdue closures, pending analyses or questions to review."
              action={
                <ButtonLink to="/faculty/assessments/new" variant="secondary">
                  Plan the next assessment
                </ButtonLink>
              }
            />
          )}
        </Card>

        <HighlightCard item={highlight} insights={highlight ? insightsById[highlight.a.id] : undefined} loading={insightQueries.some((q) => q.isLoading)} />
      </div>

      <h2 className="mt-8 mb-3 text-[15px] font-semibold text-slate-900">Your classes</h2>
      {offerings.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      ) : classes.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {classes.map((o) => (
            <ClassCard key={o.id} offering={o} assessments={assessmentsByOffering[o.id]} />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon={<Users className="size-6" />}
            title="No classes assigned yet"
            description="Your institute admin assigns you to course sections each term. Ask them to add you as the faculty for a class."
          />
        </Card>
      )}

      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={() => pending && transition.mutate(pending)}
        loading={transition.isPending}
        tone={pending?.kind === "release" ? "success" : "primary"}
        title={pending?.kind === "close" ? `Close ${pending.assessment.short_code ?? pending.assessment.title}?` : `Release results for ${pending?.assessment.short_code ?? pending?.assessment.title}?`}
        confirmLabel={pending?.kind === "close" ? "Close assessment" : "Release results"}
        message={
          pending?.kind === "close"
            ? "Students can no longer start or continue it. Attempts still in progress are submitted automatically with the answers saved so far."
            : "Students will see their marks and their personal feedback. This can't be undone, so check the item analysis for flagged questions first."
        }
      />
    </>
  );
}

function TodoRow({
  todo,
  analysing,
  onClose,
  onRelease,
  onAnalyse,
}: {
  todo: Todo;
  analysing: boolean;
  onClose: (a: AssessmentOut) => void;
  onRelease: (a: AssessmentOut) => void;
  onAnalyse: (a: AssessmentOut) => void;
}) {
  const a = todo.assessment;
  const o = todo.offering;
  const cls = o ? `${o.course_code} · Sec ${o.section}` : "";
  const content: Record<Todo["kind"], { icon: ReactNode; title: string; detail: string; tone: string }> = {
    close: {
      icon: <Lock className="size-4" />,
      title: a ? `Close ${assessmentName(a)}` : "",
      detail: `${cls} · window ended ${formatDateTime(a?.closes_at)}. Closing submits attempts still in progress.`,
      tone: "bg-amber-50 text-amber-700",
    },
    revaluation: {
      icon: <Scale className="size-4" />,
      title: a ? `Answer ${todo.count} re-mark request${todo.count === 1 ? "" : "s"} for ${assessmentName(a)}` : "",
      detail: `${cls} · students asked for an answer to be looked at again. Re-mark with the rubric and reply.`,
      tone: "bg-amber-50 text-amber-700",
    },
    moderate: {
      icon: <UserCheck className="size-4" />,
      title: todo.moderation ? `Second-mark ${todo.moderation.name} for ${todo.moderation.teacher}` : "",
      detail: todo.moderation
        ? `Moderation sample: ${todo.moderation.done} of ${todo.moderation.total} scripts done. The first marks are hidden from you.`
        : "",
      tone: "bg-violet-50 text-violet-700",
    },
    mark: {
      icon: <PenLine className="size-4" />,
      title: a ? `Mark ${todo.count} written answer${todo.count === 1 ? "" : "s"} in ${assessmentName(a)}` : "",
      detail: `${cls} · closed. Question by question, on anonymous scripts; results can be released once every answer is marked.`,
      tone: "bg-amber-50 text-amber-700",
    },
    marks_entry: {
      icon: <Table2 className="size-4" />,
      title: a ? `Enter marks for ${assessmentName(a)}` : "",
      detail: `${cls} · written on paper${a?.opens_at ? ` on ${formatDate(a.opens_at)}` : ""}. Enter question-wise marks or paste them from a spreadsheet.`,
      tone: "bg-sky-50 text-sky-700",
    },
    analyse: {
      icon: <BarChart3 className="size-4" />,
      title: a ? `Run the analysis for ${assessmentName(a)}` : "",
      detail: `${cls} · closed. The analysis finds learning patterns, flagged questions and CO attainment.`,
      tone: "bg-brand-50 text-brand-700",
    },
    release: {
      icon: <Megaphone className="size-4" />,
      title: a ? `Release results for ${assessmentName(a)}` : "",
      detail: `${cls} · closed. Review the insights and flagged questions, then release marks and feedback to students.`,
      tone: "bg-teal-50 text-teal-700",
    },
    review: {
      icon: <FileQuestion className="size-4" />,
      title: `${todo.count} question${todo.count === 1 ? "" : "s"} awaiting review`,
      detail: `${o?.course_code} ${o?.course_title} · approve them so they can be used in assessments.`,
      tone: "bg-violet-50 text-violet-700",
    },
    draft: {
      icon: <FilePen className="size-4" />,
      title: a ? `Finish ${assessmentName(a)}` : "",
      detail: `${cls} · draft${a?.opens_at ? ` · planned to open ${formatDate(a.opens_at)}` : ""}. Add questions, check the blueprint and publish.`,
      tone: "bg-slate-100 text-slate-700",
    },
    live: {
      icon: <Radio className="size-4" />,
      title: a ? `${assessmentName(a)} is live` : "",
      detail: `${cls} · open until ${formatDateTime(a?.closes_at)}.`,
      tone: "bg-green-50 text-green-700",
    },
  };
  const c = content[todo.kind];
  return (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center" data-kind={todo.kind}>
      <div className="flex min-w-0 flex-1 gap-3">
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${c.tone}`} aria-hidden>
          {c.icon}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">{c.title}</p>
          <p className="mt-0.5 text-[13px] text-slate-500">{c.detail}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 pl-12 sm:pl-0">
        {todo.kind === "close" && a && (
          <Button size="sm" onClick={() => onClose(a)} icon={<Lock className="size-3.5" />}>
            Close now
          </Button>
        )}
        {todo.kind === "revaluation" && a && (
          <ButtonLink size="sm" to={`/faculty/assessments/${a.id}/revaluation`}>
            Answer requests
          </ButtonLink>
        )}
        {todo.kind === "moderate" && todo.moderation && (
          <ButtonLink size="sm" to={`/faculty/assessments/${todo.moderation.assessmentId}/moderation`}>
            Start moderating
          </ButtonLink>
        )}
        {todo.kind === "mark" && a && (
          <ButtonLink size="sm" to={`/faculty/assessments/${a.id}/marking`} icon={<PenLine className="size-3.5" />}>
            Mark answers
          </ButtonLink>
        )}
        {todo.kind === "marks_entry" && a && (
          <ButtonLink size="sm" to={`/faculty/assessments/${a.id}/marks`} icon={<Table2 className="size-3.5" />}>
            Enter marks
          </ButtonLink>
        )}
        {todo.kind === "analyse" && a && (
          <Button size="sm" loading={analysing} onClick={() => onAnalyse(a)} icon={<PlayCircle className="size-3.5" />}>
            Run analysis
          </Button>
        )}
        {todo.kind === "release" && a && (
          <>
            <ButtonLink size="sm" variant="secondary" to={`/faculty/assessments/${a.id}/insights`}>
              Review insights
            </ButtonLink>
            <Button size="sm" variant="success" onClick={() => onRelease(a)} icon={<Megaphone className="size-3.5" />}>
              Release results
            </Button>
          </>
        )}
        {todo.kind === "review" && (
          <ButtonLink size="sm" to={`/faculty/questions?course=${todo.courseId}&status=in_review`}>
            Review questions
          </ButtonLink>
        )}
        {todo.kind === "draft" && a && (
          <ButtonLink size="sm" variant="secondary" to={`/faculty/assessments/${a.id}`}>
            Continue editing
          </ButtonLink>
        )}
        {todo.kind === "live" && a && (
          <ButtonLink size="sm" variant="secondary" to={`/faculty/assessments/${a.id}`}>
            View
          </ButtonLink>
        )}
      </div>
    </li>
  );
}

function HighlightCard({
  item,
  insights,
  loading,
}: {
  item?: { a: AssessmentOut; o: OfferingOut };
  insights?: ClassInsights;
  loading: boolean;
}) {
  if (!item || !insights) {
    return (
      <Card>
        <CardHeader title="Latest insights" />
        {loading ? (
          <Skeleton className="h-40" />
        ) : (
          <EmptyState
            className="py-6"
            icon={<Sparkles className="size-6" />}
            title="No analysed assessments yet"
            description="Once an assessment closes and you run the analysis, the class average, flagged questions and suggested mentoring sessions appear here."
          />
        )}
      </Card>
    );
  }
  const { a, o } = item;
  const total = Object.values(insights.pattern_counts).reduce((s, n) => s + n, 0) || 1;
  return (
    <Card className="flex flex-col" aria-label="Latest insights">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold tracking-wide text-brand-700 uppercase">Latest insights</p>
          <h2 className="mt-0.5 text-[15px] font-semibold text-slate-900">{assessmentName(a)}</h2>
          <p className="text-[13px] text-slate-500">
            {o.course_code} · Sec {o.section} · {insights.submissions} of {insights.enrolled} submitted
          </p>
        </div>
        <Badge tone={a.status === "results_released" ? "teal" : "amber"}>
          {a.status === "results_released" ? "Released" : "Not released"}
        </Badge>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-slate-50 px-2 py-3">
          <dt className="text-[11px] font-medium text-slate-500">Class average</dt>
          <dd className="text-xl font-bold text-slate-900">{insights.average_pct === null ? "—" : `${Math.round(insights.average_pct)}%`}</dd>
        </div>
        <div className="rounded-xl bg-slate-50 px-2 py-3">
          <dt className="text-[11px] font-medium text-slate-500">Flagged questions</dt>
          <dd className="text-xl font-bold text-slate-900">{insights.flagged_items}</dd>
        </div>
        <div className="rounded-xl bg-slate-50 px-2 py-3">
          <dt className="text-[11px] font-medium text-slate-500">Mentoring suggestions</dt>
          <dd className="text-xl font-bold text-slate-900">{insights.mentoring_suggestions.length}</dd>
        </div>
      </dl>
      <div className="mt-4">
        <p className="mb-1.5 text-[12px] font-medium text-slate-500">Learning patterns (indicators, not labels)</p>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
          {PATTERN_ORDER.map((p) => (
            <div key={p} style={{ width: `${((insights.pattern_counts[p] ?? 0) / total) * 100}%`, background: patternMeta(p).colour }} />
          ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {PATTERN_ORDER.filter((p) => insights.pattern_counts[p]).map((p) => (
            <li key={p} className="flex items-center gap-1 text-xs text-slate-600">
              <PatternBadge pattern={p} /> {insights.pattern_counts[p]}
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-5">
        <ButtonLink to={`/faculty/assessments/${a.id}/insights`} size="sm" icon={<BarChart3 className="size-3.5" />}>
          Open class insights
        </ButtonLink>
        {insights.flagged_items > 0 && (
          <ButtonLink to={`/faculty/assessments/${a.id}/items?flagged=1`} size="sm" variant="secondary" icon={<Flag className="size-3.5" />}>
            Check flagged questions
          </ButtonLink>
        )}
      </div>
    </Card>
  );
}

function ClassCard({ offering: o, assessments }: { offering: OfferingOut; assessments?: AssessmentOut[] }) {
  const counts = {
    done: assessments?.filter((a) => a.status === "results_released" || a.status === "closed").length ?? 0,
    upcoming: assessments?.filter((a) => a.status === "published" || a.status === "draft").length ?? 0,
  };
  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold text-brand-700">
            {o.course_code} · Section {o.section}
          </p>
          <h3 className="mt-0.5 font-semibold text-slate-900">{o.course_title}</h3>
          <p className="text-[13px] text-slate-500">{o.term_name}</p>
        </div>
        <Badge tone="slate">
          <Users className="size-3" aria-hidden /> {o.student_count} students
        </Badge>
      </div>
      {assessments && (
        <p className="mt-3 flex items-center gap-1.5 text-[13px] text-slate-600">
          <ClipboardCheck className="size-4 text-slate-400" aria-hidden />
          {counts.done} assessed · {counts.upcoming} upcoming or in draft
        </p>
      )}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <ButtonLink to={`/faculty/students?class=${o.id}`} size="sm" variant="secondary">
          Students
        </ButtonLink>
        <ButtonLink to={`/faculty/courses/${o.course_id}`} size="sm" variant="ghost">
          Course <ArrowRight className="size-3.5" />
        </ButtonLink>
      </div>
    </Card>
  );
}
