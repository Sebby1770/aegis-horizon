import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function download(page) {
  const pending = page.waitForEvent("download");
  await page.locator("#saveReport").click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe("aegis-decision-report.html");
  return readFile(await file.path(), "utf8");
}

test("offline decision report omits names by default and makes consent specific to one export", async ({ page, context }) => {
  await page.goto("/");
  await page.locator("#openExport").click();
  await context.setOffline(true);
  const consent = page.locator("#includeReportNames");
  await expect(consent).not.toBeChecked();
  await consent.check();
  const named = await download(page);
  expect(named).toContain("Global Sign-in");
  expect(named).toContain("Identity SRE");
  await page.locator("#openExport").click();
  await expect(consent).not.toBeChecked();
  const html = await download(page);
  expect(html).not.toMatch(/Global Sign-in|Identity SRE|auth-241|Session service/);
  const report = await context.newPage();
  const requests = [];
  report.on("request", r => requests.push(r.url()));
  await report.setContent(html);
  await expect(report.locator("h1")).toContainText("328,000 fewer");
  await expect(report.locator("tbody tr")).toHaveCount(6);
  await expect(report.locator("tbody tr").first()).toContainText("52,800");
  await expect(report.locator("script,link,iframe,form")).toHaveCount(0);
  expect(await report.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(requests).toEqual([]);
});

test("portable exercise exports the working custom allocation without identity fields", async ({ page, context }) => {
  await context.setOffline(true);
  await page.goto(new URL("../../examples/command-center.html#compare", import.meta.url).href);
  await page.locator("#findGap").click();
  await page.locator("#tryBudget").click();
  await page.locator("#useCandidate").click();
  const text = await download(page);
  expect(text).toContain("118,000");
  expect(text).toContain("390,000");
  expect(text).toContain("Custom allocation");
  expect(text).not.toMatch(/Global Sign-in|auth-241|Identity SRE/);
});
