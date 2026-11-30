import { expect, test } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

/**
 * The accreditation pack, as a faculty member uses it at the end of a course: read CO attainment across
 * the semester's tests, enter the university's end-semester totals, record what was done about a gap, and
 * print the course file. The arithmetic itself is checked figure by figure in the backend tests.
 */
test.describe.configure({ mode: "serial" });

async function openClass(page: import("@playwright/test").Page) {
  await page.getByRole("link", { name: "Attainment" }).first().click();
  await expect(page.getByRole("heading", { name: "Attainment", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Open attainment for CY1101 section A" }).click();
  await expect(page.getByRole("heading", { name: "Fundamentals of Chemistry: attainment" })).toBeVisible();
}

test("faculty reads course attainment, enters end-semester marks and records an action", async ({ page }) => {
  const errors = trackPageErrors(page);
  await login(page, USERS.faculty);
  await openClass(page);

  // Mid-semester: the page says plainly what is still missing instead of showing zeros.
  const provisional = page.getByText("These figures are provisional").locator("..");
  await expect(provisional).toContainText("CT-2 is left out until its 22 written answer(s) are marked.");
  await expect(provisional).toContainText("End-semester marks are not entered yet");
  await expect(provisional).toContainText("No question in the tests counted is tagged with CO1");
  const outcomes = page.getByRole("table", { name: "Course outcome attainment" });
  await expect(outcomes.getByRole("row").filter({ hasText: "CO1" })).toContainText("Not assessed yet");
  await expect(outcomes.getByRole("columnheader", { name: "MSE-1" })).toBeVisible();
  await expect(outcomes.getByRole("columnheader", { name: "CT-2" })).toHaveCount(0); // not counted until marked
  const po1 = page.getByRole("table", { name: "Programme outcome attainment from this course" }).getByRole("row").filter({ hasText: "PO1" });
  await expect(po1).toContainText("CO1 (2), CO2 (3), CO3 (3), CO4 (3), CO5 (2)");
  // The seeded record: what was done comes first, in date order; what is planned comes after.
  const actions = page.getByRole("list", { name: "Actions taken" }).getByRole("listitem");
  await expect(actions).toHaveCount(2);
  await expect(actions.nth(0)).toContainText("CO3");
  await expect(actions.nth(0)).toContainText("Done · 06 Oct 2026");
  await expect(actions.nth(1)).toContainText("Planned");

  // End-semester totals, pasted as two columns the way they come out of Excel.
  await page.getByRole("button", { name: "Enter end-semester marks" }).click();
  const dialog = page.getByRole("dialog", { name: "End-semester marks" });
  const box = dialog.getByLabel("Roll number and marks, one student per line");
  await expect(box).toHaveValue(/24CSE1001/);
  const rolls = (await box.inputValue()).split("\n").map((line) => line.trim()).filter(Boolean);
  expect(rolls).toHaveLength(60);
  await box.fill(`${rolls[0]}\t130`);
  await expect(dialog.getByRole("alert")).toContainText("above the maximum of 100");
  await expect(dialog.getByRole("button", { name: /^Save/ })).toBeDisabled();
  // Half the class at 72, half at 45: exactly 50% reach 60, which is level 1 for every outcome.
  await box.fill(["Roll No\tMarks", ...rolls.map((roll, i) => `${roll}\t${i < 30 ? 72 : 45}`)].join("\n"));
  await dialog.getByRole("button", { name: "Save 60 marks" }).click();
  await expectToast(page, "Saved marks for 60 students.");
  await expect(page.getByText(/University totals entered for 60 of 60 students, out of 100; average 58.5%/)).toBeVisible();
  // Direct = 40% internal (at most 3) + 60% end-semester (1) is at most 1.8: every outcome is now below 2.
  await expect(page.getByText("0 of 5", { exact: true })).toBeVisible();
  await expect(outcomes.getByRole("row").filter({ hasText: "CO1" })).toContainText("Below target");
  const gaps = page.getByText("Outcomes below target: what the tests showed").locator("xpath=ancestor::div[contains(@class,'rounded-2xl')][1]");
  await expect(gaps.getByText("CO1 is at 1, 1 below the target of 2")).toBeVisible();
  await expect(gaps.getByRole("listitem").filter({ hasText: /^CO3 is at/ })).toContainText("Students attaining, test by test: UT-2");

  // Record what was done about it; the form starts from what the page already knows.
  await page.getByRole("button", { name: "Record an action" }).click();
  const form = page.getByRole("dialog", { name: "Record an action" });
  await expect(form.getByLabel("What the results showed")).toHaveValue("CO1 is at level 1 against a target of 2.");
  await expect(form.getByRole("button", { name: "Save" })).toBeDisabled(); // an action is required
  await form.getByLabel("What you did, or will do").fill("Two revision classes on atomic structure before the supplementary exam.");
  await form.getByLabel("Status").selectOption("done");
  await form.getByRole("button", { name: "Save" }).click();
  await expectToast(page, "Recorded as done.");
  await expect(actions).toHaveCount(3);
  await expect(page.getByRole("list", { name: "Actions taken" })).toContainText("Two revision classes on atomic structure");
  await actions.filter({ hasText: "Planned" }).getByRole("button", { name: "Mark done" }).click();
  await expectToast(page, "Recorded as done.");
  await expect(actions.filter({ hasText: "Planned" })).toHaveCount(0);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download for Excel" }).click();
  expect((await download).suggestedFilename()).toBe("CY1101-A-attainment.csv");
  expect(errors).toEqual([]);
});

test("the course file prints the class's attainment, method and actions, without any student's name", async ({ page }) => {
  const errors = trackPageErrors(page);
  await login(page, USERS.faculty);
  await openClass(page);
  const href = await page.getByRole("link", { name: "Course file" }).getAttribute("href");
  await page.goto(href!);
  const file = page.getByRole("article", { name: "Course file" });
  await expect(file).toContainText("Course file: assessment and attainment");
  await expect(file).toContainText("ARANYA INSTITUTE OF TECHNOLOGY", { ignoreCase: true });
  for (const heading of ["1. Syllabus", "2. Course outcomes", "3. CO-PO mapping", "4. Assessments held", "5. Course outcome attainment", "6. Programme outcome attainment from this course", "7. Actions taken"]) {
    await expect(file.getByRole("heading", { name: heading })).toBeVisible();
  }
  await expect(file).toContainText("A student attains a CO at 60% of its marks.");
  await expect(file).toContainText("university totals for 60 students, out of 100");
  await expect(file).toContainText("Two revision classes on atomic structure");
  await expect(file).toContainText("Head of department");
  await expect(file).not.toContainText("Arjun Sharma"); // class figures only
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
  await page.getByRole("link", { name: "Back to attainment" }).click();
  await expect(page.getByRole("heading", { name: "Fundamentals of Chemistry: attainment" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("course-exit survey: faculty opens it, a student answers on their home page, faculty sees only a count", async ({ browser }) => {
  const facultyPage = await browser.newPage();
  await login(facultyPage, USERS.faculty);
  await openClass(facultyPage);
  await facultyPage.getByRole("button", { name: "Open the survey" }).click();
  await expectToast(facultyPage, "Survey opened. Students see it on their home page.");
  await expect(facultyPage.getByText(/0 of 60 students have answered; the survey is open/)).toBeVisible();

  const studentPage = await browser.newPage();
  const errors = trackPageErrors(studentPage);
  await login(studentPage, USERS.student);
  await expect(studentPage.getByText("Course-exit survey: CY1101")).toBeVisible();
  await studentPage.getByRole("link", { name: "Answer now" }).click();
  await expect(studentPage.getByText(/never who chose what/)).toBeVisible();
  const statements = studentPage.getByRole("group");
  await expect(statements).toHaveCount(5);
  await expect(statements.first()).toContainText("After this course, I can: explain atomic structure and periodic trends.");
  const submit = studentPage.getByRole("button", { name: "Submit" });
  await expect(submit).toBeDisabled();
  // Students tap the answer's box; on a wide screen the radio button itself is visually hidden inside it.
  for (let i = 0; i < 5; i += 1) await statements.nth(i).getByText(i === 2 ? "Not sure" : "Agree", { exact: true }).click();
  await submit.click();
  await expectToast(studentPage, /Your answers are counted, not shown against your name/);
  await expect(studentPage.getByRole("link", { name: "Change answers" })).toBeVisible();
  await studentPage.getByRole("link", { name: "Change answers" }).click();
  await expect(studentPage.getByRole("group").nth(2).getByLabel("Not sure", { exact: true })).toBeChecked(); // remembered
  expect(errors).toEqual([]);

  await facultyPage.reload();
  await expect(facultyPage.getByText(/1 of 60 students have answered; the survey is open\. Results appear from 5 responses/)).toBeVisible();
  await expect(facultyPage.getByRole("main")).not.toContainText("Arjun"); // never who answered
  await facultyPage.getByRole("button", { name: "Close the survey" }).click();
  await expectToast(facultyPage, "Survey closed.");
  await studentPage.goto("/student");
  await expect(studentPage.getByText("Course-exit survey: CY1101")).toHaveCount(0);
  await facultyPage.close();
  await studentPage.close();
});
