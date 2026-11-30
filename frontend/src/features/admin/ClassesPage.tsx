import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Layers, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { api, unwrap } from "@/api/client";
import {
  Badge,
  Button,
  ButtonLink,
  Callout,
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

import { aqk, useFaculty, useProgrammes, useTerms, refresh } from "./shared";

export default function ClassesPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const offerings = useOfferings();
  const terms = useTerms();
  const [termId, setTermId] = useState("");
  const [open, setOpen] = useState(params.get("new") === "1");
  const rows = (offerings.data ?? []).filter((o) => !termId || o.term_id === termId);

  const close = () => {
    setOpen(false);
    if (params.has("new") || params.has("course")) setParams({}, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Classes & enrolment"
        description="A class is a course taught to one section in a term. Open a class to see its roster and enrol students."
        actions={
          <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            Create class
          </Button>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
          <label htmlFor="class-term" className="text-[13px] font-semibold text-slate-700">
            Term
          </label>
          <div className="w-full sm:w-72">
            <Select id="class-term" value={termId} onChange={(e) => setTermId(e.target.value)}>
              <option value="">All terms</option>
              {terms.data?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </div>
        </div>
        {offerings.error ? (
          <div className="p-4">
            <ErrorState error={offerings.error} onRetry={() => offerings.refetch()} />
          </div>
        ) : offerings.isLoading ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Classes"
            rows={rows}
            rowKey={(o) => o.id}
            onRowClick={(o) => navigate(`/admin/classes/${o.id}`)}
            empty={
              <EmptyState
                icon={<Layers className="size-6" />}
                title={termId ? "No classes in this term" : "No classes yet"}
                description="Create a class for a course, term and section, and assign a faculty member."
                action={<Button onClick={() => setOpen(true)}>Create class</Button>}
              />
            }
            columns={[
              {
                key: "course",
                header: "Course",
                cell: (o) => (
                  <Link to={`/admin/classes/${o.id}`} className="block min-w-0" onClick={(e) => e.stopPropagation()}>
                    <span className="font-mono text-[13px] font-semibold text-slate-900">{o.course_code}</span>
                    <span className="block text-[13px] text-slate-500">{o.course_title}</span>
                  </Link>
                ),
              },
              {
                key: "term",
                header: "Term",
                hideOnMobile: true,
                cell: (o) => <span className="text-slate-700">{o.term_name}</span>,
              },
              { key: "section", header: "Section", cell: (o) => <Badge tone="brand">Sec {o.section}</Badge> },
              { key: "faculty", header: "Faculty", hideOnMobile: true, cell: (o) => o.faculty_name },
              {
                key: "students",
                header: "Students",
                cell: (o) =>
                  o.student_count ? (
                    <span className="font-semibold text-slate-900">{o.student_count}</span>
                  ) : (
                    <Badge tone="amber">None enrolled</Badge>
                  ),
              },
              {
                key: "go",
                header: <span className="sr-only">Open</span>,
                className: "w-8",
                cell: () => <ChevronRight className="size-4 text-slate-400" aria-hidden />,
              },
            ]}
          />
        )}
      </Card>
      <CreateClassModal open={open} onClose={close} courseId={params.get("course") ?? undefined} />
    </>
  );
}

interface ClassForm {
  course_id: string;
  term_id: string;
  section: string;
  faculty_id: string;
  programme_id: string;
}

function CreateClassModal({ open, onClose, courseId }: { open: boolean; onClose: () => void; courseId?: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const courses = useCourses();
  const terms = useTerms();
  const faculty = useFaculty();
  const programmes = useProgrammes();
  const { register, handleSubmit, reset, formState } = useForm<ClassForm>();
  const errors = formState.errors;

  const latestTerm = [...(terms.data ?? [])].sort((a, b) => b.starts_on.localeCompare(a.starts_on))[0];
  const ready = !!courses.data && !!terms.data && !!faculty.data && !!programmes.data;
  useEffect(() => {
    if (open && ready)
      reset({
        course_id: courseId ?? "",
        term_id: latestTerm?.id ?? "",
        section: "",
        faculty_id: "",
        programme_id: programmes.data?.length === 1 ? programmes.data[0].id : "",
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ready, courseId]);

  const create = useMutation({
    mutationFn: (v: ClassForm) =>
      unwrap(
        api.POST("/api/v1/offerings", {
          body: {
            course_id: v.course_id,
            term_id: v.term_id,
            faculty_id: v.faculty_id,
            section: v.section.trim().toUpperCase(),
            programme_id: v.programme_id || null,
          },
        }),
      ),
    onSuccess: (o) => {
      toast.success(`${o.course_code} section ${o.section} created. Now enrol students.`);
      refresh(qc, qk.offerings, aqk.overview);
      onClose();
      navigate(`/admin/classes/${o.id}`);
    },
    onError: toast.error,
  });

  const missing = ready && (!courses.data!.length || !terms.data!.length || !faculty.data!.length);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create class"
      description="Students are enrolled after the class is created."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="class-form" loading={create.isPending} disabled={!ready || !!missing}>
            Create class
          </Button>
        </>
      }
    >
      {!ready ? (
        <Spinner />
      ) : missing ? (
        <Callout tone="amber" title="A few things are needed first">
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {!courses.data!.length && (
              <li>
                <Link className="font-semibold underline" to="/admin/courses">
                  Create a course
                </Link>
              </li>
            )}
            {!terms.data!.length && (
              <li>
                <Link className="font-semibold underline" to="/admin/academics">
                  Create an academic term
                </Link>
              </li>
            )}
            {!faculty.data!.length && (
              <li>
                <Link className="font-semibold underline" to="/admin/users?tab=faculty&add=1">
                  Add a faculty member
                </Link>
              </li>
            )}
          </ul>
        </Callout>
      ) : (
        <form id="class-form" noValidate onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-4">
          <Field label="Course" htmlFor="class-course" required error={errors.course_id?.message}>
            <Select
              id="class-course"
              aria-invalid={!!errors.course_id}
              {...register("course_id", { required: "Choose a course" })}
            >
              <option value="">Choose a course…</option>
              {courses.data!.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.title}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
            <Field label="Term" htmlFor="class-term-select" required error={errors.term_id?.message}>
              <Select
                id="class-term-select"
                aria-invalid={!!errors.term_id}
                {...register("term_id", { required: "Choose a term" })}
              >
                <option value="">Choose a term…</option>
                {terms.data!.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Section" htmlFor="class-section" required error={errors.section?.message}>
              <Input
                id="class-section"
                placeholder="B"
                aria-invalid={!!errors.section}
                {...register("section", {
                  validate: (v) => (v.trim().length >= 1 && v.trim().length <= 8) || "1–8 characters",
                })}
              />
            </Field>
          </div>
          <Field label="Faculty" htmlFor="class-faculty" required error={errors.faculty_id?.message}>
            <Select
              id="class-faculty"
              aria-invalid={!!errors.faculty_id}
              {...register("faculty_id", { required: "Choose who teaches this class" })}
            >
              <option value="">Choose a faculty member…</option>
              {faculty.data!.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.full_name}
                  {f.faculty_profile ? ` · ${f.faculty_profile.designation}` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Programme"
            htmlFor="class-programme"
            hint="Optional. Links the class to programme outcomes for attainment reports."
          >
            <Select id="class-programme" {...register("programme_id")}>
              <option value="">Not linked</option>
              {programmes.data!.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      )}
      {ready && !missing && (
        <p className="mt-4 text-xs text-slate-500">
          Don't see the faculty member?{" "}
          <ButtonLink to="/admin/users?tab=faculty&add=1" variant="ghost" size="sm" className="px-1">
            Add faculty
          </ButtonLink>
        </p>
      )}
    </Modal>
  );
}
