import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("stress planning finds a least-cost match and compares it with the same stress point in B", async ({ page }) => {
  await page.goto("/#reserve");
  const status = page.locator(".rv-status");
  await expect(status).toContainText("12 engineer-days");
  await expect(status).toContainText("92,400");
  await expect(status).toContainText("237,600");
  await expect(page.locator(".rv-rows")).toContainText("52,800");
  await page.locator("#rvAtBudget").click();
  await expect(status).toContainText("155,760");
  await expect(status).toContainText("1 short on coverage");
  await page.locator("#rvChoices").selectOption({ index: 0 });
  await expect(status).toContainText("0 engineer-days");
  await page.locator("#rvMinimum").click();
  await expect(status).toContainText("12 engineer-days");
  await page.locator("#rvCeiling").fill("205000");
  await expect(status).toContainText("10 engineer-days");
  await expect(status).toContainText("204,600");
  await page.locator("#rvPreview").click();
  await expect(page.locator("#candidateCard")).toContainText("155,000");
  await expect(page.locator(".paired-shock")).toContainText("204,600");
  await expect(page.locator(".paired-shock")).toContainText("237,600");
  await expect(page.locator("#goalImpact")).toHaveValue("205000");
  await expect(page.locator("#baselineCard")).toContainText("180,000");
});

test("invalid targets clear stale results and an impossible target exports a labeled alternative offline", async ({ page, context }) => {
  await page.goto("/#reserve");
  await expect(page.locator("#rvPreview")).toBeVisible();
  await context.setOffline(true);
  await page.locator("#rvTraffic").fill("301");
  await expect(page.locator(".rv-alert")).toContainText("between");
  await expect(page.locator("#rvPreview")).toBeHidden();
  await expect(page.locator(".rv-controls")).not.toContainText("+20%");
  await page.locator("#rvReset").click();
  await page.locator("#rvCeiling").fill("0");
  await expect(page.locator(".rv-status")).toContainText("No exact match");
  await expect(page.locator(".rv-status")).toContainText("above ceiling");
  const pending = page.waitForEvent("download");
  await page.locator("#rvExport").click();
  const data = await readFile(await (await pending).path(), "utf8");
  expect(data).not.toMatch(/Global Sign-in|auth-241|production|Identity SRE/);
  expect(JSON.parse(data)).toMatchObject({
    kind: "aegis-stress-plan", minimumDays: null, goals: { impact: 0 },
    selected: { meetsGoals: false }, increaseBasisPoints: { traffic: 2000, recovery: 1000 }
  });
  expect(await page.locator("#reserve").evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
});
