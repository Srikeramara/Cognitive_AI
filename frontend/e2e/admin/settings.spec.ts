import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

test.describe("Admin institute & privacy", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/settings");
  });

  test("edits institute details with validation", async ({ page }) => {
    const errors = trackPageErrors(page);
    const form = page.getByRole("form", { name: "Institute details" });
    await expect(form.getByLabel("Institute name")).toHaveValue("Aranya Institute of Technology");
    await expect(form).toContainText("AIT");
    const save = form.getByRole("button", { name: "Save details" });
    await expect(save).toBeDisabled();

    await form.getByLabel("Institute name").fill("AI");
    await form.getByLabel("Grievance Officer email").fill("not-an-email");
    await save.click();
    await expect(form.getByText("3–200 characters")).toBeVisible();
    await expect(form.getByText("Enter a valid email address")).toBeVisible();

    await form.getByLabel("Institute name").fill("Aranya Institute of Technology");
    await form.getByLabel("Affiliating university").fill("Visvesvaraya Technological University");
    await form.getByLabel("Grievance Officer email").fill("dpo@aranya.example");
    await save.click();
    await expectToast(page, "Institute details saved");

    await page.reload();
    await expect(form.getByLabel("Affiliating university")).toHaveValue("Visvesvaraya Technological University");
    await expect(form.getByLabel("Grievance Officer email")).toHaveValue("dpo@aranya.example");
    expect(errors).toEqual([]);
  });

  test("shows notices grouped by purpose and publishes a new version behind a confirm", async ({ page }) => {
    const capture = page.getByTestId("notices-assessment_interaction_capture");
    const confidence = page.getByTestId("notices-confidence_rating");
    await expect(capture.getByTestId("current-notice")).toContainText("Version 2026.1");
    await expect(capture.getByTestId("current-notice")).toContainText("Current");
    await expect(confidence.getByTestId("current-notice")).toContainText("Version 2026.1");

    await confidence.getByRole("button", { name: /Publish new version/ }).click();
    const dialog = page.getByRole("dialog", { name: "Publish new notice version" });
    await expect(dialog.getByLabel("Notice text")).toHaveValue(/Optionally rate your confidence/);
    await dialog.getByLabel("Version").fill("2026.1");
    await dialog.getByLabel("Notice text").fill("Too short");
    await dialog.getByRole("button", { name: "Review & publish" }).click();
    await expect(dialog.getByText("Version 2026.1 already exists")).toBeVisible();
    await expect(dialog.getByText("Write at least 20 characters")).toBeVisible();

    await dialog.getByLabel("Version").fill("2026.2");
    await dialog
      .getByLabel("Notice text")
      .fill("Optionally rate your confidence on each question. Used only for your personal feedback and never affects marks.");
    await dialog.getByRole("button", { name: "Review & publish" }).click();
    const confirm = page.getByRole("dialog", { name: "Publish version 2026.2?" });
    await expect(confirm).toContainText("can't be edited or removed");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.getByLabel("Version")).toHaveValue("2026.2"); // back to the form, nothing lost

    await dialog.getByRole("button", { name: "Review & publish" }).click();
    await page.getByRole("dialog", { name: "Publish version 2026.2?" }).getByRole("button", { name: "Publish" }).click();
    await expectToast(page, "Version 2026.2 published");
    await expect(confidence.getByTestId("current-notice")).toContainText("Version 2026.2");
    await expect(confidence.getByTestId("current-notice")).toContainText("never affects marks");
    await confidence.getByText("Previous versions (1)").click();
    await expect(confidence).toContainText("Version 2026.1");
    await expect(capture.getByText(/Previous versions/)).toBeHidden();

    await capture.getByRole("button", { name: /Publish new version/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  });
});
