/** Pure, versioned release evaluation. Every timestamp is supplied by the caller. */
export const MODEL_VERSION = "3.0.0";
const MODES = ["shared", "isolated", "full", "defer"];
const CLAIMS = { scope: "percent", recovery: "minutes" };
const DAY = 86_400_000;
const SAMPLE_TIME = "2026-12-06T00:00:00.000Z";
const FIXTURE_DIGEST = "3a86b0551db5ba940f1ebead2052744d5f07d94ead271918c0419b49d8ac7382";

function offset(iso, ms) {
  return new Date(Date.parse(iso) + ms).toISOString();
}

export function createScenario(mode = "shared", asOf = SAMPLE_TIME) {
  const scenario = {
    version: 1, synthetic: true, service: "Global Sign-in", build: "auth-241",
    environment: "production", owner: "Identity SRE", mode,
    rpm: 100000, rolloutPct: 5, sharedPct: 35, overlapPct: 0,
    failurePct: 20, recoveryMin: 15, capacityDays: 4,
    window: {
      start: offset(asOf, -30 * DAY), end: asOf, requests: 4320000000,
      spent: 1980000, sloPct: 99.95
    },
    policy: { version: "1", owner: "Release director", allocationPct: 25 },
    sources: {
      traffic: "Synthetic 30-day sign-in aggregate",
      scope: "Session dependency exercise",
      failure: "20% conditional fault assumption",
      recovery: "End-to-end recovery rehearsal",
      budget: "Exercise reliability policy"
    },
    dependencies: [
      { from: "Sign-in", to: "Session service", required: true, shared: false, fallbackPct: 0, source: "Service catalog" },
      { from: "Returning sessions", to: "Session service", required: true, shared: true, fallbackPct: 0, source: "Cohort rehearsal" },
      { from: "Sign-in", to: "Profile cache", required: false, shared: false, fallbackPct: 100, source: "Service catalog" }
    ],
    evidence: []
  };
  return withRehearsal(scenario, asOf);
}

function exposure(s, mode) {
  if (mode === "full") return [100, 100];
  if (mode === "defer") return [0, 0];
  if (mode === "isolated") return [s.rolloutPct, s.rolloutPct];
  const sum = roundPercent(s.rolloutPct + s.sharedPct);
  // An unknown intersection cannot justify assuming isolation.
  if (s.overlapPct === null) return [Math.max(s.rolloutPct, s.sharedPct), Math.min(sum, 100)];
  const union = roundPercent(sum - s.overlapPct);
  return [union, union];
}

export function withMode(s, mode) {
  if (!MODES.includes(mode)) throw new Error("Unknown release option.");
  const next = { ...s, mode };
  if (!s.synthetic || mode === s.mode) return next;
  // Scope changes may replay a synthetic fixture but never renew its expiry.
  next.evidence = s.evidence.map(row => {
    if (!row.synthetic || row.digest !== FIXTURE_DIGEST) return row;
    return { ...row, mode, value: row.claim === "scope" ? exposure(s, mode)[1] : row.value };
  });
  return next;
}

export function withRehearsal(s, asOf, condition = "current") {
  if (!s.synthetic) return s;
  if (!["current", "missing", "expired", "conflict"].includes(condition)) {
    throw new Error("Unknown rehearsal condition.");
  }
  if (condition === "missing") return { ...s, evidence: [] };
  const observedAt = offset(asOf, condition === "expired" ? -2 * DAY : -3_600_000);
  const evidence = Object.entries(CLAIMS).map(([claim, unit]) => ({
    id: "fixture-" + claim, claim, unit, synthetic: true, service: s.service,
    environment: s.environment, build: s.build, mode: s.mode,
    value: claim === "scope" ? exposure(s, s.mode)[1] : s.recoveryMin,
    observedAt, expiresAt: offset(observedAt, DAY), reviewedAt: offset(observedAt, 60_000),
    reviewer: "Exercise facilitator", source: "examples/rehearsal-fixture.json", digest: FIXTURE_DIGEST
  }));
  if (condition === "conflict") {
    evidence.push({ ...evidence[1], id: "second-rehearsal", value: s.recoveryMin === 30 ? 15 : 30 });
  }
  return { ...s, evidence };
}

const record = value => typeof value === "object" && value !== null && !Array.isArray(value);
const named = value => typeof value === "string" && value.length <= 240 && value.trim().length > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;
const decimal = (value, max) => Number.isFinite(value) && value >= 0 && value <= max &&
  Number(value.toFixed(6)) === value;
const pct = value => decimal(value, 100);
const roundPercent = value => Number(value.toFixed(6));

export function timestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT[0-2]\d:[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return false;
  if (Number(value.slice(11, 13)) >= 24 || !Number.isFinite(Date.parse(value))) return false;
  // Date.parse accepts dates such as February 30 by rolling into March.
  const date = value.slice(0, 10);
  return new Date(date).toISOString().slice(0, 10) === date;
}

function checkFields(data, allowed, path, errors) {
  if (!record(data)) {
    errors.push(path + " must be an object.");
    return false;
  }
  for (const key of Object.keys(data)) {
    if (!allowed.includes(key)) errors.push("Unexpected field " + path + "." + key + ".");
  }
  return true;
}

function dependencyIssues(edges) {
  if (!Array.isArray(edges) || edges.length > 200) return ["Provide up to 200 service dependencies."];
  const graph = new Map();
  const issues = [];
  for (const edge of edges) {
    if (!checkFields(edge, ["from", "to", "source", "required", "shared", "fallbackPct"], "dependency", issues)) continue;
    if (![edge.from, edge.to, edge.source].every(named) || typeof edge.required !== "boolean" ||
        typeof edge.shared !== "boolean" || !pct(edge.fallbackPct)) {
      issues.push("Each dependency needs endpoints, source, behavior, sharing and fallback capacity.");
      continue;
    }
    if (!graph.has(edge.from)) graph.set(edge.from, new Set());
    const targets = graph.get(edge.from);
    if (targets.has(edge.to)) issues.push("Duplicate service dependency.");
    targets.add(edge.to);
  }
  const visiting = new Set();
  const done = new Set();
  function cycle(node) {
    if (visiting.has(node)) return true;
    if (done.has(node)) return false;
    visiting.add(node);
    for (const target of graph.get(node) ?? []) {
      if (cycle(target)) return true;
    }
    visiting.delete(node);
    done.add(node);
    return false;
  }
  if ([...graph.keys()].some(cycle)) issues.push("A dependency cycle requires explicit review.");
  return issues;
}

const SCENARIO_FIELDS = [
  "version", "synthetic", "service", "build", "environment", "owner", "mode", "rpm",
  "rolloutPct", "sharedPct", "overlapPct", "failurePct", "recoveryMin", "capacityDays",
  "window", "policy", "sources", "dependencies", "evidence", "connectorError"
];
const SOURCES = ["traffic", "scope", "failure", "recovery", "budget"];

function inputIssues(s, asOf) {
  const issues = [];
  if (!checkFields(s, SCENARIO_FIELDS, "scenario", issues)) return issues;
  if (s.version !== 1 || typeof s.synthetic !== "boolean") issues.push("Unsupported scenario version or missing synthetic flag.");
  if (s.connectorError !== undefined && typeof s.connectorError !== "boolean") issues.push("Invalid connector status.");
  if (!timestamp(asOf)) issues.push("Specify the evaluation time with a timezone.");
  for (const field of ["service", "build", "environment", "owner"]) {
    if (!named(s[field]) || s[field].length > 180) issues.push("Provide a " + field + " of at most 180 characters.");
  }
  if (!MODES.includes(s.mode)) issues.push("Unknown release option.");
  if (!decimal(s.rpm, 1e9) || s.rpm === 0) issues.push("Traffic must be positive requests per minute.");
  if (!decimal(s.recoveryMin, 525600) || s.recoveryMin === 0) issues.push("Recovery must be positive minutes.");
  if (!decimal(s.capacityDays, 1000000)) issues.push("Provide available engineer-days.");
  for (const key of ["rolloutPct", "sharedPct", "failurePct"]) {
    if (!pct(s[key])) issues.push(key + " must be a percentage from 0 to 100.");
  }
  if (s.rolloutPct === 0 && ["isolated", "shared"].includes(s.mode)) issues.push("Specify a positive rollout or choose deferral.");
  if (pct(s.rolloutPct) && pct(s.sharedPct) && s.overlapPct !== null && (!pct(s.overlapPct) || s.overlapPct > Math.min(s.sharedPct, s.rolloutPct) ||
      roundPercent(s.rolloutPct + s.sharedPct - s.overlapPct) > 100)) {
    issues.push("Overlap must fit both cohorts and their union must fit 100%.");
  }
  if (checkFields(s.window, ["start", "end", "requests", "spent", "sloPct"], "window", issues)) {
    const { start, end, requests, spent, sloPct } = s.window;
    if (!timestamp(start) || !timestamp(end) || Date.parse(start) >= Date.parse(end) || Date.parse(end) > Date.parse(asOf)) {
      issues.push("Provide a completed traffic window with valid start and end timestamps.");
    }
    if (!count(requests) || !requests || !count(spent) || spent > requests) issues.push("Review eligible and failed request counts.");
    if (!pct(sloPct)) issues.push("Provide the service objective as a percentage.");
  }
  if (checkFields(s.policy, ["version", "owner", "allocationPct", "effectiveAt", "expiresAt"], "policy", issues)) {
    const { version, owner, allocationPct, effectiveAt, expiresAt } = s.policy;
    if (!named(version) || !named(owner) || !pct(allocationPct)) issues.push("Provide policy version, owner and allocation percentage.");
    if ((effectiveAt !== undefined && !timestamp(effectiveAt)) || (expiresAt !== undefined && !timestamp(expiresAt)) ||
        Date.parse(effectiveAt) >= Date.parse(expiresAt)) issues.push("Review the policy effective dates.");
  }
  if (checkFields(s.sources, SOURCES, "sources", issues)) {
    for (const key of SOURCES) if (!named(s.sources[key])) issues.push("Provide a source for " + key + ".");
  }
  issues.push(...dependencyIssues(s.dependencies));
  if (!Array.isArray(s.evidence) || s.evidence.length > 200) issues.push("Provide up to 200 observations.");
  return issues;
}

const OBSERVATION_FIELDS = [
  "id", "claim", "unit", "synthetic", "service", "build", "environment", "mode", "value",
  "observedAt", "expiresAt", "reviewedAt", "reviewer", "source", "digest",
  "rationale", "supersedes", "disposition"
];

export function observationMatchesScope(row, scenario) {
  return (scenario.synthetic || row.digest.toLowerCase() !== FIXTURE_DIGEST) &&
    ["service", "environment", "build", "mode", "synthetic"].every(key => row[key] === scenario[key]);
}

function inspectObservation(row, scenario, now) {
  const issues = [];
  if (!checkFields(row, OBSERVATION_FIELDS, "observation", issues) || issues.length) {
    return ["invalid", issues[0]];
  }
  const textFields = ["id", "service", "build", "environment", "reviewer", "source"];
  if (textFields.some(key => !named(row[key])) || typeof row.synthetic !== "boolean" ||
      !MODES.includes(row.mode) || !named(row.digest) || !/^[A-Fa-f0-9]{64}$/.test(row.digest)) {
    return ["invalid", "Observation needs an ID, scope, reviewer, source and SHA-256 digest."];
  }
  if (!named(row.claim) || !Object.hasOwn(CLAIMS, row.claim) || row.unit !== CLAIMS[row.claim] ||
      !(row.claim === "scope" ? pct(row.value) : decimal(row.value, 525600) && row.value > 0)) {
    return ["invalid", "Unknown claim or invalid observation value or unit."];
  }
  const dates = [row.observedAt, row.reviewedAt, row.expiresAt];
  const [observed, reviewed, expires] = dates.map(value => timestamp(value) ? Date.parse(value) : NaN);
  if (![observed, reviewed, expires].every(Number.isFinite) || reviewed < observed || expires <= reviewed) {
    return ["invalid", "Observation, review and expiry times must be ordered and include a timezone."];
  }
  if ((row.supersedes !== undefined && (!named(row.supersedes) || !named(row.rationale))) ||
      (row.rationale !== undefined && !named(row.rationale)) ||
      (row.disposition !== undefined && !["accepted", "rejected"].includes(row.disposition))) {
    return ["invalid", "Check the reviewer disposition and supersession rationale."];
  }
  if (reviewed > now) return ["future", "This review occurred after the evaluation time."];
  if (!observationMatchesScope(row, scenario)) {
    return ["mismatch", "Observation belongs to another service, environment, build, option or exercise type."];
  }
  if (row.disposition === "rejected") return ["rejected", "The reviewer rejected this observation."];
  if (expires <= now) return ["expired", "The observation has expired."];
  return ["current", "Reviewed and in scope."];
}

function assessEvidence(s, now, exposurePct) {
  const rows = s.evidence.map(row => {
    const [status, reason] = inspectObservation(row, s, now);
    if (status === "invalid") {
      return { claim: named(row?.claim) ? row.claim : "unknown", id: named(row?.id) ? row.id : "", status, reason };
    }
    return { ...row, status, reason };
  });
  const ids = new Map();
  for (const row of rows) {
    if (ids.has(row.id)) {
      row.status = "invalid";
      row.reason = "Duplicate observation ID.";
    }
    ids.set(row.id, row);
  }
  // Imports need not be chronological. Apply earlier decisions before their successors.
  const replacements = rows.filter(row => row.supersedes && ["current", "expired", "rejected"].includes(row.status));
  for (const row of replacements.sort((a, b) => Date.parse(a.reviewedAt) - Date.parse(b.reviewedAt))) {
    const previous = ids.get(row.supersedes);
    if (!previous || previous.claim !== row.claim || Date.parse(previous.reviewedAt) >= Date.parse(row.reviewedAt) ||
        ["mismatch", "invalid"].includes(previous.status)) {
      row.status = "invalid";
      row.reason = "A superseded observation must be earlier and cover the same claim and scope.";
    } else {
      previous.status = "superseded";
      previous.reason = "Replaced by " + row.id + ".";
    }
  }
  const reasons = [];
  for (const claim of Object.keys(CLAIMS)) {
    const matches = rows.filter(row => row.claim === claim);
    const current = matches.filter(row => row.status === "current");
    if (new Set(current.map(row => row.value)).size > 1) {
      for (const row of current) {
        row.status = "conflict";
        row.reason = "Current observations disagree. Record a reviewer disposition.";
      }
    }
    for (const row of current) {
      if (row.status === "current" && row.value > (claim === "scope" ? exposurePct : s.recoveryMin)) {
        row.status = "mismatch";
        row.reason = "The rehearsal exceeded the modeled " + claim + ".";
      }
    }
    if (!matches.length) rows.push({ claim, status: "missing", reason: "No observation supplied." });
    if (!matches.some(row => row.status === "current")) {
      const problem = matches.find(row => row.status === "conflict") ?? matches[0];
      const label = claim === "scope" ? "Exposure" : "Recovery";
      reasons.push(label + " evidence needs review. " + (problem?.reason ?? "No observation supplied."));
    }
  }
  const issues = rows.filter(row => row.status === "invalid").map(row => row.reason);
  return { rows, reasons, issues };
}

// Inputs have at most six fractional digits. Use exact fixed-point arithmetic
// so rounding can never create a spare failure at a policy boundary.
const SCALE = 1_000_000n;
const PERCENT = 100n * SCALE;
const scaled = value => BigInt(Math.round(value * Number(SCALE)));
export function impactCount(s, exposurePct, minutes) {
  const numerator = scaled(s.rpm) * scaled(exposurePct) * scaled(s.failurePct) * scaled(minutes);
  const denominator = SCALE * SCALE * PERCENT * PERCENT;
  return Number((numerator + denominator - 1n) / denominator);
}

function interventionOptions(s, cap, exposurePct) {
  if (s.mode === "defer") return [];
  const faster = Math.min(s.recoveryMin, 5);
  const narrow = Math.min(exposurePct, s.rolloutPct);
  const choices = [
    ["current", "Current plan", 0, exposurePct, s.recoveryMin],
    ["recover", "Faster recovery", 2, exposurePct, faster],
    ["isolate", "Isolate cohort", 4, narrow, s.recoveryMin],
    ["both", "Both changes", 6, narrow, faster]
  ];
  const rows = choices.map(([id, label, days, exposurePct, recoveryMin]) => {
    const impact = impactCount(s, exposurePct, recoveryMin);
    const reasons = [];
    if (!s.rolloutPct && ["isolate", "both"].includes(id)) reasons.push("Specify a positive rollout to model isolation.");
    if (days > s.capacityDays) reasons.push("Requires " + roundPercent(days - s.capacityDays) + " more engineer-days.");
    if (impact > cap || cap === 0) reasons.push("Release allocation exceeded or exhausted.");
    return { id, label, days, exposurePct, recoveryMin, impact, feasible: !reasons.length, reasons };
  });
  return rows.map(row => {
    const better = rows.find(other => other.feasible && other.days <= row.days && other.impact <= row.impact &&
      (other.days < row.days || other.impact < row.impact));
    if (row.feasible && better) row.reasons.push(better.label + " offers equal or lower impact at equal or lower effort.");
    return { ...row, pareto: row.feasible && !better };
  });
}

function immutable(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}

export function evaluateScenario(s, asOf) {
  const issues = inputIssues(s, asOf);
  if (issues.length) {
    return immutable({
      version: MODEL_VERSION, asOf: typeof asOf === "string" ? asOf : null, status: "hold", reasons: issues, issues,
      impact: null, impactMin: null, exposurePct: null, exposureMinPct: null,
      allowedExposurePct: null, allowedRecoveryMin: null, budget: null, remaining: null, cap: null,
      headroom: null, evidence: [], options: [], alternatives: [], dependencies: []
    });
  }
  const now = Date.parse(asOf);
  const budget = Number(BigInt(s.window.requests) * (PERCENT - scaled(s.window.sloPct)) / PERCENT);
  const remaining = Math.max(0, budget - s.window.spent);
  const cap = Number(BigInt(remaining) * scaled(s.policy.allocationPct) / PERCENT);
  const alternatives = MODES.map(mode => {
    const [exposureMinPct, exposurePct] = exposure(s, mode);
    return {
      mode, exposurePct, exposureMinPct,
      impact: impactCount(s, exposurePct, s.recoveryMin),
      impactMin: impactCount(s, exposureMinPct, s.recoveryMin)
    };
  });
  const { exposureMinPct, exposurePct, impact, impactMin } = alternatives.find(row => row.mode === s.mode);
  const failureRate = s.rpm * s.failurePct / 100;
  const allowedExposurePct = failureRate ? Math.min(100, cap * 100 / (failureRate * s.recoveryMin)) : 100;
  const allowedRecoveryMin = failureRate && exposurePct ? cap * 100 / (failureRate * exposurePct) : null;
  const evidence = assessEvidence(s, now, exposurePct);
  issues.push(...evidence.issues);
  const reasons = [...issues];
  if (cap === 0) reasons.push("No failure allocation remains for this release.");
  else if (impact > cap) reasons.push("Modeled failures exceed the release allocation.");
  if (exposureMinPct !== exposurePct) reasons.push("Confirm the overlap between the target and shared cohorts.");
  if (s.connectorError) reasons.push("The reliability source is unavailable. Refresh required metrics.");
  if (now - Date.parse(s.window.end) > DAY) reasons.push("The reliability aggregate is over 24 hours old.");
  if (Date.parse(s.policy.effectiveAt) > now || Date.parse(s.policy.expiresAt) <= now) {
    reasons.push("The release policy is outside its effective dates.");
  }
  reasons.push(...evidence.reasons);
  const deferred = s.mode === "defer";
  return immutable({
    version: MODEL_VERSION, asOf, status: deferred ? "defer" : reasons.length ? "hold" : "eligible",
    reasons: deferred ? ["The change is deferred. Reassess before launch."] : reasons,
    issues, impact, impactMin, exposurePct, exposureMinPct, allowedExposurePct, allowedRecoveryMin,
    budget, remaining, cap, headroom: cap - impact, evidence: evidence.rows, alternatives,
    options: interventionOptions(s, cap, exposurePct),
    dependencies: s.dependencies.map(edge => ({
      ...edge, active: !deferred && (!edge.shared || s.mode !== "isolated")
    }))
  });
}

const RELIABILITY_UNITS = { rpm: "requests/min", requests: "requests", spent: "requests", sloPct: "percent" };

function mergeReliability(pack, base, errors, warnings) {
  checkFields(pack, ["kind", "version", "service", "synthetic", "source", "rpm", "window", "units"], "reliability", errors);
  if (!named(pack.source)) errors.push("Reliability aggregates require a named source.");
  if (checkFields(pack.units, Object.keys(RELIABILITY_UNITS), "units", errors)) {
    for (const [key, unit] of Object.entries(RELIABILITY_UNITS)) {
      if (pack.units[key] !== unit) errors.push("Expected " + unit + " for " + key + ".");
    }
  }
  if (timestamp(pack.window?.end) && Date.parse(pack.window.end) < Date.parse(base.window.end)) {
    warnings.push("This observation predates the active reliability window.");
  }
  if (pack.window?.end === base.window.end) warnings.push("This observation replaces the same time window.");
  if (pack.synthetic && !base.synthetic) errors.push("Exercise aggregates cannot qualify an operational review.");
  if (!pack.synthetic && base.synthetic) warnings.push("The exercise still uses synthetic assumptions.");
  return {
    ...base, rpm: pack.rpm, window: pack.window, connectorError: false,
    sources: { ...base.sources, traffic: pack.source, budget: pack.source }
  };
}

/** A versioned pack can update an existing service without carrying its traffic or evidence. */
export function policyPack({ service, environment, synthetic, policy, sources }) {
  return { kind: "policy", version: 1, service, environment, synthetic, policy: { ...policy }, source: sources.budget };
}

export function samePolicyScope(left, right) {
  return !!right && ["service", "environment", "synthetic"].every(key => left[key] === right[key]);
}

/**
 * Preview without changing the active review. Full scenarios retain their exact
 * values, including timestamps, so a signed record can be evaluated as issued.
 */
export function previewImport(data, asOf, base) {
  const errors = [];
  const warnings = [];
  const reject = message => ({ scenario: null, errors: [message], warnings });
  if (!record(data) || data.version !== 1) return reject("Expected a version 1 release file.");
  let scenario = data;
  if (data.kind === "service") {
    const { kind, ...template } = data;
    if (Object.hasOwn(template, "evidence")) return reject("Load observations separately from the service template.");
    scenario = { ...template, evidence: [] };
    warnings.push("Service templates begin without reviewed evidence.");
  } else if (data.kind === "policy") {
    checkFields(data, ["kind", "version", "service", "environment", "synthetic", "source", "policy"], "pack", errors);
    if (!samePolicyScope(data, base) || !record(base.sources)) {
      return reject("Select the matching service, environment and exercise type before loading this policy.");
    }
    if (!named(data.source)) return reject("The policy needs a named source.");
    if (data.policy?.version === base.policy?.version && record(data.policy) &&
        ["owner", "allocationPct", "effectiveAt", "expiresAt"].some(key => data.policy[key] !== base.policy[key])) {
      return reject("Assign a different policy version when the terms change.");
    }
    scenario = { ...base, policy: data.policy, sources: { ...base.sources, budget: data.source } };
    warnings.push("Only the policy and budget source will change. Signed decisions keep their original policy.");
  } else if (data.kind === "reliability" || data.kind === "rehearsal") {
    if (!record(base) || !record(base.window) || !Array.isArray(base.evidence) || data.service !== base.service) {
      return reject("Choose the matching service before importing observations.");
    }
    if (typeof data.synthetic !== "boolean") return reject("Specify whether these observations are synthetic.");
    if (data.kind === "reliability") {
      scenario = mergeReliability(data, base, errors, warnings);
    } else {
      checkFields(data, ["kind", "version", "service", "synthetic", "evidence"], "rehearsal", errors);
      if (!Array.isArray(data.evidence) || !data.evidence.length || data.evidence.length > 200) {
        return reject("Choose a rehearsal containing 1 to 200 observations.");
      }
      if (data.synthetic !== base.synthetic || data.evidence.some(row => row?.synthetic !== data.synthetic)) {
        return reject("Keep exercise observations separate from operational reviews.");
      }
      scenario = { ...base, evidence: [...base.evidence, ...data.evidence] };
    }
  }
  const result = evaluateScenario(scenario, asOf);
  errors.push(...result.issues);
  if (result.evidence.some(row => row.status === "future")) warnings.push("One or more reviews are dated after the evaluation.");
  if (result.evidence.some(row => row.status === "mismatch")) warnings.push("Some observations are outside the modeled scope.");
  if (!errors.length && result.status === "hold") warnings.push(...result.reasons);
  return { scenario: errors.length ? null : structuredClone(scenario), errors, warnings };
}
