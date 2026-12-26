import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createScenario, evaluateScenario } from "../src/release-model.js";
import { createFleet, planFleet, releaseChoices, withinLimit, fleetFile } from "../src/fleet-model.js";
import { buildFrontier, scorePlan, shockBounds, solveTargets } from "../src/frontier.js";
import { policyCurves, readSession, sessionFile } from "../src/strategy.js";
import { proposalPressure, marginData } from "../src/outlook.js";

const at = "2026-12-26T08:00:00.000Z";
const fleet = createFleet(at);
const working = { objective: "limits", days: 8, locked: [] };
const plan = planFleet(fleet, at, working);
const point = { traffic: 2000, recovery: 1000 };
const goals = { eligible: 3, within: 6, impact: 180000 };
const stress = { traffic: 2000, recovery: 2000 };
const strict = { ...goals, eligible: 5 };
const alternative = solveTargets(buildFrontier(fleet, at, [], stress), strict);
const config = { objective: "custom", days: alternative.days, locked: [], actions: alternative.actions };
const file = sessionFile(plan, working, config, stress, strict);

test("pressure bars and both release curves preserve the actual stress boundary", () => {
  const { rows, shock, missed } = proposalPressure(plan);
  assert.deepEqual(shock, point);
  assert.equal(rows.length, 6);
  assert.deepEqual(missed.map(row => [row.index, row.impact, row.cap]), [[0, 52800, 45000]]);
  const [a, b] = marginData(plan.rows[0], 2000, 1000, 6000);
  assert.deepEqual([a.point.impact, b.point.impact], [158400, 52800]);
  assert.deepEqual([a.crossing, b.crossing], [0, 228]);
  assert.equal(marginData(plan.rows[0], 1250, 0, 6000)[1].point.impact, 45000);
  assert.equal(marginData(plan.rows[0], 1251, 0, 6000)[1].point.impact, 45004);
  assert.equal(proposalPressure(planFleet([createScenario("defer", at)], at)).rows.length, 0);
});

test("a common domain handles exhausted input ranges and deferred releases", () => {
  const edge = { ...fleet[0], rpm: 1e9, recoveryMin: 525600 };
  const capped = planFleet([edge], at);
  const zero = { traffic: 0, recovery: 0 };
  assert.deepEqual(shockBounds(capped), { maxTraffic: 0, maxRecovery: 0 });
  assert.deepEqual(proposalPressure(capped).shock, zero);
  assert.deepEqual(buildFrontier([edge], at, [], zero), buildFrontier([edge], at));
  for (const value of [-1, NaN, 1.2, 30001, "1", 1]) {
    assert.throws(() => scorePlan(capped, { ...zero, traffic: value }), RangeError);
    assert.throws(() => buildFrontier([edge], at, [], { ...zero, recovery: value }), RangeError);
  }
  const deferred = planFleet([{ ...edge, mode: "defer" }], at);
  assert.deepEqual(scorePlan(deferred, point), { impact: 0, eligible: 0, within: 0 });
});

// Rescore every intervention with the release evaluator as an independent
// oracle. Use inputs with exact integral scaling at the selected shock.
test("the solver covers the Cartesian product even where stress changes which actions are efficient", () => {
  for (const shock of [point, stress, { traffic: 30000, recovery: 25000 }]) {
    const menus = releaseChoices(fleet, at);
    const outcomes = menus.reduce((prior, menu) => menu.flatMap(({ proposed, projected, option }) => {
      const r = evaluateScenario({ ...proposed, rpm: proposed.rpm * (10000 + shock.traffic) / 10000,
        recoveryMin: proposed.recoveryMin * (10000 + shock.recovery) / 10000 }, at);
      assert.deepEqual(r.issues, []);
      return prior.map(([d, e, w, i]) => [d + option.days, e + Number(projected.status === "eligible"),
        w + Number(withinLimit(r)), i + r.impact]);
    }), [[0, 0, 0, 0]]);
    const expected = new Set(outcomes.filter(([d,e,w,i]) => !outcomes.some(([D,E,W,I]) =>
      D <= d && E >= e && W >= w && I <= i && (D < d || E > e || W > w || I < i))).map(String));
    const result = buildFrontier(fleet, at, [], shock);
    assert.equal(result.combinations, outcomes.length);
    assert.equal(result.frontier.length, expected.size);
    for (const { days, actions, ...metrics } of result.frontier) {
      assert.ok(expected.has([days, metrics.eligible, metrics.within, metrics.impact].join()));
      const chosen = planFleet(fleet, at, { objective: "custom", days, actions });
      assert.deepEqual(scorePlan(chosen, shock), metrics);
    }
  }
});

test("stress on a preset scores the original actions at every capacity, including locks", () => {
  const locked = [4];
  for (const { objective, days, used, ...score } of policyCurves(fleet, at, locked, point)) {
    const original = planFleet(fleet, at, { objective, locked, days });
    assert.equal(used, original.daysUsed);
    assert.deepEqual(scorePlan(original, point), score);
  }
});

test("session v3 validates stress and goals and recalculates on a later clock", () => {
  assert.equal(file.version, 3);
  assert.deepEqual(readSession(file, at).goals, strict);
  assert.equal(alternative.days, 16);
  assert.equal(alternative.impact, 79200);
  const then = "2027-12-26T08:00:00.000Z";
  const restored = readSession(file, then);
  assert.deepEqual(scorePlan(planFleet(restored.scenarios, then, restored.comparison), restored.stress),
    { eligible: 0, within: 6, impact: 79200 });
  for (const edit of [{ version: 2 }, { goals: null }, { stress: null }, { stress: { ...stress, extra: 1 } },
    { goals: { ...goals, within: 7 } }, { goals: { ...goals, eligible: 1.2 } },
    { goals: { ...goals, impact: -1 } }, { stress: { ...stress, traffic: 30001 } }]) {
    assert.throws(() => readSession({ ...file, ...edit }, at));
  }
});

function run(status, data, args) {
  const r = spawnSync(process.execPath, ["tools/plan-releases.mjs", "-", "--exercise", "--as-of", at, ...args],
    { input: JSON.stringify(data), encoding: "utf8" });
  assert.equal(r.status, status, r.stderr);
  assert.equal(status === 2 ? r.stdout : r.stderr, "");
  assert.doesNotMatch(r.stdout + r.stderr, /Global Sign-in|Identity SRE|auth-241/);
  return JSON.parse(status === 2 ? r.stderr : r.stdout);
}

test("CLI reproduces the 8, 10 and 12 day trade-off and supports a different saved test", () => {
  const r = run(1, fleetFile(fleet), ["--traffic-bps", "2000", "--recovery-bps", "1000"]);
  assert.deepEqual(r.goals, goals);
  assert.deepEqual(r.stress.working, { impact: 237600, within: 5, eligible: 3 });
  assert.equal(r.stress.firstCoverageDays, 10);
  assert.deepEqual([r.earliest.days, r.earliest.impact, r.earliest.base.impact], [12, 92400, 70000]);
  const saved = run(1, file, ["--saved-stress"]);
  assert.deepEqual(saved.goals, strict);
  assert.equal(saved.earliest.days, 16);
  const b = run(0, file, ["--saved-stress", "--plan-b"]);
  assert.deepEqual(b.stress.working, { impact: 79200, eligible: 5, within: 6 });
  const override = run(0, file, ["--saved-stress", "--minimum-eligible", "3", "--days", "14"]);
  assert.equal(override.goals.eligible, 3);
  assert.equal(override.goals.within, 6);
  assert.equal(override.goals.impact, 180000);
});

test("CLI rejects conflicting inputs and points outside the evaluator domain", () => {
  for (const args of [["--saved-stress", "--traffic-bps", "0"], ["--recovery-bps", "0.1"], ["--traffic-bps", "30001"]]) {
    assert.equal(run(2, file, args).error, "arguments");
  }
  assert.equal(run(2, fleetFile(fleet), ["--saved-stress"]).error, "arguments");
  const deferred = fleetFile([createScenario("defer", at)]);
  assert.equal(run(2, deferred, ["--traffic-bps", "0"]).error, "inactive");
  const edge = fleetFile([{ ...fleet[0], rpm: 1e9 }]);
  assert.equal(run(2, edge, ["--traffic-bps", "1"]).error, "stress");
});
