import { expect, type Page } from "@playwright/test";

import { login, USERS } from "../helpers";

export async function loginFaculty(page: Page): Promise<void> {
  await login(page, USERS.faculty);
}

/** Open CY1101 from My courses and return its id. */
export async function openCourse(page: Page, tab?: "Syllabus" | "Outcomes" | "Materials"): Promise<string> {
  await page.goto("/faculty/courses");
  await page.getByRole("link", { name: /CY1101/ }).click();
  await expect(page.getByRole("heading", { name: "Fundamentals of Chemistry" })).toBeVisible();
  const id = page.url().split("/courses/")[1].split("?")[0];
  if (tab) await page.getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
  return id;
}

export async function expectError(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.getByRole("alert").filter({ hasText: text }).first()).toBeVisible();
}

/** Call the API as the signed-in user (for test setup only). */
export async function apiAs<T>(page: Page, method: "GET" | "POST" | "PUT", path: string, data?: unknown): Promise<T> {
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem("pathwise.session") ?? "{}").token as string);
  const res = await page.request.fetch(`/api/v1${path}`, {
    method,
    data,
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.ok(), `${method} ${path} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()) as T;
}

interface CourseDetail {
  id: string;
  units: { title: string; topics: { id: string; title: string; course_outcome_ids: string[] }[] }[];
}

/** Create a draft question through the API and return its id. */
export async function createDraftQuestion(page: Page, stem: string, topicTitle = "Dilution"): Promise<string> {
  const courses = await apiAs<{ id: string; code: string }[]>(page, "GET", "/courses");
  const course = await apiAs<CourseDetail>(page, "GET", `/courses/${courses.find((c) => c.code === "CY1101")!.id}`);
  const topic = course.units.flatMap((u) => u.topics).find((t) => t.title === topicTitle)!;
  const q = await apiAs<{ id: string }>(page, "POST", "/questions", {
    course_id: course.id,
    topic_id: topic.id,
    course_outcome_id: topic.course_outcome_ids[0],
    question_type: "mcq_single",
    stem,
    difficulty: "hard",
    cognitive_demand: "application",
    bloom_level: 4,
    expected_time_seconds: 120,
    default_marks: 2,
    options: [
      { label: "A", body: "0.1 M", is_correct: true },
      { label: "B", body: "0.2 M", is_correct: false },
    ],
  });
  return q.id;
}
