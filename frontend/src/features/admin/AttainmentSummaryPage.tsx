/**
 * Admin / IQAC: attainment across the institute. Each programme's outcomes averaged over its courses, every
 * class's standing against the target, and the rules all of it is calculated with.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, Settings2, Target } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Skeleton, useToast } from "@/components/ui";
import { level, standing, STANDING_TONE } from "@/features/faculty/attainment/api";
import { qk, useInstitution } from "@/lib/queries";

/** The API fills every rule in; only its input type lets a rule be left out (to take the default). */
type Rules = Required<Schemas["AttainmentRules"]>;

export default function AttainmentSummaryPage() {
  const summary = useQuery({
    queryKey: ["attainment", "institution"],
    queryFn: () => unwrap(api.GET("/api/v1/institution/attainment")),
  });
  const [editing, setEditing] = useState(false);
  const d = summary.data;

  return (
    <>
      <PageHeader
        title="Attainment"
        description="Course and programme outcome attainment for NBA / NAAC, recalculated from the marks."
        actions={
          <Button variant="secondary" icon={<Settings2 className="size-4" />} onClick={() => setEditing(true)} disabled={!d}>
            Change the rules
          </Button>
        }
      />
      {summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
      ) : !d ? (
        <Skeleton className="h-72" />
      ) : (
        <div className="space-y-5">
          <Callout tone="sky" icon={<Info className="size-4" />} title="How attainment is calculated here">
            {d.method}
          </Callout>

          {d.programmes.map((p) => (
            <Card key={p.programme_id} padded={false}>
              <div className="p-5 pb-0">
                <CardHeader
                  title={`${p.code} · ${p.name}`}
                  description="Each programme outcome: the average of what its courses contribute. Programme-level surveys (graduate exit, employer, alumni) are kept outside Pathwise."
                />
              </div>
              {p.outcomes.length ? (
                <table className="w-full text-sm" aria-label={`Programme outcomes of ${p.code}`}>
                  <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                    <tr>
                      <th scope="col" className="px-5 py-2">Programme outcome</th>
                      <th scope="col" className="px-3 py-2 text-right">Courses counted</th>
                      <th scope="col" className="px-5 py-2 text-right">Attainment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.outcomes.map((o) => (
                      <tr key={o.code} className="border-t border-slate-100">
                        <th scope="row" className="px-5 py-2.5 text-left font-normal">
                          <span className="font-semibold text-slate-900">{o.code}</span>
                          <span className="ml-2 text-slate-600">{o.title}</span>
                        </th>
                        <td className="px-3 py-2.5 text-right text-slate-600 tabular-nums">{o.courses}</td>
                        <td className="px-5 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{level(o.attainment)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="px-5 pb-5 text-sm text-slate-500">No programme outcomes yet. Add them under Programmes &amp; terms.</p>
              )}
            </Card>
          ))}

          <Card padded={false}>
            <div className="p-5 pb-0">
              <CardHeader title="Classes" description="Open a class for its full attainment table, the actions taken and the printable course file." />
            </div>
            {d.classes.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm" aria-label="Attainment by class">
                  <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                    <tr>
                      <th scope="col" className="px-5 py-2">Class</th>
                      <th scope="col" className="px-3 py-2">Faculty</th>
                      <th scope="col" className="px-3 py-2">Outcomes at target</th>
                      <th scope="col" className="px-3 py-2">Lowest</th>
                      <th scope="col" className="px-5 py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.classes.map((c) => (
                      <tr key={c.offering_id} className="border-t border-slate-100">
                        <td className="px-5 py-2.5">
                          <Link to={`/admin/attainment/${c.offering_id}`} className="font-semibold text-brand-700 hover:underline">
                            {c.course_code} · Section {c.section}
                          </Link>
                          <span className="block text-xs text-slate-500">
                            {c.course_title} · {c.term_name}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{c.faculty_name}</td>
                        <td className="px-3 py-2.5">
                          {c.outcomes_assessed ? (
                            <>
                              <span className="font-semibold text-slate-900 tabular-nums">
                                {c.outcomes_met} of {c.outcomes_assessed}
                              </span>
                              {c.provisional && <Badge tone="amber" className="ml-2">Provisional</Badge>}
                            </>
                          ) : (
                            <span className="text-slate-500">Not assessed yet</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          {c.lowest_code ? (
                            <Badge tone={STANDING_TONE[standing(c.lowest_final, d.rules.target_level ?? 2)]}>
                              {c.lowest_code} {level(c.lowest_final)}
                            </Badge>
                          ) : (
                            "–"
                          )}
                        </td>
                        <td className="px-5 py-2.5 text-slate-600">
                          {c.actions_done || c.actions_planned ? `${c.actions_done} done · ${c.actions_planned} planned` : "None recorded"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState icon={<Target className="size-6" />} title="No classes yet" description="Create classes under Classes & enrolment; attainment appears as their tests are closed." />
            )}
          </Card>
        </div>
      )}
      {editing && d && <RulesModal rules={d.rules as Rules} onClose={() => setEditing(false)} />}
    </>
  );
}

function RulesModal({ rules, onClose }: { rules: Rules; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const institution = useInstitution();
  const [draft, setDraft] = useState<Rules>(rules);
  useEffect(() => setDraft(rules), [rules]);

  const [c1, c2, c3] = draft.level_cutoffs_pct;
  const problem =
    !(draft.target_score_pct >= 30 && draft.target_score_pct <= 90)
      ? "The student target must be between 30% and 90%."
      : !(c1 >= 10 && c1 < c2 && c2 < c3 && c3 <= 100)
        ? "The level cut-offs must rise from level 1 to level 3, between 10% and 100%."
        : !(draft.internal_weight_pct >= 0 && draft.internal_weight_pct <= 100)
          ? "The internal share must be between 0% and 100%."
          : !(draft.direct_weight_pct >= 50 && draft.direct_weight_pct <= 100)
            ? "The direct share must be between 50% and 100%."
            : !(draft.target_level >= 0.5 && draft.target_level <= 3)
              ? "The target level must be between 0.5 and 3."
              : null;

  const save = useMutation({
    mutationFn: () => {
      const i = institution.data!;
      return unwrap(
        api.PUT("/api/v1/auth/me/institution/policy", {
          body: {
            max_exam_minutes: i.max_exam_minutes,
            default_exam_minutes: i.default_exam_minutes as Schemas["InstitutionPolicyUpdate"]["default_exam_minutes"],
            remember_me_days: i.remember_me_days,
            idle_timeout_minutes: i.idle_timeout_minutes,
            revaluation_days: i.revaluation_days,
            attainment_rules: draft,
          },
        }),
      );
    },
    onSuccess: (i) => {
      qc.setQueryData(qk.institution, i);
      void qc.invalidateQueries({ queryKey: ["attainment"] });
      toast.success("Attainment rules saved. Every figure now follows them.");
      onClose();
    },
    onError: toast.error,
  });
  const number = (key: keyof Omit<Rules, "level_cutoffs_pct">, label: string, hint: string, step = 1) => (
    <Field label={label} htmlFor={`rule-${key}`} hint={hint}>
      <Input
        id={`rule-${key}`}
        type="number"
        inputMode="decimal"
        step={step}
        value={Number.isNaN(draft[key]) ? "" : draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value === "" ? Number.NaN : Number(e.target.value) })}
      />
    </Field>
  );

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Attainment rules"
      description="Set them as your institute's OBE policy states. They apply to every course at once, including past terms."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} disabled={!!problem || !institution.data} onClick={() => save.mutate()}>
            Save rules
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {number("target_score_pct", "A student attains a CO at (% of its marks)", "Usually 50 to 60, or the university average.")}
        {number("target_level", "Target level for a CO (out of 3)", "A CO at or above this is attained.", 0.1)}
        <fieldset className="sm:col-span-2">
          <legend className="text-[13px] font-semibold text-slate-700">Share of students attaining needed for each level (%)</legend>
          <div className="mt-1.5 grid grid-cols-3 gap-3">
            {[0, 1, 2].map((index) => (
              <Field key={index} label={`Level ${index + 1}`} htmlFor={`rule-cutoff-${index}`}>
                <Input
                  id={`rule-cutoff-${index}`}
                  type="number"
                  inputMode="numeric"
                  value={Number.isNaN(draft.level_cutoffs_pct[index]) ? "" : draft.level_cutoffs_pct[index]}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      level_cutoffs_pct: draft.level_cutoffs_pct.map((v, i) => (i === index ? (e.target.value === "" ? Number.NaN : Number(e.target.value)) : v)),
                    })
                  }
                />
              </Field>
            ))}
          </div>
        </fieldset>
        {number("internal_weight_pct", "Internal tests' share of direct attainment (%)", `The end-semester exam carries the other ${Number.isNaN(draft.internal_weight_pct) ? "…" : 100 - draft.internal_weight_pct}%.`)}
        {number("direct_weight_pct", "Direct attainment's share of the final figure (%)", `The course-exit survey carries the other ${Number.isNaN(draft.direct_weight_pct) ? "…" : 100 - draft.direct_weight_pct}%.`)}
      </div>
      {problem && (
        <p className="mt-3 text-xs font-medium text-red-600" role="alert">
          {problem}
        </p>
      )}
    </Modal>
  );
}
