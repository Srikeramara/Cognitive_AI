import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Info, UserPlus, Users, XCircle } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  Modal,
  PageHeader,
  Spinner,
  StatCard,
  Textarea,
  useToast,
} from "@/components/ui";
import { humanise } from "@/lib/format";
import { qk } from "@/lib/queries";

import { aqk, SearchBox, refresh } from "./shared";

/** Split pasted roll numbers on commas, whitespace or semicolons; de-duplicated, upper-cased. */
export function parseRollNumbers(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((r) => r.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
}

export default function ClassDetailPage() {
  const { offeringId = "" } = useParams();
  const [search, setSearch] = useState("");
  const [enrolOpen, setEnrolOpen] = useState(false);

  const offering = useQuery({
    queryKey: qk.offering(offeringId),
    queryFn: () => unwrap(api.GET("/api/v1/offerings/{offering_id}", { params: { path: { offering_id: offeringId } } })),
  });
  const roster = useQuery({
    queryKey: aqk.roster(offeringId),
    queryFn: () => unwrap(api.GET("/api/v1/offerings/{offering_id}/students", { params: { path: { offering_id: offeringId } } })),
  });

  const term = search.trim().toLowerCase();
  const rows = (roster.data ?? [])
    .filter(
      (s) =>
        !term ||
        s.full_name.toLowerCase().includes(term) ||
        s.roll_number.toLowerCase().includes(term) ||
        s.email.toLowerCase().includes(term),
    )
    .sort((a, b) => a.roll_number.localeCompare(b.roll_number));

  if (offering.error) return <ErrorState error={offering.error} onRetry={() => offering.refetch()} />;
  const o = offering.data;

  return (
    <>
      <PageHeader
        title={o ? `${o.course_code} · Section ${o.section}` : "Class"}
        description={o ? `${o.course_title} · ${o.term_name} · taught by ${o.faculty_name}` : undefined}
        breadcrumbs={[{ label: "Classes", to: "/admin/classes" }, { label: o ? `${o.course_code} ${o.section}` : "…" }]}
        actions={
          <Button icon={<UserPlus className="size-4" />} onClick={() => setEnrolOpen(true)}>
            Enrol students
          </Button>
        }
      />

      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900">Roster</h2>
            <p className="text-[13px] text-slate-500">
              {roster.data ? `${roster.data.length} student${roster.data.length === 1 ? "" : "s"} enrolled` : "Loading…"}
            </p>
          </div>
          <SearchBox
            id="roster-search"
            label="Search roster"
            value={search}
            onChange={setSearch}
            placeholder="Search name, roll number or email"
            className="w-full sm:w-80"
          />
        </div>
        {roster.error ? (
          <div className="p-4">
            <ErrorState error={roster.error} onRetry={() => roster.refetch()} />
          </div>
        ) : roster.isLoading ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Class roster"
            rows={rows}
            rowKey={(s) => s.student_id}
            empty={
              <EmptyState
                icon={<Users className="size-6" />}
                title={term ? `No students match “${search.trim()}”` : "No students enrolled yet"}
                description={term ? "Try another name or roll number." : "Paste the roll numbers of students in this section."}
                action={!term && <Button onClick={() => setEnrolOpen(true)}>Enrol students</Button>}
              />
            }
            columns={[
              {
                key: "roll",
                header: "Roll no.",
                cell: (s) => <span className="font-mono text-[13px] font-semibold text-slate-900">{s.roll_number}</span>,
              },
              {
                key: "name",
                header: "Name",
                cell: (s) => <p className="font-medium text-slate-900">{s.full_name}</p>,
              },
              {
                key: "email",
                header: "Email",
                hideOnMobile: true,
                cell: (s) => <span className="text-slate-600">{s.email}</span>,
              },
              {
                key: "status",
                header: "Status",
                cell: (s) => <Badge tone={s.status === "active" ? "teal" : "slate"}>{humanise(s.status)}</Badge>,
              },
            ]}
          />
        )}
      </Card>

      <EnrolModal open={enrolOpen} onClose={() => setEnrolOpen(false)} offeringId={offeringId} />
    </>
  );
}

function EnrolModal({ open, onClose, offeringId }: { open: boolean; onClose: () => void; offeringId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Schemas["EnrolmentResult"] | null>(null);
  const rolls = parseRollNumbers(text);

  const enrol = useMutation({
    mutationFn: (roll_numbers: string[]) =>
      unwrap(
        api.POST("/api/v1/offerings/{offering_id}/enrolments", {
          params: { path: { offering_id: offeringId } },
          body: { roll_numbers },
        }),
      ),
    onSuccess: (r) => {
      setResult(r);
      refresh(qc, aqk.roster(offeringId), qk.offerings, aqk.overview);
      if (r.enrolled) toast.success(`${r.enrolled} student${r.enrolled === 1 ? "" : "s"} enrolled.`);
      else toast.info("No new students were enrolled.");
    },
    onError: toast.error,
  });

  const close = () => {
    setText("");
    setError(null);
    setResult(null);
    onClose();
  };

  const submit = () => {
    if (!rolls.length) return setError("Paste at least one roll number");
    if (rolls.length > 500) return setError("Enrol at most 500 roll numbers at a time");
    setError(null);
    enrol.mutate(rolls);
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Enrol students"
      description="Paste roll numbers separated by commas, spaces or new lines — straight from a spreadsheet column works."
      footer={
        result ? (
          <>
            <Button variant="secondary" onClick={() => setResult(null)}>
              Enrol more
            </Button>
            <Button onClick={close}>Done</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button onClick={submit} loading={enrol.isPending}>
              {rolls.length ? `Enrol ${rolls.length} student${rolls.length === 1 ? "" : "s"}` : "Enrol"}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-4" data-testid="enrol-result">
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="Enrolled" value={result.enrolled} tone="teal" />
            <StatCard label="Already enrolled" value={result.already_enrolled} tone="slate" />
            <StatCard label="Not found" value={result.not_found.length} tone={result.not_found.length ? "rose" : "slate"} />
          </div>
          {result.not_found.length > 0 ? (
            <Callout tone="rose" icon={<XCircle className="size-4" />} title="These roll numbers aren't registered">
              <p className="font-mono text-[13px] break-words">{result.not_found.join(", ")}</p>
              <p className="mt-1">Check for typos, or add these students on the Users page first.</p>
            </Callout>
          ) : (
            <Callout tone="green" icon={<CheckCircle2 className="size-4" />}>
              Every roll number was found.
            </Callout>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <Field
            label="Roll numbers"
            htmlFor="enrol-rolls"
            error={error ?? undefined}
            hint={
              rolls.length
                ? `${rolls.length} unique roll number${rolls.length === 1 ? "" : "s"} detected`
                : "For example: 24CSE1001, 24CSE1002"
            }
          >
            <Textarea
              id="enrol-rolls"
              rows={7}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setError(null);
              }}
              aria-invalid={!!error}
              spellCheck={false}
              className="font-mono text-[13px]"
              placeholder={"24CSE1001\n24CSE1002\n24CSE1003"}
            />
          </Field>
          <p className="flex items-start gap-2 text-[13px] text-slate-500">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            Students already in the class are skipped, so it's safe to paste the full list again.
          </p>
        </div>
      )}
    </Modal>
  );
}
