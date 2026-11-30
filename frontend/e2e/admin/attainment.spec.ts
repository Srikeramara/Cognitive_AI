import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

test("admin sees attainment across the institute and sets the rules it is calculated with", async ({ page }) => {
  const errors = trackPageErrors(page);
  await login(page, USERS.admin);
  await page.getByRole("link", { name: "Attainment" }).first().click();
  await expect(page.getByRole("heading", { name: "Attainment", level: 1 })).toBeVisible();
  const method = page.getByText("How attainment is calculated here").locator("..");
  await expect(method).toContainText("A student attains a CO at 60% of its marks.");
  await expect(method).toContainText("Target level 2 of 3.");

  const programme = page.getByRole("table", { name: "Programme outcomes of BTECH-CSE" });
  await expect(programme.getByRole("row").filter({ hasText: "PO1" })).toContainText("Engineering knowledge");
  const row = page.getByRole("table", { name: "Attainment by class" }).getByRole("row").filter({ hasText: "CY1101 · Section A" });
  await expect(row).toContainText("Dr. Meera Iyer");
  await expect(row).toContainText("Provisional");
  await expect(row).toContainText("1 done · 1 planned");

  // The rules are the institute's own: a wrong set can't be saved, a new target applies everywhere at once.
  await page.getByRole("button", { name: "Change the rules" }).click();
  const rules = page.getByRole("dialog", { name: "Attainment rules" });
  await rules.getByLabel("Level 1").fill("80");
  await expect(rules.getByRole("alert")).toContainText("must rise from level 1 to level 3");
  await expect(rules.getByRole("button", { name: "Save rules" })).toBeDisabled();
  await rules.getByLabel("Level 1").fill("50");
  await rules.getByLabel("Target level for a CO (out of 3)").fill("2.5");
  await rules.getByRole("button", { name: "Save rules" }).click();
  await expectToast(page, "Attainment rules saved.");
  await expect(method).toContainText("Target level 2.5 of 3.");

  await row.getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Fundamentals of Chemistry: attainment" })).toBeVisible();
  await expect(page.getByText(/Target: level 2\.5 of 3/)).toBeVisible();
  await expect(page.getByText("Outcomes below target: what the tests showed")).toBeVisible(); // level 2 no longer meets it
  await expect(page.getByRole("link", { name: "MSE-1" })).toHaveCount(0); // admins read; test pages are the faculty's

  // Saving the exam and sign-in form must not put the attainment rules back to their defaults.
  await page.goto("/admin/settings");
  await page.getByRole("button", { name: "Save exam and sign-in rules" }).click();
  await expectToast(page, "Exam and sign-in rules saved.");
  await page.goto("/admin/attainment");
  await expect(page.getByText("How attainment is calculated here").locator("..")).toContainText("Target level 2.5 of 3.");

  // Put the default back for the tests that follow.
  await page.getByRole("button", { name: "Change the rules" }).click();
  await page.getByRole("dialog", { name: "Attainment rules" }).getByLabel("Target level for a CO (out of 3)").fill("2");
  await page.getByRole("dialog", { name: "Attainment rules" }).getByRole("button", { name: "Save rules" }).click();
  await expectToast(page, "Attainment rules saved.");
  expect(errors).toEqual([]);
});
