/**
 * The assessment and attainment part of the course file, printed on A4 (or saved as PDF): syllabus, course
 * outcomes, the CO-PO matrix, the tests held, CO and PO attainment with the method, and the actions taken.
 * It carries class figures only, never a student's name or marks.
 */
import { ArrowLeft, Printer } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { useUser } from "@/auth/AuthProvider";
import { Button, ErrorState, Spinner } from "@/components/ui";
import { ASSESSMENT_TYPE_LABEL, BLOOM_LABEL, formatDate, ROMAN } from "@/lib/format";
import { useCourse } from "@/lib/queries";

import { level, share, STANDING_LABEL, standing, useAttainment, type Part } from "./api";

const cell = "border border-black px-1.5 py-1 align-top";
const head = `${cell} bg-slate-100 text-left font-semibold print:bg-transparent`;

function part(p: Part | null | undefined): string {
  return p ? `${p.level} (${share(p.attained_pct)})` : "–";
}

export default function CourseFilePage() {
  const { offeringId = "" } = useParams();
  const user = useUser();
  const report = useAttainment(offeringId);
  const course = useCourse(report.data?.class_ref.course_id);
  const back = `${user.role === "admin" ? "/admin" : "/faculty"}/attainment/${offeringId}`;

  if (report.isError || course.isError)
    return (
      <div className="p-8">
        <ErrorState error={report.error ?? course.error} onRetry={() => void report.refetch()} />
      </div>
    );
  if (!report.data || !course.data) return <Spinner label="Preparing the course file…" />;
  const d = report.data;
  const c = course.data;
  const ref = d.class_ref;
  const counted = d.tests.filter((t) => t.counted && t.role === "internal");
  const strength = new Map(d.programme_outcomes.flatMap((po) => po.mapped.map((m) => [`${m.code}|${po.code}`, m.strength] as const)));

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <style>{"@page { size: A4; margin: 14mm 14mm; }"}</style>
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center gap-2 px-4 print:hidden">
        <Link to={back} className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900">
          <ArrowLeft className="size-4" /> Back to attainment
        </Link>
        <Button className="ml-auto" icon={<Printer className="size-4" />} onClick={() => window.print()}>
          Print or save as PDF
        </Button>
      </div>

      <article className="mx-auto max-w-[210mm] bg-white px-[14mm] py-[12mm] text-[12px] leading-snug text-black shadow-card print:max-w-none print:p-0 print:shadow-none" aria-label="Course file">
        <header className="text-center">
          <p className="text-base font-bold tracking-wide uppercase">{ref.institution_name}</p>
          <p className="mt-1 text-[13px] font-bold tracking-wider uppercase">Course file: assessment and attainment</p>
          <p className="mt-2 text-[14px] font-semibold">
            {ref.course_code} · {ref.course_title}
          </p>
        </header>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-0.5 border-y border-black py-2 sm:grid-cols-3 print:grid-cols-3">
          <Fact label="Programme" value={ref.programme_name ?? "Not linked"} />
          <Fact label="Term" value={`${ref.term_name}`} />
          <Fact label="Section" value={ref.section} />
          <Fact label="Faculty" value={ref.faculty_name} />
          <Fact label="L-T-P-C" value={ref.ltpc} />
          <Fact label="Students on roll" value={String(d.students)} />
        </dl>

        <Section n={1} title="Syllabus">
          {c.units.length ? (
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={`${head} w-14`}>Unit</th>
                  <th scope="col" className={head}>Title and topics</th>
                  <th scope="col" className={`${head} w-14 text-center`}>Hours</th>
                </tr>
              </thead>
              <tbody>
                {c.units.map((u) => (
                  <tr key={u.id} className="break-inside-avoid">
                    <td className={cell}>{ROMAN[u.sequence] ?? u.sequence}</td>
                    <td className={cell}>
                      <span className="font-semibold">{u.title}</span>
                      {!!u.topics?.length && <span>: {u.topics.map((t) => t.title).join("; ")}</span>}
                    </td>
                    <td className={`${cell} text-center`}>{u.planned_hours ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>No syllabus units are entered for this course.</p>
          )}
        </Section>

        <Section n={2} title="Course outcomes">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th scope="col" className={`${head} w-12`}>CO</th>
                <th scope="col" className={head}>After this course, a student can</th>
                <th scope="col" className={`${head} w-28`}>Bloom's level</th>
              </tr>
            </thead>
            <tbody>
              {d.outcomes.map((o) => (
                <tr key={o.outcome_id}>
                  <td className={`${cell} font-semibold`}>{o.code}</td>
                  <td className={cell}>{o.statement}</td>
                  <td className={cell}>{BLOOM_LABEL[o.bloom_level] ?? `BTL-${o.bloom_level}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section n={3} title="CO-PO mapping" note="Strength: 3 high, 2 medium, 1 low, – not mapped.">
          {d.programme_outcomes.length ? (
            <table className="w-full border-collapse text-center">
              <thead>
                <tr>
                  <th scope="col" className={`${head} w-12`}>CO</th>
                  {d.programme_outcomes.map((po) => (
                    <th key={po.outcome_id} scope="col" className={`${head} text-center`} title={po.title}>
                      {po.code}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.outcomes.map((o) => (
                  <tr key={o.outcome_id}>
                    <th scope="row" className={`${cell} text-left font-semibold`}>{o.code}</th>
                    {d.programme_outcomes.map((po) => (
                      <td key={po.outcome_id} className={cell}>
                        {strength.get(`${o.code}|${po.code}`) ?? "–"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>This class is not linked to a programme with programme outcomes.</p>
          )}
        </Section>

        <Section n={4} title="Assessments held">
          {d.tests.length ? (
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={head}>Test</th>
                  <th scope="col" className={head}>Type</th>
                  <th scope="col" className={head}>Date</th>
                  <th scope="col" className={head}>Mode</th>
                  <th scope="col" className={`${head} text-right`}>Max</th>
                  <th scope="col" className={`${head} text-right`}>Sat</th>
                  <th scope="col" className={`${head} text-right`}>Average</th>
                  <th scope="col" className={head}>In attainment</th>
                </tr>
              </thead>
              <tbody>
                {d.tests.map((t) => (
                  <tr key={t.assessment_id}>
                    <td className={`${cell} font-semibold`}>{t.code}</td>
                    <td className={cell}>{ASSESSMENT_TYPE_LABEL[t.assessment_type] ?? t.assessment_type}</td>
                    <td className={cell}>{t.held_on ? formatDate(t.held_on) : "–"}</td>
                    <td className={cell}>{t.delivery === "paper" ? "Paper" : "Online"}</td>
                    <td className={`${cell} text-right`}>{level(t.max_marks)}</td>
                    <td className={`${cell} text-right`}>{t.students_sat}</td>
                    <td className={`${cell} text-right`}>{share(t.average_pct)}</td>
                    <td className={cell}>{t.counted ? (t.role === "end_semester" ? "Yes, as end-semester" : "Yes") : t.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>No tests have been held for this class.</p>
          )}
          <p className="mt-1">
            End-semester exam:{" "}
            {d.end_semester.source === "none"
              ? "marks not entered."
              : d.end_semester.source === "totals"
                ? `university totals for ${d.end_semester.entered} students, out of ${level(d.end_semester.max_marks)}, average ${share(d.end_semester.average_pct)}.`
                : `question-wise paper, ${d.end_semester.entered} students, average ${share(d.end_semester.average_pct)}.`}{" "}
            Course-exit survey: {d.survey.state === "not_opened" ? "not conducted." : `${d.survey.responses} of ${d.students} students answered.`}
          </p>
        </Section>

        <Section n={5} title="Course outcome attainment">
          <table className="w-full border-collapse text-[11px] [&_td]:px-1 [&_th]:px-1">
            <thead>
              <tr>
                <th scope="col" className={`${head} w-10`}>CO</th>
                {counted.map((t) => (
                  <th key={t.assessment_id} scope="col" className={`${head} text-right`}>
                    {t.code}
                  </th>
                ))}
                <th scope="col" className={`${head} text-right`}>Internal</th>
                <th scope="col" className={`${head} text-right`}>End-sem</th>
                <th scope="col" className={`${head} text-right`}>Direct</th>
                <th scope="col" className={`${head} text-right`}>Survey</th>
                <th scope="col" className={`${head} text-right`}>Final</th>
                <th scope="col" className={`${head} text-right`}>Target</th>
                <th scope="col" className={head}>Result</th>
              </tr>
            </thead>
            <tbody>
              {d.outcomes.map((o) => {
                const byTest = new Map(o.tests.map((t) => [t.assessment_id, t]));
                return (
                  <tr key={o.outcome_id}>
                    <th scope="row" className={`${cell} text-left font-semibold`}>{o.code}</th>
                    {counted.map((t) => (
                      <td key={t.assessment_id} className={`${cell} text-right`}>
                        {byTest.has(t.assessment_id) ? share(byTest.get(t.assessment_id)!.attained_pct) : "–"}
                      </td>
                    ))}
                    <td className={`${cell} text-right`}>{part(o.internal)}</td>
                    <td className={`${cell} text-right`}>{part(o.end_semester)}</td>
                    <td className={`${cell} text-right`}>{level(o.direct)}</td>
                    <td className={`${cell} text-right`}>{part(o.survey)}</td>
                    <td className={`${cell} text-right font-bold`}>{level(o.final)}</td>
                    <td className={`${cell} text-right`}>{level(o.target)}</td>
                    <td className={cell}>{STANDING_LABEL[standing(o.final, o.target) === "close" ? "short" : standing(o.final, o.target)]}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1 text-[11px] italic">
            Under a test: the share of students attaining. Other cells: level 0 to 3, with the share attaining (agreeing, for the survey) in
            brackets.
          </p>
          <p className="mt-1.5">
            <span className="font-semibold">Method.</span> {d.method}
          </p>
          {d.provisional.length > 0 && (
            <p className="mt-1">
              <span className="font-semibold">Provisional.</span> {d.provisional.join(" ")}
            </p>
          )}
        </Section>

        {d.programme_outcomes.length > 0 && (
          <Section n={6} title="Programme outcome attainment from this course" note="Mean of the mapped COs' final levels, weighted by mapping strength.">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={`${head} w-14`}>PO</th>
                  <th scope="col" className={head}>Title</th>
                  <th scope="col" className={head}>Mapped COs (strength)</th>
                  <th scope="col" className={`${head} w-24 text-right`}>Attainment</th>
                </tr>
              </thead>
              <tbody>
                {d.programme_outcomes.map((po) => (
                  <tr key={po.outcome_id}>
                    <td className={`${cell} font-semibold`}>{po.code}</td>
                    <td className={cell}>{po.title}</td>
                    <td className={cell}>{po.mapped.map((m) => `${m.code} (${m.strength})`).join(", ") || "–"}</td>
                    <td className={`${cell} text-right font-bold`}>{level(po.attainment)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}

        <Section n={d.programme_outcomes.length > 0 ? 7 : 6} title="Actions taken">
          {d.actions.length ? (
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={`${head} w-14`}>CO</th>
                  <th scope="col" className={head}>What the results showed</th>
                  <th scope="col" className={head}>Action</th>
                  <th scope="col" className={`${head} w-24`}>Status</th>
                </tr>
              </thead>
              <tbody>
                {d.actions.map((a) => (
                  <tr key={a.id} className="break-inside-avoid">
                    <td className={`${cell} font-semibold`}>{a.outcome_code ?? "Course"}</td>
                    <td className={cell}>{a.observation}</td>
                    <td className={cell}>{a.action}</td>
                    <td className={cell}>{a.status === "done" ? `Done${a.done_on ? `, ${formatDate(a.done_on)}` : ""}` : "Planned"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>No action has been recorded for this class.</p>
          )}
        </Section>

        <footer className="mt-12 grid break-inside-avoid grid-cols-3 gap-8 text-center">
          {["Course faculty", "Module coordinator", "Head of department"].map((role) => (
            <p key={role} className="border-t border-black pt-1">
              {role}
            </p>
          ))}
        </footer>
        <p className="mt-4 text-center text-[10px] text-slate-600">Prepared with Pathwise on {formatDate(new Date().toISOString())}. Figures are recalculated from the marks held on that day.</p>
      </article>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1.5">
      <dt className="font-semibold">{label}:</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Section({ n, title, note, children }: { n: number; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="mt-5">
      <h2 className="mb-1.5 text-[13px] font-bold">
        {n}. {title}
      </h2>
      {children}
      {note && <p className="mt-1 text-[11px] italic">{note}</p>}
    </section>
  );
}
