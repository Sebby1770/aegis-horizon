import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/studio.html");
  await expect(page.locator("#profileState")).toHaveText("Ready");
});

const controls = page => page.getByRole("link", { name: "Controls", exact: true }).click();

test("audiences see matching forecasts and a keyboard-accessible map description", async ({ page }) => {
  await expect(page.getByRole("link", { name: "Release review" })).toHaveAttribute("href", "./review.html");
  const details = page.getByText("Map details", { exact: true });
  await details.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#assetList li")).toHaveCount(6);
  await expect(page.locator("#assetList")).toContainText("Care Ledger · crown · 89%");
  await expect(page.locator("#pathList li")).toHaveCount(6);
  await expect(page.locator("#pathList")).toContainText("Patient ID ↔ Clinical Agent · consent");
  await controls(page);
  for (const lens of ["soc", "legal", "board"]) {
    await page.locator('[data-lens="' + lens + '"]').click();
    await expect(page.locator("#integrityStatus")).toHaveText("71%");
    await expect(page.locator("#decisionStatus")).toHaveText("29");
    await expect(page.locator("#horizonStrip strong")).toHaveText(["76%", "71%", "65%"]);
    await expect(page.locator("#continuityCanvas")).toHaveAttribute("aria-label", /30d 96%, 90d 91%, 180d 85%/);
  }
  await page.locator('[data-horizon="180"]').click();
  await expect(page.locator("#continuityStatus")).toHaveText("85%");
  await expect(page.locator("#integrityStatus")).toHaveText("65%");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

async function recordReview(page, disposition) {
  const launch = page.getByRole("button", { name: "Review Device attestation" });
  await launch.click();
  const form = page.locator("#proofForm");
  await expect(form.getByLabel("Evidence owner")).toBeFocused();
  await form.getByLabel("Evidence owner").fill("Operations");
  await form.getByLabel("Source reference").fill("R-12 <demo>");
  await form.getByLabel("Observed on").fill("2020-01-01");
  await form.getByLabel("Valid through").fill("2099-01-01");
  await form.getByLabel("Reviewed by").fill("Lee");
  await form.getByLabel("Disposition").selectOption(disposition);
  await form.getByLabel("Reason").fill("Reviewed test records");
  await form.getByRole("button", { name: "Record review" }).click();
  await expect(launch).toBeFocused();
}

test("evidence survives reload, exports and snapshots independently of controls", async ({ page }, info) => {
  await controls(page);
  await page.getByRole("checkbox", { name: "Signed system evidence" }).check();
  await expect(page.locator("#evidenceStatus")).toHaveText("0/4");
  await page.locator("#captureSnapshotButton").click();
  await expect(page.locator("#snapshotCount")).toHaveText("1");
  await recordReview(page, "Accepted");
  await expect(page.locator("#evidenceStatus")).toHaveText("1/4");
  await expect(page.locator("#evidenceList .evidence-row span")).toHaveText(["Missing", "Current", "Missing", "Missing"]);
  await page.locator("#saveProfileButton").click();
  await expect(page.locator("#profileState")).toHaveText("Saved");
  await page.reload();
  await expect(page.locator("#evidenceStatus")).toHaveText("1/4");
  await page.getByText("Policy packet", { exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.locator("#exportButton").click();
  const path = info.outputPath("evidence.json");
  await (await pending).saveAs(path);
  const packet = JSON.parse(await readFile(path, "utf8"));
  expect(packet.modelVersion).toBe("studio-3.0");
  expect(packet.evidenceReview[1].status).toBe("Current");
  expect(packet.evidenceReview[1].history[0]).toMatchObject({ scope: packet.code, reviewer: "Lee", source: "R-12 <demo>" });
  expect(packet.projections[1].continuity).toBe(packet.continuity);
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect(page.locator("#printProjection")).toContainText("90d " + packet.integrity + "% / " + packet.continuity + "%");
  await expect(page.locator("#printEvidenceList")).toContainText("Device attestation — Current · R-12 <demo>");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await controls(page);
  await page.locator("#captureSnapshotButton").click();
  await expect(page.locator("#snapshotCount")).toHaveText("2");
  await page.locator("#compareSnapshotsButton").click();
  await expect(page.locator("#compareResults")).toContainText("Current evidence at capture 0 1");
  await page.keyboard.press("Escape");
  await recordReview(page, "Conflict");
  await expect(page.locator("#evidenceStatus")).toHaveText("0/4");
  await page.getByRole("button", { name: "Review Device attestation" }).click();
  await expect(page.locator("#proofHistory li")).toHaveCount(2);
  await page.keyboard.press("Escape");
});

test("policy constraints block invalid plans and staging is separate from application", async ({ page }) => {
  await page.getByRole("button", { name: "Plan safeguards" }).click();
  const limits = page.locator("#planLimits");
  const result = page.locator("#planFeasibility");
  const apply = page.locator("#applyPlan");
  await expect(page.locator("#planChoices li")).toHaveCount(16);
  await page.locator('[data-plan-control="attestation"]').check();
  await limits.getByLabel("Available engineer-days").fill("2");
  await expect(result).toContainText("Needs 1 more engineer-day");
  await expect(apply).toBeDisabled();
  await limits.locator("summary").click();
  const signing = limits.locator('[data-policy="attestation"]');
  await signing.getByLabel("Mandatory").check();
  await expect(page.locator("#planSummary")).toHaveText("No feasible plan");
  await limits.getByLabel("Available engineer-days").fill("3");
  await signing.getByLabel("Current proof").selectOption("Device attestation");
  await expect(result).toContainText("needs current proof");
  await signing.getByLabel("Current proof").selectOption("");
  await signing.getByLabel("Requires").selectOption("approvals");
  await limits.locator('[data-policy="approvals"]').getByLabel("Requires").selectOption("attestation");
  await expect(result).toContainText("cycle");
  await expect(apply).toBeDisabled();
  await signing.getByLabel("Requires").selectOption("");
  await limits.locator("summary").click();
  await page.locator("#planSummary").click();
  await page.locator('#planChoices [data-stage="7"]').click();
  await expect(page.locator("#integrityStatus")).toHaveText("71%");
  await expect(page.locator('[data-plan-control="privacy"]')).not.toBeChecked();
  await apply.click();
  await expect(page.locator("#integrityStatus")).toHaveText("79%");
  await expect(page.locator("#evidenceStatus")).toHaveText("0/4");
});
