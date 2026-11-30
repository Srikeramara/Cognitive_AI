/**
 * Course-exit survey: at the end of a course, the student says how far they agree they can do each thing
 * the course set out to teach. Their answers are counted with everyone else's; faculty never see who said
 * what. Five taps and it's done, so it works on a phone between classes.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { api, unwrap } from "@/api/client";
import { Button, ButtonLink, Callout, Card, EmptyState, ErrorState, PageHeader, Skeleton, useToast } from "@/components/ui";

export const mySurveysKey = ["me", "exit-surveys"] as const;

export function useMySurveys() {
  return useQuery({ queryKey: mySurveysKey, queryFn: () => unwrap(api.GET("/api/v1/me/exit-surveys")) });
}

const SCALE = [
  { value: 1, label: "Strongly disagree" },
  { value: 2, label: "Disagree" },
  { value: 3, label: "Not sure" },
  { value: 4, label: "Agree" },
  { value: 5, label: "Strongly agree" },
];

export default function ExitSurveyPage() {
  const { offeringId = "" } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const surveys = useMySurveys();
  const survey = surveys.data?.find((s) => s.offering_id === offeringId);
  const [ratings, setRatings] = useState<Record<string, number>>({});

  useEffect(() => {
    if (survey) setRatings(survey.ratings);
  }, [survey]);

  const submit = useMutation({
    mutationFn: () =>
      unwrap(api.POST("/api/v1/offerings/{offering_id}/exit-survey/responses", { params: { path: { offering_id: offeringId } }, body: { ratings } })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mySurveysKey });
      toast.success("Thank you. Your answers are counted, not shown against your name.");
      navigate("/student");
    },
    onError: toast.error,
  });

  if (surveys.isError) return <ErrorState error={surveys.error} onRetry={() => surveys.refetch()} />;
  if (surveys.isPending) return <Skeleton className="h-96" />;
  if (!survey)
    return (
      <Card>
        <EmptyState
          icon={<CheckCircle2 className="size-6" />}
          title="This survey isn't open"
          description="It may have closed, or it's for a class you aren't in."
          action={<ButtonLink to="/student">Back to home</ButtonLink>}
        />
      </Card>
    );
  const left = survey.outcomes.filter((o) => !ratings[o.id]).length;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Home", to: "/student" }, { label: "Course-exit survey" }]}
        title={`${survey.course_code} · ${survey.course_title}`}
        description={`${survey.faculty_name} would like to know how the course went for you. It takes about a minute.`}
      />
      <Callout tone="sky" icon={<ShieldCheck className="size-4" />} className="mb-5">
        Your faculty see how many students chose each answer, never who chose what. It doesn't affect your marks. You can change your
        answers until the survey closes.
      </Callout>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate();
        }}
      >
        {survey.outcomes.map((o, index) => (
          <Card key={o.id}>
            <fieldset>
              <legend className="text-[15px] font-semibold text-slate-900">
                <span className="mr-2 text-slate-400">{index + 1}.</span>After this course, I can: <span className="font-normal">{o.statement.replace(/\.$/, "").replace(/^./, (ch) => ch.toLowerCase())}.</span>
              </legend>
              <div className="mt-3 grid gap-2 sm:grid-cols-5">
                {SCALE.map((option) => {
                  const selected = ratings[o.id] === option.value;
                  return (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors focus-within:ring-4 focus-within:ring-brand-100 sm:flex-col sm:gap-1 sm:px-2 sm:py-3 sm:text-center sm:text-[13px] ${selected ? "border-brand-500 bg-brand-50 text-brand-800" : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}
                    >
                      <input
                        type="radio"
                        className="size-4 accent-brand-600 sm:sr-only"
                        name={`rating-${o.id}`}
                        value={option.value}
                        checked={selected}
                        onChange={() => setRatings((r) => ({ ...r, [o.id]: option.value }))}
                      />
                      {option.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </Card>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="lg" loading={submit.isPending} disabled={left > 0}>
            {survey.answered ? "Update my answers" : "Submit"}
          </Button>
          {left > 0 && (
            <p className="text-sm text-slate-500">
              {left} statement{left === 1 ? "" : "s"} left to answer.
            </p>
          )}
        </div>
      </form>
    </>
  );
}
