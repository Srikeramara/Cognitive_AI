/**
 * The way most Indian college exams are written: by hand. Written questions with a rubric, true/false and
 * assertion–reason, marking anonymous scripts question by question, and entering marks for a paper test.
 * Seeded: CT-2 (online, 22 long answers still to mark) and UT-4P (paper, released).
 */
import { expect, test, type Page } from "@playwright/test";

import { expectToast, trackPageErrors } from "../helpers";
import { apiAs, expectError, loginFaculty } from "./util";

const LONG = "Explain, with a worked example, how to find the limiting reagent when 4 g of H2 burns in 16 g of O2.";
const TF = "True or false: the molality of a solution changes when it is heated.";
const ASSERTION = "Molarity of a solution decreases on heating.";
const REASON = "The volume of a solution increases on heating while the moles of solute stay the same.";

async function newQuestion(page: Page) {
  await page.goto("/faculty/questions");
  await page.getByRole("link", { name: "New question" }).click();
  await expect(page.getByRole("heading", { name: "New question" })).toBeVisible();
}

const scorePreview = (page: Page) => page.locator("p[aria-live=polite]").filter({ hasText: "/" });

test.describe("Faculty · Written answers and paper tests", () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = trackPageErrors(page);
    await loginFaculty(page);
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test("long answer with a rubric: validation, preview and save", async ({ page }) => {
    await newQuestion(page);
    await page.getByRole("radio", { name: /^Long answer/ }).check();
    const lines = page.getByRole("list", { name: "Rubric" }).getByRole("listitem");
    await expect(lines).toHaveCount(2); // a long answer starts with a two-line rubric
    await page.getByLabel("Question stem").fill(LONG);
    await page.getByLabel(/^Topic\*?$/).selectOption({ label: "Limiting reagent" });
    await page.getByRole("button", { name: "Save question" }).click();
    await expectError(page, "Every rubric line needs a description.");

    await page.getByLabel("Rubric line 1 description").fill("Converts both masses to moles");
    await page.getByLabel("Rubric line 2 description").fill("Identifies O2 as limiting using the mole ratio");
    await page.getByRole("button", { name: "Add a common mistake" }).click();
    await page.getByLabel("Rubric line 3 description").fill("Compares masses instead of moles");
    await expect(page.getByLabel("Rubric line 3 kind")).toHaveValue("error");
    await page.getByLabel("Rubric line 1 points").fill("0");
    await page.getByRole("button", { name: "Save question" }).click();
    await expectError(page, "Each criterion must be worth some points.");
    await page.getByLabel("Rubric line 1 points").fill("4");
    await page.getByLabel("Word limit").fill("150");

    const preview = page.getByRole("region", { name: "Student preview" });
    await expect(preview).toContainText("Write your answer… (about 150 words)");
    await page.getByRole("button", { name: "Save question" }).click();
    await expectToast(page, "Question saved as a draft.");
    await page.getByLabel("Search").fill("4 g of H2 burns");
    const row = page.getByRole("list", { name: "Questions" }).getByRole("listitem").filter({ hasText: LONG });
    await expect(row).toContainText("Long answer");
  });

  test("true/false and assertion–reason come with their fixed options", async ({ page }) => {
    await newQuestion(page);
    await page.getByRole("radio", { name: /^True \/ false/ }).check();
    await expect(page.getByLabel("Option A text")).toHaveValue("True");
    await expect(page.getByLabel("Option B text")).toHaveValue("False");
    await expect(page.getByLabel("Option A text")).toHaveAttribute("readonly", "");
    await expect(page.getByLabel("Option C text")).toHaveCount(0);
    await page.getByLabel("Question stem").fill(TF);
    await page.getByLabel(/^Topic\*?$/).selectOption({ label: "Molarity & molality" });
    await page.getByRole("button", { name: "Save question" }).click();
    await expectError(page, "Mark the correct option.");
    await page.getByLabel("Option B is correct").check();
    await page.getByRole("button", { name: "Save question" }).click();
    await expectToast(page, "Question saved as a draft.");

    await newQuestion(page);
    await page.getByRole("radio", { name: /^Assertion–reason/ }).check();
    await expect(page.getByLabel("Question stem")).toBeHidden(); // written as A and R instead
    await expect(page.getByLabel("Option A text")).toHaveValue("Both A and R are true, and R is the correct explanation of A");
    await expect(page.getByLabel("Option D text")).toHaveValue("A is false, but R is true");
    await page.getByLabel(/^Topic\*?$/).selectOption({ label: "Molarity & molality" });
    await page.getByLabel("Option A is correct").check();
    await page.getByRole("button", { name: "Save question" }).click();
    await expectError(page, "Write both the assertion (A) and the reason (R).");
    // By role: the type picker's radio is also named "Assertion–reason · Assertion (A) and Reason (R)…".
    await page.getByRole("textbox", { name: /^Assertion \(A\)/ }).fill(ASSERTION);
    await page.getByRole("textbox", { name: /^Reason \(R\)/ }).fill(REASON);
    await expect(page.getByRole("region", { name: "Student preview" })).toContainText(ASSERTION);
    await page.getByRole("button", { name: "Save question" }).click();
    await expectToast(page, "Question saved as a draft.");
    await page.getByLabel("Search").fill("Molarity of a solution decreases on heating");
    await expect(page.getByRole("list", { name: "Questions" }).getByRole("listitem").first()).toContainText("Assertion–reason");
  });

  test("marks written answers on anonymous scripts against the rubric", async ({ page }) => {
    await page.goto("/faculty/assessments");
    // The list's next step for a closed test with unmarked answers is marking, not releasing.
    await expect(page.getByRole("link", { name: "Mark 22 answers: Class Test 2 · Percent yield" })).toHaveAttribute("href", /\/marking$/);
    await page.getByRole("link", { name: "Class Test 2 · Percent yield", exact: true }).click();
    await expect(page.getByText("22 written answers to mark")).toBeVisible();
    await page.getByRole("link", { name: "Mark written answers" }).click();
    await expect(page.getByRole("heading", { name: "Mark written answers", level: 1 })).toBeVisible();

    const questions = page.getByRole("list", { name: "Written questions" });
    await expect(questions.getByRole("button", { name: /^Q1 · 1 mark\b/ })).toContainText("Done");
    await expect(questions.getByRole("button", { name: /^Q2 · 5 marks/ })).toContainText("22 to mark");
    // It opens on the first unmarked script: a number, never a name.
    await expect(page.getByText(/^Script \d+ · \d+ of \d+$/)).toBeVisible();
    await expect(page.getByLabel("Student answer")).not.toBeEmpty();
    await expect(scorePreview(page)).toHaveText("0 / 5");

    // Keys 1–9 tick rubric lines; marks scale to the question's 5 marks (criteria are worth 5 points in all).
    await page.keyboard.press("1");
    await page.keyboard.press("2");
    await expect(scorePreview(page)).toHaveText("3 / 5");
    await page.getByRole("checkbox", { name: /Missing or wrong units/ }).check();
    await expect(scorePreview(page)).toHaveText("2.5 / 5");
    await page.getByLabel("Your adjustment (marks)").fill("0.5");
    await expect(scorePreview(page)).toHaveText("3 / 5");
    await page.getByLabel("Comment for the student (optional)").fill("Good method. Write g after every mass.");
    const first = await page.getByText(/^Script \d+/).textContent();
    await page.getByRole("button", { name: "Save and next" }).click();
    await expect(questions.getByRole("button", { name: /^Q2 · 5 marks/ })).toContainText("21 to mark");
    await expect(page.getByText(/^Script \d+/)).not.toHaveText(first!); // moved on to the next unmarked script
    await expect(scorePreview(page)).toHaveText("0 / 5");
    await expect(page.getByLabel("Comment for the student (optional)")).toHaveValue("");

    // Results can't be released while answers wait to be marked.
    await page.getByRole("link", { name: "CT-2" }).click();
    await expect(page.getByText("21 written answers to mark")).toBeVisible();
  });

  test("enters question-wise marks for a paper test: either/or counted once, paste from a spreadsheet", async ({ page }) => {
    // A new paper test with the same questions as UT-4P: Q1–Q4 objective (2 each), Q5(a) OR Q5(b) (6).
    const [offering] = await apiAs<{ id: string }[]>(page, "GET", "/offerings");
    const list = await apiAs<{ id: string; short_code: string | null }[]>(page, "GET", `/assessments?offering_id=${offering.id}`);
    const ut4 = await apiAs<{ items: { question_id: string; marks: number; choice_group: string | null }[] }>(
      page,
      "GET",
      `/assessments/${list.find((a) => a.short_code === "UT-4P")!.id}`,
    );
    const when = new Date(Date.now() + 2 * 86_400_000);
    const created = await apiAs<{ id: string }>(page, "POST", "/assessments", {
      offering_id: offering.id,
      title: "Unit Test 5 (written on paper)",
      assessment_type: "unit_test",
      delivery: "paper",
      duration_minutes: 60,
      opens_at: when.toISOString(),
      closes_at: new Date(when.getTime() + 3 * 3_600_000).toISOString(),
    });
    await apiAs(page, "PUT", `/assessments/${created.id}/items`, {
      items: ut4.items.map((i) => ({ question_id: i.question_id, marks: i.marks, choice_group: i.choice_group })),
    });
    await apiAs(page, "POST", `/assessments/${created.id}/publish`);

    await page.goto(`/faculty/assessments/${created.id}`);
    await expect(page.getByText("Written on paper", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Enter marks" }).click();
    const sheet = page.getByRole("table", { name: "Marks sheet" });
    await expect(sheet).toBeVisible();
    await expect(page.getByText(/0 of \d+ students entered · out of 14/)).toBeVisible();
    await expect(sheet.getByText("or 5")).toHaveCount(2); // one either/or choice, numbered as on the paper
    await expect(sheet.getByRole("columnheader", { name: /^Q5\(a\)/ })).toBeVisible();
    await expect(sheet.getByRole("columnheader", { name: /^Q5\(b\)/ })).toBeVisible();
    await expect(sheet.getByRole("columnheader", { name: /^Q6/ })).toHaveCount(0);

    const cell = (r: number, c: number) => page.locator(`#cell-${r}-${c}`);
    const total = (r: number) => sheet.getByRole("row").nth(r + 1).getByRole("cell").last();
    await cell(0, 0).fill("2");
    await cell(0, 1).fill("3"); // more than the question's 2 marks
    await expect(page.getByLabel(/, Q5\(b\)$/).first()).toBeVisible();
    await expect(cell(0, 1)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: "Save 1 student" })).toBeDisabled();
    await cell(0, 1).fill("0");
    await cell(0, 4).fill("4");
    await cell(0, 5).fill("5"); // answered both alternatives: the better one counts
    await expect(total(0)).toHaveText("7");
    // Enter moves down the column, like a register.
    await cell(0, 0).press("Enter");
    await expect(cell(1, 0)).toBeFocused();

    // Paste two rows straight from Excel or Google Sheets.
    await cell(1, 0).evaluate((el) => {
      const data = new DataTransfer();
      data.setData("text", "2\t2\t0\t2\t6\t\n0\t2\t2\t2\t\t3");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expectToast(page, "Pasted 2 rows.");
    await expect(total(1)).toHaveText("12");
    await expect(total(2)).toHaveText("9");
    await sheet.getByRole("row").nth(4).getByRole("checkbox").check(); // absent
    await expect(total(3)).toHaveText("Absent");

    await page.getByRole("button", { name: "Save 4 students" }).click();
    await expectToast(page, "Marks saved.");
    await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
    await page.reload();
    await expect(page.getByText(/^3 of \d+ students entered/)).toBeVisible();
    await expect(cell(1, 4)).toHaveValue("6");
    await expect(total(0)).toHaveText("7");
  });
});
