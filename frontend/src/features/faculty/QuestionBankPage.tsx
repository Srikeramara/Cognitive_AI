import clsx from "clsx";
import { CheckCheck, FileQuestion, Pencil, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Tabs,
  useToast,
} from "@/components/ui";
import { useCourses } from "@/lib/queries";

import { type Question, type QuestionStatus, useCourseDetail, useQuestions } from "./authoring/api";
import { QUESTION_ACTIONS } from "./authoring/labels";
import { courseLookups, ProfileBadges, StatusBadge, useChangeStatus } from "./authoring/QuestionBits";

type StatusFilter = "all" | QuestionStatus;

export default function QuestionBankPage() {
  const [params, setParams] = useSearchParams();
  const courses = useCourses();
  const courseId = params.get("course") ?? courses.data?.[0]?.id;
  const course = useCourseDetail(courseId);
  const questions = useQuestions(courseId);
  const lookups = useMemo(() => courseLookups(course.data), [course.data]);
  const STATUSES: StatusFilter[] = ["all", "draft", "in_review", "approved", "retired"];
  const status = (STATUSES.includes(params.get("status") as StatusFilter) ? params.get("status") : "all") as StatusFilter;
  // Course and status live in the URL so links (e.g. "questions awaiting review") land pre-filtered.
  const setFilters = (next: { course?: string; status?: StatusFilter }) => {
    const course = next.course ?? courseId;
    const st = next.status ?? status;
    const p: Record<string, string> = {};
    if (course) p.course = course;
    if (st !== "all") p.status = st;
    setParams(p, { replace: true });
  };
  const setStatus = (s: StatusFilter) => {
    setFilters({ status: s });
    setSelected(new Set());
  };
  const [topic, setTopic] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const change = useChangeStatus(courseId);
  const toast = useToast();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [limit, setLimit] = useState(25);

  const all = useMemo(() => questions.data ?? [], [questions.data]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: all.length, draft: 0, in_review: 0, approved: 0, retired: 0 };
    for (const q of all) c[q.status] += 1;
    return c;
  }, [all]);
  const term = search.trim().toLowerCase();
  const rows = all.filter(
    (q) =>
      (status === "all" || q.status === status) &&
      (!topic || q.topic_id === topic) &&
      (!term ||
        q.stem.toLowerCase().includes(term) ||
        q.skills.some((s) => s.toLowerCase().includes(term)) ||
        (lookups.topics.get(q.topic_id)?.title.toLowerCase().includes(term) ?? false)),
  );
  const numberOf = new Map(all.map((q, i) => [q.id, i + 1]));
  const approvable = [...selected].filter((id) => {
    const q = all.find((x) => x.id === id);
    return q && (q.status === "draft" || q.status === "in_review");
  });

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const approveSelected = async () => {
    setBulkBusy(true);
    let ok = 0;
    try {
      for (const id of approvable) {
        await change.mutateAsync({ id, status: "approved", silent: true });
        ok += 1;
      }
      toast.success(`Approved ${ok} question${ok === 1 ? "" : "s"}.`);
      setSelected(new Set());
    } catch {
      // the mutation's onError already showed the reason
    } finally {
      setBulkBusy(false);
    }
  };

  const selectableRows = rows.filter((q) => q.status === "draft" || q.status === "in_review");
  const allRowsSelected = selectableRows.length > 0 && selectableRows.every((q) => selected.has(q.id));

  return (
    <>
      <PageHeader
        title="Question bank"
        description="Every question carries a profile (topic, CO, difficulty, Bloom level, expected time) so results can be analysed meaningfully."
        actions={
          courseId && (
            <ButtonLink to={`/faculty/questions/new?course=${courseId}`} icon={<Plus className="size-4" />}>
              New question
            </ButtonLink>
          )
        }
      />
      {courses.error ? (
        <ErrorState error={courses.error} onRetry={() => void courses.refetch()} />
      ) : courses.data && courses.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FileQuestion className="size-6" />}
            title="No courses assigned yet"
            description="Once your admin assigns you a course, you can build its question bank here."
          />
        </Card>
      ) : (
        <>
          <Card className="mb-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.3fr]">
              <Field label="Course" htmlFor="qb-course">
                <Select
                  id="qb-course"
                  value={courseId ?? ""}
                  onChange={(e) => {
                    setFilters({ course: e.target.value });
                    setTopic("");
                    setSelected(new Set());
                  }}
                >
                  {(courses.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {c.title}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Topic" htmlFor="qb-topic">
                <Select id="qb-topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
                  <option value="">All topics</option>
                  {course.data?.units.map((u) => (
                    <optgroup key={u.id} label={`Unit ${u.roman} · ${u.title}`}>
                      {u.topics.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              </Field>
              <Field label="Search" htmlFor="qb-search" className="sm:col-span-2 lg:col-span-1">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
                  <Input
                    id="qb-search"
                    type="search"
                    className="pl-9"
                    placeholder="Stem, topic or skill"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </Field>
            </div>
          </Card>

          <Tabs<StatusFilter>
            value={status}
            onChange={setStatus}
            tabs={[
              { value: "all", label: "All", count: counts.all },
              { value: "draft", label: "Draft", count: counts.draft },
              { value: "in_review", label: "In review", count: counts.in_review },
              { value: "approved", label: "Approved", count: counts.approved },
              { value: "retired", label: "Retired", count: counts.retired },
            ]}
          />

          {(selectableRows.length > 0 || selected.size > 0) && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm">
              <label className="flex items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  className="size-4 accent-brand-600"
                  checked={allRowsSelected}
                  onChange={() =>
                    setSelected(allRowsSelected ? new Set() : new Set(selectableRows.map((q) => q.id)))
                  }
                />
                Select all awaiting approval ({selectableRows.length})
              </label>
              {selected.size > 0 && (
                <>
                  <span className="text-slate-500">{selected.size} selected</span>
                  <Button
                    size="sm"
                    variant="success"
                    icon={<CheckCheck className="size-4" />}
                    onClick={approveSelected}
                    loading={bulkBusy}
                    disabled={approvable.length === 0}
                  >
                    Approve selected
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                    Clear
                  </Button>
                </>
              )}
            </div>
          )}

          {questions.error ? (
            <ErrorState error={questions.error} onRetry={() => void questions.refetch()} />
          ) : questions.isLoading || !courseId ? (
            <div className="space-y-3">
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : rows.length === 0 ? (
            <Card>
              <EmptyState
                icon={<FileQuestion className="size-6" />}
                title={all.length ? "No questions match these filters" : "No questions in this course yet"}
                description={
                  all.length
                    ? "Try another topic or status, or clear the search."
                    : "Write your first question. Tag it with a topic and CO so the analysis can use it."
                }
                action={
                  all.length ? (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setStatus("all");
                        setTopic("");
                        setSearch("");
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : (
                    <ButtonLink to={`/faculty/questions/new?course=${courseId}`} icon={<Plus className="size-4" />}>
                      New question
                    </ButtonLink>
                  )
                }
              />
            </Card>
          ) : (
            <>
              <p className="mb-2 text-xs text-slate-500">
                {rows.length === all.length ? `${all.length} questions` : `${rows.length} of ${all.length} questions match`}
              </p>
              <ul className="space-y-3" aria-label="Questions">
                {rows.slice(0, limit).map((q) => (
                  <QuestionRow
                    key={q.id}
                    q={q}
                    number={numberOf.get(q.id) ?? 0}
                    lookups={lookups}
                    selected={selected.has(q.id)}
                    onToggle={() => toggle(q.id)}
                    onStatus={(s) => change.mutate({ id: q.id, status: s })}
                    busy={change.isPending && change.variables?.id === q.id}
                  />
                ))}
              </ul>
              {rows.length > limit && (
                <div className="mt-4 text-center">
                  <Button variant="secondary" onClick={() => setLimit((l) => l + 50)}>
                    Show more ({rows.length - limit} more)
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

function QuestionRow({
  q,
  number,
  lookups,
  selected,
  onToggle,
  onStatus,
  busy,
}: {
  q: Question;
  number: number;
  lookups: ReturnType<typeof courseLookups>;
  selected: boolean;
  onToggle: () => void;
  onStatus: (s: QuestionStatus) => void;
  busy: boolean;
}) {
  const actions = QUESTION_ACTIONS[q.status];
  const selectable = q.status === "draft" || q.status === "in_review";
  return (
    <li
      aria-label={`Question ${number}`}
      className={clsx(
        "rounded-2xl border bg-white p-4 shadow-card",
        selected ? "border-brand-300 ring-2 ring-brand-100" : "border-slate-200/80",
        q.status === "retired" && "opacity-75",
      )}
    >
      <div className="flex gap-3">
        <div className="flex w-8 shrink-0 flex-col items-center gap-2 pt-0.5">
          <span className="text-xs font-semibold text-slate-400">Q{number}</span>
          {selectable && (
            <input
              type="checkbox"
              className="size-4 accent-brand-600"
              checked={selected}
              onChange={onToggle}
              aria-label={`Select question ${number}`}
            />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <Link
              to={`/faculty/questions/${q.id}`}
              className="line-clamp-2 min-w-0 flex-1 basis-64 text-sm font-medium text-slate-900 hover:text-brand-700"
            >
              {q.stem}
            </Link>
            <div className="flex shrink-0 items-center gap-2">
              {q.version > 1 && <span className="text-xs text-slate-400">v{q.version}</span>}
              <StatusBadge status={q.status} />
            </div>
          </div>
          <div className="mt-2">
            <ProfileBadges q={q} lookups={lookups} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {q.status !== "retired" && (
              <ButtonLink to={`/faculty/questions/${q.id}`} size="sm" variant="secondary" icon={<Pencil className="size-3.5" />}>
                Edit
              </ButtonLink>
            )}
            {actions.map((a, i) => (
              <Button
                key={a.to}
                size="sm"
                variant={a.to === "approved" ? "success" : i === 0 && q.status !== "approved" ? "subtle" : "ghost"}
                onClick={() => onStatus(a.to)}
                disabled={busy}
              >
                {a.label}
              </Button>
            ))}
          </div>
        </div>
      </div>
    </li>
  );
}
