import { expect, test } from "@playwright/test";

import { login, trackPageErrors, USERS } from "../helpers";
import { seeded } from "./support";

test.describe("Students and student profile", () => {
  test("roster search by name and roll, pattern filter, and navigation to the profile", async ({ page, request }) => {
    const errors = trackPageErrors(page);
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto("/faculty/students");
    await expect(page).toHaveURL(/\/faculty\/students$/);
    await expect(page.getByLabel("Class")).toHaveValue(s.offeringId);
    await expect(page.getByText("Showing 60 of 60 students")).toBeVisible();
    const table = page.getByRole("table", { name: "Class roster" });

    await page.getByLabel("Search students").fill("sneha");
    await expect(page.getByText("Showing 1 of 60 students")).toBeVisible();
    await expect(table).toContainText("Sneha Patil");
    await page.getByLabel("Search students").fill("24CSE1047");
    await expect(table.getByRole("link", { name: "Arjun Sharma" })).toBeVisible();
    await expect(table).toContainText("Correct but slow");

    await page.getByLabel("Search students").fill("nobody-here");
    await expect(page.getByText("No students match")).toBeVisible();
    await page.getByLabel("Search students").fill("");

    await expect(page.getByText("Showing 60 of 60 students")).toBeVisible();
    await page.getByLabel("Latest pattern").selectOption("correct_but_slow");
    await expect(page.getByText("Showing 60 of 60 students")).toBeHidden();
    const filtered = Number((await page.getByText(/Showing \d+ of 60 students/).innerText()).match(/Showing (\d+)/)![1]);
    expect(filtered).toBeGreaterThan(0);
    expect(filtered).toBeLessThan(60);
    await expect(table.getByRole("link", { name: "Arjun Sharma" })).toBeVisible();
    await page.getByLabel("Latest pattern").selectOption("");

    await page.getByLabel("Search students").fill("Arjun");
    await table.getByRole("link", { name: "Arjun Sharma" }).click();
    await expect(page).toHaveURL(new RegExp(`/faculty/classes/${s.offeringId}/students/${s.arjunId}$`));
    expect(errors).toEqual([]);
  });

  test("profile shows progress charts, assessments with patterns, topic mastery and notes", async ({ page, request }) => {
    const errors = trackPageErrors(page);
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/classes/${s.offeringId}/students/${s.arjunId}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Arjun Sharma");
    await expect(page.getByText(/Roll no\. 24CSE1047 · CY1101 Fundamentals of Chemistry · Section A/)).toBeVisible();
    await expect(page.getByRole("img", { name: /^Marks \(%\)\. UT-1: 60%/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Time taken vs expected\./ })).toBeVisible();
    await expect(page.getByText(/has repeated in the last 3 analysed assessments/)).toBeVisible();

    const table = page.getByRole("table", { name: "Assessments taken" });
    for (const code of ["UT-1", "UT-2", "MSE-1"]) await expect(table).toContainText(code);
    await expect(table).toContainText("Slow and incorrect");
    await expect(page.getByRole("table", { name: "Topic accuracy by assessment" }).getByRole("rowheader", { name: "Limiting reagent" })).toBeVisible();
    await expect(page.getByText("Mentoring notes")).toBeVisible();

    await page.getByRole("link", { name: "Open MSE-1 insight" }).click();
    await expect(page).toHaveURL(new RegExp(`/faculty/attempts/${s.arjunAttempt}$`));
    await page.getByRole("link", { name: "Student profile" }).click();
    await page.getByRole("link", { name: "All students" }).click();
    await expect(page).toHaveURL(new RegExp(`/faculty/students\\?class=${s.offeringId}`));
    expect(errors).toEqual([]);
  });

  test("the PwD student's profile shows their compensatory time", async ({ page, request }) => {
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/students?class=${s.offeringId}&q=24CSE1008`);
    await page.getByRole("table", { name: "Class roster" }).getByRole("link").first().click();
    await expect(page.getByText(/PwD compensatory time 1\.33×/)).toBeVisible();
  });
});
