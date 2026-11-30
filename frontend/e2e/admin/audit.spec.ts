import { expect, test } from "@playwright/test";

import { login, PASSWORD, trackPageErrors, USERS } from "../helpers";

test.describe("Admin audit log", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, USERS.admin);
  });

  test("lists entries in IST with actor names, filters by action and expands details", async ({ page }) => {
    const errors = trackPageErrors(page);
    // Make a recognisable change first: an institute update.
    const inst = await page.request.get("/api/v1/auth/me/institution", {
      headers: { Authorization: `Bearer ${await token(page)}` },
    });
    const body = await inst.json();
    await page.request.put("/api/v1/auth/me/institution", {
      headers: { Authorization: `Bearer ${await token(page)}` },
      data: {
        name: body.name,
        city: body.city,
        state: body.state,
        affiliating_university: body.affiliating_university,
        grievance_officer_email: body.grievance_officer_email,
      },
    });

    await page.goto("/admin/audit");
    await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
    const first = page.locator("tbody tr").first();
    await expect(first).toContainText("IST");
    await expect(first).toContainText("institution.updated");
    await expect(first).toContainText("Prof. R. Venkatesh");

    await page.getByLabel("Action").selectOption("auth.login");
    await expect(page.locator("tbody tr").first()).toContainText("auth.login");
    await expect(page.locator("tbody tr").filter({ hasText: "institution.updated" })).toHaveCount(0);
    // Sign-ins have no actor, so the signed-in user is shown instead.
    await expect(page.locator("tbody tr").first()).toContainText("Prof. R. Venkatesh");

    await page.getByLabel("Action").selectOption("auth.login_failed");
    await expect(page.getByText("Nothing recorded for auth.login_failed yet.")).toBeVisible();

    await page.getByLabel("Action").selectOption("");
    const toggle = page.getByRole("button", { name: /Show details for entry/ }).first();
    await toggle.click();
    await expect(page.getByLabel(/Details of entry/).first()).toBeVisible();
    await expect(page.getByText("Request:").first()).toBeVisible();
    await page
      .getByRole("button", { name: /Hide details for entry/ })
      .first()
      .click();
    await expect(page.getByLabel(/Details of entry/)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("shows the JSON details of a user change and paginates", async ({ page }) => {
    // Generate enough entries for two pages (sign-ins are audited).
    for (let i = 0; i < 26; i++) {
      await page.request.post("/api/v1/auth/login", {
        data: { institution_code: "AIT", email: USERS.faculty, password: PASSWORD },
      });
    }
    const users = await (
      await page.request.get("/api/v1/users?search=24CSE1012", { headers: { Authorization: `Bearer ${await token(page)}` } })
    ).json();
    await page.request.patch(`/api/v1/users/${users.items[0].id}`, {
      headers: { Authorization: `Bearer ${await token(page)}` },
      data: { full_name: "Ananya Rao" },
    });

    await page.goto("/admin/audit");
    await page.getByLabel("Action").selectOption("user.updated");
    const row = page.locator("tbody tr").first();
    await expect(row).toContainText("user.updated");
    await expect(row).toContainText("Ananya Rao");
    await row.getByRole("button", { name: /Show details/ }).click();
    await expect(page.getByLabel(/Details of entry/)).toContainText('"full_name": true');

    await page.getByLabel("Action").selectOption("");
    await expect(page.getByText(/Showing 1–25 of \d+ entries/)).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText(/Showing 26–/)).toBeVisible();
    await page.getByRole("button", { name: "Previous" }).click();
    await expect(page.getByText(/Showing 1–25/)).toBeVisible();
  });
});

async function token(page: import("@playwright/test").Page): Promise<string> {
  return page.evaluate(() => JSON.parse(localStorage.getItem("pathwise.session") ?? "{}").token ?? "");
}
