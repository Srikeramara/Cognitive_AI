import clsx from "clsx";
import { BarChart3, ChevronDown, Info, PlayCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";

import {
  Badge,
  Button,
  ButtonLink,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  Select,
  Skeleton,
  Switch,
} from "@/components/ui";
import { humanise, pct, ratio } from "@/lib/format";
import { ITEM_FLAG_LABEL } from "@/lib/patterns";

import { isNotAnalysed, useAssessmentDetail, useItemStatistics, useRunAnalysis, type ItemStatistic } from "./insights/api";
import { DIFFICULTY_TONE, FLAG_EXPLANATION } from "./insights/copy";
import { OptionDistribution } from "./insights/OptionDistribution";
import { assessmentName } from "./insights/todo";

const isFlagged = (i: ItemStatistic) => i.flags.some((f) => f !== "insufficient_responses");

export default function ItemAnalysisPage() {
  const { assessmentId } = useParams();
  const [params, setParams] = useSearchParams();
  const assessment = useAssessmentDetail(assessmentId);
  const stats = useItemStatistics(assessmentId);
  const run = useRunAnalysis(assessmentId);

  const flaggedOnly = params.get("flagged") === "1";
  const topic = params.get("topic") ?? "";
  const initialItem = Number(params.get("item")) || null;
  const [open, setOpen] = useState<Set<number>>(() => new Set(initialItem ? [initialItem] : []));

  const update = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        next.delete("item");
        return next;
      },
      { replace: true },
    );

  const items = useMemo(() => stats.data ?? [], [stats.data]);
  const topics = useMemo(() => [...new Set(items.map((i) => i.topic))].sort(), [items]);
  const visible = items.filter((i) => (!flaggedOnly || isFlagged(i)) && (!topic || i.topic === topic));
  const flaggedCount = items.filter(isFlagged).length;
  const a = assessment.data;

  const toggle = (n: number) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });

  const header = (
    <PageHeader
      breadcrumbs={[
        { label: "Home", to: "/faculty" },
        { label: a?.short_code ?? "Assessment", to: `/faculty/assessments/${assessmentId}/insights` },
        { label: "Item analysis" },
      ]}
      title={a ? `Item analysis · ${assessmentName(a)}` : "Item analysis"}
      description="Is the difficulty in the learning, or in the question? Check flagged items before re-teaching a topic."
      actions={
        <>
          <ButtonLink to={`/faculty/assessments/${assessmentId}/insights`} variant="secondary" size="sm" icon={<BarChart3 className="size-4" />}>
            Class insights
          </ButtonLink>
          <ButtonLink to={`/faculty/assessments/${assessmentId}`} variant="ghost" size="sm">
            Assessment page
          </ButtonLink>
        </>
      }
    />
  );

  if (assessment.error) return <ErrorState error={assessment.error} onRetry={() => assessment.refetch()} />;
  if (stats.isLoading)
    return (
      <>
        {header}
        <Skeleton className="h-96" />
      </>
    );
  if (stats.error) {
    return (
      <>
        {header}
        {isNotAnalysed(stats.error) ? (
          <Card>
            <EmptyState
              icon={<BarChart3 className="size-6" />}
              title="No item statistics yet"
              description={
                a?.status === "closed" || a?.status === "results_released"
                  ? "Run the analysis to compute difficulty, discrimination, timing and answer-choice patterns for every question."
                  : "Item statistics appear once the assessment is closed and analysed."
              }
              action={
                a?.status === "closed" || a?.status === "results_released" ? (
                  <Button loading={run.isPending} onClick={() => run.mutate(undefined)} icon={<PlayCircle className="size-4" />}>
                    Run analysis
                  </Button>
                ) : (
                  <ButtonLink to={`/faculty/assessments/${assessmentId}`} variant="secondary">
                    Go to the assessment page
                  </ButtonLink>
                )
              }
            />
          </Card>
        ) : (
          <ErrorState error={stats.error} onRetry={() => stats.refetch()} />
        )}
      </>
    );
  }

  const byTag = (["easy", "medium", "hard"] as const).map((tag) => {
    const own = items.filter((i) => i.difficulty === tag && i.difficulty_index !== null);
    return {
      tag,
      count: own.length,
      p: own.length ? own.reduce((s, i) => s + (i.difficulty_index ?? 0), 0) / own.length : null,
    };
  });

  return (
    <>
      {header}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="How to read this" />
          <dl className="grid gap-3 text-[13px] text-slate-600 sm:grid-cols-3">
            <div>
              <dt className="font-semibold text-slate-800">p (share correct)</dt>
              <dd>Proportion of students who answered correctly. Low p means hard for this class.</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-800">Discrimination (D)</dt>
              <dd>p of the top 27% minus p of the bottom 27%. Below 0.20 tells you little about who understood.</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-800">Time</dt>
              <dd>Median time spent vs the expected time, adjusted for PwD compensatory time.</dd>
            </div>
          </dl>
        </Card>
        <Card>
          <CardHeader title="Tagged vs observed difficulty" />
          <ul className="space-y-2 text-[13px]">
            {byTag.map((t) => (
              <li key={t.tag} className="flex items-center justify-between gap-2">
                <Badge tone={DIFFICULTY_TONE[t.tag]}>{humanise(t.tag)}</Badge>
                <span className="text-slate-600">
                  {t.count} item{t.count === 1 ? "" : "s"} · <b className="text-slate-900">{pct(t.p)}</b> correct on average
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card className="mt-5" padded={false}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="sm:w-64">
            <Switch
              id="flagged-only"
              checked={flaggedOnly}
              onChange={(v) => update("flagged", v ? "1" : null)}
              label={`Flagged only (${flaggedCount})`}
              description="Questions whose statistics need a look"
            />
          </div>
          <Field label="Topic" htmlFor="topic-filter" className="sm:w-72">
            <Select id="topic-filter" value={topic} onChange={(e) => update("topic", e.target.value || null)}>
              <option value="">All topics</option>
              {topics.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="hidden grid-cols-[3rem_1fr_5.5rem_4rem_4rem_4.5rem_12rem_2rem] gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-2.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase lg:grid">
          <span>Q</span>
          <span>Topic</span>
          <span>Tagged</span>
          <span title="Share correct">p</span>
          <span title="Discrimination">D</span>
          <span>Time</span>
          <span>Flags</span>
          <span className="sr-only">Expand</span>
        </div>
        {visible.length ? (
          <ul aria-label="Items">
            {visible.map((i) => (
              <ItemRow key={i.item_id} item={i} open={open.has(i.number)} onToggle={() => toggle(i.number)} />
            ))}
          </ul>
        ) : (
          <EmptyState
            className="py-10"
            title={flaggedOnly ? "No flagged questions match" : "No questions match"}
            description={flaggedOnly ? "Every question in this view behaved as expected." : "Try another topic."}
            action={
              <Button variant="secondary" size="sm" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
                Show all questions
              </Button>
            }
          />
        )}
      </Card>
    </>
  );
}

function ItemRow({ item: i, open, onToggle }: { item: ItemStatistic; open: boolean; onToggle: () => void }) {
  const flags = i.flags;
  const dist = i.option_distribution as {
    all?: Record<string, number>;
    upper?: Record<string, number>;
    lower?: Record<string, number>;
    correct_labels?: string[];
  };
  const panelId = `item-panel-${i.number}`;
  const d = i.discrimination_index;
  return (
    <li className="border-b border-slate-100 last:border-0" data-item={i.number}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Q${i.label || i.number} ${i.topic}: ${open ? "hide" : "show"} details`}
        className={clsx("w-full px-5 py-3.5 text-left hover:bg-slate-50/80", open && "bg-slate-50/80")}
      >
        <div className="grid grid-cols-[3rem_1fr_1.5rem] items-start gap-3 lg:grid-cols-[3rem_1fr_5.5rem_4rem_4rem_4.5rem_12rem_2rem] lg:items-center">
          <span className="text-sm font-bold text-slate-900">Q{i.label || i.number}</span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-slate-800">{i.topic}</span>
            <span className="block truncate text-xs text-slate-500">{i.stem_preview}</span>
            {/* Compact metrics on small screens */}
            <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-600 lg:hidden">
              <Badge tone={DIFFICULTY_TONE[i.difficulty] ?? "slate"}>{humanise(i.difficulty)}</Badge>
              <span>
                p <b className="text-slate-900">{i.difficulty_index?.toFixed(2) ?? "—"}</b>
              </span>
              <span>
                D <b className={clsx(d !== null && d < 0.2 ? "text-amber-700" : "text-slate-900")}>{d?.toFixed(2) ?? "—"}</b>
              </span>
              <span>
                Time <b className="text-slate-900">{ratio(i.median_time_ratio)}</b>
              </span>
            </span>
            {flags.length > 0 && (
              <span className="mt-2 flex flex-wrap gap-1 lg:hidden">
                {flags.map((f) => (
                  <Badge key={f} tone={ITEM_FLAG_LABEL[f]?.tone ?? "slate"}>
                    {ITEM_FLAG_LABEL[f]?.label ?? humanise(f)}
                  </Badge>
                ))}
              </span>
            )}
          </span>
          <span className="hidden lg:block">
            <Badge tone={DIFFICULTY_TONE[i.difficulty] ?? "slate"}>{humanise(i.difficulty)}</Badge>
          </span>
          <span className="hidden text-sm font-semibold text-slate-900 tabular-nums lg:block">{i.difficulty_index?.toFixed(2) ?? "—"}</span>
          <span className={clsx("hidden text-sm font-semibold tabular-nums lg:block", d !== null && d < 0.2 ? "text-amber-700" : "text-slate-900")}>
            {d?.toFixed(2) ?? "—"}
          </span>
          <span className="hidden text-sm text-slate-700 tabular-nums lg:block">{ratio(i.median_time_ratio)}</span>
          <span className="hidden flex-wrap gap-1 lg:flex">
            {flags.length ? (
              flags.map((f) => (
                <Badge key={f} tone={ITEM_FLAG_LABEL[f]?.tone ?? "slate"}>
                  {ITEM_FLAG_LABEL[f]?.label ?? humanise(f)}
                </Badge>
              ))
            ) : (
              <span className="text-xs text-slate-400">None</span>
            )}
          </span>
          <ChevronDown className={clsx("size-5 text-slate-400 transition-transform", open && "rotate-180")} aria-hidden />
        </div>
      </button>
      {open && (
        <div id={panelId} className="space-y-4 bg-slate-50/80 px-5 pt-1 pb-5">
          <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-800">
            <span className="mr-1 text-xs font-semibold text-slate-500 uppercase">Question</span>
            {i.stem_preview}
          </p>
          <p className="text-xs text-slate-500">
            {humanise(i.cognitive_demand)} question · {i.responses_count} graded responses · {pct(i.difficulty_index)} correct
          </p>
          {dist.all && Object.keys(dist.all).length ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="mb-3 text-[13px] font-semibold text-slate-800">Answer choices by group</p>
              <OptionDistribution distribution={dist} highlightDistractor={flags.includes("possibly_ambiguous")} />
            </div>
          ) : (
            <p className="text-[13px] text-slate-500">
              This question has a numeric or written answer, so there are no options to compare. Use p and D above.
            </p>
          )}
          {flags.length > 0 ? (
            <ul className="space-y-2">
              {flags.map((f) => {
                const e = FLAG_EXPLANATION[f];
                return (
                  <li key={f} className="flex gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-950">
                    <Info className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
                    <div>
                      <p className="font-semibold">{ITEM_FLAG_LABEL[f]?.label ?? humanise(f)}</p>
                      {e && (
                        <>
                          <p className="mt-0.5">{e.what}</p>
                          <p className="mt-1 font-medium">What to do: {e.next}</p>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-[13px] text-teal-800">No flags: this question behaved as expected for its tag.</p>
          )}
        </div>
      )}
    </li>
  );
}
