import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

test.describe("Admin courses", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/courses");
  });

  test("lists courses with L-T-P-C and searches", async ({ page }) => {
    const errors = trackPageErrors(page);
    const row = page.locator("tbody tr").filter({ hasText: "CY1101" });
    await expect(row).toContainText("Fundamentals of Chemistry");
    await expect(row).toContainText("3-1-0-4");
    await expect(row).toContainText("Sem 1");
    await expect(row).toContainText(/\d+ class/);

    await page.getByLabel("Search courses").fill("chem");
    await expect(row).toBeVisible();
    await page.getByLabel("Search courses").fill("zzz");
    await expect(page.getByText("No courses match “zzz”")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("validates and creates a course", async ({ page }) => {
    await page.getByRole("button", { name: "Create course" }).click();
    const dialog = page.getByRole("dialog", { name: "Create course" });
    await dialog.getByRole("button", { name: "Create course" }).click();
    await expect(dialog.getByText("2–16 characters")).toBeVisible();
    await expect(dialog.getByText("Enter the course title")).toBeVisible();

    await dialog.getByLabel("Lecture (L)").fill("12");
    await dialog.getByLabel("Credits (C)").fill("25");
    await dialog.getByRole("button", { name: "Create course" }).click();
    await expect(dialog.getByText("Lecture: 0–10 hours")).toBeVisible();
    await expect(dialog.getByText("0–20")).toBeVisible();

    await dialog.getByLabel("Course code").fill("cs1201");
    await dialog.getByLabel("Course title").fill("Data Structures");
    await dialog.getByLabel("Lecture (L)").fill("3");
    await dialog.getByLabel("Tutorial (T)").fill("0");
    await dialog.getByLabel("Practical (P)").fill("2");
    await dialog.getByRole("button", { name: "Use 4 credits" }).click();
    await expect(dialog.getByLabel("Credits (C)")).toHaveValue("4");
    await dialog.getByLabel("Semester").selectOption("3");
    await dialog.getByRole("button", { name: "Create course" }).click();
    await expectToast(page, "CS1201 Data Structures created");
    const row = page.locator("tbody tr").filter({ hasText: "CS1201" });
    await expect(row).toContainText("3-0-2-4");
    await expect(row).toContainText("Sem 3");
    await expect(row).toContainText("No classes");

    // Duplicate course code is rejected.
    await page.getByRole("button", { name: "Create course" }).click();
    await dialog.getByLabel("Course code").fill("CS1201");
    await dialog.getByLabel("Course title").fill("Again");
    await dialog.getByRole("button", { name: "Create course" }).click();
    await expect(page.getByRole("alert").last()).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  });

  test("row action opens Create class with the course chosen", async ({ page }) => {
    await page.getByRole("link", { name: "Create class for CY1101" }).click();
    await expect(page).toHaveURL(/\/admin\/classes\?new=1&course=/);
    const dialog = page.getByRole("dialog", { name: "Create class" });
    await expect(dialog.getByLabel("Course")).toHaveValue(/[0-9a-f-]{36}/);
    await expect(dialog.getByLabel("Course").locator("option:checked")).toHaveText(/CY1101/);
  });
});
