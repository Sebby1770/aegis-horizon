import { test, expect } from "@playwright/test";

test("recovery chart keeps the selected time, policy boundary and comparison in sync", async ({ page, isMobile }) => {
  await page.goto("/review.html");
  const chart = page.getByRole("slider", { name: "Time to restore in minutes", exact: true });
  const curve = page.locator("#curve");
  await expect(chart).toHaveAttribute("aria-valuenow", "15");
  await expect(chart).toHaveAttribute("aria-valuetext", /Shared service 120,000.*Isolated rollout 15,000/);
  await expect(curve).toContainText("75,000 over limit");

  await curve.getByRole("button", { name: /Test budget limit.*5\.625 min/ }).click();
  await expect(chart).toHaveAttribute("aria-valuenow", "5.625");
  await expect(page.locator("#minutes")).toHaveText("5.625 min");
  await expect(page.locator("#loss")).toHaveText("45,000");
  await expect(curve).toContainText("At limit");
  await chart.press("ArrowRight");
  await expect(chart).toBeFocused();
  await expect(curve).toContainText("8,000 over limit");
  await expect(page.locator("#duration")).toHaveValue("6.625");

  await page.locator("[data-mode=isolated]").click();
  await curve.getByRole("button", { name: /Test budget limit.*45 min/ }).click();
  await expect(chart).toHaveAttribute("aria-valuetext", /Isolated rollout 45,000.*Shared service 360,000/);
  await expect(page.locator("#loss")).toHaveText("45,000");

  await page.setViewportSize({ width: 320, height: 720 });
  await expect.poll(() => chart.evaluate(el => el.viewBox.baseVal.width === el.clientWidth)).toBe(true);
  expect(await curve.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const box = await chart.boundingBox();
  const position = { x: box.width - 10, y: 100 };
  if (isMobile) await chart.tap({ position });
  else await chart.click({ position });
  await expect(chart).toHaveAttribute("aria-valuenow", "60");
  await expect(page.locator("#loss")).toHaveText("60,000");

  // Drag back and forth across the point where the chart normally zooms in.
  await page.setViewportSize({ width: 1280, height: 900 });
  await chart.scrollIntoViewIfNeeded();
  await expect.poll(() => chart.evaluate(el => el.viewBox.baseVal.width === el.clientWidth)).toBe(true);
  const axis = await chart.locator(".rc-rule").boundingBox();
  await page.mouse.move(axis.x + axis.width, axis.y);
  await page.mouse.down();
  await page.mouse.move(Math.round(axis.x + axis.width / 3), axis.y);
  await expect(chart).toHaveAttribute("aria-valuenow", "20");
  await expect(chart).toHaveAttribute("aria-valuemax", "60");
  await page.mouse.move(Math.round(axis.x + axis.width * .75), axis.y);
  await page.mouse.up();
  await expect(chart).toHaveAttribute("aria-valuenow", "45");
});
