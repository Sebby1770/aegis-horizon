import test from "node:test";
import assert from "node:assert/strict";
import { createScenario, evaluateScenario, withMode } from "../src/release-model.js";
import {
  createFleet, fleetFile, MAX_DAYS, MAX_RELEASES, planFleet, readFleet, validateFleet, withinLimit
} from "../src/fleet-model.js";

const time = "2026-12-17T01:00:00.000Z";
const later = "2026-12-18T00:00:00.000Z";

test("six independent windows model three shared dependencies and an expired rehearsal", () => {
  const cases = createFleet(time);
  assert.deepEqual(cases[0], createScenario("shared", time));
  assert.deepEqual(cases.map(s => s.dependencies.find(e => e.shared).to),
    ["Session service", "Session service", "Ledger API", "Ledger API", "Product index", "Product index"]);
  assert.equal(new Set(cases.map(s => s.window)).size, 6);
  const plan = planFleet(cases, time);
  assert.deepEqual(plan.rows.map(r => r.result.status), ["hold", "eligible", "hold", "eligible", "eligible", "hold"]);
  assert.deepEqual(plan.rows[5].result.evidence.map(e => e.status), ["expired", "expired"]);
  assert.deepEqual(plan.rows.map(r => r.option.id), ["recover", "current", "isolate", "current", "recover", "current"]);
  assert.equal(plan.daysUsed, 8);
  assert.deepEqual(plan.totals, {
    before: 508000, after: 180000, withinBefore: 4, withinAfter: 6, eligibleBefore: 3, eligibleAfter: 3
  });
  const impact = planFleet(cases, time, { objective: "impact" });
  assert.deepEqual(impact.totals, { ...plan.totals, after: 113000, withinAfter: 5 });
  assert.equal(impact.rows[2].projected.status, "hold");
  assert.equal(impact.rows[2].projected.impact, 30000);
});

test("meeting a numerical ceiling does not supply new recovery evidence", () => {
  const cases = createFleet(time);
  const before = structuredClone(cases);
  const plan = planFleet(cases, time);
  const signIn = plan.rows[0];
  assert.equal(signIn.proposed.recoveryMin, 5);
  assert.equal(signIn.proposed.evidence.find(row => row.claim === "recovery").value, 15);
  assert.equal(signIn.projected.status, "hold");
  assert.ok(withinLimit(signIn.projected));
  assert.equal(plan.rows[2].proposed.mode, "isolated");
  assert.equal(plan.rows[2].proposed.evidence[0].expiresAt, cases[2].evidence[0].expiresAt);
  const aged = planFleet(cases, later);
  assert.equal(aged.totals.eligibleAfter, 0);
  assert.equal(aged.totals.withinAfter, 6);
  assert.deepEqual(cases, before);
});

test("a real service changing rollout mode cannot take proof from its previous mode", () => {
  const original = createFleet(time)[2];
  const s = { ...original, synthetic: false, evidence: original.evidence.map(e =>
    ({ ...e, synthetic: false, digest: "d".repeat(64) })) };
  const [change] = planFleet([s], time, { days: 4 }).rows;
  assert.equal(change.option.id, "isolate");
  assert.equal(change.projected.impact, 12000);
  assert.deepEqual(change.proposed.evidence, s.evidence);
  assert.ok(change.projected.evidence.every(row => row.status === "mismatch"));
  assert.equal(change.projected.status, "hold");
});

test("a lock preserves a plan, individual capacity is a hard limit and unused days carry no value", () => {
  const cases = createFleet(time);
  cases[0].capacityDays = 1.999;
  const plan = planFleet(cases, time, { days: MAX_DAYS, locked: [2, 4] });
  for (const i of [0, 2, 4]) {
    assert.equal(plan.rows[i].option.id, "current");
    assert.deepEqual(plan.rows[i].proposed, cases[i]);
  }
  assert.equal(plan.daysUsed, 8);
  assert.ok(plan.rows.every(row => row.option.days <= row.scenario.capacityDays));
  assert.deepEqual(planFleet(cases, time, { days: 0 }).totals,
    planFleet(cases, time, { locked: cases.map((_, i) => i) }).totals);
  assert.equal(planFleet(cases, time, { days: 1 }).daysUsed, 0);
});

test("deferral, no rollout, no modeled fault and no allocation remain distinct", () => {
  const cases = createFleet(time).slice(0, 4);
  cases[0] = withMode(cases[0], "defer");
  cases[1] = { ...withMode(cases[1], "full"), rolloutPct: 0, overlapPct: 0 };
  cases[2] = { ...cases[2], failurePct: 0 };
  cases[3] = { ...cases[3], policy: { ...cases[3].policy, allocationPct: 0 } };
  const plan = planFleet(cases, time, { days: MAX_DAYS });
  assert.deepEqual(plan.rows.map(r => r.option.id), ["current", "recover", "current", "recover"]);
  assert.equal(plan.rows[0].projected.status, "defer");
  assert.equal(plan.rows[1].proposed.mode, "full");
  assert.equal(plan.rows[2].projected.impact, 0);
  assert.equal(plan.rows[3].projected.cap, 0);
  assert.deepEqual(plan.rows.map(row => withinLimit(row.projected)), [false, false, true, false]);
});

test("unknown overlap uses the upper bound and keeps both ends of the interval", () => {
  const s = { ...createFleet(time)[0], overlapPct: null };
  const plan = planFleet([s], time, { days: 2 });
  assert.deepEqual([plan.totals.before, plan.totals.after], [120000, 40000]);
  const { result, projected } = plan.rows[0];
  assert.deepEqual([result.impactMin, projected.impactMin], [105000, 35000]);
  assert.equal(projected.status, "hold");
});

test("integer aggregation stays exact for maximum traffic and whole-request rounding", () => {
  const cases = Array.from({ length: MAX_RELEASES }, (_, i) => ({
    ...createScenario("full", time), service: "Service " + i,
    rpm: 1e9, recoveryMin: 525600, failurePct: 100, capacityDays: 0, evidence: []
  }));
  const maximum = planFleet(cases, time);
  assert.equal(maximum.totals.after, 6307200000000000);
  assert.ok(Number.isSafeInteger(maximum.totals.after));
  for (const s of cases) { s.rpm = 0.000001; s.recoveryMin = 1; }
  assert.equal(planFleet(cases, time).totals.before, MAX_RELEASES);
});

// Enumerate choices directly using the signed evaluator. No capacity table,
// pruning by dominance or reuse of the planner's comparison function.
function enumerate(cases, locked) {
  const menus = cases.map((s, i) => {
    const choices = [[0, s]];
    if (!locked.includes(i) && s.mode !== "defer") {
      const recoveryMin = Math.min(5, s.recoveryMin);
      choices.push([2, { ...s, recoveryMin }]);
      if (s.rolloutPct > 0) {
        const isolated = withMode(s, "isolated");
        choices.push([4, isolated], [6, { ...isolated, recoveryMin }]);
      }
    }
    return choices.filter(([cost]) => cost <= s.capacityDays).map(([cost, next]) => {
      const r = evaluateScenario(next, time);
      return { cost, eligible: Number(r.status === "eligible"), count: r.impact, fits: next.mode !== "defer" && r.cap > 0 && r.headroom >= 0 ? 1 : 0 };
    });
  });
  return menus.reduce((prefixes, menu) => prefixes.flatMap(prefix => menu.map(option => ({
    days: prefix.days + option.cost, eligible: prefix.eligible + option.eligible, impact: prefix.impact + option.count, within: prefix.within + option.fits
  }))), [{ days: 0, impact: 0, within: 0, eligible: 0 }]);
}

test("all objectives match an independent exhaustive search at every capacity", () => {
  const cases = createFleet(time);
  for (const locked of [[], [0, 2]]) {
    const combinations = enumerate(cases, locked);
    for (const objective of ["limits", "impact", "review"]) {
      combinations.sort((a, b) => objective === "review"
        ? b.eligible - a.eligible || b.within - a.within || a.impact - b.impact || a.days - b.days
        : objective === "limits"
        ? b.within - a.within || a.impact - b.impact || a.days - b.days
        : a.impact - b.impact || b.within - a.within || a.days - b.days);
      const plan = planFleet(cases, time, { objective, locked });
      assert.equal(plan.frontier.length, MAX_DAYS + 1);
      for (let days = 0; days <= MAX_DAYS; days++) {
        const optimal = combinations.find(option => option.days <= days);
        const { eligible, ...expected } = optimal;
        assert.deepEqual(plan.frontier[days], { ...expected, days });
        if (objective === "review") assert.equal(plan.outcomes[days].eligible, eligible);
        if (days <= 25 || days === MAX_DAYS) {
          const result = planFleet(cases, time, { days, objective, locked });
          assert.deepEqual({ impact: result.totals.after, within: result.totals.withinAfter, days: result.daysUsed }, expected);
          assert.equal(result.daysUsed, result.rows.reduce((sum, row) => sum + row.option.days, 0));
        }
      }
    }
  }
});

test("ties use less effort first and stable input order for indistinguishable plans", () => {
  const a = createScenario("shared", time);
  const b = { ...a, service: "Another service" };
  const result = planFleet([a, b], time, { days: 2 });
  assert.deepEqual(result.rows.map(row => row.option.id), ["recover", "current"]);
  const smaller = { ...a, sharedPct: 10 };
  assert.equal(planFleet([smaller], time).daysUsed, 2);
});

test("a fleet file carries raw scenarios only, independently of later edits", () => {
  const original = createFleet(time);
  const file = fleetFile(original);
  assert.deepEqual(Object.keys(file), ["kind", "version", "model", "scenarios"]);
  const loaded = readFleet(JSON.parse(JSON.stringify(file)), later);
  assert.deepEqual(loaded, original);
  loaded[0].window.spent = 0;
  original[0].evidence.length = 0;
  assert.equal(file.scenarios[0].window.spent, 1980000);
  assert.equal(file.scenarios[0].evidence.length, 2);
  assert.equal(planFleet(readFleet(file, later), later).totals.eligibleBefore, 0);
});

test("reject invalid scopes, forged summaries, mixed data and duplicate identities atomically", () => {
  for (const corrupt of [
    file => file.kind = "review",
    file => file.model = "unknown",
    file => file.version = 2,
    file => file.signature = "untrusted",
    file => file.scenarios[0].assessment = { status: "eligible" },
    file => file.scenarios[1].evidence[0].status = "current",
    file => file.scenarios[1].evidence[0].synthetic = false,
    file => file.scenarios[2] = { ...file.scenarios[2], synthetic: false, evidence: [] },
    file => file.scenarios[3].dependencies[0].extra = true,
    file => file.scenarios[4].window.end = later,
    file => file.scenarios[4].policy.allocationPct = 101,
    file => file.scenarios[5].evidence[0].digest = "bad",
    file => file.scenarios[1] = { ...file.scenarios[0], service: " GLOBAL   SIGN-IN ", build: "AUTH-241" },
    file => file.scenarios.push(null)
  ]) {
    const file = fleetFile(createFleet(time));
    corrupt(file);
    assert.throws(() => readFleet(file, time));
  }
  const first = createFleet(time)[0];
  assert.doesNotThrow(() => validateFleet([first, { ...first, build: "auth-242" }], time));
  assert.throws(() => validateFleet([], time));
  assert.throws(() => validateFleet(Array(MAX_RELEASES + 1).fill(first), time));
  assert.throws(() => validateFleet([first], "2026-02-30T10:00:00Z"));
});

test("files must fit the shared 2 MB import limit even after pretty printing", () => {
  const cases = createFleet(time);
  for (const s of cases) {
    s.evidence = Array.from({ length: 200 }, (_, i) => ({
      ...s.evidence[0], id: "evidence-" + i, reviewer: "界".repeat(240), source: "界".repeat(240)
    }));
  }
  assert.throws(() => fleetFile(cases), /2 MB/);
});

test("planner rejects invalid objectives, capacities and locks", () => {
  const cases = createFleet(time);
  for (const days of [1.2, -1, MAX_DAYS + 1, "4", NaN, Infinity]) {
    assert.throws(() => planFleet(cases, time, { days }));
  }
  for (const locked of [null, {}, [2, 2], [-1], ["1"], [6], [1.25]]) {
    assert.throws(() => planFleet(cases, time, { locked }));
  }
  assert.throws(() => planFleet(cases, time, { objective: "rank" }));
});
