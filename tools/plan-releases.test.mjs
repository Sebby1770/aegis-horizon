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
const goals = ["--minimum-eligible", "5", "--minimum-within", "6", "--max-failures", "180000"];

function run(code, args, input) {
  const child = spawnSync(process.execPath, ["tools/plan-releases.mjs", ...args], {
    cwd: root, input, encoding: "utf8", timeout: 10000
  });
  assert.ifError(child.error);
  assert.equal(child.status, code, child.stderr);
  assert.equal(code === 2 ? child.stdout : child.stderr, "");
  const text = code === 2 ? child.stderr : child.stdout;
  assert.doesNotMatch(text, /PRIVATE|Global Sign-in|Identity SRE|auth-241|\u001b|\n +at /);
  return args.includes("--human") || args.includes("--help") ? text : JSON.parse(text);
}

test("the fixture needs four additional days across all three policies", () => {
  const report = run(1, [sample, ...clock, "--days", "8", ...goals]);
  assert.deepEqual(report, run(1, ["-", ...clock], raw));
  assert.equal(report.model, MODEL_VERSION);
  assert.equal(report.advisoryOnly, true);
  assert.equal(report.withinBudget, false);
  assert.equal(report.additionalDays, 4);
  assert.equal(report.earliest.days, 12);
  assert.equal(report.earliest.impact, 70000);
  assert.deepEqual(report.earliest.changes, [1, 3, 5].map(index => ({ index, option: "isolate", days: 4 })));
  assert.deepEqual(report.strategies.map(row => [row.objective, row.impact, row.within, row.eligible]),
    [["limits", 180000, 6, 3], ["impact", 113000, 5, 3], ["review", 355000, 6, 5]]);
  const human = run(1, [sample, ...clock, "--human"]);
  assert.match(human, /First match · 12 engineer-days/);
  assert.match(human, /4 additional engineer-days/);
  assert.match(human, /Advisory only/);
});

test("matches at or below capacity pass, and impossible or stale goals have no match", () => {
  const report = run(0, [sample, ...clock, ...goals, "--days", "12"]);
  assert.equal(report.withinBudget, true);
  assert.equal(report.additionalDays, 0);
  const relaxed = run(0, [sample, ...clock, "--minimum-eligible", "0", "--minimum-within", "0",
    "--max-failures", String(Number.MAX_SAFE_INTEGER)]);
  assert.equal(relaxed.earliest.days, 0);
  assert.deepEqual(relaxed.earliest.changes, []);
  const later = new Date(Date.parse(time) + 2 * 86400000).toISOString();
  const stale = run(1, [sample, "--exercise", "--as-of", later, ...goals, "--days", "72"]);
  assert.equal(stale.earliest, null);
  assert.equal(stale.additionalDays, null);
  assert.ok(stale.strategies.every(row => row.eligible === 0));
});

test("uses the saved budget and locks, allows an alternative and respects a zero budget", () => {
  const settings = { days: 14, objective: "limits", locked: [0] };
  const comparison = { days: 12, objective: "impact", locked: [1] };
  const saved = sessionFile(planFleet(scenarios, time, settings), settings, comparison);
  const input = JSON.stringify(saved);
  const working = run(1, ["-", ...clock, ...goals], input);
  assert.deepEqual(working.locked, [1]);
  assert.equal(working.source, "working");
  assert.equal(working.days, 14);
  assert.equal(working.earliest, null);
  const alternative = run(0, ["-", ...clock, ...goals, "--plan-b"], input);
  assert.deepEqual(alternative.locked, [2]);
  assert.equal(alternative.source, "comparison");
  assert.equal(alternative.objective, "impact");
  assert.equal(alternative.days, 12);
  assert.ok(alternative.earliest.changes.every(change => change.index !== 2));
  const none = run(1, ["-", ...clock, ...goals, "--plan-b", "--days", "0"], input);
  assert.equal(none.days, 0);
  assert.equal(none.additionalDays, 12);
  assert.deepEqual(none.locked, [2]);
  saved.comparison.locked = [99];
  assert.equal(run(2, ["-", ...clock], JSON.stringify(saved)).error, "schema");
});

test("operational data uses the current clock and stays anonymous", () => {
  const start = Date.now();
  const s = createScenario("isolated", new Date(start).toISOString());
  s.synthetic = false;
  s.owner = "PRIVATE\u001b[0m";
  s.evidence = s.evidence.map(row => ({ ...row, synthetic: false, reviewer: s.owner, digest: "e".repeat(64) }));
  const input = JSON.stringify(fleetFile([s]));
  // Zero days keeps the measured 15-minute recovery target intact.
  const report = run(0, ["-", "--days", "0"], input);
  assert.equal(report.exercise, false);
  assert.ok(Date.parse(report.asOf) >= start && Date.parse(report.asOf) <= Date.now());
  assert.equal(run(2, ["-", ...clock], input).error, "origin");
  assert.equal(run(2, ["-", "--as-of", time], input).error, "clock");
  assert.equal(run(2, [sample]).error, "origin");
  assert.equal(run(2, [sample, ...clock, "--plan-b"]).error, "arguments");
});

test("rejects ambiguous flags and invalid data without publishing untrusted text", () => {
  for (const args of [["--days", "73"], ["--days", "-1"], ["--days", "1", "--days", "1"],
    ["--minimum-within", "7"], ["--max-failures", "1.5"], ["--max-failures", "9007199254740992"],
    ["--minimum-eligible"], ["--PRIVATE"]]) {
    assert.equal(run(2, [sample, ...clock, ...args]).error, "arguments");
  }
  assert.match(run(0, ["--help"]), /--plan-b/);
  const duplicate = raw.replace('"spent":', '"\\u0073pent":1,"spent":');
  assert.equal(run(2, ["-", ...clock], duplicate).error, "json");
  assert.equal(run(2, ["-", ...clock], Buffer.from([0xff])).error, "json");
  assert.equal(run(2, ["-", ...clock], raw.padEnd(2_000_001)).error, "size");
  assert.equal(run(2, ["-", ...clock], raw.replace('"model": "3.0.0"', '"model": "PRIVATE"')).error, "schema");
  assert.match(run(2, ["PRIVATE-missing.json", "--human"]), /Cannot read/);
});
