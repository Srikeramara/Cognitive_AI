/** Data hooks for the faculty authoring screens (courses, question bank, assessment builder). */
import { useQueries, useQuery } from "@tanstack/react-query";

import { api, unwrap, type Schemas } from "@/api/client";
import { qk, useOfferings } from "@/lib/queries";

export type Question = Schemas["QuestionOut"];
export type QuestionStatus = Question["status"];
export type QuestionType = Question["question_type"];
type RawCourse = Schemas["CourseDetail"];
type RawUnit = RawCourse["units"][number];
type RawTopic = NonNullable<RawUnit["topics"]>[number];
// Lists with server defaults come through the OpenAPI types as optional; normalise them once here.
export type Topic = Omit<RawTopic, "course_outcome_ids" | "prerequisite_topic_ids"> & {
  course_outcome_ids: string[];
  prerequisite_topic_ids: string[];
};
export type Unit = Omit<RawUnit, "topics"> & { topics: Topic[] };
export type CourseDetail = Omit<RawCourse, "units"> & { units: Unit[] };
export type Readiness = Schemas["CourseReadiness"];
export type Assessment = Schemas["AssessmentOut"];
export type AssessmentDetail = Schemas["AssessmentDetail"];
export type AssessmentStatus = Assessment["status"];
export type BlueprintCheck = Schemas["BlueprintCheck"];
export type Offering = Schemas["OfferingOut"];

export const ak = {
  readiness: (courseId: string) => ["courses", courseId, "readiness"] as const,
  materials: (courseId: string) => ["courses", courseId, "materials"] as const,
  programmeOutcomes: (programmeId: string) => ["programmes", programmeId, "outcomes"] as const,
  questions: (courseId: string) => ["questions", { courseId }] as const,
  question: (id: string) => ["question", id] as const,
  blueprint: (assessmentId: string) => ["assessment", assessmentId, "blueprint"] as const,
};

function normaliseCourse(c: RawCourse): CourseDetail {
  return {
    ...c,
    units: c.units.map((u) => ({
      ...u,
      topics: (u.topics ?? []).map((t) => ({
        ...t,
        course_outcome_ids: t.course_outcome_ids ?? [],
        prerequisite_topic_ids: t.prerequisite_topic_ids ?? [],
      })),
    })),
  };
}

/** Course with units, topics, COs and CO–PO mappings (same cache entry as the shared useCourse). */
export function useCourseDetail(courseId: string | undefined) {
  return useQuery({
    queryKey: qk.course(courseId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/courses/{course_id}", { params: { path: { course_id: courseId! } } })),
    select: normaliseCourse,
    enabled: !!courseId,
  });
}

export function useReadiness(courseId: string | undefined) {
  return useQuery({
    queryKey: ak.readiness(courseId ?? ""),
    queryFn: () =>
      unwrap(api.GET("/api/v1/courses/{course_id}/readiness", { params: { path: { course_id: courseId! } } })),
    enabled: !!courseId,
  });
}

export function useMaterials(courseId: string | undefined) {
  return useQuery({
    queryKey: ak.materials(courseId ?? ""),
    queryFn: () =>
      unwrap(api.GET("/api/v1/courses/{course_id}/materials", { params: { path: { course_id: courseId! } } })),
    enabled: !!courseId,
  });
}

/** Every question of a course (pages through the API, 200 at a time). */
export function useQuestions(courseId: string | undefined) {
  return useQuery({
    queryKey: ak.questions(courseId ?? ""),
    queryFn: async () => {
      const all: Question[] = [];
      for (let offset = 0; ; offset += 200) {
        const page = await unwrap(
          api.GET("/api/v1/questions", { params: { query: { course_id: courseId!, limit: 200, offset } } }),
        );
        all.push(...page.items);
        if (all.length >= page.total || page.items.length === 0) break;
      }
      return all;
    },
    enabled: !!courseId,
  });
}

export function useQuestion(id: string | undefined) {
  return useQuery({
    queryKey: ak.question(id ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/questions/{question_id}", { params: { path: { question_id: id! } } })),
    enabled: !!id,
  });
}

/** Programme outcomes for every programme this faculty teaches the course under. */
export function useCourseProgrammeOutcomes(courseId: string | undefined) {
  const offerings = useOfferings();
  const programmeIds = [
    ...new Set(
      (offerings.data ?? [])
        .filter((o) => o.course_id === courseId && o.programme_id)
        .map((o) => o.programme_id as string),
    ),
  ];
  const results = useQueries({
    queries: programmeIds.map((pid) => ({
      queryKey: ak.programmeOutcomes(pid),
      queryFn: () =>
        unwrap(api.GET("/api/v1/programmes/{programme_id}/outcomes", { params: { path: { programme_id: pid } } })),
      staleTime: 5 * 60_000,
    })),
  });
  const outcomes = results.flatMap((r) => r.data ?? []);
  // Several programmes can share PO codes; keep each outcome once by id, ordered PO1, PO2 … PSO1.
  const unique = [...new Map(outcomes.map((o) => [o.id, o])).values()].sort((a, b) => poOrder(a.code) - poOrder(b.code));
  return {
    outcomes: unique,
    isLoading: offerings.isLoading || results.some((r) => r.isLoading),
    error: offerings.error ?? results.find((r) => r.error)?.error ?? null,
    noProgramme: !offerings.isLoading && programmeIds.length === 0,
  };
}

function poOrder(code: string): number {
  const n = Number(code.replace(/\D/g, "")) || 0;
  return code.startsWith("PSO") ? 100 + n : n;
}

export function useAssessmentDetail(id: string | undefined) {
  return useQuery({
    queryKey: qk.assessment(id ?? ""),
    queryFn: () =>
      unwrap(api.GET("/api/v1/assessments/{assessment_id}", { params: { path: { assessment_id: id! } } })),
    enabled: !!id,
  });
}

export function useBlueprint(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ak.blueprint(id ?? ""),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/assessments/{assessment_id}/blueprint-check", { params: { path: { assessment_id: id! } } }),
      ),
    enabled: !!id && enabled,
  });
}

/** All assessments across the faculty's classes, each tagged with its class. */
export function useAllAssessments() {
  const offerings = useOfferings();
  const results = useQueries({
    queries: (offerings.data ?? []).map((o) => ({
      queryKey: qk.assessments(o.id),
      queryFn: () => unwrap(api.GET("/api/v1/assessments", { params: { query: { offering_id: o.id } } })),
    })),
  });
  const byId = new Map((offerings.data ?? []).map((o) => [o.id, o]));
  const rows = results.flatMap((r) => r.data ?? []).map((a) => ({ ...a, offering: byId.get(a.offering_id) }));
  return {
    offerings: offerings.data ?? [],
    rows,
    isLoading: offerings.isLoading || results.some((r) => r.isLoading),
    error: offerings.error ?? results.find((r) => r.error)?.error ?? null,
    refetch: () => {
      void offerings.refetch();
      results.forEach((r) => void r.refetch());
    },
  };
}
