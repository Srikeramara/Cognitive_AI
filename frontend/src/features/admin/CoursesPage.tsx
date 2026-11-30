import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Layers, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";

import { api, unwrap } from "@/api/client";
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  useToast,
} from "@/components/ui";
import { qk, useCourses, useOfferings } from "@/lib/queries";

import { aqk, SearchBox, refresh } from "./shared";

export default function CoursesPage() {
  const courses = useCourses();
  const offerings = useOfferings();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const rows = (courses.data ?? [])
    .filter((c) => !term || c.code.toLowerCase().includes(term) || c.title.toLowerCase().includes(term))
    .sort((a, b) => a.code.localeCompare(b.code));
  const classCount = (courseId: string) => offerings.data?.filter((o) => o.course_id === courseId).length ?? 0;

  return (
    <>
      <PageHeader
        title="Courses"
        description="The course catalogue. Faculty add units, topics and course outcomes (COs) to the courses they teach."
        actions={
          <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            Create course
          </Button>
        }
      />
      <Card padded={false}>
        <div className="border-b border-slate-100 p-4">
          <SearchBox
            id="course-search"
            label="Search courses"
            value={search}
            onChange={setSearch}
            placeholder="Search by code or title"
            className="w-full sm:max-w-sm"
          />
        </div>
        {courses.error ? (
          <div className="p-4">
            <ErrorState error={courses.error} onRetry={() => courses.refetch()} />
          </div>
        ) : courses.isLoading ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Courses"
            rows={rows}
            rowKey={(c) => c.id}
            empty={
              <EmptyState
                icon={<BookOpen className="size-6" />}
                title={term ? `No courses match “${search.trim()}”` : "No courses yet"}
                description={term ? "Try another code or title." : "Create your first course to start scheduling classes."}
                action={!term && <Button onClick={() => setOpen(true)}>Create course</Button>}
              />
            }
            columns={[
              {
                key: "code",
                header: "Code",
                cell: (c) => <span className="font-mono text-[13px] font-semibold text-slate-900">{c.code}</span>,
              },
              { key: "title", header: "Title", cell: (c) => <span className="font-medium text-slate-800">{c.title}</span> },
              {
                key: "ltpc",
                header: "L-T-P-C",
                cell: (c) => (
                  <span
                    className="font-mono text-[13px] whitespace-nowrap"
                    title="Lecture-Tutorial-Practical hours per week, Credits"
                  >
                    {c.ltpc}
                  </span>
                ),
              },
              {
                key: "sem",
                header: "Semester",
                hideOnMobile: true,
                cell: (c) => (c.semester_number ? `Sem ${c.semester_number}` : <span className="text-slate-400">—</span>),
              },
              {
                key: "classes",
                header: "Classes",
                hideOnMobile: true,
                cell: (c) => {
                  const n = classCount(c.id);
                  return n ? (
                    <Badge tone="teal">
                      {n} class{n === 1 ? "" : "es"}
                    </Badge>
                  ) : (
                    <Badge tone="amber">No classes</Badge>
                  );
                },
              },
              {
                key: "action",
                header: <span className="sr-only">Actions</span>,
                className: "text-right",
                cell: (c) => (
                  <ButtonLink
                    to={`/admin/classes?new=1&course=${c.id}`}
                    size="sm"
                    variant="ghost"
                    icon={<Layers className="size-4" />}
                    aria-label={`Create class for ${c.code}`}
                  >
                    <span className="hidden sm:inline">Create class</span>
                  </ButtonLink>
                ),
              },
            ]}
          />
        )}
      </Card>
      <CourseModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}

interface CourseForm {
  code: string;
  title: string;
  lecture_hours: string;
  tutorial_hours: string;
  practical_hours: string;
  credits: string;
  semester_number: string;
}

const hoursRule = (label: string) => ({
  validate: (v: string) => {
    const n = Number(v);
    return (v !== "" && Number.isInteger(n) && n >= 0 && n <= 10) || `${label}: 0–10 hours`;
  },
});

function CourseModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { register, handleSubmit, reset, watch, setValue, formState } = useForm<CourseForm>();
  const errors = formState.errors;
  const [l, t, p] = watch(["lecture_hours", "tutorial_hours", "practical_hours"]);
  const suggestedCredits = Number(l || 0) + Number(t || 0) + Number(p || 0) / 2;

  useEffect(() => {
    if (open)
      reset({
        code: "",
        title: "",
        lecture_hours: "3",
        tutorial_hours: "0",
        practical_hours: "0",
        credits: "3",
        semester_number: "",
      });
  }, [open, reset]);

  const create = useMutation({
    mutationFn: (v: CourseForm) =>
      unwrap(
        api.POST("/api/v1/courses", {
          body: {
            code: v.code.trim().toUpperCase(),
            title: v.title.trim(),
            lecture_hours: Number(v.lecture_hours),
            tutorial_hours: Number(v.tutorial_hours),
            practical_hours: Number(v.practical_hours),
            credits: Number(v.credits),
            semester_number: v.semester_number ? Number(v.semester_number) : null,
          },
        }),
      ),
    onSuccess: (c) => {
      toast.success(`${c.code} ${c.title} created.`);
      refresh(qc, qk.courses, aqk.overview);
      onClose();
    },
    onError: toast.error,
  });

  const hoursError = errors.lecture_hours?.message ?? errors.tutorial_hours?.message ?? errors.practical_hours?.message;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create course"
      description="You can create classes (sections) for it straight after."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="course-form" loading={create.isPending}>
            Create course
          </Button>
        </>
      }
    >
      <form id="course-form" noValidate onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
          <Field label="Course code" htmlFor="course-code" required error={errors.code?.message}>
            <Input
              id="course-code"
              placeholder="CS1201"
              aria-invalid={!!errors.code}
              {...register("code", { validate: (v) => (v.trim().length >= 2 && v.trim().length <= 16) || "2–16 characters" })}
            />
          </Field>
          <Field label="Course title" htmlFor="course-title" required error={errors.title?.message}>
            <Input
              id="course-title"
              placeholder="Data Structures"
              aria-invalid={!!errors.title}
              {...register("title", { validate: (v) => v.trim().length >= 2 || "Enter the course title" })}
            />
          </Field>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-semibold text-slate-700">Hours per week and credits (L-T-P-C)</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Lecture (L)" htmlFor="course-l">
              <Input
                id="course-l"
                type="number"
                min={0}
                max={10}
                inputMode="numeric"
                aria-invalid={!!errors.lecture_hours}
                {...register("lecture_hours", hoursRule("Lecture"))}
              />
            </Field>
            <Field label="Tutorial (T)" htmlFor="course-t">
              <Input
                id="course-t"
                type="number"
                min={0}
                max={10}
                inputMode="numeric"
                aria-invalid={!!errors.tutorial_hours}
                {...register("tutorial_hours", hoursRule("Tutorial"))}
              />
            </Field>
            <Field label="Practical (P)" htmlFor="course-p">
              <Input
                id="course-p"
                type="number"
                min={0}
                max={10}
                inputMode="numeric"
                aria-invalid={!!errors.practical_hours}
                {...register("practical_hours", hoursRule("Practical"))}
              />
            </Field>
            <Field label="Credits (C)" htmlFor="course-c" error={errors.credits?.message}>
              <Input
                id="course-c"
                type="number"
                min={0}
                max={20}
                step={0.5}
                aria-invalid={!!errors.credits}
                {...register("credits", {
                  validate: (v) => (v !== "" && Number(v) >= 0 && Number(v) <= 20) || "0–20",
                })}
              />
            </Field>
          </div>
          {hoursError ? (
            <p className="mt-1.5 text-xs font-medium text-red-600" role="alert">
              {hoursError}
            </p>
          ) : (
            <p className="mt-1.5 text-xs text-slate-500">
              Usually C = L + T + P/2.{" "}
              {Number.isFinite(suggestedCredits) && (
                <button
                  type="button"
                  className="font-semibold text-brand-700 hover:underline"
                  onClick={() => setValue("credits", String(suggestedCredits))}
                >
                  Use {suggestedCredits} credits
                </button>
              )}
            </p>
          )}
        </fieldset>
        <Field label="Semester" htmlFor="course-sem" hint="The semester in which it is usually taught (optional).">
          <Select id="course-sem" {...register("semester_number")}>
            <option value="">Not set</option>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                Semester {i + 1}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Modal>
  );
}
