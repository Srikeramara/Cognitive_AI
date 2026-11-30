import { useMutation } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useForm } from "react-hook-form";

import { api, unwrap } from "@/api/client";
import { useUser } from "@/auth/AuthProvider";
import { ROLE_LABEL } from "@/components/layout/nav";
import { Avatar, Button, Card, CardHeader, Field, Input, PageHeader, useToast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useInstitution } from "@/lib/queries";

import { DevicesCard } from "./DevicesCard";

interface PasswordForm {
  current: string;
  next: string;
  confirm: string;
}

export default function AccountPage() {
  const user = useUser();
  const toast = useToast();
  const { data: institution } = useInstitution();
  const { register, handleSubmit, reset, watch, formState } = useForm<PasswordForm>();
  const change = useMutation({
    mutationFn: (v: PasswordForm) =>
      unwrap(api.POST("/api/v1/auth/me/password", { body: { current_password: v.current, new_password: v.next } })),
    onSuccess: () => {
      toast.success("Password updated.");
      reset();
    },
    onError: toast.error,
  });

  return (
    <>
      <PageHeader title="Account" description="Your profile and sign-in settings." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <div className="flex items-center gap-4">
            <Avatar name={user.full_name} size="lg" />
            <div>
              <p className="text-lg font-semibold text-slate-900">{user.full_name}</p>
              <p className="text-sm text-slate-500">{user.email}</p>
            </div>
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-slate-500">Role</dt>
              <dd className="font-semibold">{ROLE_LABEL[user.role]}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Institute</dt>
              <dd className="font-semibold">{institution?.name ?? "—"}</dd>
            </div>
            {user.student_profile && (
              <>
                <div>
                  <dt className="text-slate-500">Roll number</dt>
                  <dd className="font-semibold">{user.student_profile.roll_number}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Semester</dt>
                  <dd className="font-semibold">Semester {user.student_profile.current_semester}</dd>
                </div>
              </>
            )}
            {user.faculty_profile && (
              <div>
                <dt className="text-slate-500">Designation</dt>
                <dd className="font-semibold">{user.faculty_profile.designation}</dd>
              </div>
            )}
            <div>
              <dt className="text-slate-500">Last sign-in</dt>
              <dd className="font-semibold">{formatDateTime(user.last_login_at)}</dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardHeader title="Change password" description="Use at least 10 characters. Your other devices will be signed out." />
          <form onSubmit={handleSubmit((v) => change.mutate(v))} className="space-y-4" noValidate>
            <Field label="Current password" htmlFor="current" error={formState.errors.current?.message}>
              <Input id="current" type="password" autoComplete="current-password" {...register("current", { required: "Required" })} />
            </Field>
            <Field label="New password" htmlFor="next" error={formState.errors.next?.message}>
              <Input
                id="next"
                type="password"
                autoComplete="new-password"
                {...register("next", { required: "Required", minLength: { value: 10, message: "At least 10 characters" } })}
              />
            </Field>
            <Field label="Confirm new password" htmlFor="confirm" error={formState.errors.confirm?.message}>
              <Input
                id="confirm"
                type="password"
                autoComplete="new-password"
                {...register("confirm", { validate: (v) => v === watch("next") || "Passwords don't match" })}
              />
            </Field>
            <Button type="submit" loading={change.isPending} icon={<KeyRound className="size-4" />}>
              Update password
            </Button>
          </form>
        </Card>
        <DevicesCard />
      </div>
    </>
  );
}
