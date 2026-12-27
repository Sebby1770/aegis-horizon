import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fleetFile, planFleet } from "../src/fleet-model.js";
import { createScenario, MODEL_VERSION } from "../src/release-model.js";
import { sessionFile } from "../src/strategy.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const sample = "examples/fleet.json";
const raw = readFileSync(root + sample, "utf8");
const { scenarios } = JSON.parse(raw);
const time = scenarios[0].window.end;
const clock = ["--exercise", "--as-of", time];
const five = ["--minimum-reviews", "5"];
const limit = ["--max-failures", "180000"];

function run(status, args, input) {
  const proc = spawnSync(process.execPath, ["tools/plan-reviews.mjs", ...args], {
    cwd: root, input, encoding: "utf8", timeout: 10000
  });
  assert.ifError(proc.error);
  assert.equal(proc.status, status, proc.stderr || proc.stdout);
  assert.equal(status === 2 ? proc.stdout : proc.stderr, "");
  const output = status === 2 ? proc.stderr : proc.stdout;
  assert.doesNotMatch(output, /PRIVATE|Global Sign-in|Checkout API|Identity SRE|production|auth-241|Ledger API|fixture-|\u001b|\n +at /);
  return args.includes("--human") || args.includes("--help") ? output : JSON.parse(output);
}

test("a file and stdin reproduce the same anonymized UTC schedule including actions and exclusions", () => {
  const r = run(0, [sample, ...clock, ...five]);
  assert.deepEqual(run(0, ["-", ...clock, ...five], raw), r);
  assert.equal(r.model, MODEL_VERSION);
  assert.equal(r.advisoryOnly, true);
  assert.equal(r.goalMet, true);
  assert.equal(r.minimumDays, 8);
  assert.equal(r.additionalDays, 0);
  assert.deepEqual(r.baseline, { objective: "limits", days: 8, issues: [], used: 8, impact: 180000,
    eligible: 3, within: 6, scheduled: 3, slots: 2 });
  assert.deepEqual(r.daysByReviews, [6, 6, 6, 6, 6, 8, null]);
  assert.deepEqual(r.reviewsBySlots, [2, 4, 5]);
  assert.deepEqual(r.best.windows.map(row => row.releases), [[1, 3], [2, 4], [5]]);
  assert.equal(r.best.windows[0].start, "2026-12-17T00:15:00.000Z");
  assert.equal(r.best.windows[2].end, "2026-12-17T01:45:00.000Z");
  assert.equal(r.best.latestStart, "2026-12-17T21:29:00.000Z");
  assert.deepEqual(r.best.excluded, [{ index: 6, status: "hold" }]);
  assert.deepEqual(r.best.changes, [1, 3].map(index => ({ index, option: "isolate", days: 4 })));
  assert.equal(r.best.impact, 355000);
  const human = run(0, [sample, ...clock, ...five, "--human"]);
  assert.match(human, /5 scheduled/);
  assert.match(human, /#1, #3/);
  assert.match(human, /Advisory only/);
});

test("a failure ceiling changes the price of five reviews without changing the reference plan", () => {
  for (const [days, count, impact] of [[8, 3, 180000], [10, 4, 95000], [12, 5, 70000]]) {
    const r = run(count === 5 ? 0 : 1, [sample, ...clock, ...limit, ...five, "--days", String(days)]);
    assert.equal(r.baseline.impact, 180000);
    assert.equal(r.best.scheduled, count);
    assert.equal(r.best.impact, impact);
    assert.deepEqual(r.daysByReviews, [8, 8, 8, 8, 10, 12, null]);
    assert.equal(r.additionalDays, 12 - days);
  }
  const low = run(1, [sample, ...clock, "--days", "0"]);
  assert.equal(low.best, null);
  assert.equal(low.additionalDays, 6);
  const impossible = run(1, [sample, ...clock, "--days", "72", "--max-failures", "0"]);
  assert.ok(impossible.floorImpact > 0);
  assert.equal(impossible.maximumReviews, null);
  assert.equal(impossible.additionalDays, null);
  assert.equal(impossible.best, null);
});

test("one extra slot can recover a missed target at the same budget", () => {
  const args = [sample, ...clock, ...five, "--slots", "2"];
  const r = run(1, args);
  assert.equal(r.maximumReviews, 4);
  assert.equal(r.minimumDays, null);
  assert.deepEqual(r.oneMoreSlot, { scheduled: 5, minimumDays: 8 });
  assert.match(run(1, [...args, "--human"]), /one more slot · 8 engineer-days/);
  assert.equal(run(0, [sample, ...clock, "--slots", "12"]).oneMoreSlot, null);
});

test("a minute of delay changes the result at expiry even while the original checks pass", () => {
  const early = run(0, [sample, ...clock, "--delay", "1349", "--minutes", "30"]);
  assert.equal(early.best.scheduled, 2);
  assert.equal(early.best.latestStart, early.window.start);
  assert.equal(early.best.windows[0].end, "2026-12-17T22:59:00.000Z");
  const late = run(1, [sample, ...clock, "--delay", "1350", "--minutes", "30"]);
  assert.equal(late.best.eligible, 4);
  assert.equal(late.maximumReviews, 0);
  assert.equal(late.best.latestStart, null);
  assert.equal(late.additionalDays, null);
  assert.deepEqual(late.best.windows, []);
  assert.equal(late.best.excluded.filter(row => row.status === "expires").length, 4);
  const rounded = run(0, [sample, "--exercise", "--as-of", "2026-12-17T01:00:01+01:00", "--delay", "0",
    "--slots", "1", "--parallel", "1", "--minutes", "5"]);
  assert.equal(rounded.window.start, "2026-12-17T00:01:00.000Z");
  assert.equal(rounded.window.end, "2026-12-17T00:06:00.000Z");
  assert.equal(rounded.best.scheduled, 1);
  assert.equal(rounded.best.excluded.filter(row => row.status === "capacity").length, 3);
});

test("locks, a fixed custom baseline and an explicit opt-out distinguish funding from feasibility", () => {
  const a = { days: 8, locked: [0], objective: "limits" };
  const b = { days: 12, locked: [1], objective: "custom",
    actions: ["isolate", "current", "isolate", "current", "isolate", "current"] };
  const input = JSON.stringify(sessionFile(planFleet(scenarios, time, a), a, b));
  const strict = run(1, ["-", ...clock], input);
  assert.deepEqual(strict.blocked, [1]);
  assert.equal(strict.maximumReviews, null);
  assert.equal(strict.floorImpact, null);
  const relaxed = run(0, ["-", ...clock, "--allow-over-limit", "--days", "0"], input);
  assert.equal(relaxed.requireLimits, false);
  assert.equal(relaxed.best.used, 0);
  assert.equal(relaxed.best.within, 4);
  assert.equal(relaxed.best.scheduled, 3);
  const comparison = run(1, ["-", ...clock, "--plan-b", "--days", "6", ...five], input);
  assert.equal(comparison.source, "comparison");
  assert.deepEqual(comparison.locked, [2]);
  assert.equal(comparison.baseline.used, 12);
  assert.deepEqual(comparison.baseline.issues, ["over budget"]);
  assert.equal(comparison.baseline.impact, 70000);
  assert.equal(comparison.best.scheduled, 4);
  assert.equal(comparison.additionalDays, 2);
});

test("legacy sessions keep the selected budget and locks and never apply a stress ceiling implicitly", () => {
  const a = { days: 6, objective: "limits", locked: [5] };
  const b = { days: 10, objective: "review", locked: [1] };
  const plan = planFleet(scenarios, time, a);
  const legacy = sessionFile(plan, a, b);
  const stress = sessionFile(plan, a, b, { traffic: 3000, recovery: 500 }, { eligible: 6, within: 6, impact: 0 });
  assert.equal(legacy.version, 1);
  assert.equal(stress.version, 3);
  const r = run(1, ["-", ...clock, ...five], JSON.stringify(legacy));
  assert.equal(r.days, 6);
  assert.deepEqual(r.locked, [6]);
  assert.deepEqual(run(1, ["-", ...clock, ...five], JSON.stringify(stress)), r);
  const other = run(0, ["-", ...clock, ...five, "--plan-b"], JSON.stringify(stress));
  assert.equal(other.days, 10);
  assert.equal(other.maxFailures, null);
  assert.equal(other.best.scheduled, 5);
});

test("session review settings round-trip independently of stress and allow explicit overrides", () => {
  const a = { days: 8, objective: "limits", locked: [] };
  const review = { days: 10, slots: 3, parallel: 2, minutes: 45, delay: 60, requireLimits: false, maxFailures: 180000 };
  const saved = sessionFile(planFleet(scenarios, time, a), a, a,
    { traffic: 2000, recovery: 1000 }, { eligible: 3, within: 6, impact: 180000 }, review);
  assert.equal(saved.version, 4);
  const baseline = run(1, ["-", ...clock, ...five], JSON.stringify(saved));
  assert.equal(baseline.baseline.impact, 180000);
  assert.equal(baseline.days, 10);
  assert.equal(baseline.maxFailures, 180000);
  assert.equal(baseline.requireLimits, false);
  assert.equal(baseline.window.minutes, 45);
  assert.equal(baseline.window.start, "2026-12-17T01:00:00.000Z");
  assert.equal(baseline.additionalDays, 2);
  const override = run(0, ["-", ...clock, ...five, "--days", "8", "--require-limits",
    "--no-ceiling", "--delay", "0", "--minutes", "10"], JSON.stringify(saved));
  assert.equal(override.maxFailures, null);
  assert.equal(override.requireLimits, true);
  assert.equal(override.best.impact, 355000);
  assert.equal(override.window.end, "2026-12-17T00:30:00.000Z");
  saved.review.days = 73;
  assert.equal(run(2, ["-", ...clock], JSON.stringify(saved)).error, "schema");
});

test("an entirely deferred portfolio cannot satisfy a review target", () => {
  const input = JSON.stringify(fleetFile([{ ...scenarios[0], mode: "defer" }]));
  const deferred = run(1, ["-", ...clock], input);
  assert.equal(deferred.active, 0);
  assert.equal(deferred.goalMet, false);
  assert.deepEqual(deferred.best.excluded, [{ index: 1, status: "defer" }]);
});

test("operational data stays on the current clock and uses anonymous positions", () => {
  const start = Date.now();
  const s = createScenario("isolated", new Date(start).toISOString());
  s.synthetic = false;
  s.owner = "PRIVATE\u001b[0m";
  s.evidence = s.evidence.map(row => ({ ...row, synthetic: false, reviewer: s.owner, digest: "e".repeat(64) }));
  const input = JSON.stringify(fleetFile([s]));
  const r = run(0, ["-", "--days", "0"], input);
  assert.equal(r.exercise, false);
  assert.ok(Date.parse(r.asOf) >= start && Date.parse(r.asOf) <= Date.now());
  assert.equal(run(2, ["-", ...clock], input).error, "origin");
  assert.equal(run(2, ["-", "--as-of", time], input).error, "clock");
  assert.equal(run(2, [sample]).error, "origin");
});

test("invalid options and malformed input give no partial result or user-provided diagnostic", () => {
  for (const args of [["--minimum-reviews", "0"], ["--minimum-reviews", "7"], ["--days", "-1"], ["--days", "73"],
    ["--slots", "0"], ["--parallel", "5"], ["--minutes", "4"], ["--delay", "1441"], ["--plan-b"],
    ["--parallel", "1", "--parallel", "1"], ["--require-limits", "--allow-over-limit"],
    ["--no-ceiling", "--max-failures", "0"], ["--max-failures", "9007199254740992"], ["--PRIVATE"]]) {
    assert.equal(run(2, [sample, ...clock, ...args]).error, "arguments");
  }
  assert.match(run(0, ["--help"]), /--minimum-reviews/);
  assert.equal(run(2, ["-", ...clock], raw.replace('"spent":', '"\\u0073pent":1,"spent":')).error, "json");
  assert.equal(run(2, ["-", ...clock], raw.replace('"model": "3.0.0"', '"model": "PRIVATE"')).error, "schema");
  assert.match(run(2, ["PRIVATE.json", "--human"]), /Cannot read/);
});
