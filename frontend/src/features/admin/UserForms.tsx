/** Modals for creating and editing users (admin). */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Wand2 } from "lucide-react";
import { useEffect } from "react";
import { useForm } from "react-hook-form";

import { api, unwrap } from "@/api/client";
import { Button, Field, Input, Modal, Select, useToast } from "@/components/ui";

import { aqk, EMAIL_RE, generatePassword, useProgrammes, type Role, type UserOut, refresh } from "./shared";

interface AddForm {
  role: Role;
  full_name: string;
  email: string;
  password: string;
  roll_number: string;
  admission_year: string;
  current_semester: string;
  section: string;
  programme_id: string;
  designation: string;
  employee_code: string;
}

export function AddUserModal({
  open,
  onClose,
  defaultRole = "student",
}: {
  open: boolean;
  onClose: () => void;
  defaultRole?: Role;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: programmes } = useProgrammes();
  const defaults: AddForm = {
    role: defaultRole,
    full_name: "",
    email: "",
    password: "",
    roll_number: "",
    admission_year: String(new Date().getFullYear()),
    current_semester: "1",
    section: "",
    programme_id: "",
    designation: "",
    employee_code: "",
  };
  const { register, handleSubmit, watch, reset, setValue, formState } = useForm<AddForm>({ defaultValues: defaults });
  const errors = formState.errors;
  const role = watch("role");

  useEffect(() => {
    if (open) reset({ ...defaults, role: defaultRole });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultRole]);

  const create = useMutation({
    mutationFn: (v: AddForm) =>
      unwrap(
        api.POST("/api/v1/users", {
          body: {
            role: v.role,
            full_name: v.full_name.trim(),
            email: v.email.trim(),
            password: v.password,
            student_profile:
              v.role === "student"
                ? {
                    roll_number: v.roll_number.trim().toUpperCase(),
                    admission_year: Number(v.admission_year),
                    current_semester: Number(v.current_semester),
                    section: v.section.trim() || null,
                    programme_id: v.programme_id || null,
                  }
                : null,
            faculty_profile:
              v.role === "faculty" ? { designation: v.designation.trim(), employee_code: v.employee_code.trim() || null } : null,
          },
        }),
      ),
    onSuccess: (user) => {
      toast.success(`${user.full_name} added. Share the temporary password with them securely.`);
      refresh(qc, aqk.users, aqk.overview);
      onClose();
    },
    onError: toast.error,
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add user"
      description="They sign in with your institute code, their email and this password."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-user-form" loading={create.isPending}>
            Add user
          </Button>
        </>
      }
    >
      <form id="add-user-form" noValidate onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-4">
        <Field label="Role" htmlFor="add-role" required>
          <Select id="add-role" {...register("role")}>
            <option value="student">Student</option>
            <option value="faculty">Faculty</option>
            <option value="admin">Administrator</option>
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" htmlFor="add-name" required error={errors.full_name?.message}>
            <Input
              id="add-name"
              autoComplete="off"
              aria-invalid={!!errors.full_name}
              {...register("full_name", {
                required: "Enter the full name",
                minLength: { value: 2, message: "At least 2 characters" },
              })}
            />
          </Field>
          <Field label="Email" htmlFor="add-email" required error={errors.email?.message}>
            <Input
              id="add-email"
              type="email"
              autoComplete="off"
              aria-invalid={!!errors.email}
              {...register("email", {
                required: "Enter an email address",
                pattern: { value: EMAIL_RE, message: "Enter a valid email address" },
              })}
            />
          </Field>
        </div>
        <Field
          label="Temporary password"
          htmlFor="add-password"
          required
          error={errors.password?.message}
          hint="At least 10 characters. Ask them to change it after first sign-in."
        >
          <div className="flex gap-2">
            <Input
              id="add-password"
              autoComplete="new-password"
              aria-invalid={!!errors.password}
              {...register("password", {
                required: "Set a temporary password",
                minLength: { value: 10, message: "At least 10 characters" },
              })}
            />
            <Button
              variant="secondary"
              onClick={() => setValue("password", generatePassword(), { shouldValidate: true })}
              icon={<Wand2 className="size-4" />}
            >
              Generate
            </Button>
          </div>
        </Field>

        {role === "student" && (
          <fieldset className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
            <legend className="px-1 text-[13px] font-semibold text-slate-700">Student details</legend>
            <Field label="Roll number" htmlFor="add-roll" required error={errors.roll_number?.message}>
              <Input
                id="add-roll"
                placeholder="24CSE1061"
                aria-invalid={!!errors.roll_number}
                {...register("roll_number", {
                  validate: (v) => role !== "student" || v.trim().length >= 3 || "Enter the roll number (at least 3 characters)",
                })}
              />
            </Field>
            <Field label="Programme" htmlFor="add-programme">
              <Select id="add-programme" {...register("programme_id")}>
                <option value="">Not set</option>
                {programmes?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Admission year" htmlFor="add-year" required error={errors.admission_year?.message}>
              <Input
                id="add-year"
                type="number"
                inputMode="numeric"
                aria-invalid={!!errors.admission_year}
                {...register("admission_year", {
                  validate: (v) => {
                    if (role !== "student") return true;
                    const n = Number(v);
                    return (Number.isInteger(n) && n >= 2000 && n <= 2100) || "Enter a year between 2000 and 2100";
                  },
                })}
              />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Semester" htmlFor="add-semester">
                <Select id="add-semester" {...register("current_semester")}>
                  {Array.from({ length: 12 }, (_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {i + 1}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Section" htmlFor="add-section" error={errors.section?.message}>
                <Input
                  id="add-section"
                  placeholder="A"
                  aria-invalid={!!errors.section}
                  {...register("section", { maxLength: { value: 8, message: "Up to 8 characters" } })}
                />
              </Field>
            </div>
          </fieldset>
        )}

        {role === "faculty" && (
          <fieldset className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
            <legend className="px-1 text-[13px] font-semibold text-slate-700">Faculty details</legend>
            <Field label="Designation" htmlFor="add-designation" required error={errors.designation?.message}>
              <Input
                id="add-designation"
                placeholder="Assistant Professor"
                aria-invalid={!!errors.designation}
                {...register("designation", {
                  validate: (v) => role !== "faculty" || v.trim().length >= 2 || "Enter the designation",
                })}
              />
            </Field>
            <Field label="Employee code" htmlFor="add-empcode" hint="Optional">
              <Input id="add-empcode" {...register("employee_code", { maxLength: 32 })} />
            </Field>
          </fieldset>
        )}
      </form>
    </Modal>
  );
}

export function EditNameModal({ user, onClose }: { user: UserOut | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { register, handleSubmit, reset, formState } = useForm<{ full_name: string }>();
  useEffect(() => {
    if (user) reset({ full_name: user.full_name });
  }, [user, reset]);
  const save = useMutation({
    mutationFn: (name: string) =>
      unwrap(api.PATCH("/api/v1/users/{user_id}", { params: { path: { user_id: user!.id } }, body: { full_name: name } })),
    onSuccess: (u) => {
      toast.success(`Name updated to ${u.full_name}.`);
      refresh(qc, aqk.users);
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open={!!user}
      onClose={onClose}
      title="Edit name"
      description={user?.email}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-name-form" loading={save.isPending}>
            Save name
          </Button>
        </>
      }
    >
      <form id="edit-name-form" noValidate onSubmit={handleSubmit((v) => save.mutate(v.full_name.trim()))}>
        <Field label="Full name" htmlFor="edit-name" required error={formState.errors.full_name?.message}>
          <Input
            id="edit-name"
            aria-invalid={!!formState.errors.full_name}
            {...register("full_name", {
              validate: (v) => v.trim().length >= 2 || "At least 2 characters",
            })}
          />
        </Field>
      </form>
    </Modal>
  );
}

export function ResetPasswordModal({ user, onClose }: { user: UserOut | null; onClose: () => void }) {
  const toast = useToast();
  const { register, handleSubmit, reset, setValue, watch, formState } = useForm<{ password: string; confirm: string }>();
  useEffect(() => {
    if (user) reset({ password: "", confirm: "" });
  }, [user, reset]);
  const save = useMutation({
    mutationFn: (password: string) =>
      unwrap(api.PATCH("/api/v1/users/{user_id}", { params: { path: { user_id: user!.id } }, body: { password } })),
    onSuccess: (u) => {
      toast.success(`Password reset for ${u.full_name}.`);
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open={!!user}
      onClose={onClose}
      title={`Reset password${user ? ` for ${user.full_name}` : ""}`}
      description="Share the new password with them securely. They can change it from their account page."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="reset-password-form" loading={save.isPending} icon={<KeyRound className="size-4" />}>
            Reset password
          </Button>
        </>
      }
    >
      <form id="reset-password-form" noValidate className="space-y-4" onSubmit={handleSubmit((v) => save.mutate(v.password))}>
        <Field label="New password" htmlFor="reset-password" required error={formState.errors.password?.message}>
          <div className="flex gap-2">
            <Input
              id="reset-password"
              autoComplete="new-password"
              aria-invalid={!!formState.errors.password}
              {...register("password", {
                required: "Enter a new password",
                minLength: { value: 10, message: "At least 10 characters" },
              })}
            />
            <Button
              variant="secondary"
              onClick={() => {
                const p = generatePassword();
                setValue("password", p, { shouldValidate: true });
                setValue("confirm", p, { shouldValidate: true });
              }}
              icon={<Wand2 className="size-4" />}
            >
              Generate
            </Button>
          </div>
        </Field>
        <Field label="Confirm new password" htmlFor="reset-confirm" required error={formState.errors.confirm?.message}>
          <Input
            id="reset-confirm"
            autoComplete="new-password"
            aria-invalid={!!formState.errors.confirm}
            {...register("confirm", { validate: (v) => v === watch("password") || "Passwords don't match" })}
          />
        </Field>
      </form>
    </Modal>
  );
}
