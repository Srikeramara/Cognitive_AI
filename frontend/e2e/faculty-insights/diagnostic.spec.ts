/** Engine v2 on the seeded "Unit Test 3 · Diagnostic": teaching plan, re-teach groups, test quality, AI preview. */
import { expect, test } from "@playwright/test";

import { login, trackPageErrors, USERS } from "../helpers";
import { apiGet, apiToken } from "./support";

interface Assessment {
  id: string;
  short_code: string | null;
}

test.describe("Diagnostic class report", () => {
  test("teaching plan names the re-teach group and the students to talk to, and the test-quality card reads the paper", async ({ page, request }) => {
    const errors = trackPageErrors(page);
    const token = await apiToken(request);
    const [offering] = await apiGet<{ id: string }[]>(request, token, "/offerings");
    const ut3 = (await apiGet<Assessment[]>(request, token, `/assessments?offering_id=${offering.id}`)).find((a) => a.short_code === "UT-3")!;

    await login(page, USERS.faculty);
    await page.goto(`/faculty/assessments/${ut3.id}/insights`);

    // Teaching plan: ranked moves, each with the students behind it.
    await expect(page.getByRole("heading", { name: "Teaching plan" })).toBeVisible();
    const move = page.getByRole("listitem").filter({ hasText: "Re-teach the trap: ignores the mole ratio" });
    await expect(move).toBeVisible();
    await move.getByText("Who").click();
    await expect(move.getByRole("link", { name: "Nikhil Hegde" })).toBeVisible();

    // Where the class lost marks adds up, with quick wins marked.
    await expect(page.getByRole("heading", { name: "Where the class lost marks" })).toBeVisible();
    await expect(page.getByText(/recoverable without new teaching/)).toBeVisible();

    // Test quality, before judging students.
    await expect(page.getByRole("heading", { name: "Is this test fair and reliable?" })).toBeVisible();
    await expect(page.getByText("Reliability (KR-20)")).toBeVisible();
    await expect(page.getByText("Good", { exact: true })).toBeVisible();
    await expect(page.getByText("PwD time trouble")).toBeVisible();

    // Re-teach group and talk-to-first link straight to each student's insight.
    await expect(page.getByRole("heading", { name: "Re-teach groups" })).toBeVisible();
    await expect(page.getByText("“ignores the mole ratio”")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Talk to first" })).toBeVisible();
    await expect(page.getByText("Low effort: most answers given within seconds")).toBeVisible();

    // The AI layer is off: the preview shows exactly what would be sent and says nothing is.
    await expect(page.getByRole("heading", { name: "AI class briefing" })).toBeVisible();
    await expect(page.getByText("AI off")).toBeVisible();
    await expect(page.getByText(/Nothing is sent anywhere/)).toBeVisible();
    await page.getByText("Exactly what the model would receive").click();
    await expect(page.locator("pre").filter({ hasText: '"scope": "class_briefing"' })).toBeVisible();
    await expect(page.locator("pre")).not.toContainText("Nikhil");

    // Open Nikhil from the plan: his findings name the trap, with how the engine decided.
    await page.getByRole("link", { name: "Nikhil Hegde" }).first().click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Nikhil Hegde");
    const finding = page.getByRole("listitem").filter({ hasText: "Systematic misconception 'ignores the mole ratio'" });
    await expect(finding).toBeVisible();
    await finding.getByText("How the engine decided").click();
    await expect(finding.getByText("exposures", { exact: true })).toBeVisible();
    await expect(page.getByText("A recurring trap").or(page.getByText("Misconception", { exact: true })).first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("a student sees their recurring trap and a plan, without pattern names", async ({ page }) => {
    const errors = trackPageErrors(page);
    await login(page, "nikhil.hegde@aranya.example");
    await page.goto("/student/results");
    await page.getByRole("link", { name: /Unit Test 3 · Diagnostic/ }).click();
    await expect(page.getByRole("heading", { name: "Where your marks went" })).toBeVisible();
    await expect(page.getByText(/within quick reach/).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "A pattern in your wrong answers" })).toBeVisible();
    await expect(page.getByText("The option that ignores the mole ratio", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your plan for the next test" })).toBeVisible();
    await expect(page.getByText(/Worth up to \d+ marks/)).toBeVisible();
    // Students never see faculty pattern labels or classmates' data.
    await expect(page.getByText("Fast but error-prone")).toHaveCount(0);
    await expect(page.getByText(/class average|classmates/i)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
