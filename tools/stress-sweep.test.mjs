import assert from "node:assert/strict";
import test from "node:test";
import { evaluateScenario } from "../src/release-model.js";
import { createFleet, planFleet, withinLimit } from "../src/fleet-model.js";
import { buildSweep, inspectSweep, sweepReport, sweepScenario, sweepScopes } from "../src/stress-sweep.js";

const asOf = "2026-12-24T08:00:00.000Z";
const plan = cases => planFleet(cases ?? createFleet(asOf), asOf);

test("all 49 paired shocks match full release evaluations and preserve the input windows", () => {
  const portfolio = plan();
  const before = JSON.stringify(portfolio);
  const sweep = buildSweep(portfolio);
  assert.equal(sweep.cells.length, 49);
  for (const cell of sweep.cells) {
    for (const view of ["current", "proposed"]) {
      const base = view === "current" ? "scenario" : "proposed";
      const evaluations = cell[view].cases.map(({ index }) => {
        const copy = sweepScenario(sweep, cell, view, index);
        const original = portfolio.rows[index][base];
        assert.equal(copy.rpm, Math.round(original.rpm * (1 + cell.traffic / 10000) * 1e6) / 1e6);
        assert.equal(copy.recoveryMin, Math.round(original.recoveryMin * (1 + cell.recovery / 10000) * 1e6) / 1e6);
        assert.deepEqual(copy.window, original.window);
        assert.deepEqual(copy.evidence, original.evidence);
        assert.notEqual(copy.evidence, original.evidence);
        const result = evaluateScenario(copy, asOf);
        assert.deepEqual(result.issues, []);
        return result;
      });
      assert.equal(cell[view].impact, evaluations.reduce((sum, r) => sum + r.impact, 0));
      assert.equal(cell[view].impactMin, evaluations.reduce((sum, r) => sum + r.impactMin, 0));
      assert.equal(cell[view].within, evaluations.filter(withinLimit).length);
    }
  }
  assert.equal(JSON.stringify(portfolio), before);
});

test("at the 12.50% boundary a single basis point moves Global Sign-in over its limit", () => {
  const sweep = buildSweep(plan());
  const origin = inspectSweep(sweep, 0, 0);
  assert.deepEqual(origin.current.cases.map(t => t.crossing), [0, 0, 667, 3334, 5001, null]);
  assert.deepEqual(origin.proposed.cases.map(t => t.crossing), [1251, 3334, 5001, 5001, null, null]);
  const last = inspectSweep(sweep, 1250, 0);
  const next = inspectSweep(sweep, 1251, 0);
  assert.equal(last.proposed.within, 6);
  assert.equal(next.proposed.within, 5);
  assert.equal(last.proposed.cases[0].impact, 45000);
  assert.equal(next.proposed.cases[0].impact, 45004);
  const copy = sweepScenario(sweep, next, "proposed", 0);
  assert.equal(copy.rpm, 112510);
  assert.equal(copy.recoveryMin, 5);
  assert.match(copy.sources.traffic, /12\.51%/);
  assert.equal(copy.evidence.find(e => e.claim === "recovery").value, 15);
  assert.equal(evaluateScenario(copy, asOf).status, "hold");
});

test("binary search for the first breach agrees with a linear scan at every recovery step", () => {
  const sweep = buildSweep(plan(), { span: 30 });
  for (const recovery of sweep.recovery) {
    const selected = inspectSweep(sweep, 0, recovery);
    for (const view of ["current", "proposed"]) {
      for (const row of selected[view].cases) {
        const s = sweepScenario(sweep, selected, view, row.index);
        const { exposurePct, cap } = evaluateScenario(s, asOf);
        let first = null;
        for (let bp = 0; bp <= 3000; bp++) {
          // This exercise has rates divisible by 10,000 and whole percentage inputs.
          const scaled = BigInt(s.rpm / 10000 * (10000 + bp)) * BigInt(exposurePct) *
            BigInt(s.failurePct) * BigInt(Math.round(s.recoveryMin * 1e6));
          if (scaled > BigInt(cap) * 10000n * 1000000n) { first = bp; break; }
        }
        assert.equal(row.crossing, first);
      }
    }
  }
});

test("shared scopes count releases once, ignore optional paths and remain paired across isolation", () => {
  const cases = createFleet(asOf);
  cases[1].dependencies.push({ ...cases[0].dependencies[2] });
  const portfolio = plan(cases);
  assert.deepEqual(sweepScopes(portfolio), ["Session service", "Ledger API", "Product index"].map(name => ({ name, count: 2 })));
  const sweep = buildSweep(portfolio, { dependency: "Ledger API" });
  const selected = inspectSweep(sweep, 0, 0);
  assert.equal(selected.current.impact, 64000);
  assert.equal(selected.proposed.impact, 16000);
  assert.equal(selected.current.within, 1);
  assert.equal(selected.proposed.within, 2);
  cases[2].mode = "defer";
  assert.throws(() => buildSweep(plan(cases), { dependency: "Ledger API" }), /shared upstream/);
  assert.equal(buildSweep(plan(cases)).rows.length, 5);
  assert.equal(buildSweep(plan(cases.map(row => ({ ...row, mode: "defer" })))), null);
});

test("uncertain overlap, exhausted budgets and zero impact remain distinct", () => {
  const [s] = createFleet(asOf);
  s.overlapPct = null;
  s.window.spent = 1712000;
  const sweep = buildSweep(plan([s]));
  const single = inspectSweep(sweep, 0, 0).current;
  assert.deepEqual([single.impactMin, single.impact, single.uncertain, single.within], [105000, 120000, 1, 0]);
  assert.equal(single.cases[0].cap, 112000);
  assert.equal(single.cases[0].crossing, 0);
  s.failurePct = 0;
  assert.equal(inspectSweep(buildSweep(plan([s])), 0, 0).current.cases[0].crossing, null);
  s.policy.allocationPct = 0;
  const empty = inspectSweep(buildSweep(plan([s])), 0, 0).current.cases[0];
  assert.equal(empty.band, "empty");
  assert.equal(empty.crossing, 0);
});

test("common bounds avoid clipping individual workloads and scale tiny fractions only once", () => {
  const [s] = createFleet(asOf);
  s.recoveryMin = 525600;
  s.rpm = 1e9;
  const sweep = buildSweep(plan([s]));
  assert.equal(sweep.cells.length, 1);
  assert.equal(sweep.maxTraffic, 0);
  assert.equal(sweep.maxRecovery, 0);
  assert.throws(() => inspectSweep(sweep, 1, 0), RangeError);
  assert.throws(() => inspectSweep(sweep, 0, .1), RangeError);
  assert.throws(() => buildSweep(plan([s]), { span: 61 }), RangeError);
  s.rpm = 999700000;
  const partial = buildSweep(plan([s]));
  assert.deepEqual(partial.traffic, [0, 1, 2, 3]);
  s.rpm = s.recoveryMin = .000001;
  const micro = inspectSweep(buildSweep(plan([s])), 5000, 4999).current.cases[0];
  assert.deepEqual([micro.rpm, micro.recoveryMin], [.000002, .000001]);
});

test("reports include both strategies and exact selected thresholds with no release identifiers", () => {
  const sweep = buildSweep(plan(), { dependency: "Session service" });
  const report = sweepReport(sweep, inspectSweep(sweep, 1251, 0));
  assert.equal(report.samples.length, 49);
  assert.deepEqual(report.releases, [1, 2]);
  assert.deepEqual(report.selected, { traffic: 1251, recovery: 0 });
  assert.equal(report.thresholds.length, 4);
  assert.equal(report.thresholds.find(row => row.release === 1 && row.view === "proposed").firstTrafficBreach, 1251);
  assert.doesNotMatch(JSON.stringify(report), /Global Sign-in|Session service|Identity SRE|auth-241|digest|owner|source/);
});
