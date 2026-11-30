/**
 * Enter the end-semester (university) totals. Faculty get them as a list of roll numbers and marks, almost
 * always in Excel, so the box takes exactly that: paste two columns, or type next to each roll number.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { api, unwrap } from "@/api/client";
import { Button, Field, Input, Modal, Skeleton, Textarea, useToast } from "@/components/ui";

import { attainmentKey } from "./api";

interface Parsed {
  rows: { roll_number: string; marks: number | null }[];
  problems: string[];
}

/** "24CSE1001, 62" / "24CSE1001<tab>62" / "24CSE1001 62"; a roll number alone means no marks. */
export function parseMarks(text: string, maxMarks: number): Parsed {
  const rows: Parsed["rows"] = [];
  const problems: string[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const [roll, value, ...extra] = line.split(/[\t,;]+|\s{1,}/).filter((cell) => cell !== "");
    if (/^roll/i.test(roll) && (value === undefined || Number.isNaN(Number(value)))) return; // a header row
    if (extra.length) {
      problems.push(`Line ${index + 1}: expected a roll number and one mark, found "${line}".`);
      return;
    }
    if (value === undefined || /^(ab|absent|-)$/i.test(value)) {
      rows.push({ roll_number: roll, marks: null });
      return;
    }
    const marks = Number(value);
    if (Number.isNaN(marks) || marks < 0) problems.push(`Line ${index + 1}: "${value}" is not a mark.`);
    else if (marks > maxMarks) problems.push(`Line ${index + 1}: ${roll} has ${marks}, above the maximum of ${maxMarks}.`);
    else rows.push({ roll_number: roll, marks });
  });
  return { rows, problems };
}

export function EndSemesterModal({ offeringId, onClose }: { offeringId: string; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const sheet = useQuery({
    queryKey: ["end-semester", offeringId],
    queryFn: () => unwrap(api.GET("/api/v1/offerings/{offering_id}/end-semester-marks", { params: { path: { offering_id: offeringId } } })),
    gcTime: 0,
  });
  const [text, setText] = useState("");
  const [maxMarks, setMaxMarks] = useState(100);

  useEffect(() => {
    if (!sheet.data) return;
    setMaxMarks(sheet.data.max_marks ?? 100);
    setText(sheet.data.rows.map((r) => `${r.roll_number}\t${r.marks ?? ""}`).join("\n"));
  }, [sheet.data]);

  const parsed = useMemo(() => parseMarks(text, maxMarks), [text, maxMarks]);
  const filled = parsed.rows.filter((r) => r.marks !== null).length;
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT("/api/v1/offerings/{offering_id}/end-semester-marks", {
          params: { path: { offering_id: offeringId } },
          body: { max_marks: maxMarks, rows: parsed.rows },
        }),
      ),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: attainmentKey(offeringId) });
      const skipped = r.not_found.length ? ` Not in this class, skipped: ${r.not_found.slice(0, 5).join(", ")}${r.not_found.length > 5 ? "…" : ""}.` : "";
      toast.success(`Saved marks for ${r.saved} student${r.saved === 1 ? "" : "s"}${r.cleared ? `, cleared ${r.cleared}` : ""}.${skipped}`);
      onClose();
    },
    onError: toast.error,
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="End-semester marks"
      description="The total each student scored in the end-semester exam, as the university or exam cell reported it."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} disabled={!parsed.rows.length || parsed.problems.length > 0 || !(maxMarks > 0)} onClick={() => save.mutate()}>
            Save {filled} mark{filled === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      {sheet.isPending ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-4">
          <Field label="Maximum marks of the paper" htmlFor="end-max" className="max-w-[12rem]">
            <Input id="end-max" type="number" inputMode="decimal" min={1} max={1000} value={maxMarks || ""} onChange={(e) => setMaxMarks(Number(e.target.value))} />
          </Field>
          <Field
            label="Roll number and marks, one student per line"
            htmlFor="end-rows"
            hint="Copy the two columns from Excel and paste over this list. Leave the marks empty (or write AB) for a student with no result."
          >
            <Textarea
              id="end-rows"
              rows={12}
              spellCheck={false}
              className="font-mono text-[13px] leading-relaxed"
              value={text}
              aria-invalid={parsed.problems.length > 0}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          {parsed.problems.length > 0 && (
            <ul className="space-y-0.5 text-xs font-medium text-red-600" role="alert">
              {parsed.problems.slice(0, 5).map((p) => (
                <li key={p}>{p}</li>
              ))}
              {parsed.problems.length > 5 && <li>and {parsed.problems.length - 5} more.</li>}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}
