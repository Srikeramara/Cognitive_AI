import { CheckCircle2, Clock } from "lucide-react";
import { useLocation } from "react-router-dom";

import type { Schemas } from "@/api/client";
import { ButtonLink, Callout, Card } from "@/components/ui";
import { formatDateTime } from "@/lib/format";

export default function SubmittedPage() {
  const location = useLocation();
  const state = location.state as { receipt?: Schemas["SubmissionReceipt"]; auto?: boolean } | null;
  const receipt = state?.receipt;
  return (
    <div className="mx-auto max-w-xl py-6">
      <Card className="text-center">
        <div className="mx-auto grid size-16 place-items-center rounded-full bg-teal-50">
          <CheckCircle2 className="size-9 text-teal-600" />
        </div>
        <h1 className="mt-4 text-2xl font-bold text-slate-900">Submitted. Well done!</h1>
        <p className="mt-2 text-sm text-slate-500">
          {state?.auto ? "Time ran out, so we submitted your saved answers automatically." : "Your answers are safely recorded."}
        </p>
        {receipt && (
          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-50 p-3">
              <p className="text-2xl font-bold">{receipt.answered}/{receipt.total_items}</p>
              <p className="text-xs text-slate-500">Questions answered</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <p className="pt-1 text-sm font-bold">{formatDateTime(receipt.submitted_at)}</p>
              <p className="text-xs text-slate-500">Submitted at</p>
            </div>
          </div>
        )}
        <Callout tone="brand" icon={<Clock className="size-4" />} className="mt-5 text-left">
          Your marks and personal feedback will appear under <b>Results</b> once your faculty releases them.
        </Callout>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <ButtonLink to="/student">Back to home</ButtonLink>
          <ButtonLink to="/student/results" variant="secondary">My results</ButtonLink>
        </div>
      </Card>
    </div>
  );
}
