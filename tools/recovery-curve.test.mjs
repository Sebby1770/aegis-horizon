import assert from "node:assert/strict";
import test from "node:test";
import { createScenario, evaluateScenario } from "../src/release-model.js";
import { recoveryCurveData } from "../src/recovery-curve.js";

function curve(scenario) {
  return recoveryCurveData(scenario, evaluateScenario(scenario, scenario.window.end));
}

test("the shared plan crosses the limit at the last inclusive recovery minute", () => {
  const scenario = createScenario();
  const original = structuredClone(scenario);
  const data = curve(scenario);
  assert.deepEqual(scenario, original);
  assert.deepEqual([data.active.impact, data.other.impact], [120000, 15000]);
  assert.deepEqual([data.horizon, data.active.end, data.other.end], [30, 240000, 30000]);
  assert.equal(data.delta, -75000);
  assert.equal(data.limit, 5.625);
  assert.equal(curve({ ...scenario, recoveryMin: data.limit }).delta, 0);
  assert.equal(curve({ ...scenario, recoveryMin: 5.625001 }).delta, -1);
});

test("the isolated plan compares against shared exposure and expands its horizon at the limit", () => {
  const scenario = createScenario("isolated");
  const data = curve(scenario);
  assert.equal(data.other.mode, "shared");
  assert.equal(data.delta, 30000);
  assert.equal(data.limit, 45);
  const boundary = curve({ ...scenario, recoveryMin: data.limit });
  assert.ok(boundary.horizon >= 45);
  assert.equal(boundary.delta, 0);
  assert.equal(curve({ ...scenario, recoveryMin: 45.000001 }).delta, -1);
});

test("fractional limits round down to a valid time at six decimal places", () => {
  const scenario = { ...createScenario(), rpm: 70000 };
  const data = curve(scenario);
  assert.equal(data.limit, 8.035714);
  assert.equal(curve({ ...scenario, recoveryMin: data.limit }).delta, 0);
  assert.equal(curve({ ...scenario, recoveryMin: 8.035715 }).delta, -1);
  const roundedUp = { ...scenario, rpm: 130000 };
  assert.equal(curve(roundedUp).limit, 4.326923);
  const seventh = { ...scenario, rpm: 300000, failurePct: 35 };
  assert.equal(curve(seventh).limit, 1.071428);
});

test("unknown overlap preserves bounds for either series and uses the higher burn rate", () => {
  const scenario = { ...createScenario(), overlapPct: null };
  const { active, limit } = curve(scenario);
  assert.equal(limit, 5.625);
  assert.deepEqual([active.impactMin, active.impact], [105000, 120000]);
  assert.deepEqual([active.endMin, active.end], [210000, 240000]);
  assert.deepEqual(curve({ ...scenario, mode: "isolated" }).other, active);
});

test("zero rate, exhausted budget and deferral do not offer an actionable limit", () => {
  const scenario = createScenario();
  const zero = curve({ ...scenario, failurePct: 0 });
  assert.equal(zero.limit, null);
  assert.deepEqual([zero.active.end, zero.other.end], [0, 0]);
  const exhausted = curve({ ...scenario, window: { ...scenario.window, spent: scenario.window.requests } });
  assert.equal(exhausted.limit, null);
  assert.equal(exhausted.cap, 0);
  const deferred = curve(createScenario("defer"));
  assert.deepEqual([deferred.active.end, deferred.other.end], [0, 240000]);
  assert.equal(deferred.limit, null);
});

test("extreme and invalid inputs stay within the release model's time domain", () => {
  const s = createScenario("full");
  assert.equal(curve({ ...s, recoveryMin: 0 }), null);
  assert.equal(curve({ ...s, recoveryMin: 525600 }).horizon, 525600);
  assert.equal(curve({ ...s, rpm: 0.000001 }).limit, null);
  assert.equal(curve({ ...s, rolloutPct: 0 }).other.mode, "defer");
  const high = { ...s, failurePct: 100, rpm: 1e9, window: { ...s.window, spent: 2159996 } };
  assert.equal(curve(high).cap, 1);
  assert.equal(curve(high).limit, null);
});
