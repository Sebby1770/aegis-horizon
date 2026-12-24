import { releaseChoices, withinLimit } from "./fleet-model.js";

// For the same exact spend and the same two counts, only the least loss can
// improve a future allocation. Each remaining release adds independent values.
// Keep one deterministic witness per state. Space is bounded by 73 * 13 * 13.
export function buildFrontier(scenarios, asOf, locked = []) {
  const menus = releaseChoices(scenarios, asOf, locked);
  let states = [{ days: 0, within: 0, eligible: 0, impact: 0, actions: [] }];
  let combinations = 1;
  const stride = scenarios.length + 1;
  for (const menu of menus) {
    const next = new Map();
    combinations *= menu.length;
    for (const { option, projected } of menu) {
      for (const prior of states) {
        const days = prior.days + option.days;
        const within = prior.within + Number(withinLimit(projected));
        const eligible = prior.eligible + Number(projected.status === "eligible");
        const impact = prior.impact + projected.impact;
        const key = (days * stride + within) * stride + eligible;
        if (next.has(key) && next.get(key).impact <= impact) continue;
        next.set(key, { days, within, eligible, impact, actions: [...prior.actions, option.id] });
      }
    }
    states = Array.from(next.values());
  }
  states.sort((a, b) => a.days - b.days || b.eligible - a.eligible || b.within - a.within || a.impact - b.impact);
  // Earlier rows already use no more time. Track the lowest impact seen for
  // each pair of minimum counts so a later dominated result cannot reappear.
  const lowest = new Float64Array(stride * stride).fill(Infinity);
  const frontier = states.filter(row => {
    if (row.impact >= lowest[row.within * stride + row.eligible]) return false;
    for (let w = 0; w <= row.within; w++) {
      for (let e = 0; e <= row.eligible; e++) {
        const i = w * stride + e;
        lowest[i] = Math.min(lowest[i], row.impact);
      }
    }
    return true;
  });
  return { combinations, frontier };
}

export function solveTargets(search, { eligible, within, impact }) {
  if (![eligible, within, impact].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  return search.frontier.find(row => row.eligible >= eligible && row.within >= within && row.impact <= impact) ?? null;
}

// For each available budget, show the best impact possible while satisfying
// both floors. Keep only improvements, including the first feasible budget.
export function capacitySteps(search, { eligible, within }) {
  const steps = [];
  for (const row of search.frontier) {
    if (row.eligible < eligible || row.within < within) continue;
    if (steps.length && steps.at(-1).impact <= row.impact) continue;
    if (steps.at(-1)?.days === row.days) steps.pop();
    steps.push(row);
  }
  return steps;
}
