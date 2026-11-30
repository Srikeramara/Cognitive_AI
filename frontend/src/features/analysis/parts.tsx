/** Engine v2 building blocks: where marks went, findings, mastery, root causes, habits, AI preview. */
import clsx from "clsx";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bot,
  ChevronDown,
  Gauge,
  Minus,
  RefreshCcw,
  ShieldCheck,
  Timer,
  TrendingDown,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import type { Schemas } from "@/api/client";
import { Badge, Callout } from "@/components/ui";
import { pct } from "@/lib/format";
import { useQuestionLabels } from "@/lib/numbering";

import {
  causeMeta,
  evidenceRows,
  FINDING_LABEL,
  fmtMarks,
  MASTERY,
  questions,
  type Audience,
  type Finding,
  type MarksImpact as Impact,
  type Mastery,
  type RootCause,
} from "./model";

/* ---------- Where the marks went ---------- */

export function MarksImpact({ impact, audience }: { impact: Impact | null | undefined; audience: Audience }) {
  const labels = useQuestionLabels();
  if (!impact || !impact.total_lost) {
    return <p className="text-sm text-slate-500">{audience === "student" ? "You didn't lose any marks. Well done." : "No marks lost."}</p>;
  }
  const causes = impact.causes.filter((c) => c.marks > 0);
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <p className="text-sm text-slate-600">
          <span className="text-2xl font-bold text-slate-900">{fmtMarks(impact.total_lost)}</span> marks lost
        </p>
        {impact.recoverable > 0 && (
          <p className="text-sm text-teal-800">
            <span className="text-2xl font-bold text-teal-700">{fmtMarks(impact.recoverable)}</span>{" "}
            {audience === "student" ? "within quick reach" : "recoverable without new teaching"}
          </p>
        )}
      </div>
      <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-slate-100" role="img" aria-label="Marks lost, split by cause">
        {causes.map((c) => (
          <div
            key={c.cause}
            className={causeMeta(c.cause).colour}
            style={{ width: `${(c.marks / impact.total_lost) * 100}%` }}
            title={`${causeMeta(c.cause)[audience]}: ${fmtMarks(c.marks)}`}
          />
        ))}
      </div>
      <ul className="mt-3 divide-y divide-slate-100">
        {causes.map((c) => {
          const m = causeMeta(c.cause);
          return (
            <li key={c.cause} className="flex items-start gap-3 py-2">
              <i className={clsx("mt-1.5 size-2.5 shrink-0 rounded-sm", m.colour)} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-slate-800">
                  {m[audience]}
                  {m.recoverable && <Badge tone="teal">quick win</Badge>}
                </p>
                <p className="text-xs text-slate-500">
                  {questions(c.items, 8, labels)}
                  {audience === "faculty" && m.hint ? ` · ${m.hint}` : ""}
                </p>
              </div>
              <span className="shrink-0 text-sm font-bold text-slate-900">{fmtMarks(c.marks)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ---------- Findings (faculty) ---------- */

const SEVERITY_TONE = { high: "rose", medium: "amber", low: "slate" } as const;

export function FindingCard({ f }: { f: Finding }) {
  const labels = useQuestionLabels();
  const rows = evidenceRows(f.evidence);
  return (
    <li className={clsx("rounded-xl border p-3.5", f.positive ? "border-teal-100 bg-teal-50/40" : "border-slate-200 bg-white")}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold text-slate-900">{FINDING_LABEL[f.code] ?? f.code}</p>
        {!f.positive && <Badge tone={SEVERITY_TONE[f.severity]}>{f.severity}</Badge>}
        {f.confidence && !f.positive && <Badge tone="slate">{f.confidence} confidence</Badge>}
        {f.audience && !f.audience.includes("student") && <Badge tone="violet">faculty only</Badge>}
        {f.impact_marks > 0 && <span className="ml-auto text-xs font-semibold text-slate-600">{fmtMarks(f.impact_marks)} marks</span>}
      </div>
      <p className="mt-1.5 text-[13px] leading-relaxed text-slate-700">{f.faculty_text}</p>
      {f.faculty_action && (
        <p className="mt-1.5 flex gap-1.5 text-[13px] text-brand-800">
          <ArrowRight className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {f.faculty_action}
        </p>
      )}
      {(rows.length > 0 || f.items.length > 0) && (
        <details className="group mt-2">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700">
            <ChevronDown className="size-3.5 transition group-open:rotate-180" aria-hidden />
            How the engine decided
          </summary>
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
            {f.items.length > 0 && <EvidenceRow k="questions" v={questions(f.items, 12, labels)} />}
            {rows.map(([k, v]) => (
              <EvidenceRow key={k} k={k} v={v} />
            ))}
          </dl>
        </details>
      )}
    </li>
  );
}

function EvidenceRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-slate-500">{k}</dt>
      <dd className="min-w-0 font-medium break-words text-slate-800">{v}</dd>
    </div>
  );
}

/* ---------- Action steps (student) ---------- */

export function ActionSteps({ actions }: { actions: Finding[] }) {
  const steps = actions.filter((a) => !a.positive && a.action);
  if (!steps.length) return null;
  return (
    <ol className="space-y-3">
      {steps.slice(0, 4).map((a, i) => (
        <li key={a.id} className="flex gap-3">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-600 text-sm font-bold text-white">{i + 1}</span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">{a.action}</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-slate-600">{a.text}</p>
            {a.impact_marks > 0 && <p className="mt-1 text-xs font-medium text-teal-700">Worth up to {fmtMarks(a.impact_marks)} marks</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ---------- Mastery ---------- */

export function MasteryList({ mastery, audience }: { mastery: Mastery[]; audience: Audience }) {
  if (!mastery.length) return <p className="text-sm text-slate-500">No topic evidence yet.</p>;
  const order = { not_yet: 0, developing: 1, secure: 2, insufficient: 3 };
  const rows = [...mastery].sort((a, b) => order[a.label] - order[b.label] || a.mean - b.mean);
  return (
    <ul className="space-y-3">
      {rows.map((m) => {
        const meta = MASTERY[m.label];
        return (
          <li key={m.topic}>
            <div className="mb-1 flex items-center justify-between gap-2 text-[13px]">
              <span className="min-w-0 font-medium break-words text-slate-700">{m.topic}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                <Trend trend={m.trend} />
                <Badge tone={meta.tone}>{meta.label}</Badge>
              </span>
            </div>
            <div className="relative h-2 rounded-full bg-slate-100" title={`${pct(m.lower)}–${pct(m.upper)} (80% range)`}>
              <div
                className="absolute inset-y-0 rounded-full bg-slate-300/70"
                style={{ left: `${m.lower * 100}%`, width: `${Math.max(1, (m.upper - m.lower) * 100)}%` }}
                aria-hidden
              />
              <div className={clsx("absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white", meta.bar)} style={{ left: `${m.mean * 100}%` }} />
            </div>
            {audience === "faculty" && (
              <p className="mt-0.5 text-[11px] text-slate-500">
                estimate {pct(m.mean)} (80% range {pct(m.lower)}–{pct(m.upper)}) · this test {pct(m.now)}
                {m.before !== null && m.before !== undefined ? ` · before ${pct(m.before)}` : ""}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Trend({ trend }: { trend: Mastery["trend"] }) {
  if (trend === "improving") return <ArrowUpRight className="size-4 text-teal-600" aria-label="improving" />;
  if (trend === "slipping") return <ArrowDownRight className="size-4 text-rose-600" aria-label="slipping" />;
  if (trend === "steady") return <Minus className="size-4 text-slate-400" aria-label="steady" />;
  return null;
}

/* ---------- Root-cause chain ---------- */

export function RootCauseChain({ causes, audience }: { causes: RootCause[]; audience: Audience }) {
  if (!causes.length) return null;
  return (
    <ul className="space-y-3">
      {causes.map((rc) => (
        <li key={rc.root} className="rounded-xl border border-rose-100 bg-rose-50/50 p-3.5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white">{rc.root}</span>
            {rc.dependents.map((d) => (
              <span key={d} className="flex items-center gap-2">
                <ArrowRight className="size-4 text-rose-400" aria-hidden />
                <span className="rounded-lg bg-white px-2.5 py-1 font-medium text-rose-900 ring-1 ring-rose-200">{d}</span>
              </span>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-slate-700">
            {audience === "student"
              ? `Start with ${rc.root}. The later topics build on it, so fixing it first makes the rest easier.`
              : `Weak on ${rc.dependents.join(", ")} and on its prerequisite ${rc.root}${rc.root_accuracy !== null && rc.root_accuracy !== undefined ? ` (${pct(rc.root_accuracy)} there)` : ""}. Re-teach ${rc.root} first.`}
          </p>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Habits ---------- */

export interface HabitsData {
  calibration?: { label?: string; rated?: number; accuracy_when_sure?: number | null; accuracy_when_unsure?: number | null } | null;
  changes?: { wrong_to_right?: number | null; right_to_wrong?: number | null; net_marks?: number | null } | null;
  pacing?: { time_trouble?: boolean | null; unreached?: number; time_used?: number | null } | null;
  stamina_drop?: boolean;
}

export function Habits({ habits, audience, stacked = false }: { habits: HabitsData; audience: Audience; stacked?: boolean }) {
  const cal = habits.calibration;
  const ch = habits.changes;
  const pace = habits.pacing;
  const calText: Record<string, string> = {
    well_calibrated: audience === "student" ? "Your 'very sure' is reliable" : "Well calibrated",
    overconfident: audience === "student" ? "'Very sure' is often wrong" : "Overconfident",
    underconfident: audience === "student" ? "You know more than you think" : "Underconfident",
    uninformative: audience === "student" ? "Your ratings don't predict results yet" : "Ratings uninformative",
  };
  return (
    <div className={clsx("grid gap-3", !stacked && "sm:grid-cols-3")}>
      <Habit icon={<Gauge className="size-4" />} title="How sure vs how right">
        {cal && cal.rated ? (
          <>
            <p className="font-semibold text-slate-900">{calText[cal.label ?? ""] ?? "Not enough ratings"}</p>
            <p className="mt-1 text-xs text-slate-600">
              Right {pct(cal.accuracy_when_sure)} when very sure, {pct(cal.accuracy_when_unsure)} when not ({cal.rated} rated)
            </p>
          </>
        ) : (
          <p className="text-xs text-slate-500">No confidence ratings given.</p>
        )}
      </Habit>
      <Habit icon={<RefreshCcw className="size-4" />} title="Changing answers">
        {ch && (ch.wrong_to_right || ch.right_to_wrong) ? (
          <>
            <p className={clsx("font-semibold", (ch.net_marks ?? 0) < 0 ? "text-rose-700" : "text-teal-700")}>
              {(ch.net_marks ?? 0) >= 0 ? `+${fmtMarks(ch.net_marks)}` : fmtMarks(ch.net_marks)} marks overall
            </p>
            <p className="mt-1 text-xs text-slate-600">
              {ch.wrong_to_right ?? 0} fixed (wrong → right), {ch.right_to_wrong ?? 0} lost (right → wrong)
            </p>
          </>
        ) : (
          <p className="text-xs text-slate-500">No answer changes that affected marks.</p>
        )}
      </Habit>
      <Habit icon={<Timer className="size-4" />} title="Time">
        {pace ? (
          <>
            <p className={clsx("font-semibold", pace.time_trouble ? "text-rose-700" : "text-slate-900")}>
              {pace.time_trouble ? "Ran short of time" : `Used ${pct(pace.time_used)} of the time`}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              {pace.unreached ? `${pace.unreached} question(s) never reached` : "Reached every question"}
              {habits.stamina_drop ? " · did better in the first half" : ""}
            </p>
          </>
        ) : (
          <p className="text-xs text-slate-500">Timing wasn't recorded for this attempt.</p>
        )}
      </Habit>
    </div>
  );
}

function Habit({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3 text-[13px]">
      <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
        {icon}
        {title}
      </p>
      {children}
    </div>
  );
}

/* ---------- Low effort ---------- */

export function EffortBanner({ effort, audience }: { effort?: { low_effort?: boolean | null; rapid?: number | null; answered?: number | null } | null; audience: Audience }) {
  if (!effort?.low_effort) return null;
  return (
    <Callout tone="amber" icon={<TrendingDown className="size-4" />} title={audience === "student" ? "This test probably doesn't show what you know" : "Low effort: don't read these marks as knowledge"}>
      {audience === "student"
        ? `${effort.rapid ?? 0} of ${effort.answered ?? 0} answers were given within a few seconds. If something got in the way, talk to your faculty. A re-attempt may be possible.`
        : `${effort.rapid ?? 0} of ${effort.answered ?? 0} answers were faster than anyone could read the question. Knowledge findings are withheld; have a short, non-judgemental conversation first.`}
    </Callout>
  );
}

/* ---------- What the AI would see ---------- */

export function AiPreviewPanel({ preview }: { preview: Schemas["AiPreviewOut"] | undefined }) {
  const [showPacket, setShowPacket] = useState(false);
  if (!preview) return null;
  const est = preview.assessment_estimate as { students?: number; calls?: number; total_tokens?: number; total_cost?: number; note?: string } | null | undefined;
  const priced = preview.estimated_cost > 0 || (est?.total_cost ?? 0) > 0;
  return (
    <div className="text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={preview.enabled ? "green" : "slate"} dot>
          {preview.enabled ? `AI on · ${preview.model}` : "AI off"}
        </Badge>
        <span className="text-xs text-slate-500">{preview.note}</span>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
        <Stat k="Instructions" v={`${preview.system_tokens} tok`} hint="fixed, cacheable" />
        <Stat k="Findings packet" v={`${preview.packet_tokens} tok`} hint="anonymised" />
        <Stat k="Reply cap" v={`${preview.max_output_tokens} tok`} hint="guarded" />
      </dl>
      {est && (
        <p className="mt-3 text-xs text-slate-600">
          Whole class: {est.calls} calls, about {est.total_tokens?.toLocaleString("en-IN")} tokens
          {priced ? `, about $${est.total_cost?.toFixed(3)}` : " (set a price per million tokens to see cost)"}. {est.note}
        </p>
      )}
      {!est && priced && <p className="mt-3 text-xs text-slate-600">About ${preview.estimated_cost.toFixed(4)} for this narrative, once, then cached.</p>}
      <details className="group mt-3" onToggle={(e) => setShowPacket(e.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700">
          <ChevronDown className="size-3.5 transition group-open:rotate-180" aria-hidden />
          Exactly what the model would receive
        </summary>
        {showPacket && (
          <pre className="mt-2 max-h-72 overflow-auto rounded-xl bg-slate-900 p-3 text-[11px] leading-relaxed text-slate-100">
            {JSON.stringify(preview.packet, null, 2)}
          </pre>
        )}
      </details>
      <p className="mt-3 flex gap-1.5 text-xs text-slate-500">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        No names, roll numbers or raw answers. Any AI wording is checked against this packet; invented numbers or labels are rejected and the engine's own wording is used.
      </p>
    </div>
  );
}

function Stat({ k, v, hint }: { k: string; v: string; hint: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-2 py-2">
      <dt className="text-[11px] text-slate-500">{k}</dt>
      <dd className="text-sm font-bold text-slate-900">{v}</dd>
      <dd className="text-[10px] text-slate-400">{hint}</dd>
    </div>
  );
}

export const AiIcon = Bot;
