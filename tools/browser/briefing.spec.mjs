import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function saveBrief(page) {
  const file = page.waitForEvent("download");
  await page.locator("#briefDialog").getByRole("button", { name: "Download brief" }).click();
  const download = await file;
  expect(download.suggestedFilename()).toBe("aegis-release-brief.html");
  return readFile(await download.path(), "utf8");
}

test("studio opens an offline briefing and previews stay private until applied", async ({ page, context }) => {
  await page.goto("/studio.html");
  await page.getByRole("link", { name: "Command center" }).click();
  await page.getByRole("link", { name: "Present demo" }).click();
  const dialog = page.getByRole("dialog", { name: "Executive briefing" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("120,000");
  await context.setOffline(true);
  await page.keyboard.press("ArrowRight");
  await expect(dialog).toContainText("40% exposed");
  await expect(dialog.locator(".brief-grid i")).toHaveCount(100);
  await page.locator("#briefNext").click();
  await dialog.locator("[data-option=isolated]").click();
  await expect(dialog).toContainText("105,000 fewer");
  await expect(page.locator("#loss")).toHaveText("120,000");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#review$/);
  await expect(page.locator("#undo")).toBeDisabled();
  await page.locator("#present").click();
  await page.locator("#briefNav").getByRole("button", { name: "Alternatives" }).click();
  await dialog.locator("[data-option=isolated]").click();
  await page.keyboard.press("End");
  await expect(dialog).toContainText("Eligible for owner review");
  await expect.poll(() => dialog.evaluate(e => e.scrollWidth - e.clientWidth)).toBe(0);
  await page.locator("#briefNext").click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#loss")).toHaveText("15,000");
  await page.keyboard.press("Control+z");
  await expect(page.locator("#loss")).toHaveText("120,000");
  await page.keyboard.press("Control+Shift+z");
  await expect(page.locator("#loss")).toHaveText("15,000");
  await expect(page.locator("#recordDialog")).toBeHidden();
});

test("download is script-free, standalone and excludes identifiers by default", async ({ page, context }) => {
  await page.goto("/review.html");
  await page.locator("#edit").click();
  await page.locator('#inputs [name=owner]').fill("Team <em>Gold</em> & Co");
  await page.locator('#inputs [type=submit]').click();
  await page.locator("#present").click();
  await page.keyboard.press("End");
  await context.setOffline(true);
  const brief = await saveBrief(page);
  expect(brief).toContain("120,000");
  expect(brief).toContain("Unsigned briefing");
  expect(brief).toContain("45,000");
  expect(brief).not.toMatch(/Global Sign-in|Gold|auth-241|Release director|Exercise facilitator|rehearsal-fixture|<script/i);
  await page.locator("#briefInclude").check();
  const named = await saveBrief(page);
  expect(named).toContain("Global Sign-in");
  const document = await context.newPage();
  await document.setContent(named);
  await expect(document.locator("body")).toContainText("Team <em>Gold</em> & Co");
  await expect(document.locator("script, em, [src], [href]")).toHaveCount(0);
  await expect(document.locator("tbody tr")).toHaveCount(4);
  await document.close();
});

test("evidence expiring mid-meeting forces re-evaluation before handoff", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-14T00:00:00Z"));
  await page.goto("/review.html");
  await page.locator("[data-mode=isolated]").click();
  await page.locator("#present").click();
  await page.keyboard.press("End");
  await expect(page.locator("#briefSlide")).toContainText("Eligible");
  await page.clock.setFixedTime(new Date("2026-12-14T23:01:00Z"));
  await page.locator("#briefNext").click();
  await expect(page.locator("#briefSlide")).toContainText("Hold the rollout");
  await expect(page.locator("#briefSlide")).toContainText("expired");
  await page.locator("#briefNext").click();
  await expect(page.locator("#headline")).toHaveText("Hold the rollout");
});

test("chart switching and edit history keep each release separate", async ({ page }) => {
  await page.goto("/review.html");
  await page.locator("#showExposure").click();
  await expect(page.locator("#path")).toBeVisible();
  await expect(page.locator("#flowText")).toContainText("40%");
  await expect(page.locator("#curve")).toBeHidden();
  await page.locator("#showCurve").click();
  const chart = page.locator("#curve svg");
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .85, box.y + box.height * .6, { steps: 7 });
  await page.mouse.up();
  await expect(page.locator("#minutes")).not.toHaveText("15 min");
  await page.locator("#undo").click();
  await expect(page.locator("#minutes")).toHaveText("15 min");
  await expect(page.locator("#undo")).toBeDisabled();
  await page.locator("[data-mode=shared]").click();
  await expect(page.locator("#redo")).toBeEnabled();
  await page.locator("[data-mode=isolated]").click();
  await expect(page.locator("#redo")).toBeDisabled();
  await page.locator("#edit").click();
  await page.locator('#inputs [name=build]').fill("auth-242");
  await page.locator('#inputs [type=submit]').click();
  await expect(page.locator("#build")).toContainText("auth-242");
  await expect(page.locator("#undo")).toBeDisabled();
  await page.locator("[data-mode=shared]").click();
  await page.locator("#reset").click();
  await expect(page.locator("#undo")).toBeDisabled();
});

test("portable exercise runs from a file with no server, storage or network", async ({ page, context }) => {
  const errors = [], external = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", request => {
    if (/^https?:/.test(request.url())) external.push(request.url());
  });
  await context.setOffline(true);
  await page.goto(new URL("../../examples/aegis-horizon.html", import.meta.url).href);
  await expect(page.locator("#briefDialog")).toBeVisible();
  await expect(page.locator("#briefSlide")).toContainText("120,000");
  await page.locator("#briefExit").click();
  await page.locator("#exercise").selectOption("overlap");
  await expect(page.locator("#loss")).toHaveText("105,000–120,000");
  await page.locator("#exercise").selectOption("expired");
  await expect(page.locator("#loss")).toHaveText("15,000");
  await expect(page.locator("#reason")).toContainText("expired");
  await page.locator("#exercise").selectOption("spent");
  await expect(page.locator("#delta")).toHaveText("0 limit");
  await page.locator("#exercise").selectOption("shared");
  await page.locator(".rc-test").click();
  await expect(page.locator("#loss")).toHaveText("45,000");
  await page.locator("#present").click();
  await expect(page.locator("#briefSlide")).toContainText("At the release limit");
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});
