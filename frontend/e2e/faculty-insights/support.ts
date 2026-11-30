/** API helpers for the faculty insight specs: look up seeded ids and set up states through the real API. */
import { expect, type APIRequestContext } from "@playwright/test";

import { PASSWORD, USERS } from "../helpers";

export const API = "/api/v1";

export async function apiToken(request: APIRequestContext, email: string = USERS.faculty): Promise<string> {
  const res = await request.post(`${API}/auth/login`, {
    data: { institution_code: "AIT", email, password: PASSWORD },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).access_token as string;
}

export async function apiGet<T>(request: APIRequestContext, token: string, path: string): Promise<T> {
  const res = await request.get(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.ok(), `${path} → ${res.status()}`).toBeTruthy();
  return (await res.json()) as T;
}

export async function apiSend<T>(
  request: APIRequestContext,
  token: string,
  method: "post" | "put",
  path: string,
  data?: unknown,
): Promise<T> {
  const res = await request[method](`${API}${path}`, { headers: { Authorization: `Bearer ${token}` }, data });
  expect(res.ok(), `${method} ${path} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()) as T;
}

interface Offering {
  id: string;
  course_id: string;
}
interface Assessment {
  id: string;
  short_code: string | null;
  title: string;
  status: string;
}
interface ScatterPoint {
  attempt_id: string;
  student_id: string;
  full_name: string;
}

export interface Seeded {
  token: string;
  offeringId: string;
  courseId: string;
  mse1: string;
  qz3: string;
  mse2: string;
  arjunId: string;
  arjunAttempt: string;
  ananyaAttempt: string;
}

/** Ids of the seeded class, assessments and Arjun Sharma's MSE-1 attempt. */
export async function seeded(request: APIRequestContext): Promise<Seeded> {
  const token = await apiToken(request);
  const [offering] = await apiGet<Offering[]>(request, token, "/offerings");
  const assessments = await apiGet<Assessment[]>(request, token, `/assessments?offering_id=${offering.id}`);
  const by = (code: string) => assessments.find((a) => a.short_code === code)!.id;
  const mse1 = by("MSE-1");
  const insights = await apiGet<{ scatter: ScatterPoint[] }>(request, token, `/assessments/${mse1}/class-insights`);
  const arjun = insights.scatter.find((s) => s.full_name === "Arjun Sharma")!;
  const ananya = insights.scatter.find((s) => s.full_name === "Ananya Rao")!;
  return {
    token,
    offeringId: offering.id,
    courseId: offering.course_id,
    mse1,
    qz3: by("QZ-3"),
    mse2: by("MSE-2"),
    arjunId: arjun.student_id,
    arjunAttempt: arjun.attempt_id,
    ananyaAttempt: ananya.attempt_id,
  };
}

/** Create and publish an assessment whose window has already ended (so it needs closing). */
export async function createOverdueAssessment(
  request: APIRequestContext,
  s: Seeded,
  shortCode: string,
): Promise<string> {
  const questions = await apiGet<{ items: { id: string }[] }>(
    request,
    s.token,
    `/questions?course_id=${s.courseId}&status=approved&limit=3`,
  );
  const day = 24 * 3600_000;
  const created = await apiSend<{ id: string }>(request, s.token, "post", "/assessments", {
    offering_id: s.offeringId,
    title: `Practice check ${shortCode}`,
    short_code: shortCode,
    assessment_type: "quiz",
    duration_minutes: 10,
    opens_at: new Date(Date.now() - 2 * day).toISOString(),
    closes_at: new Date(Date.now() - day).toISOString(),
  });
  await apiSend(request, s.token, "put", `/assessments/${created.id}/items`, {
    items: questions.items.slice(0, 2).map((q) => ({ question_id: q.id })),
  });
  await apiSend(request, s.token, "post", `/assessments/${created.id}/publish`);
  return created.id;
}

/** Put a fresh copy of an approved question into the review queue. */
export async function createQuestionInReview(request: APIRequestContext, s: Seeded): Promise<void> {
  const page = await apiGet<{ items: Record<string, unknown>[] }>(
    request,
    s.token,
    `/questions?course_id=${s.courseId}&status=approved&limit=50`,
  );
  const src = page.items.find((q) => q.question_type === "mcq_single")!;
  const options = (src.options as { label: string; body: string; is_correct: boolean }[]).map((o) => ({
    label: o.label,
    body: o.body,
    is_correct: o.is_correct,
  }));
  const q = await apiSend<{ id: string }>(request, s.token, "post", "/questions", {
    course_id: s.courseId,
    topic_id: src.topic_id,
    course_outcome_id: src.course_outcome_id,
    question_type: "mcq_single",
    stem: `Review copy: ${src.stem as string}`,
    difficulty: src.difficulty,
    cognitive_demand: src.cognitive_demand,
    bloom_level: src.bloom_level,
    expected_time_seconds: src.expected_time_seconds,
    default_marks: src.default_marks,
    options,
  });
  await apiSend(request, s.token, "post", `/questions/${q.id}/status`, { status: "in_review" });
}
