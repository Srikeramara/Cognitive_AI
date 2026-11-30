import { ClipboardList } from "lucide-react";
import { useState } from "react";

import { Card, EmptyState, ErrorState, PageHeader, Skeleton, Tabs } from "@/components/ui";
import { AssessmentCard } from "./AssessmentCard";
import { groupAssessments, useMyAssessments } from "./hooks";

type Tab = "open" | "upcoming" | "done";

export default function AssessmentsPage() {
  const mine = useMyAssessments();
  const groups = mine.data ? groupAssessments(mine.data) : null;
  const openList = groups ? [...groups.inProgress, ...groups.open] : [];
  const [tab, setTab] = useState<Tab>("open");
  const list = tab === "open" ? openList : tab === "upcoming" ? (groups?.upcoming ?? []) : (groups?.done ?? []);
  const empty = {
    open: ["Nothing open right now", "When your faculty opens a test, it appears here."],
    upcoming: ["No upcoming tests", "Scheduled tests will show their opening time here."],
    done: ["No completed tests yet", "Tests you've submitted appear here with their results."],
  }[tab];

  return (
    <>
      <PageHeader title="Tests" description="Unit tests, quizzes and exams for your classes." />
      {mine.isError && <ErrorState error={mine.error} onRetry={() => mine.refetch()} />}
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "open", label: "Open now", count: openList.length },
          { value: "upcoming", label: "Upcoming", count: groups?.upcoming.length ?? 0 },
          { value: "done", label: "Completed", count: groups?.done.length ?? 0 },
        ]}
      />
      {!groups ? (
        <div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-40" /><Skeleton className="h-40" /></div>
      ) : list.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {list.map((a) => (
            <AssessmentCard key={a.assessment_id} a={a} />
          ))}
        </div>
      ) : (
        <Card><EmptyState icon={<ClipboardList className="size-6" />} title={empty[0]} description={empty[1]} /></Card>
      )}
    </>
  );
}
