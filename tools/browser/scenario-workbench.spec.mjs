import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const key = "aegis-scenario-comparisons-v1";
const dataFile = data => ({ name: "plans.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
const action = (root, name) => root.getByRole("button", { name, exact: true });
const pin = (page, name) => page.getByRole("article", { name, exact: true });
const modal = page => page.locator("#workbench dialog[open]");

async function start(page) {
  await page.goto("/review.html");
  await expect(action(page, "Pin comparison")).toBeEnabled();
}

async function add(page, name, save = false) {
  await action(page, "Pin comparison").click();
  await modal(page).getByLabel("Plan name").fill(name);
  if (save) await modal(page).getByLabel("Save in this browser").check();
  await action(modal(page), "Pin plan").click();
  await expect(pin(page, name)).toBeVisible();
}

test("pins, compares and restores multiple plans offline with opt-in persistence", async ({ page, context }) => {
  await start(page);
  await context.setOffline(true);
  await add(page, "Original");
  await page.locator("[data-mode=isolated]").click();
  await add(page, "Canary", true);
  await page.locator("#capacity").fill("7");
  await page.locator("#capacity").press("Tab");
  await add(page, "Extra day");
  await expect(page.locator("#workbench article")).toHaveCount(3);
  const original = pin(page, "Original");
  await expect(original).toContainText("+105,000 max vs current");
  await original.locator("summary").click();
  await expect(original.locator("details")).toContainText("Engineer-days");
  await expect(original.locator("details")).toContainText("Isolated rollout");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await action(original, "Load").click();
  await action(modal(page), "Cancel").click();
  await expect(page.locator("#loss")).toHaveText("15,000");
  await action(original, "Load").click();
  await action(modal(page), "Replace current case").click();
  await expect(page.locator("#loss")).toHaveText("120,000");
  await expect(page.locator("#capacity")).toHaveValue("4");
  await action(pin(page, "Canary"), "Rename or save").click();
  await modal(page).getByLabel("Plan name").fill("Pilot");
  await action(modal(page), "Apply changes").click();
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator("#workbench article")).toHaveCount(1);
  await expect(pin(page, "Pilot")).toContainText("Saved");
  await action(pin(page, "Pilot"), "Delete").click();
  await action(modal(page), "Delete pin").click();
  await expect(page.locator("#workbench article")).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
});

test("round-trips unsigned comparisons, previews before import and rejects tampering atomically", async ({ page }) => {
  await start(page);
  await add(page, "Base");
  await page.locator("[data-mode=isolated]").click();
  await add(page, "Pilot");
  await action(page, "Export comparisons").click();
  const download = page.waitForEvent("download");
  await action(modal(page), "Download JSON").click();
  const data = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(data.plans.map(pin => pin.name)).toEqual(["Base", "Pilot"]);
  expect(Object.keys(data.plans[0]).sort()).toEqual(["name", "pinnedAt", "scenario"]);
  await page.reload();
  await expect(page.locator("#workbench article")).toHaveCount(0);
  await action(page, "Import comparisons").click();
  const input = modal(page).getByLabel("Comparison file");
  await input.setInputFiles(dataFile(data));
  await expect(modal(page)).toContainText("Pilot");
  await expect(page.locator("#workbench article")).toHaveCount(0);
  const invalid = structuredClone(data);
  invalid.plans[1].verdict = "eligible";
  await input.setInputFiles(dataFile(invalid));
  await expect(modal(page).getByRole("alert")).toContainText("Invalid comparison fields");
  await expect(action(modal(page), "Add to this tab")).toBeDisabled();
  await expect(page.locator("#workbench article")).toHaveCount(0);
  await input.setInputFiles(dataFile(data));
  await action(modal(page), "Add to this tab").click();
  await expect(page.locator("#workbench article")).toHaveCount(2);
  await expect(page.locator("#loss")).toHaveText("120,000");
  await expect(page.locator("#history tbody tr")).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  await action(page, "Import comparisons").click();
  await modal(page).getByLabel("Comparison file").setInputFiles(dataFile(data));
  await expect(modal(page).getByRole("alert")).toContainText("already exists");
  await expect(action(modal(page), "Add to this tab")).toBeDisabled();
});

test("a pin can expire independently and loading never renews its proof", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-06T02:00:00Z"));
  await start(page);
  await page.locator("[data-mode=isolated]").click();
  await add(page, "Pilot");
  await page.clock.setFixedTime(new Date("2026-12-06T23:00:00Z"));
  await page.locator("#reset").click();
  await page.locator("[data-mode=isolated]").click();
  await page.clock.setFixedTime(new Date("2026-12-07T01:00:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const plan = pin(page, "Pilot");
  await expect(plan).toContainText("2 expired observations");
  await expect(plan).toContainText("At pin · Eligible for owner review");
  await expect(page.locator("#headline")).toContainText("Eligible");
  await action(plan, "Load").click();
  await action(modal(page), "Replace current case").click();
  await expect(page.locator("#headline")).toContainText("Hold");
  await expect(page.locator("#observations")).toContainText("expired");
});

test("invalid saved data cannot overwrite the current release or block in-memory pins", async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, "not JSON"), key);
  await start(page);
  await expect(page.locator("#workbench")).toContainText("could not be validated");
  await add(page, "<b>Local</b>");
  await expect(page.locator("#workbench article b")).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe("not JSON");
  await action(page, "Remove invalid data").click();
  await action(modal(page), "Remove saved copies").click();
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  await expect(page.locator("#loss")).toHaveText("120,000");
  await expect(page.locator("#workbench article")).toHaveCount(1);
});
