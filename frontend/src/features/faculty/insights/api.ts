/** Query hooks and keys for the faculty insight screens. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, ApiError, unwrap, type Schemas } from "@/api/client";
import { useToast } from "@/components/ui";
import { qk } from "@/lib/queries";

export type ClassInsights = Schemas["ClassInsights"];
export type ItemStatistic = Schemas["ItemStatisticOut"];
export type FacultyInsight = Schemas["FacultyInsightOut"];
export type ReplaySegment = Schemas["ReplaySegment"];
export type ProgressPoint = Schemas["ProgressPoint"];
export type MentoringNote = Schemas["MentoringNoteOut"];
export type AssessmentOut = Schemas["AssessmentOut"];
export type OfferingOut = Schemas["OfferingOut"];

export const iqk = {
  classInsights: (assessmentId: string) => ["class-insights", assessmentId] as const,
  itemStats: (assessmentId: string) => ["item-statistics", assessmentId] as const,
  insight: (attemptId: string) => ["insight", attemptId] as const,
  replay: (attemptId: string) => ["replay", attemptId] as const,
  result: (attemptId: string) => ["attempt-result", attemptId] as const,
  user: (userId: string) => ["users", userId] as const,
  progress: (studentId: string, offeringId: string) => ["progress", studentId, offeringId] as const,
  notes: (studentId: string) => ["mentoring-notes", studentId] as const,
  roster: (offeringId: string) => ["roster", offeringId] as const,
  accommodations: (studentId: string) => ["accommodations", studentId] as const,
  reviewCount: (courseId: string) => ["questions", { courseId, status: "in_review" }] as const,
};

/** The API answers 422 when an assessment has not been analysed yet. */
export function isNotAnalysed(error: unknown): boolean {
  return error instanceof ApiError && error.status === 422;
}

export function fetchClassInsights(assessmentId: string) {
  return unwrap(
    api.GET("/api/v1/assessments/{assessment_id}/class-insights", {
      params: { path: { assessment_id: assessmentId } },
    }),
  );
}

export function useClassInsights(assessmentId: string | undefined) {
  return useQuery({
    queryKey: iqk.classInsights(assessmentId ?? ""),
    queryFn: () => fetchClassInsights(assessmentId!),
    enabled: !!assessmentId,
  });
}

export function fetchItemStatistics(assessmentId: string) {
  return unwrap(
    api.GET("/api/v1/assessments/{assessment_id}/item-statistics", {
      params: { path: { assessment_id: assessmentId } },
    }),
  );
}

export function useItemStatistics(assessmentId: string | undefined) {
  return useQuery({
    queryKey: iqk.itemStats(assessmentId ?? ""),
    queryFn: () => fetchItemStatistics(assessmentId!),
    enabled: !!assessmentId,
  });
}

export function useAssessmentDetail(assessmentId: string | undefined) {
  return useQuery({
    queryKey: qk.assessment(assessmentId ?? ""),
    queryFn: () =>
      unwrap(api.GET("/api/v1/assessments/{assessment_id}", { params: { path: { assessment_id: assessmentId! } } })),
    enabled: !!assessmentId,
  });
}

export function useOffering(offeringId: string | undefined) {
  return useQuery({
    queryKey: qk.offering(offeringId ?? ""),
    queryFn: () =>
      unwrap(api.GET("/api/v1/offerings/{offering_id}", { params: { path: { offering_id: offeringId! } } })),
    enabled: !!offeringId,
  });
}

export function useUserById(userId: string | undefined) {
  return useQuery({
    queryKey: iqk.user(userId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/users/{user_id}", { params: { path: { user_id: userId! } } })),
    enabled: !!userId,
    staleTime: 5 * 60_000,
  });
}

export function useRoster(offeringId: string | undefined) {
  return useQuery({
    queryKey: iqk.roster(offeringId ?? ""),
    queryFn: () =>
      unwrap(api.GET("/api/v1/offerings/{offering_id}/students", { params: { path: { offering_id: offeringId! } } })),
    enabled: !!offeringId,
  });
}

export function useStudentProgress(studentId: string | undefined, offeringId: string | undefined) {
  return useQuery({
    queryKey: iqk.progress(studentId ?? "", offeringId ?? ""),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/students/{student_id}/progress", {
          params: { path: { student_id: studentId! }, query: { offering_id: offeringId! } },
        }),
      ),
    enabled: !!studentId && !!offeringId,
  });
}

export function useAccommodations(studentId: string | undefined) {
  return useQuery({
    queryKey: iqk.accommodations(studentId ?? ""),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/students/{student_id}/accommodations", { params: { path: { student_id: studentId! } } }),
      ),
    enabled: !!studentId,
    staleTime: 5 * 60_000,
  });
}

/** Run or re-run the analysis; refreshes every analytics cache for the assessment. */
export function useRunAnalysis(assessmentId: string | undefined, onDone?: (r: Schemas["AnalysisRunResult"]) => void) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (id?: string) =>
      unwrap(
        api.POST("/api/v1/assessments/{assessment_id}/analysis", {
          params: { path: { assessment_id: (id ?? assessmentId)! } },
        }),
      ),
    onSuccess: async (r) => {
      if (r.attempts_analysed === 0) {
        toast.info("Analysis ran, but there are no submitted attempts to analyse yet.");
      } else {
        toast.success(`Analysis complete: ${r.attempts_analysed} attempts and ${r.items_analysed} questions analysed.`);
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: iqk.classInsights(r.assessment_id) }),
        qc.invalidateQueries({ queryKey: iqk.itemStats(r.assessment_id) }),
        qc.invalidateQueries({ queryKey: ["insight"] }),
        qc.invalidateQueries({ queryKey: ["progress"] }),
        qc.invalidateQueries({ queryKey: ["assessment-report", r.assessment_id] }),
        qc.invalidateQueries({ queryKey: ["ai-preview"] }),
        // Lists carry analysed_at, which the faculty home uses to decide what still needs analysing.
        qc.invalidateQueries({ queryKey: ["assessments"] }),
        qc.invalidateQueries({ queryKey: qk.assessment(r.assessment_id) }),
      ]);
      onDone?.(r);
    },
    onError: toast.error,
  });
}
