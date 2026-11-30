import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock } from "lucide-react";

import { api, unwrap } from "@/api/client";
import { Badge, useToast } from "@/components/ui";

import { ak, type CourseDetail, type Question, type QuestionStatus } from "./api";
import { DEMAND_LABEL, DIFFICULTY_LABEL, DIFFICULTY_TONE, mss, QUESTION_STATUS, QUESTION_TYPE_LABEL } from "./labels";

/** Lookups from a course detail: topic → title/unit, CO id → code. */
export function courseLookups(course?: CourseDetail) {
  const topics = new Map<string, { title: string; roman: string; unitSeq: number }>();
  for (const u of course?.units ?? []) for (const t of u.topics) topics.set(t.id, { title: t.title, roman: u.roman, unitSeq: u.sequence });
  const cos = new Map((course?.outcomes ?? []).map((o) => [o.id, o.code]));
  return { topics, cos };
}

export function StatusBadge({ status }: { status: QuestionStatus }) {
  const s = QUESTION_STATUS[status];
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}

export function ProfileBadges({
  q,
  lookups,
  showType = true,
  bare = false,
}: {
  q: Pick<Question, "topic_id" | "course_outcome_id" | "difficulty" | "cognitive_demand" | "expected_time_seconds"> &
    Partial<Pick<Question, "bloom_level" | "question_type">>;
  lookups: ReturnType<typeof courseLookups>;
  showType?: boolean;
  /** Render the badges straight into the parent's flex row. */
  bare?: boolean;
}) {
  const topic = lookups.topics.get(q.topic_id);
  return (
    <div className={bare ? "contents" : "flex flex-wrap items-center gap-1.5"}>
      {topic && (
        <Badge tone="slate" className="max-w-full truncate">
          <span className="truncate">
            Unit {topic.roman} · {topic.title}
          </span>
        </Badge>
      )}
      {q.course_outcome_id ? (
        <Badge tone="brand">{lookups.cos.get(q.course_outcome_id) ?? "CO"}</Badge>
      ) : (
        <Badge tone="amber">No CO</Badge>
      )}
      <Badge tone={DIFFICULTY_TONE[q.difficulty]}>{DIFFICULTY_LABEL[q.difficulty]}</Badge>
      <Badge tone={q.cognitive_demand === "application" ? "violet" : "sky"}>{DEMAND_LABEL[q.cognitive_demand]}</Badge>
      {q.bloom_level && <Badge tone="slate">BTL-{q.bloom_level}</Badge>}
      <span className="inline-flex items-center gap-1 text-xs text-slate-500" title="Expected time">
        <Clock className="size-3.5" aria-hidden />
        {mss(q.expected_time_seconds)}
      </span>
      {showType && q.question_type && <span className="text-xs text-slate-500">· {QUESTION_TYPE_LABEL[q.question_type]}</span>}
    </div>
  );
}

const STATUS_TOAST: Record<QuestionStatus, string> = {
  draft: "Moved back to draft.",
  in_review: "Sent for review.",
  approved: "Approved. It can now be used in assessments.",
  retired: "Retired. It won't be offered for new assessments.",
};

/** Change a question's review status and refresh every list that shows it. */
export function useChangeStatus(courseId: string | undefined) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: QuestionStatus; silent?: boolean }) =>
      unwrap(api.POST("/api/v1/questions/{question_id}/status", { params: { path: { question_id: id } }, body: { status } })),
    onSuccess: (q, vars) => {
      qc.setQueryData(ak.question(q.id), q);
      qc.setQueryData<Question[]>(ak.questions(q.course_id), (all) => all?.map((x) => (x.id === q.id ? q : x)));
      void qc.invalidateQueries({ queryKey: ["courses", courseId ?? q.course_id, "readiness"] });
      void qc.invalidateQueries({ queryKey: ["assessment"] });
      if (!vars.silent) toast.success(STATUS_TOAST[q.status]);
    },
    onError: toast.error,
  });
}
