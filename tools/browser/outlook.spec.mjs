import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const go = (page, id) => page.locator('.room-nav [href="#' + id + '"]').click();

async function save(page, id) {
  await page.locator("#openExport").click();
  const download = page.waitForEvent("download");
  await page.locator("#" + id).click();
  return readFile(await (await download).path(), "utf8");
}

test("from a stressed bar to exact headroom and the same traffic point in the planner", async ({ page, context }) => {
  await context.setOffline(true);
  await page.goto(new URL("../../examples/command-center.html", import.meta.url).href);
  await expect(page.locator("#outlook")).toContainText("7,800");
  await expect(page.locator(".ol-meter button")).toHaveCount(6);
  await page.locator(".ol-meter [data-release='0']").click();
  await expect(page.locator("#showPlan")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#hmTraffic")).toBeFocused();
  await expect(page.locator(".hm-values")).toContainText("52,800");
  await page.locator("#hmRecovery").selectOption("0");
  await page.locator("#hmLast").click();
  await expect(page.locator("#hmTraffic")).toHaveValue("1250");
  await expect(page.locator(".hm-values")).toContainText("45,000");
  await page.locator("#hmNext").click();
  await expect(page.locator(".hm-values")).toContainText("45,004");
  await page.locator("#hmPlan").click();
  await expect(page.locator("#rvTraffic")).toHaveValue("12.51");
  await expect(page.locator("#rvRecovery")).toHaveValue("0");
  await expect(page.locator(".rv-status")).toContainText("202,520");
  await page.locator("#rvPreview").click();
  await expect(page.locator(".paired-shock")).toContainText("12.51%");
  await expect(page.locator(".target-result")).toContainText("10 engineer-days");
});

test("custom stress goals follow the candidate, comparison search, session, and decision report", async ({ page }) => {
  await page.goto("/#reserve");
  await page.locator("#rvRecovery").fill("20");
  await page.locator("#rvEligible").fill("5");
  await expect(page.locator(".rv-days")).toContainText("16 engineer-days");
  await page.locator("#rvPreview").click();
  await expect(page.locator(".paired-shock")).toContainText("259,200");
  await expect(page.locator(".paired-shock")).toContainText("79,200");
  await expect(page.locator(".target-result")).toContainText("16 engineer-days");
  await expect(page.locator("#goalEligible")).toHaveValue("5");
  await page.locator("#tryBudget").click();
  await expect(page.locator(".paired-shock")).toContainText("79,200");
  await page.locator("#goalEligible").fill("7");
  await page.locator("#openExport").click();
  await page.locator("#saveSession").click();
  await expect(page.locator("#exportError")).toContainText("Correct the stress targets");
  await page.keyboard.press("Escape");
  await page.locator("#goalEligible").fill("5");
  const source = await save(page, "saveSession");
  const data = JSON.parse(source);
  expect(data.version).toBe(3);
  expect(data.goals).toEqual({ eligible: 5, within: 6, impact: 180000 });
  expect(data.stress).toEqual({ traffic: 2000, recovery: 2000 });
  await page.reload();
  await page.locator("#loadData").click();
  await page.locator("#fleetFiles").setInputFiles({ name: "stress.json", mimeType: "application/json", buffer: Buffer.from(source) });
  await expect(page.locator("#previewArea")).toContainText("+20% recovery time");
  await page.locator("#confirmLoad").click();
  const report = await save(page, "saveReport");
  expect(report).toContain("259,200");
  expect(report).toContain("79,200");
  expect(report).not.toContain("Global Sign-in");
  await go(page, "reserve");
  await expect(page.locator("#rvEligible")).toHaveValue("5");
  await expect(page.locator(".rv-days")).toContainText("16 engineer-days");
  await go(page, "compare");
  await expect(page.locator(".target-result")).toContainText("16 engineer-days");
  await page.getByRole("button", { name: "Clear test" }).click();
  await expect(page.locator(".paired-shock")).toBeHidden();
  await expect(page.locator(".target-result")).toContainText("12 engineer-days");
});

test("only a whole-portfolio sweep can seed the portfolio planner", async ({ page }) => {
  await page.goto("/#sweep");
  await page.locator("#swScope").selectOption("Ledger API");
  await expect(page.locator("#swPlan")).toBeHidden();
  await page.locator("#swScope").selectOption("");
  await page.locator("#showPlan").click();
  await page.locator("#swNext").click();
  await page.locator("#swPlan").click();
  await expect(page.locator("#rvTraffic")).toHaveValue("12.51");
  await expect(page.locator(".rv-status")).toContainText("202,520");
});
