import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Grid3x3, Plus, Target } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useForm } from "react-hook-form";

import { api, unwrap } from "@/api/client";
import {
  Badge,
  Button,
  Callout,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  Select,
  Spinner,
  Textarea,
  useToast,
} from "@/components/ui";
import { BLOOM_LABEL } from "@/lib/format";
import { qk } from "@/lib/queries";

import { useCourseProgrammeOutcomes, type CourseDetail } from "./api";
import { ApproveButton } from "./ApproveButton";

export function OutcomesTab({ course }: { course: CourseDetail }) {
  const [adding, setAdding] = useState(false);
  const close = useCallback(() => setAdding(false), []);
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader
          title="Course outcomes"
          description="What students should be able to do after this course, each with a Bloom's taxonomy level."
          action={
            <Button size="sm" onClick={() => setAdding(true)} icon={<Plus className="size-4" />}>
              Add CO
            </Button>
          }
        />
        {course.outcomes.length === 0 ? (
          <EmptyState
            icon={<Target className="size-6" />}
            title="No course outcomes yet"
            description="Add CO1 from your syllabus. Topics and questions are mapped to COs for attainment."
            action={
              <Button onClick={() => setAdding(true)} icon={<Plus className="size-4" />}>
                Add CO1
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {course.outcomes.map((o) => (
              <li key={o.id} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0 sm:flex-nowrap">
                <span className="w-12 shrink-0 text-sm font-bold text-brand-700">{o.code}</span>
                <p className="min-w-0 flex-1 basis-60 text-sm text-slate-700">{o.statement}</p>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge tone="violet">
                    {o.bloom_label.startsWith("BTL") ? o.bloom_label : `BTL-${o.bloom_level} ${o.bloom_label}`}
                  </Badge>
                  {!o.approved && (
                    <>
                      <Badge tone="amber">Awaiting approval</Badge>
                      <ApproveButton kind="outcome" id={o.id} courseId={course.id} label={o.code} />
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <CoPoMatrix course={course} />
      {adding && <AddOutcomeModal course={course} onClose={close} />}
    </div>
  );
}

interface CoForm {
  code: string;
  statement: string;
  bloom_level: string;
}

function AddOutcomeModal({ course, onClose }: { course: CourseDetail; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const next = Math.max(0, ...course.outcomes.map((o) => Number(o.code.replace(/\D/g, "")) || 0)) + 1;
  const taken = new Set(course.outcomes.map((o) => o.code));
  const { register, handleSubmit, formState } = useForm<CoForm>({
    defaultValues: { code: `CO${next}`, statement: "", bloom_level: "3" },
  });
  const save = useMutation({
    mutationFn: (v: CoForm) =>
      unwrap(
        api.POST("/api/v1/courses/{course_id}/outcomes", {
          params: { path: { course_id: course.id } },
          body: { code: v.code.trim().toUpperCase(), statement: v.statement.trim(), bloom_level: Number(v.bloom_level), approved: true },
        }),
      ),
    onSuccess: async (co) => {
      await qc.invalidateQueries({ queryKey: qk.course(course.id) });
      toast.success(`${co.code} added. Map it to programme outcomes in the matrix below.`);
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Add a course outcome"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-co" loading={save.isPending}>
            Add CO
          </Button>
        </>
      }
    >
      <form id="add-co" className="space-y-4" onSubmit={handleSubmit((v) => save.mutate(v))} noValidate>
        <div className="grid gap-4 sm:grid-cols-[7rem_1fr]">
          <Field label="Code" htmlFor="co-code" error={formState.errors.code?.message}>
            <Input
              id="co-code"
              {...register("code", {
                validate: (v) => {
                  const c = v.trim().toUpperCase();
                  if (!/^CO\d{1,2}$/.test(c)) return "Use CO followed by a number, e.g. CO6";
                  return !taken.has(c) || `${c} already exists`;
                },
              })}
            />
          </Field>
          <Field label="Bloom's level" htmlFor="co-bloom">
            <Select id="co-bloom" {...register("bloom_level")}>
              {Object.entries(BLOOM_LABEL).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field
          label="Outcome statement"
          htmlFor="co-statement"
          hint="Start with an action verb, e.g. “Apply the Nernst equation to …”"
          error={formState.errors.statement?.message}
        >
          <Textarea
            id="co-statement"
            rows={3}
            {...register("statement", { validate: (v) => v.trim().length >= 5 || "Describe the outcome (at least 5 characters)" })}
          />
        </Field>
      </form>
    </Modal>
  );
}

const STRENGTH_LABEL = ["Not mapped", "Low", "Medium", "High"];
const STRENGTH_CLASS = ["bg-white", "bg-brand-50", "bg-brand-100", "bg-brand-200"];

function CoPoMatrix({ course }: { course: CourseDetail }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { outcomes: pos, isLoading, error, noProgramme } = useCourseProgrammeOutcomes(course.id);
  const saved = useMemo(() => {
    const m: Record<string, number> = {};
    for (const x of course.co_po_mappings) m[`${x.course_outcome_id}:${x.programme_outcome_id}`] = x.strength;
    return m;
  }, [course.co_po_mappings]);
  const [edits, setEdits] = useState<Record<string, number>>({});
  const value = (k: string) => edits[k] ?? saved[k] ?? 0;
  const dirty = Object.entries(edits).some(([k, v]) => v !== (saved[k] ?? 0));

  const save = useMutation({
    mutationFn: () => {
      const shown = new Set(pos.map((p) => p.id));
      const body = [
        // Keep mappings to outcomes of programmes not shown here untouched.
        ...course.co_po_mappings.filter((m) => !shown.has(m.programme_outcome_id)),
        ...course.outcomes.flatMap((co) =>
          pos
            .map((po) => ({ course_outcome_id: co.id, programme_outcome_id: po.id, strength: value(`${co.id}:${po.id}`) }))
            .filter((m) => m.strength > 0),
        ),
      ];
      return unwrap(
        api.PUT("/api/v1/courses/{course_id}/co-po-mappings", { params: { path: { course_id: course.id } }, body }),
      );
    },
    onSuccess: async (rows) => {
      await qc.invalidateQueries({ queryKey: qk.course(course.id) });
      setEdits({});
      toast.success(`CO–PO matrix saved (${rows.length} mapping${rows.length === 1 ? "" : "s"}).`);
    },
    onError: toast.error,
  });

  return (
    <Card>
      <CardHeader
        title="CO–PO matrix"
        description="How strongly each course outcome supports each programme outcome: 1 low, 2 medium, 3 high."
        action={
          pos.length > 0 &&
          course.outcomes.length > 0 && (
            <>
              {dirty && (
                <Button size="sm" variant="ghost" onClick={() => setEdits({})}>
                  Discard
                </Button>
              )}
              <Button size="sm" onClick={() => save.mutate()} disabled={!dirty} loading={save.isPending}>
                Save matrix
              </Button>
            </>
          )
        }
      />
      {error ? (
        <ErrorState error={error} />
      ) : isLoading ? (
        <Spinner />
      ) : noProgramme || pos.length === 0 ? (
        <EmptyState
          icon={<Grid3x3 className="size-6" />}
          title="No programme outcomes to map to"
          description={
            noProgramme
              ? "Your class for this course isn't linked to a programme yet. Ask your admin to set the programme on the class."
              : "The programme has no POs yet. Ask your admin to add them under Programmes & terms."
          }
        />
      ) : course.outcomes.length === 0 ? (
        <p className="text-sm text-slate-500">Add course outcomes first; they become the rows of this matrix.</p>
      ) : (
        <>
          <div className="overflow-x-auto scrollbar-thin">
            <table className="border-collapse text-sm">
              <caption className="sr-only">CO–PO mapping strengths</caption>
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 bg-white px-2 py-2 text-left text-xs font-semibold text-slate-500">
                    CO \ PO
                  </th>
                  {pos.map((po) => (
                    <th key={po.id} scope="col" className="px-1 py-2 text-center text-xs font-semibold text-slate-700" title={`${po.title}: ${po.statement}`}>
                      {po.code}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {course.outcomes.map((co) => (
                  <tr key={co.id}>
                    <th scope="row" className="sticky left-0 bg-white px-2 py-1 text-left text-xs font-semibold text-brand-700" title={co.statement}>
                      {co.code}
                    </th>
                    {pos.map((po) => {
                      const k = `${co.id}:${po.id}`;
                      const v = value(k);
                      const changed = k in edits && edits[k] !== (saved[k] ?? 0);
                      return (
                        <td key={po.id} className="p-1">
                          <select
                            aria-label={`${co.code} to ${po.code} strength`}
                            value={v}
                            onChange={(e) => setEdits((x) => ({ ...x, [k]: Number(e.target.value) }))}
                            className={clsx(
                              "h-9 w-16 rounded-lg border text-center text-sm font-semibold focus:ring-2 focus:ring-brand-200 focus:outline-none",
                              STRENGTH_CLASS[v],
                              changed ? "border-brand-500" : "border-slate-200",
                              v ? "text-brand-900" : "text-slate-400",
                            )}
                          >
                            {[0, 1, 2, 3].map((n) => (
                              <option key={n} value={n}>
                                {n === 0 ? "–" : n}
                              </option>
                            ))}
                          </select>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
            {STRENGTH_LABEL.map((l, i) => (
              <span key={l} className="flex items-center gap-1.5">
                <span className={clsx("size-3 rounded border border-slate-200", STRENGTH_CLASS[i])} aria-hidden />
                {i === 0 ? "–" : i} {l}
              </span>
            ))}
          </div>
          {pos.length > 0 && (
            <ul className="mt-3 grid gap-1 text-xs text-slate-500 sm:grid-cols-2">
              {pos.map((po) => (
                <li key={po.id}>
                  <span className="font-semibold text-slate-700">{po.code}</span> {po.title}
                </li>
              ))}
            </ul>
          )}
          {dirty && (
            <Callout tone="brand" className="mt-3">
              You have unsaved changes to the matrix.
            </Callout>
          )}
        </>
      )}
    </Card>
  );
}
