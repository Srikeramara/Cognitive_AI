/** Sign-in sessions: silent refresh, and an exam that outlives its access token or even its session. */
import { expect, test, type Page } from "@playwright/test";

import { login, PASSWORD, trackPageErrors } from "../helpers";

const KEY = "pathwise.session";

/** Make the stored access token unusable, as if 15 minutes had passed (the refresh cookie still works). */
async function expireAccessToken(page: Page) {
  await page.evaluate((key) => {
    const s = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...s, token: "expired.access.token", expiresAt: new Date(Date.now() - 1000).toISOString() }));
  }, KEY);
}

async function answerFirstOption(page: Page) {
  const question = page.locator("article");
  const option = question.getByRole("radio").or(question.getByRole("checkbox")).first();
  if (await option.isVisible().catch(() => false)) await option.click();
  else await question.getByPlaceholder("Your answer").fill("0.5");
}

test.describe.serial("Sign-in sessions", () => {
  test("an expired access token is refreshed silently, once, even with many requests at the same time", async ({ page }) => {
    const errors = trackPageErrors(page);
    await login(page, "rohan.pandey@aranya.example");
    await expireAccessToken(page);
    const refreshes: string[] = [];
    page.on("request", (r) => r.url().endsWith("/api/v1/auth/refresh") && refreshes.push(r.url()));

    await page.goto("/student/results"); // several API calls fire together on this page
    // Exact: the page also has a "Waiting for results" section heading.
    await expect(page.getByRole("heading", { name: "Results", exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);
    expect(refreshes).toHaveLength(1);
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), KEY);
    expect(stored.token).not.toBe("expired.access.token");
    // Not "kept signed in": the session slides 60 minutes ahead of the last activity (institute default).
    const left = new Date(stored.sessionExpiresAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(55 * 60_000);
    expect(left).toBeLessThanOrEqual(60 * 60_000);
    expect(stored.remembered).toBe(false);
    expect(errors).toEqual([]);
  });

  test("an exam keeps saving after the access token expires, and asks for the password in place if the session ends", async ({ page }) => {
    const errors = trackPageErrors(page);
    await login(page, "diya.singh@aranya.example");
    await page.getByRole("link", { name: "Start test" }).first().click();
    await page.getByRole("radio", { name: /Yes, record it/ }).click();
    await page.getByRole("button", { name: "Start test" }).click();
    await expect(page.getByText("Question 1 of 8")).toBeVisible();
    const examUrl = page.url();

    // 1. The access token expires mid-exam: saving carries on, nothing is shown to the student.
    await answerFirstOption(page);
    await expect(page.getByText("All answers saved")).toBeVisible();
    await expireAccessToken(page);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await answerFirstOption(page);
    await expect(page.getByText("All answers saved")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 2. The whole session ends (signed out elsewhere): the page stays, and asks for the password.
    await page.request.post("/api/v1/auth/logout");
    await expireAccessToken(page);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await answerFirstOption(page);
    const dialog = page.getByRole("dialog", { name: "Sign in again to keep saving" });
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(examUrl);
    await expect(dialog.getByRole("button", { name: "Close" })).toHaveCount(0); // it can't be dismissed
    await expect(dialog.getByLabel("Email")).toHaveValue("diya.singh@aranya.example");
    await dialog.getByLabel("Password").fill("wrong-password");
    await dialog.getByRole("button", { name: "Sign in and continue" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Incorrect email or password");
    await dialog.getByLabel("Password").fill(PASSWORD);
    await dialog.getByRole("button", { name: "Sign in and continue" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("All answers saved")).toBeVisible();
    await expect(page.getByText("Question 3 of 8")).toBeVisible(); // still on the same question

    // All three answers reached the server.
    page.once("dialog", (d) => d.accept());
    await page.reload();
    for (const n of [1, 2, 3]) await expect(page.getByRole("button", { name: new RegExp(`Question ${n}, answered`) })).toBeVisible();
    expect(errors.filter((e) => !/401|Unauthorized/.test(e))).toEqual([]);
  });

  test("keep me signed in, see every signed-in device, and sign out a lab computer remotely", async ({ page, playwright, baseURL }) => {
    const errors = trackPageErrors(page);
    await page.goto("/login");
    await page.getByLabel("Institute code").fill("AIT");
    await page.getByLabel("Email").fill("aarav.verma@aranya.example");
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel(/Keep me signed in on this device/).check();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/student$/);
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), KEY);
    expect(stored.remembered).toBe(true);
    expect(new Date(stored.sessionExpiresAt).getTime()).toBeGreaterThan(Date.now() + 29 * 86400_000);
    const cookie = (await page.context().cookies()).find((c) => c.name === "pathwise_refresh")!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.expires).toBeGreaterThan(Date.now() / 1000 + 80 * 86400); // persistent, about 90 days

    // The same student also signed in on a lab computer this morning and forgot to sign out.
    const lab = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0",
      },
    });
    const labLogin = await lab.post("/api/v1/auth/login", {
      data: { institution_code: "AIT", email: "aarav.verma@aranya.example", password: PASSWORD },
    });
    expect(labLogin.ok()).toBeTruthy();

    await page.goto("/account");
    const devices = page.getByRole("list", { name: "Signed-in devices" });
    await expect(devices.getByRole("listitem")).toHaveCount(2);
    const here = devices.getByRole("listitem").filter({ hasText: "This device" });
    await expect(here).toContainText("Kept signed in");
    const labRow = devices.getByRole("listitem").filter({ hasText: "Edge on Windows" });
    await expect(labRow).toContainText("Shared computer");
    await labRow.getByRole("button", { name: "Sign out Edge on Windows" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Signed out of that device." }).first()).toBeVisible();
    await expect(devices.getByRole("listitem")).toHaveCount(1);
    expect((await lab.post("/api/v1/auth/refresh")).status()).toBe(401); // the lab computer is signed out
    await lab.dispose();
    expect(errors).toEqual([]);
  });

  test("signing out ends the session on the server: the old cookie can't be refreshed", async ({ page }) => {
    await login(page, "rohan.pandey@aranya.example");
    const loggedOut = page.waitForResponse((r) => r.url().endsWith("/api/v1/auth/logout"));
    await page.getByRole("button", { name: /Sign out/ }).first().click();
    await expect(page).toHaveURL(/\/login/);
    expect((await loggedOut).status()).toBe(200);
    const r = await page.request.post("/api/v1/auth/refresh");
    expect(r.status()).toBe(401);
  });
});
