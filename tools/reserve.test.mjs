import assert from "node:assert/strict";
import test from "node:test";
import { createFleet, planFleet } from "../src/fleet-model.js";
import { buildSweep, inspectSweep } from "../src/stress-sweep.js";
import { reserveDetail, reserveReport, reserveSearch } from "../src/reserve.js";

const time = "2026-12-26T08:00:00Z";
const settings = { objective: "limits", days: 8, locked: [] };
const shock = { traffic: 2000, recovery: 1000 };
const goals = { eligible: 3, within: 6, impact: 180000 };
const source = createFleet(time);
const plan = planFleet(source, time, settings);

test("the 12-day proposal preserves all targets under 20% more traffic and 10% longer recovery", () => {
  const search = reserveSearch(plan, settings, shock, goals);
  assert.deepEqual(search.working, { eligible: 3, within: 5, impact: 237600, days: 8 });
  assert.equal(search.firstCover.days, 10);
  assert.equal(search.firstCover.impact, 204600);
  assert.equal(search.minimum.days, 12);
  const { rows, candidate } = reserveDetail(plan, settings, search, search.minimum);
  assert.equal(candidate.totals.after, 70000);
  assert.equal(rows[0].working.stressed.impact, 52800);
  assert.equal(rows[0].selected.stressed.impact, 19800);
  assert.deepEqual(rows.filter(r => r.working.action !== r.selected.action).map(r => r.release), [1, 5]);
  assert.deepEqual(rows.filter(r => r.selected.action === "isolate").map(r => r.release), [1, 3, 5]);
  assert.equal(search.atBudget.impact, 155760);
  assert.equal(search.atBudget.within, 5);
  assert.deepEqual(source, createFleet(time));
});

test("every displayed plan reproduces its upper estimates in the sweep and its eligibility in the base model", () => {
  const stress = { traffic: 1251, recovery: 807 };
  const search = reserveSearch(plan, settings, stress, goals);
  for (const row of search.frontier) {
    const { config, candidate } = reserveDetail(plan, settings, search, row);
    const point = inspectSweep(buildSweep(candidate), stress.traffic, stress.recovery);
    assert.equal(config.objective, "custom");
    assert.equal(row.eligible, candidate.totals.eligibleAfter);
    assert.equal(row.within, point.proposed.within);
    assert.equal(row.impact, point.proposed.impact);
    assert.equal(row.days, candidate.daysUsed);
  }
});

test("infeasible goals expose the best attainable floors under locks and never silently change the ceiling", () => {
  const locked = { ...settings, locked: [0, 4] };
  const active = planFleet(source, time, locked);
  const search = reserveSearch(active, locked, shock, goals);
  assert.equal(search.minimum, null);
  assert.equal(search.firstCover, null);
  assert.equal(search.nearest.within, 4);
  const { config } = reserveDetail(active, locked, search, search.nearest);
  assert.deepEqual(config.locked, [0, 4]);
  for (const i of config.locked) assert.equal(config.actions[i], "current");
  const impossible = reserveSearch(plan, settings, shock, { ...goals, impact: 0 });
  assert.equal(impossible.minimum, null);
  assert.equal(impossible.nearest.within, 6);
  assert.ok(impossible.nearest.impact > 0);
  assert.ok(impossible.frontier.every(row => row.eligible < 3 || row.within < 6 || row.impact >= impossible.nearest.impact));
});

test("the export separates stressed estimates from review and excludes identifiers and raw evidence", () => {
  const search = reserveSearch(plan, settings, shock, goals);
  const report = reserveReport(plan, settings, search, search.minimum);
  assert.deepEqual(report.selected, { days: 12, eligible: 5, within: 6, impact: 92400, baseImpact: 70000, meetsGoals: true });
  assert.equal(report.minimumDays, 12);
  assert.equal(report.capacity, 8);
  assert.doesNotMatch(JSON.stringify(report), /Identity SRE|Global Sign-in|auth-241|Session service|production|evidence|digest/);
  assert.equal(reserveReport(plan, settings, search, search.atBudget).selected.meetsGoals, false);
});

test("zero days, deferred releases, expired observations and invalid inputs remain explicit", () => {
  const cases = structuredClone(source);
  cases[0].mode = "defer";
  const zero = { ...settings, days: 0 };
  const active = planFleet(cases, "2027-01-26T00:00:00Z", zero);
  const search = reserveSearch(active, zero, shock, goals);
  const report = reserveReport(active, zero, search, search.atBudget);
  assert.equal(report.minimumDays, null);
  assert.equal(report.selected.days, 0);
  assert.equal(report.selected.eligible, 0);
  assert.equal(report.releases[0].selected.stressed, null);
  for (const bad of [{ eligible: -1 }, { within: 7 }, { impact: NaN }, { eligible: 1.2 }]) {
    assert.throws(() => reserveSearch(plan, settings, shock, { ...goals, ...bad }), RangeError);
  }
  assert.throws(() => reserveSearch(plan, settings, { traffic: 30001, recovery: 0 }, goals), RangeError);
});
