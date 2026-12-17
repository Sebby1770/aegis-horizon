import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/studio.html");
  await expect(page.locator("#profileState")).toHaveText("Ready");
});

test("a staged safeguard plan can be discarded or applied to the live twin", async ({ page }) => {
  const launch = page.getByRole("button", { name: "Plan safeguards" });
  const planner = page.getByRole("dialog", { name: "Safeguard planner" });
  const evidence = planner.getByRole("checkbox", { name: "Signed system evidence" });
  const privacy = planner.getByRole("checkbox", { name: "Privacy review boundary" });
  const apply = planner.getByRole("button", { name: "Apply to twin" });

  await launch.click();
  await expect(planner.locator("#planCsf tr")).toHaveCount(6);
  await expect(apply).toBeDisabled();
  await evidence.check();
  await privacy.uncheck();
  await expect(planner.getByRole("row", { name: "Integrity 71% 79% +8 pts" })).toBeVisible();
  await expect(planner.getByRole("row", { name: "Continuity 91% 84% -7 pts" })).toBeVisible();
  await expect(planner.getByRole("row", { name: "Coverage 78% 80% +2 pts" })).toBeVisible();
  await planner.getByRole("button", { name: "Discard" }).click();
  await expect(page.locator("#integrityStatus")).toHaveText("71%");
  await expect(launch).toBeFocused();

  await launch.click();
  await expect(evidence).not.toBeChecked();
  await expect(privacy).toBeChecked();
  await evidence.check();
  await privacy.uncheck();
  await apply.click();
  await expect(planner).toBeHidden();
  await expect(page.locator("#integrityStatus")).toHaveText("79%");
  await expect(page.locator("#continuityStatus")).toHaveText("84%");
  await expect(page.locator("#coverageScore")).toHaveText("80%");
  await expect(page.locator("#profileState")).toHaveText("Changed");
});

async function downloadFrom(page, button, path) {
  const pending = page.waitForEvent("download");
  await button.click();
  const download = await pending;
  await download.saveAs(path);
}

test("a signed policy packet verifies offline and an edited packet fails", async ({ page, context }, testInfo) => {
  await context.setOffline(true);
  await page.getByText("Policy packet", { exact: true }).click();
  const path = testInfo.outputPath("signed.json");
  await downloadFrom(page, page.getByRole("button", { name: "Sign policy packet" }), path);

  const verify = page.getByRole("button", { name: "Verify policy packet" });
  if (!(await verify.isVisible())) await page.getByText("Policy packet", { exact: true }).click();
  await verify.click();
  const file = page.getByLabel("Policy packet (.json)");
  const result = page.locator("#verifyPacketResult");
  await file.setInputFiles(path);
  await expect(result).toContainText("Signature verified");
  const extractable = await page.evaluate(async () => {
    const { ensureDeviceKeys } = await import("/src/sign.js");
    return (await ensureDeviceKeys()).privateKey.extractable;
  });
  expect(extractable).toBe(false);

  const packet = JSON.parse(await readFile(path, "utf8"));
  packet.profileName = "Edited after signing";
  await file.setInputFiles({
    name: "edited.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(packet))
  });
  await expect(result).toContainText("Verification failed");
});

test("a portfolio restores its named profile, current twin and snapshot after reload", async ({ page }, testInfo) => {
  await page.getByRole("link", { name: "Controls", exact: true }).click();
  await page.getByRole("button", { name: /Water Grid Municipal Water/ }).click();
  const title = await page.locator("#missionTitle").innerText();
  const profile = page.locator('#profileList li[data-profile="Water rehearsal"]');
  await page.getByLabel("Profile name").fill("Water rehearsal");
  await page.locator("#saveAsProfileButton").click();
  await expect(profile).toBeVisible();

  // The saved profile keeps its original safeguards. The backup also includes later unsaved edits.
  const evidence = page.getByRole("checkbox", { name: "Signed system evidence" });
  await evidence.check();
  await page.getByLabel("Snapshot name").fill("Water baseline");
  await page.locator("#captureSnapshotButton").click();
  const snapshot = page.locator("#snapshotList li").filter({ hasText: "Water baseline" });
  await expect(snapshot).toBeVisible();
  const path = testInfo.outputPath("portfolio.json");
  await downloadFrom(page, page.locator("#exportPortfolioButton"), path);

  await snapshot.getByRole("button", { name: "Del" }).click();
  page.once("dialog", dialog => dialog.accept());
  await profile.getByRole("button", { name: "Del" }).click();
  await expect(profile).toHaveCount(0);
  await expect(snapshot).toHaveCount(0);

  const chooser = page.waitForEvent("filechooser");
  await page.locator("#importPortfolioButton").click();
  await (await chooser).setFiles(path);
  await expect(page.locator("#profileState")).toHaveText("Imported");
  await page.reload();
  await page.getByRole("link", { name: "Controls", exact: true }).click();
  await expect(profile).toBeVisible();
  await expect(snapshot).toBeVisible();
  await expect(page.getByLabel("Profile name")).toHaveValue("Water rehearsal");
  await expect(page.locator("#missionTitle")).toHaveText(title);
  await expect(evidence).toBeChecked();
  await profile.getByRole("button", { name: "Load" }).click();
  await expect(evidence).not.toBeChecked();
});

test("two tabs capturing snapshots keep both baselines", async ({ page, context }) => {
  const other = await context.newPage();
  await other.goto("/studio.html");
  await expect(other.locator("#profileState")).toHaveText("Ready");
  const tabs = [page, other];
  await Promise.all(tabs.map(async (tab, index) => {
    await tab.getByRole("link", { name: "Controls", exact: true }).click();
    await tab.getByLabel("Snapshot name").fill(`Baseline ${index + 1}`);
  }));
  await Promise.all(tabs.map(tab => tab.locator("#captureSnapshotButton").click()));
  for (const tab of tabs) {
    await expect(tab.locator("#snapshotCount")).toHaveText("2");
    await expect(tab.locator("#snapshotList")).toContainText("Baseline 1");
    await expect(tab.locator("#snapshotList")).toContainText("Baseline 2");
  }
});
