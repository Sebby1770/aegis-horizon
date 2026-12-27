import { test, expect } from "@playwright/test";

const slide = page => page.locator("#meeting article:visible");
const open = async page => {
  await page.locator("#presentMeeting").click();
  await expect(page.getByRole("dialog", { name: "Review meeting" })).toBeVisible();
};

test("the review meeting prices a ceiling, shows the actual UTC slots and returns without adopting", async ({ page, context }) => {
  await page.clock.setFixedTime(new Date("2026-12-27T08:00:15.000Z"));
  await page.goto("/#reviews");
  await expect(page.locator("#rpAgenda")).toBeEnabled();
  await context.setOffline(true);
  await open(page);
  const active = slide(page);
  await expect(page.locator("#meeting article")).toHaveCount(4);
  await expect(active).toContainText("Synthetic exercise");
  await expect(active).toContainText("5 reviews for 8 engineer-days");
  await expect(active).toContainText("rise by 175,000");
  await page.keyboard.press("ArrowRight");
  await expect(active).toContainText("ceiling of 180,000");
  await expect(active.locator(".rd-target")).toContainText("12 days");
  await expect(active.locator(".rd-target")).toContainText("70,000 failures");
  await page.keyboard.press("ArrowRight");
  await expect(active).toContainText("Start at 08:16 UTC");
  await expect(active).toContainText("2026-12-28 05:30 UTC");
  await expect(active.locator(".rd-slot")).toHaveCount(3);
  await expect(active.locator(".rd-slot").first()).toContainText("Global Sign-in");
  await page.keyboard.press("ArrowRight");
  await expect(active).toContainText("1 release outside the window");
  await expect(active).toContainText("Mobile orders");
  await expect(active).toContainText("Refresh expired evidence");
  await page.getByRole("button", { name: "Back to planner" }).click();
  await expect(page).toHaveURL(/#reviews$/);
  await expect(page.locator("#meeting")).toBeHidden();
  await expect(page.locator("#rpMaxFailures")).toHaveValue("");
  await page.locator('.room-nav a[href="#overview"]').click();
  await expect(page.locator("#showBase")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#presentMeeting").click();
  await expect(page.locator("#meeting article")).toHaveCount(5);
  await expect(active).toContainText("328,000 fewer modeled failures");
});

test("a capped meeting keeps its selected budget and a late window never invents a review", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-27T08:00:15.000Z"));
  await page.goto("/#reviews");
  await page.locator("#rpProtect").click();
  await page.locator("#rpDays").fill("12");
  await open(page);
  const active = slide(page);
  await expect(active).toContainText("5 reviews for 12 engineer-days");
  await expect(active).toContainText("fall by 110,000");
  await page.keyboard.press("ArrowRight");
  await expect(active.locator(".rd-target .rd-current")).toContainText("70,000 failures");
  await expect(active).toContainText("within the available budget");
  await page.keyboard.press("Escape");
  await page.locator("#rpDelay").fill("1440");
  await open(page);
  await expect(active).toContainText("0 reviews");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(active).toContainText("No reviews scheduled");
  await expect(active.locator(".rd-slot")).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(active).toContainText("Recheck required");
  expect(await page.locator("#meeting").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});
