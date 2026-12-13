import test from "node:test";
import assert from "node:assert/strict";
import { projectBrief } from "../src/briefing.js";
import { createScenario, withRehearsal } from "../src/release-model.js";

const at = "2026-12-14T00:00:00.000Z";
const later = "2026-12-14T23:01:00.000Z";

test("a presentation uses the active inputs and leaves the source untouched", () => {
  const s = createScenario("shared", at);
  const baseline = structuredClone(s);
  const view = projectBrief(s, "isolated", at);
  assert.deepEqual(view.options.map(o => o.result.impact), [120000, 15000, 300000, 0]);
  assert.equal(view.original.result.status, "hold");
  assert.equal(view.result.status, "eligible");
  assert.equal(view.original.plan, s);
  assert.deepEqual(s, baseline);
  assert.equal(projectBrief(s, "shared", at).plan, s);
  assert.equal(projectBrief({ ...s, recoveryMin: 30 }, "isolated", at).result.impact, 30000);
});

test("the handoff respects availability, exhausted allocations and deferral", () => {
  const s = createScenario("shared", at);
  assert.match(projectBrief(s, "shared", at).action, /2 engineer-days.*40,000/);
  assert.match(projectBrief({ ...s, capacityDays: 1 }, "shared", at).action, /No modeled intervention/);
  const none = { ...s, policy: { ...s.policy, allocationPct: 0 } };
  assert.match(projectBrief(none, "isolated", at).action, /exhausted/);
  const deferred = projectBrief(none, "defer", at);
  assert.equal(deferred.result.status, "defer");
  assert.match(deferred.action, /next review date/);
  const empty = projectBrief({ ...s, mode: "defer", rolloutPct: 0 }, "defer", at);
  assert.equal(empty.options[0].result.impact, null);
});

test("the preview never refreshes proof or converts real observations to a new scope", () => {
  const s = createScenario("shared", at);
  const expired = projectBrief(s, "isolated", later);
  assert.deepEqual(expired.checks.map(c => c.status), ["expired", "expired"]);
  assert.equal(expired.result.status, "hold");
  const live = { ...s, synthetic: false, evidence: s.evidence.map(e =>
    ({ ...e, synthetic: false, digest: "1".repeat(64) })) };
  const option = projectBrief(live, "isolated", at);
  assert.deepEqual(option.plan.evidence, live.evidence);
  assert.equal(option.result.status, "hold");
  assert.deepEqual(option.checks.map(c => c.status), ["mismatch", "mismatch"]);
  const conflict = projectBrief(withRehearsal(s, at, "conflict"), "isolated", at);
  assert.equal(conflict.checks[1].status, "conflict");
});

test("uncertain overlap retains the range and the worst case", () => {
  const s = { ...createScenario("shared", at), overlapPct: null };
  const { result } = projectBrief(s, "shared", at);
  assert.equal(result.impactMin, 105000);
  assert.equal(result.impact, 120000);
  assert.equal(result.status, "hold");
  assert.match(result.reasons.join(" "), /overlap/);
});
