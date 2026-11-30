/**
 * Sign in again without leaving the page. Used where navigating to the sign-in screen would cost the
 * user their work (the exam): the page and everything typed stay exactly as they are.
 */
import { LockKeyhole } from "lucide-react";
import { useState, type FormEvent } from "react";

import { ApiError } from "@/api/client";
import { readSession } from "@/api/session";
import { Button, Callout, Field, Input, Modal } from "@/components/ui";

import { useAuth } from "./AuthProvider";

const CODE_KEY = "pathwise.institutionCode";

export function ReauthDialog({ open, onSignedIn, reason }: { open: boolean; onSignedIn: () => void; reason?: string }) {
  const { user, login } = useAuth();
  const [code, setCode] = useState(() => localStorage.getItem(CODE_KEY) ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remembered] = useState(() => readSession()?.remembered ?? false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !password || !code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await login(code.trim(), user.email, password, remembered); // same device, same choice
      setPassword("");
      onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.friendly : "Couldn't sign in. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      dismissible={false}
      onClose={() => undefined}
      size="sm"
      title={
        <span className="flex items-center gap-2">
          <LockKeyhole className="size-4 text-brand-600" aria-hidden />
          Sign in again to keep saving
        </span>
      }
      description={reason ?? "Your sign-in ended. Your answers on this page are safe and nothing has been lost."}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && (
          <Callout tone="rose">
            <span role="alert">{error}</span>
          </Callout>
        )}
        {!localStorage.getItem(CODE_KEY) && (
          <Field label="Institute code" htmlFor="reauth-code">
            <Input id="reauth-code" className="uppercase" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
        )}
        <Field label="Email" htmlFor="reauth-email">
          <Input id="reauth-email" type="email" autoComplete="username" value={user?.email ?? ""} readOnly />
        </Field>
        <Field label="Password" htmlFor="reauth-password">
          <Input
            id="reauth-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Button type="submit" className="w-full" loading={busy} disabled={!password}>
          Sign in and continue
        </Button>
        <p className="text-xs text-slate-500">The exam timer keeps running on the server while you sign in.</p>
      </form>
    </Modal>
  );
}
