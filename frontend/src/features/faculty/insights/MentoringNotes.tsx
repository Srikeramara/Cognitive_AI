import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, NotebookPen } from "lucide-react";
import { useForm } from "react-hook-form";

import { api, unwrap } from "@/api/client";
import { Button, Card, CardHeader, ErrorState, Field, Skeleton, Textarea, useToast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";

import { iqk } from "./api";

export function MentoringNotes({
  studentId,
  offeringId,
  studentName,
  className,
}: {
  studentId: string;
  offeringId?: string;
  studentName: string;
  className?: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const notes = useQuery({
    queryKey: iqk.notes(studentId),
    queryFn: () =>
      unwrap(api.GET("/api/v1/students/{student_id}/mentoring-notes", { params: { path: { student_id: studentId } } })),
  });
  const { register, handleSubmit, reset, formState } = useForm<{ body: string }>({ defaultValues: { body: "" } });
  const add = useMutation({
    mutationFn: (body: string) =>
      unwrap(
        api.POST("/api/v1/students/{student_id}/mentoring-notes", {
          params: { path: { student_id: studentId } },
          body: { body, offering_id: offeringId ?? null },
        }),
      ),
    onSuccess: async () => {
      toast.success("Note saved. Only you can see it.");
      reset({ body: "" });
      await qc.invalidateQueries({ queryKey: iqk.notes(studentId) });
    },
    onError: toast.error,
  });

  return (
    <Card className={className}>
      <CardHeader
        title="Mentoring notes"
        description={
          <span className="inline-flex items-center gap-1">
            <Lock className="size-3.5" aria-hidden /> Private to you. Never shown to {studentName} or used for analysis.
          </span>
        }
      />
      <form onSubmit={handleSubmit((v) => add.mutate(v.body.trim()))} noValidate className="space-y-3">
        <Field label="New note" htmlFor="mentoring-note" error={formState.errors.body?.message}>
          <Textarea
            id="mentoring-note"
            rows={3}
            placeholder="What you discussed, what you agreed to try, and when to check in again."
            aria-invalid={!!formState.errors.body}
            {...register("body", {
              validate: (v) => v.trim().length > 0 || "Write something before saving.",
              maxLength: { value: 5000, message: "Keep notes under 5,000 characters." },
            })}
          />
        </Field>
        <Button type="submit" size="sm" loading={add.isPending} icon={<NotebookPen className="size-4" />}>
          Save note
        </Button>
      </form>
      <div className="mt-5 border-t border-slate-100 pt-4">
        {notes.isLoading ? (
          <Skeleton className="h-16" />
        ) : notes.error ? (
          <ErrorState error={notes.error} onRetry={() => notes.refetch()} />
        ) : notes.data?.length ? (
          <ul className="space-y-3" aria-label="Saved notes">
            {notes.data.map((n) => (
              <li key={n.id} className="rounded-xl bg-slate-50 px-3.5 py-2.5">
                <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{formatDateTime(n.created_at)}</p>
                <p className="mt-1 text-sm whitespace-pre-wrap text-slate-800">{n.body}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No notes yet. Notes help you follow up after a mentoring conversation.</p>
        )}
      </div>
    </Card>
  );
}
