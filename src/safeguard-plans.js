import { coverage, integrityScore, continuityScore } from "./score.js";
import { CONTROL_KEYS } from "./sanitize.js";
import { evidenceLedger } from "./studio-evidence.js";

const names = {
  approvals: "Approvals", recovery: "Recovery", attestation: "Evidence signing", privacy: "Privacy"
};

export function defaultConstraints() {
  const item = (effort, lead, team) => ({
    effort, lead, team, required: false, requires: "", excludes: "", claim: "", source: "Exercise estimate"
  });
  return {
    capacity: 4,
    deadline: 5,
    costs: {
      approvals: item(2, 2, "Governance"),
      recovery: item(4, 5, "Reliability"),
      attestation: item(3, 3, "Platform"),
      privacy: item(1, 2, "Privacy")
    }
  };
}

function daysValid(days) {
  return Number.isInteger(days) && days >= 0 && days <= 3650;
}

function validateConstraints({ capacity, deadline, costs }) {
  if (!daysValid(capacity) || !daysValid(deadline)) return "Use whole days from 0 to 3,650 for capacity and deadline.";
  for (const key of CONTROL_KEYS) {
    const chain = new Set();
    let cursor = key;
    while (cursor) {
      if (chain.has(cursor)) return "Prerequisites form a cycle. Remove a dependency to continue.";
      if (!CONTROL_KEYS.includes(cursor) || !costs?.[cursor]) return "Unknown safeguard in prerequisites.";
      chain.add(cursor);
      cursor = costs[cursor].requires;
    }
    const excluded = costs[key].excludes;
    if (excluded && (!CONTROL_KEYS.includes(excluded) || excluded === key)) return "Choose a different safeguard to exclude.";
  }
  return "";
}

function evaluateChoice(controls, live, constraints, evidence) {
  const reasons = [];
  const teams = new Set();
  let effort = 0;
  let lead = 0;
  const enabled = CONTROL_KEYS.filter(key => controls[key]);
  for (const key of CONTROL_KEYS) {
    const cost = constraints.costs[key];
    if (!controls[key]) {
      if (cost.required) reasons.push(`${names[key]} is required`);
      continue;
    }
    if (cost.requires && !controls[cost.requires]) reasons.push(`${names[key]} needs ${names[cost.requires]}`);
    if (cost.excludes && controls[cost.excludes]) reasons.push(`${names[key]} conflicts with ${names[cost.excludes]}`);
    if (cost.claim && evidence.get(cost.claim) !== "Current") reasons.push(`${names[key]} needs current proof`);
    if (live.controls[key]) continue;
    if (!daysValid(cost.effort) || !daysValid(cost.lead)) {
      reasons.push(`Missing or invalid estimate for ${names[key]}`);
      effort = lead = null;
    } else if (effort !== null) {
      effort += cost.effort;
      // Conservative calendar schedule: successive additions run serially.
      lead += cost.lead;
    }
    if (!cost.team?.trim()) reasons.push(`Assign a team for ${names[key]}`);
    else teams.add(cost.team.trim());
    if (!cost.source?.trim()) reasons.push(`Cite an estimate for ${names[key]}`);
  }
  const effortGap = effort - constraints.capacity;
  if (effortGap > 0) reasons.push(`Needs ${effortGap} more engineer-day${effortGap === 1 ? "" : "s"}`);
  const scheduleGap = lead - constraints.deadline;
  if (scheduleGap > 0) reasons.push(`Needs ${scheduleGap} more calendar day${scheduleGap === 1 ? "" : "s"}`);
  return { controls, label: enabled.map(key => names[key]).join(" + ") || "No safeguards",
    effort, lead, teams: [...teams], reasons };
}

function dominates(a, b) {
  if (a.integrity < b.integrity || a.continuity < b.continuity || a.coverage < b.coverage ||
      a.effort > b.effort || a.lead > b.lead) return false;
  return a.integrity > b.integrity || a.continuity > b.continuity || a.coverage > b.coverage ||
    a.effort < b.effort || a.lead < b.lead;
}

export function controlMask(controls) {
  return CONTROL_KEYS.reduce((mask, key, index) => controls[key] ? mask | (1 << index) : mask, 0);
}

/** Keep every option and its exclusion reason, including ties on the Pareto frontier. */
export function enumeratePlans(constraints, state, mission, lens, horizon, weights) {
  const error = validateConstraints(constraints);
  if (error) return { error, choices: [], frontier: [] };
  const evidence = new Map(evidenceLedger(state, mission).map(row => [row.claim, row.status]));
  const choices = [];
  for (let mask = 0; mask < 2 ** CONTROL_KEYS.length; mask++) {
    const controls = Object.fromEntries(CONTROL_KEYS.map((key, i) => [key, Boolean(mask & (1 << i))]));
    const args = [{ ...state, controls }, mission, lens, horizon, weights];
    choices.push({
      mask, ...evaluateChoice(controls, state, constraints, evidence),
      integrity: integrityScore(...args), continuity: continuityScore(...args), coverage: coverage(...args)
    });
  }
  const feasible = choices.filter(row => row.reasons.length === 0);
  const frontier = feasible.filter(row => !feasible.some(other => dominates(other, row)));
  for (const row of feasible) row.dominatedBy = frontier.find(other => dominates(other, row))?.mask;
  return { error: "", choices, frontier };
}
