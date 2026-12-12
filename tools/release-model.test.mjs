import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  createScenario, evaluateScenario, MODEL_VERSION, policyPack, previewImport, withMode, withRehearsal
} from "../src/release-model.js";

const time = "2026-12-06T00:00:00.000Z";
const isolated = () => createScenario("isolated", time);
const shared = () => createScenario("shared", time);
const evaluate = scenario => evaluateScenario(scenario, time);
const sample = name => readFileSync(new URL("../examples/" + name + ".json", import.meta.url), "utf8");
const load = name => JSON.parse(sample(name));

describe("Global Sign-in decision model", () => {
  it("reconciles the budget, limit and four conditional options", () => {
    const result = evaluate(shared());
    assert.equal(result.version, MODEL_VERSION);
    assert.equal(result.budget, 2160000);
    assert.equal(result.remaining, 180000);
    assert.equal(result.cap, 45000);
    assert.equal(result.impact, 120000);
    assert.equal(result.headroom, -75000);
    assert.equal(result.status, "hold");
    assert.equal(result.allowedExposurePct, 15);
    assert.equal(result.allowedRecoveryMin, 5.625);
    assert.deepEqual(result.alternatives.map(row => [row.mode, row.impact]), [
      ["shared", 120000], ["isolated", 15000], ["full", 300000], ["defer", 0]
    ]);
    assert.equal(evaluate(withMode(shared(), "defer")).status, "defer");
    assert.equal(evaluate(withMode(shared(), "isolated")).status, "eligible");
    assert.equal(evaluate(withMode(shared(), "full")).status, "hold");
  });

  it("keeps archived evaluations deterministic, immutable and detached", () => {
    const original = isolated();
    const copy = structuredClone(original);
    const first = evaluate(original);
    assert.deepEqual(evaluate(JSON.parse(JSON.stringify(original))), first);
    assert.deepEqual(original, copy);
    assert.throws(() => { first.evidence[0].value = 15; }, TypeError);
    original.evidence[0].value = 14;
    assert.equal(first.evidence[0].value, 5);
    assert.equal(first.dependencies.find(row => row.shared).active, false);
    assert.equal(evaluate(shared()).dependencies.find(row => row.shared).active, true);
  });

  it("accepts equality and holds above the limit or with no remaining allocation", () => {
    const s = isolated();
    assert.equal(evaluate({ ...s, recoveryMin: 30 }).allowedExposurePct, 7.5);
    const limit = evaluate({ ...s, recoveryMin: 45 });
    assert.equal(limit.status, "eligible");
    assert.equal(limit.headroom, 0);
    assert.equal(evaluate({ ...s, recoveryMin: 45.000001 }).status, "hold");
    s.window.spent = 3000000;
    const depleted = evaluate({ ...s, failurePct: 0 });
    assert.equal(depleted.cap, 0);
    assert.equal(depleted.status, "hold");
    assert.equal(depleted.allowedRecoveryMin, null);
  });

  it("rounds fractional allocations down and fractional failures up", () => {
    const s = isolated();
    s.window = { ...s.window, requests: 1000, spent: 0, sloPct: 98.9 };
    const result = evaluate({ ...s, rpm: 1 });
    assert.equal(result.budget, 11);
    assert.equal(result.cap, 2);
    assert.equal(result.impact, 1);
  });

  it("subtracts overlapping traffic once, bounds unknowns and rejects impossible unions", () => {
    const s = shared();
    const overlapping = evaluate({ ...s, overlapPct: 3 });
    assert.equal(overlapping.exposurePct, 37);
    assert.equal(overlapping.impact, 111000);
    const unknown = evaluate({ ...s, overlapPct: null, failurePct: 1 });
    assert.deepEqual([unknown.exposureMinPct, unknown.exposurePct], [35, 40]);
    assert.deepEqual([unknown.impactMin, unknown.impact], [5250, 6000]);
    assert.equal(unknown.status, "hold");
    const wide = evaluate({ ...s, overlapPct: null, rolloutPct: 80 });
    assert.deepEqual([wide.exposureMinPct, wide.exposurePct], [80, 100]);
    assert.equal(evaluate({ ...s, overlapPct: 6 }).impact, null);
    assert.equal(evaluate({ ...s, rolloutPct: 90 }).impact, null);
  });

  it("shows two distinct investment trade-offs at four days and no feasible plan at one", () => {
    const { options } = evaluate(shared());
    assert.deepEqual(options.map(r => [r.id, r.days, r.impact, r.pareto]), [
      ["current", 0, 120000, false], ["recover", 2, 40000, true],
      ["isolate", 4, 15000, true], ["both", 6, 5000, false]
    ]);
    const constrained = evaluate({ ...shared(), capacityDays: 1 });
    assert.ok(constrained.options.every(r => !r.feasible && r.reasons.length));
    assert.match(constrained.options[1].reasons[0], /1 more/);
    assert.equal(evaluate({ ...shared(), capacityDays: 6 }).options[3].pareto, true);
    assert.equal(evaluate(isolated()).options[2].pareto, false);
    const fullOnly = evaluate({ ...createScenario("full", time), rolloutPct: 0, capacityDays: 10 });
    assert.ok(fullOnly.options.slice(2).every(row => !row.feasible));
  });

  it("blocks missing metrics, invalid numerics and contradictory policy or time windows", () => {
    const s = shared();
    const broken = [
      { rpm: null }, { rpm: Infinity }, { recoveryMin: NaN }, { failurePct: 101 }, { capacityDays: -1 },
      { rolloutPct: 0 }, { sharedPct: "35" }, { overlapPct: -1 }, { service: "" },
      { window: { ...s.window, requests: 10, spent: 100 } },
      { window: { ...s.window, start: "2026-02-30T00:00:00Z" } },
      { window: { ...s.window, start: time } },
      { window: { ...s.window, end: "2026-12-07T00:00:00Z" } },
      { policy: { ...s.policy, allocationPct: 150 } },
      { policy: { ...s.policy, expiresAt: "bad" } },
      { sources: { ...s.sources, traffic: "" } }
    ];
    for (const patch of broken) {
      const result = evaluate({ ...s, ...patch });
      assert.equal(result.status, "hold");
      assert.equal(result.impact, null);
      assert.ok(result.issues.length > 0);
    }
  });

  it("validates directed dependencies and fallback capacity", () => {
    const s = shared();
    const edge = s.dependencies[0];
    const reverse = { ...edge, to: edge.from, from: edge.to };
    assert.match(evaluate({ ...s, dependencies: [edge, reverse] }).issues[0], /cycle/);
    assert.match(evaluate({ ...s, dependencies: [edge, edge] }).issues[0], /Duplicate/);
    assert.match(evaluate({ ...s, dependencies: [{ ...edge, fallbackPct: 101 }] }).issues[0], /fallback/);
  });
});

describe("evidence and source freshness", () => {
  it("keeps conditional impact visible when required evidence is missing, stale or disputed", () => {
    for (const status of ["missing", "expired", "conflict"]) {
      const result = evaluate(withRehearsal(isolated(), time, status));
      assert.equal(result.status, "hold");
      assert.equal(result.impact, 15000);
      assert.ok(result.evidence.some(row => row.status === status));
    }
    const current = isolated();
    assert.equal(evaluateScenario(current, current.evidence[0].expiresAt).status, "hold");
    assert.equal(evaluate({ ...current, recoveryMin: 10 }).status, "hold");
    assert.equal(evaluate(withRehearsal({ ...current, recoveryMin: 10 }, time)).status, "eligible");
  });

  it("requires a matching build, service, environment, mode, reviewer, source digest and timestamp", () => {
    for (const patch of [
      { build: "other" }, { service: "unknown" }, { environment: "staging" }, { mode: "full" },
      { reviewer: "" }, { digest: "abcd" }, { unit: "seconds" }, { observedAt: "2024-04-31T00:00:00Z" },
      { reviewedAt: "2026-12-06T12:00:00Z" }
    ]) {
      const s = isolated();
      Object.assign(s.evidence[0], patch);
      assert.equal(evaluate(s).status, "hold");
    }
    const s = isolated();
    const digest = createHash("sha256").update(sample("rehearsal-fixture")).digest("hex");
    assert.ok(s.evidence.every(row => row.digest === digest));
  });

  it("preserves an earlier disputed result beside a reviewed supersession", () => {
    const s = withRehearsal(isolated(), time, "conflict");
    s.evidence.push({
      ...s.evidence[1], id: "review-2", supersedes: "second-rehearsal", reviewedAt: time,
      rationale: "Re-tested with the current fallback configuration."
    });
    const result = evaluate(s);
    assert.equal(result.status, "eligible");
    assert.equal(result.evidence[2].status, "superseded");
    s.evidence[3].supersedes = "missing";
    assert.equal(evaluate(s).status, "hold");
  });

  it("processes a supersession chain consistently in either input order", () => {
    const s = isolated();
    const original = s.evidence[1];
    const second = { ...original, id: "next", value: 20, reviewedAt: "2026-12-05T23:10:00Z",
      supersedes: original.id, rationale: "Later duration estimate" };
    const third = { ...second, id: "final", value: 14, reviewedAt: "2026-12-05T23:30:00Z",
      supersedes: second.id, rationale: "Corrected estimate" };
    s.evidence.push(second, third);
    for (const evidence of [s.evidence, [...s.evidence].reverse()]) {
      const result = evaluate({ ...s, evidence });
      assert.equal(result.status, "eligible");
      assert.equal(result.evidence.filter(row => row.status === "superseded").length, 2);
    }
  });

  it("keeps exercise evidence out of operational decisions and never fabricates operational proof", () => {
    const s = { ...isolated(), synthetic: false };
    assert.equal(evaluate(s).status, "hold");
    assert.equal(withRehearsal(s, time), s);
    s.evidence.forEach(row => { row.synthetic = false; });
    assert.equal(evaluate(s).status, "hold");
    s.evidence.forEach(row => { row.digest = "a".repeat(64); });
    assert.equal(evaluate(s).status, "eligible");
    assert.equal(evaluate(withMode(s, "shared")).evidence[0].status, "mismatch");
  });

  it("holds when the source is stale or unavailable, and outside the policy period", () => {
    const s = isolated();
    for (const patch of [
      { connectorError: true },
      { window: { ...s.window, end: "2026-12-02T00:00:00Z" } },
      { policy: { ...s.policy, expiresAt: time } },
      { policy: { ...s.policy, effectiveAt: "2027-01-01T00:00:00Z" } }
    ]) {
      const result = evaluate({ ...s, ...patch });
      assert.equal(result.impact, 15000);
      assert.equal(result.status, "hold");
    }
  });
});

describe("aggregate imports", () => {
  it("preserves the entire scenario and its dates across preview and replay", () => {
    const file = load("global-sign-in");
    const { scenario, errors } = previewImport(file, time);
    assert.deepEqual(errors, []);
    assert.deepEqual(scenario, file);
    assert.notEqual(scenario.evidence, file.evidence);
    assert.deepEqual(evaluate(scenario), evaluate(file));
  });

  it("builds a second service from a template, aggregate and rehearsal without mutating the base", () => {
    const first = previewImport(load("service"), time).scenario;
    assert.equal(evaluate(first).status, "hold");
    const live = previewImport(load("reliability"), time, { ...first, connectorError: true }).scenario;
    assert.equal(live.connectorError, false);
    assert.equal(first.rpm, 25000);
    assert.equal(live.rpm, 30000);
    const joined = previewImport(load("rehearsal"), time, live);
    assert.deepEqual(joined.errors, []);
    assert.equal(evaluate(joined.scenario).status, "eligible");
    assert.equal(live.evidence.length, 0);
    assert.equal(previewImport(load("rehearsal"), time, joined.scenario).scenario, null);
  });

  it("previews unknown fields, invalid units and unmatched services before any commit", () => {
    const input = load("reliability");
    const base = previewImport(load("service"), time).scenario;
    for (const patch of [
      { service: "Global Sign-in" }, { version: 2 }, { secret: "unexpected" }, { synthetic: undefined },
      { units: { ...input.units, rpm: "requests/sec" } }, { window: { ...input.window, end: { toString: null } } },
      { window: { ...input.window, extra: 1 } }, { window: undefined }
    ]) {
      const preview = previewImport({ ...input, ...patch }, time, base);
      assert.equal(preview.scenario, null);
      assert.ok(preview.errors.length > 0);
    }
    const rehearsal = load("rehearsal");
    rehearsal.evidence[0].synthetic = false;
    assert.equal(previewImport(rehearsal, time, base).scenario, null);
    assert.equal(previewImport(load("rehearsal"), time, { ...base, synthetic: false }).scenario, null);
    for (const bad of [null, [], { ...shared(), kind: "unknown" }, { ...shared(), nested: {} }]) {
      assert.ok(previewImport(bad, time).errors.length);
    }
  });
});

describe("reusable release policies", () => {
  it("previews the terms for one service independently of the scenario and original decision", () => {
    const base = shared();
    const next = previewImport(load("policy"), time, base);
    assert.deepEqual(next.errors, []);
    assert.equal(evaluate(next.scenario).cap, 36000);
    assert.equal(evaluate(base).cap, 45000);
    assert.deepEqual(next.scenario.evidence, base.evidence);
    assert.deepEqual(policyPack(next.scenario), load("policy"));
  });

  it("requires matching scope, distinct revisions and a named source", () => {
    const base = shared();
    const pack = policyPack(base);
    for (const patch of [{ service: "Other" }, { environment: "test" }, { synthetic: false }, { source: "" },
      { policy: { ...pack.policy, allocationPct: 99 } }, { extra: 1 }, { policy: null }]) {
      assert.equal(previewImport({ ...pack, ...patch }, time, base).scenario, null);
    }
    assert.equal(previewImport(pack, time).scenario, null);
  });
});
