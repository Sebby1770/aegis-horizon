import {
  canonicalJson, canonicalJsonBytes, ensureDeviceKeys, exportPublicJwk,
  PACKET_ALG, sha256Hex, signPacket, verifyPacket, webCryptoAvailable
} from "./sign.js";
import { evaluateScenario, MODEL_VERSION, previewImport, timestamp } from "./release-model.js";

const SCHEMA = "aegis-horizon/review/1";
const options = ["Hold", "Defer", "Eligible for owner review", "Approved"];
const isId = value => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
const digest = data => sha256Hex(canonicalJsonBytes(data));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function checkDecision(body) {
  const { id, parent, assessment, decision } = body;
  assert(Object.keys(body).every(key => ["id", "parent", "schema", "scenario", "decision", "assessment", "inputDigest"].includes(key)) &&
    decision && Object.keys(decision).every(key => ["disposition", "dependency", "reviewer", "rationale", "next", "stop", "dissent", "reviewAt"].includes(key)),
    "Unsupported decision fields.");
  assert(isId(id) && (parent === null || (isId(parent) && parent !== id)), "Invalid record reference.");
  assert(options.includes(decision?.disposition), "Choose a decision.");
  assert(assessment.status === "eligible" || ["Hold", "Defer"].includes(decision.disposition),
    "Resolve all policy and evidence blockers before approving this release.");
  assert(timestamp(decision.reviewAt) && Date.parse(decision.reviewAt) > Date.parse(assessment.asOf),
    "Choose a next review after this evaluation.");
  for (const key of ["reviewer", "dependency", "rationale", "next", "stop", "dissent"]) {
    const value = decision[key];
    assert(typeof value === "string" && (key === "dissent" || value.trim()) && value.length <= 500,
      "Check the decision fields. Each entry must fit within 500 characters.");
  }
}

function validateInputs(scenario, asOf) {
  assert(typeof asOf === "string" && Number.isFinite(Date.parse(asOf)), "Invalid evaluation date.");
  const preview = previewImport(scenario, asOf);
  assert(!preview.errors.length && canonicalJson(preview.scenario) === canonicalJson(scenario),
    preview.errors.join(" ") || "Unsupported review inputs.");
  const assessment = evaluateScenario(scenario, asOf);
  assert(assessment.impact !== null && !assessment.issues.length, "Resolve input errors before recording a decision.");
  return assessment;
}

export async function signReview(scenario, decision, asOf, parent = null) {
  assert(webCryptoAvailable(), "Signing requires HTTPS or localhost with WebCrypto.");
  const body = {
    id: crypto.randomUUID(), parent, schema: SCHEMA, scenario: structuredClone(scenario),
    decision: structuredClone(decision), assessment: validateInputs(scenario, asOf)
  };
  checkDecision(body);
  body.inputDigest = await digest(body.scenario);
  const keys = await ensureDeviceKeys();
  const publicKey = await exportPublicJwk(keys.publicKey);
  const signed = { body, publicKey, alg: PACKET_ALG };
  return { ...signed, digest: await digest(body), signature: await signPacket(canonicalJsonBytes(signed), keys.privateKey) };
}

/** Re-evaluate with the archived clock and inputs before admitting a decision to the journal. */
export async function replayReview(envelope) {
  assert(webCryptoAvailable(), "Verification requires HTTPS or localhost with WebCrypto.");
  const { body, publicKey, alg, signature } = envelope ?? {};
  assert(body?.schema === SCHEMA && body.assessment?.version === MODEL_VERSION, "Unsupported review or model version.");
  assert(alg === PACKET_ALG && typeof signature === "string" && publicKey?.kty === "EC" &&
    publicKey.crv === "P-256" && !Object.hasOwn(publicKey, "d") && Object.keys(envelope).length === 5,
    "Invalid signing envelope.");
  assert(await digest(body) === envelope.digest &&
    await verifyPacket(canonicalJsonBytes({ body, publicKey, alg }), signature, publicKey),
    "Verification failed. The signed decision or its key has changed.");
  checkDecision(body);
  const evaluated = validateInputs(body.scenario, body.assessment.asOf);
  assert(await digest(body.scenario) === body.inputDigest && canonicalJson(evaluated) === canonicalJson(body.assessment),
    "Replay failed. The archived result does not match its inputs.");
  const { kty, crv, x, y } = publicKey;
  return { envelope, fingerprint: await digest({ kty, crv, x, y }) };
}

export function managedSummary(envelope) {
  if (!envelope) return null;
  const { scenario, assessment, id, decision } = envelope.body;
  return {
    synthetic: scenario.synthetic, service: scenario.service, owner: scenario.owner, outcome: decision.disposition,
    exposurePct: assessment.exposurePct, recoveryMinutes: scenario.recoveryMin, failedRequests: assessment.impact,
    releaseLimit: assessment.cap, evaluatedAt: assessment.asOf, reason: decision.rationale, recordId: id
  };
}

export function publicBrief({ body, digest }) {
  const { scenario, assessment, decision, id } = body;
  return {
    kind: "redacted-review-summary", recordId: id, originalDigest: digest,
    modelVersion: assessment.version, synthetic: scenario.synthetic, disposition: decision.disposition,
    failedRequests: assessment.impact, limit: assessment.cap, reviewAt: decision.reviewAt
  };
}

// One key per immutable event avoids losing concurrent writes from another tab.
export const JOURNAL_PREFIX = "aegis-horizon-review-v1:";
export const PILOT_PREFIX = "aegis-horizon-pilot-v1:";
export function saveEnvelope(storage, envelope) {
  const key = JOURNAL_PREFIX + envelope.body.id;
  const existing = storage.getItem(key);
  if (existing !== null) {
    assert(canonicalJson(JSON.parse(existing)) === canonicalJson(envelope), "A different record already uses this ID.");
    return;
  }
  storage.setItem(key, JSON.stringify(envelope));
}

export async function readJournal(storage) {
  const keys = Object.keys(storage).filter(key => key.startsWith(JOURNAL_PREFIX));
  const verified = await Promise.allSettled(keys.map(async key => {
    const value = JSON.parse(storage.getItem(key));
    assert(key === JOURNAL_PREFIX + value?.body?.id, "Mismatched record identifier.");
    return replayReview(value);
  }));
  const records = verified.filter(r => r.status === "fulfilled").map(r => r.value.envelope);
  records.sort((a, b) => Date.parse(b.body.assessment.asOf) - Date.parse(a.body.assessment.asOf));
  return { records, rejected: keys.length - records.length };
}

export function byDependency(records, asOf) {
  const groups = new Map();
  // A self-signed import must never retire a record belonging to another key.
  const byId = new Map(records.map(r => [r.body.id, r]));
  const superseded = new Set();
  for (const { body, publicKey } of records) {
    const parent = byId.get(body.parent);
    if (parent && parent.publicKey.x === publicKey.x && parent.publicKey.y === publicKey.y &&
        parent.body.scenario.synthetic === body.scenario.synthetic &&
        Date.parse(parent.body.assessment.asOf) < Date.parse(body.assessment.asOf)) superseded.add(body.parent);
  }
  for (const { body: { id, scenario, decision, assessment } } of records) {
    if (superseded.has(id)) continue;
    const name = decision.dependency;
    const group = groups.get(name) ?? { name, owners: new Set(), services: new Set(), total: 0, holds: 0, overdue: 0, stale: 0, overlap: new Set(), isolation: [] };
    group.owners.add(scenario.owner);
    group.services.add(scenario.service);
    group.total++;
    if (decision.disposition === "Hold") group.holds++;
    if (Date.parse(decision.reviewAt) <= Date.parse(asOf)) group.overdue++;
    const claims = evaluateScenario(scenario, asOf).evidence.filter(row => row.status === "current");
    if (new Set(claims.map(row => row.claim)).size < 2) group.stale++;
    if (scenario.mode === "shared") {
      group.overlap.add(scenario.overlapPct);
      if (decision.disposition === "Hold" && assessment.impact > assessment.cap) {
        const isolated = assessment.alternatives.find(row => row.mode === "isolated");
        group.isolation.push({ id, service: scenario.service, build: scenario.build, shared: assessment.impact,
          isolated: isolated.impact, limit: assessment.cap, fits: assessment.cap > 0 && isolated.impact <= assessment.cap });
      }
    }
    groups.set(name, group);
  }
  return [...groups.values()].sort((a, b) => b.holds - a.holds || b.overdue - a.overdue);
}

export function createTrial(envelope, values) {
  const { scenario, assessment, id } = envelope.body;
  const { before, after, actual, corrections, team, outcome, followedUp } = values;
  assert([before, after, actual, corrections].every(n => Number.isSafeInteger(n) && n >= 0) &&
    before > 0 && before <= 10080 && after <= 10080, "Use whole counts and a positive baseline of up to a week.");
  assert(typeof team === "string" && team.trim() && team.length <= 60 && typeof followedUp === "boolean" &&
    ["Confirmed", "Revised", "Missed"].includes(outcome), "Choose a team and review outcome.");
  const mode = scenario.mode === "shared" ? "isolated" : scenario.mode;
  const naive = assessment.alternatives.find(row => row.mode === mode).impact;
  return {
    recordId: id, team: team.trim(), service: scenario.service, synthetic: scenario.synthetic,
    before, after, actual, corrections, outcome, followedUp, predicted: assessment.impact, naive,
    falseReassurance: assessment.status === "eligible" && actual > assessment.cap
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

export function pilotStats(rows) {
  if (!rows.length) return null;
  const before = median(rows.map(r => r.before));
  const after = median(rows.map(r => r.after));
  const mae = field => rows.reduce((n, r) => n + Math.abs(r[field] - r.actual), 0) / rows.length;
  return {
    beforeRange: [Math.min(...rows.map(r => r.before)), Math.max(...rows.map(r => r.before))],
    afterRange: [Math.min(...rows.map(r => r.after)), Math.max(...rows.map(r => r.after))],
    before, after, reduction: 100 * (before - after) / before,
    teams: new Set(rows.map(r => r.team)).size, errors: mae("predicted"), baselineErrors: mae("naive"),
    misses: rows.filter(r => r.falseReassurance).length, open: rows.filter(r => !r.followedUp).length
  };
}
