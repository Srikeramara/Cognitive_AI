import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { FileText, UploadCloud } from "lucide-react";
import { useRef, useState } from "react";

import { api, ApiError, unwrap } from "@/api/client";
import { Badge, Card, CardHeader, EmptyState, ErrorState, Spinner, useToast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { qk } from "@/lib/queries";

import { useMaterials, type CourseDetail } from "./api";
import { bytes } from "./labels";

const TYPES: Record<string, { mime: string; label: string }> = {
  pdf: { mime: "application/pdf", label: "PDF" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "DOCX" },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", label: "PPTX" },
  txt: { mime: "text/plain", label: "TXT" },
  md: { mime: "text/markdown", label: "Markdown" },
};
const LABEL_FOR_MIME = Object.fromEntries(Object.values(TYPES).map((t) => [t.mime, t.label]));
const MAX_MB = 25;

/** Check the file on the client, then send it as multipart form data. */
async function uploadMaterial(courseId: string, file: File) {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const type = TYPES[ext];
  if (!type) throw new ApiError(422, `${file.name}: upload a PDF, DOCX, PPTX, TXT or Markdown file.`);
  if (file.size === 0) throw new ApiError(422, `${file.name} is empty.`);
  if (file.size > MAX_MB * 1024 * 1024) throw new ApiError(422, `${file.name} is larger than ${MAX_MB} MB.`);
  // Browsers often send .md as "" or application/octet-stream; set the type from the extension.
  const typed = new File([file], file.name, { type: type.mime });
  return unwrap(
    api.POST("/api/v1/courses/{course_id}/materials", {
      params: { path: { course_id: courseId } },
      body: { file: typed as unknown as string },
      bodySerializer: (b) => {
        const form = new FormData();
        form.append("file", b.file as unknown as File);
        return form;
      },
    }),
  );
}

export function MaterialsTab({ course }: { course: CourseDetail }) {
  const toast = useToast();
  const qc = useQueryClient();
  const materials = useMaterials(course.id);
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      const done: string[] = [];
      for (const f of files) done.push((await uploadMaterial(course.id, f)).original_filename);
      return done;
    },
    onSuccess: async (names) => {
      await qc.invalidateQueries({ queryKey: qk.course(course.id) });
      toast.success(names.length === 1 ? `Uploaded ${names[0]}.` : `Uploaded ${names.length} files.`);
    },
    onError: async (e) => {
      await qc.invalidateQueries({ queryKey: qk.course(course.id) });
      toast.error(e);
    },
    onSettled: () => {
      if (input.current) input.current.value = "";
    },
  });

  const pick = (list: FileList | null) => {
    if (list?.length) upload.mutate([...list]);
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader
          title="Upload course material"
          description="Syllabus copy, lecture notes or slides. Stored privately for this course; later used to suggest topics and questions."
        />
        <label
          htmlFor="material-file"
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            pick(e.dataTransfer.files);
          }}
          className={clsx(
            "flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition-colors",
            dragging ? "border-brand-400 bg-brand-50" : "border-slate-200 hover:border-brand-300 hover:bg-slate-50",
          )}
        >
          {upload.isPending ? (
            <Spinner label="Uploading…" className="py-0" />
          ) : (
            <>
              <UploadCloud className="size-8 text-brand-500" aria-hidden />
              <span className="mt-2 text-sm font-semibold text-slate-900">Choose files or drop them here</span>
              <span className="mt-1 text-xs text-slate-500">PDF, DOCX, PPTX, TXT or Markdown · up to {MAX_MB} MB each</span>
            </>
          )}
          <input
            ref={input}
            id="material-file"
            type="file"
            multiple
            accept=".pdf,.docx,.pptx,.txt,.md"
            className="sr-only"
            aria-label="Upload course material"
            onChange={(e) => pick(e.target.files)}
            disabled={upload.isPending}
          />
        </label>
      </Card>

      <Card padded={false}>
        <div className="px-5 pt-5">
          <CardHeader title="Uploaded files" description={materials.data ? `${materials.data.length} file(s)` : undefined} />
        </div>
        {materials.error ? (
          <div className="px-5 pb-5">
            <ErrorState error={materials.error} onRetry={() => void materials.refetch()} />
          </div>
        ) : materials.isLoading ? (
          <Spinner />
        ) : !materials.data?.length ? (
          <EmptyState
            icon={<FileText className="size-6" />}
            title="No material yet"
            description="Upload your syllabus or notes so they're in one place for this course."
          />
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100" aria-label="Uploaded files">
            {materials.data.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-5 py-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-500">
                  <FileText className="size-4.5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900">{m.original_filename}</p>
                  <p className="text-xs text-slate-500">
                    {LABEL_FOR_MIME[m.media_type] ?? m.media_type} · {bytes(m.size_bytes)} · {formatDateTime(m.created_at)}
                  </p>
                </div>
                <Badge tone={m.status === "failed" ? "rose" : m.status === "processed" ? "teal" : "slate"}>
                  {m.status === "uploaded" ? "Uploaded" : m.status === "processed" ? "Processed" : "Failed"}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
