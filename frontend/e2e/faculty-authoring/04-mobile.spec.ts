import { expect, test, type Page } from "@playwright/test";

import { trackPageErrors } from "../helpers";
import { loginFaculty } from "./util";

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("authoring screens work on a phone @mobile", async ({ page }) => {
  const errors = trackPageErrors(page);
  await loginFaculty(page);

  await page.goto("/faculty/courses");
  await expect(page.getByText("Fundamentals of Chemistry")).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByRole("link", { name: /CY1101/ }).click();
  await expect(page.getByRole("heading", { name: "Fundamentals of Chemistry" })).toBeVisible();
  await page.getByRole("tab", { name: /^Outcomes/ }).click();
  await expect(page.getByLabel("CO1 to PO1 strength")).toBeVisible();
  await noHorizontalScroll(page);

  await page.goto("/faculty/questions");
  await expect(page.getByRole("listitem", { name: "Question 1", exact: true })).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByRole("link", { name: "New question" }).click();
  await page.getByLabel("Question stem").fill("What is 1 + 1?");
  await expect(page.getByRole("region", { name: "Student preview" })).toContainText("What is 1 + 1?");
  await noHorizontalScroll(page);

  await page.goto("/faculty/assessments");
  await page.getByRole("link", { name: "Continue building: Mid-Semester Examination 2" }).click();
  await page.getByRole("button", { name: /Questions$/ }).click();
  await expect(page.getByRole("region", { name: "Blueprint check" })).toBeVisible();
  await noHorizontalScroll(page);
  await page.goto("/faculty/assessments");
  await page.getByRole("link", { name: "Open Mid-Semester Examination 1" }).click();
  await expect(page.getByText("Results are out")).toBeVisible();
  await noHorizontalScroll(page);
  await page.goto("/faculty/assessments/new");
  await expect(page.getByLabel("Title")).toBeVisible();
  await noHorizontalScroll(page);
  expect(errors).toEqual([]);
});
