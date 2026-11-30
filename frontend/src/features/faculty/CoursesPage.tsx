import { ArrowRight, BookOpen, FileQuestion, Users } from "lucide-react";

import { Badge, ButtonLink, Card, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { useCourses, useOfferings } from "@/lib/queries";

import { type Offering, useCourseDetail, useMaterials, useReadiness } from "./authoring/api";
import { readinessSteps } from "./authoring/labels";
import { ReadinessMeter, readinessScore } from "./authoring/Readiness";

type Course = NonNullable<ReturnType<typeof useCourses>["data"]>[number];

export default function CoursesPage() {
  const courses = useCourses();
  const offerings = useOfferings();

  return (
    <>
      <PageHeader
        title="My courses"
        description="Set up each course once (syllabus, outcomes and CO–PO mapping) so every assessment is analysed against it."
      />
      {courses.error ? (
        <ErrorState error={courses.error} onRetry={() => void courses.refetch()} />
      ) : courses.isLoading ? (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      ) : !courses.data?.length ? (
        <Card>
          <EmptyState
            icon={<BookOpen className="size-6" />}
            title="No courses assigned yet"
            description="Your institute admin assigns courses to you by creating a class. Ask them to add you as the faculty for a section."
          />
        </Card>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {courses.data.map((c) => (
            <CourseCard key={c.id} course={c} classes={(offerings.data ?? []).filter((o) => o.course_id === c.id)} />
          ))}
        </div>
      )}
    </>
  );
}

function CourseCard({ course, classes }: { course: Course; classes: Offering[] }) {
  const readiness = useReadiness(course.id);
  const detail = useCourseDetail(course.id);
  const materials = useMaterials(course.id);
  const steps = readiness.data ? readinessSteps(readiness.data, detail.data, materials.data?.length) : null;
  const next = steps?.find((s) => !s.done && s.key !== "materials");
  const score = steps ? readinessScore(steps) : null;
  const students = classes.reduce((n, o) => n + o.student_count, 0);

  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide text-brand-700">{course.code}</p>
          <h2 className="mt-0.5 text-base font-semibold text-slate-900">{course.title}</h2>
        </div>
        <Badge tone="slate">L-T-P-C {course.ltpc}</Badge>
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-500">
        {course.semester_number && <span>Semester {course.semester_number}</span>}
        <span>{course.credits} credits</span>
        <span className="flex items-center gap-1">
          <Users className="size-3.5" aria-hidden />
          {classes.length ? `${classes.map((o) => `Sec ${o.section}`).join(", ")} · ${students} students` : "No class yet"}
        </span>
      </p>
      {readiness.data && (
        <dl className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center">
          <div>
            <dt className="text-[11px] font-medium text-slate-500">Units</dt>
            <dd className="text-lg font-bold text-slate-900">{readiness.data.units}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium text-slate-500">COs</dt>
            <dd className="text-lg font-bold text-slate-900">{readiness.data.outcomes}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium text-slate-500">Questions</dt>
            <dd className="text-lg font-bold text-slate-900">{readiness.data.questions}</dd>
          </div>
        </dl>
      )}
      <div className="mt-4">
        {steps ? <ReadinessMeter steps={steps} compact /> : readiness.error ? null : <Skeleton className="h-8" />}
        {next && <p className="mt-2 text-[13px] text-slate-600">Next: {next.label.toLowerCase()}</p>}
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-5">
        <ButtonLink
          to={`/faculty/courses/${course.id}${next ? `?tab=${next.to ? "syllabus" : next.tab}` : ""}`}
          icon={<ArrowRight className="size-4" />}
          variant={score && score.done === score.total ? "secondary" : "primary"}
          aria-label={`${score && score.done === score.total ? "Open" : "Continue setup for"} ${course.code}`}
        >
          {score && score.done === score.total ? "Open course" : "Continue setup"}
        </ButtonLink>
        <ButtonLink
          to={`/faculty/questions?course=${course.id}`}
          variant="secondary"
          icon={<FileQuestion className="size-4" />}
        >
          Question bank
        </ButtonLink>
      </div>
      {readiness.error && (
        <button type="button" className="mt-2 text-left text-xs text-rose-700" onClick={() => void readiness.refetch()}>
          Couldn't load setup progress. Try again
        </button>
      )}
    </Card>
  );
}
