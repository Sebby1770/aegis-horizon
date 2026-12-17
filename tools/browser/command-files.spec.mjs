import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createFleet, readFleet } from "../../src/fleet-model.js";

const time = "2026-12-17T01:00:00.000Z";
const jsonFile = (name, data) => ({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });

async function start(page, context) {
  await page.clock.setFixedTime(new Date(time));
  await page.goto("/");
  await expect(page.locator("#releaseCount")).toHaveText("6 releases");
  await context.setOffline(true);
}

async function download(page, id, name) {
  const saving = page.waitForEvent("download");
  await page.locator(id).click();
  const file = await saving;
  expect(file.suggestedFilename()).toBe(name);
  return readFile(await file.path(), "utf8");
}

test("multiple scenarios can be reviewed, deselected and loaded without mixing sources", async ({ page, context }) => {
  await start(page, context);
  const [first, second] = createFleet(time);
  const live = { ...second, synthetic: false, evidence: [] };
  await page.locator("#loadData").click();
  await page.locator("#fleetFiles").setInputFiles([
    jsonFile("first.json", first), jsonFile("copy.json", first), jsonFile("live.json", live),
    jsonFile("invalid.json", { ...first, signed: true })
  ]);
  const preview = page.locator("#previewArea");
  const choices = preview.getByRole("checkbox");
  await expect(choices).toHaveCount(3);
  await expect(preview).toContainText("invalid.json");
  await expect(preview).toContainText("120,000 failures");
  await expect(page.locator("#fileError")).toContainText("Duplicate");
  await expect(page.locator("#confirmLoad")).toBeDisabled();
  await choices.nth(1).uncheck();
  await expect(page.locator("#fileError")).toContainText("separate");
  await expect(page.locator("#confirmLoad")).toBeDisabled();
  await choices.first().uncheck();
  await expect(page.locator("#releaseCount")).toHaveText("6 releases");
  await page.locator("#confirmLoad").click();
  await expect(page.locator("#releaseCount")).toHaveText("1 release");
  await expect(page.locator("#sourceBadge")).toHaveText("Imported data");
  await expect(page.locator("#selectedRelease")).toContainText("Checkout API");

  await page.locator("#loadData").click();
  await page.locator("#stageDemo").click();
  await expect(choices).toHaveCount(6);
  await page.keyboard.press("Escape");
  await expect(page.locator("#releaseCount")).toHaveText("1 release");
  await page.locator("#loadData").click();
  await expect(choices).toHaveCount(0);
  await expect(page.locator("#confirmLoad")).toBeDisabled();
  await page.locator("#stageDemo").click();
  await page.locator("#confirmLoad").click();
  await expect(page.locator("#releaseCount")).toHaveText("6 releases");
  await expect(page.locator("#sourceBadge")).toHaveText("Synthetic exercise");
});

test("current and proposed files stay separate, CSV shows limits and a proposal reloads offline", async ({ page, context }) => {
  await start(page, context);
  await page.locator("#showPlan").click();
  await page.locator("#openExport").click();
  const current = await download(page, "#saveFleet", "aegis-current-portfolio.json");
  const proposed = await download(page, "#saveProposed", "aegis-proposed-portfolio.json");
  const report = await download(page, "#saveCsv", "aegis-allocation.csv");
  const before = readFleet(JSON.parse(current), time);
  const after = readFleet(JSON.parse(proposed), time);
  expect(before).toEqual(createFleet(time));
  expect(after[0].recoveryMin).toBe(5);
  expect(after[2].mode).toBe("isolated");
  expect(after[0].evidence).toEqual(before[0].evidence);
  expect(report).toContain("Proposed Release limit");
  expect(report).toContain("Faster recovery");
  expect(report.trim().split("\r\n")).toHaveLength(7);
  await page.keyboard.press("Escape");
  await page.locator("#loadData").click();
  await page.locator("#fleetFiles").setInputFiles(jsonFile("proposal.json", JSON.parse(proposed)));
  await expect(page.locator("#previewArea")).toContainText("40,000 failures");
  await page.locator("#confirmLoad").click();
  await expect(page.locator("#showBase")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#selectedRelease")).toContainText("40,000");
});

test("only verified local inputs can move from the journal and loading never changes signed records", async ({ page, context }) => {
  await start(page, context);
  const fixture = JSON.parse(await readFile(new URL("../../examples/signed-review.json", import.meta.url)));
  const before = await page.evaluate(record => {
    const prefix = "aegis-horizon-review-v1:";
    localStorage.setItem(prefix + record.body.id, JSON.stringify(record));
    localStorage.setItem(prefix + "bad", "{");
    return { ...localStorage };
  }, fixture);
  await page.locator("#loadData").click();
  await page.locator("#stageJournal").click();
  const preview = page.locator("#previewArea");
  await expect(preview.getByRole("checkbox")).toHaveCount(1);
  await expect(preview).toContainText("failed verification");
  await expect(preview).toContainText(fixture.body.id.slice(0, 8));
  await expect(preview).toContainText(fixture.body.scenario.service);
  await page.locator("#confirmLoad").click();
  await expect(page.locator("#releaseCount")).toHaveText("1 release");
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before);
});

test("an older file read cannot replace a later source selection", async ({ page, context }) => {
  await start(page, context);
  await page.locator("#loadData").click();
  await page.locator("#fleetFiles").evaluate(async (input, scenario) => {
    const file = new File([JSON.stringify(scenario)], "old.json");
    let release;
    const data = new Promise(resolve => { release = resolve; });
    file.text = () => data;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change"));
    document.querySelector("#stageDemo").click();
    release(JSON.stringify(scenario));
    await data;
  }, createFleet(time)[0]);
  await expect(page.locator("#previewArea").getByRole("checkbox")).toHaveCount(6);
  await expect(page.locator("#previewArea")).not.toContainText("old.json");
});
