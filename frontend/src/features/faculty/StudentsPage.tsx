import { Search, Users } from "lucide-react";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { PatternBadge } from "@/components/charts";
import {
  Avatar,
  Badge,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  type Column,
} from "@/components/ui";
import { patternMeta } from "@/lib/patterns";
import { useAssessments, useOfferings } from "@/lib/queries";

import { fetchClassInsights, iqk, useRoster, type ClassInsights } from "./insights/api";
import { PATTERN_ORDER } from "./insights/copy";

type Student = { student_id: string; full_name: string; roll_number: string; email: string; status: string };

export default function StudentsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const offerings = useOfferings();
  const classes = useMemo(() => offerings.data ?? [], [offerings.data]);
  const selected = params.get("class") ?? classes[0]?.id ?? "";
  const q = params.get("q") ?? "";
  const patternFilter = params.get("pattern") ?? "";
  const roster = useRoster(selected || undefined);
  const assessments = useAssessments(selected || undefined);
  const candidates = useMemo(
    () =>
      [...(assessments.data ?? [])]
        .filter((a) => a.status === "closed" || a.status === "results_released")
        .sort((x, y) => (y.opens_at ?? "").localeCompare(x.opens_at ?? "")),
    [assessments.data],
  );
  const candidateInsights = useQueries({
    queries: candidates.map((a) => ({ queryKey: iqk.classInsights(a.id), queryFn: () => fetchClassInsights(a.id) })),
  });
  // The most recent assessment that has student insights (an assessment with no submissions has none).
  const latestIndex = candidateInsights.findIndex((q) => q.data && q.data.scatter.length);
  const latest = latestIndex >= 0 ? candidates[latestIndex] : undefined;
  const insights = { data: latestIndex >= 0 ? candidateInsights[latestIndex].data : undefined };
  const patternOf = useMemo(() => {
    const m = new Map<string, ClassInsights["scatter"][number]>();
    insights.data?.scatter.forEach((s) => m.set(s.student_id, s));
    return m;
  }, [insights.data]);

  const set = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  const term = q.trim().toLowerCase();
  const rows = (roster.data ?? []).filter(
    (s) =>
      (!term || s.full_name.toLowerCase().includes(term) || s.roll_number.toLowerCase().includes(term)) &&
      (!patternFilter || patternOf.get(s.student_id)?.pattern === patternFilter),
  );
  const profile = (s: Student) => `/faculty/classes/${selected}/students/${s.student_id}`;

  const columns: Column<Student>[] = [
    {
      key: "name",
      header: "Student",
      cell: (s) => (
        <div className="flex items-center gap-3">
          <Avatar name={s.full_name} size="sm" />
          <div className="min-w-0">
            <Link to={profile(s)} className="font-semibold text-slate-900 hover:text-brand-700 hover:underline" onClick={(e) => e.stopPropagation()}>
              {s.full_name}
            </Link>
            <p className="text-xs text-slate-500 md:hidden">{s.roll_number}</p>
          </div>
        </div>
      ),
    },
    { key: "roll", header: "Roll no.", cell: (s) => <span className="tabular-nums">{s.roll_number}</span>, hideOnMobile: true },
    { key: "email", header: "Email", cell: (s) => <span className="text-slate-600">{s.email}</span>, hideOnMobile: true },
    {
      key: "pattern",
      header: latest ? `Pattern · ${latest.short_code ?? latest.title}` : "Latest pattern",
      cell: (s) => {
        const p = patternOf.get(s.student_id);
        return p ? <PatternBadge pattern={p.pattern} /> : <span className="text-xs text-slate-400">—</span>;
      },
    },
    {
      key: "status",
      header: "Enrolment",
      cell: (s) => <Badge tone={s.status === "active" ? "teal" : "slate"}>{s.status === "active" ? "Active" : s.status}</Badge>,
      hideOnMobile: true,
    },
  ];

  if (offerings.error) return <ErrorState error={offerings.error} onRetry={() => offerings.refetch()} />;

  return (
    <>
      <PageHeader title="Students" description="Find a student to see their progress across assessments, patterns over time and your mentoring notes." />
      {offerings.isLoading ? (
        <Skeleton className="h-96" />
      ) : !classes.length ? (
        <Card>
          <EmptyState icon={<Users className="size-6" />} title="No classes yet" description="Students appear here once your admin assigns you a class and enrols students." />
        </Card>
      ) : (
        <Card padded={false}>
          <div className="grid gap-3 border-b border-slate-100 p-5 sm:grid-cols-3">
            <Field label="Class" htmlFor="class-select">
              <Select id="class-select" value={selected} onChange={(e) => set("class", e.target.value)}>
                {classes.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.course_code} · Sec {o.section} · {o.term_name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Search students" htmlFor="student-search">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
                <Input
                  id="student-search"
                  type="search"
                  className="pl-9"
                  placeholder="Name or roll number"
                  value={q}
                  onChange={(e) => set("q", e.target.value)}
                />
              </div>
            </Field>
            <Field label="Latest pattern" htmlFor="pattern-select" hint={latest ? `From ${latest.short_code ?? latest.title}` : "No analysed assessment yet"}>
              <Select id="pattern-select" value={patternFilter} onChange={(e) => set("pattern", e.target.value)} disabled={!insights.data}>
                <option value="">Any pattern</option>
                {PATTERN_ORDER.map((p) => (
                  <option key={p} value={p}>
                    {patternMeta(p).label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {roster.isLoading ? (
            <div className="space-y-2 p-5">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : roster.error ? (
            <div className="p-5">
              <ErrorState error={roster.error} onRetry={() => roster.refetch()} />
            </div>
          ) : (
            <>
              <p className="px-5 pt-3 text-xs text-slate-500" aria-live="polite">
                Showing {rows.length} of {roster.data?.length ?? 0} students
              </p>
              <DataTable
                caption="Class roster"
                columns={columns}
                rows={rows}
                rowKey={(s) => s.student_id}
                onRowClick={(s) => navigate(profile(s))}
                empty={
                  <EmptyState
                    title={roster.data?.length ? "No students match" : "No students enrolled"}
                    description={roster.data?.length ? "Check the spelling or try a roll number such as 24CSE1047." : "Your admin enrols students by roll number."}
                  />
                }
              />
            </>
          )}
        </Card>
      )}
    </>
  );
}
