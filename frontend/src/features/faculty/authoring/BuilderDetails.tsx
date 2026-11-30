import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Save } from "lucide-react";
import { useRef } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useNavigate } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import {
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  Select,
  Switch,
  Textarea,
  useToast,
} from "@/components/ui";
import {
  ASSESSMENT_TYPE_LABEL,
  fromIstInput,
  hoursMinutes,
  toIstInput,
} from "@/lib/format";
import { qk, useInstitution } from "@/lib/queries";

import type { Assessment, Offering } from "./api";
import { INSIGHT_POLICY_LABEL } from "./labels";

interface DForm {
  offering_id: string;
  title: string;
  short_code: string;
  assessment_type: Assessment["assessment_type"];
  instructions: string;
  duration_minutes: string;
  opens_at: string;
  closes_at: string;
  max_attempts: string;
  shuffle_items: boolean;
  shuffle_options: boolean;
  allow_back_navigation: boolean;
  confidence_rating_enabled: boolean;
  multi_correct_partial: boolean;
  delivery: "online" | "paper";
  insight_release_policy: Assessment["insight_release_policy"];
  easy: string;
  medium: string;
  hard: string;
  min_app: string;
}

const pctStr = (v: unknown) =>
  typeof v === "number" || typeof v === "string"
    ? String(Math.round(Number(v) * 100))
    : "";

function toForm(a: Assessment | undefined, offerings: Offering[]): DForm {
  const mix = (a?.blueprint?.difficulty_mix ??
    (a ? {} : { easy: 0.3, medium: 0.5, hard: 0.2 })) as Record<string, number>;
  return {
    offering_id: a?.offering_id ?? offerings[0]?.id ?? "",
    title: a?.title ?? "",
    short_code: a?.short_code ?? "",
    assessment_type: a?.assessment_type ?? "unit_test",
    instructions: a?.instructions ?? "",
    duration_minutes: String(a?.duration_minutes ?? 60),
    opens_at: toIstInput(a?.opens_at),
    closes_at: toIstInput(a?.closes_at),
    max_attempts: String(a?.max_attempts ?? 1),
    shuffle_items: a?.shuffle_items ?? true,
    shuffle_options: a?.shuffle_options ?? true,
    allow_back_navigation: a?.allow_back_navigation ?? true,
    confidence_rating_enabled: a?.confidence_rating_enabled ?? true,
    multi_correct_partial: a?.multi_correct_partial ?? false,
    delivery: a?.delivery ?? "online",
    insight_release_policy: a?.insight_release_policy ?? "after_results",
    easy: pctStr(mix.easy),
    medium: pctStr(mix.medium),
    hard: pctStr(mix.hard),
    min_app: pctStr(a ? a.blueprint?.min_application_share : 0.3),
  };
}

function toBody(v: DForm, previous?: Assessment): Schemas["AssessmentUpdate"] {
  const blueprint: Record<string, unknown> = { ...(previous?.blueprint ?? {}) };
  delete blueprint.difficulty_mix;
  delete blueprint.min_application_share;
  if (v.easy !== "" || v.medium !== "" || v.hard !== "") {
    blueprint.difficulty_mix = {
      easy: Number(v.easy || 0) / 100,
      medium: Number(v.medium || 0) / 100,
      hard: Number(v.hard || 0) / 100,
    };
  }
  if (v.min_app !== "")
    blueprint.min_application_share = Number(v.min_app) / 100;
  return {
    title: v.title.trim(),
    short_code: v.short_code.trim().toUpperCase() || null,
    assessment_type: v.assessment_type,
    instructions: v.instructions.trim() || null,
    duration_minutes: Number(v.duration_minutes),
    opens_at: fromIstInput(v.opens_at),
    closes_at: fromIstInput(v.closes_at),
    max_attempts: Number(v.max_attempts),
    shuffle_items: v.shuffle_items,
    shuffle_options: v.shuffle_options,
    allow_back_navigation: v.allow_back_navigation,
    confidence_rating_enabled: v.confidence_rating_enabled,
    multi_correct_partial: v.multi_correct_partial,
    delivery: v.delivery,
    insight_release_policy: v.insight_release_policy,
    blueprint,
  };
}

const pctRule = (v: string) =>
  v === "" ||
  (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100) ||
  "0 to 100";

/** Step 1: details, window, delivery and blueprint targets. Creates the draft or updates it. */
export function BuilderDetails({
  assessment,
  offerings,
  onSaved,
}: {
  assessment?: Assessment;
  offerings: Offering[];
  onSaved: (a: Assessment, next: boolean) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const goNext = useRef(true);
  const { register, control, handleSubmit, formState, reset, setValue } =
    useForm<DForm>({ defaultValues: toForm(assessment, offerings) });
  const v = useWatch({ control }) as DForm;
  // The institute sets the ceiling and a suggested length per type; faculty choose within it.
  const institution = useInstitution().data;
  const maxMinutes = institution?.max_exam_minutes ?? 600;
  const suggested = institution?.default_exam_minutes ?? {};
  const typeField = register("assessment_type");
  const minutes = Number(v.duration_minutes) || 0;
  const presets = [30, 60, 90, 120, 180].filter((m) => m <= maxMinutes);
  const mixTotal = [v.easy, v.medium, v.hard].reduce(
    (n, x) => n + (Number(x) || 0),
    0,
  );
  const mixSet = v.easy !== "" || v.medium !== "" || v.hard !== "";

  const save = useMutation({
    mutationFn: (f: DForm) =>
      assessment
        ? unwrap(
            api.PUT("/api/v1/assessments/{assessment_id}", {
              params: { path: { assessment_id: assessment.id } },
              body: toBody(f, assessment),
            }),
          )
        : unwrap(
            api.POST("/api/v1/assessments", {
              body: { ...toBody(f), offering_id: f.offering_id },
            }),
          ),
    onSuccess: (a, f) => {
      void qc.invalidateQueries({ queryKey: qk.assessments(a.offering_id) });
      void qc.invalidateQueries({ queryKey: qk.assessment(a.id) });
      reset(f);
      toast.success(
        assessment
          ? "Details saved."
          : "Draft created. Now pick the questions.",
      );
      onSaved(a, goNext.current);
    },
    onError: toast.error,
  });

  const submit = (next: boolean) => {
    goNext.current = next;
  };

  return (
    <form
      onSubmit={handleSubmit((f) => save.mutate(f))}
      noValidate
      className="space-y-5"
    >
      <Card>
        <CardHeader
          title="Details"
          description="What students see on their assessments list."
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <Field
            label="Class"
            htmlFor="a-class"
            className="sm:col-span-2 lg:col-span-6"
            hint={
              assessment
                ? "The class can't be changed after creation."
                : undefined
            }
          >
            <Select
              id="a-class"
              disabled={!!assessment}
              {...register("offering_id", { required: "Choose a class" })}
            >
              {offerings.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.course_code} · {o.course_title} · Section {o.section} (
                  {o.term_name})
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Title"
            htmlFor="a-title"
            required
            error={formState.errors.title?.message}
            className="sm:col-span-2 lg:col-span-4"
          >
            <Input
              id="a-title"
              placeholder="e.g. Mid-Semester Examination 2"
              aria-invalid={!!formState.errors.title}
              {...register("title", {
                validate: (t) =>
                  (t.trim().length >= 3 && t.trim().length <= 200) ||
                  "Enter a title of 3 to 200 characters.",
              })}
            />
          </Field>
          <Field
            label="Short code"
            htmlFor="a-code"
            hint="e.g. MSE-2, UT-3"
            error={formState.errors.short_code?.message}
            className="lg:col-span-2"
          >
            <Input
              id="a-code"
              className="uppercase"
              maxLength={16}
              {...register("short_code", {
                maxLength: { value: 16, message: "Up to 16 characters" },
              })}
            />
          </Field>
          <Field label="Type" htmlFor="a-type" className="lg:col-span-2">
            <Select
              id="a-type"
              {...typeField}
              onChange={(e) => {
                void typeField.onChange(e);
                // A new test picks up the institute's suggested length for its type, until faculty set one.
                const length = suggested[e.target.value];
                if (
                  !assessment &&
                  !formState.dirtyFields.duration_minutes &&
                  length
                )
                  setValue("duration_minutes", String(length));
              }}
            >
              {Object.entries(ASSESSMENT_TYPE_LABEL).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Duration (minutes)"
            htmlFor="a-duration"
            required
            error={formState.errors.duration_minutes?.message}
            hint={
              minutes > 0 && minutes <= maxMinutes
                ? `${hoursMinutes(minutes)}. Students with PwD provisions get extra time on top (at 20 min per hour: ${hoursMinutes(Math.round((minutes * 4) / 3))}).`
                : `Up to ${hoursMinutes(maxMinutes)} at your institute.`
            }
            className="lg:col-span-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-28 shrink-0">
                <Input
                  id="a-duration"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={maxMinutes}
                  aria-invalid={!!formState.errors.duration_minutes}
                  {...register("duration_minutes", {
                    validate: (d) =>
                      (Number.isInteger(Number(d)) &&
                        Number(d) >= 1 &&
                        Number(d) <= maxMinutes) ||
                      `Between 1 minute and ${hoursMinutes(maxMinutes)} (your institute's limit)`,
                  })}
                />
              </div>
              <div
                className="flex flex-wrap gap-1.5"
                role="group"
                aria-label="Common lengths"
              >
                {presets.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={minutes === m}
                    onClick={() =>
                      setValue("duration_minutes", String(m), {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                    className={
                      minutes === m
                        ? "rounded-full bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white"
                        : "rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-brand-50 hover:text-brand-700"
                    }
                  >
                    {hoursMinutes(m)}
                  </button>
                ))}
              </div>
            </div>
          </Field>
          <Field
            label="Attempts allowed"
            htmlFor="a-attempts"
            error={formState.errors.max_attempts?.message}
            className="lg:col-span-2"
          >
            <Input
              id="a-attempts"
              type="number"
              min={1}
              max={10}
              {...register("max_attempts", {
                validate: (d) =>
                  (Number.isInteger(Number(d)) &&
                    Number(d) >= 1 &&
                    Number(d) <= 10) ||
                  "1 to 10",
              })}
            />
          </Field>
          <Field
            label="Instructions for students"
            htmlFor="a-instr"
            hint="Optional"
            className="sm:col-span-2 lg:col-span-6"
          >
            <Textarea
              id="a-instr"
              rows={3}
              maxLength={4000}
              {...register("instructions")}
            />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="How students take it" description="Most internals are written on paper; you can still get the full analysis." />
        <Controller
          control={control}
          name="delivery"
          render={({ field }) => (
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="How students take it">
              {(
                [
                  ["online", "Online in Pathwise", "Students take it on a phone or computer. Auto-marked where possible, with timing insights."],
                  ["paper", "On paper", "Students write it in the exam hall. You enter question-wise marks afterwards (NBA-ready CO attainment)."],
                ] as const
              ).map(([value, title, body]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={field.value === value}
                  disabled={!!assessment && assessment.status !== "draft"}
                  onClick={() => field.onChange(value)}
                  className={
                    field.value === value
                      ? "rounded-xl border-2 border-brand-500 bg-brand-50/60 p-3 text-left"
                      : "rounded-xl border border-slate-200 p-3 text-left hover:border-brand-200"
                  }
                >
                  <p className="text-sm font-semibold text-slate-900">{title}</p>
                  <p className="mt-0.5 text-xs text-slate-600">{body}</p>
                </button>
              ))}
            </div>
          )}
        />
      </Card>

      <Card>
        <CardHeader
          title={v.delivery === "paper" ? "Exam date" : "Availability window"}
          description={
            v.delivery === "paper"
              ? "Optional for paper tests: when it was held (IST)."
              : "Times are in IST. Both are needed before you can publish."
          }
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Opens at (IST)" htmlFor="a-opens">
            <Input
              id="a-opens"
              type="datetime-local"
              {...register("opens_at")}
            />
          </Field>
          <Field
            label="Closes at (IST)"
            htmlFor="a-closes"
            error={formState.errors.closes_at?.message}
          >
            <Input
              id="a-closes"
              type="datetime-local"
              aria-invalid={!!formState.errors.closes_at}
              {...register("closes_at", {
                validate: (c, all) =>
                  !c ||
                  !all.opens_at ||
                  c > all.opens_at ||
                  "Closing time must be after the opening time.",
              })}
            />
          </Field>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Delivery" />
          <div className="divide-y divide-slate-100">
            {(
              [
                [
                  "shuffle_items",
                  "Shuffle question order",
                  "Each student gets the questions in a different order.",
                ],
                [
                  "shuffle_options",
                  "Shuffle options",
                  "MCQ options appear in a different order per student.",
                ],
                [
                  "allow_back_navigation",
                  "Allow going back",
                  "Students can revisit earlier questions.",
                ],
                [
                  "confidence_rating_enabled",
                  "Ask for confidence",
                  "Students rate how sure they are; it sharpens the insight.",
                ],
                [
                  "multi_correct_partial",
                  "Partial credit on multi-correct (JEE Advanced style)",
                  "Some correct options and no wrong one earn part of the marks; any wrong option counts as wrong.",
                ],
              ] as const
            )
              .filter(() => v.delivery !== "paper")
              .map(([name, label, description]) => (
              <Controller
                key={name}
                control={control}
                name={name}
                render={({ field }) => (
                  <Switch
                    id={`a-${name}`}
                    checked={field.value}
                    onChange={field.onChange}
                    label={label}
                    description={description}
                  />
                )}
              />
            ))}
          </div>
          <Field
            label="Personal insights for students"
            htmlFor="a-policy"
            className="mt-3"
          >
            <Select id="a-policy" {...register("insight_release_policy")}>
              {Object.entries(INSIGHT_POLICY_LABEL).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </Card>

        <Card>
          <CardHeader
            title="Blueprint targets"
            description="Used by the blueprint check on the next step. Leave blank to skip a target."
          />
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-semibold text-slate-700">
              Difficulty mix (%)
            </legend>
            <div className="grid grid-cols-3 gap-3">
              {(["easy", "medium", "hard"] as const).map((k) => (
                <Field
                  key={k}
                  label={k[0].toUpperCase() + k.slice(1)}
                  htmlFor={`a-${k}`}
                  error={formState.errors[k]?.message}
                >
                  <Input
                    id={`a-${k}`}
                    type="number"
                    min={0}
                    max={100}
                    {...register(k, {
                      validate: (x, all) => {
                        const r = pctRule(x);
                        if (r !== true || k !== "hard") return r;
                        const set =
                          all.easy !== "" ||
                          all.medium !== "" ||
                          all.hard !== "";
                        const total = [all.easy, all.medium, all.hard].reduce(
                          (n, y) => n + (Number(y) || 0),
                          0,
                        );
                        return (
                          !set ||
                          Math.abs(total - 100) < 0.01 ||
                          "Easy + medium + hard must add up to 100%."
                        );
                      },
                    })}
                  />
                </Field>
              ))}
            </div>
            {mixSet && (
              <p
                className={
                  mixTotal === 100
                    ? "mt-1.5 text-xs text-teal-700"
                    : "mt-1.5 text-xs font-medium text-amber-700"
                }
              >
                Total {mixTotal}%{mixTotal === 100 ? "" : " — should be 100%"}
              </p>
            )}
          </fieldset>
          <Field
            label="Minimum application share (%)"
            htmlFor="a-minapp"
            hint="Share of questions that need multi-step application"
            error={formState.errors.min_app?.message}
            className="mt-4 sm:max-w-60"
          >
            <Input
              id="a-minapp"
              type="number"
              min={0}
              max={100}
              {...register("min_app", { validate: pctRule })}
            />
          </Field>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          loading={save.isPending && goNext.current}
          onClick={() => submit(true)}
          icon={<ArrowRight className="size-4" />}
        >
          {assessment ? "Save and continue" : "Create draft and add questions"}
        </Button>
        {assessment && (
          <Button
            type="submit"
            variant="secondary"
            loading={save.isPending && !goNext.current}
            onClick={() => submit(false)}
            icon={<Save className="size-4" />}
            disabled={!formState.isDirty}
          >
            Save details
          </Button>
        )}
        <Button
          variant="ghost"
          onClick={() => navigate("/faculty/assessments")}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
