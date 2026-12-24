import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const time = "2026-12-24T08:00:00.000Z";

async function openEditor(page, context) {
  await page.clock.setFixedTime(new Date(time));
  await page.goto("/");
  await page.locator("#editPortfolio").click();
  const editor = page.locator("#portfolioEditor");
  await expect(editor).toBeVisible();
  await context.setOffline(true);
  const click = name => editor.getByRole("button", { name, exact: true }).click();
  const fill = async fields => {
    for (const [key, value] of Object.entries(fields)) await editor.locator("#pe-" + key).fill(String(value));
  };
  return { editor, click, fill };
}

async function exportInputs(page) {
  await page.locator("#openExport").click();
  const saving = page.waitForEvent("download");
  await page.locator("#saveFleet").click();
  const file = await saving;
  return JSON.parse(await readFile(await file.path(), "utf8")).scenarios;
}

test("edit a working copy, preview scope changes and keep the original evidence intact", async ({ page, context }) => {
  const { editor, click, fill } = await openEditor(page, context);
  await click("Duplicate");
  await fill({ build: "auth-241" });
  await click("Review changes");
  await expect(editor.getByRole("alert")).toContainText("Duplicate release");
  await fill({ build: "auth-242" });
  await click("Move earlier");
  await click("Review changes");
  await expect(editor.locator(".pe-preview")).toContainText("auth-242");
  await expect(page.locator("#releaseCount")).toHaveText("6 releases");
  await click("Back to editing");
  await click("Remove");
  await expect(editor.getByRole("button", { name: "Review changes" })).toBeDisabled();
  await fill({ environment: "staging" });
  await click("Review changes");
  await expect(editor.locator(".pe-preview")).toContainText("2 observations excluded");
  await page.keyboard.press("Escape");
  await click("Keep editing");
  await click("Discard draft");
  await expect(editor).toBeHidden();
  await page.locator("#editPortfolio").click();
  await fill({ owner: "Identity team" });
  await click("Review changes");
  await click("Apply portfolio");
  const cases = await exportInputs(page);
  expect(cases).toHaveLength(6);
  expect(cases[0]).toMatchObject({ environment: "production", owner: "Identity team", build: "auth-241" });
  expect(cases[0].evidence).toHaveLength(2);
  expect(cases[0].dependencies).toHaveLength(3);
});

test("enter an operational case offline, fix invalid data and apply without inventing proof", async ({ page, context }) => {
  const { editor, click, fill } = await openEditor(page, context);
  await click("New operational portfolio");
  await expect(editor.locator("#pe-rpm")).toHaveValue("");
  await click("Review changes");
  await expect(editor.getByRole("alert")).toContainText("service");
  await fill({ service: "Billing", build: "invoice-3", environment: "production", owner: "Billing SRE",
    capacityDays: 4, rpm: 150, failurePct: 10, recoveryMin: 5, rolloutPct: 10, sharedPct: 0 });
  await editor.locator("#pe-mode").selectOption("isolated");
  await click("Budget");
  await fill({ "window-start": "2026-12-01T00:00", "window-end": "2026-12-24T07:00",
    "window-sloPct": 99.9, "window-requests": 1000000, "window-spent": 200, "policy-allocationPct": 10,
    "policy-owner": "Release team", "policy-version": "v3" });
  await click("Sources");
  await fill({ "sources-traffic": "December service report" });
  await click("Use traffic source for empty references");
  await click("Upstreams");
  await click("Add dependency");
  await fill({ "0-to": "Billing", "0-source": "Catalog", "0-fallbackPct": 0 });
  await editor.locator("#pe-0-required").selectOption("true");
  await editor.locator("#pe-0-shared").selectOption("false");
  await click("Review changes");
  await expect(editor.getByRole("alert")).toContainText("cycle");
  await fill({ "0-to": "Inventory" });
  await click("Review changes");
  await expect(editor.locator(".pe-preview")).toContainText("Hold the rollout");
  await expect(page.locator("#releaseCount")).toHaveText("6 releases");
  await click("Apply portfolio");
  await expect(editor).toBeHidden();
  await expect(page.locator("#releaseCount")).toHaveText("1 release");
  await expect(page.locator("#selectedRelease")).toContainText("Billing");
  const [s] = await exportInputs(page);
  expect(s).toMatchObject({ synthetic: false, service: "Billing", evidence: [], overlapPct: null,
    dependencies: [{ from: "Billing", to: "Inventory", required: true, shared: false }] });
  expect(Date.parse(s.window.end)).toBe(Date.parse("2026-12-24T07:00Z"));
  expect(await page.evaluate(() => Object.keys(localStorage))).toHaveLength(0);
});

test("the same build in staging and production stays distinct through review handoff", async ({ page }) => {
  await page.goto("/");
  await page.locator("#editPortfolio").click();
  const editor = page.locator("#portfolioEditor");
  const click = name => editor.getByRole("button", { name, exact: true }).click();
  await click("Duplicate");
  await editor.locator("#pe-build").fill("auth-241");
  await editor.locator("#pe-environment").fill("staging");
  await click("Review changes");
  for (const env of ["production", "staging"]) {
    await expect(editor.locator(".pe-preview")).toContainText("auth-241 · " + env);
  }
  await click("Apply portfolio");
  await expect(page.locator(".service-node").filter({ hasText: "staging" })).toHaveCount(1);
  await page.locator('.room-nav [href="#allocation"]').click();
  await page.getByRole("checkbox", { name: /Lock Global Sign-in .* staging/ }).check();
  await expect(page.getByRole("combobox", { name: /Action for Global Sign-in .* staging/ })).toBeDisabled();
  await expect(page.getByRole("combobox", { name: /Action for Global Sign-in .* production/ })).toBeEnabled();
  await page.locator('.room-nav [href="#sweep"]').click();
  for (const env of ["staging", "production"]) {
    const row = page.locator(".sw-line").filter({ hasText: "Global Sign-in" }).filter({ hasText: env });
    const popup = page.waitForEvent("popup");
    await row.getByRole("button", { name: "Review stressed Global Sign-in auth-241 " + env }).click();
    const review = await popup;
    await expect(review.locator("#build")).toHaveText("auth-241 · " + env);
    await review.close();
  }
});
