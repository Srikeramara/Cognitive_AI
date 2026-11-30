import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

test.describe("Admin exam and sign-in rules", () => {
  test("sets the longest test, suggested lengths and sign-in rules, with validation", async ({ page }) => {
    const errors = trackPageErrors(page);
    await login(page, USERS.admin);
    await page.goto("/admin/settings");
    await expect(page.getByRole("heading", { name: "Exams and sign-in" })).toBeVisible();

    const longest = page.getByLabel("Longest test faculty can set");
    await expect(longest).toHaveValue("240"); // 4 h by default
    await expect(page.getByLabel("End-semester")).toHaveValue("180");

    // A suggested length can't exceed the limit.
    await longest.selectOption({ label: "2 h 30 min" });
    await expect(page.getByRole("alert")).toContainText("End-semester: must be between 5 minutes and 2 h 30 min");
    await expect(page.getByRole("button", { name: "Save exam and sign-in rules" })).toBeDisabled();

    // JEE-style: 3-hour papers, up to 6 hours allowed.
    await longest.selectOption({ label: "6 h" });
    await page.getByLabel("Mid-semester").fill("150");
    await expect(page.locator("p", { hasText: /^2 h 30 min$/ })).toBeVisible(); // the hint under Mid-semester
    await page.getByLabel("“Keep me signed in” on personal devices").selectOption({ label: "14 days" });
    await page.getByLabel("Shared and lab computers: sign out after").selectOption({ label: "30 min without activity" });
    await page.getByRole("button", { name: "Save exam and sign-in rules" }).click();
    await expectToast(page, "Exam and sign-in rules saved.");

    await page.reload();
    await expect(page.getByLabel("Longest test faculty can set")).toHaveValue("360");
    await expect(page.getByLabel("Mid-semester")).toHaveValue("150");
    await expect(page.getByLabel("“Keep me signed in” on personal devices")).toHaveValue("14");
    await expect(page.getByLabel("Shared and lab computers: sign out after")).toHaveValue("30");
    expect(errors).toEqual([]);
  });
});
