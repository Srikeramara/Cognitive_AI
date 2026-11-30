import { ClipboardList } from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { Badge, Card, CardHeader, EmptyState, ErrorState, PageHeader, Spinner, Stepper } from "@/components/ui";
import { ASSESSMENT_TYPE_LABEL, hoursMinutes } from "@/lib/format";
import { useOfferings } from "@/lib/queries";

import { useAssessmentDetail, useCourseDetail, useQuestions, type AssessmentDetail, type Offering } from "./authoring/api";
import { AssessmentSummary, ReadOnlyPaper } from "./authoring/AssessmentSummary";
import { BuilderDetails } from "./authoring/BuilderDetails";
import { BuilderQuestions } from "./authoring/BuilderQuestions";
import { BuilderReview } from "./authoring/BuilderReview";
import { ASSESSMENT_STATUS } from "./authoring/labels";
import { Lifecycle } from "./authoring/Lifecycle";
import { ExamRecords } from "./records/ExamRecords";

const STEP_LABELS = ["Details", "Questions", "Review & publish"];

export default function AssessmentBuilderPage() {
  const { assessmentId } = useParams();
  const offerings = useOfferings();
  if (offerings.error) return <ErrorState error={offerings.error} onRetry={() => void offerings.refetch()} />;
  if (!offerings.data) return <Spinner />;
  return assessmentId ? (
    <ExistingAssessment id={assessmentId} offerings={offerings.data} />
  ) : (
    <NewAssessment offerings={offerings.data} />
  );
}

function NewAssessment({ offerings }: { offerings: Offering[] }) {
  const navigate = useNavigate();
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Assessments", to: "/faculty/assessments" }, { label: "New" }]}
        title="New assessment"
        description="Three steps: set the details, pick questions from the bank, then review and publish."
      />
      {offerings.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ClipboardList className="size-6" />}
            title="No classes to assess"
            description="Ask your admin to assign you a course section first."
          />
        </Card>
      ) : (
        <>
          <Stepper steps={STEP_LABELS.map((label) => ({ label }))} current={0} />
          <BuilderDetails offerings={offerings} onSaved={(a) => navigate(`/faculty/assessments/${a.id}?step=1`, { replace: true })} />
        </>
      )}
    </>
  );
}

function ExistingAssessment({ id, offerings }: { id: string; offerings: Offering[] }) {
  const detail = useAssessmentDetail(id);
  if (detail.error) return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />;
  if (!detail.data) return <Spinner label="Loading assessment…" />;
  const offering = offerings.find((o) => o.id === detail.data.offering_id);
  return detail.data.status === "draft" ? (
    <DraftBuilder a={detail.data} offering={offering} offerings={offerings} />
  ) : (
    <PublishedView a={detail.data} offering={offering} />
  );
}

function Header({ a, offering }: { a: AssessmentDetail; offering?: Offering }) {
  const status = ASSESSMENT_STATUS[a.status];
  return (
    <PageHeader
      breadcrumbs={[{ label: "Assessments", to: "/faculty/assessments" }, { label: a.short_code ?? a.title }]}
      eyebrow={
        <div className="flex flex-wrap items-center gap-1.5">
          {a.short_code && <Badge tone="brand">{a.short_code}</Badge>}
          <Badge tone={status.tone} dot>
            {status.label}
          </Badge>
        </div>
      }
      title={a.title}
      description={[
        offering ? `${offering.course_code} · ${offering.course_title} · Section ${offering.section}` : null,
        ASSESSMENT_TYPE_LABEL[a.assessment_type],
        hoursMinutes(a.duration_minutes),
      ]
        .filter(Boolean)
        .join(" · ")}
    />
  );
}

function DraftBuilder({ a, offering, offerings }: { a: AssessmentDetail; offering?: Offering; offerings: Offering[] }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get("step");
  const step = raw !== null && ["0", "1", "2"].includes(raw) ? Number(raw) : a.items.length ? 2 : 1;
  const goTo = (s: number) => {
    setParams({ step: String(s) }, { replace: true });
    window.scrollTo({ top: 0 });
  };
  const courseId = offering?.course_id ?? "";
  const course = useCourseDetail(courseId || undefined);

  return (
    <>
      <Header a={a} offering={offering} />
      <Stepper
        steps={[{ label: STEP_LABELS[0], done: true }, { label: STEP_LABELS[1], done: a.items.length > 0 }, { label: STEP_LABELS[2] }]}
        current={step}
        onSelect={goTo}
      />
      {step === 0 && <BuilderDetails key={a.id} assessment={a} offerings={offerings} onSaved={(_, next) => next && goTo(1)} />}
      {step === 1 && <BuilderQuestions key={a.id} detail={a} course={course.data} courseId={courseId} onNext={() => goTo(2)} />}
      {step === 2 && <BuilderReview detail={a} offering={offering} course={course.data} courseId={courseId} goTo={goTo} />}
    </>
  );
}

function PublishedView({ a, offering }: { a: AssessmentDetail; offering?: Offering }) {
  const course = useCourseDetail(offering?.course_id);
  const bank = useQuestions(offering?.course_id);
  return (
    <>
      <Header a={a} offering={offering} />
      <div className="space-y-5">
        <Lifecycle a={a} />
        <ExamRecords a={a} />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <ReadOnlyPaper a={a} course={course.data} bank={bank.data} />
          <Card className="lg:self-start">
            <CardHeader title="Settings" description="Locked after publishing." />
            <AssessmentSummary a={a} offering={offering} />
          </Card>
        </div>
      </div>
    </>
  );
}
