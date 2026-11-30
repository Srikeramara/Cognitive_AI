import { Card, CardHeader, EmptyState } from "@/components/ui";
import { ASSESSMENT_TYPE_LABEL, formatDateTime, hoursMinutes } from "@/lib/format";

import type { AssessmentDetail, CourseDetail, Offering, Question } from "./api";
import { fmtNumber, INSIGHT_POLICY_LABEL } from "./labels";
import { courseLookups, ProfileBadges } from "./QuestionBits";

const yesNo = (v: boolean) => (v ? "Yes" : "No");

export function AssessmentSummary({ a, offering }: { a: AssessmentDetail; offering?: Offering }) {
  const mix = (a.blueprint?.difficulty_mix ?? null) as Record<string, number> | null;
  const minApp = a.blueprint?.min_application_share as number | undefined;
  const rows: [string, string][] = [
    ["Class", offering ? `${offering.course_code} · Section ${offering.section}` : "—"],
    ["Type", ASSESSMENT_TYPE_LABEL[a.assessment_type]],
    ["Duration", hoursMinutes(a.duration_minutes)],
    ["Opens", formatDateTime(a.opens_at)],
    ["Closes", formatDateTime(a.closes_at)],
    ["Attempts", String(a.max_attempts)],
    ["Questions", `${a.items.length} · ${fmtNumber(a.total_marks)} marks`],
    ["Shuffle questions / options", `${yesNo(a.shuffle_items)} / ${yesNo(a.shuffle_options)}`],
    ["Back navigation", yesNo(a.allow_back_navigation)],
    ["Confidence rating", yesNo(a.confidence_rating_enabled)],
    ["Student insights", INSIGHT_POLICY_LABEL[a.insight_release_policy]],
    [
      "Blueprint",
      [
        mix ? `E ${Math.round((mix.easy ?? 0) * 100)}% · M ${Math.round((mix.medium ?? 0) * 100)}% · H ${Math.round((mix.hard ?? 0) * 100)}%` : null,
        minApp !== undefined ? `≥${Math.round(minApp * 100)}% application` : null,
      ]
        .filter(Boolean)
        .join(", ") || "No targets",
    ],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-slate-500">{k}</dt>
          <dd className="font-medium text-slate-900">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ReadOnlyPaper({
  a,
  course,
  bank,
}: {
  a: AssessmentDetail;
  course?: CourseDetail;
  bank?: Question[];
}) {
  const lookups = courseLookups(course);
  const byId = new Map((bank ?? []).map((q) => [q.id, q]));
  return (
    <Card padded={false}>
      <div className="px-5 pt-5">
        <CardHeader title="Question paper" description={`${a.items.length} questions · ${fmtNumber(a.total_marks)} marks`} />
      </div>
      {a.items.length === 0 ? (
        <EmptyState title="No questions in this paper" />
      ) : (
        <ol className="divide-y divide-slate-100 border-t border-slate-100" aria-label="Question paper">
          {a.items.map((it) => {
            const q = byId.get(it.question_id);
            return (
              <li key={it.id} className="flex gap-3 px-5 py-3">
                <span className="w-6 shrink-0 text-sm font-bold text-slate-400">{it.position}</span>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm text-slate-900">{q?.stem ?? it.stem_preview}</p>
                  <div className="mt-1.5">
                    <ProfileBadges q={{ ...it, bloom_level: q?.bloom_level }} lookups={lookups} showType={false} />
                  </div>
                </div>
                <span className="shrink-0 text-sm font-semibold text-slate-700">
                  {fmtNumber(it.marks)} <span className="text-xs font-normal text-slate-500">marks</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
