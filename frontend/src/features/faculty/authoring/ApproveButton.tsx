import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";

import { api, unwrap } from "@/api/client";
import { Button, useToast } from "@/components/ui";
import { qk } from "@/lib/queries";

/** Approve an AI-extracted or imported topic / course outcome so it counts towards course readiness. */
export function ApproveButton({ kind, id, courseId, label }: { kind: "topic" | "outcome"; id: string; courseId: string; label: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const approve = useMutation({
    mutationFn: async (): Promise<void> => {
      await (kind === "topic"
        ? unwrap(api.PATCH("/api/v1/topics/{topic_id}", { params: { path: { topic_id: id } }, body: { approved: true } }))
        : unwrap(api.PATCH("/api/v1/outcomes/{outcome_id}", { params: { path: { outcome_id: id } }, body: { approved: true } })));
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.course(courseId) }); // also refreshes readiness
      toast.success(`${label} approved.`);
    },
    onError: toast.error,
  });
  return (
    <Button size="sm" variant="subtle" icon={<Check className="size-3.5" />} loading={approve.isPending} onClick={() => approve.mutate()} aria-label={`Approve ${label}`}>
      Approve
    </Button>
  );
}
