import test from "node:test";
import assert from "node:assert/strict";
import { createScenario, evaluateScenario, withRehearsal } from "../src/release-model.js";
import { stressMatrix, recoveryEdge } from "../src/assurance-lab.js";

const at = "2026-12-14T01:00:00Z";
const base = createScenario("shared", at);
const center = scenario => {
  const map = stressMatrix(scenario, at);
  return map.cells[map.anchor];
};

test("all 25 sensitivity samples use the existing evaluator without changing the base case", () => {
  const original = structuredClone(base);
  const grid = stressMatrix(base, at);
  assert.deepEqual(grid.times, [5, 10, 15, 20, 25]);
  assert.deepEqual(grid.rates, [30, 25, 20, 15, 10]);
  assert.deepEqual(grid.totals, { within: 4, over: 21, uncertain: 0, empty: 0 });
  assert.deepEqual(grid.cells[grid.anchor].plan, base);
  for (const [i, { plan, result }] of grid.cells.entries()) {
    assert.equal(plan.recoveryMin, grid.times[i % 5]);
    assert.equal(plan.failurePct, grid.rates[Math.floor(i / 5)]);
    assert.deepEqual(result, evaluateScenario(plan, at));
  }
  assert.deepEqual(base, original);
});

test("a budget-fitting test retains real evidence dates and still requires matching proof", () => {
  const live = { ...base, synthetic: false,
    evidence: base.evidence.map(row => ({ ...row, synthetic: false, digest: "e".repeat(64) })) };
  const { plan, result } = stressMatrix(live, at).cells[20];
  assert.equal(result.impact, 20000);
  assert.equal(result.status, "hold");
  assert.equal(result.evidence[1].status, "mismatch");
  assert.deepEqual(plan.evidence, live.evidence);
  assert.equal(plan.synthetic, false);
  assert.match(plan.sources.failure, /Stress test/);
  assert.match(plan.sources.recovery, /Stress test/);
  const expired = withRehearsal(createScenario("isolated", at), at, "expired");
  assert.equal(center(expired).band, "within");
  assert.equal(center(expired).result.status, "hold");
});

test("unknown overlap separates straddling intervals and uses the upper bound for recovery", () => {
  const grid = stressMatrix(base, at, { unknown: true });
  assert.equal(grid.totals.uncertain, 1);
  const sample = grid.cells.find(cell => cell.band === "uncertain");
  assert.deepEqual([sample.result.impactMin, sample.result.impact], [43750, 50000]);
  assert.equal(sample.plan.overlapPct, null);
  assert.equal(sample.result.status, "hold");
  assert.equal(recoveryEdge(sample).last.plan.recoveryMin, 4.5);
  assert.equal(base.overlapPct, 0);
  const isolated = createScenario("isolated", at);
  assert.deepEqual(stressMatrix(isolated, at, { unknown: true }).cells[12].plan, isolated);
});

test("last fitting recovery uses whole-request rounding, with a verified breach at the next whole minute", () => {
  for (const failurePct of [0.25, 4, 15, 20, 33.333333, 71, 99.999999, 100]) {
    const { last, breach } = recoveryEdge(center({ ...base, failurePct }));
    assert.ok(last.result.headroom >= 0);
    assert.ok(breach.result.headroom < 0);
    assert.equal(breach.plan.recoveryMin, Math.floor(last.plan.recoveryMin) + 1);
    const oneTick = { ...last.plan, recoveryMin: Number((last.plan.recoveryMin + .000001).toFixed(6)) };
    assert.ok(evaluateScenario(oneTick, at).headroom < 0);
  }
  const exact = recoveryEdge(center(base));
  assert.equal(exact.last.plan.recoveryMin, 5.625);
  assert.equal(exact.last.result.impact, 45000);
  assert.equal(exact.breach.result.impact, 48000);
});

test("no allocation, zero failures and recovery boundaries outside the input range stay explicit", () => {
  const spent = { ...base, policy: { ...base.policy, allocationPct: 0 }, failurePct: 0 };
  assert.equal(stressMatrix(spent, at).totals.empty, 25);
  assert.equal(recoveryEdge(center(spent)), null);
  assert.equal(recoveryEdge(center({ ...base, failurePct: 0 })), null);
  const tight = { ...base, rpm: 1e9, failurePct: 100, window: { ...base.window, spent: 2159996 } };
  assert.equal(recoveryEdge(center(tight)).last, null);
  const wide = recoveryEdge(center({ ...base, rpm: .000001 }));
  assert.equal(wide.last.plan.recoveryMin, 525600);
  assert.equal(wide.breach, null);
});

test("the axes stay distinct, valid and anchored even at decimal input bounds", () => {
  for (const recoveryMin of [.000001, .525656, 99, 525599.999999, 525600]) {
    for (const failurePct of [0, .000001, 10.5, 99.999999, 100]) {
      const scenario = { ...base, recoveryMin, failurePct };
      const grid = stressMatrix(scenario, at, { minutes: 1440, points: 20 });
      assert.equal(new Set(grid.times).size, 5);
      assert.equal(new Set(grid.rates).size, 5);
      assert.ok(grid.cells.every(cell => !cell.result.issues.length));
      assert.deepEqual(grid.cells[grid.anchor].plan, scenario);
    }
  }
});

test("deferred or invalid inputs never render a misleading budget map", () => {
  assert.equal(stressMatrix({ ...base, mode: "defer" }, at), null);
  assert.equal(stressMatrix({ ...base, recoveryMin: 0 }, at), null);
  assert.equal(stressMatrix(base, "unverified"), null);
  assert.throws(() => stressMatrix(base, at, { points: 500 }), RangeError);
});
