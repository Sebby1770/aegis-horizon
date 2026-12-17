import assert from "node:assert/strict";
import test from "node:test";
import { createScenario, evaluateScenario, withRehearsal } from "../src/release-model.js";
import { rehearseRollout } from "../src/rollout-replay.js";

const time = "2026-12-17T03:00:00.000Z";
const shared = createScenario("shared", time);
const run = (scenario = shared, timing) => rehearseRollout(scenario, evaluateScenario(scenario, time), timing);

test("the reviewed recovery spans detection, decision and rollback", () => {
  const replay = run();
  assert.deepEqual(replay.events.map(e => e.minute), [-2, 0, 3, 12, 15]);
  assert.deepEqual(replay.events.map(e => replay.at(e.minute).phase), [0, 1, 2, 3, 4]);
  assert.deepEqual(replay.events.map(e => replay.at(e.minute).impact), [0, 0, 24000, 96000, 120000]);
  assert.equal(replay.at(-1).exposurePct, 20);
  assert.equal(replay.at(15).exposurePct, 0);
  assert.equal(replay.at(5.625001).headroom, -1);
});

test("acting at detection still misses the limit and a quicker trial keeps the evidence hold", () => {
  const source = structuredClone(shared);
  const immediate = run(source, { wait: 0 });
  assert.equal(immediate.total, 6);
  assert.equal(immediate.projected.impact, 48000);
  assert.equal(immediate.at(12).impact, 48000);
  assert.equal(immediate.latest, 2.625);
  const boundary = run(source, { detection: immediate.latest, wait: 0 });
  assert.equal(boundary.projected.headroom, 0);
  assert.equal(boundary.projected.status, "hold");
  assert.equal(boundary.projected.evidence.find(row => row.claim === "recovery").status, "mismatch");
  assert.equal(run(source, { detection: 2.625001, wait: 0 }).projected.headroom, -1);
  assert.deepEqual(source, shared);
});

test("the latest safe start rounds conservatively when the break-even time repeats", () => {
  const scenario = { ...shared, rpm: 123456.7 };
  const replay = run(scenario);
  const fit = run(scenario, { detection: replay.latest, wait: 0 });
  const over = run(scenario, { detection: replay.latest, wait: .000001 });
  assert.ok(fit.projected.headroom >= 0);
  assert.ok(over.projected.headroom < 0);
});

test("uncertain overlap is a range even when sampling the clock mid-rollback", () => {
  const replay = run({ ...shared, overlapPct: null });
  const { impact, impactMin, exposureMinPct, exposurePct } = replay.at(13);
  assert.deepEqual([impactMin, impact], [91000, 104000]);
  assert.deepEqual([exposureMinPct, exposurePct], [35, 40]);
  assert.equal(replay.latest, 2.625);
  assert.equal(replay.projected.status, "hold");
});

test("exhaustion, zero failure rates, invalid cases and deferral stay distinct", () => {
  assert.equal(run({ ...shared, window: { ...shared.window, spent: 2160000 } }).latest, null);
  assert.equal(run({ ...shared, rpm: 250000 }).latest, null);
  assert.equal(run({ ...shared, failurePct: 0 }).latest, Infinity);
  assert.equal(run({ ...shared, failurePct: 0 }).at(10).impact, 0);
  assert.equal(run(createScenario("defer", time)), null);
  assert.equal(run({ ...shared, recoveryMin: 0 }), null);
});

test("all modes preserve the exact end count and bounded monotone timeline", () => {
  for (const mode of ["shared", "isolated", "full"]) {
    for (const recoveryMin of [0.000001, 0.000003, 0.666667, 15, 330.253, 525600]) {
      const scenario = { ...createScenario(mode, time), recoveryMin };
      const result = evaluateScenario(scenario, time);
      const replay = run(scenario);
      assert.equal(replay.total, recoveryMin);
      assert.equal(replay.at(1e6).impact, result.impact);
      assert.equal(replay.at(-1e6).impact, 0);
      let previous = 0;
      for (let i = 0; i <= 20; i++) {
        const { impact } = replay.at(i * recoveryMin / 20);
        assert.ok(impact >= previous && impact <= result.impact);
        previous = impact;
      }
    }
  }
});

test("editing delays cannot refresh proof or accept malformed values", () => {
  const expired = withRehearsal(createScenario("isolated", time), time, "expired");
  const slower = run(expired, { detection: 4, wait: 12 });
  assert.equal(slower.end, 19);
  assert.equal(slower.projected.status, "hold");
  assert.ok(slower.projected.evidence.every(row => row.status === "expired"));
  for (const wait of [NaN, -0.1, 1.00000001, 25, "0"]) {
    assert.throws(() => run(shared, { wait }), RangeError);
  }
  assert.throws(() => slower.at(NaN), RangeError);
});
