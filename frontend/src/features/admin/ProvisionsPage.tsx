import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Accessibility, Clock, Info, Plus, Search, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useSearchParams } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Textarea,
  useToast,
} from "@/components/ui";
import { formatDate } from "@/lib/format";

import { ACCOMMODATION_LABEL, aqk, SearchBox, todayIst, UGC_MULTIPLIER, useDebounced, type UserOut, refresh } from "./shared";

export default function ProvisionsPage() {
  const [params, setParams] = useSearchParams();
  const studentId = params.get("student");
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 300);

  const results = useQuery({
    queryKey: [...aqk.users, { role: "student", search: q, limit: 8 }],
    queryFn: () => unwrap(api.GET("/api/v1/users", { params: { query: { role: "student", search: q, limit: 8 } } })),
    enabled: q.length >= 2,
  });
  const student = useQuery({
    queryKey: aqk.user(studentId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/users/{user_id}", { params: { path: { user_id: studentId! } } })),
    enabled: !!studentId,
  });

  const pick = (u: UserOut) => {
    setParams({ student: u.id });
    setSearch("");
  };

  return (
    <>
      <PageHeader
        title="PwD provisions"
        description="Record reasonable accommodations for students with disabilities, such as compensatory time or a scribe."
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Find a student" description="Search by name, email or roll number." />
            <SearchBox
              id="provision-search"
              label="Search students"
              value={search}
              onChange={setSearch}
              placeholder="e.g. 24CSE1008"
            />
            {q.length >= 2 && (
              <div className="mt-3">
                {results.isLoading ? (
                  <Spinner />
                ) : results.error ? (
                  <ErrorState error={results.error} />
                ) : !results.data?.items.length ? (
                  <p className="py-4 text-center text-sm text-slate-500">No students match “{q}”.</p>
                ) : (
                  <ul className="space-y-1" aria-label="Matching students">
                    {results.data.items.map((u) => (
                      <li key={u.id}>
                        <button
                          type="button"
                          onClick={() => pick(u)}
                          className={clsx(
                            "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-slate-50",
                            u.id === studentId && "bg-brand-50",
                          )}
                        >
                          <Avatar name={u.full_name} size="sm" />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-slate-900">{u.full_name}</span>
                            <span className="block font-mono text-xs text-slate-500">{u.student_profile?.roll_number}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Card>
          <Callout tone="sky" icon={<Info className="size-4" />} title="How the time multiplier works">
            It extends the time limit of any timed assessment the student starts while the provision is valid. Pathwise also
            scales the expected time per question by the same factor, so timing analytics (for example "rushed" or "slow") stay
            fair and the student isn't flagged for using the extra time they're entitled to.
          </Callout>
        </div>

        <div className="lg:col-span-2">
          {!studentId ? (
            <Card>
              <EmptyState
                icon={<Search className="size-6" />}
                title="Search for a student to begin"
                description="You'll see their current provisions and can add a new one."
              />
            </Card>
          ) : student.error ? (
            <ErrorState error={student.error} onRetry={() => student.refetch()} />
          ) : !student.data ? (
            <Card>
              <Spinner />
            </Card>
          ) : student.data.role !== "student" ? (
            <Callout tone="amber" title="Not a student">
              Provisions can only be recorded for students.
            </Callout>
          ) : (
            <StudentProvisions student={student.data} />
          )}
        </div>
      </div>
    </>
  );
}

function provisionStatus(a: Schemas["AccommodationOut"]) {
  const today = todayIst();
  if (a.valid_from > today) return { label: "Starts later", tone: "slate" as const };
  if (a.valid_to && a.valid_to < today) return { label: "Expired", tone: "slate" as const };
  return { label: "Active", tone: "teal" as const };
}

function StudentProvisions({ student }: { student: UserOut }) {
  const [adding, setAdding] = useState(false);
  const list = useQuery({
    queryKey: aqk.accommodations(student.id),
    queryFn: () =>
      unwrap(api.GET("/api/v1/students/{student_id}/accommodations", { params: { path: { student_id: student.id } } })),
  });
  useEffect(() => setAdding(false), [student.id]);

  return (
    <Card>
      <div className="mb-5 flex flex-wrap items-center gap-4">
        <Avatar name={student.full_name} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-slate-900">{student.full_name}</h2>
          <p className="text-sm text-slate-500">
            <span className="font-mono">{student.student_profile?.roll_number}</span> · {student.email}
          </p>
        </div>
        {!adding && (
          <Button icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
            Add provision
          </Button>
        )}
      </div>

      {adding && <AddProvisionForm studentId={student.id} onDone={() => setAdding(false)} />}

      <h3 className="mb-2 text-sm font-semibold text-slate-800">Provisions on record</h3>
      {list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isLoading ? (
        <Spinner />
      ) : !list.data?.length ? (
        <EmptyState
          className="rounded-xl border border-dashed border-slate-200"
          icon={<UserRound className="size-6" />}
          title="No provisions recorded"
          description="Add one when the PwD Cell or a medical certificate confirms an accommodation."
        />
      ) : (
        <ul className="space-y-3" aria-label="Provisions">
          {[...list.data]
            .sort((a, b) => b.valid_from.localeCompare(a.valid_from))
            .map((a) => {
              const status = provisionStatus(a);
              return (
                <li key={a.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Accessibility className="size-4 text-brand-600" aria-hidden />
                    <span className="text-sm font-semibold text-slate-900">{ACCOMMODATION_LABEL[a.kind]}</span>
                    {a.time_multiplier > 1 && (
                      <Badge tone="brand">
                        <Clock className="size-3" aria-hidden />
                        {a.time_multiplier.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}× time
                      </Badge>
                    )}
                    <Badge tone={status.tone} dot>
                      {status.label}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-[13px] text-slate-600">
                    {formatDate(a.valid_from)} – {a.valid_to ? formatDate(a.valid_to) : "no end date"} · Source: {a.source}
                  </p>
                  {a.notes && <p className="mt-1 text-[13px] text-slate-500">{a.notes}</p>}
                </li>
              );
            })}
        </ul>
      )}
    </Card>
  );
}

interface ProvisionForm {
  kind: Schemas["AccommodationKind"];
  time_multiplier: string;
  valid_from: string;
  valid_to: string;
  source: string;
  notes: string;
}

function AddProvisionForm({ studentId, onDone }: { studentId: string; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { register, handleSubmit, setValue, watch, formState } = useForm<ProvisionForm>({
    defaultValues: {
      kind: "compensatory_time",
      time_multiplier: String(UGC_MULTIPLIER),
      valid_from: todayIst(),
      valid_to: "",
      source: "PwD Cell",
      notes: "",
    },
  });
  const errors = formState.errors;
  const multiplier = Number(watch("time_multiplier"));

  const add = useMutation({
    mutationFn: (v: ProvisionForm) =>
      unwrap(
        api.POST("/api/v1/students/{student_id}/accommodations", {
          params: { path: { student_id: studentId } },
          body: {
            kind: v.kind,
            time_multiplier: Number(v.time_multiplier),
            valid_from: v.valid_from,
            valid_to: v.valid_to || null,
            source: v.source.trim() || "PwD Cell",
            notes: v.notes.trim() || null,
          },
        }),
      ),
    onSuccess: (a) => {
      toast.success(`${ACCOMMODATION_LABEL[a.kind]} provision added.`);
      refresh(qc, aqk.accommodations(studentId), aqk.overview);
      onDone();
    },
    onError: toast.error,
  });

  return (
    <form
      noValidate
      aria-label="Add provision"
      onSubmit={handleSubmit((v) => add.mutate(v))}
      className="mb-6 space-y-4 rounded-xl border border-brand-100 bg-brand-50/40 p-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Kind" htmlFor="prov-kind" required>
          <Select id="prov-kind" {...register("kind")}>
            {Object.entries(ACCOMMODATION_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Time multiplier"
          htmlFor="prov-multiplier"
          required
          error={errors.time_multiplier?.message}
          hint={
            Number.isFinite(multiplier) && multiplier >= 1
              ? `A 60-minute test becomes ${Math.round(60 * multiplier)} minutes.`
              : undefined
          }
        >
          <Input
            id="prov-multiplier"
            type="number"
            step={0.001}
            min={1}
            max={3}
            aria-invalid={!!errors.time_multiplier}
            {...register("time_multiplier", {
              validate: (v) => {
                const n = Number(v);
                return (v !== "" && n >= 1 && n <= 3) || "Enter a value from 1.0 (no extra time) to 3.0";
              },
            })}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="subtle"
          onClick={() => setValue("time_multiplier", String(UGC_MULTIPLIER), { shouldValidate: true })}
        >
          UGC compensatory time: 20 min per hour (1.333×)
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setValue("time_multiplier", "1", { shouldValidate: true })}>
          No extra time (1.0×)
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Valid from" htmlFor="prov-from" required error={errors.valid_from?.message}>
          <Input
            id="prov-from"
            type="date"
            aria-invalid={!!errors.valid_from}
            {...register("valid_from", { required: "Choose a start date" })}
          />
        </Field>
        <Field label="Valid to" htmlFor="prov-to" error={errors.valid_to?.message} hint="Leave empty if it has no end date.">
          <Input
            id="prov-to"
            type="date"
            aria-invalid={!!errors.valid_to}
            {...register("valid_to", {
              validate: (v, all) => !v || !all.valid_from || v >= all.valid_from || "End date can't be before the start date",
            })}
          />
        </Field>
      </div>
      <Field label="Source" htmlFor="prov-source" hint="Who confirmed it, e.g. PwD Cell or a medical board certificate.">
        <Input id="prov-source" {...register("source", { maxLength: { value: 100, message: "Up to 100 characters" } })} />
      </Field>
      <Field label="Notes" htmlFor="prov-notes">
        <Textarea id="prov-notes" rows={2} {...register("notes")} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={add.isPending}>
          Save provision
        </Button>
      </div>
    </form>
  );
}
