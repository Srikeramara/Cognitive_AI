import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import {
  Button,
  Callout,
  Card,
  CardHeader,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Textarea,
  useToast,
} from "@/components/ui";
import { BLOOM_LABEL } from "@/lib/format";
import { useCourses } from "@/lib/queries";

import { ak, type Question, type QuestionType, useCourseDetail, useQuestion } from "./authoring/api";
import { mss, QUESTION_ACTIONS, QUESTION_TYPE_HINT, QUESTION_TYPE_LABEL } from "./authoring/labels";
import { StatusBadge, useChangeStatus } from "./authoring/QuestionBits";
import { QuestionPreview } from "./authoring/QuestionPreview";
import { SkillsInput } from "./authoring/SkillsInput";

const LETTERS = "ABCDEFGH";
const TYPES: QuestionType[] = [
  "mcq_single",
  "mcq_multi",
  "true_false",
  "assertion_reason",
  "numeric",
  "short_answer",
  "long_answer",
];
// The four options every assertion–reason question uses (CBSE / NEET / JEE format).
const AR_OPTIONS = [
  "Both A and R are true, and R is the correct explanation of A",
  "Both A and R are true, but R is not the correct explanation of A",
  "A is true, but R is false",
  "A is false, but R is true",
];
const TIME_PRESETS = [30, 60, 90, 120, 180, 300];

interface OptionRow {
  body: string;
  is_correct: boolean;
  distractor_rationale: string;
}

interface RubricRow {
  id: string;
  label: string;
  kind: "criterion" | "error";
  points: string;
}

interface QForm {
  course_id: string;
  question_type: QuestionType;
  stem: string;
  assertion: string;
  reason: string;
  rubric: RubricRow[];
  accepted_answers: string;
  word_limit: string;
  options: OptionRow[];
  numeric_answer: string;
  numeric_tolerance: string;
  answer_unit: string;
  topic_id: string;
  course_outcome_id: string;
  difficulty: "easy" | "medium" | "hard";
  cognitive_demand: "concept" | "application";
  bloom_level: string;
  expected_time_seconds: string;
  default_marks: string;
  skills: string[];
  explanation: string;
}

const blankOptions = (): OptionRow[] =>
  Array.from({ length: 4 }, () => ({ body: "", is_correct: false, distractor_rationale: "" }));

function emptyForm(courseId: string): QForm {
  return {
    course_id: courseId,
    question_type: "mcq_single",
    stem: "",
    assertion: "",
    reason: "",
    rubric: [],
    accepted_answers: "",
    word_limit: "",
    options: blankOptions(),
    numeric_answer: "",
    numeric_tolerance: "",
    answer_unit: "",
    topic_id: "",
    course_outcome_id: "",
    difficulty: "medium",
    cognitive_demand: "concept",
    bloom_level: "2",
    expected_time_seconds: "90",
    default_marks: "1",
    skills: [],
    explanation: "",
  };
}

function splitAssertion(stem: string): { assertion: string; reason: string } {
  const m = stem.match(/Assertion \(A\):\s*([\s\S]*?)\s*Reason \(R\):\s*([\s\S]*)/);
  return m ? { assertion: m[1].trim(), reason: m[2].trim() } : { assertion: stem, reason: "" };
}

function fromQuestion(q: Question): QForm {
  return {
    course_id: q.course_id,
    question_type: q.question_type,
    stem: q.stem,
    ...(q.question_type === "assertion_reason" ? splitAssertion(q.stem) : { assertion: "", reason: "" }),
    rubric: (q.rubric as unknown as { id: string; label: string; kind: "criterion" | "error"; points: number }[]).map((r) => ({
      ...r,
      points: String(r.points),
    })),
    accepted_answers: q.accepted_answers.join("\n"),
    word_limit: q.word_limit === null ? "" : String(q.word_limit),
    options: q.options.length
      ? q.options.map((o) => ({ body: o.body, is_correct: o.is_correct, distractor_rationale: o.distractor_rationale ?? "" }))
      : blankOptions(),
    numeric_answer: q.numeric_answer === null ? "" : String(q.numeric_answer),
    numeric_tolerance: q.numeric_tolerance === null ? "" : String(q.numeric_tolerance),
    answer_unit: q.answer_unit ?? "",
    topic_id: q.topic_id,
    course_outcome_id: q.course_outcome_id ?? "",
    difficulty: q.difficulty,
    cognitive_demand: q.cognitive_demand,
    bloom_level: String(q.bloom_level),
    expected_time_seconds: String(q.expected_time_seconds),
    default_marks: String(q.default_marks),
    skills: q.skills,
    explanation: q.explanation ?? "",
  };
}

const isMcq = (t: QuestionType) =>
  t === "mcq_single" || t === "mcq_multi" || t === "true_false" || t === "assertion_reason";
const fixedOptions = (t: QuestionType) => t === "true_false" || t === "assertion_reason";
const singleCorrect = (t: QuestionType) => t !== "mcq_multi";
const isWritten = (t: QuestionType) => t === "short_answer" || t === "long_answer";

/** Rules the backend enforces on the answer; checked here first so the faculty sees them inline. */
function answerProblem(v: QForm): string | null {
  if (isMcq(v.question_type)) {
    if (v.options.length < 2) return "Multiple-choice questions need at least two options.";
    const blank = v.options.findIndex((o) => !o.body.trim());
    if (blank >= 0) return `Option ${LETTERS[blank]} is empty. Fill it in or remove it.`;
    const bodies = v.options.map((o) => o.body.trim().toLowerCase());
    if (new Set(bodies).size !== bodies.length) return "Two options have the same text.";
    const correct = v.options.filter((o) => o.is_correct).length;
    if (singleCorrect(v.question_type) && correct !== 1)
      return correct === 0
        ? "Mark the correct option."
        : v.question_type === "mcq_single"
          ? "A single-correct MCQ needs exactly one correct option."
          : "Mark only one option as correct.";
    if (v.question_type === "mcq_multi" && correct < 1) return "Mark at least one correct option.";
  }
  if (v.question_type === "assertion_reason" && (!v.assertion.trim() || !v.reason.trim()))
    return "Write both the assertion (A) and the reason (R).";
  if (isWritten(v.question_type) && v.rubric.length) {
    if (v.rubric.some((r) => !r.label.trim())) return "Every rubric line needs a description.";
    const criteria = v.rubric.filter((r) => r.kind === "criterion");
    if (!criteria.length) return "Add at least one criterion that earns marks.";
    if (criteria.some((r) => !(Number(r.points) > 0))) return "Each criterion must be worth some points.";
  }
  return null;
}

function toBody(v: QForm): Schemas["QuestionUpdate"] {
  const numeric = v.question_type === "numeric";
  return {
    topic_id: v.topic_id,
    course_outcome_id: v.course_outcome_id || null,
    question_type: v.question_type,
    stem:
      v.question_type === "assertion_reason"
        ? `Assertion (A): ${v.assertion.trim()}\nReason (R): ${v.reason.trim()}`
        : v.stem.trim(),
    rubric: isWritten(v.question_type)
      ? v.rubric.map((r, i) => ({
          id: r.id || `${r.kind === "criterion" ? "c" : "e"}${i + 1}`,
          label: r.label.trim(),
          kind: r.kind,
          points: Number(r.points) || 0,
        }))
      : [],
    accepted_answers:
      v.question_type === "short_answer"
        ? v.accepted_answers
            .split("\n")
            .map((a) => a.trim())
            .filter(Boolean)
        : [],
    word_limit: isWritten(v.question_type) && v.word_limit.trim() ? Number(v.word_limit) : null,
    explanation: v.explanation.trim() || null,
    difficulty: v.difficulty,
    cognitive_demand: v.cognitive_demand,
    bloom_level: Number(v.bloom_level),
    expected_time_seconds: Math.round(Number(v.expected_time_seconds)),
    skills: v.skills,
    default_marks: Number(v.default_marks),
    numeric_answer: numeric ? Number(v.numeric_answer) : null,
    numeric_tolerance: numeric && v.numeric_tolerance !== "" ? Number(v.numeric_tolerance) : null,
    answer_unit: numeric && v.answer_unit.trim() ? v.answer_unit.trim() : null,
    options: isMcq(v.question_type)
      ? v.options.map((o, i) => ({
          label: LETTERS[i],
          body: o.body.trim(),
          is_correct: o.is_correct,
          distractor_rationale: !o.is_correct && o.distractor_rationale.trim() ? o.distractor_rationale.trim() : null,
        }))
      : [],
  };
}

export default function QuestionEditorPage() {
  const { questionId } = useParams();
  const [params] = useSearchParams();
  const courses = useCourses();
  const existing = useQuestion(questionId);
  const courseId = questionId ? existing.data?.course_id : (params.get("course") ?? courses.data?.[0]?.id);
  // Load the syllabus first so the topic and CO selects can show the saved values.
  const course = useCourseDetail(courseId);

  const error = existing.error ?? courses.error ?? course.error;
  if (error) return <ErrorState error={error} onRetry={() => void (existing.refetch(), courses.refetch(), course.refetch())} />;
  if (questionId) {
    if (!existing.data || !course.data) return <Spinner label="Loading question…" />;
    return <Editor key={`${existing.data.id}-${existing.data.version}`} question={existing.data} initial={fromQuestion(existing.data)} />;
  }
  if (!courses.data) return <Spinner />;
  if (courseId && !course.data) return <Spinner />;
  return <Editor key={courseId ?? "none"} initial={emptyForm(courseId ?? "")} />;
}

function Editor({ question, initial }: { question?: Question; initial: QForm }) {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const courses = useCourses();
  const form = useForm<QForm>({ defaultValues: initial });
  const { register, control, handleSubmit, setValue, getValues, reset, formState } = form;
  const options = useFieldArray({ control, name: "options" });
  const rubric = useFieldArray({ control, name: "rubric" });
  const values = useWatch({ control }) as QForm;
  const course = useCourseDetail(values.course_id);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const answerRef = useRef<HTMLDivElement>(null);
  const addAnother = useRef(false);
  const change = useChangeStatus(question?.course_id);
  const retired = question?.status === "retired";

  // Re-check the answer rules live once the user has tried to save.
  useEffect(() => {
    if (submitted) setAnswerError(answerProblem(values));
  }, [values, submitted]);

  const topics = course.data?.units.flatMap((u) => u.topics.map((t) => ({ ...t, unit: u }))) ?? [];
  const topic = topics.find((t) => t.id === values.topic_id);
  const co = course.data?.outcomes.find((o) => o.id === values.course_outcome_id);
  const bankUrl = `/faculty/questions?course=${values.course_id}`;

  const save = useMutation({
    mutationFn: (v: QForm) =>
      question
        ? unwrap(api.PUT("/api/v1/questions/{question_id}", { params: { path: { question_id: question.id } }, body: toBody(v) }))
        : unwrap(api.POST("/api/v1/questions", { body: { ...toBody(v), course_id: v.course_id } })),
    onSuccess: (q, v) => {
      qc.setQueryData(ak.question(q.id), q);
      void qc.invalidateQueries({ queryKey: ak.questions(q.course_id) });
      void qc.invalidateQueries({ queryKey: ["courses", q.course_id, "readiness"] });
      if (!question) {
        toast.success("Question saved as a draft. Approve it when it's ready to use.");
        if (addAnother.current) {
          // Keep the profile so the next question on the same topic is quick to write.
          reset({
            ...v,
            stem: "",
            assertion: "",
            reason: "",
            explanation: "",
            options: v.question_type === "true_false" || v.question_type === "assertion_reason" ? v.options.map((o) => ({ ...o, is_correct: false, distractor_rationale: "" })) : blankOptions(),
            accepted_answers: "",
            numeric_answer: "",
            numeric_tolerance: "",
            skills: v.skills,
          });
          setSubmitted(false);
          setAnswerError(null);
          window.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }
      } else if (question.status === "approved") {
        toast.warning(`Saved as version ${q.version}. It's back in review, so approve it again before using it in a new paper.`);
      } else {
        toast.success(`Saved as version ${q.version}.`);
      }
      navigate(`/faculty/questions?course=${q.course_id}`);
    },
    onError: toast.error,
  });

  const onSubmit = handleSubmit(
    (v) => {
      setSubmitted(true);
      const problem = answerProblem(v);
      setAnswerError(problem);
      if (problem) {
        answerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      save.mutate(v);
    },
    () => {
      setSubmitted(true);
      setAnswerError(answerProblem(getValues()));
    },
  );

  const setCorrect = (i: number, checked: boolean) => {
    const current = getValues("options");
    if (singleCorrect(values.question_type)) {
      current.forEach((_, j) => setValue(`options.${j}.is_correct`, j === i ? checked : false, { shouldDirty: true }));
    } else setValue(`options.${i}.is_correct`, checked, { shouldDirty: true });
  };

  const onTopicChange = (id: string) => {
    const t = topics.find((x) => x.id === id);
    const current = getValues("course_outcome_id");
    if (t && t.course_outcome_ids.length && (!current || !t.course_outcome_ids.includes(current))) {
      setValue("course_outcome_id", t.course_outcome_ids[0]);
    }
  };

  const title = question ? "Edit question" : "New question";
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Question bank", to: bankUrl }, { label: question ? "Edit" : "New" }]}
        title={title}
        eyebrow={
          question && (
            <div className="flex items-center gap-2">
              <StatusBadge status={question.status} />
              <span className="text-xs text-slate-500">Version {question.version}</span>
            </div>
          )
        }
        description={
          question ? undefined : "Write the question, mark the answer, then tag its profile. It is saved as a draft."
        }
        actions={
          question &&
          QUESTION_ACTIONS[question.status].map((a) => (
              <Button
                key={a.to}
                size="sm"
                variant={a.to === "approved" ? "success" : "secondary"}
                onClick={() => change.mutate({ id: question.id, status: a.to })}
                loading={change.isPending && change.variables?.status === a.to}
                disabled={formState.isDirty && a.to === "approved"}
                title={formState.isDirty && a.to === "approved" ? "Save your changes first" : undefined}
              >
                {a.label}
              </Button>
            ))
        }
      />

      {question?.status === "approved" && (
        <Callout tone="amber" icon={<AlertTriangle className="size-4" />} title="This question is approved" className="mb-4">
          Saving changes creates version {question.version + 1} and sends it back to review. Papers that already use it
          keep the version they were published with.
        </Callout>
      )}
      {retired && (
        <Callout tone="rose" title="This question is retired" className="mb-4">
          Retired questions can't be edited. Restore it to draft to make changes.
        </Callout>
      )}

      <form onSubmit={onSubmit} noValidate>
        <fieldset disabled={retired} className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-5">
            <Card>
              <CardHeader title="Question" />
              {!question && (courses.data?.length ?? 0) > 1 && (
                <Field label="Course" htmlFor="q-course" className="mb-4">
                  <Select
                    id="q-course"
                    {...register("course_id", {
                      onChange: () => {
                        setValue("topic_id", "");
                        setValue("course_outcome_id", "");
                      },
                    })}
                  >
                    {courses.data?.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} · {c.title}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <fieldset className="mb-4">
                <legend className="mb-1.5 text-[13px] font-semibold text-slate-700">Question type</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {TYPES.map((t) => (
                    <label
                      key={t}
                      className={clsx(
                        "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors",
                        values.question_type === t ? "border-brand-400 bg-brand-50" : "border-slate-200 hover:bg-slate-50",
                      )}
                    >
                      <input
                        type="radio"
                        value={t}
                        className="mt-0.5 size-4 accent-brand-600"
                        {...register("question_type", {
                          onChange: (e) => {
                            const next = e.target.value as QuestionType;
                            const row = (body: string) => ({ body, is_correct: false, distractor_rationale: "" });
                            if (next === "true_false") setValue("options", [row("True"), row("False")]);
                            else if (next === "assertion_reason") setValue("options", AR_OPTIONS.map(row));
                            else if (isMcq(next) && (getValues("options").length < 2 || fixedOptions(getValues("question_type"))))
                              setValue("options", blankOptions());
                            if (next === "long_answer" && !getValues("rubric").length)
                              setValue("rubric", [
                                { id: "", label: "", kind: "criterion", points: "5" },
                                { id: "", label: "", kind: "criterion", points: "5" },
                              ]);
                            if (next === "mcq_single") {
                              const opts = getValues("options");
                              if (opts.filter((o) => o.is_correct).length > 1) setAnswerError("A single-correct MCQ needs exactly one correct option.");
                            }
                          },
                        })}
                      />
                      <span>
                        <span className="block text-sm font-semibold text-slate-900">{QUESTION_TYPE_LABEL[t]}</span>
                        <span className="block text-xs text-slate-500">{QUESTION_TYPE_HINT[t]}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {values.question_type === "assertion_reason" && (
                <div className="mb-4 grid gap-3">
                  <Field label="Assertion (A)" htmlFor="q-assertion" required>
                    <Textarea id="q-assertion" rows={2} placeholder="e.g. Adding excess oxygen does not increase the CO2 formed." {...register("assertion")} />
                  </Field>
                  <Field label="Reason (R)" htmlFor="q-reason" required>
                    <Textarea id="q-reason" rows={2} placeholder="e.g. The amount of product is fixed by the limiting reagent." {...register("reason")} />
                  </Field>
                </div>
              )}
              <div className={values.question_type === "assertion_reason" ? "hidden" : undefined}>
              <Field label="Question stem" htmlFor="q-stem" required error={formState.errors.stem?.message}>
                <Textarea
                  id="q-stem"
                  rows={4}
                  placeholder="e.g. What is the molarity of a solution containing 4 g NaOH in 250 mL?"
                  aria-invalid={!!formState.errors.stem}
                  {...register("stem", {
                    validate: (v, all) => {
                      if (all.question_type === "assertion_reason") return true;
                      const n = v.trim().length;
                      if (n < 5) return "Write the question (at least 5 characters).";
                      if (n > 10_000) return "Keep the stem under 10,000 characters.";
                      return true;
                    },
                  })}
                />
              </Field>
              </div>
            </Card>

            <Card>
              <div ref={answerRef}>
                <CardHeader
                  title="Answer"
                  description={
                    {
                      mcq_single: "Mark the one correct option. Add why a student might pick each wrong option; it powers distractor analysis.",
                      mcq_multi: "Mark every correct option. With partial credit on (JEE Advanced style), choosing some correct options and no wrong one earns part of the marks.",
                      true_false: "Mark whether the statement is true or false. Say why a student might pick the wrong one.",
                      assertion_reason: "The four standard options are filled in. Mark the correct one.",
                      numeric: "Answers within the tolerance are marked correct.",
                      short_answer: "List the answers to accept automatically; anything else waits for you to mark it. Put a model answer in the explanation.",
                      long_answer: "Set the rubric before anyone writes: criteria that earn marks, and common mistakes you'll tick. It keeps marking consistent and powers the analysis.",
                    }[values.question_type]
                  }
                />
                {isMcq(values.question_type) && (
                  <div className="space-y-3">
                    {options.fields.map((f, i) => {
                      const letter = LETTERS[i];
                      const correct = values.options?.[i]?.is_correct;
                      return (
                        <div
                          key={f.id}
                          className={clsx(
                            "rounded-xl border p-3",
                            correct ? "border-teal-300 bg-teal-50/50" : "border-slate-200",
                          )}
                        >
                          <div className="flex items-start gap-2.5">
                            <span
                              className={clsx(
                                "mt-2 grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold",
                                correct ? "bg-teal-600 text-white" : "bg-slate-100 text-slate-600",
                              )}
                              aria-hidden
                            >
                              {letter}
                            </span>
                            <div className="min-w-0 flex-1 space-y-2">
                              <Input
                                aria-label={`Option ${letter} text`}
                                placeholder={`Option ${letter}`}
                                readOnly={fixedOptions(values.question_type)}
                                className={fixedOptions(values.question_type) ? "bg-slate-50" : undefined}
                                {...register(`options.${i}.body`)}
                              />
                              {!correct && (
                                <Input
                                  aria-label={`Option ${letter} distractor rationale`}
                                  placeholder="Why might a student pick this? (optional, e.g. forgets to balance)"
                                  className="h-8 text-[13px]"
                                  maxLength={255}
                                  {...register(`options.${i}.distractor_rationale`)}
                                />
                              )}
                            </div>
                            <label className="mt-2 flex shrink-0 cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700">
                              <input
                                type={singleCorrect(values.question_type) ? "radio" : "checkbox"}
                                name={singleCorrect(values.question_type) ? "correct-option" : undefined}
                                className="size-4 accent-teal-600"
                                checked={!!correct}
                                onChange={(e) => setCorrect(i, e.target.checked)}
                                aria-label={`Option ${letter} is correct`}
                              />
                              <span aria-hidden>Correct</span>
                            </label>
                            {options.fields.length > 2 && !fixedOptions(values.question_type) && (
                              <button
                                type="button"
                                onClick={() => options.remove(i)}
                                className="mt-1.5 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                aria-label={`Remove option ${letter}`}
                              >
                                <Trash2 className="size-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {options.fields.length < 8 && !fixedOptions(values.question_type) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Plus className="size-4" />}
                        onClick={() => options.append({ body: "", is_correct: false, distractor_rationale: "" })}
                      >
                        Add option {LETTERS[options.fields.length]}
                      </Button>
                    )}
                  </div>
                )}
                {values.question_type === "numeric" && (
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Correct answer" htmlFor="q-num" required error={formState.errors.numeric_answer?.message}>
                      <Input
                        id="q-num"
                        inputMode="decimal"
                        aria-invalid={!!formState.errors.numeric_answer}
                        {...register("numeric_answer", {
                          validate: (v, all) =>
                            all.question_type !== "numeric" ||
                            (v.trim() !== "" && Number.isFinite(Number(v))) ||
                            "Enter the correct numeric answer.",
                        })}
                      />
                    </Field>
                    <Field label="Tolerance (±)" htmlFor="q-tol" hint="Optional, e.g. 0.01" error={formState.errors.numeric_tolerance?.message}>
                      <Input
                        id="q-tol"
                        inputMode="decimal"
                        {...register("numeric_tolerance", {
                          validate: (v, all) =>
                            all.question_type !== "numeric" ||
                            v.trim() === "" ||
                            (Number.isFinite(Number(v)) && Number(v) >= 0) ||
                            "Tolerance must be zero or more.",
                        })}
                      />
                    </Field>
                    <Field label="Unit" htmlFor="q-unit" hint="Optional, e.g. mol/L" error={formState.errors.answer_unit?.message}>
                      <Input id="q-unit" maxLength={32} {...register("answer_unit")} />
                    </Field>
                  </div>
                )}
                {values.question_type === "short_answer" && (
                  <Field
                    label="Accepted answers (optional)"
                    htmlFor="q-accepted"
                    hint="One per line. Matching ignores capitals, spacing and full stops. Other answers wait for you to mark them."
                    className="mb-4"
                  >
                    <Textarea id="q-accepted" rows={3} placeholder={"limiting reagent\nlimiting reactant"} {...register("accepted_answers")} />
                  </Field>
                )}
                {isWritten(values.question_type) && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <p className="text-sm font-semibold text-slate-800">
                        Marking rubric {values.question_type === "short_answer" && <span className="font-normal text-slate-500">(optional)</span>}
                      </p>
                      <Field label="Word limit" htmlFor="q-words" hint="Optional; shown to students" className="w-40">
                        <Input id="q-words" type="number" min={5} max={5000} {...register("word_limit")} />
                      </Field>
                    </div>
                    <p className="text-xs text-slate-500">
                      Points are relative: they scale to whatever marks this question carries in a paper (2 in Part A, 13 in Part B).
                    </p>
                    <ul className="space-y-2" aria-label="Rubric">
                      {rubric.fields.map((f, i) => {
                        const kind = values.rubric?.[i]?.kind;
                        return (
                          <li key={f.id} className={clsx("flex flex-wrap items-center gap-2 rounded-xl border p-2", kind === "error" ? "border-rose-200 bg-rose-50/40" : "border-slate-200")}>
                            <Select aria-label={`Rubric line ${i + 1} kind`} className="h-9 w-40 text-xs" {...register(`rubric.${i}.kind`)}>
                              <option value="criterion">Earns points</option>
                              <option value="error">Common mistake</option>
                            </Select>
                            <Input
                              aria-label={`Rubric line ${i + 1} description`}
                              placeholder={kind === "error" ? "e.g. Missing units / Ignores the mole ratio" : "e.g. Identifies the limiting reagent"}
                              className="h-9 min-w-48 flex-1 text-[13px]"
                              maxLength={200}
                              {...register(`rubric.${i}.label`)}
                            />
                            <label className="flex items-center gap-1 text-xs text-slate-600">
                              {kind === "error" ? "−" : "+"}
                              <Input aria-label={`Rubric line ${i + 1} points`} type="number" min={0} step={0.5} className="h-9 w-20 text-xs" {...register(`rubric.${i}.points`)} />
                              pts
                            </label>
                            <button
                              type="button"
                              onClick={() => rubric.remove(i)}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              aria-label={`Remove rubric line ${i + 1}`}
                            >
                              <Trash2 className="size-4" />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => rubric.append({ id: "", label: "", kind: "criterion", points: "2" })}>
                        Add a criterion
                      </Button>
                      <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => rubric.append({ id: "", label: "", kind: "error", points: "0" })}>
                        Add a common mistake
                      </Button>
                    </div>
                    <p className="text-xs text-slate-500">
                      Common mistakes you tick while marking are tracked across answers: a student who keeps making the same one is told,
                      and you get a re-teach group.
                    </p>
                  </div>
                )}
                {answerError && (
                  <div role="alert" className="mt-3">
                    <Callout tone="rose" icon={<AlertTriangle className="size-4" />}>
                      {answerError}
                    </Callout>
                  </div>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Assessment profile" description="These tags make the post-assessment analysis meaningful." />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Topic" htmlFor="q-topic" required error={formState.errors.topic_id?.message} className="sm:col-span-2">
                  <Select
                    id="q-topic"
                    aria-invalid={!!formState.errors.topic_id}
                    {...register("topic_id", { required: "Choose the topic this question tests.", onChange: (e) => onTopicChange(e.target.value) })}
                  >
                    <option value="">Choose a topic…</option>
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
                <Field
                  label="Course outcome"
                  htmlFor="q-co"
                  hint={
                    topic && topic.course_outcome_ids.length
                      ? `This topic is linked to ${topic.course_outcome_ids
                          .map((id) => course.data?.outcomes.find((o) => o.id === id)?.code)
                          .join(", ")}`
                      : "Needed for CO attainment"
                  }
                >
                  <Select id="q-co" {...register("course_outcome_id")}>
                    <option value="">Not mapped</option>
                    {course.data?.outcomes.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.code} · {o.statement.slice(0, 60)}
                        {o.statement.length > 60 ? "…" : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Bloom's level" htmlFor="q-bloom" hint={co ? `${co.code} targets BTL-${co.bloom_level}` : undefined}>
                  <Select id="q-bloom" {...register("bloom_level")}>
                    {Object.entries(BLOOM_LABEL).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Difficulty" htmlFor="q-diff">
                  <Select id="q-diff" {...register("difficulty")}>
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </Select>
                </Field>
                <Field label="Concept or application" htmlFor="q-demand" hint="Application = multi-step use of ideas">
                  <Select id="q-demand" {...register("cognitive_demand")}>
                    <option value="concept">Concept (recall / understanding)</option>
                    <option value="application">Application (multi-step)</option>
                  </Select>
                </Field>
                <Field
                  label="Expected time (seconds)"
                  htmlFor="q-time"
                  error={formState.errors.expected_time_seconds?.message}
                  hint={`= ${mss(Number(values.expected_time_seconds) || 0)} (m:ss) for a well-prepared student`}
                >
                  <Input
                    id="q-time"
                    type="number"
                    min={10}
                    max={3600}
                    step={5}
                    aria-invalid={!!formState.errors.expected_time_seconds}
                    {...register("expected_time_seconds", {
                      validate: (v) => {
                        const n = Number(v);
                        return (Number.isInteger(n) && n >= 10 && n <= 3600) || "Between 10 seconds and 60 minutes, in whole seconds.";
                      },
                    })}
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1" aria-label="Quick times">
                    {TIME_PRESETS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setValue("expected_time_seconds", String(s), { shouldValidate: true, shouldDirty: true })}
                        className={clsx(
                          "rounded-full px-2 py-0.5 text-xs font-semibold",
                          Number(values.expected_time_seconds) === s ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                        )}
                      >
                        {mss(s)}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Default marks" htmlFor="q-marks" error={formState.errors.default_marks?.message} hint="Can be changed per paper">
                  <Input
                    id="q-marks"
                    type="number"
                    min={0.25}
                    max={100}
                    step={0.25}
                    aria-invalid={!!formState.errors.default_marks}
                    {...register("default_marks", {
                      validate: (v) => (Number(v) > 0 && Number(v) <= 100) || "Marks must be more than 0 and at most 100.",
                    })}
                  />
                </Field>
                <Field label="Skills" htmlFor="q-skills" hint="Up to 10 short tags" className="sm:col-span-2">
                  <Controller
                    control={control}
                    name="skills"
                    render={({ field }) => <SkillsInput id="q-skills" value={field.value} onChange={field.onChange} />}
                  />
                </Field>
              </div>
            </Card>

            <Card>
              <Field
                label="Worked explanation"
                htmlFor="q-expl"
                hint="Shown to students with their results. For short answers, write the model answer."
                error={formState.errors.explanation?.message}
              >
                <Textarea
                  id="q-expl"
                  rows={4}
                  {...register("explanation", { maxLength: { value: 10_000, message: "Keep it under 10,000 characters." } })}
                />
              </Field>
            </Card>

            {!retired && (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" loading={save.isPending && !addAnother.current} icon={<Save className="size-4" />} onClick={() => (addAnother.current = false)}>
                  {question ? "Save changes" : "Save question"}
                </Button>
                {!question && (
                  <Button
                    type="submit"
                    variant="secondary"
                    loading={save.isPending && addAnother.current}
                    icon={<Plus className="size-4" />}
                    onClick={() => (addAnother.current = true)}
                  >
                    Save and add another
                  </Button>
                )}
                <Button variant="ghost" onClick={() => navigate(bankUrl)}>
                  Cancel
                </Button>
                {Object.keys(formState.errors).length > 0 && (
                  <span className="text-xs font-medium text-red-600">Fix the highlighted fields to save.</span>
                )}
              </div>
            )}
          </div>

          <aside className="lg:sticky lg:top-4 lg:self-start">
            <Card>
              <CardHeader
                title="Student view"
                description="Live preview of how this appears in the exam."
                action={answerError === null && submitted ? <CheckCircle2 className="size-4 text-teal-600" aria-label="Answer looks valid" /> : undefined}
              />
              <QuestionPreview data={values} />
            </Card>
          </aside>
        </fieldset>
      </form>
    </>
  );
}
