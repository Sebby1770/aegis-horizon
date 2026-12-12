import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const jsonFile = data => ({ name: "scenario.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });

async function start(page) {
  await page.goto("/review.html");
  await expect(page.locator("#loss")).toHaveText("120,000");
  await expect(page.locator("#limit")).toHaveText("45,000 limit");
}

async function sign(page) {
  await page.locator("#record").click();
  await page.locator("#decision [name=reviewer]").fill("Release lead");
  await page.locator("#decision [type=submit]").click();
  await expect(page.locator("#selected")).toContainText("Global Sign-in");
}

async function download(page, label) {
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: label, exact: true }).click();
  return JSON.parse(await readFile(await (await waiting).path(), "utf8"));
}

test("rehearses offline and resolves conflicting proof without losing its history", async ({ page, context }) => {
  await start(page);
  await context.setOffline(true);
  await page.locator("#capacity").fill("1");
  await page.locator("#capacity").press("Tab");
  await expect(page.locator("#constraint")).toContainText("Hold");
  await page.locator("[data-mode=isolated]").press("Enter");
  await expect(page.locator("#loss")).toHaveText("15,000");
  await expect(page.locator("#headline")).toContainText("Eligible");
  await page.locator("#duration").evaluate(el => {
    el.value = "30";
    el.dispatchEvent(new Event("input"));
  });
  await expect(page.locator("#thresholds")).toContainText("7.5%");
  await page.locator("#math").click();
  await expect(page.locator("#calculation")).toContainText("30,000 failed requests");
  await page.keyboard.press("Escape");
  await page.locator("#viewEvidence").press("Enter");
  await page.locator("[data-proof=expired]").click();
  await expect(page.locator("#headline")).toContainText("Hold");
  await expect(page.locator("#loss")).toHaveText("30,000");
  await page.locator("[data-proof=conflict]").click();
  await page.getByRole("button", { name: "Resolve recovery conflict" }).click();
  await page.locator("#resolve [name=reviewer]").fill("Exercise reviewer");
  await page.locator("#resolve textarea").fill("This build used the longer restore path.");
  await page.locator("#resolve [type=submit]").click();
  await expect(page.locator("#observations")).toContainText("superseded");
  await expect(page.locator("#headline")).toContainText("Eligible");
  await page.locator("#reset").click();
  await expect(page.locator("#loss")).toHaveText("120,000");
  await sign(page);
  await expect(page.locator("#selected")).toContainText("Hold");
});

test("verifies in a fresh profile, rejects tampering, restores and deletes a record", async ({ page, browser }) => {
  await start(page);
  await sign(page);
  const record = await download(page, "Signed JSON");
  const summary = await download(page, "Redacted summary");
  expect(JSON.stringify(summary)).not.toContain("Release lead");
  expect(summary.originalDigest).toBe(record.digest);
  await page.evaluate(() => { window.print = () => {}; });
  await page.getByRole("button", { name: "Print brief" }).click();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#paper")).toBeVisible();
  await expect(page.locator("#paper")).toContainText(record.digest);
  await expect(page.locator("main")).toBeHidden();
  const other = await browser.newPage({ viewport: page.viewportSize() });
  try {
    await other.goto(page.url());
    await other.locator("[data-open=verifyDialog]").click();
    const changed = structuredClone(record);
    changed.body.scenario.rpm = 1;
    await other.locator("#recordFile").setInputFiles(jsonFile(changed));
    await expect(other.locator("#verification")).toContainText("Verification failed");
    await expect(other.locator("#saveVerified")).toBeDisabled();
    await other.locator("#recordFile").setInputFiles(jsonFile(record));
    await expect(other.locator("#verification")).toContainText("Replay matched");
    await other.locator("#saveVerified").click();
    await expect(other.locator("#selected")).toContainText(record.digest);
    await other.reload();
    await other.locator("#history button").click();
    other.once("dialog", dialog => dialog.accept());
    await other.getByRole("button", { name: "Delete locally" }).click();
    await expect(other.locator("#history")).toContainText("No matching records");
    await other.reload();
    await expect(other.locator("#history")).toContainText("No matching records");
    await other.locator("[data-open=verifyDialog]").click();
    await other.locator("#recordFile").setInputFiles(jsonFile(record));
    await other.locator("#saveVerified").click();
    await expect(other.locator("#history tbody tr")).toHaveCount(1);
  } finally { await other.close(); }
});

test("preserves working data on cancellation, applies explicit imports and guards zero rollout", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-06T02:00:00Z"));
  await start(page);
  const open = page.locator(".actions [data-open=importDialog]");
  await open.click();
  await page.locator("#inputFile").setInputFiles(jsonFile({ version: 1, ignored: true }));
  await expect(page.locator("#applyImport")).toBeDisabled();
  await page.locator("#inputFile").setInputFiles("examples/service.json");
  await expect(page.locator("#preview")).toContainText("Account Search");
  await page.locator("#importDialog [data-close]").click();
  await expect(page.locator("#service")).toHaveText("Global Sign-in");
  await open.click();
  await page.locator("#inputFile").setInputFiles("examples/service.json");
  await page.locator("#applyImport").click();
  await expect(page.locator("#service")).toHaveText("Account Search");
  await page.getByRole("button", { name: "Model Defer", exact: true }).click();
  await expect(page.locator("#constraint")).toContainText("Choose a rollout");
  await page.locator("#edit").click();
  await page.locator('[name="rolloutPct"]').fill("0");
  await page.locator("#inputs [type=submit]").click();
  await expect(page.locator("[data-mode=shared]")).toBeDisabled();
  await expect(page.locator("#loss")).toHaveText("0");
});

test("separates signed revisions from pilot measurements and redacts exports", async ({ page }) => {
  await start(page);
  await sign(page);
  await page.getByRole("button", { name: "Open as revision" }).click();
  await page.locator("[data-mode=isolated]").click();
  await sign(page);
  await expect(page.locator("#selected")).toContainText("Revision of");
  await expect(page.locator("#history tbody tr")).toHaveCount(2);
  await page.locator('a[href="#pilot"]').click();
  await page.locator("#addTrial").click();
  for (const [k, v] of Object.entries({ team: "Confidential", actual: "50000", before: "100", after: "70" })) {
    await page.locator("#trial [name=" + k + "]").fill(v);
  }
  await page.locator("#trial [type=submit]").click();
  await expect(page.locator("#gates")).toContainText("Pause");
  const report = await download(page, "Export redacted results");
  expect(report.summary.reduction).toBe(30);
  expect(JSON.stringify(report)).not.toContain("Confidential");
  await page.getByRole("button", { name: "Run 10 exercises" }).click();
  await expect(page.locator("#historical")).toContainText("12,915");
  await expect(page.locator("#planning")).toContainText("1,616");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("previews a second policy and replays the signed original against the changed allocation", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-06T02:00:00Z"));
  await start(page);
  await sign(page);
  await page.locator("#groups summary").click();
  await expect(page.locator("#groups")).toContainText("Within limit");
  await page.getByRole("button", { name: "Open as revision" }).click();
  await page.locator(".actions [data-open=importDialog]").click();
  await page.locator("#inputFile").setInputFiles("examples/policy.json");
  await expect(page.locator("#preview")).toContainText("36,000");
  await expect(page.locator("#limit")).toHaveText("45,000 limit");
  await page.locator("#applyImport").click();
  await expect(page.locator("#limit")).toHaveText("36,000 limit");
  const exported = await download(page, "Export policy");
  expect(exported.policy.version).toBe("2");
  await page.locator('a[href="#portfolio"]').click();
  await page.locator("#history button").click();
  await expect(page.locator("#selected")).toContainText("36,000 limit");
  const original = await download(page, "Signed JSON");
  expect(original.body.assessment.cap).toBe(45000);
});

test("a stalled device store falls back to a verifiable key and warns the reviewer", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { value: { open: () => ({}) } });
  });
  await start(page);
  await sign(page);
  await expect(page.locator("#selected")).toContainText("signing key may change");
  const packet = await download(page, "Signed JSON");
  await page.locator("[data-open=verifyDialog]").click();
  await page.locator("#recordFile").setInputFiles(jsonFile(packet));
  await expect(page.locator("#verification")).toContainText("Replay matched");
  expect(await page.evaluate(() => localStorage.getItem("aegis-horizon-device-jwk-v1"))).toBeNull();
});

test("preserves the device identity and only removes a legacy key after successful migration", async ({ page }) => {
  await start(page);
  const x = await page.evaluate(async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const publicKey = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const privateKey = await crypto.subtle.exportKey("jwk", pair.privateKey);
    localStorage.setItem("aegis-horizon-device-jwk-v1", JSON.stringify({ publicKey, privateKey }));
    return publicKey.x;
  });
  await sign(page);
  expect((await download(page, "Signed JSON")).publicKey.x).toBe(x);
  const legacyRetained = await page.evaluate(() => localStorage.getItem("aegis-horizon-device-jwk-v1") !== null);
  if (await page.evaluate(() => /Macintosh.*Version\/(26\.5|27\.2).*Safari/.test(navigator.userAgent))) {
    await expect(page.locator("#selected")).toContainText("could not finish migrating");
    expect(legacyRetained).toBe(true);
  } else {
    expect(legacyRetained).toBe(false);
  }
  await page.reload();
  const key = await page.evaluate(async () => {
    const { ensureDeviceKeys, exportPublicJwk } = await import("/src/sign.js");
    const keys = await ensureDeviceKeys();
    return { x: (await exportPublicJwk(keys.publicKey)).x, extractable: keys.privateKey.extractable };
  });
  expect(key).toEqual({ x, extractable: false });
});

test("WebKit 26.5 compatibility mode skips the blocking key serialization path", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/26.5 Safari/605.1.15" });
    window.keyWrites = 0;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      window.keyWrites++;
      return put.apply(this, args);
    };
  });
  await start(page);
  await sign(page);
  await expect(page.locator("#selected")).toContainText("signing key may change");
  expect(await page.evaluate(() => window.keyWrites)).toBe(0);
});
