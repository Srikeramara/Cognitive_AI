/**
 * The question paper as printed for the exam hall (A4), or its marking scheme for evaluators.
 * University-style: institute header, max marks and duration, a CO and Bloom's level against every
 * question, and "OR" between internal-choice alternatives. Print or save as PDF from the browser.
 */
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, FileCheck2, Printer } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import { Button, ErrorState, Spinner } from "@/components/ui";
import { formatDate, hoursMinutes } from "@/lib/format";

type Paper = Schemas["PrintablePaper"];
type Item = Paper["items"][number];

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

export default function PrintPaperPage() {
  const { assessmentId = "" } = useParams();
  const [params] = useSearchParams();
  const scheme = params.get("scheme") === "1";
  const paper = useQuery({
    queryKey: ["print", assessmentId, scheme],
    queryFn: () =>
      unwrap(api.GET("/api/v1/assessments/{assessment_id}/print", { params: { path: { assessment_id: assessmentId }, query: { scheme } } })),
  });
  if (paper.isPending) return <Spinner label="Preparing the paper…" />;
  if (paper.isError) return <div className="p-8"><ErrorState error={paper.error} onRetry={() => paper.refetch()} /></div>;
  const d = paper.data;

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <style>{"@page { size: A4; margin: 14mm 16mm; }"}</style>
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center gap-2 px-4 print:hidden">
        <Link to={`/faculty/assessments/${d.assessment_id}`} className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900">
          <ArrowLeft className="size-4" /> Back to the assessment
        </Link>
        <div className="ml-auto flex gap-2">
          <Link
            to={scheme ? `/print/assessments/${d.assessment_id}` : `/print/assessments/${d.assessment_id}?scheme=1`}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <FileCheck2 className="size-4" /> {scheme ? "Question paper" : "Marking scheme"}
          </Link>
          <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
            Print or save as PDF
          </Button>
        </div>
      </div>
      {scheme && (
        <p className="mx-auto mb-3 max-w-[210mm] px-4 text-xs text-amber-800 print:hidden">
          The marking scheme contains the answers. Keep it with evaluators only; opening it is recorded in the audit trail.
        </p>
      )}

      <article className="mx-auto max-w-[210mm] bg-white px-[14mm] py-[12mm] text-[13px] leading-snug text-black shadow-card print:max-w-none print:p-0 print:shadow-none" aria-label={scheme ? "Marking scheme" : "Question paper"}>
        <header className="text-center">
          <p className="text-base font-bold tracking-wide uppercase">{d.institution}</p>
          {d.affiliating_university && <p className="text-xs">(Affiliated to {d.affiliating_university})</p>}
          <p className="mt-2 font-semibold">
            {d.course_code} · {d.course_title}
          </p>
          <p className="text-xs">
            {[d.term, `Section ${d.section}`].filter(Boolean).join(" · ")}
          </p>
          <p className="mt-1 text-[15px] font-bold">{d.title}</p>
          {scheme && <p className="mt-1 inline-block border border-black px-2 py-0.5 text-xs font-bold tracking-wider uppercase">Marking scheme</p>}
        </header>
        <div className="mt-3 flex justify-between border-y border-black py-1.5 text-xs font-semibold">
          <span>Date: {d.exam_date ? formatDate(d.exam_date) : "________"}</span>
          <span>Time: {hoursMinutes(d.duration_minutes)}</span>
          <span>Maximum marks: {fmt(d.max_marks)}</span>
        </div>
        {!scheme && (
          <p className="mt-3 text-xs">
            Roll No: <span className="inline-block w-48 border-b border-black align-bottom">&nbsp;</span>
          </p>
        )}
        <div className="mt-3 text-xs">
          <p className="font-semibold">Instructions</p>
          <p className="whitespace-pre-line">
            {d.instructions?.trim() ||
              `Answer all questions.${d.items.some((i) => i.choice_group) ? " Where a question offers (a) OR (b), answer either one." : ""}${d.items.some((i) => i.negative_marks) ? " Marks are deducted for wrong answers where shown." : ""}`}
          </p>
        </div>

        <table className="mt-4 w-full border-collapse text-left">
          <thead>
            <tr className="border-y border-black text-xs">
              <th scope="col" className="w-12 py-1">Q.No</th>
              <th scope="col" className="py-1">Question</th>
              <th scope="col" className="w-14 py-1 text-center">Marks</th>
              <th scope="col" className="w-12 py-1 text-center">CO</th>
              <th scope="col" className="w-12 py-1 text-center">BTL</th>
            </tr>
          </thead>
          <tbody>
            {d.items.map((it, i) => {
              const next = d.items[i + 1];
              const orAfter = it.choice_group && next?.choice_group === it.choice_group;
              return (
                <QuestionRows key={`${it.label}-${i}`} item={it} scheme={scheme} orAfter={!!orAfter} />
              );
            })}
          </tbody>
        </table>
        <p className="mt-6 text-center text-xs">* * * * *</p>
      </article>
    </div>
  );
}

function QuestionRows({ item, scheme, orAfter }: { item: Item; scheme: boolean; orAfter: boolean }) {
  return (
    <>
      <tr className="break-inside-avoid align-top">
        <td className="py-2 pr-2 font-semibold">{item.label}</td>
        <td className="py-2 pr-3">
          <p className="whitespace-pre-line">{item.stem}</p>
          {item.options.length > 0 && (
            <ol className="mt-1.5 grid gap-x-6 gap-y-0.5 sm:grid-cols-2 print:grid-cols-2">
              {item.options.map((o) => (
                <li key={o.label} className={scheme && o.is_correct ? "font-semibold underline" : undefined}>
                  ({o.label.toLowerCase()}) {o.body}
                </li>
              ))}
            </ol>
          )}
          {item.word_limit && !scheme && <p className="mt-1 text-[11px] italic">(About {item.word_limit} words)</p>}
          {item.negative_marks > 0 && <p className="mt-1 text-[11px] italic">(−{fmt(item.negative_marks)} for a wrong answer)</p>}
          {scheme && <SchemeBlock item={item} />}
        </td>
        <td className="py-2 text-center">{fmt(item.marks)}</td>
        <td className="py-2 text-center">{item.course_outcome ?? "–"}</td>
        <td className="py-2 text-center">K{item.bloom_level}</td>
      </tr>
      {orAfter && (
        <tr>
          <td />
          <td className="py-1 text-center text-xs font-bold tracking-widest" colSpan={1}>
            OR
          </td>
          <td colSpan={3} />
        </tr>
      )}
    </>
  );
}

function SchemeBlock({ item }: { item: Item }) {
  const rubric = item.rubric ?? [];
  const accepted = item.accepted_answers ?? [];
  const criteria = rubric.filter((r) => r.kind === "criterion");
  const errors = rubric.filter((r) => r.kind === "error");
  return (
    <div className="mt-2 border-l-2 border-black pl-2 text-[12px]">
      {item.answer && (
        <p>
          <span className="font-semibold">Answer:</span> {item.answer}
        </p>
      )}
      {accepted.length > 0 && (
        <p>
          <span className="font-semibold">Accept:</span> {accepted.join(" / ")}
        </p>
      )}
      {criteria.length > 0 && (
        <ul className="mt-1">
          {criteria.map((r) => (
            <li key={r.label} className="flex justify-between gap-3">
              <span>• {r.label}</span>
              <span className="shrink-0 font-semibold">{fmt(r.marks)}</span>
            </li>
          ))}
        </ul>
      )}
      {errors.length > 0 && (
        <p className="mt-1 italic">
          Deduct: {errors.map((r) => `${r.label}${r.marks ? ` (−${fmt(r.marks)})` : ""}`).join("; ")}
        </p>
      )}
      {item.explanation && <p className="mt-1 whitespace-pre-line">{item.explanation}</p>}
    </div>
  );
}
