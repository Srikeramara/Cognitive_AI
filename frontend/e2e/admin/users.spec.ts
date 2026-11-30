import { expect, test, type Page } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

async function search(page: Page, text: string) {
  await page.getByLabel("Search users").fill(text);
}

async function openAdd(page: Page) {
  await page.getByRole("button", { name: "Add user" }).click();
  const dialog = page.getByRole("dialog", { name: "Add user" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("Admin users", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/users");
  });

  test("tabs show counts, filter by role and keep the tab in the URL", async ({ page }) => {
    const errors = trackPageErrors(page);
    await expect(page.getByRole("tab", { name: /All\s*\d+/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: /Admins\s*1$/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Students\s*\d{2}/ })).toBeVisible();

    await page.getByRole("tab", { name: /Faculty/ }).click();
    await expect(page).toHaveURL(/tab=faculty/);
    await expect(page.getByRole("cell", { name: /^Dr\. Meera Iyer/ })).toBeVisible();
    await expect(page.locator("tbody tr").filter({ hasText: "Dr. Meera Iyer" })).toContainText("Professor");
    await expect(page.getByRole("cell", { name: /^Arjun Sharma/ })).toBeHidden();

    await page.getByRole("tab", { name: /Admins/ }).click();
    await expect(page.getByRole("cell", { name: /^Prof\. R\. Venkatesh/ })).toBeVisible();
    await expect(page.getByText("(you)")).toBeVisible();

    await page.getByRole("tab", { name: /Students/ }).click();
    await expect(page).toHaveURL(/tab=student/);
    await expect(page.getByRole("cell", { name: /^Dr\. Meera Iyer/ })).toBeHidden();
    await page.getByRole("tab", { name: /All/ }).click();
    await expect(page).not.toHaveURL(/tab=/);
    expect(errors).toEqual([]);
  });

  test("search by roll number, name and email, with an empty state and clear", async ({ page }) => {
    await search(page, "24CSE1047");
    await expect(page.getByRole("cell", { name: /^Arjun Sharma/ })).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.getByRole("tab", { name: /All\s*1$/ })).toBeVisible();

    await search(page, "ananya");
    await expect(page.getByRole("cell", { name: /^Ananya Rao/ })).toBeVisible();

    await search(page, "meera.iyer@");
    await expect(page.getByRole("cell", { name: /^Dr\. Meera Iyer/ })).toBeVisible();

    await search(page, "zzznobody");
    await expect(page.getByText("No users match “zzznobody”")).toBeVisible();
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(page.getByLabel("Search users")).toHaveValue("");
    await expect(page.locator("tbody tr")).toHaveCount(20);
  });

  test("pagination moves between pages", async ({ page }) => {
    await expect(page.getByText(/Showing 1–20 of \d+ users/)).toBeVisible();
    const prev = page.getByRole("button", { name: "Previous" });
    await expect(prev).toBeDisabled();
    const firstName = await page.locator("tbody tr").first().textContent();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText(/Showing 21–40 of \d+ users/)).toBeVisible();
    await expect(page.locator("tbody tr").first()).not.toHaveText(firstName ?? "");
    await prev.click();
    await expect(page.getByText(/Showing 1–20 of/)).toBeVisible();
  });

  test("add user validates required and role-specific fields", async ({ page }) => {
    const dialog = await openAdd(page);
    await dialog.getByRole("button", { name: "Add user" }).click();
    await expect(dialog.getByText("Enter the full name")).toBeVisible();
    await expect(dialog.getByText("Enter an email address")).toBeVisible();
    await expect(dialog.getByText("Set a temporary password")).toBeVisible();
    await expect(dialog.getByText("Enter the roll number (at least 3 characters)")).toBeVisible();

    await dialog.getByLabel("Email").fill("not-an-email");
    await dialog.getByLabel("Temporary password").fill("short");
    await dialog.getByLabel("Admission year").fill("1990");
    await dialog.getByRole("button", { name: "Add user" }).click();
    await expect(dialog.getByText("Enter a valid email address")).toBeVisible();
    await expect(dialog.getByText("At least 10 characters")).toBeVisible();
    await expect(dialog.getByText("Enter a year between 2000 and 2100")).toBeVisible();

    await dialog.getByLabel("Role").selectOption("faculty");
    await expect(dialog.getByLabel("Roll number")).toBeHidden();
    await dialog.getByRole("button", { name: "Add user" }).click();
    await expect(dialog.getByText("Enter the designation")).toBeVisible();

    await dialog.getByLabel("Role").selectOption("admin");
    await expect(dialog.getByLabel("Designation")).toBeHidden();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
  });

  test("add a student, a faculty member, and reject a duplicate email", async ({ page }) => {
    let dialog = await openAdd(page);
    await dialog.getByLabel("Full name").fill("Kavya Krishnan");
    await dialog.getByLabel("Email").fill("kavya.krishnan@aranya.example");
    await dialog.getByRole("button", { name: "Generate" }).click();
    await expect(dialog.getByLabel("Temporary password")).toHaveValue(/.{10,}/);
    await dialog.getByLabel("Roll number").fill("24cse1099");
    await dialog.getByLabel("Programme").selectOption({ label: "BTECH-CSE · B.Tech Computer Science & Engineering" });
    await dialog.getByLabel("Semester").selectOption("3");
    await dialog.getByLabel("Section").fill("B");
    await dialog.getByRole("button", { name: "Add user" }).click();
    await expectToast(page, "Kavya Krishnan added");
    await expect(dialog).toBeHidden();
    await search(page, "24CSE1099");
    const row = page.locator("tbody tr").filter({ hasText: "Kavya Krishnan" });
    await expect(row).toContainText("24CSE1099");
    await expect(row).toContainText("BTECH-CSE · Sem 3 · B");

    await page.getByRole("tab", { name: /Faculty/ }).click();
    await search(page, "");
    dialog = await openAdd(page);
    await expect(dialog.getByLabel("Role")).toHaveValue("faculty"); // defaults to the open tab
    await dialog.getByLabel("Full name").fill("Dr. Suresh Kumar");
    await dialog.getByLabel("Email").fill("suresh.kumar@aranya.example");
    await dialog.getByLabel("Temporary password").fill("Faculty@2026x");
    await dialog.getByLabel("Designation").fill("Associate Professor");
    await dialog.getByLabel("Employee code").fill("AIT-PHY-022");
    await dialog.getByRole("button", { name: "Add user" }).click();
    await expectToast(page, "Dr. Suresh Kumar added");
    await expect(page.getByRole("cell", { name: /^Dr\. Suresh Kumar/ })).toBeVisible();
    // Scoped to the new row: the seeded moderator, Dr. Arvind Rao, is also an Associate Professor.
    await expect(page.getByRole("row").filter({ hasText: "Dr. Suresh Kumar" })).toContainText("Associate Professor");

    dialog = await openAdd(page);
    await dialog.getByLabel("Role").selectOption("admin");
    await dialog.getByLabel("Full name").fill("Someone Else");
    await dialog.getByLabel("Email").fill(USERS.faculty);
    await dialog.getByLabel("Temporary password").fill("Another@2026x");
    await dialog.getByRole("button", { name: "Add user" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already exists" })).toBeVisible();
    await expect(dialog).toBeVisible();
  });

  test("edit name and reset password from the row menu", async ({ page, browser }) => {
    await search(page, "24CSE1033");
    await page.getByRole("button", { name: "Actions for Rahul Singh" }).click();
    await page.getByRole("menuitem", { name: "Edit name" }).click();
    let dialog = page.getByRole("dialog", { name: "Edit name" });
    await dialog.getByLabel("Full name").fill("R");
    await dialog.getByRole("button", { name: "Save name" }).click();
    await expect(dialog.getByText("At least 2 characters")).toBeVisible();
    await dialog.getByLabel("Full name").fill("Rahul Kumar Singh");
    await dialog.getByRole("button", { name: "Save name" }).click();
    await expectToast(page, "Name updated to Rahul Kumar Singh");
    await expect(page.getByRole("cell", { name: /^Rahul Kumar Singh/ })).toBeVisible();

    await page.getByRole("button", { name: "Actions for Rahul Kumar Singh" }).click();
    await page.getByRole("menuitem", { name: "Reset password" }).click();
    dialog = page.getByRole("dialog", { name: /Reset password for Rahul Kumar Singh/ });
    await dialog.getByLabel(/^New password/).fill("short");
    await dialog.getByLabel("Confirm new password").fill("different");
    await dialog.getByRole("button", { name: "Reset password" }).click();
    await expect(dialog.getByText("At least 10 characters")).toBeVisible();
    await expect(dialog.getByText("Passwords don't match")).toBeVisible();
    await dialog.getByLabel(/^New password/).fill("NewPass@2026");
    await dialog.getByLabel("Confirm new password").fill("NewPass@2026");
    await dialog.getByRole("button", { name: "Reset password" }).click();
    await expectToast(page, "Password reset for Rahul Kumar Singh");

    // The student can sign in with the new password.
    const ctx = await browser.newContext();
    const other = await ctx.newPage();
    await login(other, "rahul.singh@aranya.example", "NewPass@2026");
    await expect(other).toHaveURL(/\/student/);
    await ctx.close();
  });

  test("deactivate and reactivate behind confirm dialogs; you can't deactivate yourself", async ({ page }) => {
    await search(page, "24CSE1051");
    const row = page.locator("tbody tr").filter({ hasText: "Sneha Patil" });
    await expect(row).toContainText("Active");

    await page.getByRole("button", { name: "Actions for Sneha Patil" }).click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();
    let confirm = page.getByRole("dialog", { name: "Deactivate Sneha Patil?" });
    await expect(confirm).toContainText("won't be able to sign in");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();
    await expect(row).toContainText("Active");

    await page.getByRole("button", { name: "Actions for Sneha Patil" }).click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Deactivate" }).click();
    await expectToast(page, "Sneha Patil has been deactivated");
    await expect(row).toContainText("Inactive");

    await page.getByRole("button", { name: "Actions for Sneha Patil" }).click();
    await page.getByRole("menuitem", { name: "Reactivate" }).click();
    confirm = page.getByRole("dialog", { name: "Reactivate Sneha Patil?" });
    await confirm.getByRole("button", { name: "Reactivate" }).click();
    await expectToast(page, "Sneha Patil can sign in again");
    await expect(row).not.toContainText("Inactive");

    await search(page, USERS.admin);
    await page.getByRole("button", { name: "Actions for Prof. R. Venkatesh" }).click();
    await expect(page.getByRole("menuitem", { name: /Deactivate/ })).toBeDisabled();
    await expect(page.getByText("You can't deactivate your own account")).toBeVisible();
  });

  test("Import CSV link and ?add=1 deep link", async ({ page }) => {
    await page.getByRole("link", { name: "Import CSV" }).click();
    await expect(page).toHaveURL(/\/admin\/users\/import$/);
    await page.goto("/admin/users?add=1");
    await expect(page.getByRole("dialog", { name: "Add user" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/admin\/users$/);
  });
});
