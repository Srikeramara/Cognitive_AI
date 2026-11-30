import { expect, test } from "@playwright/test";

import { login, trackPageErrors, USERS } from "../helpers";

test.describe("Admin overview", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, USERS.admin);
    await expect(page).toHaveURL(/\/admin$/);
  });

  test("shows key stats and a completed setup checklist for the seeded institute", async ({ page }) => {
    const errors = trackPageErrors(page);
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    await expect(page.getByText("Set up and run Pathwise for Aranya Institute of Technology.")).toBeVisible();
    await expect(page.getByRole("link", { name: /Students\s*\d+/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Faculty\s*\d+/ })).toBeVisible();
    await expect(page.getByText("Live assessments")).toBeVisible();
    await expect(page.getByText(/\d+(\.\d)?%/).first()).toBeVisible(); // consent rate
    await expect(page.getByText("8 of 8 steps done")).toBeVisible();
    await expect(page.getByText("Your institute is set up")).toBeVisible();
    for (const key of ["programmes", "terms", "courses", "faculty", "students", "classes", "enrolment", "consent"]) {
      const step = page.getByTestId(`step-${key}`);
      await expect(step).toContainText("Done");
      await expect(step.getByRole("link", { name: "Manage" })).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test("checklist buttons and stat cards open the right pages", async ({ page }) => {
    const targets: [string, RegExp][] = [
      ["programmes", /\/admin\/academics$/],
      ["terms", /\/admin\/academics$/],
      ["courses", /\/admin\/courses$/],
      ["faculty", /\/admin\/users\?tab=faculty$/],
      ["students", /\/admin\/users\/import$/],
      ["classes", /\/admin\/classes/],
      ["enrolment", /\/admin\/classes$/],
      ["consent", /\/admin\/settings$/],
    ];
    for (const [key, url] of targets) {
      await page.getByTestId(`step-${key}`).getByRole("link").click();
      await expect(page).toHaveURL(url);
      await page.goto("/admin");
    }
    await page.getByRole("link", { name: /Students\s*\d+/ }).click();
    await expect(page).toHaveURL(/tab=student/);
    await expect(page.getByRole("tab", { name: /Students/ })).toHaveAttribute("aria-selected", "true");
  });

  test("quick actions open add user, import and create class", async ({ page }) => {
    await page.getByRole("link", { name: "Add a user" }).click();
    await expect(page.getByRole("dialog", { name: "Add user" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page).toHaveURL(/\/admin\/users$/);

    await page.goto("/admin");
    await page.getByRole("link", { name: "Import students from CSV" }).click();
    await expect(page.getByRole("heading", { name: "Import users" })).toBeVisible();

    await page.goto("/admin");
    await page.getByRole("link", { name: "Create a class" }).click();
    await expect(page.getByRole("dialog", { name: "Create class" })).toBeVisible();

    await page.goto("/admin");
    await page.getByRole("link", { name: "Import students", exact: true }).first().click();
    await expect(page).toHaveURL(/\/admin\/users\/import$/);
    await page.goto("/admin");
    await page.getByRole("link", { name: "Add user", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Add user" })).toBeVisible();
  });

  test("a new institute sees not-done steps and the next step highlighted", async ({ page }) => {
    await page.route("**/api/v1/admin/overview", (route) =>
      route.fulfill({
        json: {
          programmes: 1,
          terms: 1,
          courses: 0,
          faculty: 0,
          students: 0,
          inactive_users: 0,
          offerings: 0,
          enrolments: 0,
          accommodations: 0,
          privacy_notices: 0,
          assessments_live: 0,
          assessments_total: 0,
          consent_rate_pct: null,
        },
      }),
    );
    await page.reload();
    await expect(page.getByText("2 of 8 steps done")).toBeVisible();
    await expect(page.getByText("Your institute is set up")).toBeHidden();
    await expect(page.getByTestId("step-programmes")).toContainText("Done");
    await expect(page.getByTestId("step-courses")).toContainText("Not done");
    await expect(page.getByTestId("step-consent")).toContainText("Not done");
    await page.getByTestId("step-courses").getByRole("link", { name: "Add course" }).click();
    await expect(page).toHaveURL(/\/admin\/courses$/);
    await page.goBack();
    await page.getByTestId("step-students").getByRole("link", { name: "Import students" }).click();
    await expect(page).toHaveURL(/\/admin\/users\/import$/);
  });

  test("support links reach provisions and audit log", async ({ page }) => {
    await page.getByRole("link", { name: "PwD provisions" }).last().click();
    await expect(page.getByRole("heading", { name: "PwD provisions" })).toBeVisible();
    await page.goto("/admin");
    await page.getByRole("link", { name: "Audit log" }).last().click();
    await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  });

  test("admin screens work on a phone @mobile", async ({ page }) => {
    const errors = trackPageErrors(page);
    await expect(page.getByText(/of 8 steps done/)).toBeVisible();
    // Bottom bar navigation and a row action menu on a narrow screen.
    await page.goto("/admin/users");
    await page.getByLabel("Search users").fill("24CSE1047");
    await expect(page.getByRole("cell", { name: /^Arjun Sharma/ })).toBeVisible();
    await page.getByRole("button", { name: "Actions for Arjun Sharma" }).click();
    await expect(page.getByRole("menuitem", { name: "Edit name" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
    for (const path of ["/admin/classes", "/admin/users/import", "/admin/settings", "/admin/audit", "/admin/provisions"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(1);
    }
    expect(errors).toEqual([]);
  });
});
