import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload, Users, Wand2, XCircle } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { api, unwrap, type Schemas } from "@/api/client";
import {
  Badge,
  Button,
  ButtonLink,
  Callout,
  Card,
  CardHeader,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Field,
  Input,
  PageHeader,
  StatCard,
  Switch,
  Textarea,
  useToast,
} from "@/components/ui";
import { useInstitution } from "@/lib/queries";

import { MAX_ROWS, TEMPLATE_CSV, validateImport, type ImportRow } from "./importCsv";
import { aqk, downloadText, generatePassword, useProgrammes, refresh } from "./shared";

type Result = Schemas["BulkUserResult"];

export default function ImportUsersPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: institution } = useInstitution();
  const { data: programmes = [] } = useProgrammes();
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [defaultPassword, setDefaultPassword] = useState("");
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<{ result: Result; lines: number[] } | null>(null);

  const parsed = useMemo(
    () => (text.trim() ? validateImport(text, { defaultPassword, programmes }) : null),
    [text, defaultPassword, programmes],
  );
  const ready = parsed?.rows.filter((r) => r.payload) ?? [];
  const problems = parsed?.rows.filter((r) => !r.payload) ?? [];
  const canImport = !!parsed && !parsed.fileError && !parsed.missingColumns.length && ready.length > 0;

  const submit = useMutation({
    mutationFn: (rows: ImportRow[]) => unwrap(api.POST("/api/v1/users/bulk", { body: { users: rows.map((r) => r.payload!) } })),
    onSuccess: (res, rows) => {
      setResult({ result: res, lines: rows.map((r) => r.line) });
      setConfirming(false);
      refresh(qc, aqk.users, aqk.overview);
      if (res.failed) toast.warning(`${res.created} created, ${res.failed} failed. See the reasons below.`);
      else toast.success(`${res.created} user${res.created === 1 ? "" : "s"} created.`);
    },
    onError: (e) => {
      setConfirming(false);
      toast.error(e);
    },
  });

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") {
      toast.error("Choose a .csv file. In Excel, use File › Save As › CSV UTF-8.");
      return;
    }
    setText(await file.text());
    setFileName(file.name);
    setResult(null);
  };

  const reset = () => {
    setText("");
    setFileName(null);
    setResult(null);
    setProblemsOnly(false);
    if (fileInput.current) fileInput.current.value = "";
  };

  const visibleRows = problemsOnly ? problems : (parsed?.rows ?? []);

  return (
    <>
      <PageHeader
        title="Import users"
        description="Add many students or faculty at once from a CSV file. Rows are checked before anything is saved."
        breadcrumbs={[{ label: "Users", to: "/admin/users" }, { label: "Import" }]}
        actions={
          <Button
            variant="secondary"
            icon={<Download className="size-4" />}
            onClick={() => downloadText("pathwise-users-template.csv", TEMPLATE_CSV)}
          >
            Download template
          </Button>
        }
      />

      {result ? (
        <ImportResult result={result.result} lines={result.lines} onAgain={reset} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="1. Add your CSV" description="Upload a file or paste rows copied from a spreadsheet." />
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInput}
                id="csv-file"
                type="file"
                accept=".csv,text/csv"
                aria-label="Upload CSV file"
                className="sr-only"
                onChange={(e) => onFile(e.target.files?.[0])}
              />
              <Button variant="subtle" icon={<Upload className="size-4" />} onClick={() => fileInput.current?.click()}>
                Choose CSV file
              </Button>
              {fileName && (
                <span className="flex min-w-0 items-center gap-1.5 text-sm text-slate-600">
                  <FileSpreadsheet className="size-4 shrink-0 text-teal-600" aria-hidden />
                  <span className="truncate">{fileName}</span>
                </span>
              )}
              {text && (
                <Button variant="ghost" size="sm" onClick={reset}>
                  Clear
                </Button>
              )}
            </div>
            <Field label="Or paste CSV text" htmlFor="csv-text" className="mt-4" hint="First line must be the column headers.">
              <Textarea
                id="csv-text"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setFileName(null);
                }}
                rows={11}
                spellCheck={false}
                placeholder={"full_name,email,roll_number,admission_year\nPriya Nair,priya.nair@example.edu,25CSE1001,2025"}
                className="font-mono text-[13px]"
              />
            </Field>
          </Card>

          <div className="space-y-5">
            <Card>
              <CardHeader title="Default password" description="Used for rows that don't have a password column value." />
              <Field
                label="Default password"
                htmlFor="default-password"
                hint="At least 10 characters. Ask users to change it after first sign-in."
                error={defaultPassword.length > 0 && defaultPassword.length < 10 ? "At least 10 characters" : undefined}
              >
                <div className="flex gap-2">
                  <Input
                    id="default-password"
                    value={defaultPassword}
                    onChange={(e) => setDefaultPassword(e.target.value)}
                    autoComplete="new-password"
                    aria-invalid={defaultPassword.length > 0 && defaultPassword.length < 10}
                  />
                  <Button
                    variant="secondary"
                    icon={<Wand2 className="size-4" />}
                    onClick={() => setDefaultPassword(generatePassword())}
                  >
                    Generate
                  </Button>
                </div>
              </Field>
            </Card>
            <Card>
              <CardHeader title="Columns" />
              <ul className="space-y-2 text-[13px] text-slate-600">
                <li>
                  <span className="font-semibold text-slate-800">Always:</span> <code>full_name</code>, <code>email</code>
                </li>
                <li>
                  <span className="font-semibold text-slate-800">Students:</span> <code>roll_number</code>,{" "}
                  <code>admission_year</code>; optional <code>semester</code>, <code>section</code>, <code>programme_code</code>
                </li>
                <li>
                  <span className="font-semibold text-slate-800">Faculty:</span> <code>designation</code>; optional{" "}
                  <code>employee_code</code>
                </li>
                <li>
                  <span className="font-semibold text-slate-800">Optional:</span> <code>role</code> (student, faculty or admin;
                  default student), <code>password</code>
                </li>
              </ul>
            </Card>
          </div>

          <Card className="lg:col-span-3" padded={false}>
            <div className="p-5 pb-4">
              <CardHeader
                className="mb-0"
                title="2. Review"
                description={
                  parsed && parsed.rows.length
                    ? `${parsed.rows.length} row${parsed.rows.length === 1 ? "" : "s"} · ${ready.length} ready · ${problems.length} with problems`
                    : "Rows appear here as soon as you add a file or paste text."
                }
                action={
                  problems.length > 0 && (
                    <div className="w-56">
                      <Switch id="problems-only" checked={problemsOnly} onChange={setProblemsOnly} label="Only show problems" />
                    </div>
                  )
                }
              />
              {parsed?.missingColumns.length ? (
                <Callout tone="rose" className="mt-4" icon={<XCircle className="size-4" />} title="Required columns are missing">
                  Add a header row with {parsed.missingColumns.map((c) => `“${c}”`).join(" and ")}. Download the template to see
                  the expected columns.
                </Callout>
              ) : null}
              {parsed?.fileError && (
                <Callout tone="rose" className="mt-4" icon={<XCircle className="size-4" />} title="Too many rows">
                  {parsed.fileError}
                </Callout>
              )}
              {problems.length > 0 && !parsed?.fileError && (
                <Callout tone="amber" className="mt-4" icon={<AlertTriangle className="size-4" />}>
                  {problems.length} row{problems.length === 1 ? " has" : "s have"} problems and will be skipped. Fix them in your
                  file and paste again, or import the ready rows now.
                </Callout>
              )}
            </div>
            {parsed && parsed.rows.length > 0 ? (
              <PreviewTable rows={visibleRows} />
            ) : (
              !parsed?.missingColumns.length && (
                <EmptyState
                  icon={<FileSpreadsheet className="size-6" />}
                  title="Nothing to review yet"
                  description={`Up to ${MAX_ROWS} rows per import. Start from the template if you're unsure of the format.`}
                />
              )
            )}
            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
              {institution && (
                <span className="mr-auto text-[13px] text-slate-500">
                  Users sign in with institute code <span className="font-semibold text-slate-700">{institution.code}</span>.
                </span>
              )}
              <Button disabled={!canImport} onClick={() => setConfirming(true)} icon={<Users className="size-4" />}>
                {ready.length ? `Import ${ready.length} user${ready.length === 1 ? "" : "s"}` : "Import users"}
              </Button>
            </div>
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => submit.mutate(ready)}
        loading={submit.isPending}
        title={`Import ${ready.length} user${ready.length === 1 ? "" : "s"}?`}
        message={
          <>
            Accounts are created straight away and can sign in.
            {problems.length > 0 &&
              ` ${problems.length} row${problems.length === 1 ? "" : "s"} with problems will be skipped.`}{" "}
            Rows whose email or roll number already exists in Pathwise will fail and be listed afterwards.
          </>
        }
        confirmLabel="Import"
      />
    </>
  );
}

function PreviewTable({ rows }: { rows: ImportRow[] }) {
  return (
    <DataTable
      caption="Import preview"
      rows={rows}
      rowKey={(r) => String(r.line)}
      columns={[
        { key: "line", header: "Row", cell: (r) => <span className="text-slate-500">{r.line}</span>, className: "w-14" },
        {
          key: "name",
          header: "Name",
          cell: (r) => (
            <div className="min-w-0">
              <p className="font-semibold text-slate-900">{r.values.full_name || "—"}</p>
              <p className="max-w-52 truncate text-xs text-slate-500 md:hidden">{r.values.email}</p>
            </div>
          ),
        },
        {
          key: "email",
          header: "Email",
          hideOnMobile: true,
          cell: (r) => <span className="text-slate-600">{r.values.email || "—"}</span>,
        },
        {
          key: "role",
          header: "Role",
          hideOnMobile: true,
          cell: (r) => <span className="capitalize">{r.values.role || "student"}</span>,
        },
        {
          key: "roll",
          header: "Roll no.",
          hideOnMobile: true,
          cell: (r) => <span className="font-mono text-[13px]">{r.values.roll_number || "—"}</span>,
        },
        {
          key: "check",
          header: "Check",
          cell: (r) =>
            r.payload ? (
              <Badge tone="teal" dot>
                Ready
              </Badge>
            ) : (
              <ul className="space-y-0.5 text-[13px] text-red-700">
                {r.errors.map((e) => (
                  <li key={e} className="flex items-start gap-1.5">
                    <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {e}
                  </li>
                ))}
              </ul>
            ),
        },
      ]}
    />
  );
}

function ImportResult({ result, lines, onAgain }: { result: Result; lines: number[]; onAgain: () => void }) {
  const [failedOnly, setFailedOnly] = useState(result.failed > 0);
  const rows = failedOnly ? result.rows.filter((r) => !r.ok) : result.rows;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
        <StatCard label="Created" value={result.created} icon={<CheckCircle2 className="size-5" />} tone="teal" />
        <StatCard
          label="Failed"
          value={result.failed}
          icon={<XCircle className="size-5" />}
          tone={result.failed ? "rose" : "slate"}
        />
      </div>
      <Card padded={false}>
        <div className="p-5 pb-3">
          <CardHeader
            className="mb-0"
            title="Import results"
            description={result.failed ? "Fix the failed rows and import them again." : "Everyone was added."}
            action={
              result.failed > 0 && (
                <div className="w-48">
                  <Switch id="failed-only" checked={failedOnly} onChange={setFailedOnly} label="Only failed rows" />
                </div>
              )
            }
          />
        </div>
        <DataTable
          caption="Import results"
          rows={rows}
          rowKey={(r) => `${r.row}`}
          columns={[
            {
              key: "row",
              header: "Row",
              className: "w-14",
              cell: (r) => <span className="text-slate-500">{lines[r.row - 1] ?? r.row}</span>,
            },
            { key: "email", header: "Email", cell: (r) => <span className="break-all text-slate-800">{r.email}</span> },
            {
              key: "result",
              header: "Result",
              cell: (r) =>
                r.ok ? (
                  <Badge tone="teal" dot>
                    Created
                  </Badge>
                ) : (
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone="rose" dot>
                      Failed
                    </Badge>
                    <span className="text-[13px] text-red-700">{r.error}</span>
                  </span>
                ),
            },
          ]}
        />
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
          <Button variant="secondary" onClick={onAgain}>
            Import another file
          </Button>
          <ButtonLink to="/admin/users">Go to users</ButtonLink>
        </div>
      </Card>
    </div>
  );
}
