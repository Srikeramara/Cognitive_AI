import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

test.describe("Admin classes & enrolment", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/classes");
  });

  test("lists classes, filters by term and opens a class roster", async ({ page }) => {
    const errors = trackPageErrors(page);
    const row = page.locator("tbody tr").filter({ hasText: "CY1101" });
    await expect(row).toContainText("Odd Semester 2026-27");
    await expect(row).toContainText("Sec A");
    await expect(row).toContainText("Dr. Meera Iyer");
    await expect(row).toContainText("60");

    await page.getByLabel("Term").selectOption({ label: "Odd Semester 2026-27" });
    await expect(row).toBeVisible();
    await page.getByLabel("Term").selectOption({ label: "All terms" });

    await row.getByRole("cell", { name: "Dr. Meera Iyer" }).click();
    await expect(page).toHaveURL(/\/admin\/classes\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "CY1101 · Section A" })).toBeVisible();
    await expect(page.getByText("60 students enrolled")).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(60);

    await page.getByLabel("Search roster").fill("24CSE1047");
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.getByRole("cell", { name: "Arjun Sharma" })).toBeVisible();
    await page.getByLabel("Search roster").fill("fatima");
    await expect(page.getByRole("cell", { name: "Fatima Sheikh" })).toBeVisible();
    await page.getByLabel("Search roster").fill("nobody-here");
    await expect(page.getByText("No students match “nobody-here”")).toBeVisible();

    await page.getByRole("link", { name: "Classes" }).last().click();
    await expect(page).toHaveURL(/\/admin\/classes$/);
    expect(errors).toEqual([]);
  });

  test("create class validates, rejects a duplicate section, then creates and enrols", async ({ page }) => {
    await page.getByRole("button", { name: "Create class" }).click();
    const dialog = page.getByRole("dialog", { name: "Create class" });
    await expect(dialog.getByLabel("Term")).not.toHaveValue(""); // latest term preselected
    await dialog.getByRole("button", { name: "Create class" }).click();
    await expect(dialog.getByText("Choose a course", { exact: true })).toBeVisible();
    await expect(dialog.getByText("1–8 characters")).toBeVisible();
    await expect(dialog.getByText("Choose who teaches this class")).toBeVisible();

    await dialog.getByLabel("Course").selectOption({ label: "CY1101 · Fundamentals of Chemistry" });
    await dialog.getByLabel("Term").selectOption({ label: "Odd Semester 2026-27" });
    await dialog.getByLabel("Section").fill("A");
    await dialog.getByLabel("Faculty").selectOption({ index: 1 });
    await dialog.getByRole("button", { name: "Create class" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already has that section" })).toBeVisible();

    await dialog.getByLabel("Section").fill("b");
    await dialog.getByLabel("Programme").selectOption({ label: "BTECH-CSE · B.Tech Computer Science & Engineering" });
    await dialog.getByRole("button", { name: "Create class" }).click();
    await expectToast(page, "CY1101 section B created");
    await expect(page.getByRole("heading", { name: "CY1101 · Section B" })).toBeVisible();
    await expect(page.getByText("No students enrolled yet")).toBeVisible();

    // Enrol: validation, then mixed results.
    await page.getByRole("button", { name: "Enrol students" }).first().click();
    const enrol = page.getByRole("dialog", { name: "Enrol students" });
    await enrol.getByRole("button", { name: "Enrol", exact: true }).click();
    await expect(enrol.getByText("Paste at least one roll number")).toBeVisible();
    await enrol.getByLabel("Roll numbers").fill("24cse1001, 24CSE1002\n24CSE1003 24CSE1003; 99XYZ999");
    await expect(enrol.getByText("4 unique roll numbers detected")).toBeVisible();
    await enrol.getByRole("button", { name: "Enrol 4 students" }).click();
    await expectToast(page, "3 students enrolled");
    const result = enrol.getByTestId("enrol-result");
    await expect(result.getByText("Enrolled", { exact: true }).locator("..")).toContainText("3");
    await expect(result.getByText("Not found", { exact: true }).locator("..")).toContainText("1");
    await expect(result.getByText("99XYZ999")).toBeVisible();

    await enrol.getByRole("button", { name: "Enrol more" }).click();
    await enrol.getByLabel("Roll numbers").fill("24CSE1001 24CSE1004");
    await enrol.getByRole("button", { name: "Enrol 2 students" }).click();
    await expect(result.getByText("Already enrolled", { exact: true }).locator("..")).toContainText("1");
    await expect(enrol.getByText("Every roll number was found")).toBeVisible();
    await enrol.getByRole("button", { name: "Done" }).click();
    await expect(enrol).toBeHidden();
    await expect(page.getByText("4 students enrolled")).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(4);

    await page.goto("/admin/classes");
    await expect(page.locator("tbody tr").filter({ hasText: "Sec B" })).toContainText("4");
  });

  test("enrol modal cancel and the ?new=1 deep link", async ({ page }) => {
    await page.goto("/admin/classes?new=1");
    const dialog = page.getByRole("dialog", { name: "Create class" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/admin\/classes$/);

    await page.locator("tbody tr").filter({ hasText: "Sec A" }).getByRole("link").click();
    await page.getByRole("button", { name: "Enrol students" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  });
});
