import { ClipboardList, FileQuestion } from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { Badge, ButtonLink, Card, CardHeader, ErrorState, PageHeader, Skeleton, Spinner, Tabs } from "@/components/ui";

import { useCourseDetail, useMaterials, useReadiness } from "./authoring/api";
import { readinessSteps, type CourseTab } from "./authoring/labels";
import { MaterialsTab } from "./authoring/MaterialsTab";
import { OutcomesTab } from "./authoring/OutcomesTab";
import { ReadinessChecklist } from "./authoring/Readiness";
import { SyllabusTab } from "./authoring/SyllabusTab";

const TABS: CourseTab[] = ["syllabus", "outcomes", "materials"];

export default function CourseDetailPage() {
  const { courseId } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.includes(params.get("tab") as CourseTab) ? params.get("tab") : "syllabus") as CourseTab;
  const setTab = (t: CourseTab) => setParams({ tab: t }, { replace: true });
  const course = useCourseDetail(courseId);
  const readiness = useReadiness(courseId);
  const materials = useMaterials(courseId);

  if (course.error) return <ErrorState error={course.error} onRetry={() => void course.refetch()} />;
  if (!course.data) return <Spinner label="Loading course…" />;
  const c = course.data;
  const topics = c.units.reduce((n, u) => n + u.topics.length, 0);
  const steps = readiness.data ? readinessSteps(readiness.data, c, materials.data?.length) : null;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", to: "/faculty/courses" }, { label: c.code }]}
        eyebrow={
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="brand">{c.code}</Badge>
            <Badge tone="slate">L-T-P-C {c.ltpc}</Badge>
            {c.semester_number && <Badge tone="slate">Semester {c.semester_number}</Badge>}
          </div>
        }
        title={c.title}
        description={`${c.units.length} units · ${topics} topics · ${c.outcomes.length} course outcomes · ${c.credits} credits`}
        actions={
          <>
            <ButtonLink to={`/faculty/questions?course=${c.id}`} variant="secondary" icon={<FileQuestion className="size-4" />}>
              Question bank
            </ButtonLink>
            <ButtonLink to="/faculty/assessments/new" variant="secondary" icon={<ClipboardList className="size-4" />}>
              New assessment
            </ButtonLink>
          </>
        }
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "syllabus", label: "Syllabus", count: c.units.length },
              { value: "outcomes", label: "Outcomes", count: c.outcomes.length },
              { value: "materials", label: "Materials", count: materials.data?.length },
            ]}
          />
          {tab === "syllabus" && <SyllabusTab course={c} />}
          {tab === "outcomes" && <OutcomesTab course={c} />}
          {tab === "materials" && <MaterialsTab course={c} />}
        </div>
        <aside className="lg:sticky lg:top-4 lg:self-start">
          <Card>
            <CardHeader title="Readiness" description="What's left before results can be analysed well." />
            {steps ? (
              <ReadinessChecklist
                steps={steps}
                onAction={(s) => {
                  if (s.to) navigate(s.to);
                  else {
                    setTab(s.tab);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }
                }}
              />
            ) : readiness.error ? (
              <ErrorState error={readiness.error} onRetry={() => void readiness.refetch()} />
            ) : (
              <Skeleton className="h-48" />
            )}
          </Card>
        </aside>
      </div>
    </>
  );
}
