import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, FileText, Megaphone, Save, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";

import { api, unwrap, type Schemas } from "@/api/client";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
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
import { formatDateTime } from "@/lib/format";
import { qk, useInstitution } from "@/lib/queries";

import { PolicyCard } from "./PolicyCard";
import { aqk, EMAIL_RE, PURPOSE_META, refresh } from "./shared";

type Notice = Schemas["NoticeOut"];
type Purpose = Schemas["ConsentPurpose"];

export default function SettingsPage() {
  return (
    <>
      <PageHeader
        title="Institute & privacy"
        description="Institute details, exam and sign-in rules, and the consent notices students see under the DPDP Act, 2023."
      />
      <div className="grid gap-5 lg:grid-cols-5">
        <div className="space-y-5 lg:col-span-2">
          <InstituteCard />
          <PolicyCard />
        </div>
        <div className="lg:col-span-3">
          <NoticesSection />
        </div>
      </div>
    </>
  );
}

/* ---------- Institute details ---------- */

interface InstituteForm {
  name: string;
  city: string;
  state: string;
  affiliating_university: string;
  grievance_officer_email: string;
}

function InstituteCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const institution = useInstitution();
  const { register, handleSubmit, reset, formState } = useForm<InstituteForm>();
  const errors = formState.errors;
  useEffect(() => {
    const i = institution.data;
    if (i)
      reset({
        name: i.name,
        city: i.city ?? "",
        state: i.state ?? "",
        affiliating_university: i.affiliating_university ?? "",
        grievance_officer_email: i.grievance_officer_email ?? "",
      });
  }, [institution.data, reset]);

  const save = useMutation({
    mutationFn: (v: InstituteForm) =>
      unwrap(
        api.PUT("/api/v1/auth/me/institution", {
          body: {
            name: v.name.trim(),
            city: v.city.trim() || null,
            state: v.state.trim() || null,
            affiliating_university: v.affiliating_university.trim() || null,
            grievance_officer_email: v.grievance_officer_email.trim() || null,
          },
        }),
      ),
    onSuccess: (i) => {
      qc.setQueryData(qk.institution, i);
      toast.success("Institute details saved.");
    },
    onError: toast.error,
  });

  return (
    <Card>
      <CardHeader title="Institute details" description="Shown on student screens and in data exports." />
      {institution.error ? (
        <ErrorState error={institution.error} onRetry={() => institution.refetch()} />
      ) : !institution.data ? (
        <Spinner />
      ) : (
        <form noValidate onSubmit={handleSubmit((v) => save.mutate(v))} className="space-y-4" aria-label="Institute details">
          <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 text-[13px] text-slate-600">
            <Building2 className="size-5 shrink-0 text-slate-400" aria-hidden />
            <span>
              Institute code <span className="font-semibold text-slate-900">{institution.data.code}</span> · Time zone{" "}
              <span className="font-semibold text-slate-900">{institution.data.timezone}</span>
            </span>
          </div>
          <Field label="Institute name" htmlFor="inst-name" required error={errors.name?.message}>
            <Input
              id="inst-name"
              aria-invalid={!!errors.name}
              {...register("name", { validate: (v) => (v.trim().length >= 3 && v.trim().length <= 200) || "3–200 characters" })}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="City" htmlFor="inst-city">
              <Input id="inst-city" {...register("city", { maxLength: 100 })} />
            </Field>
            <Field label="State" htmlFor="inst-state">
              <Input id="inst-state" {...register("state", { maxLength: 100 })} />
            </Field>
          </div>
          <Field
            label="Affiliating university"
            htmlFor="inst-university"
            hint="For example, Visvesvaraya Technological University."
          >
            <Input id="inst-university" {...register("affiliating_university", { maxLength: 200 })} />
          </Field>
          <Field
            label="Grievance Officer email"
            htmlFor="inst-grievance"
            error={errors.grievance_officer_email?.message}
            hint="Required by the DPDP Act: students contact this person about their data."
          >
            <Input
              id="inst-grievance"
              type="email"
              aria-invalid={!!errors.grievance_officer_email}
              {...register("grievance_officer_email", {
                validate: (v) => !v.trim() || EMAIL_RE.test(v.trim()) || "Enter a valid email address",
              })}
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={save.isPending} disabled={!formState.isDirty} icon={<Save className="size-4" />}>
              Save details
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

/* ---------- Consent notices ---------- */

const PURPOSES = Object.keys(PURPOSE_META) as Purpose[];

/** Suggest the next version string, e.g. 2026.1 → 2026.2. */
function nextVersion(current?: string) {
  const year = new Date().getFullYear();
  if (!current) return `${year}.1`;
  const m = /^(\d{4})\.(\d+)$/.exec(current);
  if (!m) return "";
  return Number(m[1]) === year ? `${year}.${Number(m[2]) + 1}` : `${year}.1`;
}

function NoticesSection() {
  const [publishing, setPublishing] = useState<Purpose | null>(null);
  const notices = useQuery({ queryKey: aqk.notices, queryFn: () => unwrap(api.GET("/api/v1/privacy/notices")) });

  const byPurpose = (p: Purpose) =>
    (notices.data ?? []).filter((n) => n.purpose === p).sort((a, b) => b.effective_from.localeCompare(a.effective_from));

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
        <div>
          <h2 className="text-[15px] font-semibold text-slate-900">Consent notices</h2>
          <p className="text-[13px] text-slate-500">
            Students read the current version before giving consent. Publishing a new version keeps old ones on record, so every
            consent stays linked to the exact text the student agreed to.
          </p>
        </div>
      </div>
      {notices.error ? (
        <ErrorState error={notices.error} onRetry={() => notices.refetch()} />
      ) : notices.isLoading ? (
        <Spinner />
      ) : (
        PURPOSES.map((p) => <PurposeCard key={p} purpose={p} notices={byPurpose(p)} onPublish={() => setPublishing(p)} />)
      )}
      <PublishModal
        purpose={publishing}
        current={publishing ? byPurpose(publishing)[0] : undefined}
        existingVersions={publishing ? byPurpose(publishing).map((n) => n.version) : []}
        onClose={() => setPublishing(null)}
      />
    </div>
  );
}

function PurposeCard({ purpose, notices, onPublish }: { purpose: Purpose; notices: Notice[]; onPublish: () => void }) {
  const [current, ...previous] = notices;
  const meta = PURPOSE_META[purpose];
  return (
    <Card data-testid={`notices-${purpose}`}>
      <CardHeader
        title={meta.label}
        description={meta.description}
        action={
          <Button
            size="sm"
            variant={current ? "secondary" : "primary"}
            icon={<Megaphone className="size-4" />}
            onClick={onPublish}
            aria-label={`Publish new version of ${meta.label}`}
          >
            {current ? "Publish new version" : "Publish notice"}
          </Button>
        }
      />
      {!current ? (
        <EmptyState
          className="rounded-xl border border-dashed border-amber-200 bg-amber-50/40"
          icon={<FileText className="size-6" />}
          title="Not published yet"
          description="Students can't consent to this purpose until a notice is published."
        />
      ) : (
        <>
          <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-4" data-testid="current-notice">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Badge tone="teal" dot>
                Current
              </Badge>
              <span className="text-sm font-semibold text-slate-900">Version {current.version}</span>
              <span className="text-xs text-slate-500">
                {current.language} · effective {formatDateTime(current.effective_from)}
              </span>
            </div>
            <p className="text-[13px] leading-relaxed whitespace-pre-line text-slate-700">{current.body}</p>
          </div>
          {previous.length > 0 && (
            <details className="group mt-3">
              <summary className="cursor-pointer text-[13px] font-semibold text-brand-700 hover:underline">
                Previous versions ({previous.length})
              </summary>
              <ul className="mt-2 space-y-2">
                {previous.map((n) => (
                  <li key={n.id} className="rounded-xl border border-slate-200 p-3">
                    <p className="text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">Version {n.version}</span> · {n.language} · effective{" "}
                      {formatDateTime(n.effective_from)}
                    </p>
                    <p className="mt-1 text-[13px] whitespace-pre-line text-slate-600">{n.body}</p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </Card>
  );
}

interface NoticeForm {
  version: string;
  language: string;
  body: string;
}

function PublishModal({
  purpose,
  current,
  existingVersions,
  onClose,
}: {
  purpose: Purpose | null;
  current?: Notice;
  existingVersions: string[];
  onClose: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [pending, setPending] = useState<NoticeForm | null>(null);
  const { register, handleSubmit, reset, watch, formState } = useForm<NoticeForm>();
  const errors = formState.errors;
  const bodyLength = (watch("body") ?? "").trim().length;
  useEffect(() => {
    if (purpose)
      reset({ version: nextVersion(current?.version), language: current?.language ?? "en-IN", body: current?.body ?? "" });
  }, [purpose, current, reset]);

  const publish = useMutation({
    mutationFn: (v: NoticeForm) =>
      unwrap(
        api.POST("/api/v1/privacy/notices", {
          body: { purpose: purpose!, version: v.version.trim(), language: v.language, body: v.body.trim() },
        }),
      ),
    onSuccess: (n) => {
      toast.success(`Version ${n.version} published.`);
      refresh(qc, aqk.notices, aqk.overview);
      setPending(null);
      onClose();
    },
    onError: (e) => {
      setPending(null);
      toast.error(e);
    },
  });

  const label = purpose ? PURPOSE_META[purpose].label : "";
  return (
    <>
      <Modal
        open={!!purpose && !pending}
        onClose={onClose}
        title={current ? "Publish new notice version" : "Publish notice"}
        description={label}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="notice-form" icon={<Megaphone className="size-4" />}>
              Review & publish
            </Button>
          </>
        }
      >
        <form id="notice-form" noValidate onSubmit={handleSubmit((v) => setPending(v))} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Version"
              htmlFor="notice-version"
              required
              error={errors.version?.message}
              hint={current ? `Current is ${current.version}` : undefined}
            >
              <Input
                id="notice-version"
                aria-invalid={!!errors.version}
                {...register("version", {
                  validate: (v) => {
                    const t = v.trim();
                    if (!t) return "Enter a version, e.g. 2026.2";
                    if (t.length > 16) return "Up to 16 characters";
                    if (existingVersions.includes(t)) return `Version ${t} already exists`;
                    return true;
                  },
                })}
              />
            </Field>
            <Field label="Language" htmlFor="notice-language">
              <Select id="notice-language" {...register("language")}>
                <option value="en-IN">English (en-IN)</option>
                <option value="hi-IN">Hindi (hi-IN)</option>
                <option value="kn-IN">Kannada (kn-IN)</option>
                <option value="ta-IN">Tamil (ta-IN)</option>
                <option value="te-IN">Telugu (te-IN)</option>
                <option value="mr-IN">Marathi (mr-IN)</option>
              </Select>
            </Field>
          </div>
          <Field
            label="Notice text"
            htmlFor="notice-body"
            required
            error={errors.body?.message}
            hint={`${bodyLength} / 10,000 characters. Say what is recorded, why, and how to withdraw consent.`}
          >
            <Textarea
              id="notice-body"
              rows={9}
              aria-invalid={!!errors.body}
              {...register("body", {
                validate: (v) => {
                  const n = v.trim().length;
                  if (n < 20) return "Write at least 20 characters";
                  if (n > 10_000) return "Up to 10,000 characters";
                  return true;
                },
              })}
            />
          </Field>
        </form>
      </Modal>
      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={() => pending && publish.mutate(pending)}
        loading={publish.isPending}
        title={`Publish version ${pending?.version ?? ""}?`}
        message={`It becomes the current ${label.toLowerCase()} notice right away. Published versions can't be edited or removed.`}
        confirmLabel="Publish"
      />
    </>
  );
}
