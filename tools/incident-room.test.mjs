import { test } from "node:test";
import assert from "node:assert/strict";
import { createFleet, planFleet } from "../src/fleet-model.js";
import { evaluateScenario, withMode } from "../src/release-model.js";
import { incidentDependencies, incidentFrame, simulateIncident } from "../src/incident-room.js";

const stamp = "2026-12-17T00:00:00.000Z";
const fleet = createFleet(stamp);
const plan = planFleet(fleet, stamp);

test("simultaneous response changes queue losses without qualifying any release", () => {
  const before = structuredClone(plan);
  const { list, parallel, optimized } = simulateIncident(plan);
  assert.deepEqual([list.impact, optimized.impact, parallel.impact], [282750, 199830, 174500]);
  assert.deepEqual([list.within, optimized.within, parallel.within], [5, 4, 5]);
  assert.deepEqual(optimized.rows.map(row => row.index), [2, 4, 0, 1, 5, 3]);
  assert.equal(optimized.rows[0].cause, "Detection delay");
  assert.equal(optimized.rows[2].cause, "Team queue");
  const limits = simulateIncident(plan, false, { objective: "limits" });
  assert.deepEqual([limits.optimized.impact, limits.optimized.within], [201830, 5]);
  const faster = simulateIncident(plan, false, { objective: "limits", detection: 1 });
  assert.deepEqual([faster.optimized.impact, faster.optimized.within], [187380, 6]);
  const next = simulateIncident(plan, true);
  assert.deepEqual([next.optimized.impact, next.optimized.within], [104930, 6]);
  assert.equal(next.optimized.rows.filter(row => row.result.status === "eligible").length, 3);
  assert.deepEqual(plan, before);
});

// Enumerate all job permutations and all cut points between queues independently.
// The original evaluator supplies failure counts so any rounding drift is caught.
function exhaustive(items, teams, delay, objective) {
  const lookup = new Map();
  function loss(index, finish) {
    const k = index + "-" + finish;
    if (!lookup.has(k)) {
      const result = evaluateScenario({ ...items[index], recoveryMin: finish / 1e6 }, stamp);
      assert.deepEqual(result.issues, []);
      lookup.set(k, result);
    }
    return lookup.get(k);
  }
  let best;
  function visit(left, team, clock, impact, within) {
    if (!left.length) {
      if (team !== teams) return;
      const delta = best && impact - best.impact;
      const missed = best && best.within - within;
      if (!best || (objective === "impact" ? delta || missed : missed || delta) < 0) best = { impact, within };
      return;
    }
    for (const index of left) {
      const finish = clock + Math.max(1, Math.round(items[index].recoveryMin * 1e6 / 5));
      const result = loss(index, finish);
      const tail = left.filter(i => i !== index);
      const sum = impact + result.impact;
      const count = within + Number(result.cap > 0 && result.cap >= result.impact);
      if (tail.length >= teams - team) visit(tail, team, finish, sum, count);
      if (tail.length && team < teams) visit(tail, team + 1, delay, sum, count);
    }
  }
  visit(items.map((_, i) => i), 1, delay, 0, 0);
  return best;
}

test("both dispatch objectives match exhaustive assignment and order for fractional jobs and exact ties", () => {
  const cases = fleet.slice(0, 5).map((s, i) => ({
    ...s, recoveryMin: [10, 8.0165, 6.1259, .000001, 24.000002][i],
    failurePct: [2.57, 9.7, 12.000001, 0, 17][i], overlapPct: i ? s.overlapPct : null
  }));
  const input = planFleet(cases, stamp);
  for (const teams of [1, 2, 3, 4, 5]) {
    for (const objective of ["limits", "impact"]) {
      const options = { teams, objective, detection: 2.123456 };
      const { optimized } = simulateIncident(input, false, options);
      assert.deepEqual({ impact: optimized.impact, within: optimized.within },
        exhaustive(cases, teams, 2123456, objective));
      assert.deepEqual(optimized, simulateIncident(input, false, options).optimized);
      assert.equal(new Set(optimized.rows.map(r => r.index)).size, 5);
      for (let t = 1; t <= teams; t++) {
        const queue = optimized.rows.filter(r => r.team === t);
        assert.equal(queue[0].start, options.detection);
        for (const [i, row] of queue.entries()) {
          if (i) assert.equal(row.start, queue[i - 1].finish);
          const expected = evaluateScenario({ ...row.scenario, recoveryMin: row.finish }, stamp);
          assert.deepEqual([row.impact, row.impactMin], [expected.impact, expected.impactMin]);
        }
      }
    }
  }
});

test("scope counts unique active release paths and skips optional, deferred and fully covered links", () => {
  assert.deepEqual(incidentDependencies(plan), ["Session service", "Ledger API", "Product index"].map(name => ({ name, count: 2 })));
  const [a, b] = fleet;
  const partial = { ...b, dependencies: b.dependencies.map(e => ({ ...e, fallbackPct: e.shared ? 0 : 100 })) };
  const p = planFleet([a, partial], stamp);
  assert.equal(incidentDependencies(p).length, 1);
  assert.deepEqual(incidentDependencies(planFleet([a, withMode(partial, "isolated")], stamp)), []);
  assert.deepEqual(incidentDependencies(planFleet([a, { ...b, dependencies: b.dependencies.map(e => ({ ...e, required: false })) }], stamp)), []);
  const subset = simulateIncident(plan, false, { dependency: "Session service", teams: 1 });
  assert.deepEqual([subset.optimized.rows.length, subset.optimized.impact], [2, 51100]);
  const deferred = planFleet([a, b].map(s => withMode(s, "defer")), stamp);
  assert.deepEqual(incidentDependencies(deferred), []);
  assert.deepEqual(simulateIncident(deferred).list, { rows: [], impact: 0, impactMin: 0, within: 0, end: 0 });
  assert.equal(simulateIncident(deferred).teams, 0);
});

test("the scrubber uses exact cumulative service counts and stops at restoration", () => {
  const { optimized, detection } = simulateIncident(plan);
  const frame = t => incidentFrame(optimized, detection, t);
  assert.equal(frame(-1).impact, 0);
  assert.ok(frame(1).rows.every(r => r.state === "Undetected"));
  assert.deepEqual(frame(2).rows.map(r => r.state), ["Rolling back", "Rolling back", "Queued", "Queued", "Queued", "Queued"]);
  assert.equal(frame(4).rows[0].state, "Restored");
  assert.equal(frame(4).rows[2].state, "Rolling back");
  assert.equal(frame(4).rows[0].impact, frame(5).rows[0].impact);
  assert.equal(frame(1000).impact, optimized.impact);
  assert.equal(frame(1000).restored, 6);
  assert.throws(() => frame(Infinity), RangeError);
});

test("exhausted allocations, zero rates and extreme legal release inputs keep exact counts", () => {
  const s = fleet[0];
  const one = x => simulateIncident(planFleet([x], stamp)).optimized.rows[0];
  assert.equal(one({ ...s, failurePct: 0 }).impact, 0);
  assert.equal(one({ ...s, failurePct: 0, policy: { ...s.policy, allocationPct: 0 } }).cause, "No allocation");
  assert.equal(one({ ...s, recoveryMin: 100 }).cause, "Execution time");
  const largest = Array.from({ length: 12 }, (_, i) => ({
    ...s, service: "API-" + i, mode: "full", rpm: 1e9, failurePct: 100, recoveryMin: 525600
  }));
  const result = simulateIncident(planFleet(largest, stamp), false, { teams: 1, detection: 30 });
  assert.equal(result.optimized.impact, (105120 * 78 + 30 * 12) * 1e9);
  assert.ok(Number.isSafeInteger(result.optimized.impact));
  assert.ok(result.parallel.impact < result.list.impact);
});

test("reject invalid controls and unknown dependency groups", () => {
  for (const options of [{ teams: 0 }, { teams: 13 }, { teams: 1.5 }, { detection: 31 }, { detection: -1 },
    { detection: .0000001 }, { objective: "review" }, { dependency: "Profile cache" }, { dependency: "missing" }]) {
    assert.throws(() => simulateIncident(plan, false, options), RangeError);
  }
  assert.throws(() => simulateIncident({ rows: [] }), RangeError);
});
