import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const view = (page, id) => page.locator('.room-nav [href="#' + id + '"]').click();
async function custom(page) {
  await page.locator("#findGap").click();
  const line = page.locator(".target-result");
  await expect(line).toContainText("8 engineer-days");
  await expect(line).toContainText("118,000 failures");
  await expect(line).toContainText("preset costs 10 days");
  await page.locator("#tryBudget").click();
  await expect(page.locator("#candidateCard")).toContainText("Custom allocation");
  await expect(page.locator("#baselineCard")).toContainText("180,000");
  await page.locator("#useCandidate").click();
  await expect(page.locator("#baselineCard")).toContainText("118,000");
}

test("preview a missed mix, present, restore and adjust a custom allocation within locks and capacity", async ({ page }) => {
  await page.goto("/#compare");
  await custom(page);
  await page.locator("#presentMeeting").click();
  await expect(page.locator("#meeting article:visible")).toContainText("390,000 fewer");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#meeting article:visible .deck-bar")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await page.locator("#openExport").click();
  const pending = page.waitForEvent("download");
  await page.locator("#saveSession").click();
  const data = await readFile(await (await pending).path());
  const { settings, version } = JSON.parse(data);
  expect(version).toBe(2);
  expect(settings.actions).toEqual(["isolate", "current", "current", "current", "isolate", "current"]);
  await page.reload();
  await page.locator("#loadData").click();
  await page.locator("#fleetFiles").setInputFiles({ name: "saved.json", mimeType: "application/json", buffer: data });
  await page.locator("#confirmLoad").click();
  await view(page, "allocation");
  const action = page.locator('[data-action="0"]');
  const lock = page.locator('[data-lock="0"]');
  await expect(action).toHaveValue("isolate");
  await expect(action.locator('[value="both"]')).toHaveCount(0); // team capacity
  await expect(page.locator('[data-action="4"] [value="both"]')).toBeDisabled(); // overall capacity
  await expect(page.locator("#planDays")).toHaveAttribute("min", "8");
  await lock.check();
  await expect(action).toBeDisabled();
  await expect(action).toHaveValue("current");
  await expect(page.locator("#planDays")).toHaveAttribute("min", "4");
  await lock.uncheck();
  await action.selectOption("recover");
  await expect(page.locator("#planDays")).toHaveAttribute("min", "6");
  await action.selectOption("current");
  await page.locator('[data-action="4"]').selectOption("current");
  await page.locator("#presentPortfolio").click();
  await expect(page.locator("#briefPaper")).toContainText("No reduction in modeled failures");
  await expect(page.locator("#briefPaper")).toContainText("508,000");
});

test("offline ranking links a reduction to the right release and recomputes after a custom proposal", async ({ page, context }) => {
  await context.setOffline(true);
  await page.goto(new URL("../../examples/command-center.html", import.meta.url).href);
  await page.locator("#rankView").click();
  const first = page.locator(".rank-row").first();
  await expect(first).toContainText("Catalog search");
  await expect(first).toContainText("−200,000");
  await expect(page.locator(".rank-summary")).toContainText("61%");
  await first.click();
  await expect(page.locator("#selectedRelease")).toContainText("300,000");
  await page.locator("#showPlan").click();
  await expect(page.locator("#selectedRelease")).toContainText("100,000");
  await view(page, "compare");
  await custom(page);
  await view(page, "overview");
  await expect(first).toContainText("−285,000");
  await expect(page.locator("#selectedRelease")).toContainText("15,000");
  await page.locator("#mapView").click();
  await expect(page.locator('.service-node[aria-pressed="true"]')).toContainText("Catalog search");
  await expect(page.locator("#editPortfolio")).toHaveCount(0);
});

test("explore each capacity improvement and recover from an impossible ceiling", async ({ page }) => {
  await page.goto("/#compare");
  await page.locator("#goalEligible").fill("4");
  await page.locator("#goalImpact").fill("0");
  await expect(page.locator("#tryBudget")).toHaveCount(0);
  await expect(page.locator(".target-result")).toContainText("fewest failures");
  await page.locator("#goalImpact").fill("45000");
  await expect(page.locator(".target-result")).toContainText("18 engineer-days");
  await expect(page.locator(".target-result")).toContainText("None of the three presets");
  await page.locator(".budget-sequence .meets-target").first().click();
  await expect(page.locator("#candidateCard")).toContainText("45,000");
  await page.locator("#compare summary").click();
  await page.locator(".comparison-locks input").first().check();
  await expect(page.locator(".target-result")).toContainText("No strategy");
});
