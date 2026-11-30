/**
 * Mark written answers question by question, on anonymous scripts, against the rubric.
 * Question by question keeps the standard the same for every student (how evaluation centres work);
 * scripts show a number, never a name. Keyboard: 1–9 tick rubric lines, Ctrl/⌘+Enter saves and moves on.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronDown, Keyboard, PenLine } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import { Badge, Button, ButtonLink, Callout, Card, CardHeader, EmptyState, ErrorState, Field, Input, Meter, PageHeader, Skeleton, Textarea, useToast } from "@/components/ui";
import { qk } from "@/lib/queries";

import { QUESTION_TYPE_LABEL } from "./authoring/labels";
import { useAssessmentDetail } from "./insights/api";

type Script = Schemas["MarkingScript"];
interface RubricLine {
  id: string;
  label: string;
  kind: "criterion" | "error";
  points: number;
}

const mk = {
  overview: (id: string) => ["marking", id] as const,
  scripts: (id: string, item: string) => ["marking", id, item] as const,
};

/** Same rule as the server: ticked criteria earn, ticked errors deduct, scaled to the item's marks. */
export function rubricMarks(rubric: RubricLine[], ticked: string[], marks: number, adjustment: number): number {
  const total = rubric.filter((r) => r.kind === "criterion").reduce((n, r) => n + r.points, 0) || 1;
  const earned = rubric.filter((r) => r.kind === "criterion" && ticked.includes(r.id)).reduce((n, r) => n + r.points, 0);
  const lost = rubric.filter((r) => r.kind === "error" && ticked.includes(r.id)).reduce((n, r) => n + r.points, 0);
  const value = (marks * (earned - lost)) / total + adjustment;
  return Math.round(Math.min(marks, Math.max(0, value)) * 100) / 100;
}

const words = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

export default function MarkingPage() {
  const { assessmentId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const assessment = useAssessmentDetail(assessmentId);
  const overview = useQuery({
    queryKey: mk.overview(assessmentId),
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/marking", { params: { path: { assessment_id: assessmentId } } })),
  });
  const items = overview.data?.items ?? [];
  const itemId = params.get("item") ?? items.find((i) => i.remaining > 0)?.item_id ?? items[0]?.item_id;
  const a = assessment.data;
  const total = (overview.data?.marked ?? 0) + (overview.data?.remaining ?? 0);

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "Assessments", to: "/faculty/assessments" },
          { label: a?.short_code ?? "Assessment", to: `/faculty/assessments/${assessmentId}` },
          { label: "Mark written answers" },
        ]}
        title="Mark written answers"
        description="One question at a time, for every student, on anonymous scripts. Marks are saved as you go."
      />
      {overview.isPending ? (
        <Skeleton className="h-64" />
      ) : overview.isError ? (
        <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
      ) : !items.length ? (
        <Card>
          <EmptyState icon={<PenLine className="size-6" />} title="No written questions on this paper" description="Objective questions are marked automatically when students submit." />
        </Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
          <Card padded={false} className="self-start">
            <div className="p-4 pb-2">
              <p className="text-sm font-semibold text-slate-900">
                {overview.data!.marked} of {total} answers marked
              </p>
              <Meter className="mt-2" value={total ? overview.data!.marked / total : 1} tone="teal" label="Marking progress" />
              {overview.data!.remaining === 0 && (
                <Callout tone="green" icon={<CheckCircle2 className="size-4" />} className="mt-3" title="All answers marked">
                  {overview.data!.reanalyse ? "Re-run the analysis so reports include these marks." : "You can release results now."}
                  <ButtonLink to={`/faculty/assessments/${assessmentId}`} size="sm" variant="secondary" className="mt-2">
                    Back to the assessment
                  </ButtonLink>
                </Callout>
              )}
            </div>
            <ul aria-label="Written questions" className="divide-y divide-slate-100 border-t border-slate-100">
              {items.map((i) => (
                <li key={i.item_id}>
                  <button
                    type="button"
                    onClick={() => setParams({ item: i.item_id })}
                    aria-current={i.item_id === itemId}
                    className={clsx("block w-full px-4 py-3 text-left hover:bg-slate-50", i.item_id === itemId && "bg-brand-50/60")}
                  >
                    <p className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900">
                      Q{i.label || i.number} · {fmt(i.marks)} mark{i.marks === 1 ? "" : "s"}
                      {i.remaining === 0 ? <Badge tone="teal">Done</Badge> : <Badge tone="amber">{i.remaining} to mark</Badge>}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">{i.stem}</p>
                    <p className="mt-1 text-[11px] text-slate-500">{QUESTION_TYPE_LABEL[i.question_type]} · {i.marked}/{i.answers} marked</p>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {itemId && <ScriptMarker key={itemId} assessmentId={assessmentId} itemId={itemId} />}
        </div>
      )}
    </>
  );
}

function ScriptMarker({ assessmentId, itemId }: { assessmentId: string; itemId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const data = useQuery({
    queryKey: mk.scripts(assessmentId, itemId),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/assessments/{assessment_id}/marking/{item_id}", {
          params: { path: { assessment_id: assessmentId, item_id: itemId } },
        }),
      ),
  });
  const scripts = useMemo(() => data.data?.scripts ?? [], [data.data]);
  const [index, setIndex] = useState<number | null>(null);
  const current = index ?? Math.max(0, scripts.findIndex((s) => !s.marked));
  const script: Script | undefined = scripts[current];
  const item = data.data?.item;
  const rubric = useMemo(() => (item?.rubric ?? []) as unknown as RubricLine[], [item]);
  const [ticked, setTicked] = useState<string[]>([]);
  const [adjustment, setAdjustment] = useState("0");
  const [marksTyped, setMarksTyped] = useState("");
  const [comment, setComment] = useState("");

  // Load the saved marking whenever the script changes.
  const scriptId = script?.response_id;
  useEffect(() => {
    if (!script) return;
    setTicked(script.rubric_selection);
    setAdjustment(String(script.adjustment || 0));
    setMarksTyped(script.marked && script.marks_awarded !== null ? String(script.marks_awarded) : "");
    setComment(script.comment ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scriptId]);

  const preview = item
    ? rubric.length
      ? rubricMarks(rubric, ticked, item.marks, Number(adjustment) || 0)
      : Math.min(item.marks, Math.max(0, Number(marksTyped) || 0))
    : 0;

  const save = useMutation({
    mutationFn: (s: Script) =>
      unwrap(
        api.PUT("/api/v1/responses/{response_id}/marks", {
          params: { path: { response_id: s.response_id } },
          body: rubric.length
            ? { rubric_item_ids: ticked, adjustment: Number(adjustment) || 0, comment: comment || null }
            : { marks: Number(marksTyped), adjustment: 0, comment: comment || null },
        }),
      ),
    onSuccess: (saved) => {
      qc.setQueryData(mk.scripts(assessmentId, itemId), (old: typeof data.data) =>
        old ? { ...old, scripts: old.scripts.map((s) => (s.response_id === saved.response_id ? saved : s)) } : old,
      );
      void qc.invalidateQueries({ queryKey: mk.overview(assessmentId) });
      void qc.invalidateQueries({ queryKey: qk.assessment(assessmentId) });
      const next = scripts.findIndex((s, i) => i > current && !s.marked && s.response_id !== saved.response_id);
      const anyLeft = scripts.findIndex((s) => !s.marked && s.response_id !== saved.response_id);
      if (next >= 0) setIndex(next);
      else if (anyLeft >= 0) setIndex(anyLeft);
      else toast.success("Every answer to this question is marked.");
    },
    onError: toast.error,
  });

  const canSave = !!script && (rubric.length > 0 || (marksTyped.trim() !== "" && Number(marksTyped) >= 0));

  // Keyboard: 1–9 toggle rubric lines (outside text fields), Ctrl/⌘+Enter save and next.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSave && script) {
        e.preventDefault();
        save.mutate(script);
      } else if (!typing && /^[1-9]$/.test(e.key) && rubric[Number(e.key) - 1]) {
        const id = rubric[Number(e.key) - 1].id;
        setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canSave, script, rubric, save]);

  if (data.isPending) return <Skeleton className="h-96" />;
  if (data.isError) return <ErrorState error={data.error} onRetry={() => data.refetch()} />;
  if (!item) return null;

  return (
    <div className="min-w-0 space-y-4">
      <Card>
        <CardHeader
          title={`Q${item.label || item.number} · ${fmt(item.marks)} mark${item.marks === 1 ? "" : "s"}`}
          description={`${QUESTION_TYPE_LABEL[item.question_type]}${item.word_limit ? ` · word limit ${item.word_limit}` : ""}`}
        />
        <p className="text-sm whitespace-pre-wrap text-slate-800">{item.stem}</p>
        {(data.data.explanation || data.data.accepted_answers.length > 0) && (
          <details className="group mt-3 rounded-xl bg-slate-50 p-3 text-[13px]">
            <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-slate-700">
              <ChevronDown className="size-4 transition group-open:rotate-180" aria-hidden />
              Model answer
            </summary>
            {data.data.explanation && <p className="mt-2 whitespace-pre-wrap text-slate-700">{data.data.explanation}</p>}
            {data.data.accepted_answers.length > 0 && (
              <p className="mt-2 text-slate-600">Accepted automatically: {data.data.accepted_answers.join(" · ")}</p>
            )}
          </details>
        )}
      </Card>

      {!script ? (
        <Card>
          <EmptyState title="No answers to this question yet" description="Students who left it blank score zero automatically." />
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">
                Script {script.script} <span className="font-normal text-slate-500">· {current + 1} of {scripts.length}</span>
              </p>
              <div className="flex items-center gap-1.5">
                {script.auto_matched && <Badge tone="sky">Auto-marked: matched an accepted answer</Badge>}
                {script.marked && !script.auto_matched && <Badge tone="teal">Marked {fmt(script.marks_awarded)}</Badge>}
                <Button size="sm" variant="ghost" icon={<ArrowLeft className="size-4" />} disabled={current === 0} onClick={() => setIndex(current - 1)} aria-label="Previous script" />
                <Button size="sm" variant="ghost" icon={<ArrowRight className="size-4" />} disabled={current >= scripts.length - 1} onClick={() => setIndex(current + 1)} aria-label="Next script" />
              </div>
            </div>
            <div className="max-h-[28rem] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-[15px] leading-relaxed whitespace-pre-wrap text-slate-900" aria-label="Student answer">
              {script.text_value}
            </div>
            <p className={clsx("mt-1.5 text-xs", item.word_limit && words(script.text_value) > item.word_limit ? "text-amber-700" : "text-slate-500")}>
              {words(script.text_value)} words{item.word_limit ? ` (limit ${item.word_limit})` : ""}
            </p>
          </Card>

          <Card>
            {rubric.length ? (
              <fieldset>
                <legend className="text-sm font-semibold text-slate-900">Rubric</legend>
                <ul className="mt-2 space-y-1.5">
                  {rubric.map((r, i) => (
                    <li key={r.id}>
                      <label
                        className={clsx(
                          "flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-[13px]",
                          ticked.includes(r.id)
                            ? r.kind === "criterion"
                              ? "border-teal-300 bg-teal-50"
                              : "border-rose-300 bg-rose-50"
                            : "border-slate-200 hover:bg-slate-50",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 accent-brand-600"
                          checked={ticked.includes(r.id)}
                          onChange={() => setTicked((t) => (t.includes(r.id) ? t.filter((x) => x !== r.id) : [...t, r.id]))}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="font-medium text-slate-800">{r.label}</span>
                          <span className="ml-1.5 text-xs text-slate-500">
                            {r.kind === "criterion" ? `+${fmt(r.points)}` : r.points ? `−${fmt(r.points)} (mistake)` : "mistake"}
                          </span>
                        </span>
                        {i < 9 && <kbd className="rounded border border-slate-200 px-1.5 text-[10px] text-slate-500">{i + 1}</kbd>}
                      </label>
                    </li>
                  ))}
                </ul>
                <Field label="Your adjustment (marks)" htmlFor="adjustment" className="mt-3" hint="For anything the rubric doesn't cover. + or −.">
                  <Input id="adjustment" type="number" step={0.5} value={adjustment} onChange={(e) => setAdjustment(e.target.value)} className="w-28" />
                </Field>
              </fieldset>
            ) : (
              <Field label={`Marks (out of ${fmt(item.marks)})`} htmlFor="marks" hint="This question has no rubric: enter the marks directly.">
                <Input id="marks" type="number" min={0} max={item.marks} step={0.5} value={marksTyped} onChange={(e) => setMarksTyped(e.target.value)} className="w-28" />
              </Field>
            )}
            <Field label="Comment for the student (optional)" htmlFor="comment" className="mt-3">
              <Textarea id="comment" rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <p className="text-2xl font-bold text-slate-900" aria-live="polite">
                {fmt(preview)} <span className="text-sm font-medium text-slate-500">/ {fmt(item.marks)}</span>
              </p>
              <Button className="ml-auto" disabled={!canSave} loading={save.isPending} onClick={() => script && save.mutate(script)}>
                Save and next
              </Button>
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
              <Keyboard className="size-3.5" aria-hidden /> 1–9 tick rubric lines · Ctrl/⌘ + Enter saves and moves on
            </p>
          </Card>
        </div>
      )}
    </div>
  );
}
