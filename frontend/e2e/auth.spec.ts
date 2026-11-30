import { expect, test } from "@playwright/test";

import { login, PASSWORD, trackPageErrors, USERS } from "./helpers";

test.describe("Sign-in and routing", () => {
  test("each role lands on its own home and cannot open other roles' pages", async ({ page }) => {
    const errors = trackPageErrors(page);
    for (const [email, home] of [
      [USERS.admin, "/admin"],
      [USERS.faculty, "/faculty"],
      [USERS.student, "/student"],
    ] as const) {
      await login(page, email);
      await expect(page).toHaveURL(new RegExp(`${home}$`));
      await page.goto(home === "/student" ? "/admin" : "/student");
      await expect(page).toHaveURL(new RegExp(`${home}$`)); // redirected back to own area
      await page.getByRole("button", { name: "Sign out" }).first().click();
      await expect(page).toHaveURL(/\/login/);
    }
    expect(errors).toEqual([]);
  });

  test("wrong password shows a clear error and required fields are validated", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Enter your institute code")).toBeVisible();
    await page.getByLabel("Institute code").fill("AIT");
    await page.getByLabel("Email").fill(USERS.student);
    await page.getByLabel("Password", { exact: true }).fill("wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toContainText("Incorrect email or password");
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
  });

  test("protected pages redirect to sign-in and return afterwards", async ({ page }) => {
    await page.goto("/student/progress");
    await expect(page).toHaveURL(/\/login\?next=/);
    await page.getByLabel("Institute code").fill("AIT");
    await page.getByLabel("Email").fill(USERS.student);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/student\/progress$/);
  });

  test("unknown routes show a friendly 404", async ({ page }) => {
    await page.goto("/no-such-page");
    await expect(page.getByText("We couldn't find that page")).toBeVisible();
  });
});
