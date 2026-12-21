import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

async function calendar(page) {
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download calendar (.ics)" }).click();
  const file = await event;
  expect(file.suggestedFilename()).toBe("aegis-owner-reviews.ics");
  return (await readFile(await file.path(), "utf8")).replace(/\r\n /g, "");
}

test("launch windows reschedule, explain exclusions and hand off a proposed case", async ({ page, context }) => {
  await page.goto("/#waves");
  const count = page.locator(".lw-summary");
  await expect(count).toContainText("3 / 6 scheduled");
  await expect(page.locator(".lw-slot")).toHaveCount(2);
  await expect(page.locator(".lw-entry")).toHaveCount(3);
  await expect(page.locator(".lw-queue")).toContainText("Mobile orders");
  await page.locator("#lw-slots").selectOption("1");
  await expect(count).toContainText("2 / 6 scheduled");
  await page.locator("#lw-parallel").selectOption("1");
  await expect(count).toContainText("1 / 6 scheduled");
  await page.getByRole("button", { name: "Allow 3 slots for 2 more reviews" }).click();
  await expect(page.locator(".lw-slot")).toHaveCount(3);
  await page.locator("#lw-delay").selectOption("1440");
  await expect(count).toContainText("0 / 6 scheduled");
  await expect(page.locator(".lw-queue")).toContainText("evidence expires");
  await expect(page.getByRole("button", { name: "Download calendar (.ics)" })).toBeDisabled();
  await page.getByRole("button", { name: "Try the earliest start" }).click();
  await expect(count).toContainText("3 / 6 scheduled");
  await page.getByRole("button", { name: "Reset window" }).click();
  await expect(page.locator("#lw-delay")).toHaveValue("15");
  await page.locator("#showPlan").click();
  const review = context.waitForEvent("page");
  await page.locator(".lw-case").filter({ hasText: "Global Sign-in" }).click();
  await expect((await review).locator("#loss")).toHaveText("40,000");
});

test("offline calendars omit identifying data by default and reset with the exercise", async ({ page, context }) => {
  await context.setOffline(true);
  await page.goto(new URL("../../examples/command-center.html#waves", import.meta.url).href);
  await expect(page.locator(".lw-entry")).toHaveCount(3);
  const anonymous = await calendar(page);
  expect(anonymous.match(/STATUS:TENTATIVE/g)).toHaveLength(3);
  expect(anonymous).not.toMatch(/Checkout API|Commerce SRE|cart-085|ATTENDEE/);
  await page.getByLabel("Include service names and builds").check();
  await page.locator("#lw-slots").selectOption("1");
  const named = await calendar(page);
  expect(named).toContain("Checkout API / cart-085");
  expect(named).not.toContain("Commerce SRE");
  await page.locator("#resetDemo").click();
  await page.locator('.room-nav a[href="#waves"]').click();
  await expect(page.locator("#lw-slots")).toHaveValue("4");
  await expect(page.getByLabel("Include service names and builds")).not.toBeChecked();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
