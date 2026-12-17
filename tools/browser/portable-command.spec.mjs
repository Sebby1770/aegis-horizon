import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { readFleet } from "../../src/fleet-model.js";

const file = new URL("../../examples/command-center.html", import.meta.url).href;

async function download(page, selector) {
  const pending = page.waitForEvent("download");
  await page.locator(selector).click();
  const item = await pending;
  return JSON.parse(await readFile(await item.path(), "utf8"));
}

test("the one-file command center rehearses, compares and exports without a server", async ({ page, context }) => {
  const problems = [];
  page.on("pageerror", error => problems.push(error.message));
  page.on("request", request => {
    if (/^https?:/.test(request.url())) problems.push(request.url());
  });
  await context.setOffline(true);
  // Legacy anchors normally redirect to the standalone studio.
  await page.goto(file + "#twin");
  await expect(page.locator("#selectedRelease")).toContainText("120,000");
  await expect(page.locator('input[type="file"], a[href]:not([href^="#"])')).toHaveCount(0);
  await expect(page.locator("#releaseMap .service-node")).toHaveCount(6);
  await page.locator("#showPlan").click();
  await expect(page.locator("#selectedIndex")).toContainText("Proposed");
  const proposed = readFleet(await download(page, "#savePlan"), new Date().toISOString());
  expect(proposed).toHaveLength(6);
  expect(proposed.every(s => s.synthetic)).toBe(true);
  await page.locator("#resetDemo").click();
  await expect(page.locator("#selectedIndex")).toContainText("Current");
  await page.locator('.room-nav a[href="#replay"]').click();
  await expect(page.locator(".rr-outcome")).toContainText("120,000");
  await page.getByRole("button", { name: "Roll back at detection" }).click();
  await expect(page.locator(".rr-outcome")).toContainText("48,000");
  await page.locator('.room-nav a[href="#stress"]').click();
  await page.getByRole("button", { name: "Test breach" }).click();
  await page.getByRole("button", { name: /Review this test/ }).click();
  await expect(page.locator("#relayError")).toContainText("offline exercise");
  expect(context.pages()).toHaveLength(1);
  const handoff = await download(page, "#handoffDownload");
  expect(handoff).toMatchObject({ service: "Global Sign-in", recoveryMin: 6, synthetic: true });
  expect(handoff.evidence.find(row => row.claim === "recovery").value).toBe(15);
  expect(problems).toEqual([]);
});

test("allocation and the printable briefing share one offline plan", async ({ page, context }) => {
  await context.setOffline(true);
  await page.goto(file + "#allocation");
  await expect(page.locator("#allocation")).toContainText(/engineer-days/i);
  await page.locator("#planDays").press("Home");
  await expect(page.locator("#planDays")).toHaveValue("0");
  await page.locator("#presentPortfolio").click();
  await expect(page.locator("#briefPaper")).toContainText("0 / 0");
  await expect(page.locator("#briefPaper")).toContainText("Global Sign-in");
  await page.locator("#editPlan").click();
  await expect(page.locator("#council")).toBeHidden();
  await expect(page.locator("#allocation")).toBeVisible();
});
