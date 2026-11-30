import { expect, test, type Page } from "@playwright/test";

import { expectToast, trackPageErrors } from "../helpers";
import { createDraftQuestion, expectError, loginFaculty } from "./util";

const SINGLE = "What is the molarity when 10 mL of 1 M HCl is diluted to 100 mL?";
const MULTI = "Which of these changes keep the number of moles of solute unchanged?";
const NUMERIC = "Calculate the molarity of 4 g NaOH dissolved in 250 mL of solution.";
const SHORT = "Explain why molality does not change with temperature.";

async function newQuestion(page: Page) {
  await page.goto("/faculty/questions");
  await page.getByRole("link", { name: "New question" }).click();
  await expect(page.getByRole("heading", { name: "New question" })).toBeVisible();
}

function row(page: Page, stem: string) {
  return page.getByRole("list", { name: "Questions" }).getByRole("listitem").filter({ hasText: stem });
}

async function search(page: Page, text: string) {
  await page.getByLabel("Search").fill(text);
}

test.describe("Faculty · Question bank and editor", () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = trackPageErrors(page);
    await loginFaculty(page);
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test("bank lists questions with profile badges, filters and searches", async ({ page }) => {
    await page.goto("/faculty/questions");
    await expect(page.getByLabel("Course")).toHaveValue(/.+/);
    await expect(page.getByText("80 questions")).toBeVisible();
    const first = page.getByRole("listitem", { name: "Question 1", exact: true });
    await expect(first).toContainText("What is the molar mass of");
    await expect(first).toContainText("Unit II · Molar mass");
    await expect(first).toContainText("CO2");
    await expect(first).toContainText("Easy");
    await expect(first).toContainText("Concept");
    await expect(first).toContainText("BTL-3");
    await expect(first).toContainText("1:00");
    await expect(first).toContainText("Approved");

    await page.getByLabel(/^Topic\*?$/).selectOption({ label: "Dilution" });
    await expect(page.getByText("4 of 80 questions match")).toBeVisible();
    await search(page, "500 mL");
    await expect(page.getByText("1 of 80 questions match")).toBeVisible();
    await search(page, "no such stem anywhere");
    await expect(page.getByText("No questions match these filters")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByText("80 questions")).toBeVisible();
    await page.getByRole("tab", { name: /^Retired/ }).click();
    await expect(page.getByText("No questions match these filters")).toBeVisible();
    await page.getByRole("tab", { name: /^All/ }).click();
    // Show more reveals the rest of the list.
    await expect(page.getByRole("list", { name: "Questions" }).getByRole("listitem")).toHaveCount(25);
    await page.getByRole("button", { name: /Show more/ }).click();
    await expect(page.getByRole("list", { name: "Questions" }).getByRole("listitem")).toHaveCount(75); // 25, then 50 more
    await page.getByRole("button", { name: /Show more/ }).click();
    await expect(page.getByRole("list", { name: "Questions" }).getByRole("listitem")).toHaveCount(80);
    await expect(page.getByRole("button", { name: /Show more/ })).toHaveCount(0);
  });

  test("single-correct MCQ: validation, profile, preview and save", async ({ page }) => {
    await newQuestion(page);
    await page.getByRole("button", { name: "Save question" }).click();
    await expect(page.getByText("Write the question (at least 5 characters).")).toBeVisible();
    await expect(page.getByText("Choose the topic this question tests.")).toBeVisible();
    await expect(page.getByText("Fix the highlighted fields to save.")).toBeVisible();

    await page.getByLabel("Question stem").fill(SINGLE);
    await page.getByLabel(/^Topic\*?$/).selectOption({ label: "Dilution" });
    // Picking the topic fills in its linked CO.
    await expect(page.getByLabel("Course outcome")).toHaveValue(/.+/);
    await expect(page.getByText("This topic is linked to CO4")).toBeVisible();
    await page.getByRole("button", { name: "Save question" }).click();
    await expectError(page, "Option A is empty. Fill it in or remove it.");

    for (const [l, body] of [["A", "0.1 M"], ["B", "0.01 M"], ["C", "1 M"], ["D", "10 M"]] as const) {
      await page.getByLabel(`Option ${l} text`).fill(body);
    }
    await page.getByRole("button", { name: "Save question" }).click();
    await expectError(page, "Mark the correct option.");
    await page.getByLabel("Option A is correct").check();
    await expect(page.getByText("Mark the correct option.")).toHaveCount(0);
    // Marking another option moves the single correct answer.
    await page.getByLabel("Option B is correct").check();
    await expect(page.getByLabel("Option A is correct")).not.toBeChecked();
    await page.getByLabel("Option A is correct").check();
    await page.getByLabel("Option B distractor rationale").fill("divides by 100 instead of 10");
    await page.getByRole("button", { name: "Remove option D" }).click();
    await expect(page.getByLabel("Option D text")).toHaveCount(0);
    await page.getByRole("button", { name: "Add option D" }).click();
    await page.getByLabel("Option D text").fill("0.1 M");
    await page.getByRole("button", { name: "Save question" }).click();
    await expectError(page, "Two options have the same text.");
    await page.getByRole("button", { name: "Remove option D" }).click();

    await page.getByLabel("Difficulty").selectOption("medium");
    await page.getByLabel("Concept or application").selectOption("application");
    await page.getByLabel("Bloom's level").selectOption({ label: "BTL-3 Apply" });
    await page.getByLabel("Expected time (seconds)").fill("5");
    await page.getByRole("button", { name: "Save question" }).click();
    await expect(page.getByText("Between 10 seconds and 60 minutes")).toBeVisible();
    await page.getByRole("button", { name: "2:00", exact: true }).click();
    await expect(page.getByLabel("Expected time (seconds)")).toHaveValue("120");
    await expect(page.getByText("= 2:00 (m:ss)")).toBeVisible();
    await page.getByLabel("Default marks").fill("0");
    await page.getByRole("button", { name: "Save question" }).click();
    await expect(page.getByText("Marks must be more than 0")).toBeVisible();
    await page.getByLabel("Default marks").fill("2");
    const skills = page.locator("#q-skills");
    await skills.fill("dilution");
    await skills.press("Enter");
    await skills.pressSequentially("unit conversion,");
    await skills.fill("typo");
    await skills.press("Enter");
    await page.getByRole("button", { name: "Remove skill typo" }).click();
    await expect(page.getByRole("list", { name: "Added skills" }).getByRole("listitem")).toHaveCount(2);
    await page.getByLabel("Worked explanation").fill("M1V1 = M2V2, so M2 = 1 × 10 / 100 = 0.1 M.");

    const preview = page.getByRole("region", { name: "Student preview" });
    await expect(preview).toContainText(SINGLE);
    await expect(preview).toContainText("2 marks");
    await expect(preview).toContainText("about 2:00");
    await preview.getByRole("button", { name: "Show answer" }).click();
    await expect(preview.getByLabel("Correct")).toHaveCount(1);
    await expect(preview).toContainText("M1V1 = M2V2");

    await page.getByRole("button", { name: "Save question" }).click();
    await expectToast(page, "Question saved as a draft.");
    await expect(page).toHaveURL(/\/faculty\/questions\?course=/);
    await search(page, "10 mL of 1 M HCl");
    await expect(row(page, SINGLE)).toContainText("Draft");
    await expect(row(page, SINGLE)).toContainText("Medium");
    await expect(row(page, SINGLE)).toContainText("Application");
    await expect(row(page, SINGLE)).toContainText("2:00");
  });

  test("multi-correct MCQ with save and add another", async ({ page }) => {
    await newQuestion(page);
    await page.getByRole("radio", { name: /Multi-correct MCQ/ }).check();
    await page.getByLabel("Question stem").fill(MULTI);
    await page.getByLabel(/^Topic\*?$/).selectOption({ label: "Dilution" });
    for (const [l, body] of [["A", "Adding water"], ["B", "Adding more solute"], ["C", "Taking out half the solution"], ["D", "Evaporating solute"]] as const) {
      await page.getByLabel(`Option ${l} text`).fill(body);
    }
    await page.getByRole("button", { name: "Save question" }).click();
    await expectError(page, "Mark at least one correct option.");
    await page.getByLabel("Option A is correct").check();
    await page.getByLabel("Option C is correct").check();
    await expect(page.getByRole("region", { name: "Student preview" })).toContainText("Select all that apply.");
    // Switching to single-correct with two correct options is flagged.
    await page.getByRole("radio", { name: /Single-correct MCQ/ }).check();
    await page.getByRole("button", { name: "Save question" }).click();
    await expectError(page, "A single-correct MCQ needs exactly one correct option.");
    await page.getByRole("radio", { name: /Multi-correct MCQ/ }).check();
    await expect(page.getByText("exactly one correct option")).toHaveCount(0);
    await page.getByRole("button", { name: "Add option E" }).click();
    await page.getByLabel("Option E text").fill("Adding a different solvent");

    await page.getByRole("button", { name: "Save and add another" }).click();
    await expectToast(page, "Question saved as a draft.");
    // The form is cleared but keeps the profile for the next question.
    await expect(page).toHaveURL(/\/faculty\/questions\/new/);
    await expect(page.getByLabel("Question stem")).toHaveValue("");
    await expect(page.getByLabel("Option A text")).toHaveValue("");
    await expect(page.getByLabel(/^Topic\*?$/)).not.toHaveValue("");
    await page.getByRole("button", { name: "Cancel" }).click();
    await search(page, "moles of solute unchanged");
    await expect(row(page, MULTI)).toContainText("Multi-correct MCQ");
  });

  test("numeric and short-answer questions", async ({ page }) => {
    await newQuestion(page);
    await page.getByRole("radio", { name: /Numeric answer/ }).check();
    await page.getByLabel("Question stem").fill(NUMERIC);
    await page.getByLabel(/^Topic\*?$/).selectOption({ label: "Molarity & molality" });
    await page.getByRole("button", { name: "Save question" }).click();
    await expect(page.getByText("Enter the correct numeric answer.")).toBeVisible();
    await page.getByLabel("Correct answer").fill("0.4");
    await page.getByLabel("Tolerance (±)").fill("-1");
    await page.getByRole("button", { name: "Save question" }).click();
    await expect(page.getByText("Tolerance must be zero or more.")).toBeVisible();
    await page.getByLabel("Tolerance (±)").fill("0.01");
    await page.getByLabel("Unit", { exact: true }).fill("mol/L");
    const preview = page.getByRole("region", { name: "Student preview" });
    await expect(preview).toContainText("mol/L");
    await preview.getByRole("button", { name: "Show answer" }).click();
    await expect(preview).toContainText("0.4 ± 0.01");
    await page.getByRole("button", { name: "Save question" }).click();
    await expectToast(page, "Question saved as a draft.");

    await newQuestion(page);
    await page.getByRole("radio", { name: /Short answer/ }).check();
    // Short answers are auto-marked when they match an accepted answer; anything else waits for the faculty.
    await expect(page.getByText(/Matching ignores capitals, spacing and full stops/)).toBeVisible();
    await page.getByLabel("Accepted answers (optional)").fill("mass of solvent does not change\nmass doesn't change");
    await page.getByLabel("Question stem").fill(SHORT);
    await page.getByLabel(/^Topic\*?$/).selectOption({ label: "Molarity & molality" });
    await page.getByLabel("Worked explanation").fill("Molality uses mass of solvent, which does not change with temperature.");
    await expect(page.getByRole("region", { name: "Student preview" })).toContainText("Type your answer…");
    await page.getByRole("button", { name: "Save question" }).click();
    await expectToast(page, "Question saved as a draft.");
    await search(page, "molality does not change");
    await expect(row(page, SHORT)).toContainText("Short answer");
    await search(page, "4 g NaOH");
    await expect(row(page, NUMERIC)).toContainText("Numeric answer");
  });

  test("review workflow: send for review, back to draft, approve, retire, restore", async ({ page }) => {
    await page.goto("/faculty/questions");
    await search(page, "10 mL of 1 M HCl");
    const r = row(page, SINGLE);
    await r.getByRole("button", { name: "Send for review" }).click();
    await expectToast(page, "Sent for review.");
    await expect(r).toContainText("In review");
    await r.getByRole("button", { name: "Back to draft" }).click();
    await expectToast(page, "Moved back to draft.");
    await expect(r).toContainText("Draft");
    await r.getByRole("button", { name: "Approve" }).click();
    await expectToast(page, "Approved.");
    await expect(r).toContainText("Approved");
    await r.getByRole("button", { name: "Retire" }).click();
    await expectToast(page, "Retired.");
    await expect(r).toContainText("Retired");
    await expect(r.getByRole("link", { name: "Edit" })).toHaveCount(0);

    // A retired question can't be edited until restored.
    await r.getByRole("link", { name: SINGLE }).click();
    await expect(page.getByText("This question is retired")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
    await page.getByRole("button", { name: "Restore" }).click();
    await expectToast(page, "Moved back to draft.");
    await expect(page.getByText("This question is retired")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
  });

  test("editing an approved question sends it back to review", async ({ page }) => {
    // Numeric question: editing MCQs currently fails in the backend (see report: option label unique violation).
    await page.goto("/faculty/questions");
    await search(page, "(Answer in mol");
    const r = page.getByRole("list", { name: "Questions" }).getByRole("listitem").first();
    const stem = (await r.getByRole("link").first().textContent())!.trim();
    await r.getByRole("link", { name: "Edit" }).click();
    await expect(page.getByRole("heading", { name: "Edit question" })).toBeVisible();
    await expect(page.getByText("This question is approved")).toBeVisible();
    await expect(page.getByText("Saving changes creates version 2")).toBeVisible();
    await expect(page.getByLabel(/^Topic\*?$/)).toHaveValue(/.+/);
    await expect(page.getByRole("radio", { name: /Numeric answer/ })).toBeChecked();
    await expect(page.getByLabel("Correct answer")).toHaveValue(/\d/);
    await page.getByLabel("Question stem").fill(`${stem} (revised wording)`);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expectToast(page, /Saved as version 2\. It's back in review/);
    await search(page, "revised wording");
    const edited = row(page, "revised wording");
    await expect(edited).toContainText("In review");
    await expect(edited).toContainText("v2");

    // Links like the Home page's "awaiting review" land pre-filtered, and filters stay in the URL.
    const courseId = new URL(page.url()).searchParams.get("course");
    await page.goto(`/faculty/questions?course=${courseId}&status=in_review`);
    await expect(page.getByRole("tab", { name: /^In review/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByLabel("Course")).toHaveValue(courseId!);
    await expect(row(page, "revised wording")).toBeVisible();
    await expect(page.getByRole("list", { name: "Questions" }).getByRole("listitem")).toHaveCount(1);
    await page.getByRole("tab", { name: /^Approved/ }).click();
    await expect(page).toHaveURL(new RegExp(`course=${courseId}&status=approved`));
    await page.getByRole("tab", { name: /^All/ }).click();
    await expect(page).not.toHaveURL(/status=/);
  });

  test("bulk approve selected questions", async ({ page }) => {
    // Its own drafts: a test that leans on drafts left by earlier tests fails when run alone.
    await page.goto("/faculty/questions");
    for (const n of [1, 2, 3]) await createDraftQuestion(page, `Bulk approval draft ${n}: what is the molarity after dilution?`);
    await page.reload();
    await page.getByRole("tab", { name: /^Draft/ }).click();
    const items = page.getByRole("list", { name: "Questions" }).getByRole("listitem");
    await expect(items.first()).toBeVisible(); // wait for the list before counting
    const drafts = await items.count();
    expect(drafts).toBeGreaterThanOrEqual(3);
    await page.getByLabel(/Select all awaiting approval/).check();
    await expect(page.getByText(`${drafts} selected`)).toBeVisible();
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByText(/selected$/)).toHaveCount(0);
    await items.first().getByRole("checkbox").check();
    await items.nth(1).getByRole("checkbox").check();
    await page.getByRole("button", { name: "Approve selected" }).click();
    await expectToast(page, "Approved 2 questions.");
    await expect(items).toHaveCount(drafts - 2);
  });
});
