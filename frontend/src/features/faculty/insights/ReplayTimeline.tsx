/**
 * Attempt replay: every visit to a question, in order, laid out on time rows (like lines of text) so
 * each block stays wide enough to read and tap on a phone.
 */
import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui";
import { clock, duration } from "@/lib/format";

import type { ReplaySegment } from "./api";
import { useElementWidth } from "./useElementWidth";

const OVER = 1.3;
const ROW_CHOICES_MIN = [5, 10, 15, 20, 30, 45, 60];

function overExpected(s: ReplaySegment) {
  return s.expected_ms > 0 && s.end_ms - s.start_ms > s.expected_ms * OVER;
}

export function ReplayTimeline({ segments, totalMs }: { segments: ReplaySegment[]; totalMs: number }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [selected, setSelected] = useState<number | null>(null);

  const total = Math.max(totalMs, ...segments.map((s) => s.end_ms), 1);
  const rowMs = useMemo(() => {
    const durations = segments.map((s) => s.end_ms - s.start_ms).sort((a, b) => a - b);
    const median = durations[Math.floor(durations.length / 2)] ?? 60_000;
    const limit = (median * width) / 30; // aim for a typical block ≥ 30 px wide
    const fit = ROW_CHOICES_MIN.map((m) => m * 60_000).filter((ms) => ms <= limit);
    const pick = fit.length ? fit[fit.length - 1] : ROW_CHOICES_MIN[0] * 60_000;
    return Math.min(pick, Math.max(ROW_CHOICES_MIN[0] * 60_000, Math.ceil(total / 60_000) * 60_000));
  }, [segments, width, total]);
  const rows = Math.max(1, Math.ceil(total / rowMs));

  const stats = useMemo(
    () => ({
      visits: segments.length,
      revisits: segments.filter((s) => s.is_revisit).length,
      changes: segments.filter((s) => s.answer_changed).length,
      flags: segments.filter((s) => s.flagged).length,
      over: segments.filter(overExpected).length,
    }),
    [segments],
  );

  if (!segments.length) {
    return (
      <p className="text-sm text-slate-500">
        No navigation events were recorded for this attempt (interaction capture may not have been consented to).
      </p>
    );
  }

  const sel = selected !== null ? segments[selected] : null;

  return (
    <div ref={ref}>
      <dl className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-slate-600">
        <div className="flex gap-1">
          <dt>Time taken</dt>
          <dd className="font-semibold text-slate-900">{duration(totalMs)}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Visits</dt>
          <dd className="font-semibold text-slate-900">{stats.visits}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Revisits</dt>
          <dd className="font-semibold text-slate-900">{stats.revisits}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Visits with answer changes</dt>
          <dd className="font-semibold text-slate-900">{stats.changes}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Flagged</dt>
          <dd className="font-semibold text-slate-900">{stats.flags}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Over {OVER}× expected</dt>
          <dd className="font-semibold text-slate-900">{stats.over}</dd>
        </div>
      </dl>

      <div className="space-y-3" role="group" aria-label="Attempt replay timeline">
        {Array.from({ length: rows }, (_, row) => {
          const rowStart = row * rowMs;
          const rowEnd = rowStart + rowMs;
          const inRow = segments
            .map((s, i) => ({ s, i }))
            .filter(({ s }) => s.end_ms > rowStart && s.start_ms < rowEnd);
          return (
            <div key={row}>
              <p className="mb-0.5 text-[11px] font-medium text-slate-400">
                {Math.round(rowStart / 60_000)}–{Math.round(Math.min(rowEnd, total) / 60_000)} min
              </p>
              <div className="relative h-12 rounded-md bg-slate-50">
                {inRow.map(({ s, i }) => {
                  const a = Math.max(s.start_ms, rowStart);
                  const b = Math.min(s.end_ms, rowEnd);
                  const left = ((a - rowStart) / rowMs) * 100;
                  const w = ((b - a) / rowMs) * 100;
                  const px = (w / 100) * width;
                  const over = overExpected(s);
                  const marks = [s.is_revisit && "↺", s.answer_changed && "✎", s.flagged && "⚑"].filter(Boolean).join("");
                  const result = s.is_correct === null ? "not graded" : s.is_correct ? "correct" : "incorrect";
                  return (
                    <button
                      key={`${i}-${row}`}
                      type="button"
                      onClick={() => setSelected(i)}
                      aria-pressed={selected === i}
                      aria-label={`Visit ${i + 1}: Q${s.number}, ${duration(s.end_ms - s.start_ms)}, ${result}${s.is_revisit ? ", revisit" : ""}${s.answer_changed ? ", answer changed" : ""}${s.flagged ? ", flagged" : ""}${over ? ", over expected time" : ""}`}
                      className={clsx(
                        "absolute bottom-0 flex flex-col items-center justify-end overflow-hidden border-x border-white text-[10px] leading-none font-semibold focus-visible:z-10 focus-visible:outline-2",
                        selected === i && "z-10 ring-2 ring-slate-900",
                      )}
                      style={{ left: `${left}%`, width: `${Math.max(w, 0.4)}%`, height: "100%" }}
                    >
                      {px >= 14 && marks && <span className="mb-0.5 text-[10px] text-slate-600" aria-hidden>{marks}</span>}
                      <span
                        className={clsx(
                          "flex h-7 w-full items-center justify-center rounded-[3px]",
                          s.is_correct === null ? "bg-slate-300 text-slate-700" : s.is_correct ? "bg-brand-400 text-white" : "bg-rose-400 text-white",
                          over && "border-t-[3px] border-amber-500",
                        )}
                      >
                        {px >= 30 ? `Q${s.label || s.number}` : px >= 16 ? s.label || s.number : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-500">
        <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-brand-400" />Correct</span>
        <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-rose-400" />Incorrect</span>
        <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-slate-300" />Not graded</span>
        <span className="flex items-center gap-1.5"><i className="h-0.5 w-3 bg-amber-500" />Over {OVER}× expected time</span>
        <span>↺ revisit</span>
        <span>✎ answer changed</span>
        <span>⚑ flagged</span>
      </div>

      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[13px]" aria-live="polite">
        {sel ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-slate-900">
                Visit {selected! + 1} of {segments.length} · Q{sel.label || sel.number}
                {sel.is_revisit && " · revisit"}
              </p>
              <p className="text-slate-600">
                {clock(sel.start_ms)}–{clock(sel.end_ms)} · {duration(sel.end_ms - sel.start_ms)} on this visit (expected{" "}
                {duration(sel.expected_ms)} for the question) ·{" "}
                {sel.is_correct === null ? "not graded" : sel.is_correct ? "final answer correct" : "final answer incorrect"}
                {sel.answer_changed && " · answer changed"}
                {sel.flagged && " · flagged for review"}
              </p>
            </div>
            <div className="flex gap-1">
              <Button
                size="sm"
                variant="secondary"
                aria-label="Previous visit"
                disabled={selected === 0}
                onClick={() => setSelected((v) => Math.max(0, (v ?? 0) - 1))}
                icon={<ChevronLeft className="size-4" />}
              />
              <Button
                size="sm"
                variant="secondary"
                aria-label="Next visit"
                disabled={selected === segments.length - 1}
                onClick={() => setSelected((v) => Math.min(segments.length - 1, (v ?? 0) + 1))}
                icon={<ChevronRight className="size-4" />}
              />
            </div>
          </div>
        ) : (
          <p className="text-slate-500">Select a block to see when it happened and what changed. Questions are numbered in the order this student saw them.</p>
        )}
      </div>
    </div>
  );
}
