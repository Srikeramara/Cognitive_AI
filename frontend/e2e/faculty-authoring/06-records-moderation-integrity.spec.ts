/**
 * Around the exam: the printed paper and marking scheme, the Excel exports, revaluation requests, a
 * colleague's moderation, and writing integrity. Seeded: UT-4P (paper, 5(a) OR 5(b)), WT-1 (Arjun's re-mark
 * request waiting, Dr. Rao's moderation with one disagreement), CT-2 (a pasted chatbot answer, a copied pair,
 * a straight-through typist; Dr. Rao still to moderate).
 */
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import { expectToast, login, trackPageErrors, USERS } from "../helpers";
import { loginFaculty } from "./util";

async function openAssessment(page: Page, title: string) {
  await page.goto("/faculty/assessments");
  await page.getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByRole("heading", { name: "Paper, marks and records" })).toBeVisible();
}

test.describe("Faculty · Paper, marks and records", () => {
  let errors: string[];
  test.beforeEach(({ page }) => {
    errors = trackPageErrors(page);
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test("prints the question paper and the marking scheme, university style", async ({ page }) => {
    await loginFaculty(page);
    await openAssessment(page, "Unit Test 4 (written on paper)");
    const href = await page.getByRole("link", { name: "Print question paper" }).getAttribute("href");
    await page.goto(href!);
    const paper = page.getByRole("article", { name: "Question paper" });
    await expect(paper).toContainText("ARANYA INSTITUTE OF TECHNOLOGY", { ignoreCase: true });
    await expect(paper).toContainText("Maximum marks: 14");
    for (const header of ["Q.No", "Marks", "CO", "BTL"]) await expect(paper.getByRole("columnheader", { name: header })).toBeVisible();
    await expect(paper.getByRole("cell", { name: "5(a)", exact: true })).toBeVisible();
    await expect(paper.getByRole("cell", { name: "5(b)", exact: true })).toBeVisible();
    await expect(paper.getByRole("cell", { name: "OR", exact: true })).toBeVisible();
    await expect(paper).not.toContainText("Answer:"); // never in the paper itself
    await page.getByRole("link", { name: "Marking scheme" }).click();
    const scheme = page.getByRole("article", { name: "Marking scheme" });
    await expect(scheme).toContainText("Answer:");
    await expect(page.getByText(/opening it is recorded in the audit trail/)).toBeVisible();
  });

  test("downloads the marks register for Excel", async ({ page }) => {
    await loginFaculty(page);
    await openAssessment(page, "Unit Test 4 (written on paper)");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Marks register" }).click()]);
    expect(download.suggestedFilename()).toBe("UT-4P-marks.csv");
    const text = await readFile((await download.path())!, "utf-8");
    const [header] = text.replace(/^\uFEFF/, "").split("\r\n");
    expect(header).toContain("Roll No,Name,Q1 (/2)");
    expect(header).toContain("Q5(a) (/6),Q5(b) (/6),Total,Out of,Percentage,Status");
  });

  test("answers a revaluation request with the rubric and a reply", async ({ page }) => {
    await loginFaculty(page);
    await expect(page.getByText("Answer 1 re-mark request for WT-1")).toBeVisible(); // on the home to-do list
    await page.getByRole("link", { name: "Answer requests" }).click();
    const card = page.getByLabel("Request from Arjun Sharma");
    await expect(card).toContainText("My second line defines molality");
    await card.getByRole("checkbox", { name: /Defines molality: mol of solute per kg of solvent/ }).check();
    await card.getByRole("checkbox", { name: /Confuses solution with solvent/ }).uncheck();
    await card.getByLabel("Reply to the student").fill("You did define it per kg of solvent in line 2. +1 mark.");
    await card.getByRole("button", { name: "Save outcome" }).click();
    await expectToast(page, "Re-marked: 1 → 2. The student can see your reply.");
    await expect(card).toContainText("You did define it per kg of solvent");
    await page.goto("/faculty");
    await expect(page.getByText(/re-mark request/)).toHaveCount(0);
  });

  test("the teacher settles a moderation disagreement", async ({ page }) => {
    await loginFaculty(page);
    await openAssessment(page, "Written Test 1 · Mole concept & solutions");
    await expect(page.getByLabel("Moderator")).toHaveValue(/.+/);
    await page.getByRole("link", { name: "Settle 1 disagreement" }).click();
    await expect(page.getByText(/Disagree: 15% or more apart/)).toBeVisible();
    const gaps = page.getByRole("list", { name: "Q5 disagreements" });
    // Script numbers are anonymous (they differ per seed): the seeded gap is 2 marks on a 6-mark question.
    await expect(gaps).toContainText(/Script \d+: you gave \d+(\.\d+)?, the moderator \d+(\.\d+)?/);
    await gaps.getByRole("button", { name: "Use moderator's mark" }).click();
    await expectToast(page, "The moderator's mark now stands");
    await expect(gaps).toContainText("Moderator's mark used");
  });

  test("a colleague second-marks the blind sample", async ({ page }) => {
    await login(page, USERS.moderator);
    await page.getByRole("link", { name: "Start moderating" }).click();
    await expect(page.getByText(/The first marks are hidden/)).toBeVisible();
    await page.getByRole("list", { name: "Questions to moderate" }).getByRole("button", { name: /^Q2/ }).click(); // the long answer
    await expect(page.getByText(/^Script \d+ · 1 of \d+ in the sample$/)).toBeVisible();
    await expect(page.getByLabel("Student answer")).not.toBeEmpty();
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: "Save second mark" }).click();
    await expectToast(page, "Second mark saved.");
    await expect(page.getByText(/^Script \d+ · 2 of \d+ in the sample$/)).toBeVisible();
  });

  test("writing integrity shows evidence and its limits, never a verdict", async ({ page }) => {
    await loginFaculty(page);
    await openAssessment(page, "Class Test 2 · Percent yield");
    await page.getByRole("link", { name: "Check written answers" }).click();
    await expect(page.getByRole("heading", { name: "Writing integrity", level: 1 })).toBeVisible();
    await expect(page.getByText("never proof", { exact: false }).first()).toBeVisible();
    await expect(page.getByText(/published AI detectors misjudge non-native English writers/)).toBeVisible();
    const pairs = page.getByRole("list", { name: "Similar answers" });
    await expect(pairs.getByRole("listitem")).toHaveCount(1);
    await expect(pairs).toContainText("92% of the shorter answer");
    const flagged = page.getByRole("list", { name: "Answers with a sign" });
    await expect(flagged).toContainText("was pasted into the box");
    await expect(flagged).toContainText("Contains chatbot text: a chatbot sign-off");
    await expect(flagged).toContainText("Typed straight through with almost no corrections");
    await expect(flagged.getByText("Strong evidence")).toHaveCount(3);
    await expect(flagged.getByText("Weak sign")).toHaveCount(1);
  });
});
