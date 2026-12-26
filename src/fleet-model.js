import { MODEL_VERSION, createScenario, evaluateScenario, timestamp, withMode, withRehearsal } from "./release-model.js";

export const objectives = Object.freeze({
  limits: "Meet more limits", impact: "Reduce failures", review: "Prioritize review"
});
export const strategyNames = Object.freeze({ ...objectives, custom: "Custom allocation" });
export const MAX_RELEASES = 12;
export const MAX_DAYS = 6 * MAX_RELEASES; // At most one intervention per service, costing up to six days.
const MAX_BYTES = 2_000_000;
const KIND = "aegis-fleet";

// A second service can use the same upstream system without sharing an error budget.
// Each window covers 30 days at the given rate. The baseline policy allocates 25%.
function exercise(asOf, { dependency, cohort, spent, proof, ...fields }) {
  const s = createScenario(fields.mode, asOf);
  return withRehearsal({
    ...s, ...fields,
    window: { ...s.window, requests: fields.rpm * 30 * 1440, spent },
    sources: {
      ...s.sources,
      traffic: "Synthetic 30-day aggregate for " + fields.service,
      scope: dependency + " dependency exercise",
      failure: fields.failurePct + "% conditional fault assumption"
    },
    dependencies: [
      { from: fields.service, to: dependency, required: true, shared: false, fallbackPct: 0, source: "Service catalog" },
      { from: cohort, to: dependency, required: true, shared: true, fallbackPct: 0, source: "Cohort rehearsal" }
    ]
  }, asOf, proof);
}

export function createFleet(asOf) {
  if (!timestamp(asOf)) throw new Error("Specify the exercise time with a timezone.");
  return [
    createScenario("shared", asOf),
    exercise(asOf, {
      service: "Checkout API", build: "cart-085", owner: "Commerce SRE", mode: "shared",
      dependency: "Session service", cohort: "Saved carts",
      rpm: 50000, rolloutPct: 5, sharedPct: 27, overlapPct: 2,
      failurePct: 10, recoveryMin: 12, capacityDays: 4, spent: 984000
    }),
    exercise(asOf, {
      service: "Card payments", build: "pay-142", owner: "Payments SRE", mode: "shared",
      dependency: "Ledger API", cohort: "Recurring payments",
      rpm: 80000, rolloutPct: 10, sharedPct: 45, overlapPct: 5,
      failurePct: 15, recoveryMin: 10, capacityDays: 6, spent: 1656000
    }),
    exercise(asOf, {
      service: "Funds transfer", build: "bank-037", owner: "Treasury SRE", mode: "isolated",
      dependency: "Ledger API", cohort: "Scheduled transfers",
      rpm: 20000, rolloutPct: 5, sharedPct: 27, overlapPct: 2,
      failurePct: 20, recoveryMin: 20, capacityDays: 2, spent: 400000
    }),
    exercise(asOf, {
      service: "Catalog search", build: "find-167", owner: "Search SRE", mode: "full",
      dependency: "Product index", cohort: "Recommendations",
      rpm: 200000, rolloutPct: 5, sharedPct: 25, overlapPct: 0,
      failurePct: 10, recoveryMin: 15, capacityDays: 6, spent: 3040000
    }),
    exercise(asOf, {
      service: "Mobile orders", build: "app-203", owner: "Mobile SRE", mode: "isolated",
      dependency: "Product index", cohort: "Saved orders",
      rpm: 60000, rolloutPct: 5, sharedPct: 32, overlapPct: 1,
      failurePct: 25, recoveryMin: 8, capacityDays: 2, spent: 1260000, proof: "expired"
    })
  ];
}

// A future replacement is ignored by today's evaluator. Check that the
// reference will remain valid as the clock passes its review timestamp.
// Expired and rejected replacements are validated by the evaluator too.
function laterIssue(scenario, result) {
  let last;
  for (const row of result.evidence) {
    if (row.status === "future" && row.supersedes && (!last || Date.parse(row.reviewedAt) > Date.parse(last))) {
      last = row.reviewedAt;
    }
  }
  return last && evaluateScenario(scenario, last).issues[0];
}

function inspectFleet(scenarios, asOf) {
  if (!Array.isArray(scenarios) || !scenarios.length || scenarios.length > MAX_RELEASES) {
    throw new Error("Provide between 1 and " + MAX_RELEASES + " release scenarios.");
  }
  if (!timestamp(asOf)) throw new Error("Specify the evaluation time with a timezone.");
  const seen = new Set();
  const results = [];
  for (const [i, s] of scenarios.entries()) {
    const result = evaluateScenario(s, asOf);
    const issue = result.issues[0] || laterIssue(s, result);
    if (issue) throw new Error("Release " + (i + 1) + " — " + issue);
    if (s.synthetic !== scenarios[0].synthetic || s.evidence.some(row => row.synthetic !== s.synthetic)) {
      throw new Error("Keep synthetic exercises separate from operational releases and observations.");
    }
    const identity = [s.service, s.build, s.environment].map(value =>
      value.normalize("NFKC").toLowerCase().replace(/\p{Cf}/gu, "").trim().replace(/\s+/g, " "));
    if (identity.some(value => !value)) throw new Error("Provide a visible service, build and environment.");
    const key = JSON.stringify(identity);
    if (seen.has(key)) throw new Error("Duplicate release for " + s.service + " / " + s.build + " / " + s.environment + ".");
    seen.add(key);
    results.push(result);
  }
  return results;
}

export function validateFleet(scenarios, asOf) {
  inspectFleet(scenarios, asOf);
  if (new TextEncoder().encode(JSON.stringify(envelope(scenarios), null, 2)).length > MAX_BYTES) {
    throw new Error("The release bundle exceeds 2 MB. Keep fewer releases or observations.");
  }
  return scenarios;
}

function envelope(scenarios) {
  return { kind: KIND, version: 1, model: MODEL_VERSION, scenarios };
}

// Export only inputs. Validate the shape against the most recent completed
// window without adding a system clock to the pure file format.
export function fleetFile(scenarios) {
  const asOf = Array.isArray(scenarios) && scenarios.length <= MAX_RELEASES
    ? scenarios.map(s => s?.window?.end).filter(timestamp).sort((a, b) => Date.parse(b) - Date.parse(a))[0]
    : undefined;
  return envelope(structuredClone(validateFleet(scenarios, asOf)));
}

export function readFleet(file, asOf) {
  if (!file || typeof file !== "object" || Array.isArray(file) || Object.keys(file).length !== 4 ||
      !["kind", "version", "model", "scenarios"].every(key => Object.hasOwn(file, key)) ||
      file.kind !== KIND || file.version !== 1 || file.model !== MODEL_VERSION) {
    throw new Error("Expected a version 1 release bundle for model " + MODEL_VERSION + ".");
  }
  return structuredClone(validateFleet(file.scenarios, asOf));
}

// Use the full identity when a service appears in more than one release.
export function releaseLabel(scenario, rows) {
  const matches = rows.filter(row => row.scenario.service === scenario.service);
  return matches.length > 1 ? [scenario.service, scenario.build, scenario.environment].join(" / ") : scenario.service;
}

export function withinLimit(result) {
  return result.status !== "defer" && result.cap > 0 && result.impact !== null && result.impact <= result.cap;
}

function choicesFor(scenario, result, locked) {
  const choices = [{
    scenario, result, proposed: scenario, projected: result,
    option: result.options[0] ?? { id: "current", label: "Deferred", days: 0 }
  }];
  if (locked) return choices;
  for (const option of result.options) {
    // An intervention may still be over budget. Keep it in the comparison
    // if there is capacity for it, and leave the projected hold visible.
    if (!option.days || option.days > scenario.capacityDays || option.impact > result.impact) continue;
    const isolate = option.id === "isolate" || option.id === "both";
    if (isolate && !scenario.rolloutPct) continue;
    const next = isolate ? withMode(scenario, "isolated") : scenario;
    const proposed = { ...next, recoveryMin: option.recoveryMin };
    // Never manufacture a faster rehearsal or refresh expired evidence.
    const projected = evaluateScenario(proposed, result.asOf);
    if (projected.issues.length || laterIssue(proposed, projected)) continue;
    // Rounding can hide an improvement to eligibility for low-traffic services.
    if (proposed.mode === scenario.mode && proposed.recoveryMin === scenario.recoveryMin) continue;
    if (option.id === "both" && (proposed.mode === scenario.mode || proposed.recoveryMin === scenario.recoveryMin)) continue;
    choices.push({ scenario, result, proposed, projected, option });
  }
  return choices;
}

function better(a, b, objective) {
  if (!b) return true;
  const moreWithin = a.within - b.within;
  const lessImpact = b.impact - a.impact;
  const score = objective === "impact" ? lessImpact || moreWithin :
    (objective === "review" ? a.eligible - b.eligible : 0) || moreWithin || lessImpact;
  return score ? score > 0 : a.used < b.used;
}

// A multiple-choice knapsack. Prefixes are independent because shared paths
// identify co-exposure without establishing how requests overlap across services.
// Each individual estimate is rounded up by the evaluator. Even 12 cases at
// 1e9 requests/min for 525600 minutes sum to less than MAX_SAFE_INTEGER.
export function releaseChoices(scenarios, asOf, locked = []) {
  const results = inspectFleet(scenarios, asOf);
  if (!Array.isArray(locked) || new Set(locked).size !== locked.length ||
      locked.some(index => !Number.isInteger(index) || index < 0 || index >= scenarios.length)) {
    throw new Error("Choose valid release indices to lock, each at most once.");
  }
  return scenarios.map((scenario, index) => choicesFor(scenario, results[index], locked.includes(index)));
}

// Keep the actual selected actions at every budget. A stress comparison
// must apply the shock *after* the preset selects its normal actions.
export function presetAllocations(menus, objective) {
  if (!Object.hasOwn(objectives, objective)) throw new Error("Choose a preset objective.");
  let best = Array.from({ length: MAX_DAYS + 1 }, () => ({ used: 0, impact: 0, within: 0, eligible: 0, rows: [] }));
  for (const choices of menus) {
    best = best.map((_, budget) => {
      let winner;
      for (const row of choices) {
        const prefix = best[budget - row.option.days];
        if (!prefix) continue;
        const next = {
          used: prefix.used + row.option.days,
          impact: prefix.impact + row.projected.impact,
          within: prefix.within + Number(withinLimit(row.projected)),
          eligible: prefix.eligible + Number(row.projected.status === "eligible"),
          rows: [...prefix.rows, row]
        };
        if (better(next, winner, objective)) winner = next;
      }
      return winner;
    });
  }
  return best;
}

export function planFleet(scenarios, asOf, { days = 8, objective = "limits", locked = [], actions } = {}) {
  const menus = releaseChoices(scenarios, asOf, locked);
  if (!Number.isInteger(days) || days < 0 || days > MAX_DAYS) {
    throw new Error("Choose a whole number of engineer-days from 0 to " + MAX_DAYS + ".");
  }
  if (typeof objective !== "string" || !Object.hasOwn(strategyNames, objective)) throw new Error("Unknown planning objective.");
  const results = menus.map(menu => menu[0].result);
  const countEligible = values => values.filter(r => r.status === "eligible").length;
  const countWithin = values => values.filter(withinLimit).length;
  const sum = values => values.reduce((total, r) => total + r.impact, 0);
  const menusByRelease = menus.map(menu => menu.map(row => row.option));
  if (objective === "custom") {
    if (!Array.isArray(actions) || actions.length !== menus.length) throw new Error("Choose one action per release.");
    const rows = menus.map((menu, i) => {
      const row = menu.find(item => item.option.id === actions[i]);
      if (!row) throw new Error("Action unavailable for release " + (i + 1) + ". Check the release scope, capacity and locks.");
      return row;
    });
    const daysUsed = rows.reduce((total, row) => total + row.option.days, 0);
    if (daysUsed > days) throw new Error("The selected work exceeds the available engineer-days.");
    const projected = rows.map(row => row.projected);
    return { rows, daysUsed, menus: menusByRelease, totals: {
      before: sum(results), after: sum(projected),
      withinBefore: countWithin(results), withinAfter: countWithin(projected),
      eligibleBefore: countEligible(results), eligibleAfter: countEligible(projected)
    } };
  }
  const best = presetAllocations(menus, objective);
  const selected = best[days];
  return {
    rows: selected.rows,
    daysUsed: selected.used,
    menus: menusByRelease,
    totals: {
      before: best[0].impact, after: selected.impact,
      withinBefore: best[0].within, withinAfter: selected.within,
      eligibleBefore: results.filter(r => r.status === "eligible").length,
      eligibleAfter: selected.eligible
    },
    outcomes: best.map(({ used, impact, eligible, within }, days) => ({ days, used, impact, eligible, within })),
    frontier: best.map(({ impact, within }, days) => ({ days, impact, within }))
  };
}
