/**
 * Moderation. The moderator second-marks a fixed sample of each written question without seeing the first
 * marks; the teacher sees the agreement and settles every script where the two marks are far apart.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { CheckCircle2, Scale } from "lucide-react";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, ErrorState, Field, Input, Meter, PageHeader, Skeleton, useToast } from "@/components/ui";

import { rubricMarks } from "../MarkingPage";

type Overview = Schemas["ModerationOverview"];
interface RubricLine {
  id: string;
  label: string;
  kind: "criterion" | "error";
  points: number;
}
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));
const mk = (id: string) => ["moderation", id] as const;

export default function ModerationPage() {
  const { assessmentId = "" } = useParams();
  const overview = useQuery({
    queryKey: mk(assessmentId),
    queryFn: () => unwrap(api.GET("/api/v1/assessments/{assessment_id}/moderation", { params: { path: { assessment_id: assessmentId } } })),
  });
  const o = overview.data;
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Assessments", to: "/faculty/assessments" }, { label: "Moderation" }]}
        title="Moderation"
        description={
          o?.can_second_mark
            ? "Second-mark this sample as you would your own scripts. The first marks are hidden so they can't sway you."
            : "A colleague second-marks a sample of every written question. Settle any script where the two marks are far apart."
        }
      />
      {overview.isPending ? (
        <Skeleton className="h-64" />
      ) : overview.isError ? (
        <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
      ) : !o!.moderator && !o!.can_second_mark ? (
        <Card>
          <EmptyState icon={<Scale className="size-6" />} title="No moderator yet" description="Choose a colleague on the assessment page; they'll see a sample of scripts to second-mark." />
        </Card>
      ) : o!.can_second_mark ? (
        <SecondMarking o={o!} assessmentId={assessmentId} />
      ) : (
        <Agreement o={o!} assessmentId={assessmentId} />
      )}
    </>
  );
}

function Agreement({ o, assessmentId }: { o: Overview; assessmentId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: ({ responseId, use }: { responseId: string; use: "first" | "second" }) =>
      unwrap(api.POST("/api/v1/responses/{response_id}/moderation-decision", { params: { path: { response_id: responseId } }, body: { use } })),
    onSuccess: (_, v) => {
      void qc.invalidateQueries({ queryKey: mk(assessmentId) });
      toast.success(v.use === "second" ? "The moderator's mark now stands; totals are updated." : "Your mark stands.");
    },
    onError: toast.error,
  });
  return (
    <div className="space-y-4">
      <Callout tone="sky" title={`Moderator: ${o.moderator?.full_name ?? "—"}`}>
        {o.tolerance}
      </Callout>
      {o.items.map((item) => (
        <Card key={item.item_id}>
          <CardHeader
            title={`Q${item.label} · ${fmt(item.marks)} mark${item.marks === 1 ? "" : "s"}`}
            description={`${item.second_marked} of ${item.sample_size} sample scripts second-marked`}
          />
          <Meter value={item.sample_size ? item.second_marked / item.sample_size : 0} tone="teal" label={`Q${item.label} moderation progress`} />
          {item.second_marked > 0 && (
            <p className="mt-2 text-sm text-slate-700">
              Agreement <strong>{fmt(item.agreement_pct)}%</strong> · average difference <strong>{fmt(item.mean_abs_diff)}</strong> marks
            </p>
          )}
          {item.disagreements.length > 0 ? (
            <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200" aria-label={`Q${item.label} disagreements`}>
              {item.disagreements.map((d) => (
                <li key={d.response_id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                  <p className="flex-1 text-sm text-slate-800">
                    Script {d.script}: you gave <strong>{fmt(d.first)}</strong>, the moderator <strong>{fmt(d.second)}</strong>
                  </p>
                  {d.decision ? (
                    <Badge tone="teal">{d.decision === "used_second" ? "Moderator's mark used" : "Your mark kept"}</Badge>
                  ) : (
                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" loading={decide.isPending} onClick={() => decide.mutate({ responseId: d.response_id, use: "first" })}>
                        Keep my mark
                      </Button>
                      <Button size="sm" loading={decide.isPending} onClick={() => decide.mutate({ responseId: d.response_id, use: "second" })}>
                        Use moderator's mark
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : item.second_marked ? (
            <p className="mt-3 flex items-center gap-1.5 text-sm text-teal-800">
              <CheckCircle2 className="size-4" aria-hidden /> No big differences on this question.
            </p>
          ) : null}
        </Card>
      ))}
    </div>
  );
}

function SecondMarking({ o, assessmentId }: { o: Overview; assessmentId: string }) {
  const [itemId, setItemId] = useState(o.items.find((i) => i.second_marked < i.sample_size)?.item_id ?? o.items[0]?.item_id);
  if (!o.items.length) return <Card><EmptyState title="No written questions to moderate" /></Card>;
  return (
    <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
      <Card padded={false} className="self-start">
        <ul aria-label="Questions to moderate" className="divide-y divide-slate-100">
          {o.items.map((i) => (
            <li key={i.item_id}>
              <button
                type="button"
                onClick={() => setItemId(i.item_id)}
                aria-current={i.item_id === itemId}
                className={clsx("flex w-full items-center justify-between px-4 py-3 text-left text-sm hover:bg-slate-50", i.item_id === itemId && "bg-brand-50/60")}
              >
                <span className="font-semibold text-slate-900">Q{i.label}</span>
                {i.second_marked >= i.sample_size ? <Badge tone="teal">Done</Badge> : <Badge tone="amber">{i.sample_size - i.second_marked} to mark</Badge>}
              </button>
            </li>
          ))}
        </ul>
      </Card>
      {itemId && <SampleMarker key={itemId} assessmentId={assessmentId} itemId={itemId} />}
    </div>
  );
}

function SampleMarker({ assessmentId, itemId }: { assessmentId: string; itemId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const data = useQuery({
    queryKey: ["moderation", assessmentId, itemId],
    queryFn: () =>
      unwrap(api.GET("/api/v1/assessments/{assessment_id}/moderation/{item_id}", { params: { path: { assessment_id: assessmentId, item_id: itemId } } })),
  });
  const scripts = data.data?.scripts ?? [];
  const [index, setIndex] = useState<number | null>(null);
  const current = index ?? Math.max(0, scripts.findIndex((s) => !s.second_marked));
  const script = scripts[current];
  const item = data.data?.item;
  const rubric = (item?.rubric ?? []) as unknown as RubricLine[];
  const [ticked, setTicked] = useState<string[]>([]);
  const [adjustment, setAdjustment] = useState("0");
  const [marks, setMarks] = useState("");
  useEffect(() => {
    if (!script) return;
    setTicked(script.rubric_selection);
    setAdjustment(String(script.adjustment || 0));
    setMarks(script.marks_awarded === null ? "" : String(script.marks_awarded));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [script?.response_id]);
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT("/api/v1/responses/{response_id}/second-mark", {
          params: { path: { response_id: script!.response_id } },
          body: rubric.length ? { rubric_item_ids: ticked, adjustment: Number(adjustment) || 0 } : { marks: Number(marks), adjustment: 0 },
        }),
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["moderation", assessmentId] });
      const next = scripts.findIndex((s, i) => i > current && !s.second_marked);
      setIndex(next >= 0 ? next : null);
      toast.success("Second mark saved.");
    },
    onError: toast.error,
  });
  if (data.isPending) return <Skeleton className="h-80" />;
  if (data.isError) return <ErrorState error={data.error} onRetry={() => data.refetch()} />;
  if (!item || !script) return <Card><EmptyState title="Nothing to moderate yet" description="Scripts appear here once they've been marked." /></Card>;
  const preview = rubric.length ? rubricMarks(rubric, ticked, item.marks, Number(adjustment) || 0) : Number(marks) || 0;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title={`Q${item.label} · ${fmt(item.marks)} mark${item.marks === 1 ? "" : "s"}`} description={`Script ${script.script} · ${current + 1} of ${scripts.length} in the sample`} />
        <p className="text-sm whitespace-pre-wrap text-slate-800">{item.stem}</p>
        <div className="mt-3 max-h-80 overflow-y-auto rounded-xl border border-slate-200 p-4 text-[15px] whitespace-pre-wrap text-slate-900" aria-label="Student answer">
          {script.text_value}
        </div>
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="ghost" disabled={current === 0} onClick={() => setIndex(current - 1)}>
            Previous
          </Button>
          <Button size="sm" variant="ghost" disabled={current >= scripts.length - 1} onClick={() => setIndex(current + 1)}>
            Next
          </Button>
          {script.second_marked && <Badge tone="teal" className="ml-auto">Your mark: {fmt(script.marks_awarded)}</Badge>}
        </div>
      </Card>
      <Card>
        {rubric.length ? (
          <fieldset>
            <legend className="text-sm font-semibold text-slate-900">Rubric</legend>
            <ul className="mt-2 space-y-1.5">
              {rubric.map((line) => (
                <li key={line.id}>
                  <label className={clsx("flex cursor-pointer items-start gap-2.5 rounded-lg border p-2 text-[13px]", ticked.includes(line.id) ? "border-brand-300 bg-brand-50" : "border-slate-200")}>
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 accent-brand-600"
                      checked={ticked.includes(line.id)}
                      onChange={() => setTicked((t) => (t.includes(line.id) ? t.filter((x) => x !== line.id) : [...t, line.id]))}
                    />
                    <span>
                      {line.label} <span className="text-xs text-slate-500">{line.kind === "criterion" ? `+${line.points}` : line.points ? `−${line.points}` : "mistake"}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <Field label="Adjustment (marks)" htmlFor="second-adjustment" className="mt-2">
              <Input id="second-adjustment" type="number" step={0.5} value={adjustment} onChange={(e) => setAdjustment(e.target.value)} className="w-28" />
            </Field>
          </fieldset>
        ) : (
          <Field label={`Marks (out of ${fmt(item.marks)})`} htmlFor="second-marks">
            <Input id="second-marks" type="number" min={0} max={item.marks} step={0.5} value={marks} onChange={(e) => setMarks(e.target.value)} className="w-28" />
          </Field>
        )}
        <div className="mt-4 flex items-center gap-3">
          <p className="text-2xl font-bold text-slate-900" aria-live="polite">
            {fmt(preview)} <span className="text-sm font-medium text-slate-500">/ {fmt(item.marks)}</span>
          </p>
          <Button className="ml-auto" loading={save.isPending} disabled={!rubric.length && marks.trim() === ""} onClick={() => save.mutate()}>
            Save second mark
          </Button>
        </div>
      </Card>
    </div>
  );
}
