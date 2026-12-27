// Regenerate only the public built-in exercise. Use a clean, temporary browser
// context and a loopback server on an OS-assigned port. No user data is read.
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";

const fixed = new Date("2026-12-26T00:00:00Z");
const pdf = { printBackground: true, preferCSSPageSize: true };

async function preview(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1512, height: 1040 }, reducedMotion: "reduce", timezoneId: "UTC" });
  await page.clock.setFixedTime(fixed);
  await page.goto(url);
  const click = selector => page.locator(selector).click();
  const view = async name => {
    await click('.room-nav [href="#' + name + '"]');
    await page.locator("#" + name).waitFor();
  };
  async function capture(id, height = 1040) {
    await page.setViewportSize({ width: 1512, height });
    await page.mouse.move(0, 0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: "assets/" + id + "-preview.png", animations: "disabled" });
  }
  async function print(name, pages) {
    const doc = await page.pdf({ ...pdf, path: "examples/" + name + ".pdf" });
    assert.equal(doc.toString("latin1").match(/\/Type\s*\/Page\b/g)?.length, pages, name);
    await page.keyboard.press("Escape");
  }
  await page.locator("#rpOutlook strong").waitFor();
  assert.equal(await page.locator("#sourceBadge").textContent(), "Synthetic exercise");
  await capture("command");
  await click("#presentPortfolio");
  await print("portfolio-brief", 1);
  await click("#presentMeeting");
  await print("decision-meeting", 5);
  await view("reviews");
  await click("#rpProtect");
  await click('[data-slots="3"][data-budget="12"]');
  assert.equal(await page.locator(".rp-event").count(), 5);
  await capture("reviews", 1170);
  await click("#presentMeeting");
  await print("review-meeting", 4);
  await view("reserve");
  await capture("reserve");
  await view("stages");
  await click("#showBase");
  await click("#rsIsolate");
  await click("#rsNext");
  await capture("stages");
  await view("canary");
  await click("#cmFirst");
  await capture("canary");
  await view("incident");
  await capture("incident");
  await page.close();
  console.log("Captured six views, two slide decks and the portfolio brief.");
}

async function tour(browser, url) {
  const dir = await mkdtemp(join(tmpdir(), "aegis-tour-"));
  const size = { width: 1536, height: 1080 };
  const context = await browser.newContext({ viewport: size, recordVideo: { dir, size }, timezoneId: "UTC" });
  try {
    const p = await context.newPage();
    const clip = p.video();
    await p.clock.setFixedTime(fixed);
    await p.goto(url);
    await p.locator("#rpOutlook strong").waitFor();
    assert.equal(await p.locator("#sourceBadge").textContent(), "Synthetic exercise");
    await p.addStyleTag({ content: `
      #tour { position: fixed; inset: auto 0 0; display: flex; align-items: center; gap: 38px;
        color: white; background: #071324; border-top: 1px solid #355167; padding: 22px 48px;
        z-index: 1000; box-shadow: 0 -20px 60px #05101c70; height: 115px; pointer-events: none; }
      #tour b { color: #83f4cb; font: 610 17px/1.6 ui-monospace,monospace; width: 225px;
        letter-spacing: .05em; white-space: pre-line; flex-shrink: 0; border-right: 1px solid #456878; }
      #tour span { font: 560 26px/1.35 system-ui; letter-spacing: -.015em; text-wrap: balance; }
      #tour i { position: absolute; inset: -2px auto auto 0; height: 4px; background: #5aefc2; transition: width .45s; }
      .tour-focus { outline: 3px solid #88f3ce !important; outline-offset: 4px; }
      #meeting { margin-top: 7vh; }
    ` });
    const click = selector => p.locator(selector).click();
    async function scene(section, caption, target, progress, duration = 4900) {
      await p.evaluate(({ section, caption, target, progress }) => {
        document.querySelector(".tour-focus")?.classList.remove("tour-focus");
        if (target) document.querySelector(target).classList.add("tour-focus");
        const note = document.getElementById("tour") ?? document.createElement("div");
        if (!note.id) {
          note.id = "tour";
          note.append(document.createElement("b"), document.createElement("span"), document.createElement("i"));
        }
        (document.querySelector("dialog[open]") ?? document.body).append(note);
        note.children[0].textContent = "AEGIS HORIZON 8.0\\n" + section;
        note.children[1].textContent = caption;
        note.children[2].style.width = progress + "%";
      }, { section, caption, target, progress });
      await p.waitForTimeout(duration);
    }
    await scene("01 / THE ASK", "Six services. Eight engineer-days. Can five owner reviews fit before the evidence expires?", "#rpOutlook", 7);
    await click("#rpOutlook");
    await p.locator(".rp-count").waitFor();
    await scene("02 / THE TRADE", "Five reviews fit. The catch is 175,000 more modeled failures across separate fault scenarios.", ".rp-trade", 15, 5600);
    await click("#rpProtect");
    await scene("03 / THE LIMIT", "Keep the working plan’s ceiling of 180,000. Now only three reviews fit.", "#rpMaxFailures", 24);
    await p.locator(".rp-analysis").evaluate(node => node.scrollIntoView({ behavior: "smooth", block: "center" }));
    await p.waitForTimeout(700);
    await scene("04 / CAPACITY", "Each cell shows how many reviews fit. Choose the engineering budget and the number of slots together.", ".rp-matrix", 32, 5500);
    const four = '[data-slots="2"][data-budget="10"]';
    await click(four);
    await scene("05 / TWO SLOTS", "Ten days buy a fourth review. With two slots and two reviews in parallel, the window is full.", four, 40);
    const five = '[data-slots="3"][data-budget="12"]';
    await click(five);
    await scene("06 / THREE SLOTS", "A third slot and twelve days make room for five reviews under the ceiling.", five, 48);
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await p.waitForTimeout(700);
    await scene("07 / THE PLAN", "The candidate isolates three rollout cohorts. Modeled failures fall from 180,000 to 70,000.", ".rp-trade", 57);
    await click("#presentMeeting");
    await scene("08 / THE MEETING", "Present the selected plan. These slots assume the proposed work is complete before the meeting starts.", null, 65);
    await p.keyboard.press("ArrowRight");
    await scene("09 / THE COST", "Show leadership what each additional review costs with and without the failure ceiling.", null, 73);
    await p.keyboard.press("ArrowRight");
    await scene("10 / THE CUTOFF", "The latest start is 21:29 UTC. One minute later, the last review would close at evidence expiry.", null, 82, 5500);
    await p.keyboard.press("ArrowRight");
    await scene("11 / THE HOLD", "Mobile orders still needs fresh evidence. Additional funding alone cannot clear that hold.", null, 91);
    await p.keyboard.press("Escape");
    await scene("12 / HANDOFF", "Save the agenda or a private calendar. No invitations are sent. The owner still decides.", ".rp-exports", 100, 5300);
    await context.close();
    const target = join(dir, "tour.mp4");
    await promisify(execFile)("ffmpeg", ["-loglevel", "error", "-i", await clip.path(), "-an",
      "-c:v", "libx264", "-threads", "3", "-crf", "19", "-pix_fmt", "yuv420p", "-movflags", "+faststart", target]);
    await copyFile(target, "examples/command-tour.mp4");
    console.log("Recorded the captioned walkthrough.");
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
  }
}

const server = spawn("python3", ["tools/serve.py", "0"], { stdio: ["ignore", "pipe", "ignore"] });
let browser;
try {
  const [line] = await Promise.race([once(server.stdout, "data"), once(server, "exit").then(() => {
    throw new Error("Could not start local preview.");
  })]);
  const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(url, "Expected a loopback preview URL");
  browser = await chromium.launch();
  await preview(browser, url);
  if (process.argv.includes("--tour")) await tour(browser, url);
} finally {
  await browser?.close();
  server.kill();
}
