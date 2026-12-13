import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { missions, lenses, horizonProfiles as horizons } from "../src/data.js";
import { readPortfolio, mergePortfolio, DEFAULT_PRESSURE } from "../src/portfolio.js";
import { MAX_SNAPSHOTS } from "../src/sanitize.js";

const catalogs = { missions, lenses, horizons };
const hospital = { mission: "caremesh", lens: "board", horizon: 90 };
const rail = { ...hospital, mission: "rail" };
const decode = data => readPortfolio(data, catalogs);
const workspace = (profiles, extra = {}) => decode({ profiles, ...extra });
const snapshot = id => ({ name: id, id });

describe("portfolio restore", () => {
  it("accepts a standalone legacy profile and normalizes old pressure values", () => {
    const restored = decode({ mission: "rail", pressure: { agent: "77", supplier: "bad", data: -5 } });
    assert.equal(restored.activeProfile, "Default");
    assert.equal(restored.current.horizon, 90);
    assert.deepEqual(restored.current.pressure, { agent: 77, supplier: DEFAULT_PRESSURE.supplier, data: 0 });
  });

  it("keeps the saved profile separate from the current unsaved posture", () => {
    const backup = workspace({ Hospital: hospital, Rail: rail }, {
      current: { ...rail, horizon: 180 }, activeProfile: "Rail"
    });
    assert.equal(backup.profiles.Rail.horizon, 90);
    assert.equal(backup.current.horizon, 180);
    assert.equal(backup.activeProfile, "Rail");
    assert.deepEqual(decode(JSON.parse(JSON.stringify(backup))), backup);
  });

  it("loads valid named profiles when the current posture or active name is invalid", () => {
    const restored = workspace({ A: null, B: rail }, { current: { mission: "outdated" }, activeProfile: "A" });
    assert.equal(restored.activeProfile, "B");
    assert.deepEqual(restored.current, restored.profiles.B);
  });

  it("accepts a workspace after its last named profile has been deleted", () => {
    const restored = workspace({}, { current: hospital });
    assert.equal(restored.current.mission, "caremesh");
    assert.deepEqual(Object.keys(restored.profiles), []);
  });

  it("rejects incompatible records and uses only real catalog entries", () => {
    for (const data of [[], null, { profiles: [] }, { ...hospital, lens: "constructor" },
      { ...hospital, mission: "__proto__" }, { ...hospital, horizon: [90] },
      { version: 2, profiles: { Test: hospital } }]) assert.equal(decode(data), null);
    const restored = workspace({ ["__proto__"]: rail, constructor: hospital });
    assert.equal(restored.profiles.__proto__.mission, "rail");
    assert.equal(restored.profiles.constructor.mission, "caremesh");
  });

  it("retains profiles that normalize to the same name and restores the exact active row", () => {
    const restored = workspace({ Watch: rail, " Watch ": hospital }, { activeProfile: " Watch " });
    assert.deepEqual(Object.keys(restored.profiles), ["Watch", "Watch (2)"]);
    assert.equal(restored.activeProfile, "Watch (2)");
    assert.equal(restored.current.mission, "caremesh");
    const longName = "x".repeat(47) + " y";
    const long = workspace({ [longName]: rail }, { activeProfile: longName });
    assert.equal(long.activeProfile, "x".repeat(47));
    assert.deepEqual(decode(JSON.parse(JSON.stringify(long))), long);
  });

  it("preserves boolean off values across legacy encodings", () => {
    const restored = decode({ ...hospital, controls: { approvals: "false", recovery: true, privacy: 0 } });
    assert.deepEqual(restored.current.controls, { approvals: false, recovery: true, attestation: false, privacy: false });
  });
});

describe("portfolio merge", () => {
  it("keeps colliding names, restores the incoming active name, and handles repeated imports", () => {
    const local = workspace({ Exercise: hospital }, { snapshots: [snapshot("before")] });
    const incoming = workspace({ Exercise: rail }, {
      snapshots: [snapshot("after"), snapshot("before")], activeProfile: "Exercise", current: { ...rail, horizon: 30 }
    });
    const { workspace: merged } = mergePortfolio(local, incoming);
    assert.deepEqual(Object.keys(merged.profiles), ["Exercise", "Exercise (2)"]);
    assert.equal(merged.activeProfile, "Exercise (2)");
    assert.equal(merged.profiles.Exercise.mission, "caremesh");
    assert.equal(merged.current.horizon, 30);
    assert.deepEqual(merged.snapshots.map(s => s.id), ["before", "after"]);
    assert.deepEqual(mergePortfolio(merged, incoming).workspace, merged);
    assert.deepEqual(Object.keys(local.profiles), ["Exercise"]);
    assert.deepEqual(local.snapshots.map(s => s.id), ["before"]);
  });

  it("protects a local profile when the incoming backup contains only an unsaved twin", () => {
    const local = workspace({ Default: rail });
    const unsaved = workspace({}, { current: hospital, activeProfile: "Default" });
    const merged = mergePortfolio(local, unsaved).workspace;
    assert.equal(merged.activeProfile, "Default (2)");
    assert.deepEqual(Object.keys(merged.profiles), ["Default"]);
    assert.equal(merged.current.mission, "caremesh");
    assert.equal(merged.profiles.Default.mission, "rail");
    assert.deepEqual(decode(JSON.parse(JSON.stringify(merged))), merged);
  });

  it("ignores save timestamps when matching otherwise identical profiles", () => {
    const local = workspace({ Baseline: { ...rail, savedAt: "2026-01-01" } });
    const incoming = workspace({ Baseline: { ...rail, savedAt: "2026-12-01" } });
    assert.deepEqual(Object.keys(mergePortfolio(local, incoming).workspace.profiles), ["Baseline"]);
  });

  it("retains local snapshots at the limit and reports those that did not fit", () => {
    const snapshots = Array.from({ length: MAX_SNAPSHOTS - 1 }, (_, i) => snapshot(String(i)));
    const local = workspace({ Rail: rail }, { snapshots });
    const incoming = workspace({ Rail: rail }, { snapshots: [snapshot("A"), snapshot("B")] });
    const merged = mergePortfolio(local, incoming);
    assert.equal(merged.skipped, 1);
    assert.deepEqual(merged.workspace.snapshots.map(s => s.id), [...snapshots.map(s => s.id), "A"]);
  });
});
