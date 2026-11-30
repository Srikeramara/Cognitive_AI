import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronDown, ChevronRight, ScrollText } from "lucide-react";
import { Fragment, useState } from "react";

import { api, unwrap, type Schemas } from "@/api/client";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Select, Spinner, type Tone } from "@/components/ui";
import { formatDateTime, humanise } from "@/lib/format";

import { aqk, Pagination } from "./shared";

type Log = Schemas["AuditLogOut"];
const LIMIT = 25;

/** Every action the backend records, grouped for the filter. */
const ACTION_GROUPS: { label: string; actions: string[] }[] = [
  { label: "Sign-in", actions: ["auth.login", "auth.login_failed", "auth.password_changed"] },
  { label: "Users", actions: ["user.created", "user.updated", "user.bulk_import", "accommodation.added"] },
  {
    label: "Academics",
    actions: [
      "programme.created",
      "course.created",
      "course.co_po_mapping_updated",
      "course_material.uploaded",
      "offering.created",
      "enrolment.bulk_added",
    ],
  },
  { label: "Questions", actions: ["question.created", "question.updated", "question.status_changed"] },
  {
    label: "Assessments",
    actions: [
      "assessment.created",
      "assessment.updated",
      "assessment.items_replaced",
      "assessment.published",
      "assessment.closed",
      "assessment.results_released",
      "attempt.started",
      "attempt.submitted",
      "attempt.replay_viewed",
      "analysis.run",
    ],
  },
  {
    label: "Insights",
    actions: ["insight.viewed", "insight.feedback", "insight.flagged_by_student", "mentoring_note.created"],
  },
  {
    label: "Privacy",
    actions: ["consent.granted", "consent.withdrawn", "privacy.data_exported", "privacy_notice.published", "institution.updated"],
  },
];

function actionTone(action: string): Tone {
  if (action === "auth.login_failed") return "rose";
  if (action.startsWith("auth.")) return "slate";
  if (action.startsWith("privacy") || action.startsWith("consent") || action === "institution.updated") return "violet";
  if (action.startsWith("user.") || action.startsWith("accommodation")) return "brand";
  if (action.startsWith("assessment") || action.startsWith("attempt") || action.startsWith("analysis")) return "teal";
  return "sky";
}

/** Who did it. Sign-in events are recorded without an actor, so fall back to the user they concern. */
function actorIdOf(log: Log): string | null {
  if (log.actor_id) return log.actor_id;
  if (log.action.startsWith("auth.") && log.entity_type === "user") return log.entity_id;
  return null;
}

export default function AuditPage() {
  const [action, setAction] = useState("");
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const logs = useQuery({
    queryKey: [...aqk.audit, { action, offset }],
    queryFn: () =>
      unwrap(api.GET("/api/v1/audit-logs", { params: { query: { action: action || undefined, limit: LIMIT, offset } } })),
    placeholderData: keepPreviousData,
  });

  const userIds = [
    ...new Set(
      (logs.data?.items ?? [])
        .flatMap((l) => [actorIdOf(l), l.entity_type === "user" ? l.entity_id : null])
        .filter((x): x is string => !!x),
    ),
  ];
  const users = useQueries({
    queries: userIds.map((id) => ({
      queryKey: aqk.user(id),
      queryFn: () => unwrap(api.GET("/api/v1/users/{user_id}", { params: { path: { user_id: id } } })),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });
  const names = new Map(userIds.map((id, i) => [id, users[i]?.data?.full_name]));

  const toggle = (id: number) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every significant change and sign-in in your institute, newest first. Times are in IST."
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
          <label htmlFor="audit-action" className="text-[13px] font-semibold text-slate-700">
            Action
          </label>
          <div className="w-full sm:w-72">
            <Select
              id="audit-action"
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setOffset(0);
                setExpanded(new Set());
              }}
            >
              <option value="">All actions</option>
              {ACTION_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.actions.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
          {logs.isFetching && !logs.isLoading && <span className="text-xs text-slate-500">Updating…</span>}
        </div>
        {logs.error ? (
          <div className="p-4">
            <ErrorState error={logs.error} onRetry={() => logs.refetch()} />
          </div>
        ) : logs.isLoading || !logs.data ? (
          <Spinner />
        ) : !logs.data.items.length ? (
          <EmptyState
            icon={<ScrollText className="size-6" />}
            title="No entries"
            description={action ? `Nothing recorded for ${action} yet.` : "Nothing has been recorded yet."}
          />
        ) : (
          <>
            <div className="overflow-x-auto scrollbar-thin">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">Audit log</caption>
                <thead>
                  <tr>
                    {["", "Time (IST)", "Actor", "Action", "Entity"].map((h, i) => (
                      <th
                        key={h || i}
                        scope="col"
                        className={clsx(
                          "border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 text-left text-[11px] font-semibold tracking-wider text-slate-500 uppercase",
                          i === 0 && "w-10 pr-0",
                          (i === 2 || i === 4) && "hidden md:table-cell",
                        )}
                      >
                        {h || <span className="sr-only">Details</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {logs.data.items.map((log) => {
                    const open = expanded.has(log.id);
                    const actor = actorIdOf(log);
                    const entityName = log.entity_type === "user" && log.entity_id ? names.get(log.entity_id) : undefined;
                    return (
                      <Fragment key={log.id}>
                        <tr className={clsx("border-b border-slate-100", open && "bg-slate-50/60")}>
                          <td className="py-3 pr-0 pl-3 align-middle">
                            <button
                              type="button"
                              onClick={() => toggle(log.id)}
                              aria-expanded={open}
                              aria-label={`${open ? "Hide" : "Show"} details for entry ${log.id}`}
                              className="grid size-7 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"
                            >
                              {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                            </button>
                          </td>
                          <td className="px-4 py-3 align-middle text-[13px] text-slate-600 md:whitespace-nowrap">
                            {formatDateTime(log.created_at)}
                            <span className="block font-medium text-slate-900 md:hidden">
                              {actor ? (names.get(actor) ?? "…") : "System"}
                            </span>
                          </td>
                          <td className="hidden px-4 py-3 align-middle md:table-cell">
                            <span className="font-medium text-slate-900">{actor ? (names.get(actor) ?? "…") : "System"}</span>
                          </td>
                          <td className="px-4 py-3 align-middle">
                            <Badge tone={actionTone(log.action)}>{log.action}</Badge>
                          </td>
                          <td className="hidden px-4 py-3 align-middle text-[13px] text-slate-600 md:table-cell">
                            {humanise(log.entity_type)}
                            {entityName ? (
                              <span className="text-slate-900"> · {entityName}</span>
                            ) : log.entity_id ? (
                              <span className="font-mono text-xs text-slate-400"> · {log.entity_id.slice(0, 8)}</span>
                            ) : null}
                          </td>
                        </tr>
                        {open && (
                          <tr className="border-b border-slate-100 bg-slate-50/60">
                            <td colSpan={5} className="px-4 pt-0 pb-4">
                              <dl className="mb-2 grid gap-x-6 gap-y-1 text-xs text-slate-600 sm:grid-cols-2 lg:grid-cols-4">
                                <div className="md:hidden">
                                  <dt className="inline font-semibold">Entity: </dt>
                                  <dd className="inline">
                                    {humanise(log.entity_type)}
                                    {entityName ? ` · ${entityName}` : ""}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="inline font-semibold">Entity ID: </dt>
                                  <dd className="inline font-mono break-all">{log.entity_id ?? "—"}</dd>
                                </div>
                                <div>
                                  <dt className="inline font-semibold">Request: </dt>
                                  <dd className="inline font-mono">{log.request_id ?? "—"}</dd>
                                </div>
                                <div>
                                  <dt className="inline font-semibold">IP: </dt>
                                  <dd className="inline font-mono">{log.ip_address ?? "—"}</dd>
                                </div>
                              </dl>
                              <pre
                                className="max-h-64 overflow-auto rounded-xl bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-100"
                                aria-label={`Details of entry ${log.id}`}
                              >
                                {JSON.stringify(log.details, null, 2)}
                              </pre>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              total={logs.data.total}
              limit={LIMIT}
              offset={offset}
              onChange={(o) => {
                setOffset(o);
                setExpanded(new Set());
              }}
              noun="entries"
            />
          </>
        )}
      </Card>
    </>
  );
}
