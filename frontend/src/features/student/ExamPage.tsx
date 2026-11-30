/**
 * Full-screen exam runner. Mobile-first, autosaving, resilient to reloads and flaky networks.
 * Answers are saved per question (PUT); behaviour events go through EventRecorder in idempotent batches.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Flag,
  Grid3x3,
  Loader2,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";

import { api, ApiError, keepSessionAlive, onSessionEnded, unwrap, type Schemas } from "@/api/client";
import { ReauthDialog } from "@/auth/ReauthDialog";
import { Button, Callout, ErrorState, Input, Modal, Spinner, Textarea, useToast } from "@/components/ui";
import { clock } from "@/lib/format";
import { qk } from "@/lib/queries";
import { EventRecorder } from "./exam/recorder";
import { afterSave, emptyWriting, isEmpty as isEmptyWriting, noteChange, notePaste, type WritingStats } from "./exam/writing";

type Paper = Schemas["AttemptPaper"];
type Item = Paper["items"][number];
type Confidence = "low" | "medium" | "high";

interface Answer {
  selected: string[];
  numeric: string;
  text: string;
  confidence: Confidence | null;
  flagged: boolean;
}

const EMPTY: Answer = { selected: [], numeric: "", text: "", confidence: null, flagged: false };

/** Identity of an answer state; used to emit one event per committed change, with the chosen answer. */
function answerKey(a: Answer): string {
  if (a.selected.length) return `o:${[...a.selected].sort().join(",")}`;
  if (a.numeric.trim() !== "") return `n:${Number(a.numeric)}`;
  if (a.text.trim() !== "") return "t";
  return "";
}

const isAnswered = (a?: Answer) => !!a && (a.selected.length > 0 || a.numeric.trim() !== "" || a.text.trim() !== "");

const TYPE_HINT: Record<string, string> = {
  mcq_single: "Choose one answer",
  mcq_multi: "Choose all correct answers",
  numeric: "Type a number",
  short_answer: "Write a short answer",
  true_false: "True or false",
  assertion_reason: "Assertion and reason: choose one",
  long_answer: "Write your answer in full",
};

const wordCount = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);

export default function ExamPage() {
  const { attemptId = "" } = useParams();
  const paperQuery = useQuery({
    queryKey: ["attempt", attemptId],
    queryFn: () => unwrap(api.GET("/api/v1/attempts/{attempt_id}", { params: { path: { attempt_id: attemptId } } })),
    staleTime: Infinity,
    gcTime: 0,
  });

  if (paperQuery.isPending) return <Spinner label="Loading your paper…" className="min-h-dvh" />;
  if (paperQuery.isError)
    return (
      <div className="mx-auto max-w-lg p-6">
        <ErrorState error={paperQuery.error} onRetry={() => paperQuery.refetch()} />
      </div>
    );
  if (paperQuery.data.status !== "in_progress") return <Navigate to={`/student/attempts/${attemptId}/submitted`} replace />;
  return <ExamRunner paper={paperQuery.data} />;
}

function ExamRunner({ paper }: { paper: Paper }) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const attemptId = paper.attempt_id;

  // Clock: trust the server's time so a wrong device clock can't change the deadline.
  const skew = useMemo(() => new Date(paper.server_time).getTime() - Date.now(), [paper.server_time]);
  const startedAt = useMemo(() => new Date(paper.started_at).getTime(), [paper.started_at]);
  const deadline = useMemo(() => new Date(paper.deadline_at).getTime(), [paper.deadline_at]);
  const serverNow = useCallback(() => Date.now() + skew, [skew]);

  const recorder = useMemo(
    () =>
      new EventRecorder(
        attemptId,
        paper.interaction_capture_enabled,
        async (events) => {
          await unwrap(
            api.POST("/api/v1/attempts/{attempt_id}/events", {
              params: { path: { attempt_id: attemptId } },
              body: { events },
            }),
          );
        },
        () => serverNow() - startedAt,
      ),
    [attemptId, paper.interaction_capture_enabled, serverNow, startedAt],
  );

  const [answers, setAnswers] = useState<Record<string, Answer>>(() => {
    const initial: Record<string, Answer> = {};
    for (const r of paper.responses) {
      initial[r.item_id] = {
        selected: r.selected_option_ids,
        numeric: r.numeric_value === null || r.numeric_value === undefined ? "" : String(r.numeric_value),
        text: r.text_value ?? "",
        confidence: (r.confidence as Confidence | null) ?? null,
        flagged: r.flagged,
      };
    }
    return initial;
  });
  const answersRef = useRef(answers);
  answersRef.current = answers;
  // Last answer state the event log knows about, per question (seeded from saved answers on resume).
  const committed = useRef<Record<string, string>>(
    Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, answerKey(a)])),
  );

  const [index, setIndex] = useState(() => {
    const firstOpen = paper.items.findIndex((i) => !isAnswered(answersRef.current[i.item_id]));
    return firstOpen === -1 ? 0 : firstOpen;
  });
  const item = paper.items[index];
  const [now, setNow] = useState(serverNow);
  const remaining = deadline - now;
  const [saving, setSaving] = useState<Record<string, "saving" | "saved" | "error">>({});
  const savingRef = useRef(saving);
  savingRef.current = saving;
  // A running test keeps this device signed in for its whole length, even while the student works on
  // rough paper without touching the screen (the server also holds the session until the deadline).
  useEffect(() => keepSessionAlive(), []);
  // If the sign-in session ends mid-exam anyway, ask for the password here instead of leaving the page.
  const [reauth, setReauth] = useState(false);
  useEffect(() => onSessionEnded(() => setReauth(true)), []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const warned = useRef<{ thirty?: boolean; five?: boolean; one?: boolean }>({});
  const lastViewed = useRef<string | null>(null);
  const submittedRef = useRef(false);
  // Written answers: how the text got into the box (counts only), sent as increments with each save.
  const writing = useRef<Record<string, WritingStats>>({});
  const pasting = useRef<Record<string, number>>({});

  /* ---------- persistence ---------- */

  const persist = useCallback(
    async (itemId: string) => {
      const a = answersRef.current[itemId] ?? EMPTY;
      const numeric = a.numeric.trim() === "" ? null : Number(a.numeric);
      const key = answerKey(a);
      const previous = committed.current[itemId] ?? "";
      if (key !== previous) {
        // The chosen answer travels with the event so the analysis can tell wrong→right from right→wrong.
        const payload = a.selected.length
          ? { option_ids: a.selected }
          : numeric !== null && Number.isFinite(numeric)
            ? { value: numeric }
            : undefined;
        if (key === "") recorder.record("answer_clear", itemId);
        else if (previous === "") recorder.record("answer_select", itemId, payload);
        else if (key !== "t") recorder.record("answer_change", itemId, payload);
        committed.current[itemId] = key;
      }
      setSaving((s) => ({ ...s, [itemId]: "saving" }));
      const sent = writing.current[itemId];
      try {
        await unwrap(
          api.PUT("/api/v1/attempts/{attempt_id}/responses/{item_id}", {
            params: { path: { attempt_id: attemptId, item_id: itemId } },
            body: {
              selected_option_ids: a.selected,
              numeric_value: numeric !== null && Number.isFinite(numeric) ? numeric : null,
              text_value: a.text.trim() ? a.text : null,
              confidence: a.confidence,
              flagged: a.flagged,
              writing: sent && !isEmptyWriting(sent) ? sent : undefined,
            },
          }),
        );
        if (sent) writing.current[itemId] = afterSave(writing.current[itemId] ?? emptyWriting(), sent);
        setSaving((s) => ({ ...s, [itemId]: "saved" }));
      } catch (e) {
        setSaving((s) => ({ ...s, [itemId]: "error" }));
        if (e instanceof ApiError && e.status === 422 && /time is up|already been submitted/i.test(e.message)) {
          submittedRef.current = true;
          navigate(`/student/attempts/${attemptId}/submitted`, { replace: true });
        }
      }
    },
    [attemptId, navigate, recorder],
  );

  const schedule = useCallback(
    (itemId: string, delay: number) => {
      // Mark as saving as soon as a save is queued, so "All answers saved" is never shown early.
      setSaving((s) => ({ ...s, [itemId]: "saving" }));
      clearTimeout(timers.current[itemId]);
      timers.current[itemId] = setTimeout(() => {
        delete timers.current[itemId];
        void persist(itemId);
      }, delay);
    },
    [persist],
  );

  const update = useCallback(
    (itemId: string, patch: Partial<Answer>, delay = 0) => {
      setAnswers((prev) => {
        const next = { ...prev, [itemId]: { ...(prev[itemId] ?? EMPTY), ...patch } };
        answersRef.current = next;
        return next;
      });
      schedule(itemId, delay);
    },
    [schedule],
  );

  const flushSaves = useCallback(async () => {
    const pendingIds = Object.keys(timers.current);
    pendingIds.forEach((id) => clearTimeout(timers.current[id]));
    timers.current = {};
    await Promise.all(pendingIds.map((id) => persist(id)));
  }, [persist]);

  /* ---------- events & timers ---------- */

  useEffect(() => {
    if (recorder.isFresh) recorder.record("session_start");
    const flush = () => void recorder.flush().catch(() => undefined);
    const interval = setInterval(flush, 5000);
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, [recorder]);

  useEffect(() => {
    if (lastViewed.current === item.item_id) return;
    lastViewed.current = item.item_id;
    recorder.record("item_view", item.item_id);
  }, [item.item_id, recorder]);

  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(t);
  }, [serverNow]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (submittedRef.current) return;
      void recorder.flush().catch(() => undefined);
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [recorder]);

  // Retry failed saves when the connection returns.
  useEffect(() => {
    const failed = Object.entries(saving).filter(([, v]) => v === "error").map(([id]) => id);
    if (!failed.length) return;
    const t = setTimeout(() => failed.forEach((id) => void persist(id)), 4000);
    return () => clearTimeout(t);
  }, [saving, persist]);

  /* ---------- submission ---------- */

  const submit = useCallback(
    async (auto = false) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);
      try {
        await flushSaves();
        recorder.record("submit");
        await recorder.drain();
        const receipt = await unwrap(
          api.POST("/api/v1/attempts/{attempt_id}/submit", { params: { path: { attempt_id: attemptId } } }),
        );
        recorder.clear();
        await queryClient.invalidateQueries({ queryKey: qk.myAssessments });
        navigate(`/student/attempts/${attemptId}/submitted`, { replace: true, state: { receipt, auto } });
      } catch (e) {
        if (e instanceof ApiError && /already been submitted/i.test(e.message)) {
          navigate(`/student/attempts/${attemptId}/submitted`, { replace: true });
          return;
        }
        submittedRef.current = false;
        setSubmitting(false);
        toast.error(e);
      }
    },
    [attemptId, flushSaves, navigate, queryClient, recorder, toast],
  );

  useEffect(() => {
    // Long papers (an hour or more, e.g. a 3-hour end-sem): an early heads-up to plan the last stretch.
    const long = deadline - startedAt >= 60 * 60_000;
    if (long && remaining <= 30 * 60_000 && remaining > 5 * 60_000 && !warned.current.thirty) {
      warned.current.thirty = true;
      toast.info("30 minutes left. A good time to revisit the questions you skipped.");
    }
    if (remaining <= 5 * 60_000 && remaining > 60_000 && !warned.current.five) {
      warned.current.five = true;
      toast.warning("5 minutes left. Review your flagged questions.");
    }
    if (remaining <= 60_000 && remaining > 0 && !warned.current.one) {
      warned.current.one = true;
      toast.warning("1 minute left. Your answers will be submitted automatically.");
    }
    if (remaining <= 0 && !submittedRef.current) {
      toast.info("Time is up. Submitting your answers.");
      void submit(true);
    }
  }, [remaining, submit, toast, deadline, startedAt]);

  /* ---------- interactions ---------- */

  const go = useCallback(
    (to: number) => {
      if (to < 0 || to >= paper.items.length) return;
      if (!paper.allow_back_navigation && to < index) return;
      setIndex(to);
      setPaletteOpen(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [index, paper.allow_back_navigation, paper.items.length],
  );

  const choose = useCallback(
    (it: Item, optionId: string) => {
      const prev = answersRef.current[it.item_id] ?? EMPTY;
      let selected: string[];
      if (it.question_type === "mcq_multi") {
        selected = prev.selected.includes(optionId)
          ? prev.selected.filter((o) => o !== optionId)
          : [...prev.selected, optionId];
      } else {
        if (prev.selected[0] === optionId) return;
        selected = [optionId];
      }
      update(it.item_id, { selected });
    },
    [update],
  );

  const typed = useCallback(
    (it: Item, field: "numeric" | "text", value: string) => {
      update(it.item_id, { [field]: value }, 700);
    },
    [update],
  );

  const clearAnswer = (it: Item) => {
    update(it.item_id, { selected: [], numeric: "", text: "" });
  };

  const toggleFlag = (it: Item) => {
    const flagged = !(answersRef.current[it.item_id]?.flagged ?? false);
    recorder.record(flagged ? "flag" : "unflag", it.item_id);
    update(it.item_id, { flagged });
  };

  const setConfidence = (it: Item, confidence: Confidence) => {
    recorder.record("confidence_set", it.item_id, { value: confidence });
    update(it.item_id, { confidence });
  };

  // Keyboard: ← → to move, A–H to pick an option (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (/INPUT|TEXTAREA|SELECT/.test(tag) || e.metaKey || e.ctrlKey || e.altKey || confirmOpen) return;
      if (e.key === "ArrowRight") go(index + 1);
      else if (e.key === "ArrowLeft") go(index - 1);
      else if (/^[a-h]$/i.test(e.key) && item.options.length) {
        const opt = item.options[e.key.toUpperCase().charCodeAt(0) - 65];
        if (opt) choose(item, opt.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choose, confirmOpen, go, index, item]);

  /* ---------- derived ---------- */

  const answeredCount = paper.items.filter((i) => isAnswered(answers[i.item_id])).length;
  const flaggedItems = paper.items.filter((i) => answers[i.item_id]?.flagged);
  // Internal choice: 5(a) and 5(b) share the number 5. Leaving one alternative blank is expected, not a warning.
  const label = (it: (typeof paper.items)[number]) => it.label || String(it.number);
  const choiceOf = (it: (typeof paper.items)[number]) => (/^\d+\(/.test(label(it)) ? label(it).split("(")[0] : null);
  const alternatives = (it: (typeof paper.items)[number]) => {
    const g = choiceOf(it);
    return g ? paper.items.filter((o) => o.item_id !== it.item_id && choiceOf(o) === g) : [];
  };
  const questionCount = paper.items.length ? parseInt(label(paper.items[paper.items.length - 1]), 10) || paper.items.length : 0;
  const unanswered = paper.items.filter(
    (i) => !isAnswered(answers[i.item_id]) && !alternatives(i).some((o) => isAnswered(answers[o.item_id])),
  );
  const states = Object.values(saving);
  const saveState = states.includes("error") ? "error" : states.includes("saving") ? "saving" : "saved";
  const current = answers[item.item_id] ?? EMPTY;
  const low = remaining <= 5 * 60_000;
  const critical = remaining <= 60_000;

  const palette = (
    <div>
      <div className="grid grid-cols-5 gap-2">
        {paper.items.map((it, i) => {
          const a = answers[it.item_id];
          const locked = !paper.allow_back_navigation && i < index;
          return (
            <button
              key={it.item_id}
              type="button"
              onClick={() => go(i)}
              disabled={locked}
              aria-label={`Question ${label(it)}${isAnswered(a) ? ", answered" : ""}${a?.flagged ? ", flagged" : ""}`}
              aria-current={i === index ? "step" : undefined}
              className={clsx(
                "relative aspect-square rounded-xl border text-sm font-semibold transition",
                isAnswered(a) ? "border-brand-200 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-600",
                i === index && "ring-2 ring-brand-500 ring-offset-1",
                locked ? "cursor-not-allowed opacity-40" : "hover:border-brand-300",
              )}
            >
              {label(it)}
              {a?.flagged && <span className="absolute top-1 right-1 size-2 rounded-full bg-amber-500" aria-hidden />}
            </button>
          );
        })}
      </div>
      <ul className="mt-4 space-y-1.5 text-xs text-slate-500">
        <li className="flex items-center gap-2"><i className="size-3 rounded border border-brand-200 bg-brand-50" />Answered</li>
        <li className="flex items-center gap-2"><i className="size-3 rounded-full bg-amber-500" />Flagged for review</li>
        <li className="flex items-center gap-2"><i className="size-3 rounded border border-slate-200 bg-white" />Not answered</li>
      </ul>
    </div>
  );

  return (
    <div className="min-h-dvh bg-canvas pb-24 lg:pb-8">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4">
          <img src="/favicon.svg" alt="" className="hidden size-8 sm:block" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900 sm:text-[15px]">{paper.assessment_title}</p>
            <p className="flex items-center gap-1.5 text-xs text-slate-500" aria-live="polite">
              {saveState === "saving" && (<><Loader2 className="size-3 animate-spin" /> Saving…</>)}
              {saveState === "saved" && (<><CheckCircle2 className="size-3 text-teal-600" /> All answers saved</>)}
              {saveState === "error" && (<><CloudOff className="size-3 text-amber-600" /> Not saved yet, retrying…</>)}
            </p>
          </div>
          <div
            className={clsx(
              "flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[15px] font-bold tabular-nums",
              critical ? "animate-pulse bg-red-100 text-red-700" : low ? "bg-amber-100 text-amber-800" : "bg-brand-50 text-brand-700",
            )}
            role="timer"
            aria-label={`Time left ${clock(remaining)}`}
          >
            <Timer className="size-4" aria-hidden />
            {clock(remaining)}
          </div>
          <Button onClick={() => setConfirmOpen(true)} disabled={submitting} size="sm" className="sm:h-10 sm:px-4 sm:text-sm">
            Submit
          </Button>
        </div>
        <div className="h-1 bg-slate-100">
          <div className="h-full bg-teal-500 transition-[width]" style={{ width: `${(answeredCount / paper.items.length) * 100}%` }} />
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-6 px-4 pt-5 lg:grid-cols-[240px_1fr]">
        <aside className="hidden lg:block">
          <div className="sticky top-24 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Questions</h2>
                <span className="text-xs text-slate-500">{answeredCount}/{paper.items.length} answered</span>
              </div>
              {palette}
            </div>
            <p className="flex items-start gap-2 px-1 text-xs text-slate-500">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-teal-600" />
              {paper.interaction_capture_enabled
                ? "Time on each question and navigation are recorded for your feedback. Nothing outside this test is recorded."
                : "You chose not to record interaction data. Only your answers are saved."}
            </p>
          </div>
        </aside>

        <main>
          <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card sm:p-7" aria-labelledby="question-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id="question-title" className="text-sm font-semibold text-brand-700">
                Question {label(item)} of {questionCount}
                <span className="ml-2 font-medium text-slate-500">
                  · {item.marks} mark{item.marks === 1 ? "" : "s"}
                  {item.negative_marks ? ` (−${item.negative_marks} if wrong)` : ""}
                  {item.partial_credit ? " · partial credit" : ""} · {TYPE_HINT[item.question_type]}
                </span>
              </p>
              <Button
                size="sm"
                variant={current.flagged ? "subtle" : "secondary"}
                onClick={() => toggleFlag(item)}
                aria-pressed={current.flagged}
                icon={<Flag className={clsx("size-3.5", current.flagged && "fill-amber-500 text-amber-500")} />}
              >
                {current.flagged ? "Flagged" : "Flag for review"}
              </Button>
            </div>
            {alternatives(item).length > 0 && (
              <p className="mt-3 rounded-lg bg-violet-50 px-3 py-2 text-[13px] text-violet-900">
                Internal choice: answer {[item, ...alternatives(item)].map(label).sort().join(" or ")}. If you answer more than one, the
                better answer counts.
              </p>
            )}

            <p className="mt-4 text-[17px] leading-relaxed whitespace-pre-line text-slate-900">{item.stem}</p>

            <div className="mt-5">
              {item.options.length > 0 && (
                <div role={item.question_type === "mcq_multi" ? "group" : "radiogroup"} aria-labelledby="question-title" className="space-y-2.5">
                  {item.options.map((o) => {
                    const selected = current.selected.includes(o.id);
                    return (
                      <button
                        key={o.id}
                        type="button"
                        role={item.question_type === "mcq_multi" ? "checkbox" : "radio"}
                        aria-checked={selected}
                        onClick={() => choose(item, o.id)}
                        className={clsx(
                          "flex w-full items-center gap-3.5 rounded-xl border-2 px-4 py-3.5 text-left text-[15px] transition",
                          selected ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-white hover:border-brand-200",
                        )}
                      >
                        <span
                          className={clsx(
                            "grid size-8 shrink-0 place-items-center text-sm font-bold",
                            item.question_type === "mcq_multi" ? "rounded-lg" : "rounded-full",
                            selected ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600",
                          )}
                        >
                          {o.label}
                        </span>
                        <span className="text-slate-800">{o.body}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {item.question_type === "numeric" && (
                <div className="flex max-w-sm items-center gap-3">
                  <label htmlFor={`num-${item.item_id}`} className="sr-only">Your answer</label>
                  <Input
                    id={`num-${item.item_id}`}
                    inputMode="decimal"
                    placeholder="Your answer"
                    value={current.numeric}
                    onChange={(e) => typed(item, "numeric", e.target.value.replace(/[^0-9.eE+-]/g, ""))}
                    onBlur={() => timers.current[item.item_id] && void flushSaves()}
                    className="h-12 text-lg"
                  />
                  {item.answer_unit && <span className="text-sm font-semibold text-slate-600">{item.answer_unit}</span>}
                </div>
              )}
              {(item.question_type === "short_answer" || item.question_type === "long_answer") && (
                <>
                  <label htmlFor={`txt-${item.item_id}`} className="sr-only">Your answer</label>
                  <Textarea
                    id={`txt-${item.item_id}`}
                    placeholder="Write your answer"
                    value={current.text}
                    onPaste={(e) => {
                      const n = e.clipboardData.getData("text").length;
                      writing.current[item.item_id] = notePaste(writing.current[item.item_id] ?? emptyWriting(), n);
                      pasting.current[item.item_id] = (pasting.current[item.item_id] ?? 0) + n;
                    }}
                    onDrop={(e) => {
                      const n = e.dataTransfer.getData("text").length;
                      writing.current[item.item_id] = notePaste(writing.current[item.item_id] ?? emptyWriting(), n);
                      pasting.current[item.item_id] = (pasting.current[item.item_id] ?? 0) + n;
                    }}
                    onChange={(e) => {
                      const id = item.item_id;
                      writing.current[id] = noteChange(writing.current[id] ?? emptyWriting(), current.text.length, e.target.value.length, pasting.current[id] ?? 0);
                      pasting.current[id] = 0;
                      typed(item, "text", e.target.value);
                    }}
                    rows={item.question_type === "long_answer" ? 14 : 5}
                  />
                  <p
                    className={clsx(
                      "mt-1 text-xs",
                      item.word_limit && wordCount(current.text) > item.word_limit ? "text-amber-700" : "text-slate-500",
                    )}
                  >
                    {wordCount(current.text)} words{item.word_limit ? ` · about ${item.word_limit} expected` : ""}
                    {paper.interaction_capture_enabled ? " · Pasting is noted for your faculty (how much, never what)" : ""}
                  </p>
                </>
              )}
              {isAnswered(current) && item.question_type !== "mcq_multi" && (
                <button type="button" onClick={() => clearAnswer(item)} className="mt-3 text-[13px] font-medium text-slate-500 underline hover:text-slate-800">
                  Clear my answer
                </button>
              )}
            </div>

            {paper.confidence_rating_enabled && (
              <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-5">
                <span className="mr-1 text-[13px] font-medium text-slate-600">How sure are you? <span className="text-slate-400">(optional)</span></span>
                {(["low", "medium", "high"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={current.confidence === c}
                    onClick={() => setConfidence(item, c)}
                    className={clsx(
                      "rounded-lg border px-3 py-1.5 text-[13px] font-semibold transition",
                      current.confidence === c ? "border-violet-300 bg-violet-50 text-violet-700" : "border-slate-200 text-slate-600 hover:bg-slate-50",
                    )}
                  >
                    {c === "low" ? "Not sure" : c === "medium" ? "Fairly sure" : "Very sure"}
                  </button>
                ))}
              </div>
            )}
          </article>

          <div className="mt-4 hidden items-center justify-between lg:flex">
            <Button variant="secondary" size="lg" onClick={() => go(index - 1)} disabled={index === 0 || !paper.allow_back_navigation} icon={<ChevronLeft className="size-4" />}>
              Previous
            </Button>
            <span className="text-xs text-slate-400">Tip: use ← → keys, and A–D to choose</span>
            {index < paper.items.length - 1 ? (
              <Button size="lg" onClick={() => go(index + 1)}>
                Next <ChevronRight className="size-4" />
              </Button>
            ) : (
              <Button size="lg" variant="success" onClick={() => setConfirmOpen(true)}>Review & submit</Button>
            )}
          </div>
        </main>
      </div>

      {/* Mobile bottom bar */}
      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-t border-slate-200 bg-white px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] lg:hidden" aria-label="Question navigation">
        <Button variant="secondary" onClick={() => go(index - 1)} disabled={index === 0 || !paper.allow_back_navigation} aria-label="Previous question">
          <ChevronLeft className="size-4" /> Prev
        </Button>
        <Button variant="ghost" onClick={() => setPaletteOpen(true)} icon={<Grid3x3 className="size-4" />}>
          {index + 1}/{paper.items.length}
        </Button>
        {index < paper.items.length - 1 ? (
          <Button onClick={() => go(index + 1)} aria-label="Next question">
            Next <ChevronRight className="size-4" />
          </Button>
        ) : (
          <Button variant="success" onClick={() => setConfirmOpen(true)}>Submit</Button>
        )}
      </nav>

      <ReauthDialog
        open={reauth}
        onSignedIn={() => {
          setReauth(false);
          // Save straight away whatever couldn't be saved while signed out, then send queued events.
          Object.entries(savingRef.current)
            .filter(([, v]) => v === "error")
            .forEach(([id]) => void persist(id));
          void flushSaves();
          void recorder.flush().catch(() => undefined);
          toast.success("Signed in again. Your answers are being saved.");
        }}
      />

      <Modal open={paletteOpen} onClose={() => setPaletteOpen(false)} title="All questions" description={`${answeredCount} of ${paper.items.length} answered`}>
        {palette}
        <Button className="mt-5 w-full" variant="success" onClick={() => { setPaletteOpen(false); setConfirmOpen(true); }}>
          Review & submit
        </Button>
      </Modal>

      <Modal
        open={confirmOpen}
        onClose={() => !submitting && setConfirmOpen(false)}
        title="Submit your answers?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)} disabled={submitting}>Keep working</Button>
            <Button variant="success" onClick={() => void submit()} loading={submitting}>Submit now</Button>
          </>
        }
      >
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl bg-teal-50 p-3"><p className="text-2xl font-bold text-teal-700">{answeredCount}</p><p className="text-xs text-teal-800">Answered</p></div>
          <div className="rounded-xl bg-slate-100 p-3"><p className="text-2xl font-bold text-slate-700">{unanswered.length}</p><p className="text-xs text-slate-600">Not answered</p></div>
          <div className="rounded-xl bg-amber-50 p-3"><p className="text-2xl font-bold text-amber-700">{flaggedItems.length}</p><p className="text-xs text-amber-800">Flagged</p></div>
        </div>
        {unanswered.length > 0 && (
          <Callout tone="amber" icon={<AlertTriangle className="size-4" />} className="mt-4" title="Unanswered questions get zero marks">
            <div className="mt-1 flex flex-wrap gap-1.5">
              {unanswered.map((u) => {
                const n = paper.items.indexOf(u);
                return (
                  <button key={u.item_id} type="button" onClick={() => { setConfirmOpen(false); go(n); }} className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100">
                    Q{label(u)}
                  </button>
                );
              })}
            </div>
          </Callout>
        )}
        <p className="mt-4 text-[13px] text-slate-500">After submitting you can't change your answers. Marks and feedback appear when your faculty releases results.</p>
      </Modal>
    </div>
  );
}
