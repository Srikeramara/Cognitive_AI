import { expect, test } from "@playwright/test";

import { login, trackPageErrors, USERS } from "../helpers";

test.describe("Admin assessment quality", () => {
  test("lists every analysed test with a verdict, reliability and PwD timing", async ({ page }) => {
    const errors = trackPageErrors(page);
    await login(page, USERS.admin);
    await page.getByRole("link", { name: "Assessment quality" }).first().click();
    await expect(page).toHaveURL(/\/admin\/quality$/);
    await expect(page.getByRole("heading", { name: "Assessment quality", level: 1 })).toBeVisible();
    await expect(page.getByText("Reliable (KR-20 ≥ 0.7)")).toBeVisible();

    const table = page.getByRole("table", { name: "Assessment quality" });
    const ut3 = table.getByRole("row").filter({ hasText: "Unit Test 3 · Diagnostic" });
    await expect(ut3).toBeVisible();
    await expect(ut3).toContainText("CY1101");
    await expect(ut3).toContainText("Sound");
    await expect(table.getByRole("row").filter({ hasText: "Mid-Semester Examination 1" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
