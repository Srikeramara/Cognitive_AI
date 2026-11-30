import { useMutation, useQueryClient } from "@tanstack/react-query";
import { GitBranch, Layers, Link2, Plus } from "lucide-react";
import { useCallback, useState } from "react";
import { useForm } from "react-hook-form";

import { api, ApiError, unwrap } from "@/api/client";
import {
  Badge,
  Button,
  Callout,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  useToast,
} from "@/components/ui";
import { ROMAN } from "@/lib/format";
import { qk } from "@/lib/queries";

import type { CourseDetail, Topic, Unit } from "./api";
import { ApproveButton } from "./ApproveButton";

export function SyllabusTab({ course }: { course: CourseDetail }) {
  const [addUnit, setAddUnit] = useState(false);
  const [topicFor, setTopicFor] = useState<Unit | null>(null);
  const [prereqFor, setPrereqFor] = useState<Topic | null>(null);
  // Stable close handlers: the shared Modal refocuses its first field whenever onClose changes.
  const closeUnit = useCallback(() => setAddUnit(false), []);
  const closeTopic = useCallback(() => setTopicFor(null), []);
  const closePrereq = useCallback(() => setPrereqFor(null), []);
  const coCode = new Map(course.outcomes.map((o) => [o.id, o.code]));
  const topicById = new Map(course.units.flatMap((u) => u.topics.map((t) => [t.id, { ...t, unit: u }] as const)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          Units and topics drive the coverage check and topic-wise analysis. Prerequisites build the learning path.
        </p>
        <Button onClick={() => setAddUnit(true)} icon={<Plus className="size-4" />}>
          Add unit
        </Button>
      </div>

      {course.units.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Layers className="size-6" />}
            title="No units yet"
            description="Start with Unit I from your syllabus. You can add topics to it next."
            action={
              <Button onClick={() => setAddUnit(true)} icon={<Plus className="size-4" />}>
                Add Unit I
              </Button>
            }
          />
        </Card>
      ) : (
        course.units.map((u) => (
          <Card key={u.id} padded={false} aria-label={`Unit ${u.roman}`} role="region">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-9 min-w-9 place-items-center rounded-xl bg-brand-50 px-2 text-sm font-bold text-brand-700">
                  {u.roman}
                </span>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-semibold text-slate-900">
                    Unit {u.roman} · {u.title}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {u.topics.length} topic{u.topics.length === 1 ? "" : "s"}
                    {u.planned_hours ? ` · ${u.planned_hours} hours planned` : ""}
                  </p>
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setTopicFor(u)} icon={<Plus className="size-4" />}>
                Add topic
                <span className="sr-only"> to Unit {u.roman}</span>
              </Button>
            </div>
            {u.topics.length === 0 ? (
              <p className="px-5 py-4 text-sm text-slate-500">No topics yet. Add the first topic of this unit.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {u.topics.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 px-5 py-3">
                    <span className="mt-0.5 w-9 shrink-0 text-xs font-semibold text-slate-400">
                      {u.sequence}.{t.sequence}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900">{t.title}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {t.course_outcome_ids.length ? (
                          t.course_outcome_ids.map((id) => (
                            <Badge key={id} tone="brand">
                              {coCode.get(id) ?? "CO"}
                            </Badge>
                          ))
                        ) : (
                          <Badge tone="amber">No CO linked</Badge>
                        )}
                        {!t.approved && (
                          <>
                            <Badge tone="amber">Awaiting approval</Badge>
                            <ApproveButton kind="topic" id={t.id} courseId={course.id} label={t.title} />
                          </>
                        )}
                        {t.prerequisite_topic_ids.map((pid) => (
                          <span key={pid} className="inline-flex items-center gap-1 text-xs text-slate-500">
                            <GitBranch className="size-3.5" aria-hidden />
                            Needs {topicById.get(pid)?.title ?? "another topic"}
                          </span>
                        ))}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setPrereqFor(t)}
                      icon={<Link2 className="size-4" />}
                      aria-label={`Add prerequisite for ${t.title}`}
                    >
                      Prerequisite
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))
      )}

      {addUnit && <AddUnitModal course={course} onClose={closeUnit} />}
      {topicFor && <AddTopicModal course={course} unit={topicFor} onClose={closeTopic} />}
      {prereqFor && <PrerequisiteModal course={course} topic={prereqFor} onClose={closePrereq} />}
    </div>
  );
}

function useInvalidateCourse(courseId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: qk.course(courseId) });
}

interface UnitForm {
  sequence: number;
  title: string;
  planned_hours: string;
}

function AddUnitModal({ course, onClose }: { course: CourseDetail; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateCourse(course.id);
  const nextSeq = Math.max(0, ...course.units.map((u) => u.sequence)) + 1;
  const { register, handleSubmit, watch, formState } = useForm<UnitForm>({
    defaultValues: { sequence: nextSeq, title: "", planned_hours: "" },
  });
  const seq = Number(watch("sequence"));
  const save = useMutation({
    mutationFn: (v: UnitForm) =>
      unwrap(
        api.POST("/api/v1/courses/{course_id}/units", {
          params: { path: { course_id: course.id } },
          body: {
            sequence: Number(v.sequence),
            title: v.title.trim(),
            planned_hours: v.planned_hours ? Number(v.planned_hours) : null,
          },
        }),
      ),
    onSuccess: async (u) => {
      await invalidate();
      toast.success(`Unit ${u.roman} added.`);
      onClose();
    },
    onError: toast.error,
  });
  const taken = new Set(course.units.map((u) => u.sequence));
  return (
    <Modal
      open
      onClose={onClose}
      title="Add a unit"
      description="Units are numbered with Roman numerals, as in your syllabus."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-unit" loading={save.isPending}>
            Add unit
          </Button>
        </>
      }
    >
      <form id="add-unit" className="grid gap-4 sm:grid-cols-[8rem_1fr]" onSubmit={handleSubmit((v) => save.mutate(v))} noValidate>
        <Field
          label="Unit number"
          htmlFor="unit-seq"
          hint={seq >= 1 && seq <= 20 ? `Unit ${ROMAN[seq] ?? seq}` : undefined}
          error={formState.errors.sequence?.message}
        >
          <Input
            id="unit-seq"
            type="number"
            min={1}
            max={20}
            {...register("sequence", {
              required: "Required",
              min: { value: 1, message: "1 to 20" },
              max: { value: 20, message: "1 to 20" },
              validate: (v) => !taken.has(Number(v)) || `Unit ${ROMAN[Number(v)] ?? v} already exists`,
            })}
          />
        </Field>
        <Field label="Unit title" htmlFor="unit-title" error={formState.errors.title?.message}>
          <Input
            id="unit-title"
            placeholder="e.g. Electrochemistry"
            {...register("title", {
              validate: (v) => v.trim().length >= 2 || "Enter a title of at least 2 characters",
            })}
          />
        </Field>
        <Field label="Planned hours" htmlFor="unit-hours" hint="Optional" error={formState.errors.planned_hours?.message} className="sm:col-span-2 sm:max-w-40">
          <Input
            id="unit-hours"
            type="number"
            min={0}
            max={200}
            {...register("planned_hours", {
              validate: (v) => v === "" || (Number(v) >= 0 && Number(v) <= 200) || "0 to 200",
            })}
          />
        </Field>
      </form>
    </Modal>
  );
}

interface TopicForm {
  title: string;
  sequence: number;
  cos: string[];
}

function AddTopicModal({ course, unit, onClose }: { course: CourseDetail; unit: Unit; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateCourse(course.id);
  const nextSeq = Math.max(0, ...unit.topics.map((t) => t.sequence)) + 1;
  const { register, handleSubmit, formState } = useForm<TopicForm>({
    defaultValues: { title: "", sequence: nextSeq, cos: [] },
  });
  const save = useMutation({
    mutationFn: (v: TopicForm) =>
      unwrap(
        api.POST("/api/v1/units/{unit_id}/topics", {
          params: { path: { unit_id: unit.id } },
          body: { title: v.title.trim(), sequence: Number(v.sequence), course_outcome_ids: v.cos, approved: true },
        }),
      ),
    onSuccess: async (t) => {
      await invalidate();
      toast.success(`Topic "${t.title}" added to Unit ${unit.roman}.`);
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Add a topic to Unit ${unit.roman}`}
      description={unit.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-topic" loading={save.isPending}>
            Add topic
          </Button>
        </>
      }
    >
      <form id="add-topic" className="space-y-4" onSubmit={handleSubmit((v) => save.mutate(v))} noValidate>
        <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
          <Field label="Topic title" htmlFor="topic-title" error={formState.errors.title?.message}>
            <Input
              id="topic-title"
              placeholder="e.g. Nernst equation"
              {...register("title", { validate: (v) => v.trim().length >= 2 || "Enter a title of at least 2 characters" })}
            />
          </Field>
          <Field label="Order" htmlFor="topic-seq" error={formState.errors.sequence?.message}>
            <Input
              id="topic-seq"
              type="number"
              min={1}
              max={100}
              {...register("sequence", { required: "Required", min: { value: 1, message: "1–100" }, max: { value: 100, message: "1–100" } })}
            />
          </Field>
        </div>
        <fieldset>
          <legend className="text-[13px] font-semibold text-slate-700">Linked course outcomes</legend>
          <p className="text-xs text-slate-500">Questions on this topic will count towards these COs.</p>
          {course.outcomes.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No COs yet. Add them on the Outcomes tab, then link them here.</p>
          ) : (
            <div className="mt-2 grid gap-2">
              {course.outcomes.map((o) => (
                <label key={o.id} className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-2.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" value={o.id} className="mt-0.5 size-4 accent-brand-600" {...register("cos")} />
                  <span>
                    <span className="font-semibold text-slate-900">{o.code}</span>{" "}
                    <span className="text-slate-600">{o.statement}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}

function PrerequisiteModal({ course, topic, onClose }: { course: CourseDetail; topic: Topic; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateCourse(course.id);
  const [prereq, setPrereq] = useState("");
  const [error, setError] = useState<string | null>(null);
  const topicTitle = new Map(course.units.flatMap((u) => u.topics.map((t) => [t.id, t.title])));
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST("/api/v1/topics/{topic_id}/prerequisites", {
          params: { path: { topic_id: topic.id } },
          body: { prerequisite_topic_id: prereq },
        }),
      ),
    onSuccess: async () => {
      await invalidate();
      toast.success(`${topicTitle.get(prereq)} is now a prerequisite of ${topic.title}.`);
      onClose();
    },
    onError: (e) => {
      const msg = e instanceof ApiError ? e.friendly : "Couldn't link the topics.";
      setError(msg);
    },
  });
  const isCycle = error?.toLowerCase().includes("cycle");
  return (
    <Modal
      open
      onClose={onClose}
      title="Add a prerequisite"
      description={`What should students know before "${topic.title}"?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => (prereq ? save.mutate() : setError("Choose a topic first."))}
            loading={save.isPending}
          >
            Link prerequisite
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Prerequisite topic" htmlFor="prereq-topic">
          <Select
            id="prereq-topic"
            value={prereq}
            onChange={(e) => {
              setPrereq(e.target.value);
              setError(null);
            }}
          >
            <option value="">Choose a topic…</option>
            {course.units.map((u) => (
              <optgroup key={u.id} label={`Unit ${u.roman} · ${u.title}`}>
                {u.topics
                  .filter((t) => t.id !== topic.id && !topic.prerequisite_topic_ids.includes(t.id))
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        {error && (
          <div role="alert">
            <Callout tone="rose" title={isCycle ? "That would create a loop" : "Couldn't link these topics"}>
              {isCycle ? (
                <>
                  "{topic.title}" is already (directly or through other topics) a prerequisite of "
                  {topicTitle.get(prereq)}". A learning path can't loop back on itself. Choose a topic that is taught
                  earlier.
                </>
              ) : (
                error
              )}
            </Callout>
          </div>
        )}
        {topic.prerequisite_topic_ids.length > 0 && (
          <p className="text-xs text-slate-500">
            Already required: {topic.prerequisite_topic_ids.map((id) => topicTitle.get(id)).join(", ")}
          </p>
        )}
      </div>
    </Modal>
  );
}
