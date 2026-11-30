/** Devices the user is signed in on, with remote sign-out (a lost phone, a lab computer left open). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Laptop, LogOut, MonitorSmartphone, Smartphone } from "lucide-react";
import { useState } from "react";

import { api, unwrap, type Schemas } from "@/api/client";
import { useAuth } from "@/auth/AuthProvider";
import { Badge, Button, Card, CardHeader, ConfirmDialog, ErrorState, Skeleton, useToast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";

type Device = Schemas["SessionOut"];
const KEY = ["auth", "sessions"] as const;

function ago(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 2) return "Active now";
  if (minutes < 60) return `Active ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Active ${hours} h ago`;
  const days = Math.round(hours / 24);
  return `Active ${days} day${days === 1 ? "" : "s"} ago`;
}

function DeviceIcon({ name }: { name: string }) {
  const Icon = /Android|iPhone/.test(name) ? Smartphone : /iPad/.test(name) ? MonitorSmartphone : Laptop;
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-600">
      <Icon className="size-5" aria-hidden />
    </span>
  );
}

export function DevicesCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const { logout } = useAuth();
  const [confirmOthers, setConfirmOthers] = useState(false);
  const devices = useQuery({ queryKey: KEY, queryFn: () => unwrap(api.GET("/api/v1/auth/sessions")) });
  const signOut = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.DELETE("/api/v1/auth/sessions/{session_id}", { params: { path: { session_id: id } } })),
    onSuccess: () => {
      toast.success("Signed out of that device.");
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: toast.error,
  });
  const signOutOthers = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/auth/sessions/sign-out-others")),
    onSuccess: (r) => {
      toast.success(r.message);
      setConfirmOthers(false);
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: toast.error,
  });

  const rows = devices.data ?? [];
  const others = rows.filter((d) => !d.current).length;

  return (
    <Card className="lg:col-span-2">
      <CardHeader
        title="Signed-in devices"
        description="Where your account is open right now. Left yourself signed in on a lab computer, or lost your phone? Sign it out from here."
        action={
          others > 0 && (
            <Button size="sm" variant="secondary" icon={<LogOut className="size-4" />} onClick={() => setConfirmOthers(true)}>
              Sign out of all other devices
            </Button>
          )
        }
      />
      {devices.isPending ? (
        <Skeleton className="h-24" />
      ) : devices.isError ? (
        <ErrorState error={devices.error} onRetry={() => devices.refetch()} />
      ) : (
        <ul className="divide-y divide-slate-100" aria-label="Signed-in devices">
          {rows.map((d: Device) => (
            <li key={d.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <DeviceIcon name={d.device} />
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                    {d.device}
                    {d.current && <Badge tone="brand">This device</Badge>}
                    {d.in_test && <Badge tone="amber">Test in progress</Badge>}
                    <Badge tone={d.remembered ? "teal" : "slate"}>{d.remembered ? "Kept signed in" : "Shared computer"}</Badge>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {d.current ? "Active now" : ago(d.last_active_at)} · signed in {formatDateTime(d.signed_in_at)}
                    {d.ip_address ? ` · ${d.ip_address}` : ""}
                  </p>
                </div>
              </div>
              {d.current ? (
                <Button size="sm" variant="ghost" onClick={logout}>
                  Sign out
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={signOut.isPending && signOut.variables === d.id}
                  onClick={() => signOut.mutate(d.id)}
                  aria-label={`Sign out ${d.device}`}
                >
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={confirmOthers}
        onClose={() => setConfirmOthers(false)}
        onConfirm={() => signOutOthers.mutate()}
        loading={signOutOthers.isPending}
        title="Sign out of all other devices?"
        message={`You'll stay signed in here. The other ${others === 1 ? "device" : `${others} devices`} will need your password next time.`}
        confirmLabel="Sign out others"
      />
    </Card>
  );
}
