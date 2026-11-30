import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";
import { seeded } from "./support";

test.describe("Class insights", () => {
  test("shows stats, next steps, scatter, heatmap and CO attainment for MSE-1", async ({ page, request }) => {
    const errors = trackPageErrors(page);
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/assessments/${s.mse1}/insights`);

    await expect(page.getByRole("heading", { name: "MSE-1 · Mid-Semester Examination 1" })).toBeVisible();
    await expect(page.getByText("CY1101 · Section A · Odd Semester 2026-27")).toBeVisible();
    await expect(page.getByRole("link", { name: "Item analysis", exact: true })).toHaveAttribute("href", `/faculty/assessments/${s.mse1}/items`);
    await expect(page.getByRole("link", { name: "Assessment page" })).toHaveAttribute("href", `/faculty/assessments/${s.mse1}`);
    for (const label of ["Class average", "Median time", "Submissions", "Concept vs application"]) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(page.getByText(/^\d+\/60$/)).toBeVisible();

    // Next steps: the ambiguous item comes first, with its evidence.
    await expect(page.getByText("Check Q19 before re-teaching Limiting reagent")).toBeVisible();
    await expect(page.getByText(/possibly ambiguous/).first()).toBeVisible();

    // Scatter: every plotted dot links to a student insight.
    const scatter = page.getByRole("img", { name: /Students by accuracy and pace/ });
    await expect(scatter).toBeVisible();
    const arjun = page.getByRole("link", { name: /^Arjun Sharma \(24CSE1047\): .* Open insight$/ });
    await expect(arjun).toHaveAttribute("href", `/faculty/attempts/${s.arjunAttempt}`);

    // Heatmap and CO attainment with the NBA rule.
    const heat = page.getByRole("table", { name: "Class accuracy by topic and question type" });
    await expect(heat.getByRole("rowheader", { name: "Limiting reagent" })).toBeVisible();
    await expect(page.locator("[data-co=CO3]")).toContainText(/Level [0-3]/);
    await expect(page.locator("[data-co=CO3]")).toContainText("Solve stoichiometric problems");
    await expect(page.getByText(/NBA direct attainment: a student attains a CO/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("pattern filter dims the scatter and filters mentoring suggestions; persistent toggle and show all work", async ({ page, request }) => {
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/assessments/${s.mse1}/insights`);
    const list = page.getByRole("list", { name: "Suggested mentoring sessions" });
    await expect(list.getByRole("listitem").first()).toBeVisible();
    await expect(page.getByText(/^Showing 6 of \d+$/)).toBeVisible();

    const scatterFilter = page.getByRole("group", { name: "Filter by learning pattern" }).first();
    await scatterFilter.getByRole("button", { name: /Correct but slow/ }).click();
    await expect(scatterFilter.getByRole("button", { name: /Correct but slow/ })).toHaveAttribute("aria-pressed", "true");
    // Dimmed dots leave the tab order; matching ones stay.
    await expect(page.locator('a[data-pattern="fluent"]').first()).toHaveAttribute("tabindex", "-1");
    await expect(page.locator('a[data-pattern="correct_but_slow"]').first()).toHaveAttribute("tabindex", "0");
    await expect(page.getByText(/Showing \d+ of \d+ · Correct but slow/)).toBeVisible();
    for (const item of await list.locator(":scope > li").all()) {
      await expect(item).toHaveAttribute("data-pattern", "correct_but_slow");
    }
    // Show all, then fewer.
    const showAll = page.getByRole("button", { name: /^Show all \d+$/ });
    await showAll.click();
    await expect(page.getByRole("button", { name: "Show fewer" })).toBeVisible();
    const count = Number((await page.getByText(/Showing \d+ of \d+ · Correct but slow/).innerText()).match(/of (\d+)/)![1]);
    await expect(list.locator(":scope > li")).toHaveCount(count);
    await page.getByRole("button", { name: "Show fewer" }).click();
    await expect(list.locator(":scope > li")).toHaveCount(6);

    // Persistent only: every listed student shows the pattern in 2+ assessments.
    await page.getByRole("switch", { name: /Persistent only/ }).click();
    await expect(page.getByText(/· persistent only/)).toBeVisible();
    for (const badge of await list.getByText(/Seen in \d+ assessments?/).all()) {
      await expect(badge).not.toHaveText("Seen in 1 assessment");
    }
    // "All students" clears the pattern filter.
    await scatterFilter.getByRole("button", { name: /All students/ }).click();
    await expect(page.getByText(/· Correct but slow/)).toHaveCount(0);

    // Next step button jumps to the matching students.
    await page.getByRole("button", { name: "Show these students" }).click();
    await expect(page.getByText(/Showing \d+ of \d+ · Correct but slow/)).toBeVisible();

    // Suggestion → student insight.
    const first = list.locator(":scope > li").first();
    const name = await first.getByRole("link").first().innerText();
    await first.getByRole("link", { name: "Open insight" }).click();
    await expect(page).toHaveURL(/\/faculty\/attempts\//);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(name);
  });

  test("re-running the analysis refreshes the data and keeps working", async ({ page, request }) => {
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/assessments/${s.mse1}/insights`);
    await page.getByRole("button", { name: "Re-run analysis" }).click();
    await expectToast(page, /Analysis complete: \d+ attempts and 25 questions analysed/);
    await expect(page.getByText("Check Q19 before re-teaching Limiting reagent")).toBeVisible();
  });

  test("open assessments explain why there is no analysis and link to the assessment page", async ({ page, request }) => {
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/assessments/${s.qz3}/insights`);
    await expect(page.getByText("This assessment is still open")).toBeVisible();
    await expect(page.getByText(/Students can submit until/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the assessment page" })).toHaveAttribute("href", `/faculty/assessments/${s.qz3}`);

    await page.goto(`/faculty/assessments/${s.mse2}/insights`);
    await expect(page.getByText("This assessment is still a draft")).toBeVisible();

    await page.goto("/faculty/assessments/00000000-0000-4000-8000-000000000000/insights");
    await expect(page.getByText("Couldn't load this")).toBeVisible();
  });
});
