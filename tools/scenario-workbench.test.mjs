import { test } from "node:test";
import assert from "node:assert/strict";
import { createScenario, evaluateScenario, withMode } from "../src/release-model.js";
import { comparePlan, comparisonFile, readComparisons } from "../src/scenario-workbench.js";

const time = "2026-12-06T02:00:00.000Z";
const later = "2026-12-07T01:00:00.000Z";
const pin = (name = "Pilot", scenario = createScenario("isolated", time)) => ({ name, pinnedAt: time, scenario });

test("unsigned bundles retain complete immutable inputs for independent replay", () => {
  const plans = ["isolated", "shared", "full", "defer"].map(mode => pin(mode, createScenario(mode, time)));
  const file = comparisonFile(plans);
  const result = readComparisons(JSON.parse(JSON.stringify(file)), later);
  assert.deepEqual(result, plans);
  assert.deepEqual(Object.keys(file.plans[0]).sort(), ["name", "pinnedAt", "scenario"]);
  const copy = readComparisons(file, time);
  copy[0].scenario.evidence[0].value = 99;
  assert.equal(plans[0].scenario.evidence[0].value, 5);
});

test("current, pin-time and present replay remain separate at the exact expiry boundary", () => {
  const saved = pin();
  const current = createScenario("shared", later);
  const { then, live, maxDelta, proof, changes } = comparePlan(saved, current, evaluateScenario(current, later));
  assert.equal(then.status, "eligible");
  assert.equal(live.status, "hold");
  assert.deepEqual(proof.map(row => row.slice(1, 3)), [["current", "expired"], ["current", "expired"]]);
  assert.equal(maxDelta, -105000);
  assert.deepEqual(changes.find(row => row[0] === "Option"), ["Option", "Shared service", "Isolated rollout"]);
  assert.equal(saved.scenario.evidence[0].expiresAt, later);
});

test("do not imply benefits between different services, builds, environments or exercise types", () => {
  const scenario = createScenario("shared", time);
  for (const overrides of [{ service: "Accounts" }, { build: "v2" }, { environment: "test" }, { synthetic: false }]) {
    const current = { ...scenario, ...overrides };
    const result = comparePlan(pin(), current, evaluateScenario(current, time));
    assert.equal(result.comparable, false);
    assert.equal(result.maxDelta, null);
    assert.ok(result.changes.length);
  }
});

test("show bounds for uncertain overlap, compare maxima and preserve zero for deferral", () => {
  const current = createScenario("isolated", time);
  const s = { ...withMode(current, "shared"), overlapPct: null };
  const result = evaluateScenario(current, time);
  const comparison = comparePlan(pin("Uncertain", s), current, result);
  assert.deepEqual([comparison.live.impactMin, comparison.live.impact, comparison.maxDelta], [105000, 120000, 105000]);
  assert.deepEqual(comparison.changes.find(row => row[0] === "Overlap"), ["Overlap", "0%", "Unknown"]);
  const deferred = comparePlan(pin("Wait", withMode(current, "defer")), current, result);
  assert.equal(deferred.live.status, "defer");
  assert.equal(deferred.maxDelta, -15000);
});

test("diffs match records by identity and include equal-count changes and source changes", () => {
  const saved = pin();
  const current = structuredClone(saved.scenario);
  current.evidence.reverse();
  current.dependencies.reverse();
  const compare = () => comparePlan(saved, current, evaluateScenario(current, time)).changes;
  assert.deepEqual(compare(), []);
  current.policy.allocationPct = 5;
  current.sources.traffic = "Traffic log";
  current.evidence[0].digest = "f".repeat(64);
  current.dependencies[1].fallbackPct = 10;
  const names = compare().map(row => row[0]);
  assert.deepEqual(names, ["Policy · Allocation", "Sources · Traffic", "Returning sessions → Session service · Fallback",
    "Evidence · fixture-recovery · Digest"]);
});

test("reject the entire file on wrong model, data shape, timing, scope pack, extra fields or invalid proof", () => {
  for (const damage of [
    file => file.kind = "signed-review",
    file => file.version = 2,
    file => file.model = "unrecognized",
    file => file.signature = "self-reported",
    file => file.plans[1].saved = true,
    file => file.plans[1].verdict = "eligible",
    file => file.plans[1].pinnedAt = "2026-12-06",
    file => file.plans[1].pinnedAt = later,
    file => file.plans[1].pinnedAt = "2026-12-05T00:00:00Z",
    file => file.plans[1].scenario.kind = "service",
    file => file.plans[1].scenario.sources.extra = "unrecognized",
    file => file.plans[1].scenario.synthetic = "true",
    file => file.plans[1].scenario.evidence[0].digest = "bad digest",
    file => file.plans[1].scenario.evidence[0].status = "current",
    file => file.plans[1].scenario.rpm = 0,
    file => file.plans[1].scenario = null
  ]) {
    const file = comparisonFile([pin(), pin("Another")]);
    damage(file);
    assert.throws(() => readComparisons(file, time), Error, String(damage));
  }
});

test("bound list size and reject ambiguous names", () => {
  const read = plans => readComparisons(comparisonFile(plans), time);
  assert.throws(() => read([]), /between 1 and 6/);
  assert.equal(read(Array.from({ length: 6 }, (_, i) => pin(String(i)))).length, 6);
  assert.throws(() => read(Array.from({ length: 7 }, (_, i) => pin(String(i)))), /between 1 and 6/);
  assert.throws(() => read([pin("Mini"), pin("MINI")]), /already exists/);
  for (const name of ["", " Mini", "   ", "a".repeat(49), "hidden\u202e", "tab\tname", "\u200b"]) {
    assert.throws(() => read([pin(name)]), /visible characters/);
  }
});
