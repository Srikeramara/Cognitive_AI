import { expect, test, type Page } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";

/** Answer the current question: first option for MCQs, a number for numeric questions. */
async function answerCurrent(page: Page, numeric = "0.5") {
  const question = page.locator("article");
  await expect(question).toBeVisible();
  const firstOption = question.getByRole("radio").or(question.getByRole("checkbox")).first();
  if (await firstOption.isVisible().catch(() => false)) await firstOption.click();
  else await question.getByPlaceholder("Your answer").fill(numeric);
}

test.describe.serial("Student journey", () => {
  test("home shows the open quiz and the latest feedback", async ({ page }) => {
    const errors = trackPageErrors(page);
    await login(page, USERS.student);
    await expect(page.getByRole("heading", { name: /Good (morning|afternoon|evening), Arjun/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Quiz 3 · Solutions" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Start test" })).toBeVisible();
    await expect(page.getByText("Your latest feedback")).toBeVisible();
    await expect(page.getByText("Work on speed").first()).toBeVisible();
    await page.getByRole("link", { name: "Open" }).click();
    await expect(page).toHaveURL(/\/student\/results\//);
    expect(errors).toEqual([]);
  });

  test("tests page groups tests into open, upcoming and completed", async ({ page }) => {
    await login(page, USERS.student);
    await page.getByRole("link", { name: "Tests" }).first().click();
    await expect(page.getByRole("tab", { name: /Open now/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "Quiz 3 · Solutions" })).toBeVisible();
    await page.getByRole("tab", { name: /Upcoming/ }).click();
    await expect(page.getByText("No upcoming tests")).toBeVisible();
    await page.getByRole("tab", { name: /Completed/ }).click();
    for (const t of ["Unit Test 1", "Unit Test 2", "Mid-Semester Examination 1"]) {
      await expect(page.getByRole("heading", { name: t })).toBeVisible();
    }
    await page.getByRole("link", { name: "View feedback" }).first().click();
    await expect(page.getByText("The short version")).toBeVisible();
  });

  test("feedback page explains where marks went, the plan and habits, and lets the student disagree", async ({ page }) => {
    await login(page, USERS.student);
    await page.goto("/student/results");
    await page.getByRole("link", { name: /Mid-Semester Examination 1/ }).click();
    await expect(page.getByText("40/50 marks")).toBeVisible();
    await expect(page.getByText("Work on speed").first()).toBeVisible();
    for (const h of ["Where your marks went", "Your plan for the next test", "Your exam habits", "How well you know each topic", "Your path through the test", "How we got this feedback", "Question review"]) {
      await expect(page.getByRole("heading", { name: h })).toBeVisible();
    }
    await expect(page.getByText("Limiting reagent").first()).toBeVisible();
    await page.getByRole("button", { name: "This doesn't sound like me" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send" }).click();
    await expectToast(page, "Your faculty will see this");
    await expect(page.getByRole("button", { name: "Sent to your faculty" })).toBeDisabled();
  });

  test("written test feedback shows how each written answer was marked", async ({ page }) => {
    const errors = trackPageErrors(page);
    await login(page, USERS.student);
    await page.goto("/student/results");
    await page.getByRole("link", { name: /Written Test 1/ }).click();
    await expect(page.getByRole("heading", { name: "Question review" })).toBeVisible();
    const q6 = page.getByRole("list", { name: "How question 6 was marked" });
    await expect(q6).toContainText("Defines molarity: mol of solute per litre of solution");
    await expect(q6).toContainText("Mistake noted: Confuses solution with solvent");
    await expect(q6.getByLabel("Missing")).toHaveCount(2); // the two criteria not met
    await expect(page.getByRole("list", { name: "How question 5 was marked" })).toContainText("Mass of water = 72 g");
    // Arjun asked for Q6 to be re-marked; the window has closed, so no new requests are offered.
    await expect(page.getByText(/You asked for a re-mark on .*Your faculty will reply here\./)).toBeVisible();
    await expect(page.getByRole("button", { name: "Ask for a re-mark" })).toHaveCount(0);
    // A paper test's result appears too, from the marks the faculty entered. Arjun chose 5(a), so 5(b)
    // is "not attempted", not wrong, and the questions are numbered as on the paper.
    await page.goto("/student/results");
    await page.getByRole("link", { name: /Unit Test 4 \(written on paper\)/ }).click();
    await expect(page.getByText("Question 5(a)")).toBeVisible();
    await expect(page.getByText("Question 5(b)")).toBeVisible();
    await expect(page.getByText("not attempted: you answered 5(a) (internal choice, so nothing lost)")).toBeVisible();
    await expect(page.getByText("time not recorded")).toHaveCount(0); // a paper test has no timing
    expect(errors).toEqual([]);
  });

  test("results list shows marks for every released test", async ({ page }) => {
    await login(page, USERS.student);
    await page.getByRole("link", { name: "Results" }).first().click();
    await expect(page.getByRole("link", { name: /Unit Test 1/ })).toContainText("15/25");
    await expect(page.getByRole("link", { name: /Unit Test 2/ })).toContainText("17.5/25");
    await expect(page.getByRole("link", { name: /Mid-Semester Examination 1/ })).toContainText("40/50");
  });

  test("progress page charts score and pace and links to each test", async ({ page }) => {
    await login(page, USERS.student);
    await page.getByRole("link", { name: "Progress" }).first().click();
    await expect(page.getByRole("img", { name: /Score and Pace over time/ })).toBeVisible();
    await expect(page.getByText("60% → 80%")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Topic mastery over time" })).toBeVisible();
    await page.getByRole("link", { name: /Unit Test 2/ }).click();
    await expect(page.getByText("17.5/25 marks")).toBeVisible();
  });

  test("privacy page: withdraw and give consent, download my data", async ({ page }) => {
    await login(page, USERS.student);
    await page.getByRole("link", { name: "My data" }).first().click();
    const toggle = page.getByRole("switch");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
    await expectToast(page, "Consent withdrawn");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expectToast(page, "Consent given");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download my data" }).click();
    expect((await download).suggestedFilename()).toBe("pathwise-my-data-24CSE1047.json");
  });

  test("account page validates the password form", async ({ page }) => {
    await login(page, USERS.student);
    await page.getByRole("link", { name: "Account" }).first().click();
    // Exact: the roll number is also in the sidebar ("Student · 24CSE1047").
    await expect(page.getByText("24CSE1047", { exact: true })).toBeVisible();
    await page.getByLabel("Current password").fill("wrong-password");
    await page.getByLabel("New password", { exact: true }).fill("Another-Pass-1");
    await page.getByLabel("Confirm new password").fill("Different-Pass-1");
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page.getByText("Passwords don't match")).toBeVisible();
    await page.getByLabel("Confirm new password").fill("Another-Pass-1");
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "current password is incorrect" })).toBeVisible();
  });

  test("takes Quiz 3 end to end: consent, answer, flag, reload and resume, submit", async ({ page }) => {
    const errors = trackPageErrors(page);
    await login(page, USERS.student);
    await page.getByRole("link", { name: "Start test" }).first().click();
    const start = page.getByRole("button", { name: /Choose an option above to start/ });
    await expect(start).toBeDisabled();
    await page.getByRole("radio", { name: /Yes, record it/ }).click();
    await page.getByRole("button", { name: "Start test" }).click();
    await expect(page).toHaveURL(/\/student\/attempts\/[0-9a-f-]+$/);
    await expect(page.getByText("Question 1 of 8")).toBeVisible();
    await expect(page.getByRole("timer")).toBeVisible();

    await answerCurrent(page, "0.25");
    await page.getByRole("button", { name: "Very sure" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await answerCurrent(page);
    await page.getByRole("button", { name: "Flag for review" }).click();
    await expect(page.getByRole("button", { name: "Flagged", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /Question 5/ }).click();
    await expect(page.getByText("Question 5 of 8")).toBeVisible();
    await page.getByRole("radio").nth(1).click();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByText("Question 4 of 8")).toBeVisible();
    await expect(page.getByText("All answers saved")).toBeVisible();

    // Reload: answers and flags survive; the start page offers Resume.
    page.once("dialog", (d) => d.accept());
    await page.reload();
    await expect(page.getByRole("button", { name: /Question 1, answered/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Question 2, answered, flagged/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Question 5, answered/ })).toBeVisible();

    await page.getByRole("button", { name: "Submit" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Unanswered questions get zero marks")).toBeVisible();
    await dialog.getByRole("button", { name: "Q3" }).click();
    await expect(page.getByText("Question 3 of 8")).toBeVisible();
    await answerCurrent(page);
    await page.getByRole("button", { name: "Submit" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Submit now" }).click();

    await expect(page).toHaveURL(/\/submitted$/);
    await expect(page.getByRole("heading", { name: "Submitted. Well done!" })).toBeVisible();
    await expect(page.getByText("4/8")).toBeVisible();
    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page.getByText("No tests open right now")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Awaiting results" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("a student can take a test without interaction capture", async ({ page }) => {
    await login(page, USERS.ananya);
    await page.goto("/student/assessments");
    await page.getByRole("link", { name: "Start test" }).click();
    await page.getByRole("radio", { name: /No, just my answers/ }).click();
    await page.getByRole("button", { name: "Start test" }).click();
    await expect(page.getByText("You chose not to record interaction data")).toBeVisible();
    await answerCurrent(page, "1");
    await page.getByRole("button", { name: "Submit" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Submit now" }).click();
    await expect(page.getByRole("heading", { name: "Submitted. Well done!" })).toBeVisible();
  });

  test("@mobile student takes a test on a phone with the bottom bar and question sheet", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "phone layout only");
    await login(page, "fatima.sheikh@aranya.example");
    await expect(page.getByRole("navigation", { name: "Quick navigation" })).toBeVisible();
    await page.getByRole("link", { name: "Start test" }).first().click();
    await page.getByRole("radio", { name: /Yes, record it/ }).click();
    await page.getByRole("button", { name: "Start test" }).click();
    await answerCurrent(page);
    await page.getByRole("button", { name: "Next question" }).click();
    await expect(page.getByText("Question 2 of 8")).toBeVisible();
    await page.getByRole("button", { name: "2/8" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Question 8/ }).click();
    await expect(page.getByText("Question 8 of 8")).toBeVisible();
    await page.getByRole("navigation", { name: "Question navigation" }).getByRole("button", { name: "Submit" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Submit now" }).click();
    await expect(page.getByRole("heading", { name: "Submitted. Well done!" })).toBeVisible();
  });
});
