import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createFleet, planFleet, releaseChoices, withinLimit } from "../src/fleet-model.js";
import { buildFrontier, capacitySteps, solveTargets } from "../src/frontier.js";
import { findCapacity, policyCurves, readSession, sessionFile } from "../src/strategy.js";

const at = "2026-12-24T08:00:00.000Z";
const fleet = createFleet(at);
const goals = { eligible: 4, within: 5, impact: 118000 };
const hit = solveTargets(buildFrontier(fleet, at), goals);
const config = { days: 8, objective: "custom", locked: [], actions: hit.actions };
const comparison = { days: 8, objective: "limits", locked: [] };
const tuple = r => [r.days, r.eligible, r.within, r.impact];

// Independent oracle: materialize the Cartesian product for the small
// portfolio. A point is dominated only if another is strictly better in
// at least one metric and at least as good in every other metric.
function enumerate(locked) {
  const menus = releaseChoices(fleet, at, locked);
  return menus.reduce((plans, menu) => plans.flatMap(([days, eligible, within, impact]) =>
    menu.map(({ projected, option }) => [days + option.days, eligible + Number(projected.status === "eligible"),
      within + Number(withinLimit(projected)), impact + projected.impact])), [[0, 0, 0, 0]]);
}

test("every efficient allocation is retained under all 64 lock patterns and each witness can be applied", () => {
  for (let bits = 0; bits < 64; bits++) {
    const locked = fleet.map((_, i) => i).filter(i => bits & (1 << i));
    const choices = enumerate(locked);
    const efficient = choices.filter(([d, e, w, f]) => !choices.some(([a, b, c, x]) =>
      a <= d && b >= e && c >= w && x <= f && (a < d || b > e || c > w || x < f)));
    const search = buildFrontier(fleet, at, locked);
    assert.equal(search.combinations, choices.length);
    const expected = new Set(efficient.map(String));
    assert.equal(search.frontier.length, expected.size);
    assert.deepEqual(new Set(search.frontier.map(row => String(tuple(row)))), expected);
    for (const row of search.frontier) {
      const result = planFleet(fleet, at, { ...config, locked, actions: row.actions, days: row.days });
      const t = result.totals;
      assert.deepEqual([result.daysUsed, t.eligibleAfter, t.withinAfter, t.after], tuple(row));
    }
  }
});

test("exact search exposes a cheaper option and a goal missed entirely by presets", () => {
  const search = buildFrontier(fleet, at);
  const presets = policyCurves(fleet, at, []);
  assert.equal(search.combinations, 576);
  assert.equal(search.frontier.length, 30);
  assert.deepEqual(tuple(hit), [8, 4, 5, 118000]);
  assert.deepEqual(hit.actions, ["isolate", "current", "current", "current", "isolate", "current"]);
  assert.equal(findCapacity(presets, goals).days, 10);
  const stretch = { ...goals, within: 6, impact: 45000 };
  assert.equal(findCapacity(presets, stretch), null);
  assert.equal(solveTargets(search, stretch).days, 18);
  for (const impact of [-1, NaN, Infinity, 1.5, 0]) assert.equal(solveTargets(search, { ...goals, impact }), null);
});

test("capacity steps show all improvements at every pair of floors, independent of the ceiling", () => {
  const search = buildFrontier(fleet, at);
  const choices = enumerate([]);
  for (let eligible = 0; eligible <= 6; eligible++) {
    for (let within = 0; within <= 6; within++) {
      const exact = capacitySteps(search, { eligible, within });
      let best = Infinity;
      const steps = [];
      for (let days = 0; days <= 72; days++) {
        const value = Math.min(...choices.filter(([d, e, w]) => d === days && e >= eligible && w >= within).map(r => r[3]));
        if (value < best) steps.push([days, best = value]);
      }
      assert.deepEqual(exact.map(r => [r.days, r.impact]), steps);
    }
  }
});

test("twelve fully flexible releases use bounded states even with over 16 million possible mixes", () => {
  const large = Array.from({ length: 12 }, (_, i) => ({ ...fleet[0], service: "Service " + i, capacityDays: 6, evidence: [] }));
  const search = buildFrontier(large, at);
  assert.equal(search.combinations, 4 ** 12);
  const all = solveTargets(search, { eligible: 0, within: 12, impact: Number.MAX_SAFE_INTEGER });
  assert.equal(all.days, 24);
  assert.deepEqual(search, buildFrontier(large, at));
});

test("saved custom plans preserve actions but re-evaluate eligibility and reject impossible allocations on either side", () => {
  const data = sessionFile(planFleet(fleet, at, config), config, comparison);
  assert.equal(data.version, 2);
  const later = "2027-12-24T08:00:00.000Z";
  const saved = readSession(data, later);
  const refreshed = planFleet(saved.scenarios, later, saved.settings);
  assert.equal(refreshed.totals.eligibleAfter, 0);
  assert.equal(refreshed.totals.after, 118000);
  assert.throws(() => readSession({ ...data, version: 1 }, at));
  for (const side of ["settings", "comparison"]) {
    for (const edit of [{ days: 7 }, { locked: [4] }, { actions: ["current"] }, { actions: {} },
      { actions: ["defer", ...hit.actions.slice(1)] }, { actions: ["isolate","both", ...hit.actions.slice(2)], days: 72 }]) {
      assert.throws(() => readSession({ ...data, [side]: { ...config, ...edit } }, at));
    }
  }
});

test("the terminal reproduces the browser result without names and distinguishes original custom goals from a budget override", () => {
  const data = sessionFile(planFleet(fleet, at, config), config, comparison);
  function run(...args) {
    const proc = spawnSync(process.execPath, ["tools/plan-releases.mjs", "-", "--exercise", "--as-of", at, "--exact", ...args],
      { input: JSON.stringify(data), encoding: "utf8" });
    assert.equal(proc.stderr, "");
    assert.doesNotMatch(proc.stdout, /Global Sign-in|auth-241|Identity SRE/);
    return [proc.status, JSON.parse(proc.stdout)];
  }
  const [status, report] = run("--minimum-eligible", "4");
  assert.equal(status, 0);
  assert.equal(report.firstPresetDays, 10);
  assert.deepEqual(report.earliest.changes.map(c => c.index), [1, 5]);
  const [short, result] = run("--days", "0");
  assert.equal(short, 1);
  assert.equal(result.savedAllocation.used, 8);
  assert.equal(result.goals.impact, 118000);
  assert.equal(result.days, 0);
  const [impossible, fail] = run("--minimum-eligible", "6");
  assert.equal(impossible, 1);
  assert.equal(fail.earliest, null);
});
