import { MAX_DAYS, MAX_RELEASES, planFleet } from "./fleet-model.js";
import { planWaves } from "./launch-waves.js";
import { reviewDefaults, windowSearch } from "./window-search.js";

// Save the constraints, never an eligibility verdict, booking or computed result.
// Locks always come from the working plan, even after switching plans A and B.
export { reviewDefaults };

export function validateReview(review) {
  const keys = Object.keys(reviewDefaults());
  const between = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
  if (!review || typeof review !== "object" || Object.keys(review).length !== keys.length ||
      !keys.every(key => Object.hasOwn(review, key)) ||
      !between(review.days, 0, MAX_DAYS) || !between(review.delay, 0, 1440) ||
      !between(review.parallel, 1, 4) || !between(review.slots, 1, MAX_RELEASES) ||
      !between(review.minutes, 5, 120) || typeof review.requireLimits !== "boolean" ||
      (review.maxFailures !== null && !between(review.maxFailures, 0, Number.MAX_SAFE_INTEGER))) {
    throw new RangeError("Invalid review window, effort or failure limits.");
  }
  return review;
}

export function schedulePlan(plan, options) {
  const schedule = planWaves(plan.rows.map(row => row.proposed), plan.rows[0].result.asOf, options);
  const active = plan.rows.filter(row => row.projected.status !== "defer").length;
  const issues = [];
  if (plan.daysUsed > options.days) issues.push("over budget");
  if (options.requireLimits && active > plan.totals.withinAfter) issues.push("release limit exceeded");
  if (options.maxFailures !== null && plan.totals.after > options.maxFailures) issues.push("above ceiling");
  return { schedule, active, issues };
}

// Compute adjacent slot counts in the same search. A point is a budget
// ceiling, not a request to spend unused days on unrelated interventions.
export function affordable(rows, days) {
  return rows.findLast(row => row && row.days <= days) ?? null;
}

export function reviewDecision(working, settings, constraints) {
  const options = { ...validateReview(constraints), locked: [...settings.locked] };
  const inputs = working.rows.map(row => row.scenario);
  const stamp = working.rows[0].result.asOf;
  const baseline = schedulePlan(working, options);
  const search = windowSearch(inputs, stamp, { ...options, slots: Math.min(MAX_RELEASES, Math.max(5, options.slots + 1)) });
  const rows = search.rowsBySlots[options.slots];
  const best = affordable(rows, options.days);
  const next = rows.find(row => row && row.count > (best?.count ?? -1));
  const config = best && { days: options.days, locked: [...options.locked], objective: "custom", actions: [...best.actions] };
  const candidate = best && planFleet(inputs, stamp, config);
  const selected = candidate && schedulePlan(candidate, options);
  return { options, baseline, working, candidate, config, selected, rows, next,
    rowsBySlots: search.rowsBySlots, floorImpact: search.floorImpact, blocked: search.blocked };
}

// A later start can only close existing windows. Hold the actions fixed but
// allow reviews to change slots. No future observation is credited as proof.
export function latestDelay(candidate, options, count) {
  if (!count) return null;
  let lo = options.delay, hi = 1440;
  const scenarios = candidate.rows.map(row => row.proposed);
  const at = candidate.rows[0].result.asOf;
  while (lo < hi) {
    const delay = Math.ceil((lo + hi) / 2);
    if (planWaves(scenarios, at, { ...options, delay }).scheduled >= count) lo = delay;
    else hi = delay - 1;
  }
  return lo;
}
