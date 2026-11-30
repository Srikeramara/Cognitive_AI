/**
 * Paper test marks entry: students × questions, the way marks are kept in a register. Paste a block
 * straight from Excel or Google Sheets; Enter moves down a column; totals count each internal-choice
 * group (answer 11(a) OR 11(b)) once.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ClipboardPaste, Save } from "lucide-react";
import { useMemo, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { useParams } from "react-router-dom";

import { api, ApiError, unwrap, type Schemas } from "@/api/client";
import { Badge, Button, Callout, Card, ErrorState, PageHeader, Skeleton, useToast } from "@/components/ui";
import { qk } from "@/lib/queries";

import { useAssessmentDetail } from "./insights/api";

type Sheet = Schemas["MarksSheet"];
type Cells = Record<string, Record<string, string>>; // student → item → typed text

const sk = (id: string) => ["marks-sheet", id] as const;
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "" : Number.isInteger(n) ? String(n) : String(n));

export default function MarksSheetPage() {
  const { assessmentId = "" } = useParams();
  const toast = useToast();
  const qc = useQueryClient();
  const assessment = useAssessmentDetail(assessmentId);
  const sheet = useQuery({
    queryKey: sk(assessmentId),
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/marks-sheet", { params: { path: { assessment_id: assessmentId } } })),
  });
  const [cells, setCells] = useState<Cells>({});
  const [absent, setAbsent] = useState<Record<string, boolean>>({});
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [problems, setProblems] = useState<string[]>([]);

  const data = sheet.data;
  const items = useMemo(() => data?.items ?? [], [data]);
  const value = (student: string, item: string): string => {
    if (cells[student]?.[item] !== undefined) return cells[student][item];
    const row = data?.rows.find((r) => r.student_id === student);
    return fmt(row?.marks[item] ?? null);
  };
  const isAbsent = (student: string) => absent[student] ?? data?.rows.find((r) => r.student_id === student)?.absent ?? false;
  const invalid = (item: Sheet["items"][number], text: string) => {
    if (text.trim() === "") return false;
    const n = Number(text);
    return !Number.isFinite(n) || n < 0 || n > item.marks;
  };
  const total = (student: string): number | null => {
    if (isAbsent(student)) return null;
    const entries = items.map((i) => ({ marks: value(student, i.item_id), choice_group: i.choice_group, max: i.marks }));
    if (entries.every((e) => e.marks.trim() === "")) return null;
    // Best alternative per choice group, everything else summed.
    const groups = new Map<string, number>();
    let sum = 0;
    for (const e of entries) {
      const n = e.marks.trim() === "" ? null : Number(e.marks);
      if (n === null || !Number.isFinite(n)) continue;
      if (e.choice_group) groups.set(e.choice_group, Math.max(groups.get(e.choice_group) ?? 0, n));
      else sum += n;
    }
    return sum + [...groups.values()].reduce((a, b) => a + b, 0);
  };

  const touch = (student: string) => setDirty((d) => new Set(d).add(student));
  const setCell = (student: string, item: string, text: string) => {
    setCells((c) => ({ ...c, [student]: { ...c[student], [item]: text } }));
    touch(student);
  };

  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT("/api/v1/assessments/{assessment_id}/marks-sheet", {
          params: { path: { assessment_id: assessmentId } },
          body: {
            rows: [...dirty].map((student) => ({
              student_id: student,
              absent: isAbsent(student),
              marks: Object.fromEntries(
                items.map((i) => {
                  const text = value(student, i.item_id).trim();
                  return [i.item_id, text === "" ? null : Number(text)];
                }),
              ),
            })),
          },
        }),
      ),
    onSuccess: (fresh) => {
      qc.setQueryData(sk(assessmentId), fresh);
      void qc.invalidateQueries({ queryKey: qk.assessment(assessmentId) });
      setCells({});
      setAbsent({});
      setDirty(new Set());
      setProblems([]);
      toast.success("Marks saved.");
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 422) {
        const listed = e.body?.problems;
        setProblems(Array.isArray(listed) ? (listed as string[]) : [e.message]);
      }
      toast.error(e);
    },
  });

  // Paste a block of cells (tab/comma separated, rows on lines) starting at the focused cell.
  const onPaste = (e: ClipboardEvent<HTMLInputElement>, rowIndex: number, colIndex: number) => {
    const text = e.clipboardData.getData("text");
    if (!/[\t\n,]/.test(text) || !data) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.length);
    lines.forEach((line, r) => {
      const row = data.rows[rowIndex + r];
      if (!row) return;
      line.split(/\t|,/).forEach((cell, c) => {
        const item = items[colIndex + c];
        if (item) setCell(row.student_id, item.item_id, cell.trim());
      });
    });
    toast.success(`Pasted ${lines.length} row${lines.length === 1 ? "" : "s"}.`);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>, rowIndex: number, colIndex: number) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    document.getElementById(`cell-${rowIndex + (e.shiftKey ? -1 : 1)}-${colIndex}`)?.focus();
  };

  const a = assessment.data;
  const anyInvalid = data?.rows.some((r) => items.some((i) => invalid(i, value(r.student_id, i.item_id)))) ?? false;
  const entered = data?.rows.filter((r) => r.entered).length ?? 0;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "Assessments", to: "/faculty/assessments" },
          { label: a?.short_code ?? "Assessment", to: `/faculty/assessments/${assessmentId}` },
          { label: "Enter marks" },
        ]}
        title="Enter marks"
        description="As written on the answer scripts. Leave a cell empty if the question wasn't attempted."
        actions={
          <Button icon={<Save className="size-4" />} disabled={!dirty.size || anyInvalid || !data?.editable} loading={save.isPending} onClick={() => save.mutate()}>
            {dirty.size ? `Save ${dirty.size} student${dirty.size === 1 ? "" : "s"}` : "Saved"}
          </Button>
        }
      />
      {sheet.isPending ? (
        <Skeleton className="h-96" />
      ) : sheet.isError ? (
        <ErrorState error={sheet.error} onRetry={() => sheet.refetch()} />
      ) : (
        <>
          {!data!.editable && (
            <Callout tone="amber" className="mb-4" title={data!.status === "draft" ? "Publish the paper test first" : "Results are released"}>
              {data!.status === "draft"
                ? "Publishing freezes the questions so marks can't drift from the paper. Then enter marks here."
                : "Marks can't change once results are out."}
            </Callout>
          )}
          {problems.length > 0 && (
            <Callout tone="rose" className="mb-4" title="Some marks can't be saved">
              <ul className="list-disc pl-5">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Callout>
          )}
          <p className="mb-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span>
              {entered} of {data!.rows.length} students entered · out of {fmt(data!.max_total)} (each either/or group counted once, the better answer)
            </span>
            <span className="flex items-center gap-1">
              <ClipboardPaste className="size-3.5" aria-hidden /> Paste a block from Excel or Google Sheets into any cell
            </span>
          </p>
          <Card padded={false}>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm" aria-label="Marks sheet">
                <thead className="sticky top-0 bg-slate-50">
                  <tr>
                    <th scope="col" className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left text-[11px] font-semibold tracking-wide text-slate-500 uppercase">Student</th>
                    <th scope="col" className="px-2 py-2 text-[11px] font-semibold text-slate-500 uppercase">Absent</th>
                    {items.map((i) => (
                      <th key={i.item_id} scope="col" className="px-1 py-2 text-center text-xs font-semibold text-slate-700" title={i.stem_preview}>
                        Q{i.label || i.number}
                        <span className="block text-[10px] font-normal text-slate-500">/{fmt(i.marks)}</span>
                        {i.choice_group && <Badge tone="violet" className="mt-0.5 px-1.5 text-[10px]">or {i.choice_group}</Badge>}
                      </th>
                    ))}
                    <th scope="col" className="px-3 py-2 text-right text-xs font-semibold text-slate-700">Total /{fmt(data!.max_total)}</th>
                  </tr>
                </thead>
                <tbody>
                  {data!.rows.map((r, rowIndex) => {
                    const away = isAbsent(r.student_id);
                    const t = total(r.student_id);
                    return (
                      <tr key={r.student_id} className={clsx("border-t border-slate-100", dirty.has(r.student_id) && "bg-amber-50/40")}>
                        <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-1.5 text-left font-normal">
                          <span className="block text-[13px] font-medium text-slate-900">{r.full_name}</span>
                          <span className="text-[11px] text-slate-500">{r.roll_number}</span>
                        </th>
                        <td className="px-2 text-center">
                          <input
                            type="checkbox"
                            aria-label={`${r.full_name} was absent`}
                            className="size-4 accent-brand-600"
                            checked={away}
                            disabled={!data!.editable}
                            onChange={(e) => {
                              setAbsent((x) => ({ ...x, [r.student_id]: e.target.checked }));
                              touch(r.student_id);
                            }}
                          />
                        </td>
                        {items.map((i, colIndex) => {
                          const text = value(r.student_id, i.item_id);
                          const bad = invalid(i, text);
                          return (
                            <td key={i.item_id} className="px-1 py-1">
                              <input
                                id={`cell-${rowIndex}-${colIndex}`}
                                inputMode="decimal"
                                aria-label={`${r.full_name}, Q${i.label || i.number}`}
                                aria-invalid={bad}
                                disabled={away || !data!.editable}
                                value={away ? "" : text}
                                onChange={(e) => setCell(r.student_id, i.item_id, e.target.value)}
                                onPaste={(e) => onPaste(e, rowIndex, colIndex)}
                                onKeyDown={(e) => onKeyDown(e, rowIndex, colIndex)}
                                className="h-8 w-14 rounded-md border border-slate-200 px-1.5 text-center text-sm tabular-nums disabled:bg-slate-50 aria-[invalid=true]:border-red-400 aria-[invalid=true]:bg-red-50"
                              />
                            </td>
                          );
                        })}
                        <td className="px-3 text-right font-semibold tabular-nums text-slate-900">{away ? <Badge tone="slate">Absent</Badge> : t === null ? "—" : fmt(Math.round(t * 100) / 100)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  );
}
