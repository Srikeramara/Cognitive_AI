import { expect, test } from "@playwright/test";

import { expectToast, trackPageErrors } from "../helpers";
import { expectError, loginFaculty, openCourse } from "./util";

test.describe("Faculty · My courses and course setup", () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = trackPageErrors(page);
    await loginFaculty(page);
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test("course card shows readiness, counts and links", async ({ page }) => {
    await page.goto("/faculty/courses");
    await expect(page.getByRole("heading", { name: "My courses" })).toBeVisible();
    await expect(page.getByText("Fundamentals of Chemistry")).toBeVisible();
    await expect(page.getByText("L-T-P-C 3-1-0-4")).toBeVisible();
    await expect(page.getByText("Sec A · 60 students")).toBeVisible();
    await expect(page.getByRole("progressbar", { name: /Course setup/ })).toBeVisible();
    await expect(page.getByText(/of 5 steps/)).toBeVisible();
    // Question bank shortcut keeps the course selected.
    await page.getByRole("link", { name: "Question bank" }).last().click();
    await expect(page).toHaveURL(/\/faculty\/questions\?course=/);
    await page.goBack();
    // Main button opens the course setup.
    await page.getByRole("link", { name: /CY1101/ }).click();
    await expect(page.getByRole("heading", { name: "Fundamentals of Chemistry" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Syllabus/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("region", { name: "Unit I", exact: true })).toContainText("Atomic Structure & Periodicity");
    await expect(page.getByText("Needs Limiting reagent")).toBeVisible();
    await expect(page.getByText("Awaiting approval", { exact: true })).toBeVisible();
  });

  test("add a unit and topics, link a prerequisite and see the cycle error", async ({ page }) => {
    await openCourse(page);
    // Add Unit VI with validation.
    await page.getByRole("button", { name: "Add unit" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Unit number")).toHaveValue("6");
    await expect(dialog.getByText("Unit VI")).toBeVisible();
    await dialog.getByRole("button", { name: "Add unit" }).click();
    await expect(dialog.getByText("Enter a title of at least 2 characters")).toBeVisible();
    // The form moves focus to the first invalid field; wait for it so typing isn't split across fields.
    await expect(dialog.getByLabel("Unit title")).toBeFocused();
    await dialog.getByLabel("Unit number").fill("1");
    await dialog.getByLabel("Unit title").fill("Electrochemistry");
    await dialog.getByRole("button", { name: "Add unit" }).click();
    await expect(dialog.getByText("Unit I already exists")).toBeVisible();
    await dialog.getByLabel("Unit number").fill("6");
    await dialog.getByLabel("Planned hours").fill("6");
    await dialog.getByRole("button", { name: "Add unit" }).click();
    await expectToast(page, "Unit VI added.");
    const unit = page.getByRole("region", { name: "Unit VI", exact: true });
    await expect(unit.getByRole("heading", { name: "Unit VI · Electrochemistry" })).toBeVisible();
    await expect(unit).toContainText("6 hours planned");

    // Topics linked to a CO.
    for (const title of ["Electrode potentials", "Nernst equation"]) {
      await unit.getByRole("button", { name: "Add topic to Unit VI" }).click();
      const d = page.getByRole("dialog");
      await d.getByLabel("Topic title").fill(title);
      await d.getByLabel(/^CO5/).check();
      await d.getByRole("button", { name: "Add topic" }).click();
      await expectToast(page, `Topic "${title}" added to Unit VI.`);
    }
    await expect(unit.getByText("6.2")).toBeVisible();
    await expect(unit.getByText("CO5")).toHaveCount(2);

    // Prerequisite: Nernst equation needs Electrode potentials.
    await page.getByRole("button", { name: "Add prerequisite for Nernst equation" }).click();
    let d = page.getByRole("dialog");
    await d.getByRole("button", { name: "Link prerequisite" }).click();
    await expect(d.getByText("Choose a topic first.")).toBeVisible();
    await d.getByLabel("Prerequisite topic").selectOption({ label: "Electrode potentials" });
    await d.getByRole("button", { name: "Link prerequisite" }).click();
    await expectToast(page, "Electrode potentials is now a prerequisite of Nernst equation.");
    await expect(unit.getByText("Needs Electrode potentials")).toBeVisible();

    // The reverse link would loop; the backend refuses and we explain it.
    await page.getByRole("button", { name: "Add prerequisite for Electrode potentials" }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Prerequisite topic").selectOption({ label: "Nernst equation" });
    await d.getByRole("button", { name: "Link prerequisite" }).click();
    await expectError(page, "That would create a loop");
    await expect(d).toContainText("can't loop back on itself");
    await d.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("add a CO and edit the CO–PO matrix", async ({ page }) => {
    await openCourse(page, "Outcomes");
    await expect(page.getByText("BTL-2 Understand")).toBeVisible();
    await page.getByRole("button", { name: "Add CO" }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByLabel("Code")).toHaveValue("CO6");
    await d.getByLabel("Code").fill("CO1");
    await d.getByRole("button", { name: "Add CO" }).click();
    await expect(d.getByText("CO1 already exists")).toBeVisible();
    await expect(d.getByText("Describe the outcome")).toBeVisible();
    await d.getByLabel("Code").fill("C6");
    await d.getByRole("button", { name: "Add CO" }).click();
    await expect(d.getByText("Use CO followed by a number")).toBeVisible();
    await d.getByLabel("Code").fill("co6");
    await d.getByLabel("Outcome statement").fill("Evaluate electrochemical cells using the Nernst equation.");
    await d.getByLabel("Bloom's level").selectOption({ label: "BTL-5 Evaluate" });
    await d.getByRole("button", { name: "Add CO" }).click();
    await expectToast(page, "CO6 added.");
    await expect(page.getByText("BTL-5 Evaluate")).toBeVisible();
    await expect(page.getByText("1 CO(s) not mapped to any PO")).toBeVisible();

    // Matrix: discard, then edit and save.
    const save = page.getByRole("button", { name: "Save matrix" });
    await expect(save).toBeDisabled();
    await page.getByLabel("CO1 to PO2 strength").selectOption("3");
    await expect(page.getByText("You have unsaved changes to the matrix.")).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByLabel("CO1 to PO2 strength")).toHaveValue("1");
    await page.getByLabel("CO6 to PO1 strength").selectOption("3");
    await page.getByLabel("CO6 to PO2 strength").selectOption("2");
    await page.getByLabel("CO5 to PO2 strength").selectOption("0");
    await save.click();
    await expectToast(page, "CO–PO matrix saved (11 mappings).");
    await expect(page.getByText("Every CO is mapped")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("CO6 to PO1 strength")).toHaveValue("3");
    await expect(page.getByLabel("CO5 to PO2 strength")).toHaveValue("0");
  });

  test("readiness card points to the next step and switches tabs", async ({ page }) => {
    await openCourse(page);
    await expect(page.getByRole("heading", { name: "Readiness" })).toBeVisible();
    await expect(page.getByText("Ready for analysis")).toBeVisible();
    await expect(page.getByText("Next step")).toBeVisible();
    await page.getByRole("button", { name: "Upload material" }).click();
    await expect(page.getByRole("tab", { name: /^Materials/ })).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/tab=materials/);
  });

  test("upload course material and reject unsupported files", async ({ page }) => {
    await openCourse(page, "Materials");
    await expect(page.getByText("No material yet")).toBeVisible();
    await page.getByLabel("Upload course material").setInputFiles([
      { name: "syllabus.txt", mimeType: "text/plain", buffer: Buffer.from("Unit VI: Electrochemistry") },
      { name: "notes.md", mimeType: "", buffer: Buffer.from("# Nernst equation\nE = E0 - (RT/nF) ln Q") },
    ]);
    await expectToast(page, "Uploaded 2 files.");
    const list = page.getByRole("list", { name: "Uploaded files" });
    await expect(list.getByText("syllabus.txt")).toBeVisible();
    await expect(list.getByText("notes.md")).toBeVisible();
    await expect(list.getByText(/Markdown ·/)).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Materials/ })).toContainText("2");

    await page.getByLabel("Upload course material").setInputFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer: Buffer.from([0x89, 0x50]),
    });
    await expectError(page, "photo.png: upload a PDF, DOCX, PPTX, TXT or Markdown file.");
    await page.getByLabel("Upload course material").setInputFiles({ name: "empty.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) });
    await expectError(page, "empty.pdf is empty.");
    await expect(list.getByRole("listitem")).toHaveCount(2);
    // Readiness reflects the upload.
    await expect(page.getByText("2 file(s) uploaded")).toBeVisible();
    await expect(page.getByText("This course is fully set up.")).toBeVisible();
    await page.getByRole("link", { name: "New assessment" }).click();
    await expect(page).toHaveURL(/\/faculty\/assessments\/new$/);
  });

});
