import { useQuery } from "@tanstack/react-query";

import { api, unwrap, type Schemas } from "@/api/client";
import { qk } from "@/lib/queries";

export type MyAssessment = Schemas["MyAssessment"];

export function useMyAssessments() {
  return useQuery({ queryKey: qk.myAssessments, queryFn: () => unwrap(api.GET("/api/v1/me/assessments")) });
}

/** Group a student's assessments the way they think about them. */
export function groupAssessments(list: MyAssessment[]) {
  const now = Date.now();
  const inProgress = list.filter((a) => a.latest_attempt_status === "in_progress" && a.can_start);
  const open = list.filter((a) => a.can_start && a.latest_attempt_status !== "in_progress");
  const upcoming = list.filter(
    (a) => a.status === "published" && a.opens_at && new Date(a.opens_at).getTime() > now && !a.can_start,
  );
  const done = list.filter((a) => a.attempts_used > 0 && !(a.latest_attempt_status === "in_progress"));
  const released = done.filter((a) => a.status === "results_released" && a.latest_attempt_id);
  const awaiting = done.filter((a) => a.status !== "results_released");
  return { inProgress, open, upcoming, done, released, awaiting };
}

export function useFeedback(attemptId: string | undefined) {
  return useQuery({
    queryKey: ["feedback", attemptId],
    queryFn: () =>
      unwrap(api.GET("/api/v1/me/attempts/{attempt_id}/feedback", { params: { path: { attempt_id: attemptId! } } })),
    enabled: !!attemptId,
  });
}

export function useResult(attemptId: string | undefined) {
  return useQuery({
    queryKey: ["result", attemptId],
    queryFn: () =>
      unwrap(api.GET("/api/v1/attempts/{attempt_id}/result", { params: { path: { attempt_id: attemptId! } } })),
    enabled: !!attemptId,
  });
}

export function useProgress(studentId: string, offeringId: string | undefined) {
  return useQuery({
    queryKey: ["progress", studentId, offeringId],
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/students/{student_id}/progress", {
          params: { path: { student_id: studentId }, query: { offering_id: offeringId! } },
        }),
      ),
    enabled: !!offeringId,
  });
}

/** Encouraging, concrete next steps for each learning pattern. */
export const NEXT_STEPS: Record<string, string[]> = {
  correct_but_slow: [
    "Practise multi-step problems with a time target (about 2 minutes each).",
    "Do a first pass on questions you know well, then come back to the long ones.",
    "Write the conversion path (grams → moles → ratio → grams) before calculating.",
  ],
  fast_but_error_prone: [
    "Re-read what the question asks and check the units before choosing.",
    "Keep the last 5 minutes to recheck answers you marked quickly.",
    "Revise the basics of your focus topics. Small gaps cause most slips.",
  ],
  slow_and_incorrect: [
    "Start with the focus topics below and revise the basics first.",
    "Try a few worked examples, then similar problems on your own.",
    "Book a mentoring session with your faculty. A short talk helps a lot.",
  ],
  fluent: [
    "Great work. Try harder, multi-step problems to stretch yourself.",
    "Help a classmate: explaining a concept is the best revision.",
    "Keep up regular practice before the next test.",
  ],
  low_effort: [
    "If something got in the way during this test, tell your faculty. A re-attempt may be possible.",
    "Next time, read each question fully before answering, even if you're unsure.",
  ],
  insufficient_data: [
    "Review the questions you got wrong and their worked solutions.",
    "Turn on interaction capture next time for more detailed feedback.",
    "Ask your faculty if anything in the results is unclear.",
  ],
};
