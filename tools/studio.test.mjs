import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { missions, lenses, controlWeights, horizonProfiles } from "../src/data.js";
import { readPortfolio, mergePortfolio, DEFAULT_CONTROLS, DEFAULT_PRESSURE } from "../src/portfolio.js";
import { CONTROL_KEYS } from "../src/sanitize.js";
import {
  STUDIO_MODEL, integrityScore, continuityScore, decisionLoad, recoveryWindow, csfFunctions,
  resilienceIndex, horizonStrip, evidenceReady, coverage, packetMarkdown, buildPacketCsv
} from "../src/score.js";
import { evidenceLedger, normalizeEvidenceLog, normalizeReview } from "../src/studio-evidence.js";
import { controlMask, defaultConstraints, enumeratePlans } from "../src/safeguard-plans.js";

const catalogs = { missions, lenses, horizons: horizonProfiles };
const state = {
  mission: "caremesh", lens: "board", horizon: 90, controls: DEFAULT_CONTROLS, pressure: DEFAULT_PRESSURE,
  evaluatedOn: "2026-12-05"
};
const mission = missions.caremesh;
const review = {
  mission: state.mission, claim: mission.evidence[1], scope: mission.code, owner: "Data team", source: "R-12",
  reviewer: "Lee", reason: "Reconciled test records", observedOn: "2026-12-01", expiresOn: "2026-12-05",
  reviewedAt: "2026-12-03T00:00:00.000Z", disposition: "Accepted"
};
function args(s = state) {
  return [s, missions[s.mission], lenses[s.lens], horizonProfiles[s.horizon], controlWeights];
}
function solve(policy = defaultConstraints(), s = state) {
  return enumeratePlans(policy, ...args(s));
}

describe("studio model", () => {
  it("preserves the 45b53a6 Board baseline across all sectors and horizons", () => {
    // Captured from git archive 45b53a6 with its default pressure and controls.
    // Each pair is [integrity, continuity] at 30, 90 and 180 days respectively.
    const pairs = Object.fromEntries(Object.keys(missions).map(key => [key, [30, 90, 180].map(horizon => {
      const input = args({ ...state, mission: key, horizon });
      return [integrityScore(...input), continuityScore(...input)];
    })]));
    assert.deepEqual(pairs, {
      caremesh: [[76, 96], [71, 91], [65, 85]],
      port: [[69, 89], [64, 84], [58, 78]],
      treasury: [[80, 98], [75, 98], [69, 92]],
      research: [[72, 92], [67, 87], [61, 81]],
      citygrid: [[67, 88], [62, 83], [56, 77]],
      watergrid: [[71, 93], [66, 88], [60, 82]],
      orbital: [[74, 94], [69, 89], [63, 83]],
      rail: [[70, 91], [65, 86], [59, 80]],
      grid: [[68, 95], [63, 90], [57, 84]],
      aviation: [[75, 92], [70, 87], [64, 81]],
      factory: [[73, 94], [68, 89], [62, 83]]
    });
  });

  it("renders the same results through all three lenses at every forecast point", () => {
    for (const key of Object.keys(missions)) {
      const projection = horizonStrip(state, missions[key], lenses.board, horizonProfiles, controlWeights);
      assert.deepEqual(projection.map(row => row.days), [30, 90, 180]);
      for (const row of projection) {
        const metrics = lens => {
          const input = args({ ...state, mission: key, horizon: row.days, lens });
          return [integrityScore, continuityScore, decisionLoad, csfFunctions, recoveryWindow, resilienceIndex]
            .map(fn => fn(...input));
        };
        const baseline = metrics("board");
        assert.deepEqual(baseline.slice(0, 2), [row.integrity, row.continuity]);
        for (const lens of Object.keys(lenses)) assert.deepEqual(metrics(lens), baseline);
      }
    }
  });
});

describe("evidence history", () => {
  it("never manufactures evidence from safeguards and assesses each claim separately", () => {
    for (const { controls } of solve().choices) {
      assert.equal(evidenceReady({ ...state, controls }, mission), 0);
      assert.equal(evidenceReady({ ...state, controls, evidenceLog: [review] }, mission), 1);
    }
    const s = { ...state, evidenceLog: [review, { ...review, claim: mission.evidence[0] }] };
    assert.equal(evidenceReady(s, mission), 2);
    assert.equal(evidenceReady({ ...s, mission: "watergrid" }, missions.watergrid), 0);
    for (const format of [packetMarkdown, buildPacketCsv]) {
      const text = format(71, ...args(s));
      assert.match(text, /Device attestation \(Current\)/);
      assert.match(text, /Offline packet hash \(Missing\)/);
    }
  });

  it("blocks wrong scope, future and expired reviews, counting the final day in UTC", () => {
    const result = (evaluatedOn, scope = mission.code) =>
      evidenceLedger({ ...state, evaluatedOn, evidenceLog: [{ ...review, scope }] }, mission)[1].status;
    assert.equal(result("2026-12-02"), "Future");
    assert.equal(result("2026-12-03"), "Current");
    assert.equal(result("2026-12-05"), "Current");
    assert.equal(result("2026-12-06"), "Expired");
    assert.equal(result("2026-12-05", "WRONG"), "Wrong scope");
    assert.equal(result("2026-02-30"), "Invalid");
  });

  it("fails closed on malformed and superseding reviews without losing history", () => {
    for (const change of [
      { expiresOn: "2026-02-30" }, { observedOn: "2026-12-04" }, { reviewer: " " }, { owner: 0 },
      { source: "x".repeat(201) }, { reviewedAt: null }, { reviewedAt: "2026-02-30T00:00:00Z" }, { disposition: "Current" }, { reason: "" }
    ]) {
      const bad = { ...review, ...change };
      assert.equal(normalizeReview(bad), null);
      assert.equal(evidenceReady({ ...state, evidenceLog: [bad] }, mission), 0);
      const evidenceLog = normalizeEvidenceLog([review, bad], missions);
      assert.equal(evidenceLedger({ ...state, evidenceLog }, mission)[1].status, "Invalid");
      assert.deepEqual(normalizeEvidenceLog(evidenceLog, missions), evidenceLog);
    }
    for (const disposition of ["Rejected", "Conflict"]) {
      const evidenceLog = [review, { ...review, disposition }];
      const row = evidenceLedger({ ...state, evidenceLog }, mission)[1];
      assert.equal(row.status, disposition);
      assert.deepEqual(row.history, evidenceLog);
    }
  });

  it("keeps v1 imports idempotent and separate when only evidence differs", () => {
    const old = readPortfolio(state, catalogs);
    const current = { ...state, evidenceLog: [review] };
    const incoming = readPortfolio({
      version: 1, profiles: { Default: current }, current,
      snapshots: [{ ...current, name: "Trial", capturedAt: review.reviewedAt, modelVersion: STUDIO_MODEL }]
    }, catalogs);
    const merged = mergePortfolio(old, incoming).workspace;
    assert.equal(merged.activeProfile, "Default (2)");
    assert.equal(merged.profiles.Default.evidenceLog, undefined);
    assert.deepEqual(merged.snapshots[0].evidenceLog, [review]);
    assert.equal(merged.snapshots[0].modelVersion, STUDIO_MODEL);
    assert.deepEqual(merged.current.evidenceLog, [review]);
    assert.deepEqual(mergePortfolio(merged, incoming).workspace, merged);
  });
});

describe("safeguard search", () => {
  it("enumerates every combination once and retains exactly the feasible non-dominated set", () => {
    const { choices, frontier } = solve();
    assert.equal(new Set(choices.map(row => controlMask(row.controls))).size, 16);
    const values = r => [r.integrity, r.continuity, r.coverage, -r.effort, -r.lead];
    for (const row of choices) {
      const input = args({ ...state, controls: row.controls });
      assert.equal(row.integrity, integrityScore(...input));
      assert.equal(row.continuity, continuityScore(...input));
      assert.equal(row.coverage, coverage(...input));
      const stronger = choices.filter(other => !other.reasons.length &&
        values(other).every((x, i) => x >= values(row)[i]) && values(other).some((x, i) => x > values(row)[i]));
      assert.equal(frontier.includes(row), !row.reasons.length && !stronger.length);
      if (!row.reasons.length && stronger.length) assert.ok(stronger.includes(choices[row.dominatedBy]));
    }
  });

  it("retains tied plans and charges only for additions", () => {
    const policy = defaultConstraints();
    const live = { ...state, controls: Object.fromEntries(CONTROL_KEYS.map(key => [key, true])) };
    const { choices, frontier } = enumeratePlans(policy, live, { ...mission, baseIntegrity: 500, continuity: 500 },
      lenses.board, horizonProfiles[90], { approvals: 1, recovery: 1, attestation: 0, privacy: 0 });
    assert.ok(choices.every(row => row.effort === 0 && row.lead === 0));
    assert.deepEqual(frontier.map(row => row.mask), [3, 7, 11, 15]);
  });

  it("reports budget and deadline shortfalls and yields no plans for contradictory requirements", () => {
    const policy = defaultConstraints();
    policy.capacity = 2;
    policy.deadline = 1;
    policy.costs.attestation.required = true;
    const { choices, frontier } = solve(policy);
    assert.equal(frontier.length, 0);
    assert.deepEqual(choices[15].reasons, ["Needs 1 more engineer-day", "Needs 2 more calendar days"]);
    assert.match(choices[0].reasons.join(), /required/);
    policy.capacity = 10;
    policy.deadline = 10;
    policy.costs.attestation.requires = "privacy";
    policy.costs.privacy.excludes = "attestation";
    assert.equal(solve(policy).frontier.length, 0);
    assert.match(solve(policy).choices[7].reasons.join(), /needs Privacy/);
    assert.match(solve(policy).choices[15].reasons.join(), /conflicts/);
  });

  it("rejects cycles, unknown controls and invalid budgets before enumeration", () => {
    const policy = defaultConstraints();
    policy.costs.approvals.requires = "attestation";
    policy.costs.attestation.requires = "privacy";
    policy.costs.privacy.requires = "approvals";
    assert.match(solve(policy).error, /cycle/);
    assert.deepEqual(solve(policy).choices, []);
    policy.costs.privacy.requires = "constructor";
    assert.match(solve(policy).error, /Unknown/);
    assert.match(solve({ ...policy, capacity: 0.1 }).error, /whole days/);
  });

  it("requires an attributed estimate and current proof when configured", () => {
    const policy = defaultConstraints();
    Object.assign(policy.costs.attestation, { source: "", team: "", lead: NaN });
    const unknown = solve(policy).choices[15];
    assert.equal(unknown.effort, null);
    assert.equal(unknown.reasons.length, 3);
    policy.costs.attestation = { ...defaultConstraints().costs.attestation, claim: review.claim };
    const accepted = { ...state, evidenceLog: [review] };
    assert.deepEqual(solve(policy, accepted).choices[15].reasons, []);
    assert.match(solve(policy, { ...accepted, evaluatedOn: "2026-12-06" }).choices[15].reasons.join(), /proof/);
  });
});
