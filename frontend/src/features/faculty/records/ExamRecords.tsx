/**
 * Everything around the exam itself, on the assessment page: print the paper and marking scheme, download
 * the marks register and CO attainment for Excel, answer revaluation requests, assign a moderator, and check
 * writing integrity.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileDown, FileText, Printer, Scale, ShieldQuestion, UserCheck } from "lucide-react";
import { useState } from "react";

import { api, saveBlob, unwrap } from "@/api/client";
import { Badge, Button, ButtonLink, Card, CardHeader, Select, useToast } from "@/components/ui";

import type { AssessmentDetail } from "../authoring/api";

const WRITTEN = new Set(["short_answer", "long_answer"]);

export function ExamRecords({ a }: { a: AssessmentDetail }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const written = a.items.some((i) => WRITTEN.has(i.question_type));
  const marked = a.status === "closed" || a.status === "results_released" || (a.delivery === "paper" && a.status === "published");
  const released = a.status === "results_released";
  const online = a.delivery === "online";

  const moderation = useQuery({
    queryKey: ["moderation", a.id],
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/moderation", { params: { path: { assessment_id: a.id } } })),
    enabled: written && online && a.status !== "draft",
  });
  const colleagues = useQuery({
    queryKey: ["moderators", a.id],
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/moderators", { params: { path: { assessment_id: a.id } } })),
    enabled: written && online && a.status !== "draft",
  });
  const revaluations = useQuery({
    queryKey: ["revaluations", a.id],
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/revaluations", { params: { path: { assessment_id: a.id } } })),
    enabled: released,
  });
  const assign = useMutation({
    mutationFn: (moderatorId: string | null) =>
      unwrap(
        api.PUT("/api/v1/assessments/{assessment_id}/moderator", {
          params: { path: { assessment_id: a.id } },
          body: { moderator_id: moderatorId },
        }),
      ),
    onSuccess: (m) => {
      void qc.invalidateQueries({ queryKey: ["moderation", a.id] });
      toast.success(m ? `${m.full_name} will second-mark a sample of the written answers.` : "Moderator removed.");
    },
    onError: toast.error,
  });

  const download = async (kind: "marks" | "co") => {
    setBusy(kind);
    try {
      const path = { params: { path: { assessment_id: a.id } }, parseAs: "blob" as const };
      const { data, response, error } =
        kind === "marks"
          ? await api.GET("/api/v1/assessments/{assessment_id}/exports/marks.csv", path)
          : await api.GET("/api/v1/assessments/{assessment_id}/exports/co-attainment.csv", path);
      if (!response.ok || !data) throw new Error(error ? String((error as { detail?: string }).detail ?? "Download failed.") : "Download failed.");
      saveBlob(data as Blob, response, kind === "marks" ? "marks.csv" : "co-attainment.csv");
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  const m = moderation.data;
  const sample = m?.items.reduce((n, i) => n + i.sample_size, 0) ?? 0;
  const done = m?.items.reduce((n, i) => n + i.second_marked, 0) ?? 0;
  const open = m?.items.flatMap((i) => i.disagreements).filter((d) => !d.decision).length ?? 0;
  const pending = revaluations.data?.filter((r) => r.status === "pending").length ?? 0;

  return (
    <Card>
      <CardHeader title="Paper, marks and records" description="Print the paper, hand marks on to the university or ERP, and keep the marking fair." />
      <div className="grid gap-4 md:grid-cols-2">
        <Section icon={<Printer className="size-4" />} title="Question paper">
          <p>University style: CO and Bloom's level for every question, "OR" between internal choices.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <ButtonLink size="sm" variant="secondary" to={`/print/assessments/${a.id}`} target="_blank" icon={<FileText className="size-4" />}>
              Print question paper
            </ButtonLink>
            <ButtonLink size="sm" variant="secondary" to={`/print/assessments/${a.id}?scheme=1`} target="_blank">
              Print marking scheme
            </ButtonLink>
          </div>
        </Section>

        <Section icon={<FileDown className="size-4" />} title="Marks and CO attainment">
          {marked ? (
            <>
              <p>Opens in Excel. Question-wise marks for the university or ERP; CO attainment for NBA / NAAC files.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={busy === "marks"} onClick={() => download("marks")}>
                  Marks register
                </Button>
                <Button size="sm" variant="secondary" loading={busy === "co"} onClick={() => download("co")}>
                  CO attainment
                </Button>
              </div>
            </>
          ) : (
            <p>Available once the test is closed{a.delivery === "paper" ? " or marks are being entered" : ""}.</p>
          )}
        </Section>

        {released && (
          <Section icon={<Scale className="size-4" />} title="Revaluation requests">
            <p>
              {pending
                ? `${pending} request${pending === 1 ? "" : "s"} waiting for your reply.`
                : revaluations.data?.length
                  ? "Every request has been answered."
                  : "Students can ask for an answer to be re-marked for a few days after results."}
            </p>
            {!!revaluations.data?.length && (
              <ButtonLink size="sm" variant={pending ? "primary" : "secondary"} className="mt-2" to={`/faculty/assessments/${a.id}/revaluation`}>
                {pending ? "Answer requests" : "See requests"}
              </ButtonLink>
            )}
          </Section>
        )}

        {written && online && a.status !== "draft" && (
          <Section icon={<UserCheck className="size-4" />} title="Moderation (second marker)">
            <p>A colleague re-marks a sample blind; you settle any big differences.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Select
                aria-label="Moderator"
                className="h-9 w-56 text-sm"
                value={m?.moderator?.id ?? ""}
                disabled={assign.isPending || !colleagues.data}
                onChange={(e) => assign.mutate(e.target.value || null)}
              >
                <option value="">No moderator</option>
                {colleagues.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                  </option>
                ))}
              </Select>
              {m?.moderator && (
                <ButtonLink size="sm" variant={open ? "primary" : "secondary"} to={`/faculty/assessments/${a.id}/moderation`}>
                  {open ? `Settle ${open} disagreement${open === 1 ? "" : "s"}` : "See moderation"}
                </ButtonLink>
              )}
            </div>
            {m?.moderator && (
              <p className="mt-1.5 text-xs text-slate-500">
                {done} of {sample} sample scripts second-marked
                {done ? ` · ${open ? `${open} to settle` : "no open disagreements"}` : ""}
              </p>
            )}
          </Section>
        )}

        {written && online && (a.status === "closed" || released) && (
          <Section icon={<ShieldQuestion className="size-4" />} title="Writing integrity">
            <p>Pasted text, copied answers and chatbot leftovers in written answers: evidence to discuss, never a verdict.</p>
            <ButtonLink size="sm" variant="secondary" className="mt-2" to={`/faculty/assessments/${a.id}/integrity`}>
              Check written answers
            </ButtonLink>
          </Section>
        )}
      </div>
    </Card>
  );
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 p-3.5 text-[13px] text-slate-600">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-900">
        <span className="text-brand-600" aria-hidden>
          {icon}
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}

export function IntegrityLevelBadge({ level }: { level: "strong" | "moderate" | "weak" }) {
  const meta = {
    strong: { tone: "rose" as const, label: "Strong evidence" },
    moderate: { tone: "amber" as const, label: "Some evidence" },
    weak: { tone: "slate" as const, label: "Weak sign" },
  }[level];
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}
