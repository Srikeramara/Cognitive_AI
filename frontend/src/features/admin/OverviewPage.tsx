import clsx from "clsx";
import {
  BookOpen,
  CalendarRange,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  FileSpreadsheet,
  GraduationCap,
  Layers,
  ShieldCheck,
  UserPlus,
  Users,
  UserSquare2,
  type LucideIcon,
} from "lucide-react";

import { ButtonLink, Callout, Card, CardHeader, ErrorState, Meter, PageHeader, Skeleton, StatCard } from "@/components/ui";
import { useInstitution } from "@/lib/queries";

import { useOverview } from "./shared";

type Overview = NonNullable<ReturnType<typeof useOverview>["data"]>;

interface Step {
  key: string;
  title: string;
  description: string;
  icon: LucideIcon;
  to: string;
  action: string;
  done: (o: Overview) => boolean;
  count: (o: Overview) => string;
}

const STEPS: Step[] = [
  {
    key: "programmes",
    title: "Add programmes",
    description: "Degree programmes such as B.Tech CSE, with their Programme Outcomes (PO/PSO).",
    icon: GraduationCap,
    to: "/admin/academics",
    action: "Add programme",
    done: (o) => o.programmes > 0,
    count: (o) => `${o.programmes} programme${o.programmes === 1 ? "" : "s"}`,
  },
  {
    key: "terms",
    title: "Create an academic term",
    description: "The odd or even semester in which classes run.",
    icon: CalendarRange,
    to: "/admin/academics",
    action: "Add term",
    done: (o) => o.terms > 0,
    count: (o) => `${o.terms} term${o.terms === 1 ? "" : "s"}`,
  },
  {
    key: "courses",
    title: "Add courses",
    description: "Course code, title and L-T-P-C credits. Faculty add units and COs later.",
    icon: BookOpen,
    to: "/admin/courses",
    action: "Add course",
    done: (o) => o.courses > 0,
    count: (o) => `${o.courses} course${o.courses === 1 ? "" : "s"}`,
  },
  {
    key: "faculty",
    title: "Add faculty",
    description: "Faculty accounts so classes can be assigned to them.",
    icon: UserSquare2,
    to: "/admin/users?tab=faculty",
    action: "Add faculty",
    done: (o) => o.faculty > 0,
    count: (o) => `${o.faculty} active`,
  },
  {
    key: "students",
    title: "Import students",
    description: "Upload a CSV with names, emails and roll numbers.",
    icon: Users,
    to: "/admin/users/import",
    action: "Import students",
    done: (o) => o.students > 0,
    count: (o) => `${o.students} active`,
  },
  {
    key: "classes",
    title: "Create classes",
    description: "A course + term + section, taught by a faculty member.",
    icon: Layers,
    to: "/admin/classes?new=1",
    action: "Create class",
    done: (o) => o.offerings > 0,
    count: (o) => `${o.offerings} class${o.offerings === 1 ? "" : "es"}`,
  },
  {
    key: "enrolment",
    title: "Enrol students in classes",
    description: "Paste roll numbers into a class to enrol them.",
    icon: ClipboardCheck,
    to: "/admin/classes",
    action: "Enrol students",
    done: (o) => o.enrolments > 0,
    count: (o) => `${o.enrolments} enrolment${o.enrolments === 1 ? "" : "s"}`,
  },
  {
    key: "consent",
    title: "Publish the consent notice",
    description: "DPDP notice students read before interaction data is recorded.",
    icon: ShieldCheck,
    to: "/admin/settings",
    action: "Publish notice",
    done: (o) => o.privacy_notices > 0,
    count: (o) => `${o.privacy_notices} notice version${o.privacy_notices === 1 ? "" : "s"}`,
  },
];

export default function OverviewPage() {
  const { data, isLoading, error, refetch } = useOverview();
  const { data: institution } = useInstitution();

  const doneCount = data ? STEPS.filter((s) => s.done(data)).length : 0;
  const nextStep = data ? STEPS.find((s) => !s.done(data)) : undefined;

  return (
    <>
      <PageHeader
        title="Overview"
        description={
          institution ? `Set up and run Pathwise for ${institution.name}.` : "Set up and run Pathwise for your institute."
        }
        actions={
          <>
            <ButtonLink to="/admin/users/import" variant="secondary" icon={<FileSpreadsheet className="size-4" />}>
              Import students
            </ButtonLink>
            <ButtonLink to="/admin/users?add=1" icon={<UserPlus className="size-4" />}>
              Add user
            </ButtonLink>
          </>
        }
      />

      {error ? (
        <ErrorState error={error} onRetry={() => refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
            {isLoading || !data ? (
              Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28" />)
            ) : (
              <>
                <StatCard
                  label="Students"
                  value={data.students}
                  hint={data.inactive_users ? `${data.inactive_users} inactive users` : "All accounts active"}
                  icon={<Users className="size-5" />}
                  to="/admin/users?tab=student"
                />
                <StatCard
                  label="Faculty"
                  value={data.faculty}
                  hint={`${data.offerings} class${data.offerings === 1 ? "" : "es"}`}
                  icon={<UserSquare2 className="size-5" />}
                  tone="violet"
                  to="/admin/users?tab=faculty"
                />
                <StatCard
                  label="Live assessments"
                  value={data.assessments_live}
                  hint={`${data.assessments_total} in total`}
                  icon={<ClipboardCheck className="size-5" />}
                  tone="teal"
                />
                <StatCard
                  label="Consent rate"
                  value={data.consent_rate_pct === null ? "—" : `${data.consent_rate_pct}%`}
                  hint="Interaction capture"
                  icon={<ShieldCheck className="size-5" />}
                  tone="slate"
                  to="/admin/settings"
                />
              </>
            )}
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-3">
            <Card className="lg:col-span-2" padded={false}>
              <div className="p-5 pb-3">
                <CardHeader
                  className="mb-3"
                  title="Setup checklist"
                  description={data ? `${doneCount} of ${STEPS.length} steps done` : "Loading…"}
                />
                <Meter value={data ? doneCount / STEPS.length : 0} tone="teal" label="Setup progress" />
                {data && !nextStep && (
                  <Callout
                    tone="green"
                    className="mt-4"
                    icon={<CheckCircle2 className="size-4" />}
                    title="Your institute is set up"
                  >
                    Faculty can now build assessments. Keep adding users and classes as the term goes on.
                  </Callout>
                )}
              </div>
              <ol className="divide-y divide-slate-100" aria-label="Setup steps">
                {STEPS.map((step, i) => {
                  const done = data ? step.done(data) : false;
                  const isNext = nextStep?.key === step.key;
                  const Icon = step.icon;
                  return (
                    <li
                      key={step.key}
                      data-testid={`step-${step.key}`}
                      className={clsx(
                        "flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 sm:flex-nowrap",
                        isNext && "bg-brand-50/50",
                      )}
                    >
                      <span className="flex min-w-0 flex-1 items-start gap-3">
                        {done ? (
                          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-teal-600" aria-hidden />
                        ) : (
                          <Circle className="mt-0.5 size-5 shrink-0 text-slate-300" aria-hidden />
                        )}
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                            <Icon className="size-4 text-slate-400" aria-hidden />
                            {i + 1}. {step.title}
                            <span className={clsx("text-xs font-semibold", done ? "text-teal-700" : "text-slate-500")}>
                              {done ? "Done" : "Not done"}
                            </span>
                          </span>
                          <span className="mt-0.5 block text-[13px] text-slate-500">
                            {step.description}
                            {data && <span className="text-slate-400"> · {step.count(data)}</span>}
                          </span>
                        </span>
                      </span>
                      <ButtonLink
                        to={step.to}
                        size="sm"
                        variant={isNext ? "primary" : done ? "ghost" : "secondary"}
                        className="ml-8 sm:ml-0"
                      >
                        {done ? "Manage" : step.action}
                      </ButtonLink>
                    </li>
                  );
                })}
              </ol>
            </Card>

            <div className="space-y-5">
              <Card>
                <CardHeader title="Quick actions" />
                <div className="grid gap-2">
                  <ButtonLink
                    to="/admin/users?add=1"
                    variant="secondary"
                    className="justify-start"
                    icon={<UserPlus className="size-4" />}
                  >
                    Add a user
                  </ButtonLink>
                  <ButtonLink
                    to="/admin/users/import"
                    variant="secondary"
                    className="justify-start"
                    icon={<FileSpreadsheet className="size-4" />}
                  >
                    Import students from CSV
                  </ButtonLink>
                  <ButtonLink
                    to="/admin/classes?new=1"
                    variant="secondary"
                    className="justify-start"
                    icon={<Layers className="size-4" />}
                  >
                    Create a class
                  </ButtonLink>
                </div>
              </Card>
              {data && (
                <Card>
                  <CardHeader title="Support & governance" />
                  <dl className="space-y-3 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-slate-500">PwD provisions on record</dt>
                      <dd className="font-semibold text-slate-900">{data.accommodations}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-slate-500">Inactive accounts</dt>
                      <dd className="font-semibold text-slate-900">{data.inactive_users}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-slate-500">Consent notice versions</dt>
                      <dd className="font-semibold text-slate-900">{data.privacy_notices}</dd>
                    </div>
                  </dl>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <ButtonLink to="/admin/provisions" size="sm" variant="subtle">
                      PwD provisions
                    </ButtonLink>
                    <ButtonLink to="/admin/audit" size="sm" variant="subtle">
                      Audit log
                    </ButtonLink>
                  </div>
                </Card>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
