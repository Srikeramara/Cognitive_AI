/**
 * Course attainment for one class: how far each course outcome (CO) was attained across the semester's
 * tests, the end-semester exam and the course-exit survey; what that means for the programme outcomes;
 * and what was done about the gaps. This is the part of the course file an NBA / NAAC evaluator reads.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ClipboardList, FileDown, FileText, Info, MessageSquareText, Sigma, Target } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { api, saveBlob, unwrap } from "@/api/client";
import { Badge, Button, ButtonLink, Callout, Card, CardHeader, ErrorState, PageHeader, Skeleton, StatCard, useToast } from "@/components/ui";
import { ASSESSMENT_TYPE_LABEL, formatDate } from "@/lib/format";

import { ActionsCard } from "./ActionsCard";
import { attainmentKey, level, share, standing, useAttainment, type CoRow, type CourseAttainment } from "./api";
import { EndSemesterModal } from "./EndSemesterModal";
import { LevelValue, PartCell, StandingBadge, Strength } from "./parts";

type Audience = "faculty" | "admin";

export default function AttainmentPage({ audience = "faculty" }: { audience?: Audience }) {
  const { offeringId = "" } = useParams();
  const toast = useToast();
  const report = useAttainment(offeringId);
  const [downloading, setDownloading] = useState(false);
  const base = audience === "admin" ? "/admin/attainment" : "/faculty/attainment";

  const download = async () => {
    setDownloading(true);
    try {
      const { data, response } = await api.GET("/api/v1/offerings/{offering_id}/exports/attainment.csv", {
        params: { path: { offering_id: offeringId } },
        parseAs: "blob",
      });
      if (!response.ok || !data) throw new Error("Download failed.");
      saveBlob(data as Blob, response, "attainment.csv");
    } catch (e) {
      toast.error(e);
    } finally {
      setDownloading(false);
    }
  };

  if (report.isError) return <ErrorState error={report.error} onRetry={() => report.refetch()} />;
  if (!report.data) return <Skeleton className="h-96" />;
  const d = report.data;
  const ref = d.class_ref;
  const lowest = [...d.outcomes].filter((o) => o.final != null).sort((a, b) => (a.final ?? 0) - (b.final ?? 0))[0];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Attainment", to: base }, { label: `${ref.course_code} · Section ${ref.section}` }]}
        eyebrow={
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="brand">{ref.course_code}</Badge>
            <Badge tone="slate">Section {ref.section}</Badge>
            <Badge tone="slate">{ref.term_name}</Badge>
            {ref.programme_code && <Badge tone="slate">{ref.programme_code}</Badge>}
          </div>
        }
        title={`${ref.course_title}: attainment`}
        description={`${ref.faculty_name} · ${d.students} students. Recalculated from the marks every time you open it.`}
        actions={
          <>
            <Button variant="secondary" icon={<FileDown className="size-4" />} loading={downloading} onClick={download}>
              Download for Excel
            </Button>
            <ButtonLink to={`/print/classes/${offeringId}/course-file`} target="_blank" icon={<FileText className="size-4" />}>
              Course file
            </ButtonLink>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Course outcomes at target"
          value={d.outcomes_assessed ? `${d.outcomes_met} of ${d.outcomes_assessed}` : "–"}
          hint={`Target: level ${level(d.rules.target_level)} of 3${d.outcomes.length > d.outcomes_assessed ? ` · ${d.outcomes.length - d.outcomes_assessed} not assessed yet` : ""}`}
          icon={<Target className="size-5" />}
          tone={d.outcomes_assessed && d.outcomes_met === d.outcomes_assessed ? "teal" : "amber"}
        />
        <StatCard
          label="Lowest outcome"
          value={lowest ? `${lowest.code} at ${level(lowest.final)}` : "–"}
          hint={lowest ? lowest.statement : "No outcome has been assessed yet"}
          icon={<Sigma className="size-5" />}
          tone={lowest && standing(lowest.final, lowest.target) === "short" ? "rose" : "slate"}
        />
        <StatCard
          label="Actions recorded"
          value={d.actions.length ? `${d.actions.filter((a) => a.status === "done").length} done` : "None yet"}
          hint={
            d.actions.some((a) => a.status === "planned")
              ? `${d.actions.filter((a) => a.status === "planned").length} planned`
              : "What you did about a gap is the evidence evaluators ask for"
          }
          icon={<CheckCircle2 className="size-5" />}
          tone="violet"
        />
      </div>

      {d.provisional.length > 0 && (
        <Callout tone="amber" icon={<Info className="size-4" />} title="These figures are provisional" className="mt-4">
          <ul className="list-disc space-y-0.5 pl-4">
            {d.provisional.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </Callout>
      )}

      <div className="mt-5 space-y-5">
        <OutcomesCard d={d} />
        <GapsCard d={d} />
        <ActionsCard offeringId={offeringId} report={d} />
        <ProgrammeCard d={d} />
        <SourcesCard d={d} offeringId={offeringId} audience={audience} />
        <p className="text-xs leading-relaxed text-slate-500">
          <span className="font-semibold text-slate-600">How this is calculated.</span> {d.method} Your institute admin sets these
          rules.
        </p>
      </div>
    </>
  );
}

/* ---------- Course outcomes ---------- */

function OutcomesCard({ d }: { d: CourseAttainment }) {
  const tests = d.tests.filter((t) => t.counted && t.role === "internal");
  if (!d.outcomes.length)
    return (
      <Card>
        <CardHeader title="Course outcomes" />
        <p className="text-sm text-slate-500">
          This course has no course outcomes yet. Add them under{" "}
          <Link to={`/faculty/courses/${d.class_ref.course_id}?tab=outcomes`} className="font-semibold text-brand-700 hover:underline">
            the course's Outcomes tab
          </Link>
          .
        </p>
      </Card>
    );
  return (
    <Card padded={false}>
      <div className="p-5 pb-0">
        <CardHeader
          title="Course outcomes"
          description="Level 0 to 3. Under each level: the share of students who reached the target on that outcome's marks."
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[960px] text-sm" aria-label="Course outcome attainment">
          <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
            <tr>
              <th scope="col" className="px-5 py-2 text-left">Outcome</th>
              {tests.map((t) => (
                <th key={t.assessment_id} scope="col" className="px-2 py-2 text-right font-medium" title={t.title}>
                  {t.code}
                </th>
              ))}
              <th scope="col" className="px-3 py-2 text-right">Internal</th>
              <th scope="col" className="px-3 py-2 text-right">End-sem</th>
              <th scope="col" className="px-3 py-2 text-right">Direct</th>
              <th scope="col" className="px-3 py-2 text-right">Survey</th>
              <th scope="col" className="px-3 py-2 text-right">Final</th>
              <th scope="col" className="px-5 py-2 text-left">Against target</th>
            </tr>
          </thead>
          <tbody>
            {d.outcomes.map((o) => {
              const byTest = new Map(o.tests.map((t) => [t.assessment_id, t]));
              return (
                <tr key={o.outcome_id} className="border-t border-slate-100 align-top">
                  <th scope="row" className="min-w-[16rem] max-w-xs px-5 py-3 text-left font-normal">
                    <span className="font-semibold text-slate-900">{o.code}</span>
                    <span className="ml-2 text-[11px] font-medium text-slate-500">BTL-{o.bloom_level}</span>
                    <span className="mt-0.5 block text-[13px] text-slate-600">{o.statement}</span>
                  </th>
                  {tests.map((t) => {
                    const cell = byTest.get(t.assessment_id);
                    return (
                      <td key={t.assessment_id} className="px-2 py-3 text-right text-[13px] text-slate-600 tabular-nums" title={cell ? `Level ${cell.level}, ${cell.students} students` : "Not assessed in this test"}>
                        {cell ? share(cell.attained_pct) : "–"}
                      </td>
                    );
                  })}
                  <td className="px-3 py-3 text-right"><PartCell part={o.internal} /></td>
                  <td className="px-3 py-3 text-right"><PartCell part={o.end_semester} /></td>
                  <td className="px-3 py-3 text-right"><LevelValue value={o.direct} target={o.target} /></td>
                  <td className="px-3 py-3 text-right"><PartCell part={o.survey} unit="agree" /></td>
                  <td className="px-3 py-3 text-right"><LevelValue value={o.final} target={o.target} bold /></td>
                  <td className="px-5 py-3"><StandingBadge value={o.final} target={o.target} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------- Gaps: what the tests showed about each outcome below target ---------- */

function GapsCard({ d }: { d: CourseAttainment }) {
  const below = d.outcomes.filter((o) => o.met === false);
  if (!below.length) return null;
  return (
    <Card>
      <CardHeader
        title="Outcomes below target: what the tests showed"
        description="The mistakes several students shared on these outcomes, from each test's analysis. Use them to decide the action, then record it below."
      />
      <ul className="space-y-3">
        {below.map((o) => (
          <Gap key={o.outcome_id} o={o} />
        ))}
      </ul>
    </Card>
  );
}

function Gap({ o }: { o: CoRow }) {
  const trend = o.tests.length > 1 ? `${o.tests.map((t) => `${t.code} ${share(t.attained_pct)}`).join(" → ")}` : null;
  return (
    <li className="rounded-xl border border-slate-200 p-3.5">
      <p className="text-sm font-semibold text-slate-900">
        {o.code} is at {level(o.final)}, {level(Math.round((o.target - (o.final ?? 0)) * 100) / 100)} below the target of {level(o.target)}
      </p>
      <p className="mt-0.5 text-[13px] text-slate-600">{o.statement}</p>
      {trend && <p className="mt-1.5 text-xs text-slate-500">Students attaining, test by test: {trend}</p>}
      {o.evidence.length ? (
        <ul className="mt-2 space-y-1.5 text-[13px] text-slate-700">
          {o.evidence.map((e) => (
            <li key={`${e.assessment_code}-${e.finding}`} className="flex gap-2">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden />
              <span>
                <span className="font-medium">{e.finding}</span>: {e.students} students in {e.assessment_code}
                {e.questions ? ` (${e.questions})` : ""}.{e.suggestion ? <span className="text-slate-500"> Suggested: {e.suggestion}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[13px] text-slate-500">
          No mistake was shared widely enough to name. Open the tests' class reports to see which questions on this outcome lost the most
          marks.
        </p>
      )}
    </li>
  );
}

/* ---------- Programme outcomes ---------- */

function ProgrammeCard({ d }: { d: CourseAttainment }) {
  if (!d.class_ref.programme_id) return null;
  return (
    <Card padded={false}>
      <div className="p-5 pb-0">
        <CardHeader
          title={`Programme outcomes (${d.class_ref.programme_code})`}
          description="What this course contributes to each programme outcome: the mean of its mapped COs, weighted by mapping strength (1 low, 2 medium, 3 high)."
        />
      </div>
      {d.programme_outcomes.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Programme outcome attainment from this course">
            <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
              <tr>
                <th scope="col" className="px-5 py-2">Programme outcome</th>
                <th scope="col" className="px-3 py-2">Mapped course outcomes</th>
                <th scope="col" className="px-5 py-2 text-right">From this course</th>
              </tr>
            </thead>
            <tbody>
              {d.programme_outcomes.map((po) => (
                <tr key={po.outcome_id} className="border-t border-slate-100">
                  <th scope="row" className="px-5 py-2.5 text-left font-normal">
                    <span className="font-semibold text-slate-900">{po.code}</span>
                    <span className="ml-2 text-slate-600">{po.title}</span>
                  </th>
                  <td className="px-3 py-2.5 text-[13px] text-slate-600">
                    {po.mapped.length
                      ? po.mapped.map((m, i) => (
                          <span key={m.code}>
                            {i > 0 && ", "}
                            {m.code} (<Strength value={m.strength} />)
                          </span>
                        ))
                      : "Not mapped from this course"}
                  </td>
                  <td className="px-5 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{level(po.attainment)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="px-5 pb-5 text-sm text-slate-500">This programme has no programme outcomes yet. Your admin adds them under Programmes &amp; terms.</p>
      )}
    </Card>
  );
}

/* ---------- Where the figures come from: tests, end-semester marks, the exit survey ---------- */

function SourcesCard({ d, offeringId, audience }: { d: CourseAttainment; offeringId: string; audience: Audience }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [entering, setEntering] = useState(false);
  const survey = useMutation({
    mutationFn: (open: boolean) =>
      unwrap(
        open
          ? api.POST("/api/v1/offerings/{offering_id}/exit-survey/open", { params: { path: { offering_id: offeringId } } })
          : api.POST("/api/v1/offerings/{offering_id}/exit-survey/close", { params: { path: { offering_id: offeringId } } }),
      ),
    onSuccess: (s) => {
      void qc.invalidateQueries({ queryKey: attainmentKey(offeringId) });
      toast.success(s.state === "open" ? "Survey opened. Students see it on their home page." : "Survey closed.");
    },
    onError: toast.error,
  });
  const end = d.end_semester;
  const s = d.survey;

  return (
    <Card>
      <CardHeader title="Where these figures come from" description="Three sources. The page says above when one is still missing." />
      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 p-3.5 text-[13px] text-slate-600">
          <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ClipboardList className="size-4 text-brand-600" aria-hidden /> Tests this semester
          </h3>
          {d.tests.length ? (
            <ul className="space-y-1.5">
              {d.tests.map((t) => (
                <li key={t.assessment_id} className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    {audience === "faculty" ? (
                      <Link to={`/faculty/assessments/${t.assessment_id}`} className="font-semibold text-brand-700 hover:underline">
                        {t.code}
                      </Link>
                    ) : (
                      <span className="font-semibold text-slate-800">{t.code}</span>
                    )}
                    <span className="ml-1.5 text-xs text-slate-500">
                      {ASSESSMENT_TYPE_LABEL[t.assessment_type] ?? t.assessment_type}
                      {t.held_on ? ` · ${formatDate(t.held_on)}` : ""}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {t.counted
                        ? `${t.students_sat} sat · average ${share(t.average_pct)}${t.pending_marking ? ` · ${t.pending_marking} to mark` : ""}`
                        : t.reason}
                    </span>
                  </span>
                  <Badge tone={t.counted ? (t.role === "end_semester" ? "violet" : "green") : "slate"}>
                    {t.counted ? (t.role === "end_semester" ? "End-sem" : "Counted") : "Not yet"}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p>No tests yet for this class.</p>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 p-3.5 text-[13px] text-slate-600">
          <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FileText className="size-4 text-brand-600" aria-hidden /> End-semester exam
          </h3>
          {end.source === "question_wise" ? (
            <p>
              From the end-semester paper entered question-wise: {end.entered} students, average {share(end.average_pct)}. Each outcome gets
              its own figure.
            </p>
          ) : end.source === "totals" ? (
            <p>
              University totals entered for {end.entered} of {d.students} students, out of {level(end.max_marks)}; average{" "}
              {share(end.average_pct)}. Totals aren't question-wise, so the same level applies to every outcome.
            </p>
          ) : (
            <p>
              Not entered yet. When the university results arrive, enter each student's total. If you set your own end-semester paper,
              create it as a paper test of type End-semester instead and you get outcome-wise figures.
            </p>
          )}
          {end.source !== "question_wise" && (
            <Button size="sm" variant={end.source === "none" ? "primary" : "secondary"} className="mt-2" onClick={() => setEntering(true)}>
              {end.source === "none" ? "Enter end-semester marks" : "Edit end-semester marks"}
            </Button>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 p-3.5 text-[13px] text-slate-600">
          <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <MessageSquareText className="size-4 text-brand-600" aria-hidden /> Course-exit survey
          </h3>
          <p>
            {s.state === "not_opened"
              ? "Students rate each outcome from Strongly disagree to Strongly agree (“After this course I can…”). Open it in the last week of teaching."
              : `${s.responses} of ${d.students} students have answered${s.state === "open" ? "; the survey is open" : "; the survey is closed"}.`}
            {s.state !== "not_opened" && s.responses < s.needed ? ` Results appear from ${s.needed} responses, so no one can be singled out.` : ""}
          </p>
          <p className="mt-1 text-xs text-slate-500">You see counts only, never who answered what.</p>
          <Button
            size="sm"
            variant={s.state === "open" ? "secondary" : s.state === "not_opened" ? "primary" : "secondary"}
            className="mt-2"
            loading={survey.isPending}
            onClick={() => survey.mutate(s.state !== "open")}
          >
            {s.state === "open" ? "Close the survey" : s.state === "closed" ? "Reopen the survey" : "Open the survey"}
          </Button>
        </section>
      </div>
      {entering && <EndSemesterModal offeringId={offeringId} onClose={() => setEntering(false)} />}
    </Card>
  );
}
