import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("rollout stages compare isolation at both boundaries and open a proof-free review", async ({ page }) => {
  await page.goto("/#stages");
  const panel = page.locator("#stages");
  const impact = panel.locator(".rs-impact");
  await expect(impact).toHaveText("120,000");
  await expect(panel.locator(".rs-limits")).toContainText("None");
  await page.locator("#rsIsolate").click();
  await expect(impact).toHaveText("15,000");
  await page.locator("#rsLast").click();
  await expect(impact).toHaveText("45,000");
  await expect(panel.locator(".rs-reading h2")).toHaveText("At target");
  await page.locator("#rsNext").click();
  await expect(impact).toHaveText("45,030");
  await expect(page.locator("#rsCustom")).toHaveValue("15.01");
  await expect(panel.locator(".rs-note")).toContainText("excludes original observations");
  const pending = page.waitForEvent("popup");
  await page.locator("#rsReview").click();
  const review = await pending;
  await expect(review.locator("#loss")).toHaveText("45,030");
  await expect(review.locator("#headline")).toHaveText("Hold the rollout");
  await expect(review.locator("#observations")).not.toContainText("fixture-recovery");
  await review.close();
  await page.locator("#showPlan").click();
  await expect(impact).toHaveText("40,000");
  await page.locator("#rsOverlap").selectOption("unknown");
  await expect(impact).toHaveText("35,000–40,000");
  await page.locator("#rsLast").click();
  await expect(page.locator("#rsCustom")).toHaveValue("10");
  await page.locator("#servicePicker").selectOption("1");
  await expect(page.locator("#rsCustom")).toHaveValue("5");
  await expect(page.locator("#rsOverlap")).toHaveValue("pinned");
});

test("the portable rehearsal separates the reserve, stops playback and exports a report without names", async ({ page, context }) => {
  await context.setOffline(true);
  await page.goto(new URL("../../examples/command-center.html#stages", import.meta.url).href);
  await page.locator("#rsPlay").click();
  await expect(page.locator("#stages [role=status]")).toContainText("stopped at 1%");
  await page.locator("#rsMode").selectOption("isolated");
  const reserve = page.locator("#rsReserve");
  await reserve.evaluate(input => {
    input.value = 20;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.locator("#rsLast").click();
  await expect(page.locator(".rs-impact")).toHaveText("36,000");
  await expect(page.locator("#rsCustom")).toHaveValue("12");
  await page.locator("#rsCustom").fill("12.5");
  await page.locator("#rsTest").click();
  await expect(page.locator(".rs-impact")).toHaveText("37,500");
  await expect(page.locator(".rs-reading h2")).toHaveText("Reserve used");
  const pending = page.waitForEvent("download");
  await page.locator("#rsExport").click();
  const json = await readFile(await (await pending).path(), "utf8");
  expect(json).not.toMatch(/Sign-in|auth-241|Identity SRE|fixture-scope/);
  expect(JSON.parse(json)).toMatchObject({ kind: "aegis-rollout-stages", synthetic: true, selectedPct: 12.5,
    target: 36000, cap: 45000, limits: { isolated: { last: 12, next: 12.01 } } });
  await page.locator("#rsReview").click();
  await expect(page.locator("#relayError")).toBeVisible();
  const scenario = page.waitForEvent("download");
  await page.locator("#handoffDownload").click();
  expect(JSON.parse(await readFile(await (await scenario).path(), "utf8"))).toMatchObject({
    mode: "isolated", rolloutPct: 12.5, evidence: [], policy: { allocationPct: 25 }
  });
});
