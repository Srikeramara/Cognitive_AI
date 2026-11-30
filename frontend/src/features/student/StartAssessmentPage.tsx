import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Ban, Check, Clock, LockKeyhole, PlayCircle, RotateCcw, ShieldCheck, Wifi } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { api, unwrap } from "@/api/client";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, ErrorState, PageHeader, Spinner, useToast } from "@/components/ui";
import { ASSESSMENT_TYPE_LABEL, formatDate, formatDateTime, hoursMinutes } from "@/lib/format";
import { qk } from "@/lib/queries";
import { useMyAssessments } from "./hooks";

const RECORDED = [
  ["Time on each question", "Shows where questions felt harder than expected."],
  ["Moving between questions and revisits", "Shows how you managed your time."],
  ["Answer changes", "Changing an answer isn't bad. It often means careful checking."],
  ["Your confidence rating (optional)", "Helps separate lucky guesses from misconceptions."],
  ["How written answers were entered", "How many characters were typed, pasted or deleted, never what you typed. Your faculty can see if an answer was pasted in."],
];
const NEVER = ["Webcam, microphone or screen", "Your keystrokes or text, browsing, or anything outside this test"];

export default function StartAssessmentPage() {
  const { assessmentId = "" } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [consent, setConsent] = useState<boolean | null>(null);
  const mine = useMyAssessments();
  const notice = useQuery({
    queryKey: ["notice", "assessment_interaction_capture"],
    queryFn: () =>
      unwrap(api.GET("/api/v1/privacy/notices/{purpose}", { params: { path: { purpose: "assessment_interaction_capture" } } })),
  });
  const start = useMutation({
    mutationFn: (capture: boolean) =>
      unwrap(
        api.POST("/api/v1/assessments/{assessment_id}/attempts", {
          params: { path: { assessment_id: assessmentId } },
          body: { interaction_capture_consent: capture },
        }),
      ),
    onSuccess: (paper) => {
      void queryClient.invalidateQueries({ queryKey: qk.myAssessments });
      navigate(`/student/attempts/${paper.attempt_id}`);
    },
    onError: toast.error,
  });

  if (mine.isPending) return <Spinner />;
  if (mine.isError) return <ErrorState error={mine.error} onRetry={() => mine.refetch()} />;
  const a = mine.data.find((x) => x.assessment_id === assessmentId);
  if (!a)
    return <EmptyState title="This test isn't available" description="It may have closed or not be assigned to you." />;

  const resuming = a.latest_attempt_status === "in_progress";
  if (!a.can_start) {
    return (
      <>
        <PageHeader title={a.title} breadcrumbs={[{ label: "Tests", to: "/student/assessments" }, { label: a.title }]} />
        <Card>
          <EmptyState
            icon={<Clock className="size-6" />}
            title={a.status === "published" ? "This test isn't open right now" : "This test has closed"}
            description={a.opens_at ? `Window: ${formatDateTime(a.opens_at)} to ${formatDateTime(a.closes_at)}` : undefined}
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Tests", to: "/student/assessments" }, { label: a.title }]}
        eyebrow={<Badge tone="brand">{a.course_code} · {ASSESSMENT_TYPE_LABEL[a.assessment_type]}</Badge>}
        title={resuming ? `Resume ${a.title}` : `Before you begin: ${a.title}`}
        description={resuming ? "Your answers so far are saved. The timer kept running while you were away." : "Take a breath. Read this once, then start when you're ready."}
      />

      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="space-y-5">
          <Card>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xl font-bold">{hoursMinutes(a.duration_minutes)}</p><p className="text-xs text-slate-500">Duration</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xl font-bold">{a.attempts_used}/{a.max_attempts}</p><p className="text-xs text-slate-500">Attempts used</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xl font-bold">{formatDate(a.closes_at).split(" ").slice(0, 2).join(" ")}</p><p className="text-xs text-slate-500">Closes</p></div>
            </div>
            <ul className="mt-4 space-y-2 text-sm text-slate-600">
              <li className="flex gap-2"><Wifi className="size-4 shrink-0 text-brand-500" />Answers save automatically. If your connection drops, keep going; we'll retry.</li>
              <li className="flex gap-2"><RotateCcw className="size-4 shrink-0 text-brand-500" />If the page closes, come back and press Resume. The timer keeps running.</li>
              <li className="flex gap-2"><Clock className="size-4 shrink-0 text-brand-500" />When time is up, your answers are submitted automatically.</li>
              <li className="flex gap-2"><LockKeyhole className="size-4 shrink-0 text-brand-500" />You stay signed in for the whole test, even if you work on rough paper for a long time without touching the screen.</li>
            </ul>
          </Card>

          {!resuming && (
            <Card>
              <CardHeader title="Can we record how you work through the test?" description="Your choice. Your marks are the same either way." />
              <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Interaction capture consent">
                {[
                  { value: true, title: "Yes, record it", body: "You get personal feedback on pace, revisits and confidence." },
                  { value: false, title: "No, just my answers", body: "You still get marks and topic feedback, but no pace insights." },
                ].map((o) => (
                  <button
                    key={String(o.value)}
                    type="button"
                    role="radio"
                    aria-checked={consent === o.value}
                    onClick={() => setConsent(o.value)}
                    className={clsx(
                      "rounded-xl border-2 p-4 text-left transition",
                      consent === o.value ? "border-brand-500 bg-brand-50" : "border-slate-200 hover:border-brand-200",
                    )}
                  >
                    <span className="flex items-center justify-between font-semibold text-slate-900">
                      {o.title}
                      {consent === o.value && <Check className="size-4 text-brand-600" />}
                    </span>
                    <span className="mt-1 block text-[13px] text-slate-500">{o.body}</span>
                  </button>
                ))}
              </div>
              {notice.data && (
                <details className="mt-4 text-[13px] text-slate-600">
                  <summary className="cursor-pointer font-semibold text-brand-700">Read the full consent notice (v{notice.data.version})</summary>
                  <p className="mt-2 leading-relaxed">{notice.data.body}</p>
                </details>
              )}
            </Card>
          )}

          <Button
            size="lg"
            className="w-full sm:w-auto"
            disabled={!resuming && consent === null}
            loading={start.isPending}
            onClick={() => start.mutate(resuming ? true : consent!)}
            icon={<PlayCircle className="size-5" />}
          >
            {resuming ? "Resume test" : consent === null ? "Choose an option above to start" : "Start test"}
          </Button>
        </div>

        <Card className="h-fit">
          <CardHeader title="What Pathwise records" description="Under India's DPDP Act, 2023, you can withdraw consent any time." />
          <ul className="space-y-3">
            {RECORDED.map(([t, d]) => (
              <li key={t} className="flex gap-3 text-sm">
                <Check className="mt-0.5 size-4 shrink-0 text-teal-600" />
                <span><b className="font-semibold text-slate-800">{t}</b><br /><span className="text-slate-500">{d}</span></span>
              </li>
            ))}
            {NEVER.map((t) => (
              <li key={t} className="flex gap-3 text-sm text-slate-500">
                <Ban className="mt-0.5 size-4 shrink-0 text-slate-400" />
                Never: {t}
              </li>
            ))}
          </ul>
          <Callout tone="green" icon={<ShieldCheck className="size-4" />} className="mt-4">
            Recorded behaviour never changes your marks. It's used for your feedback, and so your faculty can see whether written answers
            were written in the exam box.
          </Callout>
        </Card>
      </div>
    </>
  );
}
