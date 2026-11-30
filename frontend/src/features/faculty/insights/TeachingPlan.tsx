/** Engine v2 class report: teaching moves with the students in each, test quality, and talk-to-first. */
import { useMutation, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { AlertTriangle, ChevronDown, MessageCircle, Scale, Sparkles, Users } from "lucide-react";
import { Link } from "react-router-dom";

import { api, ApiError, unwrap } from "@/api/client";
import { Badge, Button, Card, CardHeader, Skeleton, useToast } from "@/components/ui";
import { CAUSES, fmtMarks, questions, type MarksImpact as Impact } from "@/features/analysis/model";
import { AiPreviewPanel, MarksImpact } from "@/features/analysis/parts";
import { pct } from "@/lib/format";
import { ITEM_FLAG_LABEL } from "@/lib/patterns";
import { qLabel, type QuestionLabels } from "@/lib/numbering";

interface Move {
  code: string;
  title: string;
  detail: string;
  action: string;
  students: number;
  student_ids?: string[];
  marks: number;
  items: number[];
}
interface Group {
  tag: string;
  students: { student_id: string; attempt_id: string; hits: number; exposures: number }[];
  student_count: number;
  items: number[];
  topics: string[];
  marks: number;
  source?: "options" | "marking";
}
interface Quality {
  kr20: number | null;
  sem_marks: number | null;
  speededness: number | null;
  low_effort_share: number | null;
  capture_coverage: number | null;
  items_needing_review: number;
  items: { number: number; topic: string; flags: string[]; point_biserial: number | null; difficulty_mismatch: string | null; nonfunctional_distractors: string[]; suggested_expected_seconds: number | null; expected_seconds: number }[];
}
interface Report {
  question_labels?: QuestionLabels;
  students: number;
  max_marks: number;
  teaching_moves: Move[];
  groups: Group[];
  talk_to_first: { student_id: string; attempt_id: string; reasons: string[] }[];
  impact: Record<string, number>;
  quality: Quality;
  pwd: { students: number; time_trouble_rate: number | null; others_time_trouble_rate: number | null };
}

export const reportKey = (assessmentId: string) => ["assessment-report", assessmentId] as const;

export function useAssessmentReport(assessmentId: string | undefined) {
  return useQuery({
    queryKey: reportKey(assessmentId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/report", { params: { path: { assessment_id: assessmentId! } } })),
    enabled: !!assessmentId,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });
}

function useClassAiPreview(assessmentId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["ai-preview", "assessment", assessmentId],
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/ai-preview", { params: { path: { assessment_id: assessmentId! } } })),
    enabled: !!assessmentId && enabled,
  });
}

const MOVE_TONE: Record<string, "violet" | "rose" | "amber" | "sky" | "slate" | "teal"> = {
  RETEACH_MISCONCEPTION: "violet",
  WRITTEN_ERROR: "violet",
  RETEACH_PREREQUISITE: "rose",
  RETEACH_TOPIC: "rose",
  PAPER_TOO_LONG: "amber",
  CHECKING_ROUTINE: "amber",
  APPLICATION_PRACTICE: "sky",
  ANSWER_CHANGES: "amber",
  REVIEW_ITEM: "slate",
  LOW_EFFORT: "slate",
};

export function TeachingPlan({ assessmentId }: { assessmentId: string }) {
  const report = useAssessmentReport(assessmentId);
  const ai = useClassAiPreview(assessmentId, !!report.data);
  if (report.isLoading) return <Skeleton className="mt-5 h-64" />;
  if (!report.data) return null;
  const r = report.data.report as unknown as Report;
  const people = report.data.students;
  const name = (id: string) => people[id]?.full_name ?? "Student";
  const attemptOf = new Map<string, string>();
  r.groups.forEach((g) => g.students.forEach((s) => attemptOf.set(s.student_id, s.attempt_id)));
  r.talk_to_first.forEach((t) => attemptOf.set(t.student_id, t.attempt_id));

  const lost = Object.values(r.impact).reduce((s, v) => s + v, 0);
  const impact: Impact = {
    total_lost: lost,
    recoverable: Object.entries(r.impact).reduce((s, [k, v]) => s + (CAUSES[k]?.recoverable ? v : 0), 0),
    causes: Object.entries(r.impact)
      .map(([cause, marks]) => ({ cause, marks, items: [] }))
      .sort((x, y) => y.marks - x.marks),
  };

  return (
    <>
      <Card className="mt-5">
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <Sparkles className="size-4 text-brand-600" aria-hidden />
              Teaching plan
            </span>
          }
          description="What to do in your next lecture, ranked by marks at stake. Every move names the students and the questions behind it."
        />
        {r.teaching_moves.length ? (
          <ol className="space-y-3">
            {r.teaching_moves.map((m, i) => (
              <li key={`${m.code}-${m.title}`} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3.5">
                <div className="flex gap-3">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-white text-xs font-bold text-brand-700 ring-1 ring-brand-100">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900">{m.title}</p>
                      <Badge tone={MOVE_TONE[m.code] ?? "slate"}>{m.students} student{m.students === 1 ? "" : "s"}</Badge>
                      {m.marks > 0 && <span className="text-xs font-semibold text-slate-600">{fmtMarks(m.marks)} marks</span>}
                    </div>
                    <p className="mt-1 text-[13px] text-slate-600">{m.detail}</p>
                    <p className="mt-1 text-[13px] font-medium text-brand-800">{m.action}</p>
                    {!!m.student_ids?.length && (
                      <details className="group mt-2">
                        <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700">
                          <ChevronDown className="size-3.5 transition group-open:rotate-180" aria-hidden />
                          Who
                        </summary>
                        <ul className="mt-2 flex flex-wrap gap-1.5">
                          {m.student_ids.map((id) => (
                            <li key={id}>
                              <StudentChip id={id} name={name(id)} attemptId={attemptOf.get(id)} />
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-slate-500">No class-wide move clears the evidence bar. Use the individual insights below.</p>
        )}
      </Card>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Where the class lost marks" description="All lost marks, each given one cause. Quick wins don't need new teaching." />
          <MarksImpact impact={impact} audience="faculty" />
        </Card>
        <QualityCard q={r.quality} pwd={r.pwd} maxMarks={r.max_marks} labels={r.question_labels} />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Users className="size-4 text-violet-600" aria-hidden />
                Re-teach groups
              </span>
            }
            description="Students who chose the same tempting wrong option, or made the same mistake in written answers, again and again. Teach them together."
          />
          {r.groups.length ? (
            <ul className="space-y-3">
              {r.groups.map((g) => (
                <li key={g.tag} className="rounded-xl border border-violet-100 bg-violet-50/40 p-3.5">
                  <p className="text-sm font-semibold text-violet-900">
                    “{g.tag}”
                    {g.source === "marking" && <span className="ml-2 text-[11px] font-medium text-violet-700">from your marking</span>}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {g.topics.join(", ")} · {questions(g.items, 8, r.question_labels)} · {fmtMarks(g.marks)} marks
                  </p>
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {g.students.map((s) => (
                      <li key={s.student_id}>
                        <StudentChip id={s.student_id} name={name(s.student_id)} attemptId={s.attempt_id} hint={`${s.hits}/${s.exposures}`} />
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No shared misconception in this class.</p>
          )}
        </Card>
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <MessageCircle className="size-4 text-amber-600" aria-hidden />
                Talk to first
              </span>
            }
            description="Before you read their marks: something in how they took the test needs a conversation."
          />
          {r.talk_to_first.length ? (
            <ul className="divide-y divide-slate-100">
              {r.talk_to_first.map((t) => (
                <li key={t.student_id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <Link to={`/faculty/attempts/${t.attempt_id}`} className="text-sm font-semibold text-brand-700 hover:underline">
                    {name(t.student_id)}
                  </Link>
                  <span className="text-xs text-slate-600">{t.reasons.join(" · ")}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No one. Everyone's attempt looks like genuine effort.</p>
          )}
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="AI class briefing" description="Optional. The plan above is already complete without it. This is exactly what the model sees." />
        {ai.isLoading ? <Skeleton className="h-24" /> : <AiPreviewPanel preview={ai.data} />}
        {ai.data?.enabled && <AiBriefing assessmentId={assessmentId} />}
      </Card>
    </>
  );
}

function StudentChip({ id, name, attemptId, hint }: { id: string; name: string; attemptId?: string; hint?: string }) {
  const body = (
    <>
      {name}
      {hint && <span className="ml-1 font-normal text-slate-500">{hint}</span>}
    </>
  );
  const cls = "inline-flex items-center rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-800 ring-1 ring-slate-200";
  return attemptId ? (
    <Link to={`/faculty/attempts/${attemptId}`} className={clsx(cls, "hover:ring-brand-300")} data-student={id}>
      {body}
    </Link>
  ) : (
    <span className={cls} data-student={id}>{body}</span>
  );
}

function QualityCard({ q, pwd, maxMarks, labels }: { q: Quality; pwd: Report["pwd"]; maxMarks: number; labels?: QuestionLabels }) {
  const kr = q.kr20;
  const reliability = kr === null ? "Not enough data" : kr >= 0.8 ? "Good" : kr >= 0.7 ? "Acceptable" : kr >= 0.5 ? "Weak" : "Poor";
  const flagged = q.items.filter((i) => i.flags.length || i.difficulty_mismatch || i.nonfunctional_distractors.length || i.suggested_expected_seconds);
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Scale className="size-4 text-teal-600" aria-hidden />
            Is this test fair and reliable?
          </span>
        }
        description="Check the paper before you judge the students."
      />
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <QStat k="Reliability (KR-20)" v={kr === null ? "—" : kr.toFixed(2)} hint={reliability} bad={kr !== null && kr < 0.7} />
        <QStat k="Marks are ± " v={q.sem_marks === null ? "—" : fmtMarks(Math.round(q.sem_marks * 10) / 10)} hint={`of ${fmtMarks(maxMarks)} (1 SEM)`} />
        <QStat k="Ran out of time" v={pct(q.speededness)} hint={q.speededness !== null && q.speededness > 0.2 ? "paper too long" : "of students"} bad={(q.speededness ?? 0) > 0.2} />
        <QStat k="Low-effort attempts" v={pct(q.low_effort_share)} hint="excluded from diagnosis" bad={(q.low_effort_share ?? 0) > 0.1} />
        <QStat k="Timing captured" v={pct(q.capture_coverage)} hint="students consented" />
        <QStat k="PwD time trouble" v={pwd.students ? pct(pwd.time_trouble_rate) : "—"} hint={pwd.students ? `vs ${pct(pwd.others_time_trouble_rate)} others` : "no PwD students"} bad={!!pwd.students && (pwd.time_trouble_rate ?? 0) > (pwd.others_time_trouble_rate ?? 0) + 0.15} />
      </dl>
      {flagged.length > 0 && (
        <details className="group mt-3">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-800">
            <AlertTriangle className="size-3.5 text-amber-600" aria-hidden />
            {q.items_needing_review ? `${q.items_needing_review} to review, ` : ""}
            {flagged.length} question{flagged.length === 1 ? "" : "s"} with suggestions
            <ChevronDown className="size-3.5 transition group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="mt-2 space-y-1 text-xs text-slate-700">
            {flagged.map((i) => (
              <li key={i.number}>
                <span className="font-semibold">{qLabel(i.number, labels)}</span> · {i.topic}:{" "}
                {[
                  ...i.flags.map((f) => ITEM_FLAG_LABEL[f]?.label ?? f.replaceAll("_", " ")),
                  i.difficulty_mismatch,
                  i.nonfunctional_distractors.length ? `${i.nonfunctional_distractors.length} option(s) nobody picks` : null,
                  i.suggested_expected_seconds ? `expected time ${i.expected_seconds}s → ${i.suggested_expected_seconds}s` : null,
                ]
                  .filter(Boolean)
                  .join("; ")}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function QStat({ k, v, hint, bad }: { k: string; v: string; hint?: string; bad?: boolean }) {
  return (
    <div className={clsx("rounded-xl px-3 py-2", bad ? "bg-amber-50" : "bg-slate-50")}>
      <dt className="text-[11px] font-medium text-slate-500">{k}</dt>
      <dd className={clsx("text-base font-bold", bad ? "text-amber-800" : "text-slate-900")}>{v}</dd>
      {hint && <dd className="text-[11px] text-slate-500">{hint}</dd>}
    </div>
  );
}

/** Faculty asks for the class briefing worded by the AI model (one call per assessment, then cached). */
function AiBriefing({ assessmentId }: { assessmentId: string }) {
  const toast = useToast();
  const briefing = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/assessments/{assessment_id}/ai-briefing", { params: { path: { assessment_id: assessmentId } } })),
    onError: toast.error,
  });
  const b = briefing.data;
  return (
    <div className="mt-4 border-t border-slate-100 pt-4">
      {!b ? (
        <Button size="sm" variant="secondary" icon={<Sparkles className="size-4" />} loading={briefing.isPending} onClick={() => briefing.mutate()}>
          Write the briefing with AI
        </Button>
      ) : b.available ? (
        <div className="text-[13px] text-slate-800" aria-label="AI briefing">
          <p className="leading-relaxed">{b.briefing}</p>
          {(b.plan ?? []).length > 0 && (
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              {(b.plan ?? []).map((step) => (
                <li key={step.move}>{step.text}</li>
              ))}
            </ol>
          )}
          <p className="mt-2 text-xs text-slate-500">{b.note}</p>
        </div>
      ) : (
        <p className="text-xs text-slate-500">{b.note}</p>
      )}
    </div>
  );
}
