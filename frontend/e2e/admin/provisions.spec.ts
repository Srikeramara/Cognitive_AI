import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

test.describe("Admin PwD provisions", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/provisions");
  });

  test("finds a student and shows their existing provision", async ({ page }) => {
    const errors = trackPageErrors(page);
    await expect(page.getByText("Search for a student to begin")).toBeVisible();
    await expect(page.getByText("How the time multiplier works")).toBeVisible();
    await expect(page.getByText(/timing analytics/)).toBeVisible();

    await page.getByLabel("Search students").fill("zzznobody");
    await expect(page.getByText("No students match “zzznobody”")).toBeVisible();

    await page.getByLabel("Search students").fill("24CSE1008");
    await page.getByRole("list", { name: "Matching students" }).getByRole("button").first().click();
    await expect(page).toHaveURL(/student=/);
    const provisions = page.getByRole("list", { name: "Provisions" });
    await expect(provisions).toContainText("Compensatory time");
    await expect(provisions).toContainText("1.333× time");
    await expect(provisions).toContainText("Active");
    expect(errors).toEqual([]);
  });

  test("adds a provision with validation and the UGC preset", async ({ page }) => {
    await page.getByLabel("Search students").fill("24CSE1020");
    await page.getByRole("button", { name: /Fatima Sheikh/ }).click();
    await expect(page.getByText("No provisions recorded")).toBeVisible();

    await page.getByRole("button", { name: "Add provision" }).click();
    const form = page.getByRole("form", { name: "Add provision" });
    await expect(form.getByLabel("Time multiplier")).toHaveValue("1.333");
    await expect(form.getByText("A 60-minute test becomes 80 minutes.")).toBeVisible();

    await form.getByLabel("Time multiplier").fill("5");
    await form.getByLabel("Valid from").fill("2026-12-01");
    await form.getByLabel("Valid to").fill("2026-11-01");
    await form.getByRole("button", { name: "Save provision" }).click();
    await expect(form.getByText("Enter a value from 1.0 (no extra time) to 3.0")).toBeVisible();
    await expect(form.getByText("End date can't be before the start date")).toBeVisible();

    await form.getByRole("button", { name: "No extra time (1.0×)" }).click();
    await expect(form.getByLabel("Time multiplier")).toHaveValue("1");
    await form.getByRole("button", { name: "UGC compensatory time: 20 min per hour (1.333×)" }).click();
    await expect(form.getByLabel("Time multiplier")).toHaveValue("1.333");
    await form.getByLabel("Valid from").fill("2026-07-15");
    await form.getByLabel("Valid to").fill("2027-06-30");
    await form.getByLabel("Source").fill("PwD Cell (certificate 2026/114)");
    await form.getByLabel("Notes").fill("Also seat near the door.");
    await form.getByRole("button", { name: "Save provision" }).click();
    await expectToast(page, "Compensatory time provision added");
    await expect(form).toBeHidden();
    const provisions = page.getByRole("list", { name: "Provisions" });
    await expect(provisions).toContainText("1.333× time");
    await expect(provisions).toContainText("15 Jul 2026 – 30 Jun 2027");
    await expect(provisions).toContainText("PwD Cell (certificate 2026/114)");
    await expect(provisions).toContainText("Also seat near the door.");

    // A scribe provision without extra time, then cancel an unsaved form.
    await page.getByRole("button", { name: "Add provision" }).click();
    await form.getByLabel("Kind").selectOption("scribe");
    await form.getByRole("button", { name: "No extra time (1.0×)" }).click();
    await form.getByRole("button", { name: "Save provision" }).click();
    await expectToast(page, "Scribe provision added");
    await expect(provisions.getByRole("listitem")).toHaveCount(2);
    await page.getByRole("button", { name: "Add provision" }).click();
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(form).toBeHidden();
  });
});
