import { expect, test } from "@playwright/test";

import { login, trackPageErrors, USERS } from "../helpers";

test("admin sees writing-integrity evidence across the institute and opens an assessment", async ({ page }) => {
  const errors = trackPageErrors(page);
  await login(page, USERS.admin);
  await page.getByRole("link", { name: "Writing integrity" }).first().click();
  await expect(page.getByRole("heading", { name: "Writing integrity", level: 1 })).toBeVisible();
  await expect(page.getByText(/never change marks or label a student/)).toBeVisible();
  const row = page.getByRole("table", { name: "Writing integrity by assessment" }).getByRole("row").filter({ hasText: "CT-2 · Class Test 2" });
  await expect(row.getByRole("cell").nth(2)).toHaveText("3"); // strong
  await expect(row.getByRole("cell").nth(4)).toHaveText("1"); // weak
  await row.getByRole("link").click();
  await expect(page.getByRole("list", { name: "Similar answers" }).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("list", { name: "Answers with a sign" }).getByRole("link")).toHaveCount(0); // admins see names, not attempts
  expect(errors).toEqual([]);
});

test("admin sets how long students may ask for a re-mark", async ({ page }) => {
  await login(page, USERS.admin);
  await page.goto("/admin/settings");
  const field = page.getByLabel("Revaluation requests");
  await expect(field).toHaveValue("7");
  await field.selectOption({ label: "15 days after results" });
  await page.getByRole("button", { name: "Save exam and sign-in rules" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Exam and sign-in rules saved." }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Revaluation requests")).toHaveValue("15");
});
