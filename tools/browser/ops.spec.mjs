import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const fixed = hours => new Date(Date.parse("2026-12-06T02:00:00Z") + hours * 3600000);
const count = (page, lane) => page.locator('[data-lane="' + lane + '"] strong');

async function record(page, disposition, next) {
  await page.locator("#record").click();
  await page.locator("#decision [name=disposition]").selectOption(disposition);
  await page.locator("#decision [name=reviewer]").fill("Private reviewer");
  await page.locator("#decision [name=next]").fill(next);
  await page.locator("#decision [type=submit]").click();
  await expect(page.locator("#selected")).toContainText(next);
}

test("current signed revisions, history and overdue evidence stay separate offline", async ({ page, context }) => {
  await page.clock.setFixedTime(fixed(0));
  await page.goto("/review.html");
  await expect(page.locator("#loss")).toHaveText("120,000");
  await context.setOffline(true);
  await record(page, "Hold", "Rehearse isolation");
  await expect(count(page, "hold")).toHaveText("1");
  await page.getByRole("button", { name: "Open as revision" }).click();
  await page.clock.setFixedTime(fixed(1));
  await page.locator("[data-mode=isolated]").click();
  await record(page, "Approved", "=Check owner signoff");
  await expect(count(page, "hold")).toHaveText("0");
  await expect(count(page, "all")).toHaveText("1");
  await expect(count(page, "upcoming")).toHaveText("1");
  await expect(page.locator("#history tbody tr")).toHaveCount(2);
  await page.locator("#historyFilter").selectOption("Superseded");
  await page.locator("#historySearch").fill("identity 241");
  await page.locator("#history button").click();
  await expect(page.locator("#selected")).toContainText("Superseded by");
  await page.locator("#historySearch").fill("nonexistent");
  await expect(page.locator("#history")).toContainText("No matching");
  await page.locator("#actionQueue button").click();
  await expect(page.locator("#selected")).toContainText("=Check owner signoff");
  await page.clock.setFixedTime(fixed(27));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  for (const lane of ["overdue", "evidence", "recheck"]) await expect(count(page, lane)).toHaveText("1");
  await expect(count(page, "upcoming")).toHaveText("0");
  await expect(count(page, "hold")).toHaveText("0");
  await expect(page.locator("#actionQueue")).toContainText("No longer eligible");
  await expect(page.locator("#actionQueue")).toContainText("Recovery evidence expired");
  await expect(page.locator("#selected")).toContainText("No longer eligible");
  await expect(page.locator("#paper")).toContainText("No longer eligible");
  await page.locator("#actionQueue summary").click();
  await expect(page.locator("#actionQueue")).toContainText("aggregate is over 24 hours old");
  const download = page.waitForEvent("download");
  await page.locator("#exportActions").click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv.trim().split("\n")).toHaveLength(2);
  expect(csv).toContain("'=Check owner signoff");
  expect(csv).toContain('"Approved","hold"');
  expect(csv).not.toContain("Rehearse isolation");
  expect(csv).not.toContain("Private reviewer");
  await page.locator("#portfolioFilter").selectOption("live");
  await expect(count(page, "all")).toHaveText("0");
  await expect(page.locator("#exportActions")).toBeDisabled();
  await expect(page.locator("#selected")).toBeHidden();
  await page.locator("#portfolioFilter").selectOption("demo");
  await expect(count(page, "all")).toHaveText("1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("queue filters, expansion and exports use every matching verified record", async ({ page }) => {
  await page.clock.setFixedTime(fixed(0));
  await page.goto("/review.html#portfolio");
  await expect(page.locator("#exportActions")).toBeDisabled();
  await page.evaluate(async () => {
    const { createScenario, withRehearsal } = await import("/src/release-model.js");
    const { JOURNAL_PREFIX, saveEnvelope, signReview } = await import("/src/review-records.js");
    const time = new Date().toISOString();
    for (let i = 0; i < 7; i++) {
      const scenario = withRehearsal({ ...createScenario("isolated", time), service: "Search " + i }, time);
      const decision = {
        dependency: "Cache", reviewer: "Director", disposition: i ? "Hold" : "Approved",
        reviewAt: new Date(Date.now() + 3600000 * (i + 1)).toISOString(),
        next: "Confirm owner", rationale: "Planned", stop: "Errors", dissent: ""
      };
      saveEnvelope(localStorage, await signReview(scenario, decision, time));
    }
    localStorage.setItem(JOURNAL_PREFIX + "bad", "{}");
  });
  await page.reload();
  await expect(page.locator("#journalWarning")).toContainText("could not be verified");
  await expect(count(page, "all")).toHaveText("7");
  await expect(page.locator("#actionQueue li")).toHaveCount(5);
  await page.locator("#toggleQueue").click();
  await expect(page.locator("#actionQueue li")).toHaveCount(7);
  await page.locator("[data-lane=hold]").click();
  await expect(page.locator("#actionQueue li")).toHaveCount(5);
  await expect(page.locator("#queueSummary")).toContainText("5 of 6");
  const download = page.waitForEvent("download");
  await page.locator("#exportActions").click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv.trim().split("\n")).toHaveLength(7);
  expect(csv).toContain("Search 6");
  expect(csv).not.toContain("Search 0");
  await page.locator("[data-lane=overdue]").click();
  await expect(page.locator("#actionQueue li")).toHaveCount(0);
  await expect(page.locator("#exportActions")).toBeDisabled();
  await expect(page.locator("#history tbody tr")).toHaveCount(7);
});
