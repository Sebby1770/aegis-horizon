import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { historicalSample, previewHistorical } from "../src/historical.js";

const today = "2026-12-06T00:00:00Z";
const preview = batch => previewHistorical(batch, today);
function single() {
  const batch = historicalSample();
  batch.cases.length = 1;
  return batch;
}

describe("historical replay", () => {
  it("compares ten fixed exercises fairly, including a miss and a simpler forecast that wins", () => {
    const batch = historicalSample();
    const original = structuredClone(batch);
    const r = preview(batch);
    assert.deepEqual(r.errors, []);
    assert.equal(r.synthetic, true);
    assert.deepEqual(batch, original);
    assert.deepEqual(r, preview(JSON.parse(JSON.stringify(batch))));
    assert.deepEqual(r.classes.map(c => [c.serviceClass, c.count, c.modelError, c.baselineError, c.missed]), [
      ["Identity", 5, 22112, 33432, 1], ["Search", 5, 3718, 25314, 0]
    ]);
    assert.equal(r.totals.modelError, 12915);
    assert.equal(r.totals.baselineError, 29373);
    assert.deepEqual(r.rows.filter(row => row.missed).map(row => row.id), ["Identity-3"]);
    const miss = r.rows[2];
    assert.deepEqual([miss.predicted, miss.baseline, miss.actual, miss.cap], [30000, 10000, 58080, 45000]);
    assert.ok(Math.abs(r.rows[3].baselineError) < Math.abs(r.rows[3].error));
  });

  it("keeps observed results out of forecasts and treats equality as within the limit", () => {
    const batch = historicalSample();
    const before = preview(batch).rows[2];
    Object.assign(batch.cases[2].observed, { failedRequests: 45000, rpm: 10, recoveryMin: 90, failurePct: 0, exposurePct: 0 });
    const after = preview(batch).rows[2];
    for (const k of ["status", "cap", "predicted", "baseline", "reasons"]) assert.deepEqual(after[k], before[k]);
    assert.equal(after.error, -15000);
    assert.equal(after.missed, false);
    assert.equal(after.drift.rpm, -99990);
  });

  it("computes observed-minus-modeled drift using only measured assumptions", () => {
    const batch = single();
    delete batch.cases[0].observed.rpm;
    batch.cases[0].observed.failurePct = null;
    const r = preview(batch);
    assert.deepEqual(r.totals.drift, {
      rpm: { count: 0, mean: null }, exposurePct: { count: 1, mean: -2 },
      failurePct: { count: 0, mean: null }, recoveryMin: { count: 1, mean: 1 }
    });
    assert.deepEqual(r.classes[0].drift, r.totals.drift);
  });

  it("rejects future information, misordered event times and observations outside the snapshot", () => {
    const mutations = [
      c => { c.eventAt = c.cutoff; },
      c => { c.cutoff = "2026-02-30T08:00:00Z"; },
      c => { c.observed.at = c.cutoff; },
      c => { c.observed.at = "2027-01-01T00:00:00Z"; },
      c => { c.scenario.window.end = c.eventAt; },
      c => { c.scenario.policy.effectiveAt = c.eventAt; },
      c => { c.scenario.evidence[0].reviewedAt = c.eventAt; },
      c => { c.scenario.evidence[0].service = "Not in scope"; },
      c => { c.scenario.evidence[0].unit = "seconds"; }
    ];
    for (const mutate of mutations) {
      const batch = single();
      mutate(batch.cases[0]);
      assert.match(preview(batch).errors[0], /^Case 1\./);
    }
    assert.ok(previewHistorical(single(), "bad date").errors.length);
  });

  it("requires a single, explicitly identified dataset and blocks relabeled exercise proof", () => {
    const batch = single();
    batch.synthetic = false;
    assert.ok(preview(batch).errors.length);
    const { scenario } = batch.cases[0];
    scenario.synthetic = false;
    assert.ok(preview(batch).errors.length);
    for (const proof of scenario.evidence) proof.synthetic = false;
    assert.ok(preview(batch).errors.length);
    for (const proof of scenario.evidence) {
      proof.source = "Archived review";
      proof.digest = "a".repeat(64);
    }
    const result = preview(batch);
    assert.deepEqual(result.errors, []);
    assert.equal(result.synthetic, false);
    assert.equal(result.totals.count, 1);
  });

  it("rejects an entire faulty batch with row diagnostics, preserving difficult but valid holds", () => {
    const batch = historicalSample();
    batch.cases[0].scenario.evidence = [];
    assert.equal(preview(batch).rows[0].status, "hold");
    batch.cases[1].id = batch.cases[0].id;
    batch.cases[3].observed.failedRequests = -1;
    batch.cases[4].observed.rpm = Infinity;
    batch.cases[7].observed.exposurePct = 101;
    batch.cases[8].serviceClass = "<img>";
    batch.cases[9].customerEmail = "unexpected";
    const result = preview(batch);
    assert.deepEqual(result.errors.map(e => e.split(".")[0]), ["Case 2", "Case 4", "Case 5", "Case 8", "Case 9", "Case 10"]);
    assert.equal(result.totals, undefined);
    for (const patch of [{ version: 2 }, { modelVersion: "9" }, { unknown: "extra" }, { cases: [] },
      { cases: Array(101).fill(batch.cases[0]) }]) {
      assert.ok(preview({ ...batch, ...patch }).errors.length);
    }
  });
});
