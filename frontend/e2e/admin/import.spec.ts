import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

const CSV = [
  "full_name,email,roll_number,admission_year,programme_code",
  "Import One,import.one@aranya.example,25IMP001,2025,BTECH-CSE",
  "Import Two,import.two@aranya.example,25IMP002,2025,",
  "Bad Email,not-an-email,25IMP003,2025,",
  "Dup A,dup.a@aranya.example,25IMP004,2025,",
  "Dup B,dup.b@aranya.example,25IMP004,2025,",
  "No Roll,noroll@aranya.example,,2025,",
  "Unknown Prog,unknown.prog@aranya.example,25IMP005,2025,MBA-X",
  `Already Here,${USERS.student},25IMP006,2025,`,
].join("\n");

test.describe("Admin bulk import", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/users/import");
  });

  test("downloads a template with the expected columns", async ({ page }) => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download template" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("pathwise-users-template.csv");
    const text = readFileSync((await download.path())!, "utf8");
    expect(text.split("\n")[0]).toBe(
      "full_name,email,role,roll_number,admission_year,semester,section,programme_code,designation,employee_code,password",
    );
  });

  test("flags missing columns and too many rows", async ({ page }) => {
    await page.getByLabel("Or paste CSV text").fill("name_only,roll\nA,1");
    await expect(page.getByText("Required columns are missing")).toBeVisible();
    await expect(page.getByText("“email”")).toBeVisible();
    await expect(page.getByRole("button", { name: /Import/ }).last()).toBeDisabled();

    const many = ["full_name,email,roll_number,admission_year,password"];
    for (let i = 0; i < 501; i++) many.push(`Student ${i},s${i}@x.example,99X${1000 + i},2025,Password@123`);
    await page.getByLabel("Or paste CSV text").fill(many.join("\n"));
    await expect(page.getByText("Too many rows")).toBeVisible();
    await expect(page.getByText(/at most 500 at a time/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Import 501 users" })).toBeDisabled();
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByText("Nothing to review yet")).toBeVisible();
  });

  test("validates each row, imports the ready ones behind a confirm and shows per-row results", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.getByLabel("Or paste CSV text").fill(CSV);
    await expect(page.getByText("8 rows · 0 ready · 8 with problems")).toBeVisible();
    await expect(page.getByText("No password: set a default password above").first()).toBeVisible();

    await page.getByLabel("Default password").fill("short");
    await expect(page.getByText("At least 10 characters", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Generate" }).click();
    await expect(page.getByLabel("Default password")).toHaveValue(/.{10,}/);

    await expect(page.getByText("8 rows · 3 ready · 5 with problems")).toBeVisible();
    await expect(page.getByText("Email is not valid")).toBeVisible();
    await expect(page.getByText("Duplicate roll number 25IMP004 in this file")).toHaveCount(2);
    await expect(page.getByText("Roll number is required for students")).toBeVisible();
    await expect(page.getByText("Unknown programme code MBA-X")).toBeVisible();
    await expect(page.getByText("5 rows have problems and will be skipped")).toBeVisible();

    await page.getByRole("switch", { name: "Only show problems" }).click();
    await expect(page.locator("tbody tr")).toHaveCount(5);
    await page.getByRole("switch", { name: "Only show problems" }).click();
    await expect(page.locator("tbody tr")).toHaveCount(8);

    await page.getByRole("button", { name: "Import 3 users" }).click();
    const confirm = page.getByRole("dialog", { name: "Import 3 users?" });
    await expect(confirm).toContainText("5 rows with problems will be skipped");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();

    await page.getByRole("button", { name: "Import 3 users" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Import", exact: true }).click();
    await expectToast(page, "2 created, 1 failed");
    await expect(page.getByRole("heading", { name: "Import results" })).toBeVisible();
    // Only failed rows are shown at first; the row number refers to the line in the file.
    const failed = page.locator("tbody tr").filter({ hasText: USERS.student });
    await expect(failed).toContainText("Failed");
    await expect(failed).toContainText("already exists");
    await expect(failed.getByRole("cell").first()).toHaveText("8");
    await page.getByRole("switch", { name: "Only failed rows" }).click();
    await expect(page.locator("tbody tr").filter({ hasText: "Created" })).toHaveCount(2);

    await page.getByRole("link", { name: "Go to users" }).click();
    await expect(page).toHaveURL(/\/admin\/users$/);
    await page.getByLabel("Search users").fill("25IMP00");
    await expect(page.getByRole("cell", { name: /^Import One/ })).toBeVisible();
    await expect(page.getByRole("cell", { name: /^Import Two/ })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("uploads a .csv file with its own passwords and starts again", async ({ page }) => {
    const csv = "Name,Email,Roll No,Year,Password\nUpload Student,upload.student@aranya.example,25UPL001,2025,Upload@2026x\n";
    await page
      .getByLabel("Upload CSV file")
      .setInputFiles({ name: "students.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await expect(page.getByText("students.csv")).toBeVisible();
    await expect(page.getByText("1 row · 1 ready · 0 with problems")).toBeVisible(); // aliases map to standard columns
    await page.getByRole("button", { name: "Import 1 user" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Import", exact: true }).click();
    await expectToast(page, "1 user created");
    await expect(page.locator("tbody tr").filter({ hasText: "upload.student@aranya.example" })).toContainText("Created");
    await page.getByRole("button", { name: "Import another file" }).click();
    await expect(page.getByLabel("Or paste CSV text")).toHaveValue("");

    await page
      .getByLabel("Upload CSV file")
      .setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await expect(page.getByRole("alert").filter({ hasText: "Choose a .csv file" })).toBeVisible();
  });

  test("faculty rows need a designation", async ({ page }) => {
    await page.getByLabel("Default password").fill("Default@2026");
    await page
      .getByLabel("Or paste CSV text")
      .fill(
        "full_name,email,role,designation\nDr. A,a.fac@aranya.example,faculty,\nDr. B,b.fac@aranya.example,teacher,Professor",
      );
    await expect(page.getByText("Designation is required for faculty")).toBeVisible();
    await expect(page.getByText(/Role must be student, faculty or admin/)).toBeVisible();
    await page.getByRole("link", { name: "Users" }).first().click();
    await expect(page).toHaveURL(/\/admin\/users$/);
  });
});
