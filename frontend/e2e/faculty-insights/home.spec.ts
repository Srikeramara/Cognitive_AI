import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";
import { createOverdueAssessment, createQuestionInReview, seeded } from "./support";

test.describe("Faculty home", () => {
  test("greets, lists to-dos with direct actions, highlights MSE-1 and shows class cards", async ({ page, request }) => {
    const errors = trackPageErrors(page);
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await expect(page).toHaveURL(/\/faculty$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Good (morning|afternoon|evening), Dr\. Iyer$/);

    const todo = page.getByRole("list", { name: "To-do list" });
    const draft = todo.getByRole("listitem").filter({ hasText: "Finish MSE-2" });
    await expect(draft).toBeVisible();
    await expect(draft.getByRole("link", { name: "Continue editing" })).toHaveAttribute("href", `/faculty/assessments/${s.mse2}`);
    const live = todo.getByRole("listitem").filter({ hasText: "QZ-3 · Quiz 3 · Solutions is live" });
    await expect(live.getByRole("link", { name: "View" })).toHaveAttribute("href", `/faculty/assessments/${s.qz3}`);

    const highlight = page.getByLabel("Latest insights");
    await expect(highlight.getByRole("heading", { name: "MSE-1 · Mid-Semester Examination 1" })).toBeVisible();
    await expect(highlight.getByText("Class average", { exact: true })).toBeVisible();
    await expect(highlight.getByText("Flagged questions", { exact: true })).toBeVisible();
    await expect(highlight.getByText("Mentoring suggestions", { exact: true })).toBeVisible();
    await expect(highlight.getByText("Released", { exact: true })).toBeVisible();

    const card = page.getByText("CY1101 · Section A").locator("xpath=ancestor::div[contains(@class,'rounded-2xl')][1]");
    await expect(card.getByText("Fundamentals of Chemistry")).toBeVisible();
    await expect(card.getByText("Odd Semester 2026-27")).toBeVisible();
    await expect(card.getByText("60 students")).toBeVisible();
    await expect(card.getByRole("link", { name: /Course/ })).toHaveAttribute("href", `/faculty/courses/${s.courseId}`);
    await card.getByRole("link", { name: "Students" }).click();
    await expect(page).toHaveURL(new RegExp(`/faculty/students\\?class=${s.offeringId}`));
    await expect(page.getByText("Showing 60 of 60 students")).toBeVisible();

    await page.goto("/faculty");
    await page.getByRole("link", { name: "Check flagged questions" }).click();
    await expect(page).toHaveURL(new RegExp(`/faculty/assessments/${s.mse1}/items\\?flagged=1`));
    await expect(page.getByRole("switch", { name: /Flagged only/ })).toHaveAttribute("aria-checked", "true");

    await page.goto("/faculty");
    await page.getByRole("link", { name: "Open class insights" }).click();
    await expect(page).toHaveURL(new RegExp(`/faculty/assessments/${s.mse1}/insights$`));
    await expect(page.getByRole("heading", { name: "MSE-1 · Mid-Semester Examination 1" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("questions awaiting review appear with a review button", async ({ page, request }) => {
    const s = await seeded(request);
    await createQuestionInReview(request, s);
    await login(page, USERS.faculty);
    const row = page.getByRole("list", { name: "To-do list" }).getByRole("listitem").filter({ hasText: "awaiting review" });
    await expect(row).toContainText("1 question awaiting review");
    await expect(row.getByRole("link", { name: "Review questions" })).toHaveAttribute(
      "href",
      `/faculty/questions?course=${s.courseId}&status=in_review`,
    );
  });

  test("an overdue assessment goes close → run analysis → release from the to-do list", async ({ page, request }) => {
    const errors = trackPageErrors(page);
    const s = await seeded(request);
    const id = await createOverdueAssessment(request, s, "E2E-1");
    await login(page, USERS.faculty);
    const todo = page.getByRole("list", { name: "To-do list" });

    const close = todo.getByRole("listitem").filter({ hasText: "Close E2E-1" });
    await expect(close).toContainText("window ended");
    await close.getByRole("button", { name: "Close now" }).click();
    const dialog = page.getByRole("dialog", { name: "Close E2E-1?" });
    await expect(dialog).toContainText("submitted automatically");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await close.getByRole("button", { name: "Close now" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close assessment" }).click();
    await expectToast(page, "E2E-1 is closed. Run the analysis next.");

    const analyse = todo.getByRole("listitem").filter({ hasText: "Run the analysis for E2E-1" });
    await expect(analyse).toBeVisible();
    const release = todo.getByRole("listitem").filter({ hasText: "Release results for E2E-1" });
    await expect(release.getByRole("link", { name: "Review insights" })).toHaveAttribute("href", `/faculty/assessments/${id}/insights`);
    await analyse.getByRole("button", { name: "Run analysis" }).click();
    await expectToast(page, "no submitted attempts to analyse yet");
    await expect(analyse).toBeHidden(); // ran on zero submissions: nothing more to analyse
    await expect(page).toHaveURL(/\/faculty$/);

    await release.getByRole("button", { name: "Release results" }).click();
    const confirm = page.getByRole("dialog", { name: "Release results for E2E-1?" });
    await expect(confirm).toContainText("can't be undone");
    await confirm.getByRole("button", { name: "Release results" }).click();
    await expectToast(page, "Results released for E2E-1");
    await expect(todo.getByText("E2E-1")).toHaveCount(0);

    // The class insights page explains that there was nothing to analyse.
    await page.goto(`/faculty/assessments/${id}/insights`);
    await expect(page.getByText("No submissions to analyse")).toBeVisible();
    await expect(page.getByRole("button", { name: "Re-run analysis" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
