import test from "node:test";
import assert from "node:assert/strict";
import { createFleet, planFleet } from "../src/fleet-model.js";
import { evaluateScenario, withMode, withRehearsal } from "../src/release-model.js";
import { evidenceSnapshot, evidenceOutlook, testRenewals, worklistCsv } from "../src/evidence-desk.js";

const asOf = "2026-12-21T07:00:00.000Z";
const hour = 3_600_000;
const later = hours => new Date(Date.parse(asOf) + Math.round(hours * hour)).toISOString();
const checkout = () => createFleet(asOf)[1];
const caseAt = (scenario, hours = 0) => evidenceSnapshot(planFleet([scenario], asOf), false, hours).rows[0];

test("renewals can address proof-only holds without modifying the plan or evidence", () => {
  const plan = planFleet(createFleet(asOf), asOf);
  const original = structuredClone(plan);
  const current = evidenceSnapshot(plan);
  assert.deepEqual(current.rows.map(r => r.kind), ["blocked", "eligible", "blocked", "eligible", "eligible", "proof"]);
  assert.deepEqual(testRenewals(current, [0, 2, 5, 5, -1, 23]), { eligible: 3, additional: 1, potential: 4 });
  const proposed = evidenceSnapshot(plan, true);
  assert.deepEqual(proposed.rows.map(r => r.kind), ["proof", "eligible", "eligible", "eligible", "proof", "proof"]);
  assert.deepEqual(testRenewals(proposed, [0, 4]), { eligible: 3, additional: 2, potential: 5 });
  assert.equal(testRenewals(proposed, [0, 4, 5]).potential, 6);
  assert.equal(proposed.rows[0].recovery.detail, "15 min observed");
  assert.equal(proposed.rows[0].recovery.target, "5 min");
  assert.equal(proposed.rows[0].scope.status, "current");
  assert.equal(proposed.rows[5].scope.status, "expired");
  assert.equal(proposed.rows[5].recovery.status, "expired");
  assert.equal(proposed.rows[0].result.status, "hold");
  assert.deepEqual(plan, original);
});

test("forecast follows the evaluator at exact observation expiry and 24h traffic boundaries", () => {
  const plan = planFleet(createFleet(asOf), asOf);
  const points = evidenceOutlook(plan, true);
  assert.deepEqual(points.map(p => p.key), ["0", "6", "12", "expiry", "24", "48"]);
  assert.equal(points[3].snapshot.asOf, later(23));
  assert.equal(points[3].snapshot.eligible, 0);
  assert.equal(points[3].snapshot.recoverable, 6);
  assert.equal(points[4].snapshot.recoverable, 6);
  assert.equal(points[5].snapshot.blocked, 6);
  for (const hours of [0, 23 - 1 / hour, 23, 24, 24 + 1 / hour, 48]) {
    const snapshot = evidenceSnapshot(plan, true, hours);
    for (const item of snapshot.rows) {
      assert.deepEqual(item.result, evaluateScenario(item.scenario, later(hours)));
    }
  }
  assert.equal(evidenceSnapshot(plan, true, 24 + 1 / hour).recoverable, 0);
  for (const bad of [-1, NaN, Infinity, 169, "4"]) assert.throws(() => evidenceSnapshot(plan, false, bad));
});

test("only the final matching claim expiry forces renewal, and tie deadlines list every action", () => {
  const s = checkout();
  s.evidence.push({ ...s.evidence[0], id: "same-exposure", expiresAt: later(15) });
  assert.equal(caseAt(s).deadline, later(23));
  assert.equal(caseAt(s).actions.length, 2);
  assert.equal(caseAt(s, 15).kind, "eligible");
  s.policy.expiresAt = later(2);
  assert.equal(caseAt(s).deadline, later(2));
  assert.match(caseAt(s).actions[0], /policy/);
  assert.equal(caseAt(s, 2).kind, "blocked");
  assert.equal(caseAt(s, 0).kind, "eligible");
});

test("stale windows, policies, outage, budget, unknown overlap and deferrals stay out of the proof count", () => {
  const s = withRehearsal(checkout(), asOf, "missing");
  assert.equal(caseAt(s).kind, "proof");
  for (const [condition, expected] of [
    [{ connectorError: true }, /source/],
    [{ overlapPct: null }, /overlap/],
    [{ policy: { ...s.policy, effectiveAt: later(1) } }, /take effect/],
    [{ policy: { ...s.policy, expiresAt: asOf } }, /expired/],
    [{ policy: { ...s.policy, allocationPct: 0 } }, /positive/],
    [{ recoveryMin: 20 }, /Reduce/],
    [{ window: { ...s.window, end: later(-25) } }, /traffic window/]
  ]) {
    const row = caseAt({ ...s, ...condition });
    assert.equal(row.kind, "blocked");
    assert.match(row.actions.join(" "), expected);
  }
  const deferred = evidenceSnapshot(planFleet([withMode(s, "defer")], asOf));
  assert.equal(deferred.deferred, 1);
  assert.equal(testRenewals(deferred, [0]).potential, 0);
  assert.match(worklistCsv(deferred), /Reassess/);
});

test("conflicts, rejected proof and scope mismatches generate specific work for the owner", () => {
  const s = withRehearsal(checkout(), asOf, "conflict");
  assert.equal(caseAt(s).recovery.status, "conflict");
  assert.match(caseAt(s).actions[0], /Resolve conflicting/);
  const rejected = checkout();
  rejected.evidence[0].disposition = "rejected";
  rejected.evidence[1].build = "earlier";
  assert.equal(caseAt(rejected).scope.status, "rejected");
  assert.equal(caseAt(rejected).recovery.detail, "Wrong scope");
  assert.match(caseAt(rejected).actions[0], /30%/);
});

test("future-dated observations cannot make a future projection eligible on their own", () => {
  const s = checkout();
  s.evidence[1].reviewedAt = later(2);
  assert.equal(caseAt(s).recovery.status, "future");
  assert.equal(evaluateScenario(s, later(3)).status, "eligible");
  assert.equal(caseAt(s, 3).kind, "blocked");
  assert.equal(caseAt(s, 3).recovery.status, "recheck");
  assert.equal(caseAt(s, 3).scenario.evidence.length, 2);
});

test("CSV names the checkpoint, labels projections, omits renewals and protects spreadsheet cells", () => {
  const fleet = createFleet(asOf);
  fleet[0].owner = '=SUM(1,2)\n"evil"';
  const snapshot = evidenceSnapshot(planFleet(fleet, asOf), true, 6);
  const before = worklistCsv(snapshot, [snapshot.rows[0]]);
  testRenewals(snapshot, [0]);
  assert.equal(worklistCsv(snapshot, [snapshot.rows[0]]), before);
  assert.match(before, /"Projection from existing records"/);
  assert.match(before, /"Proposed"/);
  assert.match(before, /"hold"/);
  assert.match(before, /"'=SUM\(1,2\) ""evil"""/);
  assert.match(before, /"5 min","over target"/);
  assert.doesNotMatch(before, /Checkout API|additional|potential|\.json|fixture-/);
  assert.equal(before.trimEnd().split(/\r?\n/).length, 2);
});

test("future supporting or conflicting reviews cut off eligibility at the exact checkpoint", () => {
  for (const value of [12, 29]) {
    const s = checkout();
    s.evidence.push({ ...s.evidence[1], id: "follow-up", reviewedAt: later(1), expiresAt: later(4), value });
    const original = structuredClone(s);
    const plan = planFleet([s], asOf);
    assert.equal(caseAt(s).deadline, later(1));
    assert.match(caseAt(s).actions[0], /Recheck the future/);
    assert.equal(caseAt(s, 1 - 1 / hour).kind, "eligible");
    const next = evidenceOutlook(plan, false)[1];
    assert.equal(next.label, "First check");
    assert.equal(next.snapshot.asOf, later(1));
    assert.equal(next.snapshot.eligible, 0);
    assert.equal(evaluateScenario(s, later(2)).status, value === 12 ? "eligible" : "hold");
    for (const hours of [1, 2, 6]) {
      const snapshot = evidenceSnapshot(plan, false, hours);
      const row = snapshot.rows[0];
      assert.equal(row.kind, "blocked");
      assert.equal(row.result.status, "hold");
      assert.equal(row.scope.status, "current");
      assert.equal(row.recovery.status, "recheck");
      assert.equal(testRenewals(snapshot, [0]).potential, 0);
      assert.match(worklistCsv(snapshot), /"hold".*"recheck".*Recheck the future/);
      assert.deepEqual(row.scenario, original);
    }
  }
});

test("a future review for another build has no bearing on the projection", () => {
  const s = checkout();
  s.evidence.push({ ...s.evidence[0], id: "other", reviewedAt: later(1), build: "cart-another", value: 99 });
  assert.equal(caseAt(s).deadline, later(23));
  assert.equal(caseAt(s, 2).kind, "eligible");
});
