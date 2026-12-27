import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const stamp = new Date("2026-12-26T00:00:00.000Z");
const open = async (page, path = "/#reviews") => {
  await page.clock.setFixedTime(stamp);
  await page.goto(path);
};
const view = (page, id) => page.locator('.room-nav a[href="#' + id + '"]').click();
const cell = (page, slots, days) => page.locator('[data-slots="' + slots + '"][data-budget="' + days + '"]');
async function save(page, id) {
  const pending = page.waitForEvent("download");
  await page.locator("#" + id).click();
  return readFile(await (await pending).path(), "utf8");
}

test("the working total, review window and proposed actions follow a budget cell into B", async ({ page }) => {
  await open(page, "/");
  await expect(page.locator("#rpOutlook")).toContainText("3 of 6 reviews fit");
  await page.locator("#rpOutlook").click();
  await expect(page.locator(".rp-event")).toHaveCount(5);
  await expect(page.locator(".rp-trade")).toContainText("175,000 more");
  await page.locator("#rpProtect").click();
  await expect(page.locator(".rp-event")).toHaveCount(3);
  await expect(page.locator("#rpNext")).toContainText("10 days for 4 reviews");
  await cell(page, 2, 12).click();
  await expect(page.locator(".rp-count")).toHaveText("4 reviews fit");
  await expect(page.locator(".rp-trade")).toContainText("95,000");
  await expect(page.locator("#rpLonger")).toBeVisible();
  await page.locator("#rpLonger").click();
  await expect(page.locator("#rpDays")).toHaveValue("12");
  await expect(page.locator("#rpSlots")).toHaveValue("3");
  await expect(page.locator(".rp-trade")).toContainText("70,000");
  await expect(page.locator(".rp-event")).toHaveCount(5);
  await expect(page.locator(".rp-changes")).toContainText("Mobile orders");
  await page.locator("#rpPreview").click();
  const line = page.locator(".paired-review");
  await expect(line).toContainText("A · 3 scheduled");
  await expect(line).toContainText("B · 5 scheduled");
  await expect(page.locator("#baselineCard")).toContainText("180,000");
  await expect(page.locator("#candidateCard")).toContainText("70,000");
  await page.locator("#useCandidate").click();
  await expect(line).toContainText("A · 5 scheduled");
  await view(page, "overview");
  await expect(page.locator("#rpOutlook")).toContainText("5 of 6 reviews fit");
});

test("invalid and infeasible review targets cannot export stale results", async ({ page }) => {
  await open(page);
  await page.locator("#rpMinutes").fill("4");
  await expect(page.locator(".rp-warning")).toContainText("5 to 120");
  await expect(page.locator("#rpPreview")).toBeHidden();
  await expect(page.locator("#presentMeeting")).toBeDisabled();
  await page.locator("#openExport").click();
  await page.locator("#saveSession").click();
  await expect(page.locator("#exportError")).toContainText("Correct the review planner");
  await page.keyboard.press("Escape");
  await page.locator("#rpReset").click();
  await page.locator("#rpDays").fill("0");
  await expect(page.locator(".rp-count")).toHaveText("No matching plan");
  await expect(page.locator("#rpAgenda")).toBeHidden();
  await page.locator("#rpLimits").uncheck();
  await expect(page.locator(".rp-count")).toHaveText("3 reviews fit");
  await page.locator("#rpMaxFailures").fill("1");
  await expect(page.locator(".rp-trade")).toContainText("33,750");
  await page.locator("#rpFloor").click();
  await page.locator("#rpNext").click();
  await expect(page.locator(".rp-trade")).toContainText("33,750");
  await page.locator("#rpReset").click();
  await expect(page.locator("#rpDays")).toHaveValue("8");
});

test("a planning session keeps the review ceiling, stress and goals but recalculates the owner schedule", async ({ page }) => {
  await open(page, "/#reserve");
  await page.locator("#rvPreview").click();
  await view(page, "reviews");
  await page.locator("#rpProtect").click();
  await cell(page, 3, 12).click();
  await page.locator("#rpPreview").click();
  await expect(page.locator(".paired-shock")).toContainText("92,400");
  await expect(page.locator(".paired-review")).toContainText("B · 5 scheduled");
  await page.locator("#openExport").click();
  const raw = await save(page, "saveSession");
  expect(JSON.parse(raw)).toMatchObject({ version: 4, stress: { traffic: 2000, recovery: 1000 },
    goals: { eligible: 3, within: 6, impact: 180000 }, review: { days: 12, slots: 3, maxFailures: 180000 } });
  await page.reload();
  await page.locator("#loadData").click();
  await page.locator("#fleetFiles").setInputFiles({ name: "case.json", mimeType: "application/json", buffer: Buffer.from(raw) });
  await expect(page.locator("#previewArea")).toContainText("Review planner · 12 days");
  await page.locator("#confirmLoad").click();
  await view(page, "reviews");
  await expect(page.locator("#rpMaxFailures")).toHaveValue("180000");
  await expect(page.locator(".rp-count")).toHaveText("5 reviews fit");
  await page.clock.setFixedTime(new Date("2026-12-28T00:00:00Z"));
  await page.locator("#rpCalendar").click();
  await expect(page.locator(".rp-count")).toHaveText("0 reviews fit");
  await expect(page.locator("#rpCalendar")).toBeDisabled();
  await expect(page.locator(".rp-event")).toHaveCount(0);
});

test("portable exercise exports private calendars and agendas offline and rechecks the last start", async ({ page, context }) => {
  await context.setOffline(true);
  await open(page, new URL("../../examples/command-center.html#reviews", import.meta.url).href);
  await page.locator("#rpProtect").click();
  await cell(page, 3, 12).click();
  const anonymous = await save(page, "rpAgenda");
  expect(anonymous).toContain("70,000");
  expect(anonymous).not.toMatch(/<script|Global Sign-in|auth-241|Identity SRE/);
  await page.locator("#rpNames").check();
  const named = await save(page, "rpAgenda");
  expect(named).toContain("Global Sign-in");
  await expect(page.locator("#rpNames")).not.toBeChecked();
  const calendar = await save(page, "rpCalendar");
  expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(5);
  expect(calendar).not.toMatch(/Sign-in|auth-241|Identity SRE/);
  expect(calendar).toContain("DTSTART:20261226T001500Z");
  await expect(page.locator(".rp-guide")).toContainText("21:29 UTC");
  await page.locator("#rpLater").click();
  await expect(page.locator("#rpDelay")).toHaveValue("1290");
  await expect(page.locator(".rp-event")).toHaveCount(4);
  await page.locator("#rpDelay").fill("1440");
  await expect(page.locator("#rpCalendar")).toBeDisabled();
  await page.locator("#rpEarlier").click();
  await expect(page.locator(".rp-event")).toHaveCount(5);
  await page.locator(".rp-event").first().click();
  await expect(page.locator("#relayError")).toBeVisible();
});

test("compact navigation and direct search reach every view on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await open(page, "/");
  await page.locator("#mobileFind").click();
  await page.locator("#jumpInput").fill("review planner");
  await page.locator("#jumpInput").press("Enter");
  await expect(page.locator(".rp-count")).toBeVisible();
  const nav = page.locator(".room-nav");
  expect(await nav.locator("a").count()).toBe(13);
  const ids = await nav.locator("a").evaluateAll(links => links.map(a => a.hash.slice(1)));
  for (const id of ids) {
    await view(page, id);
    await expect(page.locator("#" + id)).toBeVisible();
    await expect(nav.locator("[aria-current]")).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test("launch window handoff uses its actual timing with the saved funding constraints", async ({ page }) => {
  await open(page);
  await page.locator("#rpProtect").click();
  await page.locator("#rpNames").check();
  await view(page, "waves");
  await page.locator("#lw-slots").selectOption("2");
  await page.locator("#lw-delay").selectOption("120");
  await page.locator("#lw-minutes").selectOption("45");
  await page.locator("#lw-parallel").selectOption("1");
  await page.locator(".lw-plan").click();
  await expect(page.locator("#rpNames")).not.toBeChecked();
  await expect(page.locator("#rpMaxFailures")).toHaveValue("180000");
  await expect(page.locator("#rpSlots")).toHaveValue("2");
  await expect(page.locator("#rpDelay")).toHaveValue("120");
  await expect(page.locator(".rp-agenda")).toContainText("02:00 – 03:30");
  await expect(page.locator(".rp-event")).toHaveCount(2);
});
