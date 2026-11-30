import { BarChart3, CalendarClock, Clock, PlayCircle, RotateCcw } from "lucide-react";

import { Badge, ButtonLink, Card } from "@/components/ui";
import { ASSESSMENT_TYPE_LABEL, formatDateTime, hoursMinutes } from "@/lib/format";
import type { MyAssessment } from "./hooks";

/** One assessment with the single action that makes sense right now. */
export function AssessmentCard({ a, highlight }: { a: MyAssessment; highlight?: boolean }) {
  const resuming = a.latest_attempt_status === "in_progress" && a.can_start;
  const released = a.status === "results_released" && a.latest_attempt_id;
  const submitted = a.attempts_used > 0 && !resuming;
  const paper = a.delivery === "paper";
  const upcoming = !paper && a.status === "published" && !a.can_start && a.opens_at && new Date(a.opens_at) > new Date();

  let status = <Badge tone="slate">Closed</Badge>;
  if (resuming) status = <Badge tone="amber" dot>In progress</Badge>;
  else if (a.can_start) status = <Badge tone="green" dot>Open now</Badge>;
  else if (upcoming) status = <Badge tone="sky">Upcoming</Badge>;
  else if (released) status = <Badge tone="teal">Results out</Badge>;
  else if (submitted) status = <Badge tone="brand">Submitted</Badge>;
  else if (paper && a.status !== "draft") status = <Badge tone="slate">Paper test</Badge>;

  return (
    <Card className={highlight ? "border-brand-200 bg-gradient-to-b from-brand-50/70 to-white" : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        {status}
        <span className="text-xs font-medium text-slate-500">
          {a.course_code} · {ASSESSMENT_TYPE_LABEL[a.assessment_type]}
          {a.short_code ? ` · ${a.short_code}` : ""}
        </span>
      </div>
      <h3 className={highlight ? "mt-3 text-xl font-bold text-slate-900" : "mt-2.5 text-base font-semibold text-slate-900"}>{a.title}</h3>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-slate-500">
        <span className="flex items-center gap-1.5"><Clock className="size-3.5" />{hoursMinutes(a.duration_minutes)}</span>
        {paper && a.opens_at && (
          <span className="flex items-center gap-1.5">
            <CalendarClock className="size-3.5" />
            Written on paper · {formatDateTime(a.opens_at)}
          </span>
        )}
        {!paper && a.closes_at && (
          <span className="flex items-center gap-1.5">
            <CalendarClock className="size-3.5" />
            {upcoming ? `Opens ${formatDateTime(a.opens_at)}` : a.can_start ? `Closes ${formatDateTime(a.closes_at)}` : `Closed ${formatDateTime(a.closes_at)}`}
          </span>
        )}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {resuming && (
          <ButtonLink to={`/student/assessments/${a.assessment_id}/start`} icon={<RotateCcw className="size-4" />} size={highlight ? "lg" : "md"}>
            Resume test
          </ButtonLink>
        )}
        {a.can_start && !resuming && (
          <ButtonLink to={`/student/assessments/${a.assessment_id}/start`} icon={<PlayCircle className="size-4" />} size={highlight ? "lg" : "md"}>
            Start test
          </ButtonLink>
        )}
        {released && (
          <ButtonLink to={`/student/results/${a.latest_attempt_id}`} variant="secondary" icon={<BarChart3 className="size-4" />}>
            View feedback
          </ButtonLink>
        )}
        {submitted && !released && !a.can_start && <span className="text-[13px] text-slate-500">Waiting for results</span>}
        {paper && !submitted && !released && (
          <span className="text-[13px] text-slate-500">Your faculty enters the marks from your answer script; feedback appears here when results are released.</span>
        )}
      </div>
    </Card>
  );
}
