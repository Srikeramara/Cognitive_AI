import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowDown, ArrowRight, ArrowUp, CheckCheck, Loader2, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { api, unwrap } from "@/api/client";
import { Badge, Button, ButtonLink, Callout, Card, CardHeader, EmptyState, ErrorState, Input, Select, Skeleton, useToast } from "@/components/ui";
import { qk } from "@/lib/queries";
import { itemLabels } from "@/lib/numbering";

import { ak, useBlueprint, useQuestions, type AssessmentDetail, type CourseDetail, type Question } from "./api";
import { BlueprintPanel } from "./BlueprintPanel";
import { fmtNumber } from "./labels";
import { courseLookups, ProfileBadges, StatusBadge, useChangeStatus } from "./QuestionBits";

interface PaperItem {
  question_id: string;
  marks: number;
  negative_marks: number;
  choice_group: string | null;
  stem_preview: string;
}

const WRITTEN = new Set(["short_answer", "long_answer"]);

/** Paper total with internal choice: each choice group counts once (its largest item). */
export function paperTotal(items: { marks: number; choice_group?: string | null }[]): number {
  const groups = new Map<string, number>();
  let total = 0;
  for (const i of items) {
    if (i.choice_group) groups.set(i.choice_group, Math.max(groups.get(i.choice_group) ?? 0, i.marks));
    else total += i.marks;
  }
  return total + [...groups.values()].reduce((a, b) => a + b, 0);
}

const toPaper = (i: AssessmentDetail["items"][number]): PaperItem => ({
  question_id: i.question_id,
  marks: i.marks,
  negative_marks: i.negative_marks,
  choice_group: i.choice_group,
  stem_preview: i.stem_preview,
});

type SaveState = "saved" | "saving" | "error" | "empty";

/** Approve every not-yet-approved question in the list, one by one. */
export function useApproveAll(courseId: string | undefined) {
  const change = useChangeStatus(courseId);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (questions: Question[]) => {
    setBusy(true);
    let n = 0;
    try {
      for (const q of questions) {
        if (q.status === "approved") continue;
        // Retired questions can't be in a paper; draft and in-review can be approved directly.
        await change.mutateAsync({ id: q.id, status: "approved", silent: true });
        n += 1;
      }
      toast.success(`Approved ${n} question${n === 1 ? "" : "s"}.`);
    } catch {
      /* onError already showed the reason */
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, change };
}

/** Step 2: pick from the bank, arrange the paper (saved automatically) and watch the blueprint check. */
export function BuilderQuestions({
  detail,
  course,
  courseId,
  onNext,
}: {
  detail: AssessmentDetail;
  course?: CourseDetail;
  courseId: string;
  onNext: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const bank = useQuestions(courseId);
  const blueprint = useBlueprint(detail.id);
  const lookups = useMemo(() => courseLookups(course), [course]);
  const [paper, setPaper] = useState<PaperItem[]>(() => detail.items.map(toPaper));
  const [negativeAll, setNegativeAll] = useState("1");
  const online = detail.delivery !== "paper";
  const [saveState, setSaveState] = useState<SaveState>(detail.items.length ? "saved" : "empty");
  const pending = useRef<PaperItem[] | null>(null);
  const inflight = useRef(false);
  const approve = useApproveAll(courseId);

  const byId = useMemo(() => new Map((bank.data ?? []).map((q) => [q.id, q])), [bank.data]);
  const bankNumber = useMemo(() => new Map((bank.data ?? []).map((q, i) => [q.id, i + 1])), [bank.data]);
  const inPaper = new Set(paper.map((p) => p.question_id));
  const unapproved = paper.map((p) => byId.get(p.question_id)).filter((q): q is Question => !!q && q.status !== "approved");
  const totalMarks = paperTotal(paper);
  const objective = paper.filter((p) => !WRITTEN.has(byId.get(p.question_id)?.question_type ?? ""));
  const negativeCount = objective.filter((p) => p.negative_marks > 0).length;

  const flush = async () => {
    if (inflight.current || !pending.current) return;
    const items = pending.current;
    pending.current = null;
    inflight.current = true;
    setSaveState("saving");
    try {
      const saved = await unwrap(
        api.PUT("/api/v1/assessments/{assessment_id}/items", {
          params: { path: { assessment_id: detail.id } },
          body: {
            items: items.map((i) => ({
              question_id: i.question_id,
              marks: i.marks,
              negative_marks: i.negative_marks,
              choice_group: i.choice_group || null,
            })),
          },
        }),
      );
      qc.setQueryData(qk.assessment(detail.id), saved);
      void qc.invalidateQueries({ queryKey: ak.blueprint(detail.id) });
      if (!pending.current) setSaveState("saved");
    } catch (e) {
      toast.error(e);
      setSaveState("error");
      // Fall back to what the server has.
      const server = qc.getQueryData<AssessmentDetail>(qk.assessment(detail.id));
      if (server && !pending.current) setPaper(server.items.map(toPaper));
    } finally {
      inflight.current = false;
      if (pending.current) void flush();
    }
  };

  const commit = (next: PaperItem[]) => {
    setPaper(next);
    if (!next.length) {
      pending.current = null;
      setSaveState("empty");
      return;
    }
    pending.current = next;
    void flush();
  };

  const add = (qs: Question[]) => {
    const fresh = qs.filter((q) => !inPaper.has(q.id));
    if (!fresh.length) return;
    commit([
      ...paper,
      ...fresh.map((q) => ({
        question_id: q.id,
        marks: q.default_marks,
        negative_marks: 0,
        choice_group: null,
        stem_preview: q.stem.slice(0, 140),
      })),
    ]);
  };
  const remove = (id: string) => commit(paper.filter((p) => p.question_id !== id));
  // As printed: internal-choice alternatives read 5(a), 5(b) (same rule as the server).
  const labels = itemLabels(paper.map((p) => p.choice_group));
  const move = (i: number, d: -1 | 1) => {
    const next = [...paper];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    commit(next);
  };
  const setMarks = (id: string, marks: number) => commit(paper.map((p) => (p.question_id === id ? { ...p, marks } : p)));
  const setItem = (id: string, patch: Partial<PaperItem>) =>
    commit(paper.map((p) => (p.question_id === id ? { ...p, ...patch } : p)));
  const applyNegative = (value: number) =>
    commit(
      paper.map((p) =>
        WRITTEN.has(byId.get(p.question_id)?.question_type ?? "") ? p : { ...p, negative_marks: value },
      ),
    );

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
        <Card padded={false}>
          <div className="px-5 pt-5">
            <CardHeader
              title="Question paper"
              description={`${paper.length} question${paper.length === 1 ? "" : "s"} · ${fmtNumber(totalMarks)} marks`}
              action={<SaveIndicator state={saveState} />}
            />
          </div>
          {online && objective.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 pb-3 text-xs text-slate-600">
              <span className="font-medium text-slate-700">Negative marking</span>
              <span>
                {negativeCount ? `${negativeCount} of ${objective.length} objective questions` : "None"} · written answers are never penalised
              </span>
              <span className="ml-auto flex items-center gap-1.5">
                Wrong answer loses
                <Input
                  aria-label="Negative marks for every objective question"
                  type="number"
                  min={0}
                  step={0.25}
                  value={negativeAll}
                  onChange={(e) => setNegativeAll(e.target.value)}
                  className="h-7 w-16 px-2 text-xs"
                />
                <Button size="sm" variant="secondary" className="h-7 px-2 text-xs" onClick={() => applyNegative(Math.max(0, Number(negativeAll) || 0))}>
                  Apply to all
                </Button>
                {negativeCount > 0 && (
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => applyNegative(0)}>
                    Remove
                  </Button>
                )}
              </span>
            </div>
          )}
          {unapproved.length > 0 && (
            <div className="px-5 pb-3">
              <Callout tone="amber" title={`${unapproved.length} question${unapproved.length === 1 ? " isn't" : "s aren't"} approved yet`}>
                <p>Only approved questions can be published.</p>
                <Button
                  size="sm"
                  variant="success"
                  className="mt-2"
                  icon={<CheckCheck className="size-4" />}
                  loading={approve.busy}
                  onClick={() => approve.run(unapproved)}
                >
                  Approve all in paper
                </Button>
              </Callout>
            </div>
          )}
          {paper.length === 0 ? (
            <EmptyState
              title="No questions yet"
              description="Add questions from the bank below. The paper saves automatically and the blueprint check updates as you go."
            />
          ) : (
            <ol className="divide-y divide-slate-100 border-t border-slate-100" aria-label="Question paper">
              {paper.map((p, i) => {
                const q = byId.get(p.question_id);
                return (
                  <li key={p.question_id} aria-label={`Paper question ${labels[i]}`} className="flex gap-3 px-5 py-3">
                    <span className="mt-0.5 w-9 shrink-0 text-sm font-bold text-slate-400">{labels[i]}</span>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm text-slate-900">{q?.stem ?? p.stem_preview}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {q && <ProfileBadges q={q} lookups={lookups} showType={false} bare />}
                        {q && q.status !== "approved" && (
                          <>
                            <StatusBadge status={q.status} />
                            <Button
                              size="sm"
                              variant="subtle"
                              className="h-6 px-2 text-xs"
                              onClick={() => approve.change.mutate({ id: q.id, status: "approved" })}
                              aria-label={`Approve paper question ${labels[i]}`}
                            >
                              Approve
                            </Button>
                          </>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        <label className="mr-2 flex items-center gap-1.5 text-xs text-slate-600">
                          Marks
                          <MarksInput value={p.marks} onCommit={(m) => setMarks(p.question_id, m)} label={`Marks for question ${labels[i]}`} />
                        </label>
                        {online && q && !WRITTEN.has(q.question_type) && (
                          <label className="mr-2 flex items-center gap-1.5 text-xs text-slate-600">
                            Wrong −
                            <MarksInput
                              value={p.negative_marks}
                              allowZero
                              onCommit={(m) => setItem(p.question_id, { negative_marks: m })}
                              // Not "Negative marks for question N": that contains the marks input's own name.
                              label={`Marks deducted if question ${labels[i]} is wrong`}
                            />
                          </label>
                        )}
                        <label className="mr-2 flex items-center gap-1.5 text-xs text-slate-600" title="Questions with the same choice group are alternatives: students answer either one, and the better one counts.">
                          Either/or
                          <Input
                            aria-label={`Choice group for question ${labels[i]}`}
                            placeholder="—"
                            maxLength={16}
                            defaultValue={p.choice_group ?? ""}
                            onBlur={(e) => {
                              const value = e.target.value.trim() || null;
                              if (value !== p.choice_group) setItem(p.question_id, { choice_group: value });
                            }}
                            className="h-7 w-14 px-2 text-xs"
                          />
                        </label>
                        {p.choice_group && <Badge tone="violet">or-group {p.choice_group}</Badge>}
                        {i > 0 && (
                          <IconButton label={`Move question ${labels[i]} up`} onClick={() => move(i, -1)}>
                            <ArrowUp className="size-4" />
                          </IconButton>
                        )}
                        {i < paper.length - 1 && (
                          <IconButton label={`Move question ${labels[i]} down`} onClick={() => move(i, 1)}>
                            <ArrowDown className="size-4" />
                          </IconButton>
                        )}
                        <IconButton label={`Remove question ${labels[i]}`} onClick={() => remove(p.question_id)} danger>
                          <Trash2 className="size-4" />
                        </IconButton>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>

        <BankPicker
          bank={bank.data}
          loading={bank.isLoading}
          error={bank.error}
          course={course}
          courseId={courseId}
          lookups={lookups}
          inPaper={inPaper}
          bankNumber={bankNumber}
          onAdd={add}
          onRemove={remove}
        />
      </div>

      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        <Card>
          <CardHeader title="Blueprint check" description="Updates each time the paper saves." />
          {paper.length === 0 && saveState === "empty" && detail.items.length > 0 ? (
            <p className="text-sm text-slate-500">An empty paper isn't saved. Add a question to update the check.</p>
          ) : (
            <BlueprintPanel
              check={blueprint.data}
              error={blueprint.error}
              loading={blueprint.isLoading}
              course={course}
              blueprint={detail.blueprint}
            />
          )}
        </Card>
        <Button className="w-full" onClick={onNext} disabled={saveState === "saving" || paper.length === 0} icon={<ArrowRight className="size-4" />}>
          Review and publish
        </Button>
      </aside>
    </div>
  );
}

function SaveIndicator({ state }: { state: SaveState }) {
  const map = {
    saved: { text: "All changes saved", cls: "text-teal-700" },
    saving: { text: "Saving…", cls: "text-slate-500" },
    error: { text: "Not saved", cls: "text-rose-700" },
    empty: { text: "Add a question to save", cls: "text-slate-500" },
  } as const;
  return (
    <span className={clsx("flex items-center gap-1.5 text-xs font-medium", map[state].cls)} role="status" aria-live="polite">
      {state === "saving" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {map[state].text}
    </span>
  );
}

function IconButton({ label, onClick, children, danger }: { label: string; onClick: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={clsx(
        "rounded-lg p-1.5 text-slate-500",
        danger ? "hover:bg-rose-50 hover:text-rose-600" : "hover:bg-slate-100 hover:text-slate-800",
      )}
    >
      {children}
    </button>
  );
}

function MarksInput({
  value,
  onCommit,
  label,
  allowZero = false,
}: {
  value: number;
  onCommit: (v: number) => void;
  label: string;
  allowZero?: boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setDraft(String(value));
  }
  const n = Number(draft);
  const invalid = !((allowZero ? n >= 0 : n > 0) && n <= 100) || draft.trim() === "";
  const commit = () => {
    if (invalid) setDraft(String(value));
    else if (n !== value) onCommit(n);
  };
  return (
    <input
      type="number"
      min={allowZero ? 0 : 0.25}
      max={100}
      step={0.25}
      value={draft}
      aria-label={label}
      aria-invalid={invalid}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), commit())}
      className="h-7 w-16 rounded-lg border border-slate-300 px-2 text-sm aria-[invalid=true]:border-red-400"
    />
  );
}

function BankPicker({
  bank,
  loading,
  error,
  course,
  courseId,
  lookups,
  inPaper,
  bankNumber,
  onAdd,
  onRemove,
}: {
  bank?: Question[];
  loading: boolean;
  error: unknown;
  course?: CourseDetail;
  courseId: string;
  lookups: ReturnType<typeof courseLookups>;
  inPaper: Set<string>;
  bankNumber: Map<string, number>;
  onAdd: (qs: Question[]) => void;
  onRemove: (id: string) => void;
}) {
  const [unit, setUnit] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [search, setSearch] = useState("");
  const [hideAdded, setHideAdded] = useState(true);
  const [limit, setLimit] = useState(20);
  const unitOfTopic = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of course?.units ?? []) for (const t of u.topics) m.set(t.id, u.id);
    return m;
  }, [course]);
  const term = search.trim().toLowerCase();
  const rows = (bank ?? []).filter(
    (q) =>
      q.status !== "retired" &&
      (!hideAdded || !inPaper.has(q.id)) &&
      (!unit || unitOfTopic.get(q.topic_id) === unit) &&
      (!difficulty || q.difficulty === difficulty) &&
      (!term || q.stem.toLowerCase().includes(term) || q.skills.some((s) => s.toLowerCase().includes(term))),
  );
  const addable = rows.filter((q) => !inPaper.has(q.id));

  return (
    <Card padded={false}>
      <div className="px-5 pt-5">
        <CardHeader
          title="Add from the question bank"
          description="Retired questions are hidden. Draft questions can be added and approved later."
          action={
            <ButtonLink to={`/faculty/questions/new?course=${courseId}`} size="sm" variant="ghost" icon={<Plus className="size-4" />}>
              Write new
            </ButtonLink>
          }
        />
        <div className="grid gap-2 sm:grid-cols-[1fr_10.5rem_1.3fr]">
          <Select aria-label="Filter by unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="">All units</option>
            {course?.units.map((u) => (
              <option key={u.id} value={u.id}>
                Unit {u.roman} · {u.title}
              </option>
            ))}
          </Select>
          <Select aria-label="Filter by difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
            <option value="">Any difficulty</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </Select>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <Input
              type="search"
              aria-label="Search the bank"
              placeholder="Search stem or skill"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pb-3">
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" className="size-4 accent-brand-600" checked={hideAdded} onChange={(e) => setHideAdded(e.target.checked)} />
            Hide questions already in the paper
          </label>
          {addable.length > 1 && (
            <Button size="sm" variant="subtle" icon={<Plus className="size-4" />} onClick={() => onAdd(addable)}>
              Add all {addable.length} shown
            </Button>
          )}
        </div>
      </div>
      {error ? (
        <div className="px-5 pb-5">
          <ErrorState error={error} />
        </div>
      ) : loading ? (
        <div className="space-y-2 px-5 pb-5">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : rows.length === 0 ? (
        <p className="border-t border-slate-100 px-5 py-6 text-center text-sm text-slate-500">
          {bank?.length ? "No questions match. Try another unit or clear the search." : "This course's bank is empty. Write a question first."}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-slate-100 border-t border-slate-100" aria-label="Question bank">
            {rows.slice(0, limit).map((q) => {
              const added = inPaper.has(q.id);
              const n = bankNumber.get(q.id);
              return (
                <li key={q.id} aria-label={`Bank question ${n}`} className={clsx("flex gap-3 px-5 py-3", added && "bg-brand-50/40")}>
                  <span className="mt-0.5 w-8 shrink-0 text-xs font-semibold text-slate-400">Q{n}</span>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm text-slate-900">{q.stem}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <ProfileBadges q={q} lookups={lookups} showType={false} bare />
                      {q.status !== "approved" && <StatusBadge status={q.status} />}
                      <span className="text-xs text-slate-500">· {fmtNumber(q.default_marks)} marks</span>
                    </div>
                  </div>
                  {added ? (
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge tone="brand">In paper</Badge>
                      <Button size="sm" variant="ghost" onClick={() => onRemove(q.id)}>
                        Remove
                      </Button>
                    </div>
                  ) : (
                    <Button size="sm" variant="secondary" className="shrink-0" icon={<Plus className="size-4" />} onClick={() => onAdd([q])}>
                      Add
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {rows.length > limit && (
            <div className="border-t border-slate-100 p-3 text-center">
              <Button size="sm" variant="ghost" onClick={() => setLimit((l) => l + 30)}>
                Show more ({rows.length - limit} left)
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
