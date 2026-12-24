import test from "node:test";
import assert from "node:assert/strict";
import { createFleet, validateFleet } from "../src/fleet-model.js";
import { duplicateRelease, editRelease, newRelease, portfolioPreview, releasePreview } from "../src/portfolio-editor.js";

const clock = "2026-12-24T08:00:00.000Z";
const later = "2026-12-25T08:00:00.000Z";

test("a new operational entry starts without claims, sample inputs or implied policy", () => {
  const row = newRelease();
  assert.equal(row.input.synthetic, false);
  assert.equal(row.input.rpm, null);
  assert.equal(row.input.window.start, "");
  assert.equal(row.input.policy.allocationPct, null);
  assert.deepEqual(row.input.dependencies, []);
  assert.deepEqual(row.input.evidence, []);
  assert.throws(() => portfolioPreview([row], clock), /service/);
});

test("typed operational inputs are checked and remain on hold without observations", () => {
  const row = newRelease();
  Object.assign(row.input, {
    service: "Billing", environment: "production", build: "v1", owner: "Ops", mode: "isolated",
    rpm: 150, rolloutPct: 10, sharedPct: 0, overlapPct: null, failurePct: 10, recoveryMin: 5, capacityDays: 3,
    window: { start: "2026-12-01T00:00:00Z", end: clock, sloPct: 99.9, requests: 1000000, spent: 200 },
    policy: { owner: "Director", version: "v3", allocationPct: 10 },
    dependencies: [{ from: "Billing", to: "Inventory", required: true, shared: false, fallbackPct: 0, source: "Catalog" }],
    sources: { traffic: "Window", budget: "Policy", scope: "Map", failure: "Assumption", recovery: "Goal" }
  });
  const preview = portfolioPreview([row], clock);
  assert.equal(preview.eligible, 0);
  assert.equal(preview.impact, 8);
  assert.equal(preview.entries[0].result.cap, 80);
  assert.equal(preview.entries[0].result.status, "hold");
  assert.deepEqual(preview.scenarios[0].evidence, []);
  row.input.window.end = later;
  assert.throws(() => portfolioPreview([row], clock), /completed traffic/);
});

test("untouched imported policy, graph and evidence survive changes and reordering", () => {
  const examples = createFleet(clock);
  examples[0].connectorError = true;
  examples[0].policy.effectiveAt = "2026-12-01T00:00:00+10:00";
  examples[0].policy.expiresAt = later;
  const saved = structuredClone(examples);
  const draft = examples.map(editRelease);
  draft[1].input.owner = "New release owner";
  draft.reverse();
  const output = portfolioPreview(draft, clock);
  assert.deepEqual(output.scenarios.at(-1), saved[0]);
  assert.equal(output.scenarios.at(-2).owner, "New release owner");
  assert.equal(output.removed, 0);
  output.scenarios.at(-1).policy.owner = "Changed";
  assert.deepEqual(examples, saved);
  assert.deepEqual(draft.at(-1).input, saved[0]);
});

test("scope changes cannot reuse observations, while identical edits restore them", () => {
  const [, s] = createFleet(clock);
  const row = editRelease(s);
  assert.equal(releasePreview(row, clock).result.status, "eligible");
  for (const update of [
    { build: "new" }, { service: "new" }, { environment: "staging" }, { mode: "isolated" },
    { sharedPct: 30 }, { rolloutPct: 6 }, { overlapPct: null },
    { dependencies: [] }, { sources: { ...s.sources, recovery: "Changed rehearsal" } }
  ]) {
    Object.assign(row.input, update);
    const check = releasePreview(row, clock);
    assert.equal(check.removed, 2);
    assert.equal(check.result.status, "hold");
    assert.deepEqual(check.scenario.evidence, []);
    row.input = structuredClone(s);
  }
  assert.equal(releasePreview(row, clock).result.status, "eligible");
  row.input.recoveryMin = 2;
  assert.equal(releasePreview(row, clock).result.status, "hold");
  assert.deepEqual(releasePreview(row, clock).scenario.evidence, s.evidence);
  assert.equal(releasePreview(row, later).result.status, "hold");
  row.input.synthetic = false;
  assert.throws(() => releasePreview(row, clock), /exercise type/);
});

test("copies require an independent identity, carry no proof, and keep their origin", () => {
  const [s] = createFleet(clock);
  const original = editRelease(s);
  const copy = duplicateRelease(original);
  assert.equal(copy.input.build, "");
  assert.equal(copy.input.synthetic, true);
  assert.deepEqual(copy.input.evidence, []);
  assert.throws(() => portfolioPreview([original, copy], clock), /build/);
  copy.input.build = s.build.toUpperCase();
  assert.throws(() => portfolioPreview([original, copy], clock), /Duplicate/);
  copy.input.build = "v2";
  copy.input.evidence = structuredClone(s.evidence);
  const { scenarios } = portfolioPreview([original, copy], clock);
  assert.deepEqual(scenarios[1].evidence, []);
  assert.deepEqual(scenarios[0], s);
  validateFleet(scenarios, clock);
  copy.input.synthetic = false;
  assert.throws(() => portfolioPreview([original, copy], clock), /separate/);
});

test("all upstream paths and portfolio size are validated before commit", () => {
  const [s] = createFleet(clock);
  const row = editRelease(s);
  const edge = row.input.dependencies[0];
  row.input.dependencies.push({ ...edge, from: edge.to, to: edge.from });
  assert.throws(() => portfolioPreview([row], clock), /cycle/);
  assert.throws(() => portfolioPreview(Array(13).fill(row), clock), /12/);
  assert.throws(() => portfolioPreview([], clock), /12/);
});
