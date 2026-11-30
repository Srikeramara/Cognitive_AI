import { Eye, EyeOff, LogIn, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";

import { ApiError } from "@/api/client";
import { HOME_FOR_ROLE, useAuth } from "@/auth/AuthProvider";
import { Logo } from "@/components/layout/AppShell";
import { Button, Callout, Field, Input } from "@/components/ui";

interface FormValues {
  institutionCode: string;
  email: string;
  password: string;
  remember: boolean;
}

const CODE_KEY = "pathwise.institutionCode";

// Local demo accounts from the seed script (shown only in development builds).
const DEMO = [
  { role: "Admin", email: "admin@aranya.example" },
  { role: "Faculty", email: "meera.iyer@aranya.example" },
  { role: "Student", email: "arjun.sharma@aranya.example" },
];

export default function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    // "Keep me signed in" starts off: many students sign in on shared lab computers.
    defaultValues: { institutionCode: localStorage.getItem(CODE_KEY) ?? "", email: "", password: "", remember: false },
  });

  if (user) return <Navigate to={params.get("next") || HOME_FOR_ROLE[user.role]} replace />;

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const signedIn = await login(values.institutionCode.trim(), values.email.trim(), values.password, values.remember);
      localStorage.setItem(CODE_KEY, values.institutionCode.trim().toUpperCase());
      const next = params.get("next");
      navigate(next && next.startsWith(`/${signedIn.role}`) ? next : HOME_FOR_ROLE[signedIn.role], { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? e.friendly : "Sign-in failed. Please try again.");
    }
  });

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-brand-900 p-12 text-white lg:flex lg:flex-col">
        <div className="pointer-events-none absolute -top-40 -left-32 size-[520px] rounded-full bg-brand-500/40 blur-3xl" />
        <div className="pointer-events-none absolute -right-24 -bottom-40 size-[460px] rounded-full bg-teal-500/30 blur-3xl" />
        <div className="relative flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="size-9" />
          <span className="text-lg font-bold">Pathwise</span>
        </div>
        <div className="relative mt-auto max-w-lg">
          <h1 className="text-4xl leading-tight font-bold">Two students. Same marks. Very different stories.</h1>
          <p className="mt-4 text-[15px] text-brand-100">
            Pathwise looks at how an answer was reached, not only whether it was right, so support can be targeted
            instead of generic.
          </p>
          <div className="mt-8 grid grid-cols-3 gap-3">
            {[
              ["40/50", "Ananya · quick and steady"],
              ["40/50", "Arjun · slow on multi-step"],
              ["2", "different support plans"],
            ].map(([n, t]) => (
              <div key={t} className="rounded-2xl border border-white/15 bg-white/5 p-4">
                <p className="text-2xl font-bold">{n}</p>
                <p className="mt-1 text-xs text-brand-100">{t}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>
          <h2 className="text-2xl font-bold text-slate-900">Sign in</h2>
          <p className="mt-1 text-sm text-slate-500">Use the account your institute gave you.</p>

          {params.get("expired") && !error && (
            <Callout tone="amber" className="mt-5">
              Your session ended. Please sign in again.
            </Callout>
          )}
          {error && (
            <Callout tone="rose" className="mt-5">
              <span role="alert">{error}</span>
            </Callout>
          )}

          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            <Field label="Institute code" htmlFor="institutionCode" error={errors.institutionCode?.message} hint="For example AIT. Your institute shares this.">
              <Input
                id="institutionCode"
                autoComplete="organization"
                className="uppercase"
                aria-invalid={!!errors.institutionCode}
                {...register("institutionCode", { required: "Enter your institute code" })}
              />
            </Field>
            <Field label="Email" htmlFor="email" error={errors.email?.message}>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                inputMode="email"
                aria-invalid={!!errors.email}
                {...register("email", { required: "Enter your email" })}
              />
            </Field>
            <Field label="Password" htmlFor="password" error={errors.password?.message}>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  className="pr-11"
                  aria-invalid={!!errors.password}
                  {...register("password", { required: "Enter your password" })}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate-400 hover:text-slate-700"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </Field>
            <label htmlFor="remember" className="flex cursor-pointer items-start gap-2.5 rounded-xl p-1 text-sm text-slate-700">
              <input
                id="remember"
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 rounded border-slate-300 accent-brand-600"
                {...register("remember")}
              />
              <span>
                <span className="font-medium text-slate-800">Keep me signed in on this device</span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  For your own phone or laptop. Leave it off on a shared or lab computer: you'll be signed out when the
                  browser closes or after a while without use.
                </span>
              </span>
            </label>
            <Button type="submit" size="lg" className="w-full" loading={isSubmitting} icon={<LogIn className="size-4" />}>
              Sign in
            </Button>
          </form>

          {import.meta.env.DEV && (
            <div className="mt-6 rounded-xl border border-dashed border-slate-300 p-3">
              <p className="text-xs font-semibold text-slate-500">Local demo accounts (development only)</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {DEMO.map((d) => (
                  <button
                    key={d.email}
                    type="button"
                    className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-brand-50 hover:text-brand-700"
                    onClick={() => {
                      setValue("institutionCode", "AIT");
                      setValue("email", d.email);
                      setValue("password", "Pathwise@2026");
                    }}
                  >
                    Fill {d.role}
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="mt-8 flex items-start gap-2 text-xs text-slate-500">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-teal-600" />
            Pathwise records only what your institute's consent notice describes. It never uses your webcam,
            microphone or screen.
          </p>
        </div>
      </section>
    </div>
  );
}
