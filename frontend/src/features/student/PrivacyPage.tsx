import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Mail, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { api, saveJson, unwrap } from "@/api/client";
import { useUser } from "@/auth/AuthProvider";
import { Badge, Button, Callout, Card, CardHeader, ConfirmDialog, PageHeader, Skeleton, Switch, useToast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useInstitution } from "@/lib/queries";

const PURPOSE = "assessment_interaction_capture" as const;

export default function PrivacyPage() {
  const user = useUser();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { data: institution } = useInstitution();
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const consents = useQuery({ queryKey: ["consents"], queryFn: () => unwrap(api.GET("/api/v1/privacy/me/consents")) });
  const notice = useQuery({
    queryKey: ["notice", PURPOSE],
    queryFn: () => unwrap(api.GET("/api/v1/privacy/notices/{purpose}", { params: { path: { purpose: PURPOSE } } })),
  });
  const active = consents.data?.find((c) => c.purpose === PURPOSE && !c.withdrawn_at);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["consents"] });
  const grant = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/privacy/me/consents", { body: { purpose: PURPOSE } })),
    onSuccess: () => { void refresh(); toast.success("Consent given. Future tests will include pace feedback."); },
    onError: toast.error,
  });
  const withdraw = useMutation({
    mutationFn: () => unwrap(api.DELETE("/api/v1/privacy/me/consents/{purpose}", { params: { path: { purpose: PURPOSE } } })),
    onSuccess: () => { void refresh(); setConfirmWithdraw(false); toast.success("Consent withdrawn. You can still take every test."); },
    onError: toast.error,
  });
  const exportData = useMutation({
    mutationFn: () => unwrap(api.GET("/api/v1/privacy/me/export")),
    onSuccess: (data) => {
      saveJson(`pathwise-my-data-${user.student_profile?.roll_number ?? user.id}.json`, data);
      toast.success("Your data file has been downloaded.");
    },
    onError: toast.error,
  });

  return (
    <>
      <PageHeader title="My data & privacy" description="What Pathwise holds about you and the choices you control, under India's DPDP Act, 2023." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Interaction capture during tests"
            description="Time per question, navigation and answer changes, used only for your feedback."
            action={consents.isPending ? null : active ? <Badge tone="green" dot>On</Badge> : <Badge tone="slate">Off</Badge>}
          />
          {consents.isPending ? (
            <Skeleton className="h-12" />
          ) : (
            <Switch
              id="capture"
              checked={!!active}
              disabled={grant.isPending || withdraw.isPending}
              onChange={(on) => (on ? grant.mutate() : setConfirmWithdraw(true))}
              label={active ? "Recording is allowed" : "Recording is not allowed"}
              description={active ? `Since ${formatDateTime(active.granted_at)} · notice v${notice.data?.version ?? "?"}` : "Turn on to get pace and confidence insights."}
            />
          )}
          <Callout tone="green" icon={<ShieldCheck className="size-4" />} className="mt-3">
            Your marks never depend on this choice, and nothing outside the test (webcam, screen, browsing) is ever recorded.
          </Callout>
          {notice.data && (
            <details className="mt-4 text-[13px] text-slate-600">
              <summary className="cursor-pointer font-semibold text-brand-700"><FileText className="mr-1 inline size-4" />Read the consent notice</summary>
              <p className="mt-2 leading-relaxed">{notice.data.body}</p>
            </details>
          )}
        </Card>

        <Card>
          <CardHeader title="Your rights as a Data Principal" />
          <ul className="space-y-3 text-sm text-slate-700">
            <li><b>Access:</b> download everything Pathwise holds about you.</li>
            <li><b>Correction:</b> ask your institute to fix incorrect details.</li>
            <li><b>Withdraw consent:</b> any time, using the switch on this page.</li>
            <li><b>Grievance redressal:</b> contact your institute's Grievance Officer.</li>
          </ul>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button onClick={() => exportData.mutate()} loading={exportData.isPending} icon={<Download className="size-4" />}>
              Download my data
            </Button>
            {institution?.grievance_officer_email && (
              <a href={`mailto:${institution.grievance_officer_email}`} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800 shadow-sm hover:bg-slate-50">
                <Mail className="size-4" /> Grievance Officer
              </a>
            )}
          </div>
          {consents.data && consents.data.length > 0 && (
            <div className="mt-5">
              <p className="text-[13px] font-semibold text-slate-700">Consent history</p>
              <ul className="mt-2 space-y-1 text-xs text-slate-500">
                {consents.data.map((c) => (
                  <li key={c.id}>
                    Given {formatDateTime(c.granted_at)}
                    {c.withdrawn_at ? ` · withdrawn ${formatDateTime(c.withdrawn_at)}` : " · active"}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmWithdraw}
        onClose={() => setConfirmWithdraw(false)}
        onConfirm={() => withdraw.mutate()}
        loading={withdraw.isPending}
        tone="danger"
        title="Withdraw consent?"
        message="Future tests won't record time per question or navigation. You'll still get marks and topic feedback, but not pace or confidence insights. Data already collected stays as described in the notice."
        confirmLabel="Withdraw"
      />
    </>
  );
}
