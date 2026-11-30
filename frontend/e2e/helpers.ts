import { expect, type Page } from "@playwright/test";

/** Seeded demo accounts (see backend/src/pathwise/cli/seed.py). */
export const PASSWORD = "Pathwise@2026";
export const USERS = {
  admin: "admin@aranya.example",
  faculty: "meera.iyer@aranya.example",
  student: "arjun.sharma@aranya.example",
  ananya: "ananya.rao@aranya.example",
  moderator: "arvind.rao@aranya.example",
} as const;

export async function login(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Institute code").fill("AIT");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** Wait for a toast with the given text. */
export async function expectToast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: text }).first()).toBeVisible();
}

/** Fail the test if the page logged an uncaught error. */
export function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  return errors;
}
