import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { encodeScenario } from "../../src/share.js";
import { missions, lenses, horizonProfiles } from "../../src/data.js";

const panel = (page, name) => page.locator(".room-nav").getByRole("link", { name, exact: true });

test("the release map, register and service-specific tools follow the selected case", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("/");
  await expect(page.locator("#summaryStats")).toContainText("508,000");
  await expect(page.locator("#summaryStats")).toContainText("328,000");
  await expect(page.locator(".wires g")).toHaveCount(6);
  await expect(page.locator(".hub")).toHaveCount(3);
  await page.locator(".hub").first().click();
  await expect(page.locator("#selectedRelease h2")).toHaveText("Checkout API");
  await page.locator(".service-node").filter({ hasText: "Card payments" }).press("Enter");
  await expect(page.locator("#selectedRelease")).toContainText("60,000");
  await page.locator("#showPlan").click();
  await expect(page.locator("#selectedRelease")).toContainText("12,000");
  await expect(page.locator("#summaryStats")).toContainText("6 / 6");
  await page.locator("#filterStatus").selectOption("hold");
  await page.locator("#filterText").fill("Identity SRE");
  await expect(page.locator("#releaseTable tbody tr")).toHaveCount(1);
  await page.locator("#releaseTable a").click();
  await expect(page.locator("#stress")).toBeVisible();
  await expect(page.locator("#servicePicker option:checked")).toContainText("Global Sign-in");
  await expect(page.locator(".al-info")).toContainText("40,000");
  await panel(page, "Rollout replay").click();
  await expect(page.locator(".rr-outcome")).toContainText("40,000");
  await page.locator("#showBase").click();
  await expect(page.locator(".rr-outcome")).toContainText("120,000");
  await page.locator("#servicePicker").selectOption("1");
  await expect(page.locator(".rr-outcome")).toContainText("18,000");
  await panel(page, "Overview").click();
  await expect(page.locator("#selectedRelease h2")).toHaveText("Checkout API");
  expect(errors).toEqual([]);
});

test("capacity, locks, objectives and printable brief describe the same intervention plan", async ({ page, context }) => {
  await page.goto("/#allocation");
  const metrics = page.locator(".plan-curve .plan-measures");
  await expect(metrics).toContainText("328,000");
  await expect(metrics).toContainText("6 / 6");
  await context.setOffline(true);
  await page.locator("[data-objective=impact]").click();
  await expect(metrics).toContainText("395,000");
  await expect(metrics).toContainText("5 / 6");
  const lock = page.locator("[data-lock='4']");
  await lock.check();
  await expect(lock).toBeChecked();
  await expect(metrics).not.toContainText("395,000");
  await expect(page.locator(".plan-table tbody tr").nth(4)).toContainText("Current plan");
  await page.locator("#planDays").press("Home");
  await expect(metrics).toContainText("0 / 0d");
  await expect(page.locator(".plan-curve")).toContainText("4 / 6");
  await page.getByRole("button", { name: "Reset plan" }).click();
  await expect(lock).not.toBeChecked();
  await page.locator("#presentPortfolio").click();
  const paper = page.locator("#briefPaper");
  await expect(paper).toContainText("328,000 fewer modeled failures");
  await expect(paper).toContainText("Verify recovery");
  await expect(paper.locator("tbody tr")).toHaveCount(6);
  await expect(paper.locator(".status-chip.hold")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "View on map →" }).click();
  await expect(page.locator("#showPlan")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#selectedRelease")).toContainText("40,000");
  await expect(page.locator("#selectedRelease")).toContainText("Hold");
});

test("a proposed handoff keeps its original evidence and stays out of URLs and storage", async ({ page, context }) => {
  await page.goto("/#allocation");
  const newTab = context.waitForEvent("page");
  await page.getByRole("button", { name: "Review proposal for Global Sign-in" }).click();
  const review = await newTab;
  await expect(review.locator("#loss")).toHaveText("40,000");
  await expect(review.locator("#headline")).toHaveText("Hold the rollout");
  await expect(review.locator("#minutes")).toHaveText("5 min");
  await expect(review.locator("#observations")).toContainText("15 min");
  await expect(review).toHaveURL(/\/review\.html#review$/);
  expect(await review.evaluate(() => window.opener == null)).toBe(true);
  await review.locator("[data-mode=isolated]").click();
  await review.close();
  await expect(page.locator(".plan-curve .plan-measures")).toContainText("328,000");
  expect(await page.evaluate(() => Object.keys(localStorage))).toHaveLength(0);
});

test("a blocked window offers an explicit export, and a direct handoff link stays a demo", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => { window.open = () => null; });
  await page.locator("#reviewSelected").click();
  await expect(page.locator("#relayError")).toContainText("Allow a new tab");
  const event = page.waitForEvent("download");
  await page.locator("#handoffDownload").click();
  const item = await event;
  const file = JSON.parse(await readFile(await item.path(), "utf8"));
  expect(file).toMatchObject({ synthetic: true, build: "auth-241", mode: "shared" });
  await page.goto("/review.html#handoff");
  await expect(page.locator("#notice")).toContainText("did not arrive");
  await expect(page.locator("#loss")).toHaveText("120,000");
});

test("old studio anchors and encoded postures work at the upgraded root", async ({ page }) => {
  const mission = Object.keys(missions)[2];
  const token = encodeScenario({ mission, lens: Object.keys(lenses)[0], horizon: +Object.keys(horizonProfiles)[0],
    pressure: { agent: 52, supplier: 44, data: 61 },
    controls: { approvals: true, recovery: false, attestation: true, privacy: false } });
  await page.goto("/#s=" + token);
  await expect(page).toHaveURL(/studio\.html/);
  await expect(page.locator("#missionTitle")).toHaveText(missions[mission].title);
  await page.goto("/index.html#mission-controls");
  await expect(page).toHaveURL(/studio\.html#mission-controls/);
  await expect(page.locator("#mission-controls")).toHaveAttribute("open", "");
});

test("all four views fit a narrow phone and a laptop", async ({ page }) => {
  for (const width of [320, 1024]) {
    await page.setViewportSize({ width, height: 770 });
    await page.goto("/");
    for (const id of ["overview", "allocation", "stress", "replay"]) {
      await page.locator('.room-nav a[href="#' + id + '"]').click();
      await expect(page.locator("#" + id)).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  }
});
