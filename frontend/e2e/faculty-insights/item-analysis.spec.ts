import { expect, test } from "@playwright/test";

import { login, trackPageErrors, USERS } from "../helpers";
import { seeded } from "./support";

test.describe("Item analysis", () => {
  test("lists items, filters flagged and by topic, and explains the ambiguous Q19", async ({ page, request }) => {
    const errors = trackPageErrors(page);
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/assessments/${s.mse1}/insights`);
    await page.getByRole("link", { name: "Item analysis" }).click();
    await expect(page).toHaveURL(new RegExp(`/faculty/assessments/${s.mse1}/items$`));
    await expect(page.getByRole("heading", { name: "Item analysis · MSE-1 · Mid-Semester Examination 1" })).toBeVisible();

    const items = page.getByRole("list", { name: "Items" });
    await expect(items.locator(":scope > li")).toHaveCount(25);
    await expect(page.getByText("Tagged vs observed difficulty")).toBeVisible();

    // Flagged only
    const flagged = page.getByRole("switch", { name: /Flagged only/ });
    await flagged.click();
    await expect(page).toHaveURL(/flagged=1/);
    const flaggedCount = Number((await page.getByText(/^Flagged only \(\d+\)$/).innerText()).match(/\d+/)![0]);
    await expect(items.locator(":scope > li")).toHaveCount(flaggedCount);
    const q19 = items.locator('[data-item="19"]');
    await expect(q19).toContainText("Limiting reagent");
    await expect(q19).toContainText("Possibly ambiguous");
    await expect(q19).toContainText("Hard");

    // Expand: option distribution for all / top / bottom with the key marked.
    const toggle = q19.getByRole("button", { name: /Q19 Limiting reagent: show details/ });
    await toggle.click();
    await expect(q19.getByRole("button", { name: /Q19 Limiting reagent: hide details/ })).toHaveAttribute("aria-expanded", "true");
    for (const group of ["All students", "Top 27% of the class", "Bottom 27% of the class"]) {
      const g = q19.getByRole("group", { name: `${group}: answer choices` });
      await expect(g).toBeVisible();
      await expect(g.getByText("(correct answer)")).toHaveCount(1);
    }
    await expect(q19.getByText("Possibly ambiguous", { exact: true }).last()).toBeVisible();
    await expect(q19.getByText(/Review the wording and options before re-teaching/)).toBeVisible();
    await expect(q19.getByText(/Strong students split between the key and one distractor/)).toBeVisible();
    await q19.getByRole("button", { name: /hide details/ }).click();
    await expect(q19.getByText(/Review the wording/)).toBeHidden();

    // Topic filter
    await flagged.click();
    await expect(flagged).toHaveAttribute("aria-checked", "false");
    await expect(items.locator(":scope > li")).toHaveCount(25);
    await page.getByLabel("Topic").selectOption("Molar mass");
    await expect(page).toHaveURL(/topic=Molar/);
    await expect(items.locator(":scope > li")).toHaveCount(2);
    for (const row of await items.locator(":scope > li").all()) await expect(row).toContainText("Molar mass");

    // Flagged + a topic with no flagged items shows a helpful empty state.
    await page.getByLabel("Topic").selectOption("Balancing equations");
    await expect(items.locator(":scope > li")).toHaveCount(3);
    await page.getByRole("switch", { name: /Flagged only/ }).click();
    await expect(page.getByText("No flagged questions match")).toBeVisible();
    await page.getByRole("button", { name: "Show all questions" }).click();
    await expect(items.locator(":scope > li")).toHaveCount(25);
    expect(errors).toEqual([]);
  });

  test("deep link from the next steps opens the item, and numeric items explain why there are no options", async ({ page, request }) => {
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/assessments/${s.mse1}/insights`);
    await page.getByRole("link", { name: "Open item analysis" }).click();
    await expect(page).toHaveURL(/items\?flagged=1&item=19/);
    await expect(page.locator('[data-item="19"]').getByText(/Review the wording and options/)).toBeVisible();

    await page.goto(`/faculty/assessments/${s.mse1}/items`);
    const q3 = page.locator('[data-item="3"]');
    await q3.getByRole("button").click();
    await expect(q3.getByText(/numeric or written answer, so there are no options to compare/)).toBeVisible();
    await expect(q3.getByText(/No flags: this question behaved as expected/)).toBeVisible();

    await page.getByRole("link", { name: "Class insights" }).click();
    await expect(page).toHaveURL(new RegExp(`/faculty/assessments/${s.mse1}/insights$`));
  });

  test("an open assessment shows the empty state instead of statistics", async ({ page, request }) => {
    const s = await seeded(request);
    await login(page, USERS.faculty);
    await page.goto(`/faculty/assessments/${s.qz3}/items`);
    await expect(page.getByText("No item statistics yet")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the assessment page" })).toBeVisible();
  });
});
