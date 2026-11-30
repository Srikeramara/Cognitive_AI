import { expect, test, type Page } from "@playwright/test";

import { expectToast, trackPageErrors } from "../helpers";
import { createDraftQuestion, loginFaculty } from "./util";

const paper = (page: Page) => page.getByRole("list", { name: "Question paper" }).getByRole("listitem");
const bankSearch = (page: Page) => page.getByLabel("Search the bank");
/** datetime-local value in IST, offset from now by the given hours. */
const istInput = (hoursFromNow: number) =>
  new Date(Date.now() + (hoursFromNow + 5.5) * 3600_000).toISOString().slice(0, 16);
const saved = (page: Page) => expect(page.getByText("All changes saved")).toBeVisible();

async function addAllMatching(page: Page, text: string, expected: number) {
  await bankSearch(page).fill(text);
  const bank = page.getByRole("list", { name: "Question bank" }).getByRole("listitem");
  await expect(bank).toHaveCount(expected);
  if (expected === 1) await bank.first().getByRole("button", { name: "Add" }).click();
  else await page.getByRole("button", { name: `Add all ${expected} shown` }).click();
  await saved(page);
}

test.describe("Faculty · Assessments and builder", () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = trackPageErrors(page);
    await loginFaculty(page);
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test("assessments are grouped by status with the next action", async ({ page }) => {
    await page.goto("/faculty/assessments");
    for (const h of [/^Drafts/, /^Live and scheduled/, /^Results released/]) {
      await expect(page.getByRole("heading", { name: h })).toBeVisible();
    }
    await expect(page.getByRole("link", { name: "Continue building: Mid-Semester Examination 2" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Manage: Quiz 3 · Solutions" })).toBeVisible();
    const insights = page.getByRole("link", { name: "View class insights: Mid-Semester Examination 1" });
    await expect(insights).toHaveAttribute("href", /\/faculty\/assessments\/.+\/insights$/);
    await expect(page.getByRole("listitem", { name: "Quiz 3 · Solutions" })).toContainText("Live");
    await page.getByRole("link", { name: "Continue building: Mid-Semester Examination 2" }).click();
    await expect(page.getByRole("heading", { name: "Mid-Semester Examination 2" })).toBeVisible();
  });

  test("build UT-3 from scratch, publish, close, analyse and release", async ({ page }) => {
    await createDraftQuestion(page, "UT3 draft A: what is the molarity after diluting 50 mL of 0.2 M to 100 mL?");
    await createDraftQuestion(page, "UT3 draft B: what volume of 2 M stock gives 500 mL of 0.1 M?");
    await page.goto("/faculty/assessments");
    await page.getByRole("link", { name: "New assessment" }).click();
    await expect(page.getByRole("heading", { name: "New assessment" })).toBeVisible();

    // Step 1: details with validation.
    const create = page.getByRole("button", { name: "Create draft and add questions" });
    await create.click();
    await expect(page.getByText("Enter a title of 3 to 200 characters.")).toBeVisible();
    await page.getByLabel("Title").fill("Unit Test 3");
    await page.getByLabel("Short code").fill("ut-3");
    await page.getByLabel("Type").selectOption({ label: "Unit test" });
    await page.getByLabel("Duration (minutes)").fill("0");
    await page.getByLabel("Opens at (IST)").fill("2026-12-20T10:00");
    await page.getByLabel("Closes at (IST)").fill("2026-12-20T09:00");
    await page.getByLabel("Hard").fill("30");
    await create.click();
    await expect(page.getByText("Between 1 minute and 4 h (your institute's limit)")).toBeVisible();
    await expect(page.getByText("Closing time must be after the opening time.")).toBeVisible();
    await expect(page.getByText("Easy + medium + hard must add up to 100%.")).toBeVisible();
    await expect(page.getByText("Total 110% — should be 100%")).toBeVisible();
    await page.getByLabel("Duration (minutes)").fill("30");
    await page.getByLabel("Opens at (IST)").fill(istInput(-1));
    await page.getByLabel("Closes at (IST)").fill(istInput(48));
    await page.getByLabel("Hard").fill("20");
    await page.getByLabel("Attempts allowed").fill("2");
    await page.getByLabel("Instructions for students").fill("Calculators allowed.");
    const shuffle = page.getByRole("switch", { name: /Shuffle question order/ });
    await shuffle.click();
    await expect(shuffle).toHaveAttribute("aria-checked", "false");
    await page.getByLabel("Personal insights for students").selectOption("immediately");
    await create.click();
    await expectToast(page, "Draft created. Now pick the questions.");
    await expect(page).toHaveURL(/\/faculty\/assessments\/[^/]+\?step=1$/);
    await expect(page.getByRole("heading", { name: "Unit Test 3" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("UT-3");
    await expect(page.getByRole("button", { name: /Questions$/ })).toHaveAttribute("aria-current", "step");

    // Step 2: pick questions, reorder, set marks, remove.
    await expect(page.getByText("No questions yet")).toBeVisible();
    await page.getByLabel("Filter by unit").selectOption({ label: "Unit IV · Solutions & Concentration" });
    await page.getByLabel("Filter by difficulty").selectOption("medium");
    await addAllMatching(page, "of 0.5 M HCl", 2);
    await addAllMatching(page, "of 2.0 M HCl", 2);
    await page.getByLabel("Filter by difficulty").selectOption("");
    await addAllMatching(page, "UT3 draft A", 1);
    await addAllMatching(page, "UT3 draft B", 1);
    await expect(paper(page)).toHaveCount(6);
    await expect(page.getByText("6 questions · 12 marks")).toBeVisible();

    const secondStem = (await paper(page).nth(1).locator("p").first().textContent())!;
    await page.getByRole("button", { name: "Move question 2 up" }).click();
    await saved(page);
    await expect(paper(page).first()).toContainText(secondStem);
    await page.getByRole("button", { name: "Move question 1 down" }).click();
    await saved(page);
    await expect(paper(page).nth(1)).toContainText(secondStem);

    await page.getByLabel("Marks for question 1").fill("3");
    await page.getByLabel("Marks for question 1").press("Enter");
    await saved(page);
    await expect(page.getByText("6 questions · 13 marks")).toBeVisible();
    await page.getByRole("button", { name: "Remove question 4" }).click();
    await saved(page);
    await expect(paper(page)).toHaveCount(5);

    // Blueprint check reflects the saved paper.
    const blueprint = page.getByRole("region", { name: "Blueprint check" });
    await expect(blueprint.getByText("Questions", { exact: true })).toBeVisible();
    await expect(blueprint).toContainText("10 of 30 min");
    await expect(blueprint).toContainText("Easy questions are 0%; blueprint targets 30%.");
    await expect(blueprint).toContainText("2 question(s) are not yet approved.");
    await expect(blueprint).toContainText("CO4");

    // Approve one draft inline from the paper.
    await expect(page.getByText("2 questions aren't approved yet")).toBeVisible();
    const draftA = paper(page).filter({ hasText: "UT3 draft A" });
    await draftA.getByRole("button", { name: /^Approve paper question/ }).click();
    await expectToast(page, "Approved. It can now be used in assessments.");
    await expect(page.getByText("1 question isn't approved yet")).toBeVisible();

    // Step 3: review, fix the blocker inline, publish.
    await page.getByRole("button", { name: "Review and publish" }).click();
    await expect(page).toHaveURL(/step=2/);
    await expect(page.getByText("1 question is not approved.")).toBeVisible();
    const publish = page.getByRole("button", { name: "Publish", exact: true });
    await expect(publish).toBeDisabled();
    await page.getByRole("button", { name: "Approve all" }).click();
    await expectToast(page, "Approved 1 question.");
    await expect(page.getByText("Everything needed to publish is in place.")).toBeVisible();
    await expect(page.getByText("Unit test", { exact: true })).toBeVisible();
    await expect(page.locator("dd", { hasText: /^30 min$/ })).toBeVisible();
    await expect(page.getByText("No / Yes")).toBeVisible();
    await expect(page.getByText("Immediately after submission")).toBeVisible();
    await publish.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Publish UT-3?");
    await expect(dialog).toContainText("The paper is frozen once published");
    await dialog.getByRole("button", { name: "Publish" }).click();
    await expectToast(page, "UT-3 is published.");

    // Lifecycle: close, analyse, release.
    await expect(page.getByText("Live now")).toBeVisible();
    await expect(page.getByRole("list", { name: "Question paper" }).getByRole("listitem")).toHaveCount(5);
    await page.getByRole("button", { name: "Close now" }).click();
    await expect(page.getByRole("dialog")).toContainText("submitted automatically");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Close now" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close now" }).click();
    await expectToast(page, "Assessment closed. Run the analysis next.");
    await expect(page.getByText("1. Run the analysis")).toBeVisible();
    await page.getByRole("button", { name: "Run analysis" }).click();
    await expectToast(page, /Analysis complete: 0 attempts and 5 questions analysed\./);
    await expect(page.getByRole("link", { name: "Preview class insights" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Re-run analysis" })).toBeVisible();
    await page.getByRole("button", { name: "Release results" }).click();
    await expect(page.getByRole("dialog")).toContainText("This can't be undone.");
    await page.getByRole("dialog").getByRole("button", { name: "Release results" }).click();
    await expectToast(page, "Results released.");
    await expect(page.getByText("Results are out")).toBeVisible();
    await expect(page.getByRole("link", { name: "View class insights" })).toHaveAttribute("href", /\/insights$/);
    await expect(page.getByRole("link", { name: "Item analysis" })).toHaveAttribute("href", /\/items$/);

    await page.goto("/faculty/assessments");
    await expect(page.getByRole("listitem", { name: "Unit Test 3", exact: true })).toContainText("Results released");
  });

  test("continue the seeded MSE-2 draft: edit details, add and remove questions", async ({ page }) => {
    await page.goto("/faculty/assessments");
    await page.getByRole("link", { name: "Continue building: Mid-Semester Examination 2" }).click();
    // An empty draft opens on the Questions step.
    await expect(page.getByRole("button", { name: /Questions$/ })).toHaveAttribute("aria-current", "step");
    await expect(page.getByRole("button", { name: "Review and publish" })).toBeDisabled();
    await page.getByRole("button", { name: /Details$/ }).click();
    await expect(page.getByLabel("Title")).toHaveValue("Mid-Semester Examination 2");
    await expect(page.getByLabel("Class")).toBeDisabled();
    await expect(page.getByLabel("Opens at (IST)")).toHaveValue("2026-12-14T09:00");
    const saveDetails = page.getByRole("button", { name: "Save details" });
    await expect(saveDetails).toBeDisabled();
    // The institute allows up to 4 h; quick presets cover the usual lengths.
    await page.getByLabel("Duration (minutes)").fill("300");
    await saveDetails.click();
    await expect(page.getByText("Between 1 minute and 4 h (your institute's limit)")).toBeVisible();
    await page.getByRole("group", { name: "Common lengths" }).getByRole("button", { name: "3 h" }).click();
    await expect(page.getByLabel("Duration (minutes)")).toHaveValue("180");
    await expect(page.getByText(/^3 h\. Students with PwD provisions get extra time on top \(at 20 min per hour: 4 h\)/)).toBeVisible();
    await page.getByLabel("Duration (minutes)").fill("120");
    await saveDetails.click();
    await expectToast(page, "Details saved.");
    await expect(page.getByText("Mid-semester exam · 2 h")).toBeVisible();

    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page.getByRole("button", { name: /Questions$/ })).toHaveAttribute("aria-current", "step");
    await addAllMatching(page, "molar mass of NaOH", 1);
    await addAllMatching(page, "molar mass of MgO", 1);
    // Already-added questions can be shown and removed from the bank list too.
    await page.getByLabel("Hide questions already in the paper").uncheck();
    await bankSearch(page).fill("molar mass of MgO");
    await page.getByRole("list", { name: "Question bank" }).getByRole("button", { name: "Remove" }).click();
    await saved(page);
    await expect(paper(page)).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Blueprint check" })).toContainText("Expected time vs duration");

    await page.getByRole("button", { name: "Review and publish" }).click();
    await expect(page.getByText("Everything needed to publish is in place.")).toBeVisible();
    await expect(page.locator("dd", { hasText: /^2 h$/ })).toBeVisible();
    await page.getByRole("button", { name: "Edit details" }).click();
    await expect(page.getByLabel("Title")).toBeVisible();

    // Removing the last question leaves the saved paper untouched and says so.
    await page.getByRole("button", { name: /Questions$/ }).click();
    await page.getByRole("button", { name: "Remove question 1" }).click();
    await expect(page.getByText("Add a question to save")).toBeVisible();
    await expect(page.getByText("An empty paper isn't saved.")).toBeVisible();
  });

  test("close the live quiz and run its analysis", async ({ page }) => {
    await page.goto("/faculty/assessments");
    await page.getByRole("link", { name: "Manage: Quiz 3 · Solutions" }).click();
    await expect(page.getByText("Live now")).toBeVisible();
    await expect(page.getByRole("list", { name: "Lifecycle" })).toContainText("Published");
    await expect(page.getByText("Locked after publishing.")).toBeVisible();
    await page.getByRole("button", { name: "Close now" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close now" }).click();
    await expectToast(page, "Assessment closed.");
    await expect(page.getByText("Closed", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Run analysis" }).click();
    await expectToast(page, "Analysis complete");
    await page.getByRole("link", { name: "Preview class insights" }).click();
    await expect(page).toHaveURL(/\/insights$/);
  });

  test("released assessment links to insights and can re-run analysis", async ({ page }) => {
    await page.goto("/faculty/assessments");
    await page.getByRole("link", { name: "Open Mid-Semester Examination 1" }).click();
    await expect(page.getByText("Results are out")).toBeVisible();
    await expect(page.getByRole("list", { name: "Question paper" }).getByRole("listitem")).toHaveCount(25);
    await page.getByRole("button", { name: "Re-run analysis" }).click();
    await expectToast(page, "Analysis complete");
    await page.getByRole("link", { name: "Item analysis" }).click();
    await expect(page).toHaveURL(/\/items$/);
  });
});
