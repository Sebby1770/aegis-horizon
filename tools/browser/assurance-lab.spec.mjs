import { test, expect } from "@playwright/test";

test("stress cells separate budget fit from review evidence and open an independent case", async ({ page }) => {
  await page.goto("/#stress");
  const lab = page.locator("#stress");
  const detail = lab.locator(".al-info");
  const cases = lab.locator(".al-grid button");
  await expect(cases).toHaveCount(25);
  await expect(lab).toContainText("4 of 25 within limit");
  await expect(detail).toContainText("120,000");
  await cases.nth(12).press("ArrowLeft");
  await expect(cases.nth(11)).toBeFocused();
  await expect(detail).toContainText("80,000");
  await page.keyboard.press("Home");
  await expect(cases.nth(10)).toHaveAttribute("aria-pressed", "true");
  await expect(detail).toContainText("40,000");
  await expect(detail).toContainText("Hold the rollout");
  await lab.getByRole("button", { name: "Test limit" }).click();
  await expect(detail).toContainText("5.625 min");
  await expect(detail).toContainText("45,000");
  await lab.getByRole("button", { name: "Test breach" }).click();
  await expect(detail).toContainText("48,000");

  const opened = page.waitForEvent("popup");
  await lab.getByRole("button", { name: /Review this test/ }).click();
  const review = await opened;
  await expect(review.locator("#loss")).toHaveText("48,000");
  await expect(review.locator("#minutes")).toHaveText("6 min");
  await expect(review.locator("#observations")).toContainText("mismatch");
  await review.close();
  await lab.getByRole("button", { name: "Reset test" }).click();
  await expect(detail).toContainText("120,000");
});

test("stress controls show overlap uncertainty and reset on service changes offline", async ({ page, context }) => {
  await page.goto("/#stress");
  const lab = page.locator("#stress");
  const detail = lab.locator(".al-info");
  await expect(lab.locator(".al-grid button")).toHaveCount(25);
  await context.setOffline(true);
  const overlap = lab.getByLabel("Assume unknown overlap");
  await overlap.check();
  await expect(detail).toContainText("105,000–120,000");
  await lab.getByRole("button", { name: /Depends on overlap/ }).click();
  await expect(detail).toContainText("43,750–50,000");
  await expect(detail).toContainText("Hold the rollout");
  await lab.getByLabel("Failure step").selectOption("10");
  await lab.getByLabel("Recovery step").selectOption("1");
  await expect(lab.locator(".al-grid button").first()).toHaveAccessibleName(/13 min · 40% failure/);
  await page.locator("#servicePicker").selectOption("5");
  await expect(overlap).toBeHidden();
  await expect(detail).toContainText("8 min");
  await expect(detail).toContainText("expired");
  await expect(lab.getByLabel("Recovery step")).toHaveValue("5");
  await page.setViewportSize({ width: 320, height: 730 });
  await expect.poll(() => lab.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});
