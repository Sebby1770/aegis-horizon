import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createFleet, fleetFile } from "../src/fleet-model.js";
import { createScenario, evaluateScenario, MODEL_VERSION } from "../src/release-model.js";

const time = "2026-12-17T00:00:00.000Z";
const replay = ["--exercise", "--as-of", time];
const sample = "examples/fleet.json";
const root = fileURLToPath(new URL("../", import.meta.url));

function run(code, args, input) {
  const child = spawnSync(process.execPath, ["tools/check-releases.mjs", ...args], {
    cwd: root, input, encoding: "utf8", timeout: 8000
  });
  assert.ifError(child.error);
  assert.equal(child.status, code, child.stderr);
  if (code === 2) {
    assert.equal(child.stdout, "");
    return child.stderr;
  }
  assert.equal(child.stderr, "");
  return child.stdout;
}

function invalid(kind, args, input) {
  const error = run(2, args, input);
  assert.equal(JSON.parse(error).error, kind);
  assert.doesNotMatch(error, /PRIVATE|\u001b|\n +at /);
}

test("the portable fleet matches the command center and its deterministic CLI projection", () => {
  const scenarios = createFleet(time);
  const file = readFileSync(root + sample, "utf8");
  assert.deepEqual(JSON.parse(file), fleetFile(scenarios));
  const output = run(1, [...replay, sample]);
  assert.equal(output, run(1, ["-", ...replay], file));
  const { counts, results, asOf, exercise, model, advisoryOnly } = JSON.parse(output);
  assert.equal(asOf, time);
  assert.equal(exercise, true);
  assert.equal(advisoryOnly, true);
  assert.equal(model, MODEL_VERSION);
  assert.deepEqual(counts, { eligible: 3, hold: 3, defer: 0 });
  for (const [index, scenario] of scenarios.entries()) {
    const { status, impactMin, impact, cap } = evaluateScenario(scenario, time);
    const { flags, ...row } = results[index];
    assert.deepEqual(row, { index: index + 1, status, impactMin, impact, cap });
    if (status === "eligible") assert.deepEqual(flags, []);
  }
  assert.deepEqual(results[5].flags, ["scope_evidence", "recovery_evidence"]);
  const human = run(1, [...replay, "--human", sample]);
  assert.match(human, /#1 HOLD · 120,000 modeled failures · 45,000 limit · over limit/);
  assert.match(human, /Advisory only/);
  assert.doesNotMatch(human, /Global Sign-in|Mobile orders|Identity SRE/);
});

test("only an all-eligible set returns zero, with deferral and uncertainty preserved", () => {
  const selected = createFleet(time).filter(s => evaluateScenario(s, time).status === "eligible");
  const output = run(0, ["-", ...replay], JSON.stringify(fleetFile(selected)));
  assert.equal(JSON.parse(output).counts.eligible, selected.length);
  const deferred = { ...createScenario("defer", time), build: "later" };
  const uncertain = { ...createScenario("shared", time), overlapPct: null };
  const reviewed = run(1, ["-", ...replay], JSON.stringify(fleetFile([deferred, uncertain])));
  const { results } = JSON.parse(reviewed);
  assert.equal(results[0].status, "defer");
  assert.deepEqual(results[0].flags, ["deferred"]);
  assert.deepEqual(results[1], {
    index: 2, status: "hold", cap: 45000, impactMin: 105000, impact: 120000, flags: ["over_limit", "unknown_overlap"]
  });
  const stale = run(1, ["-", "--exercise", "--as-of", "2026-12-19T00:00:00Z"], JSON.stringify(selected[0]));
  assert.ok(JSON.parse(stale).results[0].flags.includes("stale_window"));
});

test("operational inputs always use the current clock and never echo untrusted fields", () => {
  const privateName = "PRIVATE }{\\\"\n\u001b[33m";
  const start = Date.now();
  const scenario = createScenario("isolated", new Date(start).toISOString());
  scenario.synthetic = false;
  scenario.owner = privateName;
  scenario.evidence = scenario.evidence.map(row => ({
    ...row, synthetic: false, reviewer: privateName, source: privateName, digest: "b".repeat(64)
  }));
  const input = JSON.stringify(scenario);
  const output = run(0, ["-"], input);
  assert.doesNotMatch(output, /PRIVATE|Identity|bbbbbb|auth-241/);
  const report = JSON.parse(output);
  assert.equal(report.exercise, false);
  assert.ok(Date.parse(report.asOf) >= start && Date.parse(report.asOf) <= Date.now());
  invalid("origin", ["-", ...replay], input);
  invalid("clock", ["-", "--as-of", time], input);
  invalid("origin", ["-", "--exercise"], input);
  invalid("origin", [sample]);
});

test("invalid flags, schemas, origins and input failures yield only sanitized errors", () => {
  invalid("arguments", []);
  invalid("arguments", ["--PRIVATE", sample]);
  invalid("arguments", [sample, sample]);
  invalid("arguments", ["--exercise", "--exercise", sample]);
  invalid("clock", [sample, "--exercise", "--as-of", "2026-02-30T00:00:00Z"]);
  invalid("input", ["PRIVATE-missing.json"]);
  invalid("input", ["examples"]);
  invalid("schema", ["-", ...replay], JSON.stringify({ ...createScenario("isolated", time), PRIVATE: true }));
  invalid("schema", ["-", ...replay], JSON.stringify({ ...fleetFile(createFleet(time)), model: "PRIVATE" }));
  invalid("schema", ["-", ...replay], JSON.stringify({ ...createScenario("isolated", time), evidence: [null] }));
  invalid("origin", ["-", ...replay], JSON.stringify({
    ...fleetFile(createFleet(time)), scenarios: [createScenario("shared", time), { synthetic: false }]
  }));
  assert.doesNotMatch(run(2, ["--human", "PRIVATE-missing.json"]), /PRIVATE/);
});

test("invalid UTF-8, ambiguous JSON and oversized streams are rejected", () => {
  const raw = JSON.stringify(createScenario("isolated", time));
  invalid("json", ["-", ...replay], Buffer.from([0xc0, 0xaf]));
  invalid("json", ["-", ...replay], raw + "PRIVATE");
  invalid("json", ["-", ...replay], raw.replace('{"version"', '{"\\u0076ersion":9,"version"'));
  invalid("json", ["-", ...replay], raw.replace('"spent":', '"spent":100,"spent":'));
  invalid("size", ["-", ...replay], raw.padEnd(2_000_001));
  run(0, ["-", ...replay], raw.padEnd(2_000_000));
});
