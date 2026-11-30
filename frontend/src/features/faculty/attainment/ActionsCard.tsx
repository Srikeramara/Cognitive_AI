/**
 * "Action taken": what the faculty saw in the results and what they did about it. Evaluators call this
 * closing the loop, and ask for it course by course. Each entry names the outcome, the observation and the
 * action, and is either planned or done (with the date).
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { api, unwrap, type Schemas } from "@/api/client";
import { Badge, Button, Card, CardHeader, ConfirmDialog, Field, Modal, Select, Textarea, useToast } from "@/components/ui";
import { formatDate } from "@/lib/format";

import { attainmentKey, level, type ActionRow, type CourseAttainment } from "./api";

type ActionIn = Schemas["ActionIn"];
type Draft = { id?: string; outcome_id: string; observation: string; action: string; status: ActionIn["status"] };

/** A first draft from what the tests showed, for the faculty to edit: never saved as is without them. */
function draftFor(report: CourseAttainment, outcomeId: string): Draft {
  const o = report.outcomes.find((x) => x.outcome_id === outcomeId);
  const top = o?.evidence[0];
  const observation = o
    ? top
      ? `${o.code} is at level ${level(o.final)} against a target of ${level(o.target)}. ${top.students} students shared one mistake in ${top.assessment_code}: ${top.finding}.`
      : o.final != null
        ? `${o.code} is at level ${level(o.final)} against a target of ${level(o.target)}.`
        : ""
    : "";
  return { outcome_id: outcomeId, observation, action: top?.suggestion ?? "", status: "planned" };
}

export function ActionsCard({ offeringId, report }: { offeringId: string; report: CourseAttainment }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<ActionRow | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: attainmentKey(offeringId) });
  const firstGap = report.outcomes.find((o) => o.met === false)?.outcome_id ?? "";

  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body: ActionIn = { outcome_id: d.outcome_id || null, observation: d.observation.trim(), action: d.action.trim(), status: d.status };
      return unwrap(
        d.id
          ? api.PUT("/api/v1/attainment-actions/{action_id}", { params: { path: { action_id: d.id } }, body })
          : api.POST("/api/v1/offerings/{offering_id}/attainment-actions", { params: { path: { offering_id: offeringId } }, body }),
      );
    },
    onSuccess: (saved) => {
      void refresh();
      setDraft(null);
      toast.success(saved.status === "done" ? "Recorded as done." : "Action recorded as planned.");
    },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/api/v1/attainment-actions/{action_id}", { params: { path: { action_id: id } } })),
    onSuccess: () => {
      void refresh();
      setRemoving(null);
      toast.success("Removed.");
    },
    onError: toast.error,
  });
  const valid = !!draft && draft.observation.trim().length >= 5 && draft.action.trim().length >= 5;
  /** Picking another outcome redrafts the text, unless the faculty has already written their own. */
  const changeOutcome = (outcomeId: string) => {
    if (!draft) return;
    const untouched = !draft.id && draft.observation === draftFor(report, draft.outcome_id).observation;
    setDraft(untouched ? { ...draftFor(report, outcomeId), status: draft.status } : { ...draft, outcome_id: outcomeId });
  };

  return (
    <Card>
      <CardHeader
        title="Actions taken"
        description="What you saw and what you did about it. This list goes into the course file."
        action={
          <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setDraft(draftFor(report, firstGap))}>
            Record an action
          </Button>
        }
      />
      {report.actions.length ? (
        <ul className="divide-y divide-slate-100" aria-label="Actions taken">
          {report.actions.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 text-[13px]">
                <p className="flex flex-wrap items-center gap-2">
                  <Badge tone="brand">{a.outcome_code ?? "Whole course"}</Badge>
                  <Badge tone={a.status === "done" ? "green" : "amber"}>{a.status === "done" ? `Done${a.done_on ? ` · ${formatDate(a.done_on)}` : ""}` : "Planned"}</Badge>
                  {a.author_name && <span className="text-xs text-slate-500">{a.author_name}</span>}
                </p>
                <p className="mt-1.5 text-slate-600">
                  <span className="font-medium text-slate-800">Seen:</span> {a.observation}
                </p>
                <p className="mt-0.5 text-slate-600">
                  <span className="font-medium text-slate-800">Action:</span> {a.action}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                {a.status === "planned" && (
                  <Button
                    size="sm"
                    variant="subtle"
                    icon={<Check className="size-4" />}
                    loading={save.isPending && save.variables?.id === a.id}
                    onClick={() => save.mutate({ id: a.id, outcome_id: a.outcome_id ?? "", observation: a.observation, action: a.action, status: "done" })}
                  >
                    Mark done
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Edit the action for ${a.outcome_code ?? "the course"}`}
                  icon={<Pencil className="size-4" />}
                  onClick={() => setDraft({ id: a.id, outcome_id: a.outcome_id ?? "", observation: a.observation, action: a.action, status: a.status })}
                />
                <Button size="sm" variant="ghost" aria-label={`Remove the action for ${a.outcome_code ?? "the course"}`} icon={<Trash2 className="size-4" />} onClick={() => setRemoving(a)} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">
          Nothing recorded yet. After a test shows a gap, note what you did (a re-teach session, extra problems, a changed example) so the
          improvement can be traced.
        </p>
      )}

      {draft && (
        <Modal
          open
          onClose={() => setDraft(null)}
          size="lg"
          title={draft.id ? "Edit the action" : "Record an action"}
          description="Two or three plain sentences are enough: what the results showed, and what you did or will do."
          footer={
            <>
              <Button variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button loading={save.isPending} disabled={!valid} onClick={() => draft && save.mutate(draft)}>
                Save
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Field label="Course outcome" htmlFor="action-co">
              <Select
                id="action-co"
                value={draft.outcome_id}
                onChange={(e) => changeOutcome(e.target.value)}
              >
                <option value="">The whole course</option>
                {report.outcomes.map((o) => (
                  <option key={o.outcome_id} value={o.outcome_id}>
                    {o.code}: {o.statement.slice(0, 70)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="What the results showed" htmlFor="action-seen" required>
              <Textarea id="action-seen" rows={3} maxLength={1000} value={draft.observation} onChange={(e) => setDraft({ ...draft, observation: e.target.value })} />
            </Field>
            <Field label="What you did, or will do" htmlFor="action-done" required hint="Started from the test analysis's suggestion when there is one. Change it to what actually happened.">
              <Textarea id="action-done" rows={3} maxLength={1000} value={draft.action} onChange={(e) => setDraft({ ...draft, action: e.target.value })} />
            </Field>
            <Field label="Status" htmlFor="action-status" className="max-w-[14rem]">
              <Select id="action-status" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as Draft["status"] })}>
                <option value="planned">Planned</option>
                <option value="done">Done</option>
              </Select>
            </Field>
          </div>
        </Modal>
      )}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
        title="Remove this action?"
        message="It will no longer appear in the course file."
        confirmLabel="Remove"
        tone="danger"
        loading={remove.isPending}
      />
    </Card>
  );
}
