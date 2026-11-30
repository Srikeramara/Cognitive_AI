import { ArrowRight, BarChart3, ClipboardCheck, MessageSquareText, Sparkles, TrendingUp } from "lucide-react";
import { Link } from "react-router-dom";

import { useUser } from "@/auth/AuthProvider";
import { PatternBadge } from "@/components/charts";
import { ButtonLink, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton, StatCard } from "@/components/ui";
import { patternMeta } from "@/lib/patterns";
import { useOfferings } from "@/lib/queries";
import { AssessmentCard } from "./AssessmentCard";
import { useMySurveys } from "./ExitSurveyPage";
import { groupAssessments, NEXT_STEPS, useFeedback, useMyAssessments, useProgress } from "./hooks";

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default function HomePage() {
  const user = useUser();
  const mine = useMyAssessments();
  const offerings = useOfferings();
  const offeringId = offerings.data?.[0]?.id;
  const progress = useProgress(user.id, offeringId);
  const groups = mine.data ? groupAssessments(mine.data) : null;
  const latestReleased = groups?.released[0];
  const feedback = useFeedback(latestReleased?.latest_attempt_id ?? undefined);
  const surveys = useMySurveys();
  const firstName = user.full_name.split(" ")[0];
  const points = progress.data?.points ?? [];
  const last = points.at(-1);
  const prev = points.at(-2);

  return (
    <>
      <PageHeader title={`${greeting()}, ${firstName}`} description="Here's what needs your attention today." />
      {mine.isError && <ErrorState error={mine.error} onRetry={() => mine.refetch()} />}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {!groups ? (
            <Skeleton className="h-44" />
          ) : groups.inProgress[0] || groups.open[0] ? (
            <AssessmentCard a={(groups.inProgress[0] ?? groups.open[0])!} highlight />
          ) : (
            <Card>
              <EmptyState
                icon={<ClipboardCheck className="size-6" />}
                title="No tests open right now"
                description={groups.upcoming[0] ? `Next: ${groups.upcoming[0].title}` : "You're all caught up. New tests will appear here."}
              />
            </Card>
          )}

          {surveys.data?.map((s) => (
            <Card key={s.offering_id} className="flex flex-wrap items-center gap-4">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600" aria-hidden>
                <MessageSquareText className="size-5" />
              </span>
              <div className="min-w-[12rem] flex-1">
                <p className="text-[15px] font-semibold text-slate-900">Course-exit survey: {s.course_code}</p>
                <p className="mt-0.5 text-[13px] text-slate-500">
                  {s.answered
                    ? "You've answered. You can change your answers until it closes."
                    : `${s.outcomes.length} quick statements about what you can do after this course. About a minute; your name isn't shown.`}
                </p>
              </div>
              <ButtonLink to={`/student/surveys/${s.offering_id}`} variant={s.answered ? "secondary" : "primary"} size="sm">
                {s.answered ? "Change answers" : "Answer now"}
              </ButtonLink>
            </Card>
          ))}

          {groups && groups.open.length + groups.inProgress.length > 1 && (
            <div className="grid gap-4 sm:grid-cols-2">
              {[...groups.inProgress, ...groups.open].slice(1, 3).map((a) => (
                <AssessmentCard key={a.assessment_id} a={a} />
              ))}
            </div>
          )}

          {latestReleased && (
            <Card>
              <CardHeader
                title={<span className="flex items-center gap-2"><Sparkles className="size-4 text-violet-500" />Your latest feedback</span>}
                description={latestReleased.title}
                action={<ButtonLink to={`/student/results/${latestReleased.latest_attempt_id}`} size="sm" variant="secondary">Open</ButtonLink>}
              />
              {feedback.isPending ? (
                <Skeleton className="h-16" />
              ) : feedback.data ? (
                <>
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <PatternBadge pattern={feedback.data.pattern} student />
                    <span className="text-[13px] text-slate-500">{patternMeta(feedback.data.pattern).student}</span>
                  </div>
                  <p className="text-[15px] leading-relaxed text-slate-700">{feedback.data.summary}</p>
                  {feedback.data.focus_areas.length > 0 && (
                    <div className="mt-4 rounded-xl bg-amber-50 p-3.5">
                      <p className="text-[13px] font-semibold text-amber-900">Focus this week</p>
                      <p className="mt-1 text-sm text-amber-900">{feedback.data.focus_areas.join(", ")}</p>
                      <p className="mt-2 text-[13px] text-amber-800">{NEXT_STEPS[feedback.data.pattern]?.[0]}</p>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-slate-500">Feedback isn't available for this test.</p>
              )}
            </Card>
          )}
        </div>

        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-1">
            <StatCard
              label="Latest score"
              value={last?.percentage !== undefined && last?.percentage !== null ? `${Math.round(last.percentage)}%` : "—"}
              hint={last && prev && last.percentage !== null && prev.percentage !== null ? `${last.percentage >= prev.percentage ? "▲" : "▼"} ${Math.abs(Math.round(last.percentage - prev.percentage))} pts since ${prev.short_code ?? "last test"}` : last?.title}
              icon={<BarChart3 className="size-5" />}
              to="/student/results"
            />
            <StatCard
              label="Tests completed"
              value={groups ? groups.done.length : "—"}
              hint={groups?.awaiting.length ? `${groups.awaiting.length} awaiting results` : "All results are out"}
              icon={<ClipboardCheck className="size-5" />}
              tone="teal"
              to="/student/assessments"
            />
          </div>
          <Card>
            <CardHeader title="Your progress" action={<Link to="/student/progress" className="text-[13px] font-semibold text-brand-700 hover:underline">See all</Link>} />
            {points.length ? (
              <ul className="space-y-2.5">
                {points.slice(-4).map((p) => (
                  <li key={p.attempt_id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate text-slate-700">{p.short_code ?? p.title}</span>
                    <span className="flex items-center gap-2">
                      <PatternBadge pattern={p.pattern} student />
                      <b className="w-10 text-right">{p.percentage !== null ? `${Math.round(p.percentage)}%` : "—"}</b>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">Your progress appears after your first released result.</p>
            )}
            <ButtonLink to="/student/progress" variant="ghost" size="sm" className="mt-3 -ml-2" icon={<TrendingUp className="size-4" />}>
              View progress <ArrowRight className="size-3.5" />
            </ButtonLink>
          </Card>
          {groups && groups.awaiting.length > 0 && (
            <Card>
              <CardHeader title="Awaiting results" />
              <ul className="space-y-2 text-sm">
                {groups.awaiting.map((a) => (
                  <li key={a.assessment_id} className="flex justify-between gap-2">
                    <span className="truncate">{a.title}</span>
                    <span className="text-slate-500">Submitted</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
