import test from "node:test";
import assert from "node:assert/strict";
import { createFleet } from "../src/fleet-model.js";
import { createScenario, evaluateScenario, impactCount } from "../src/release-model.js";
import { planStages, stageScenario } from "../src/rollout-stages.js";

const at = "2026-12-26T05:00:00.000Z";
const base = createScenario("shared", at);

test("the first isolated breach is one basis point above the exact release boundary", () => {
  const plan = planStages(base, at, { custom: 15.01 });
  assert.deepEqual(plan.limits, { shared: { last: null, next: .01 }, isolated: { last: 15, next: 15.01 } });
  const initial = plan.stages.find(s => s.rolloutPct === 5);
  assert.equal(initial.shared.impact, 120000);
  assert.equal(initial.isolated.impact, 15000);
  assert.equal(plan.stages.find(s => s.rolloutPct === 15.01).isolated.impact, 45030);
  const faster = planStages({ ...base, recoveryMin: 5 }, at);
  assert.deepEqual(faster.limits, { shared: { last: 10, next: 10.01 }, isolated: { last: 45, next: 45.01 } });
});

test("reserve changes the spending target without overwriting policy limits or renewing proof", () => {
  const s = structuredClone(base);
  const plan = planStages(s, at, { reserve: 20, custom: 12 });
  assert.deepEqual([plan.cap, plan.target], [45000, 36000]);
  assert.deepEqual(plan.limits.isolated, { last: 12, next: 12.01 });
  const unchanged = stageScenario(s, "shared", 5, "pinned");
  assert.deepEqual(unchanged, s);
  unchanged.evidence[0].source = "modified";
  assert.deepEqual(s, base);
  for (const [route, stage, overlap] of [["isolated", 5, "pinned"], ["shared", 1, "pinned"],
    ["shared", 5, "unknown"], ["shared", 100, "unknown"]]) {
    const preview = stageScenario(s, route, stage, overlap);
    assert.deepEqual(preview.evidence, []);
    assert.deepEqual(preview.policy, s.policy);
    assert.equal(evaluateScenario(preview, at).status, "hold");
    assert.equal(evaluateScenario(preview, at).cap, 45000);
    if (stage === 100) assert.equal(preview.mode, "full");
  }
  assert.deepEqual(s, base);
});

test("changed operational scopes exclude every observation and isolation cannot gain proof from fixtures", () => {
  const s = { ...base, synthetic: false,
    evidence: base.evidence.map(e => ({ ...e, synthetic: false, digest: "a".repeat(64) })) };
  assert.equal(planStages(s, at).synthetic, false);
  assert.deepEqual(stageScenario(s, "shared", 5, "pinned").evidence, s.evidence);
  assert.deepEqual(stageScenario(s, "isolated", 5, "pinned").evidence, []);
  assert.deepEqual(stageScenario(s, "shared", 5.000001, "pinned").evidence, []);
  assert.deepEqual(stageScenario(s, "shared", 5, "unknown").evidence, []);
});

test("every stage and handoff agrees with release review, including pinned and unknown overlap", () => {
  const fleet = createFleet(at);
  fleet.push({ ...base, rolloutPct: 30.678903, sharedPct: 84.750006, overlapPct: 26.012345 },
    { ...base, rolloutPct: .000001, overlapPct: null }, { ...base, mode: "full", rolloutPct: 0 });
  for (const s of fleet) {
    for (const overlap of s.overlapPct === null ? ["unknown"] : ["pinned", "unknown"]) {
      const plan = planStages(s, at, { overlap, reserve: 13, custom: 94.123456 });
      for (const row of plan.stages) {
        for (const mode of ["isolated", "shared"]) {
          const copy = stageScenario(s, mode, row.rolloutPct, overlap);
          const result = evaluateScenario(copy, at);
          assert.deepEqual(result.issues, []);
          for (const field of ["impact", "impactMin", "exposurePct", "exposureMinPct"]) {
            assert.equal(row[mode][field], result[field], [s.service, mode, row.rolloutPct, field].join(" "));
          }
          assert.equal(row[mode].fits, result.impact <= plan.target && plan.target > 0);
        }
      }
    }
  }
});

test("binary boundaries match an exhaustive sweep across five shared cohort geometries", () => {
  for (const intersection of [null, 0, .000001, 3.52, 5]) {
    const s = { ...base, overlapPct: intersection, failurePct: 7.000001, recoveryMin: 7.35 };
    const plan = planStages(s, at, { reserve: 38 });
    let last = null;
    for (let i = 1; i <= 10000; i++) {
      const exposure = Math.min(100, (i * 10000 + 35000000 - Math.round((intersection ?? 0) * 1e6)) / 1e6);
      // The shared cohort still exists when the target is smaller than the pinned intersection.
      if (impactCount(s, Math.max(s.sharedPct, exposure), s.recoveryMin) <= plan.target) last = i;
    }
    assert.deepEqual(plan.limits.shared, { last: last && last / 100, next: last === 10000 ? null : (last + 1) / 100 });
  }
});

test("unknown overlap keeps a bounded failure range and uses the upper estimate for the target", () => {
  const s = { ...base, recoveryMin: 6, overlapPct: null };
  const plan = planStages(s, at);
  const row = plan.stages.find(stage => stage.rolloutPct === 5).shared;
  assert.deepEqual([row.impactMin, row.impact, row.fits], [42000, 48000, false]);
  assert.deepEqual(plan.limits.shared, { last: 2.5, next: 2.51 });
  assert.throws(() => planStages(s, at, { overlap: "pinned" }));
});

test("zero failures, exhausted budgets, very large caps, deferral and invalid controls fail safely", () => {
  const zero = { ...base, failurePct: 0 };
  const exhausted = { ...zero, policy: { ...base.policy, allocationPct: 0 } };
  assert.deepEqual(planStages(zero, at).limits.shared, { last: 100, next: null });
  assert.deepEqual(planStages(exhausted, at).limits.isolated, { last: null, next: .01 });
  const large = { ...base, window: { ...base.window, requests: Number.MAX_SAFE_INTEGER, spent: 0, sloPct: 0 },
    policy: { ...base.policy, allocationPct: 100 } };
  assert.equal(planStages(large, at, { reserve: 37 }).target, Number(BigInt(Number.MAX_SAFE_INTEGER) * 63n / 100n));
  const deferred = createScenario("defer", at);
  assert.equal(planStages(deferred, at), null);
  assert.throws(() => stageScenario(deferred, "shared", 2, "pinned"));
  for (const custom of [-1, 0, .0000001, 101, Infinity, NaN, "5"]) {
    assert.throws(() => planStages(base, at, { custom }));
    assert.throws(() => stageScenario(base, "isolated", custom, "pinned"));
  }
  for (const reserve of [-1, 96, 10.1, "25"]) assert.throws(() => planStages(base, at, { reserve }));
  assert.throws(() => planStages(base, "bad time"));
  assert.throws(() => stageScenario(base, "full", 10, "pinned"));
});

test("the numerical report excludes service details, evidence, policy labels and source references", () => {
  const json = JSON.stringify(planStages(base, at));
  for (const value of [base.service, base.owner, base.environment, base.build, base.policy.owner, ...Object.values(base.sources),
    base.evidence[0].digest, base.dependencies[0].to]) assert.equal(json.includes(value), false);
});
