import { expect, test } from "@playwright/test";

import { login, trackPageErrors, USERS } from "../helpers";
import { seeded } from "./support";

test("@mobile faculty can go from home to a student's insight on a phone without horizontal scrolling", async ({ page, request }) => {
  const errors = trackPageErrors(page);
  const s = await seeded(request);
  await login(page, USERS.faculty);
  const noOverflow = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await expect(page.getByRole("list", { name: "To-do list" })).toBeVisible();
  await noOverflow();
  await page.getByRole("link", { name: "Open class insights" }).click();
  await expect(page.getByRole("img", { name: /Students by accuracy and pace/ })).toBeVisible();
  await noOverflow();

  await page.goto(`/faculty/assessments/${s.mse1}/items?flagged=1&item=19`);
  await expect(page.locator('[data-item="19"]').getByText(/Review the wording/)).toBeVisible();
  await noOverflow();

  await page.goto(`/faculty/attempts/${s.ananyaAttempt}`);
  await expect(page.getByRole("group", { name: "Attempt replay timeline" })).toBeVisible();
  await noOverflow();
  await page.getByRole("button", { name: "Matches" }).click();
  await expect(page.getByTestId("feedback-state")).toContainText("Saved: Matches");

  await page.goto(`/faculty/classes/${s.offeringId}/students/${s.arjunId}`);
  await expect(page.getByRole("table", { name: "Assessments taken" })).toBeVisible();
  await noOverflow();
  expect(errors).toEqual([]);
});
