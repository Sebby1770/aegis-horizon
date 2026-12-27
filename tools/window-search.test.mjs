import test from "node:test";
import assert from "node:assert/strict";
import { createFleet, planFleet, releaseChoices, withinLimit } from "../src/fleet-model.js";
import { evaluateScenario, withRehearsal } from "../src/release-model.js";
import { planWaves } from "../src/launch-waves.js";
import { windowSearch } from "../src/window-search.js";

const at = "2026-12-27T23:30:00.000Z";
const after = (minutes, ms = 0) => new Date(Date.parse(at) + minutes * 60000 + ms).toISOString();
const fleet = createFleet(at);

// Recompute every returned action list in both existing models, including the
// low targets where the cheapest allocation can support extra reviews.
function replay(scenarios, result) {
  const { options } = result;
  for (let slots = 1; slots <= options.slots; slots++) {
    const rows = result.rowsBySlots[slots];
    for (const row of rows) {
      if (!row) continue;
      const proposal = planFleet(scenarios, at, {
        objective: "custom", actions: row.actions, days: row.days, locked: options.locked
      });
      assert.equal(proposal.daysUsed, row.days);
      assert.equal(proposal.totals.after, row.impact);
      if (options.maxFailures !== null) assert.ok(row.impact <= options.maxFailures);
      if (options.requireLimits) {
        assert.ok(proposal.rows.every(r => r.projected.status === "defer" || withinLimit(r.projected)));
      }
      const cases = proposal.rows.map(r => r.proposed);
      assert.ok(row.slots <= slots);
      if (row.count) assert.ok(planWaves(cases, at, { ...options, slots: row.slots }).scheduled >= row.count);
      if (row === result.bySlots[slots] || row === rows.findLast(Boolean)) {
        const fixed = planWaves(cases, at, { ...options, slots });
        assert.equal(fixed.scheduled, row.count);
        assert.equal(fixed.windows.length, row.slots);
      }
    }
  }
}

test("the joint search prices reviews, including the cost of the aggregate failure ceiling", () => {
  const original = structuredClone(fleet);
  const open = windowSearch(fleet, at);
  assert.deepEqual(open.options, {
    days: 8, locked: [], delay: 15, minutes: 30, slots: 3, parallel: 2, requireLimits: true, maxFailures: null
  });
  assert.deepEqual(open.bySlots.map(row => row?.count ?? null), [null, 2, 4, 5]);
  assert.equal(open.best.impact, 355000);
  assert.equal(open.rows[4].days, 6);
  assert.equal(open.rows[4].impact, 380000);
  const limited = windowSearch(fleet, at, { maxFailures: 180000 });
  assert.equal(limited.best.count, 3);
  assert.equal(limited.maximum.count, 5);
  assert.deepEqual(limited.rows.map(row => row && [row.days, row.impact, row.slots]), [
    [8, 180000, 0], [8, 180000, 1], [8, 180000, 1], [8, 180000, 2], [10, 95000, 2], [12, 70000, 3], null
  ]);
  assert.deepEqual(limited.maximum.actions, ["isolate", "current", "isolate", "current", "isolate", "current"]);
  assert.equal(limited.rowsBySlots[2][5], null);
  assert.equal(limited.rowsBySlots[2][4].days, 10);
  replay(fleet, limited);
  replay(fleet, open);
  assert.deepEqual(windowSearch(fleet, at, open.options), open);
  assert.deepEqual(fleet, original);
});

test("exposes impossible limits, insufficient effort and the minimum even with no review slots used", () => {
  const locked = windowSearch(fleet, at, { locked: [0, 2] });
  assert.deepEqual(locked.blocked, [0, 2]);
  assert.equal(locked.maximum, null);
  assert.equal(locked.floorImpact, null);
  assert.ok(locked.rowsBySlots.slice(1).every(rows => rows.every(row => row === null)));
  const relaxed = windowSearch(fleet, at, { locked: [0, 2], requireLimits: false });
  assert.deepEqual(relaxed.blocked, [0, 2]);
  assert.equal(relaxed.best.days, 0);
  assert.equal(relaxed.best.count, 3);
  assert.equal(relaxed.best.impact, 508000);
  const impossible = windowSearch(fleet, at, { maxFailures: 33749 });
  assert.equal(impossible.floorImpact, 33750);
  assert.equal(impossible.maximum, null);
  assert.equal(impossible.best, null);
  const minimum = windowSearch(fleet, at, { maxFailures: 33750 });
  assert.equal(minimum.rows[0].days, 24);
  assert.equal(minimum.maximum.count, 2);
  assert.equal(minimum.best, null);
  const late = windowSearch(fleet, at, { delay: 1440 });
  assert.equal(late.best.count, 0);
  assert.equal(late.best.days, 6);
  assert.equal(late.best.impact, 380000);
  const deferred = windowSearch([{ ...fleet[0], mode: "defer" }], at, { maxFailures: 0 });
  assert.deepEqual(deferred.best, { count: 0, days: 0, slots: 0, impact: 0, actions: ["current"] });
  assert.deepEqual(deferred.blocked, []);
  assert.equal(deferred.floorImpact, 0);
  replay(fleet, minimum);
  replay(fleet, relaxed);
});

function independent(i, path = "DB " + i) {
  const source = fleet[1];
  const scenario = withRehearsal({ ...source, service: "Release " + i, owner: "Team " + i,
    rpm: 4500 + i * 100, capacityDays: 6, policy: { ...source.policy },
    dependencies: [{ ...source.dependencies[0], to: path, shared: true }] }, at);
  scenario.evidence[1].value = 4;
  return scenario;
}

test("isolation changes which reviews fit together, but cannot bypass an owner conflict or a lock", () => {
  const scenarios = [independent(0, "Catalog"), independent(1, " ＣＡＴＡＬＯＧ ")];
  const options = { slots: 1, days: 4 };
  const isolated = windowSearch(scenarios, at, options);
  assert.equal(isolated.best.count, 2);
  assert.equal(isolated.best.days, 4);
  assert.deepEqual(isolated.best.actions, ["current", "isolate"]);
  const locked = windowSearch(scenarios, at, { ...options, locked: [1] });
  assert.deepEqual(locked.best.actions, ["isolate", "current"]);
  const noWork = windowSearch(scenarios, at, { ...options, days: 0 });
  assert.equal(noWork.best.count, 1);
  assert.equal(noWork.maximum.count, 2);
  replay(scenarios, isolated);
  scenarios[1].owner = " team  0 ";
  assert.equal(windowSearch(scenarios, at, options).maximum.count, 1);
  const sequential = windowSearch(scenarios, at, { slots: 2 });
  assert.equal(sequential.best.days, 0);
  assert.equal(sequential.best.slots, 2);
});

test("the entire review interval must retain eligible evidence, including at the close", () => {
  const s = independent(1);
  s.evidence.forEach(row => { row.expiresAt = after(45); });
  assert.equal(windowSearch([s], at).maximum.count, 0);
  s.evidence.forEach(row => { row.expiresAt = after(45, 1); });
  assert.equal(windowSearch([s], at).maximum.count, 1);
  assert.equal(windowSearch([s], after(0, 1)).maximum.count, 0);
  s.evidence.push({ ...s.evidence[1], id: "transient", reviewedAt: after(20), expiresAt: after(30), value: 50 });
  assert.equal(evaluateScenario(s, after(45)).status, "eligible");
  assert.equal(windowSearch([s], at).maximum.count, 0);
  const a = independent(1), b = independent(2);
  b.policy.expiresAt = after(46);
  assert.equal(windowSearch([a, b], at, { parallel: 1 }).maximum.count, 2);
  a.policy.expiresAt = after(75);
  assert.equal(windowSearch([a, b], at, { parallel: 1 }).maximum.count, 1);
  const operational = { ...fleet[0], synthetic: false, evidence: [] };
  assert.equal(windowSearch([operational], at).maximum.count, 0);
});

// Independent exhaustive oracle for small graphs. Try every intervention and
// assign it to no slot or any legal slot, without grouping or dominance rules.
// These cases have unit-step expiry and no future evidence, so checking the
// base and close with the evaluator covers the entire interval.
function enumerate(scenarios, options) {
  const { delay, minutes, slots, parallel, locked, maxFailures, requireLimits } = options;
  const groups = Array.from({ length: slots }, () => []);
  const result = Array.from({ length: slots }, () => Array(scenarios.length + 1).fill(null));
  const menus = releaseChoices(scenarios, at, locked).map(menu =>
    menu.filter(row => !requireLimits || withinLimit(row.projected)).map(({ proposed, projected, option }) => ({
      days: option.days, impact: projected.impact, owner: proposed.owner,
      path: proposed.mode === "isolated" ? null : proposed.dependencies[0].to,
      valid: groups.map((_, i) => projected.status === "eligible" &&
        evaluateScenario(proposed, after(delay + (i + 1) * minutes)).status === "eligible")
    })));
  function visit(index, count, days, impact, used) {
    if (maxFailures !== null && impact > maxFailures) return;
    if (index === menus.length) {
      for (let limit = Math.max(1, used); limit <= slots; limit++) {
        const old = result[limit - 1][count];
        if (!old || days < old[0] || (days === old[0] && (impact < old[1] ||
          (impact === old[1] && used < old[2])))) result[limit - 1][count] = [days, impact, used];
      }
      return;
    }
    for (const item of menus[index]) {
      visit(index + 1, count, days + item.days, impact + item.impact, used);
      for (const [i, group] of groups.entries()) {
        if (!item.valid[i] || group.length >= parallel ||
            group.some(a => a.owner === item.owner || (a.path && a.path === item.path))) continue;
        group.push(item);
        visit(index + 1, count + 1, days + item.days, impact + item.impact, Math.max(i + 1, used));
        group.pop();
      }
    }
  }
  visit(0, 0, 0, 0, 0);
  return result;
}

test("all review targets at every slot ceiling agree with exhaustive action and seat assignments", () => {
  let seed = 91;
  const pick = n => (seed = seed * 16807 % 2147483647) % n;
  for (let i = 0; i < 36; i++) {
    const scenarios = Array.from({ length: 4 }, (_, j) => {
      const s = independent(j, "path-" + pick(3));
      s.owner = "team-" + pick(3);
      s.capacityDays = 2 * (1 + pick(3));
      s.policy.expiresAt = after(16 + 30 * pick(4));
      s.policy.allocationPct = [1, 2, 25][pick(3)];
      if (pick(4) === 0) s.evidence[1].value = 12;
      return s;
    });
    const result = windowSearch(scenarios, at, {
      parallel: 1 + pick(4), slots: 1 + pick(3), locked: i % 3 ? [] : [pick(4)],
      days: pick(16), maxFailures: i % 2 ? 1200 + pick(5400) : null, requireLimits: i % 4 !== 0
    });
    const prices = result.rowsBySlots.slice(1).map(rows => rows.map(row => row && [row.days, row.impact, row.slots]));
    assert.deepEqual(prices, enumerate(scenarios, result.options), "graph " + i);
    replay(scenarios, result);
  }
});

test("twelve four-option releases remain exact across changing conflicts and a binding ceiling", () => {
  const scenarios = Array.from({ length: 12 }, (_, i) => independent(i, "Shared"));
  const all = windowSearch(scenarios, at, { slots: 12, parallel: 4 });
  assert.equal(all.best.count, 12);
  assert.equal(all.best.slots, 12);
  assert.equal(all.best.days, 0);
  assert.equal(all.rowsBySlots[3][12].days, 36);
  assert.equal(all.rowsBySlots[2][12], null);
  const tight = windowSearch(scenarios, at, { slots: 3, parallel: 4, maxFailures: all.floorImpact, days: 72 });
  assert.equal(tight.best.count, 12);
  assert.equal(tight.best.days, 72);
  assert.deepEqual(tight.best.actions, Array(12).fill("both"));
  const projected = planFleet(scenarios, at, { objective: "custom", days: 72, actions: tight.best.actions });
  assert.equal(projected.totals.after, all.floorImpact);
  assert.equal(planWaves(projected.rows.map(row => row.proposed), at, tight.options).scheduled, 12);
});

test("rejects malformed options, unsupported calendar dates and invalid portfolios", () => {
  for (const options of [null, [], { slots: 13 }, { slots: 0 }, { parallel: 5 }, { minutes: 4 }, { delay: 1441 },
    { days: 73 }, { days: -1 }, { days: 1.2 }, { requireLimits: 0 }, { maxFailures: -1 }, { maxFailures: 0.5 },
    { maxFailures: Number.MAX_SAFE_INTEGER + 1 }, { locked: [3, 3] }, { locked: [6] }, { locked: Array(1) }]) {
    assert.throws(() => windowSearch(fleet, at, options));
  }
  assert.throws(() => windowSearch(fleet, "9999-12-31T23:59:00Z"), RangeError);
  assert.throws(() => windowSearch([], at));
  assert.throws(() => windowSearch([fleet[0], fleet[0]], at));
  assert.throws(() => windowSearch(fleet, "2026-12-27"));
});
