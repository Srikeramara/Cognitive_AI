import { ArrowRight, BarChart3, ClipboardList, Plus } from "lucide-react";
import { Link } from "react-router-dom";

import { Badge, ButtonLink, Card, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { ASSESSMENT_TYPE_LABEL, formatDateTime, hoursMinutes } from "@/lib/format";

import { useAllAssessments, type Assessment, type AssessmentStatus, type Offering } from "./authoring/api";
import { ASSESSMENT_STATUS } from "./authoring/labels";

const GROUPS: { status: AssessmentStatus; title: string; hint: string }[] = [
  { status: "draft", title: "Drafts", hint: "Not visible to students yet" },
  { status: "published", title: "Live and scheduled", hint: "Students can take these in their window" },
  { status: "closed", title: "Closed", hint: "Finish any marking, run the analysis, then release results" },
  { status: "results_released", title: "Results released", hint: "Students can see marks and feedback" },
];

type Row = Assessment & { offering?: Offering };

function windowState(a: Assessment): "upcoming" | "open" | "ended" | null {
  if (!a.opens_at || !a.closes_at) return null;
  const now = Date.now();
  if (now < new Date(a.opens_at).getTime()) return "upcoming";
  if (now <= new Date(a.closes_at).getTime()) return "open";
  return "ended";
}

function nextAction(a: Row): { label: string; to: string; primary: boolean; icon?: "chart" } {
  const base = `/faculty/assessments/${a.id}`;
  switch (a.status) {
    case "draft":
      return { label: "Continue building", to: base, primary: true };
    case "published":
      if (a.delivery === "paper") return { label: "Enter marks", to: `${base}/marks`, primary: true };
      if (a.pending_marking > 0) return { label: `Mark ${a.pending_marking} answers`, to: `${base}/marking`, primary: windowState(a) === "ended" };
      return { label: windowState(a) === "ended" ? "Close and analyse" : "Manage", to: base, primary: windowState(a) === "ended" };
    case "closed":
      // Results can't go out while written answers wait to be marked.
      if (a.pending_marking > 0) return { label: `Mark ${a.pending_marking} answers`, to: `${base}/marking`, primary: true };
      return { label: "Analyse and release", to: base, primary: true };
    default:
      if (a.pending_revaluations > 0)
        return { label: `Answer ${a.pending_revaluations} re-mark request${a.pending_revaluations === 1 ? "" : "s"}`, to: `${base}/revaluation`, primary: true };
      return { label: "View class insights", to: `${base}/insights`, primary: false, icon: "chart" };
  }
}

export default function AssessmentsPage() {
  const { rows, offerings, isLoading, error, refetch } = useAllAssessments();

  return (
    <>
      <PageHeader
        title="Assessments"
        description="Every assessment across your classes, from draft to released results."
        actions={
          offerings.length > 0 && (
            <ButtonLink to="/faculty/assessments/new" icon={<Plus className="size-4" />}>
              New assessment
            </ButtonLink>
          )
        }
      />
      {error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      ) : offerings.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ClipboardList className="size-6" />}
            title="No classes yet"
            description="Assessments belong to a class. Ask your admin to assign you a course section first."
          />
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ClipboardList className="size-6" />}
            title="No assessments yet"
            description="Create your first unit test or quiz. You'll pick questions from the bank and check the blueprint before publishing."
            action={
              <ButtonLink to="/faculty/assessments/new" icon={<Plus className="size-4" />}>
                New assessment
              </ButtonLink>
            }
          />
        </Card>
      ) : (
        <div className="space-y-6">
          {GROUPS.map((g) => {
            const list = rows
              .filter((r) => r.status === g.status)
              .sort((a, b) => (b.opens_at ?? b.created_at).localeCompare(a.opens_at ?? a.created_at));
            if (!list.length) return null;
            return (
              <section key={g.status} aria-labelledby={`grp-${g.status}`}>
                <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
                  <h2 id={`grp-${g.status}`} className="text-[15px] font-semibold text-slate-900">
                    {g.title} <span className="text-slate-400">({list.length})</span>
                  </h2>
                  <p className="text-xs text-slate-500">{g.hint}</p>
                </div>
                <Card padded={false}>
                  <ul className="divide-y divide-slate-100">
                    {list.map((a) => (
                      <AssessmentRow key={a.id} a={a} multiClass={offerings.length > 1} />
                    ))}
                  </ul>
                </Card>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

function AssessmentRow({ a, multiClass }: { a: Row; multiClass: boolean }) {
  const action = nextAction(a);
  const status = ASSESSMENT_STATUS[a.status];
  const w = windowState(a);
  return (
    <li aria-label={a.title} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {a.short_code && <Badge tone="brand">{a.short_code}</Badge>}
          <Link to={`/faculty/assessments/${a.id}`} className="font-semibold text-slate-900 hover:text-brand-700 hover:underline">
            {a.title}
          </Link>
          <Badge tone={status.tone} dot>
            {a.status === "published" && w === "upcoming" ? "Scheduled" : a.status === "published" && w === "ended" ? "Window ended" : status.label}
          </Badge>
        </div>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-slate-500">
          <span>
            {a.offering ? `${a.offering.course_code}${multiClass ? ` · Sec ${a.offering.section}` : ""}` : "Class"}
          </span>
          <span>{ASSESSMENT_TYPE_LABEL[a.assessment_type]}</span>
          <span>{hoursMinutes(a.duration_minutes)}</span>
          <span>
            {a.delivery === "paper"
              ? `Written on paper${a.opens_at ? ` · ${formatDateTime(a.opens_at)}` : ""}`
              : a.opens_at
                ? `${formatDateTime(a.opens_at)} → ${a.closes_at ? formatDateTime(a.closes_at) : "no end"}`
                : "Window not set"}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {a.status === "results_released" && (
          <ButtonLink to={`/faculty/assessments/${a.id}`} variant="ghost" size="sm" aria-label={`Open ${a.title}`}>
            Open
          </ButtonLink>
        )}
        <ButtonLink
          to={action.to}
          size="sm"
          variant={action.primary ? "primary" : "secondary"}
          icon={action.icon === "chart" ? <BarChart3 className="size-4" /> : <ArrowRight className="size-4" />}
          aria-label={`${action.label}: ${a.title}`}
        >
          {action.label}
        </ButtonLink>
      </div>
    </li>
  );
}
