import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { CalendarRange, GraduationCap, Plus, Target } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";

import { api, unwrap, type Schemas } from "@/api/client";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Textarea,
  useToast,
} from "@/components/ui";
import { formatDate } from "@/lib/format";

import { aqk, TERM_TYPE_LABEL, todayIst, useProgrammes, useTerms, refresh } from "./shared";

type Programme = Schemas["ProgrammeOut"];

export default function AcademicsPage() {
  const programmes = useProgrammes();
  const terms = useTerms();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [programmeOpen, setProgrammeOpen] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const selected = programmes.data?.find((p) => p.id === selectedId) ?? programmes.data?.[0];

  return (
    <>
      <PageHeader
        title="Programmes & terms"
        description="Degree programmes with their Programme Outcomes, and the academic terms classes run in."
        actions={
          <>
            <Button variant="secondary" icon={<CalendarRange className="size-4" />} onClick={() => setTermOpen(true)}>
              Add term
            </Button>
            <Button icon={<Plus className="size-4" />} onClick={() => setProgrammeOpen(true)}>
              Add programme
            </Button>
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <Card padded={false}>
          <div className="p-5 pb-3">
            <CardHeader className="mb-0" title="Programmes" description="Select one to see its outcomes." />
          </div>
          {programmes.error ? (
            <div className="px-5">
              <ErrorState error={programmes.error} onRetry={() => programmes.refetch()} />
            </div>
          ) : programmes.isLoading ? (
            <Spinner />
          ) : !programmes.data?.length ? (
            <EmptyState
              icon={<GraduationCap className="size-6" />}
              title="No programmes yet"
              description="Add your first degree programme, such as B.Tech CSE."
              action={<Button onClick={() => setProgrammeOpen(true)}>Add programme</Button>}
            />
          ) : (
            <ul className="space-y-1 px-3 pb-3" aria-label="Programmes">
              {programmes.data.map((p) => {
                const active = p.id === selected?.id;
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedId(p.id)}
                      className={clsx(
                        "w-full rounded-xl px-3 py-2.5 text-left transition-colors",
                        active ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-slate-50",
                      )}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className={clsx("text-sm font-semibold", active ? "text-brand-800" : "text-slate-900")}>
                          {p.code}
                        </span>
                        <Badge tone="slate">
                          {p.degree} · {p.duration_years} yr
                        </Badge>
                      </span>
                      <span className="mt-0.5 block text-[13px] text-slate-500">{p.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div className="lg:col-span-2">{selected && <OutcomesCard programme={selected} />}</div>

        <Card className="lg:col-span-3" padded={false}>
          <div className="p-5 pb-3">
            <CardHeader
              className="mb-0"
              title="Academic terms"
              description="Odd semesters usually run July–December, even semesters January–June."
              action={
                <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setTermOpen(true)}>
                  Add term
                </Button>
              }
            />
          </div>
          {terms.error ? (
            <div className="px-5 pb-5">
              <ErrorState error={terms.error} onRetry={() => terms.refetch()} />
            </div>
          ) : terms.isLoading ? (
            <Spinner />
          ) : (
            <DataTable
              caption="Academic terms"
              rows={[...(terms.data ?? [])].sort((a, b) => b.starts_on.localeCompare(a.starts_on))}
              rowKey={(t) => t.id}
              empty={
                <EmptyState
                  icon={<CalendarRange className="size-6" />}
                  title="No terms yet"
                  description="Create the current semester so you can schedule classes."
                  action={<Button onClick={() => setTermOpen(true)}>Add term</Button>}
                />
              }
              columns={[
                { key: "name", header: "Term", cell: (t) => <span className="font-semibold text-slate-900">{t.name}</span> },
                { key: "year", header: "Academic year", cell: (t) => t.academic_year, hideOnMobile: true },
                { key: "type", header: "Type", cell: (t) => <Badge tone="sky">{TERM_TYPE_LABEL[t.term_type]}</Badge> },
                {
                  key: "dates",
                  header: "Dates",
                  cell: (t) => (
                    <span className="text-[13px] text-slate-600">
                      {formatDate(t.starts_on)} – {formatDate(t.ends_on)}
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: "Status",
                  hideOnMobile: true,
                  cell: (t) => {
                    const today = todayIst();
                    if (today < t.starts_on) return <Badge tone="slate">Upcoming</Badge>;
                    if (today > t.ends_on) return <Badge tone="slate">Ended</Badge>;
                    return (
                      <Badge tone="teal" dot>
                        Current
                      </Badge>
                    );
                  },
                },
              ]}
            />
          )}
        </Card>
      </div>

      <ProgrammeModal open={programmeOpen} onClose={() => setProgrammeOpen(false)} onCreated={(p) => setSelectedId(p.id)} />
      <TermModal open={termOpen} onClose={() => setTermOpen(false)} />
    </>
  );
}

/* ---------- Programme outcomes ---------- */

function OutcomesCard({ programme }: { programme: Programme }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const outcomes = useQuery({
    queryKey: aqk.outcomes(programme.id),
    queryFn: () =>
      unwrap(api.GET("/api/v1/programmes/{programme_id}/outcomes", { params: { path: { programme_id: programme.id } } })),
  });
  const { register, handleSubmit, reset, formState } = useForm<Schemas["ProgrammeOutcomeCreate"]>({
    defaultValues: { code: "", title: "", statement: "" },
  });
  const errors = formState.errors;
  const add = useMutation({
    mutationFn: (body: Schemas["ProgrammeOutcomeCreate"]) =>
      unwrap(
        api.POST("/api/v1/programmes/{programme_id}/outcomes", {
          params: { path: { programme_id: programme.id } },
          body: { code: body.code.trim().toUpperCase(), title: body.title.trim(), statement: body.statement.trim() },
        }),
      ),
    onSuccess: (o) => {
      toast.success(`${o.code} added to ${programme.code}.`);
      refresh(qc, aqk.outcomes(programme.id));
      reset({ code: "", title: "", statement: "" });
      setAdding(false);
    },
    onError: toast.error,
  });

  const sorted = [...(outcomes.data ?? [])].sort((a, b) => {
    const rank = (c: string) => (c.startsWith("PSO") ? 100 : 0) + Number(c.replace(/\D/g, ""));
    return rank(a.code) - rank(b.code);
  });

  return (
    <Card className="h-full">
      <CardHeader
        title={`Programme outcomes · ${programme.code}`}
        description="POs and PSOs that course outcomes (COs) map to for NBA/NAAC attainment."
        action={
          !adding && (
            <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
              Add outcome
            </Button>
          )
        }
      />
      {adding && (
        <form
          noValidate
          onSubmit={handleSubmit((v) => add.mutate(v))}
          className="mb-4 space-y-3 rounded-xl border border-brand-100 bg-brand-50/40 p-4"
          aria-label="Add programme outcome"
        >
          <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
            <Field label="Code" htmlFor="po-code" required error={errors.code?.message}>
              <Input
                id="po-code"
                placeholder="PO3"
                aria-invalid={!!errors.code}
                {...register("code", {
                  required: "Enter a code",
                  pattern: { value: /^(PO|PSO)\d{1,2}$/i, message: "Use PO1–PO99 or PSO1–PSO99" },
                  validate: (v) =>
                    !outcomes.data?.some((o) => o.code === v.trim().toUpperCase()) || `${v.trim().toUpperCase()} already exists`,
                })}
              />
            </Field>
            <Field label="Title" htmlFor="po-title" required error={errors.title?.message}>
              <Input
                id="po-title"
                placeholder="Design/development of solutions"
                aria-invalid={!!errors.title}
                {...register("title", { validate: (v) => v.trim().length >= 2 || "Enter a short title" })}
              />
            </Field>
          </div>
          <Field label="Statement" htmlFor="po-statement" required error={errors.statement?.message}>
            <Textarea
              id="po-statement"
              rows={3}
              aria-invalid={!!errors.statement}
              {...register("statement", { validate: (v) => v.trim().length >= 5 || "Write the full outcome statement" })}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={add.isPending}>
              Save outcome
            </Button>
          </div>
        </form>
      )}
      {outcomes.error ? (
        <ErrorState error={outcomes.error} onRetry={() => outcomes.refetch()} />
      ) : outcomes.isLoading ? (
        <Spinner />
      ) : !sorted.length ? (
        <EmptyState
          icon={<Target className="size-6" />}
          title="No outcomes yet"
          description="Add the programme's POs and PSOs so faculty can map course outcomes to them."
        />
      ) : (
        <ul className="divide-y divide-slate-100" aria-label={`Outcomes of ${programme.code}`}>
          {sorted.map((o) => (
            <li key={o.id} className="flex gap-3 py-3 first:pt-0">
              <Badge tone={o.code.startsWith("PSO") ? "violet" : "brand"} className="mt-0.5 h-fit w-14 shrink-0 justify-center">
                {o.code}
              </Badge>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900">{o.title}</p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-slate-600">{o.statement}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/* ---------- Create programme ---------- */

interface ProgrammeForm {
  code: string;
  name: string;
  degree: string;
  duration_years: string;
}

function ProgrammeModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (p: Programme) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { register, handleSubmit, reset, formState } = useForm<ProgrammeForm>();
  const errors = formState.errors;
  useEffect(() => {
    if (open) reset({ code: "", name: "", degree: "B.Tech", duration_years: "4" });
  }, [open, reset]);
  const create = useMutation({
    mutationFn: (v: ProgrammeForm) =>
      unwrap(
        api.POST("/api/v1/programmes", {
          body: {
            code: v.code.trim().toUpperCase(),
            name: v.name.trim(),
            degree: v.degree.trim(),
            duration_years: Number(v.duration_years),
          },
        }),
      ),
    onSuccess: (p) => {
      toast.success(`Programme ${p.code} created. Add its outcomes next.`);
      refresh(qc, aqk.programmes, aqk.overview);
      onCreated(p);
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add programme"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="programme-form" loading={create.isPending}>
            Create programme
          </Button>
        </>
      }
    >
      <form id="programme-form" noValidate onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Programme code" htmlFor="prog-code" required error={errors.code?.message}>
            <Input
              id="prog-code"
              placeholder="BTECH-ECE"
              aria-invalid={!!errors.code}
              {...register("code", {
                validate: (v) => (v.trim().length >= 2 && v.trim().length <= 32) || "2–32 characters",
              })}
            />
          </Field>
          <Field label="Degree" htmlFor="prog-degree" required error={errors.degree?.message}>
            <Input
              id="prog-degree"
              placeholder="B.Tech"
              aria-invalid={!!errors.degree}
              {...register("degree", { validate: (v) => v.trim().length >= 1 || "Enter the degree" })}
            />
          </Field>
        </div>
        <Field label="Programme name" htmlFor="prog-name" required error={errors.name?.message}>
          <Input
            id="prog-name"
            placeholder="B.Tech Electronics & Communication Engineering"
            aria-invalid={!!errors.name}
            {...register("name", { validate: (v) => v.trim().length >= 2 || "Enter the programme name" })}
          />
        </Field>
        <Field label="Duration (years)" htmlFor="prog-duration" required error={errors.duration_years?.message}>
          <Select id="prog-duration" {...register("duration_years")}>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n} year{n === 1 ? "" : "s"}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Modal>
  );
}

/* ---------- Create term ---------- */

interface TermForm {
  name: string;
  academic_year: string;
  term_type: Schemas["TermType"];
  starts_on: string;
  ends_on: string;
}

function suggestedTermName(type: Schemas["TermType"], year: string) {
  const label = { odd: "Odd Semester", even: "Even Semester", summer: "Summer Term" }[type];
  return /^\d{4}-\d{2}$/.test(year) ? `${label} ${year}` : "";
}

function TermModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { register, handleSubmit, reset, watch, setValue, formState } = useForm<TermForm>();
  const errors = formState.errors;
  const type = watch("term_type");
  const year = watch("academic_year");
  const suggestion = type ? suggestedTermName(type, year ?? "") : "";
  useEffect(() => {
    if (open) reset({ name: "", academic_year: "", term_type: "even", starts_on: "", ends_on: "" });
  }, [open, reset]);
  const create = useMutation({
    mutationFn: (v: TermForm) => unwrap(api.POST("/api/v1/terms", { body: { ...v, name: v.name.trim() } })),
    onSuccess: (t) => {
      toast.success(`${t.name} created.`);
      refresh(qc, aqk.terms, aqk.overview);
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add academic term"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="term-form" loading={create.isPending}>
            Create term
          </Button>
        </>
      }
    >
      <form id="term-form" noValidate onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Term type" htmlFor="term-type" required>
            <Select id="term-type" {...register("term_type")}>
              <option value="odd">Odd semester</option>
              <option value="even">Even semester</option>
              <option value="summer">Summer term</option>
            </Select>
          </Field>
          <Field label="Academic year" htmlFor="term-year" required error={errors.academic_year?.message} hint="Format 2026-27">
            <Input
              id="term-year"
              placeholder="2026-27"
              aria-invalid={!!errors.academic_year}
              {...register("academic_year", {
                required: "Enter the academic year",
                pattern: { value: /^\d{4}-\d{2}$/, message: "Use the format 2026-27" },
              })}
            />
          </Field>
        </div>
        <Field
          label="Term name"
          htmlFor="term-name"
          required
          error={errors.name?.message}
          hint="For example, Even Semester 2026-27"
        >
          <Input
            id="term-name"
            placeholder="Even Semester 2026-27"
            aria-invalid={!!errors.name}
            {...register("name", { validate: (v) => (v.trim().length >= 3 && v.trim().length <= 64) || "3–64 characters" })}
          />
        </Field>
        {suggestion && watch("name") !== suggestion && (
          <Button
            size="sm"
            variant="subtle"
            className="-mt-2"
            onClick={() => setValue("name", suggestion, { shouldValidate: true })}
          >
            Use “{suggestion}”
          </Button>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts on" htmlFor="term-start" required error={errors.starts_on?.message}>
            <Input
              id="term-start"
              type="date"
              aria-invalid={!!errors.starts_on}
              {...register("starts_on", { required: "Choose a start date" })}
            />
          </Field>
          <Field label="Ends on" htmlFor="term-end" required error={errors.ends_on?.message}>
            <Input
              id="term-end"
              type="date"
              aria-invalid={!!errors.ends_on}
              {...register("ends_on", {
                required: "Choose an end date",
                validate: (v, all) => !all.starts_on || v > all.starts_on || "End date must be after the start date",
              })}
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}
