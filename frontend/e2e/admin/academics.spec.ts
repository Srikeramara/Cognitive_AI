import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

test.describe("Admin programmes & terms", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/academics");
  });

  test("lists programmes with their outcomes and the seeded term", async ({ page }) => {
    const errors = trackPageErrors(page);
    await expect(page.getByRole("button", { name: /BTECH-CSE/ })).toHaveAttribute("aria-pressed", "true");
    const outcomes = page.getByRole("list", { name: "Outcomes of BTECH-CSE" });
    await expect(outcomes.getByText("PO1")).toBeVisible();
    await expect(outcomes.getByText("PO2")).toBeVisible();
    const term = page.locator("tbody tr").filter({ hasText: "Odd Semester 2026-27" });
    await expect(term).toContainText("2026-27");
    await expect(term).toContainText("Odd");
    await expect(term).toContainText("15 Jul 2026");
    expect(errors).toEqual([]);
  });

  test("adds a programme outcome with validation", async ({ page }) => {
    await page.getByRole("button", { name: "Add outcome" }).click();
    const form = page.getByRole("form", { name: "Add programme outcome" });
    await form.getByRole("button", { name: "Save outcome" }).click();
    await expect(form.getByText("Enter a code")).toBeVisible();
    await expect(form.getByText("Enter a short title")).toBeVisible();
    await expect(form.getByText("Write the full outcome statement")).toBeVisible();

    await form.getByLabel("Code").fill("X1");
    await form.getByRole("button", { name: "Save outcome" }).click();
    await expect(form.getByText("Use PO1–PO99 or PSO1–PSO99")).toBeVisible();

    await form.getByLabel("Code").fill("po1");
    await form.getByRole("button", { name: "Save outcome" }).click();
    await expect(form.getByText("PO1 already exists")).toBeVisible();

    await form.getByLabel("Code").fill("pso1");
    await form.getByLabel("Title").fill("Software systems");
    await form.getByLabel("Statement").fill("Design and build reliable software systems for real-world needs.");
    await form.getByRole("button", { name: "Save outcome" }).click();
    await expectToast(page, "PSO1 added to BTECH-CSE");
    await expect(form).toBeHidden();
    await expect(page.getByRole("list", { name: "Outcomes of BTECH-CSE" }).getByText("PSO1")).toBeVisible();

    await page.getByRole("button", { name: "Add outcome" }).click();
    await page.getByRole("form", { name: "Add programme outcome" }).getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("form", { name: "Add programme outcome" })).toBeHidden();
  });

  test("creates a programme, selects it and shows its empty outcomes", async ({ page }) => {
    await page.getByRole("button", { name: "Add programme" }).click();
    const dialog = page.getByRole("dialog", { name: "Add programme" });
    await dialog.getByLabel("Degree").fill("");
    await dialog.getByRole("button", { name: "Create programme" }).click();
    await expect(dialog.getByText("2–32 characters")).toBeVisible();
    await expect(dialog.getByText("Enter the degree")).toBeVisible();
    await expect(dialog.getByText("Enter the programme name")).toBeVisible();

    await dialog.getByLabel("Programme code").fill("btech-ece");
    await dialog.getByLabel("Degree").fill("B.Tech");
    await dialog.getByLabel("Programme name").fill("B.Tech Electronics & Communication Engineering");
    await dialog.getByLabel("Duration (years)").selectOption("4");
    await dialog.getByRole("button", { name: "Create programme" }).click();
    await expectToast(page, "Programme BTECH-ECE created");
    await expect(page.getByRole("button", { name: /BTECH-ECE/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Programme outcomes · BTECH-ECE")).toBeVisible();
    await expect(page.getByText("No outcomes yet")).toBeVisible();

    await page.getByRole("button", { name: /BTECH-CSE/ }).click();
    await expect(page.getByText("Programme outcomes · BTECH-CSE")).toBeVisible();

    // Duplicate code is rejected by the server and shown as an error.
    await page.getByRole("button", { name: "Add programme" }).click();
    await dialog.getByLabel("Programme code").fill("BTECH-ECE");
    await dialog.getByLabel("Programme name").fill("Duplicate");
    await dialog.getByRole("button", { name: "Create programme" }).click();
    await expect(page.getByRole("alert").last()).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  test("creates a term with validation and a suggested name", async ({ page }) => {
    await page.getByRole("button", { name: "Add term" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add academic term" });
    await dialog.getByRole("button", { name: "Create term" }).click();
    await expect(dialog.getByText("Enter the academic year")).toBeVisible();
    await expect(dialog.getByText("3–64 characters")).toBeVisible();
    await expect(dialog.getByText("Choose a start date")).toBeVisible();
    await expect(dialog.getByText("Choose an end date")).toBeVisible();

    await dialog.getByLabel("Academic year").fill("2026/27");
    await dialog.getByLabel("Starts on").fill("2027-06-30");
    await dialog.getByLabel("Ends on").fill("2027-01-04");
    await dialog.getByRole("button", { name: "Create term" }).click();
    await expect(dialog.getByText("Use the format 2026-27")).toBeVisible();
    await expect(dialog.getByText("End date must be after the start date")).toBeVisible();

    await dialog.getByLabel("Term type").selectOption("even");
    await dialog.getByLabel("Academic year").fill("2026-27");
    await dialog.getByRole("button", { name: "Use “Even Semester 2026-27”" }).click();
    await expect(dialog.getByLabel("Term name")).toHaveValue("Even Semester 2026-27");
    await dialog.getByLabel("Starts on").fill("2027-01-04");
    await dialog.getByLabel("Ends on").fill("2027-06-30");
    await dialog.getByRole("button", { name: "Create term" }).click();
    await expectToast(page, "Even Semester 2026-27 created");
    const row = page.locator("tbody tr").filter({ hasText: "Even Semester 2026-27" });
    await expect(row).toContainText("Even");
    await expect(row).toContainText("Upcoming");
  });
});
