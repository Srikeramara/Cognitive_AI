import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCheck, CheckCircle2, Pencil, Rocket, XCircle } from "lucide-react";
import { useState, type ReactNode } from "react";

import { api, unwrap } from "@/api/client";
import { Button, Callout, Card, CardHeader, ConfirmDialog, useToast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { qk } from "@/lib/queries";

import { ak, useBlueprint, useQuestions, type AssessmentDetail, type CourseDetail, type Offering, type Question } from "./api";
import { AssessmentSummary, ReadOnlyPaper } from "./AssessmentSummary";
import { useApproveAll } from "./BuilderQuestions";

/** Step 3: check everything, fix blockers inline, publish. */
export function BuilderReview({
  detail,
  offering,
  course,
  courseId,
  goTo,
}: {
  detail: AssessmentDetail;
  offering?: Offering;
  course?: CourseDetail;
  courseId: string;
  goTo: (step: number) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const bank = useQuestions(courseId);
  const blueprint = useBlueprint(detail.id);
  const approve = useApproveAll(courseId);
  const [confirm, setConfirm] = useState(false);
  const byId = new Map((bank.data ?? []).map((q) => [q.id, q]));
  const unapproved = detail.items.map((i) => byId.get(i.question_id)).filter((q): q is Question => !!q && q.status !== "approved");

  const blockers: { text: string; fix: ReactNode }[] = [];
  if (!detail.items.length)
    blockers.push({ text: "Add at least one question.", fix: <Button size="sm" variant="secondary" onClick={() => goTo(1)}>Add questions</Button> });
  if (unapproved.length)
    blockers.push({
      text: `${unapproved.length} question${unapproved.length === 1 ? " is" : "s are"} not approved.`,
      fix: (
        <Button size="sm" variant="success" icon={<CheckCheck className="size-4" />} loading={approve.busy} onClick={() => approve.run(unapproved)}>
          Approve all
        </Button>
      ),
    });
  if (detail.delivery !== "paper" && (!detail.opens_at || !detail.closes_at))
    blockers.push({ text: "Set when the assessment opens and closes.", fix: <Button size="sm" variant="secondary" onClick={() => goTo(0)}>Set window</Button> });
  const closesInPast = detail.closes_at && new Date(detail.closes_at).getTime() < Date.now();
  // Ignore the blueprint's own approval warning; it's a blocker above with a fix button.
  const warnings = (blueprint.data?.warnings ?? []).filter((w) => !/not yet approved|before publishing/.test(w));

  const publish = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/assessments/{assessment_id}/publish", { params: { path: { assessment_id: detail.id } } })),
    onSuccess: async (a) => {
      setConfirm(false);
      await qc.invalidateQueries({ queryKey: qk.assessment(a.id) });
      void qc.invalidateQueries({ queryKey: qk.assessments(a.offering_id) });
      void qc.invalidateQueries({ queryKey: ak.blueprint(a.id) });
      toast.success(`${a.short_code ?? a.title} is published. Students can start it from ${formatDateTime(a.opens_at)}.`);
    },
    onError: (e) => {
      setConfirm(false);
      toast.error(e);
    },
  });

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
        <Card>
          <CardHeader
            title="Summary"
            action={
              <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => goTo(0)}>
                Edit details
              </Button>
            }
          />
          <AssessmentSummary a={detail} offering={offering} />
        </Card>
        <ReadOnlyPaper a={detail} course={course} bank={bank.data} />
      </div>
      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        <Card>
          <CardHeader title="Ready to publish?" />
          <div className="space-y-3">
            {blockers.length ? (
              <ul className="space-y-2" aria-label="Must fix before publishing">
                {blockers.map((b) => (
                  <li key={b.text} className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
                    <p className="flex items-start gap-2">
                      <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                      {b.text}
                    </p>
                    <div className="mt-2 pl-6">{b.fix}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <Callout tone="green" icon={<CheckCircle2 className="size-4" />}>
                Everything needed to publish is in place.
              </Callout>
            )}
            {closesInPast && (
              <Callout tone="amber" icon={<AlertTriangle className="size-4" />}>
                The closing time has already passed, so students won't be able to start it. Update the window first.
              </Callout>
            )}
            {warnings.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-semibold text-slate-700">Blueprint notes (won't block publishing)</p>
                <ul className="space-y-1.5" aria-label="Blueprint warnings">
                  {warnings.map((w) => (
                    <li key={w} className="flex items-start gap-2 text-[13px] text-amber-900">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" aria-hidden />
                      {w}
                    </li>
                  ))}
                </ul>
                <Button size="sm" variant="ghost" className="mt-1 -ml-2" onClick={() => goTo(1)}>
                  Adjust questions
                </Button>
              </div>
            )}
            <Button
              className="w-full"
              size="lg"
              icon={<Rocket className="size-4" />}
              disabled={blockers.length > 0}
              onClick={() => setConfirm(true)}
            >
              Publish
            </Button>
          </div>
        </Card>
      </aside>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => publish.mutate()}
        loading={publish.isPending}
        title={`Publish ${detail.short_code ?? detail.title}?`}
        confirmLabel="Publish"
        message={
          <>
            <p>
              Students{offering ? ` of ${offering.course_code} Section ${offering.section}` : ""} will see it and can start between{" "}
              <strong>{formatDateTime(detail.opens_at)}</strong> and <strong>{formatDateTime(detail.closes_at)}</strong>.
            </p>
            <p className="mt-2">The paper is frozen once published: questions, marks and settings can't be changed.</p>
          </>
        }
      />
    </div>
  );
}
