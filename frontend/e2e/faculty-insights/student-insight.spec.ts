import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";
import { apiGet, apiSend, apiToken, seeded } from "./support";

test.describe("Student insight", () => {
  test("shows Arjun's indicator, findings, marks impact, topics, confidence, path, AI preview and replay", async ({ page, request }) => {
    const errors = trackPageErrors(page);
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/attempts/${s.arjunAttempt}`);

    await expect(page.getByRole("heading", { level: 1 })).toContainText("Arjun Sharma");
    await expect(page.getByText(/Roll no\. 24CSE1047/)).toBeVisible();
    await expect(page.getByText("40/50")).toBeVisible();
    await expect(page.getByText("Correct but slow").first()).toBeVisible();
    await expect(page.getByText("Deterministic engine · for faculty review, not a diagnosis")).toBeVisible();
    await expect(page.getByText(/^Indicator: correct but slow/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Can these marks be trusted?" })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "20/25 questions correct (80%)." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Other possible explanations" })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "A deliberate, careful checking style." })).toBeVisible();
    await expect(page.getByText("Limiting reagent", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Focus next:")).toBeVisible();
    await expect(page.getByText("Sure but incorrect")).toBeVisible();
    await expect(page.getByText("Unsure and incorrect")).toBeVisible();
    await expect(page.getByRole("paragraph").filter({ hasText: /^Q12$/ })).toBeVisible();
    await expect(page.getByRole("img", { name: "Time spent on each question, coloured by result" })).toBeVisible();
    await expect(page.getByText("What Arjun sees")).toBeVisible();
    // Engine v2: ranked findings, where the marks went, and what an AI model would see (nothing is sent).
    await expect(page.getByRole("heading", { name: "What the engine found" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Where the marks went" })).toBeVisible();
    await expect(page.getByText(/marks lost/).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "What an AI model would see" })).toBeVisible();
    await expect(page.getByText("AI off")).toBeVisible();

    // Replay: select a block, step through visits.
    const replay = page.getByRole("group", { name: "Attempt replay timeline" });
    await replay.getByRole("button", { name: /^Visit 1: Q1,/ }).click();
    await expect(page.getByText(/^Visit 1 of \d+ · Q1$/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Previous visit" })).toBeDisabled();
    await page.getByRole("button", { name: "Next visit" }).click();
    await expect(page.getByText(/^Visit 2 of \d+ · Q2$/)).toBeVisible();
    await page.getByRole("button", { name: "Previous visit" }).click();
    await expect(page.getByText(/^Visit 1 of \d+ · Q1$/)).toBeVisible();
    await expect(replay.getByRole("button", { name: /revisit/ }).first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("feedback buttons save and show the saved state", async ({ page, request }) => {
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/attempts/${s.arjunAttempt}`);
    const state = page.getByTestId("feedback-state");
    await expect(state).toHaveText("No feedback given yet.");
    await page.getByRole("button", { name: "Matches" }).click();
    await expectToast(page, "Thanks, your feedback has been recorded.");
    await expect(state).toContainText("Saved: Matches");
    await expect(page.getByRole("button", { name: "Matches" })).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(page.getByTestId("feedback-state")).toContainText("Saved: Matches");
    await page.getByRole("button", { name: "Partly" }).click();
    await expect(page.getByTestId("feedback-state")).toContainText("Saved: Partly");
    await page.getByRole("button", { name: "Doesn't fit" }).click();
    await expect(page.getByTestId("feedback-state")).toContainText("Saved: Doesn't fit");
    await expect(page.getByRole("button", { name: "Doesn't fit" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Matches" })).toHaveAttribute("aria-pressed", "false");
  });

  test("private mentoring notes validate, save and list newest first", async ({ page, request }) => {
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/attempts/${s.arjunAttempt}`);
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText("Write something before saving.")).toBeVisible();
    await page.getByLabel("New note").fill("Talked after class: travels 2 hours by train. Agreed on 15-minute timed sets twice a week.");
    await page.getByRole("button", { name: "Save note" }).click();
    await expectToast(page, "Note saved. Only you can see it.");
    await expect(page.getByLabel("New note")).toHaveValue("");
    const notes = page.getByRole("list", { name: "Saved notes" });
    await expect(notes.getByRole("listitem").first()).toContainText("travels 2 hours by train");

    // The note also appears on the student's profile.
    await page.getByRole("link", { name: "Student profile" }).click();
    await expect(page).toHaveURL(new RegExp(`/faculty/classes/${s.offeringId}/students/${s.arjunId}$`));
    await expect(page.getByRole("list", { name: "Saved notes" })).toContainText("travels 2 hours by train");
  });

  test("shows a warning when the student said the feedback doesn't fit", async ({ page, request }) => {
    const s = await seeded(request);
    const insight = await apiGet<{ id: string }>(request, s.token, `/attempts/${s.arjunAttempt}/insight`);
    const studentToken = await apiToken(request, USERS.student);
    await apiSend(request, studentToken, "post", `/insights/${insight.id}/flag`);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/attempts/${s.arjunAttempt}`);
    await expect(page.getByText("Arjun said this doesn't sound like them")).toBeVisible();
  });

  test("an attempt without an insight shows a helpful message", async ({ page }) => {
    await login(page, USERS.faculty);
    await page.goto("/faculty/attempts/00000000-0000-4000-8000-000000000000");
    await expect(page.getByText("No insight for this attempt yet")).toBeVisible();
    await page.getByRole("link", { name: "Back to students" }).click();
    await expect(page).toHaveURL(/\/faculty\/students$/);
  });
});
