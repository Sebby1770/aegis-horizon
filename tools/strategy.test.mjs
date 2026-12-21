import test from "node:test";
import assert from "node:assert/strict";
import { createFleet, planFleet, validateFleet } from "../src/fleet-model.js";
import { findCapacity, policyCurves, sessionFile, readSession } from "../src/strategy.js";
import { meetingData } from "../src/council.js";

const time = "2026-12-21T08:00:00.000Z";
const base = { objective: "limits", days: 8, locked: [] };
const alternative = { objective: "review", days: 8, locked: [] };

test("planning compares every supported policy and returns a reproducible minimum", () => {
  const fleet = createFleet(time);
  const curves = policyCurves(fleet, time, []);
  assert.equal(curves.length, 219);
  const target = { eligible: 5, within: 6, impact: 180000 };
  const hit = findCapacity(curves, target);
  assert.deepEqual(hit, { days: 12, used: 12, objective: "limits", eligible: 5, within: 6, impact: 70000 });
  assert.equal(findCapacity(curves, { ...target, eligible: 6 }), null);
  assert.equal(findCapacity(curves, { ...target, impact: NaN }), null);
  assert.equal(findCapacity(policyCurves(fleet, time, [0]), target), null);
  assert.equal(findCapacity(curves, { ...target, impact: 355000 }).days, 8);
  for (const { days, objective, impact, within, eligible, used } of curves) {
    const plan = planFleet(fleet, time, { days, objective });
    assert.deepEqual([plan.totals.after, plan.totals.withinAfter, plan.totals.eligibleAfter, plan.daysUsed],
      [impact, within, eligible, used]);
  }
});

test("operational isolation can earn review even when both failure counts round up to one", () => {
  const [s] = createFleet(time);
  s.synthetic = false;
  s.rpm = 1;
  s.failurePct = .1;
  s.evidence = s.evidence.map(e => ({ ...e, synthetic: false, mode: "isolated",
    value: e.claim === "scope" ? 5 : e.value, digest: "a".repeat(64) }));
  const unchanged = structuredClone(s);
  const plan = planFleet([s], time, { ...alternative, days: 4 });
  assert.deepEqual([plan.totals.before, plan.totals.after], [1, 1]);
  assert.deepEqual([plan.totals.eligibleBefore, plan.totals.eligibleAfter], [0, 1]);
  assert.equal(plan.daysUsed, 4);
  assert.equal(planFleet([s], time, base).daysUsed, 0);
  assert.deepEqual(s, unchanged);
  s.evidence = [];
  assert.equal(planFleet([s], time, alternative).totals.eligibleAfter, 0);
});

test("invalid pending replacements cannot make a previously loaded portfolio unusable", () => {
  const [, s] = createFleet(time);
  s.evidence.push({ ...s.evidence[1], id: "new", supersedes: "unknown", rationale: "Re-tested",
    reviewedAt: "2026-12-21T09:00:00Z" });
  assert.throws(() => validateFleet([s], time), /superseded/);
  s.evidence[2].supersedes = s.evidence[1].id;
  validateFleet([s], time);
  assert.equal(planFleet([s], "2026-12-21T09:00:00Z").totals.eligibleBefore, 1);
});

test("restored sessions keep both sets of locks but recalculate every result as evidence ages", () => {
  const settings = { ...base, locked: [2] };
  const compare = { ...alternative, locked: [1, 3] };
  const plan = planFleet(createFleet(time), time, settings);
  const file = sessionFile(plan, settings, compare);
  assert.deepEqual(file.settings, settings);
  assert.deepEqual(file.comparison, compare);
  const later = "2026-12-23T08:00:00Z";
  const copy = readSession(JSON.parse(JSON.stringify(file)), later);
  assert.equal(planFleet(copy.scenarios, later, copy.settings).totals.eligibleAfter, 0);
  copy.settings.locked.push(4);
  assert.deepEqual(settings.locked, [2]);
  for (const bad of [{ status: "approved" }, { model: "unverified" }, { version: 2 }, { saved: "later" },
    { settings: { ...base, locked: [1, 1] } }, { comparison: { ...compare, locked: [12] } },
    { settings: { ...base, days: 73 } }, { comparison: { ...compare, objective: "toString" } },
    { settings: { ...base, evidence: [] } }]) assert.throws(() => readSession({ ...file, ...bad }, time));
});

test("all five meeting chapters use the same proposal and evaluation clock", () => {
  const plan = planFleet(createFleet(time), time, base);
  const { alternatives, schedule, proof, incident, stamp } = meetingData(plan, base);
  assert.deepEqual(alternatives.map(a => [a.after, a.eligibleAfter]), [[180000,3], [113000,3], [355000,5]]);
  assert.deepEqual([schedule.scheduled, proof.eligible, proof.recoverable], [3, 3, 3]);
  assert.equal(incident.optimized.impact, 104930);
  assert.equal(incident.list.impact, 163980);
  assert.equal(stamp, time);
  assert.equal(schedule.asOf, stamp);
  const [s] = createFleet(time);
  const deferred = meetingData(planFleet([{ ...s, mode: "defer" }], time, base), base);
  assert.equal(deferred.schedule.scheduled, 0);
  assert.equal(deferred.incident.optimized.rows.length, 0);
});
