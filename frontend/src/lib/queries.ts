/**
 * Shared query hooks used across roles. Feature-specific hooks live next to their pages.
 * Query keys follow ["resource", ...params] so related caches can be invalidated together.
 */
import { useQuery, type QueryClient, type QueryKey } from "@tanstack/react-query";

import { api, unwrap } from "@/api/client";
import { useAuth } from "@/auth/AuthProvider";

export const qk = {
  institution: ["institution"] as const,
  offerings: ["offerings"] as const,
  offering: (id: string) => ["offerings", id] as const,
  courses: ["courses"] as const,
  course: (id: string) => ["courses", id] as const,
  assessments: (offeringId: string) => ["assessments", { offeringId }] as const,
  assessment: (id: string) => ["assessment", id] as const,
  myAssessments: ["me", "assessments"] as const,
};

export function useInstitution() {
  const { user } = useAuth();
  return useQuery({
    queryKey: qk.institution,
    queryFn: () => unwrap(api.GET("/api/v1/auth/me/institution")),
    enabled: !!user,
    staleTime: 10 * 60_000,
  });
}

export function useOfferings() {
  return useQuery({ queryKey: qk.offerings, queryFn: () => unwrap(api.GET("/api/v1/offerings")) });
}

export function useCourses() {
  return useQuery({ queryKey: qk.courses, queryFn: () => unwrap(api.GET("/api/v1/courses")) });
}

export function useCourse(courseId: string | undefined) {
  return useQuery({
    queryKey: qk.course(courseId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/courses/{course_id}", { params: { path: { course_id: courseId! } } })),
    enabled: !!courseId,
  });
}

export function useAssessments(offeringId: string | undefined) {
  return useQuery({
    queryKey: qk.assessments(offeringId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/assessments", { params: { query: { offering_id: offeringId! } } })),
    enabled: !!offeringId,
  });
}

/**
 * Refresh queries after a write. In-flight requests are cancelled first: if a request for a
 * brand-new key started just before the write committed, plain invalidation would de-duplicate onto
 * that stale request instead of fetching again (TanStack Query only cancels when data already exists).
 */
export async function refreshQueries(qc: QueryClient, ...keys: QueryKey[]): Promise<void> {
  await Promise.all(keys.map((queryKey) => qc.cancelQueries({ queryKey })));
  await Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey })));
}
