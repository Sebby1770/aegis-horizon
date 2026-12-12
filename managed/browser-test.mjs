/** Run with the managed virtualenv active and the repo's dev dependencies installed. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

const server = spawn("python3", ["-m", "managed.browser_fixture"], { stdio: ["pipe", "pipe", "inherit"] });
const stopped = once(server, "exit");
const stdout = createInterface({ input: server.stdout });
let browser;
try {
  const [line] = await Promise.race([
    once(stdout, "line"),
    stopped.then(() => [null])
  ]);
  if (!line) throw new Error("Could not start the managed review fixture.");
  const { origin, secret } = JSON.parse(line);
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  let authorized = false;
  let requestCount = 0;
  // Simulate a reverse proxy outside the page. Its secret never enters the DOM or browser storage.
  await page.route(origin + "/api/team**", async route => {
    requestCount++;
    if (!authorized) return route.continue();
    await route.continue({ headers: {
      ...route.request().headers(), "X-Aegis-Proxy-Secret": secret,
      "X-Aegis-User": "fixture-user", "X-Aegis-Team": "test-team"
    } });
  });
  await page.goto(origin + "/review.html");
  const open = page.getByRole("button", { name: "Team reviews" });
  const team = page.getByRole("dialog", { name: "Team reviews" });
  const status = team.getByRole("status");
  const connect = team.getByRole("button", { name: "Connect" });
  await open.click();
  await expect(team).toBeVisible();
  expect(requestCount).toBe(0);
  await connect.click();
  await expect(status).toContainText("authorized team member");
  authorized = true;
  await connect.click();
  await expect(team).toContainText("0 verified events");
  await expect(team.locator("[data-empty]")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.locator("#record").click();
  await page.locator("#decision [name=reviewer]").fill("Team reviewer");
  await page.locator("#decision [name=rationale]").fill("Review <sample> evidence.");
  await page.locator("#decision [type=submit]").click();
  await expect(page.locator("#recordDialog")).toBeHidden();
  await open.click();
  await connect.click();
  const publish = team.getByRole("button", { name: "Share this summary" });
  await expect(publish).toBeVisible();
  await expect(team.locator("[data-preview]")).toContainText("Review <sample> evidence.");
  await publish.click();
  await expect(team).toContainText("1 verified events");
  expect(await team.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await team.getByRole("button", { name: "Draft briefing" }).click();
  await expect(status).toContainText("AI-arranged briefing");
  await expect(team.locator("[data-draft]")).toContainText("[failedRequests, releaseLimit]");
  const pending = page.waitForEvent("download");
  await team.getByRole("button", { name: "Export signed history" }).click();
  const history = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  expect(history.events).toHaveLength(1);
  expect(history.events[0].signature).toBeTruthy();
  expect(Object.values(history.records)[0].synthetic).toBe(true);
  await team.getByRole("button", { name: "Preview Prometheus" }).click();
  await expect(page.locator("#importDialog")).toBeVisible();
  await expect(page.locator("#applyImport")).toBeEnabled();
  await page.locator("#applyImport").click();
  await expect(page.locator("#loss")).toHaveText("144,000");

  await open.click();
  await connect.click();
  await team.getByRole("button", { name: "Preview service catalog" }).click();
  await expect(page.locator("#preview")).toContainText("Account Search");
  await expect(page.locator("#preview")).toContainText("without reviewed evidence");
  await expect(page.locator("#service")).toHaveText("Global Sign-in");
  await page.locator("#applyImport").click();
  await expect(page.locator("#service")).toHaveText("Account Search");

  await open.click();
  await connect.click();
  page.once("dialog", d => d.accept());
  await team.getByRole("button", { name: "Delete summary" }).click();
  await expect(status).toContainText("Shared summary deleted");
  await expect(team).toContainText("2 verified events");
  await expect(team.locator("[data-select] option")).toHaveText("No shared decisions");
  expect(errors).toEqual([]);
  console.log("Managed browser checks passed: opt-in, access denial, publish, draft, export, Prometheus, catalog preview, deletion.");
} finally {
  server.stdin.end();
  await browser?.close();
  await stopped;
}
