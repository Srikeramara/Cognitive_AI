/** Institute-wide exam length limits and sign-in rules. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock, Save } from "lucide-react";
import { useEffect, useState } from "react";

import { api, unwrap, type Schemas } from "@/api/client";
import { Button, Card, CardHeader, Field, Input, Select, Skeleton, useToast } from "@/components/ui";
import { hoursMinutes } from "@/lib/format";
import { qk, useInstitution } from "@/lib/queries";

type Kind = keyof Schemas["InstitutionPolicyUpdate"]["default_exam_minutes"];

const EXAM_KINDS: { key: Kind; label: string }[] = [
  { key: "quiz", label: "Quiz" },
  { key: "unit_test", label: "Unit test" },
  { key: "mid_semester", label: "Mid-semester" },
  { key: "end_semester", label: "End-semester" },
  { key: "assignment", label: "Assignment" },
  { key: "practice", label: "Practice" },
];

const MAX_OPTIONS = Array.from({ length: 19 }, (_, i) => 60 + i * 30); // 1 h … 10 h
const REMEMBER_OPTIONS = [0, 7, 14, 30, 60, 90];
const IDLE_OPTIONS = [15, 30, 60, 120, 240];
const REVALUATION_OPTIONS = [0, 3, 7, 10, 15, 30];

export function PolicyCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const institution = useInstitution();
  const [maxMinutes, setMaxMinutes] = useState(240);
  const [defaults, setDefaults] = useState<Record<string, number>>({});
  const [rememberDays, setRememberDays] = useState(30);
  const [idleMinutes, setIdleMinutes] = useState(60);
  const [revaluationDays, setRevaluationDays] = useState(7);

  useEffect(() => {
    const i = institution.data;
    if (!i) return;
    setMaxMinutes(i.max_exam_minutes);
    setDefaults(i.default_exam_minutes);
    setRememberDays(i.remember_me_days);
    setIdleMinutes(i.idle_timeout_minutes);
    setRevaluationDays(i.revaluation_days);
  }, [institution.data]);

  const tooLong = EXAM_KINDS.filter((k) => (defaults[k.key] ?? 0) > maxMinutes || (defaults[k.key] ?? 0) < 5);
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT("/api/v1/auth/me/institution/policy", {
          body: {
            max_exam_minutes: maxMinutes,
            default_exam_minutes: Object.fromEntries(EXAM_KINDS.map((k) => [k.key, defaults[k.key]])) as Record<Kind, number>,
            remember_me_days: rememberDays,
            idle_timeout_minutes: idleMinutes,
            revaluation_days: revaluationDays,
          },
        }),
      ),
    onSuccess: (i) => {
      qc.setQueryData(qk.institution, i);
      toast.success("Exam and sign-in rules saved.");
    },
    onError: toast.error,
  });

  if (institution.isPending) return <Skeleton className="h-96" />;

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Clock className="size-4 text-brand-600" aria-hidden />
            Exams and sign-in
          </span>
        }
        description="Faculty choose each test's length within these limits. Sign-in rules apply to everyone at the institute."
      />
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        noValidate
      >
        <Field
          label="Longest test faculty can set"
          htmlFor="max-exam"
          hint="Students with PwD provisions get their compensatory time on top: a 3 h paper at 20 min per hour becomes 4 h."
        >
          <Select id="max-exam" value={maxMinutes} onChange={(e) => setMaxMinutes(Number(e.target.value))}>
            {MAX_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {hoursMinutes(m)}
              </option>
            ))}
          </Select>
        </Field>

        <fieldset>
          <legend className="text-sm font-medium text-slate-800">Suggested length for each type of test</legend>
          <p className="mt-0.5 text-xs text-slate-500">Pre-filled when faculty create a test. They can change it.</p>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {EXAM_KINDS.map((k) => {
              const value = defaults[k.key] ?? 0;
              return (
                <Field key={k.key} label={k.label} htmlFor={`default-${k.key}`} hint={value ? hoursMinutes(value) : undefined}>
                  <Input
                    id={`default-${k.key}`}
                    type="number"
                    inputMode="numeric"
                    min={5}
                    max={maxMinutes}
                    step={5}
                    value={value || ""}
                    aria-invalid={value > maxMinutes || value < 5}
                    onChange={(e) => setDefaults((d) => ({ ...d, [k.key]: Number(e.target.value) }))}
                  />
                </Field>
              );
            })}
          </div>
          {tooLong.length > 0 && (
            <p className="mt-2 text-xs text-rose-700" role="alert">
              {tooLong.map((k) => k.label).join(", ")}: must be between 5 minutes and {hoursMinutes(maxMinutes)}.
            </p>
          )}
        </fieldset>

        <Field
          label="“Keep me signed in” on personal devices"
          htmlFor="remember-days"
          hint="People who tick it stay signed in as long as they open Pathwise at least once in this period (90 days at most)."
        >
          <Select id="remember-days" value={rememberDays} onChange={(e) => setRememberDays(Number(e.target.value))}>
            {REMEMBER_OPTIONS.map((d) => (
              <option key={d} value={d}>
                {d === 0 ? "Off: everyone uses shared-computer rules" : `${d} days`}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label="Shared and lab computers: sign out after"
          htmlFor="idle-minutes"
          hint="Without “Keep me signed in”, people are signed out after this long without activity, or when the browser closes. A running test never signs anyone out."
        >
          <Select id="idle-minutes" value={idleMinutes} onChange={(e) => setIdleMinutes(Number(e.target.value))}>
            {IDLE_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {hoursMinutes(m)} without activity
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label="Revaluation requests"
          htmlFor="revaluation-days"
          hint="After results, students may ask for a marked answer to be re-marked for this long. Faculty reply with the outcome."
        >
          <Select id="revaluation-days" value={revaluationDays} onChange={(e) => setRevaluationDays(Number(e.target.value))}>
            {REVALUATION_OPTIONS.map((d) => (
              <option key={d} value={d}>
                {d ? `${d} days after results` : "Off"}
              </option>
            ))}
          </Select>
        </Field>

        <Button type="submit" loading={save.isPending} disabled={tooLong.length > 0} icon={<Save className="size-4" />}>
          Save exam and sign-in rules
        </Button>
      </form>
    </Card>
  );
}
