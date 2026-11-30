/** Faculty: attainment for each class they teach, with a link into the full picture. */
import { ArrowRight, Target } from "lucide-react";

import { Badge, ButtonLink, Card, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { useOfferings } from "@/lib/queries";

import { level, standing, STANDING_TONE, useAttainment } from "./api";

type Offering = NonNullable<ReturnType<typeof useOfferings>["data"]>[number];

export default function AttainmentListPage() {
  const offerings = useOfferings();
  return (
    <>
      <PageHeader
        title="Attainment"
        description="How far each course outcome was attained, class by class: for your course file and for NBA / NAAC."
      />
      {offerings.isError ? (
        <ErrorState error={offerings.error} onRetry={() => offerings.refetch()} />
      ) : offerings.isPending ? (
        <div className="grid gap-5 md:grid-cols-2">
          <Skeleton className="h-48" />
        </div>
      ) : !offerings.data.length ? (
        <Card>
          <EmptyState icon={<Target className="size-6" />} title="No classes yet" description="Attainment appears here for each class your admin assigns to you." />
        </Card>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {offerings.data.map((o) => (
            <ClassCard key={o.id} offering={o} />
          ))}
        </div>
      )}
    </>
  );
}

function ClassCard({ offering }: { offering: Offering }) {
  const report = useAttainment(offering.id);
  const d = report.data;
  return (
    <Card className="flex flex-col">
      <p className="text-xs font-semibold tracking-wide text-brand-700">
        {offering.course_code} · Section {offering.section}
      </p>
      <h2 className="mt-0.5 text-base font-semibold text-slate-900">{offering.course_title}</h2>
      <p className="mt-1 text-[13px] text-slate-500">
        {offering.term_name} · {offering.student_count} students
      </p>
      {report.isError ? (
        <p className="mt-4 text-[13px] text-rose-700">Couldn't load the figures.</p>
      ) : !d ? (
        <Skeleton className="mt-4 h-16" />
      ) : (
        <>
          <p className="mt-4 text-sm text-slate-700">
            {d.outcomes_assessed ? (
              <>
                <span className="font-semibold text-slate-900">
                  {d.outcomes_met} of {d.outcomes_assessed}
                </span>{" "}
                course outcomes at target
              </>
            ) : (
              "No outcome assessed yet"
            )}
            {d.provisional.length > 0 && <span className="text-slate-500"> (provisional)</span>}
          </p>
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Final level of each course outcome">
            {d.outcomes.map((o) => (
              <li key={o.outcome_id}>
                <Badge tone={STANDING_TONE[standing(o.final, o.target)]}>
                  {o.code} {level(o.final)}
                </Badge>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="mt-auto pt-5">
        <ButtonLink to={`/faculty/attainment/${offering.id}`} icon={<ArrowRight className="size-4" />} aria-label={`Open attainment for ${offering.course_code} section ${offering.section}`}>
          Open
        </ButtonLink>
      </div>
    </Card>
  );
}
