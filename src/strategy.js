import { buildFrontier, scorePlan, solveTargets, capacitySteps } from "./frontier.js";
import { MAX_DAYS, objectives, planFleet, presetAllocations, releaseChoices, strategyNames, validateFleet } from "./fleet-model.js";
import { MODEL_VERSION, timestamp } from "./release-model.js";
import { validateReview, schedulePlan } from "./review-window.js";
import { element, button, num, table } from "./review-view.js";

const fields = (obj, keys) => obj && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));

function checkSettings(item, count) {
  const keys = ["days", "objective", "locked"];
  if (item?.objective === "custom") keys.push("actions");
  if (!fields(item, keys) || !Number.isInteger(item.days) ||
      item.days < 0 || item.days > MAX_DAYS || typeof item.objective !== "string" ||
      !Object.hasOwn(strategyNames, item.objective) || !Array.isArray(item.locked) ||
      new Set(item.locked).size !== item.locked.length ||
      item.locked.some(i => !Number.isInteger(i) || i < 0 || i >= count)) {
    throw new Error("Invalid capacity, objective or release locks in this session.");
  }
}

function formatVersion(a, b, stress, review) {
  if (review) return 4;
  if (stress) return 3;
  return a?.objective === "custom" || b?.objective === "custom" ? 2 : 1;
}

export function readSession(data, asOf) {
  const keys = ["kind", "version", "model", "saved", "scenarios", "settings", "comparison"];
  const hasStress = data?.version === 3 || (data?.version === 4 && Object.hasOwn(data, "stress"));
  if (data?.version === 4) keys.push("review");
  if (hasStress) keys.push("stress", "goals");
  if (!fields(data, keys) ||
      data.kind !== "aegis-planning" || data.version !== formatVersion(data.settings, data.comparison, data.stress, data.review) ||
      data.model !== MODEL_VERSION ||
      !timestamp(data.saved) || new TextEncoder().encode(JSON.stringify(data, null, 2)).length > 2_000_000) {
    throw new Error("Expected a complete Aegis planning session of at most 2 MB.");
  }
  validateFleet(data.scenarios, asOf);
  checkSettings(data.settings, data.scenarios.length);
  checkSettings(data.comparison, data.scenarios.length);
  for (const config of [data.settings, data.comparison]) {
    if (config.objective === "custom") planFleet(data.scenarios, asOf, config);
  }
  if (data.version === 4) validateReview(data.review);
  if (hasStress) {
    if (!fields(data.stress, ["traffic", "recovery"])) throw new Error("Expected traffic and recovery increases.");
    if (!fields(data.goals, ["eligible", "within", "impact"]) ||
        Object.values(data.goals).some(n => !Number.isSafeInteger(n) || n < 0) ||
        data.goals.eligible > data.scenarios.length || data.goals.within > data.scenarios.length) {
      throw new Error("Expected valid stress targets for this portfolio.");
    }
    if (data.scenarios.every(s => s.mode === "defer")) throw new Error("Stress sessions need an active release.");
    scorePlan(planFleet(data.scenarios, asOf, data.settings), data.stress);
  }
  return structuredClone(data);
}

export function sessionFile(plan, settings, comparison, stress = null, goals = null, review = null) {
  const saved = plan.rows[0].result.asOf;
  return readSession({
    kind: "aegis-planning", version: formatVersion(settings, comparison, stress, review), model: MODEL_VERSION, saved,
    scenarios: plan.rows.map(row => row.scenario), settings, comparison,
    ...(stress ? { stress, goals } : {}), ...(review ? { review } : {})
  }, saved);
}

// Compare the three policies the allocation screen can actually reproduce.
// Each call computes all 73 capacities. We never interpolate across switches.
export function policyCurves(scenarios, asOf, locked, shock = null) {
  const menus = releaseChoices(scenarios, asOf, locked);
  return Object.keys(objectives).flatMap(objective =>
    presetAllocations(menus, objective).map(({ used, impact, within, eligible, rows }, days) => ({
      objective, days, used, ...(shock ? scorePlan({ rows }, shock) : { impact, within, eligible })
    })));
}

export function findCapacity(curves, { eligible, within, impact }) {
  if (![eligible, within, impact].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  return curves.filter(row => row.eligible >= eligible && row.within >= within && row.impact <= impact)
    .sort((a, b) => a.days - b.days || b.eligible - a.eligible || b.within - a.within || a.impact - b.impact)[0] ?? null;
}

function box(cls, ...children) {
  const host = element("div", null, cls);
  host.append(...children);
  return host;
}

function field(label, input) {
  const host = element("label", label);
  host.append(input);
  return host;
}

function numberField(id, max) {
  const node = element("input");
  Object.assign(node, { id, type: "number", min: "0", step: "1", max: String(max), required: true });
  return node;
}

const signed = value => value > 0 ? "+" + num(value) : num(value);
const state = status => ({ eligible: "Eligible", hold: "Hold", defer: "Deferred" })[status];

function summary(plan, settings, id, name) {
  const { totals, daysUsed, rows } = plan;
  const card = box("candidate surface", box("between", element("span", name, "eyebrow"),
    element("small", daysUsed + " / " + settings.days + " days · " + settings.locked.length + " locked")),
    element("h2", strategyNames[settings.objective]), element("strong", num(totals.after)), element("small", "Modeled failed requests"));
  card.id = id;
  const track = box("candidate-track");
  track.setAttribute("aria-hidden", "true");
  const bar = element("i");
  bar.style.width = 100 * totals.after / Math.max(1, totals.before) + "%";
  track.append(bar);
  card.append(track, box("between", element("span", totals.withinAfter + " / " + rows.length + " within limit"),
    element("span", totals.eligibleAfter + " / " + rows.length + " eligible")));
  return card;
}

export function createComparison(host, adopt, getReview = () => null) {
  let comparison, base, active, curves, space, shock, targets;
  const stressRow = box("paired-shock");
  const reviewRow = box("paired-review");
  const objective = element("select");
  objective.id = "compareObjective";
  for (const [id, label] of Object.entries(objectives)) objective.append(new Option(label, id));
  const custom = new Option(strategyNames.custom, "custom");
  custom.disabled = true;
  objective.append(custom);
  const days = numberField("compareDays", MAX_DAYS);
  const cards = box("compare-cards");
  const trade = element("p", "", "trade-line");
  trade.setAttribute("role", "status");
  const candidates = box("compare-changes");
  const swaps = button("Use plan B", () => {
    if (!days.reportValidity()) return;
    const previous = active;
    const next = comparison;
    comparison = structuredClone(previous);
    adopt(structuredClone(next));
  }, "primary");
  swaps.id = "useCandidate";
  const locks = element("details");
  const lockLabel = element("summary");
  const lockList = box("comparison-locks");
  locks.append(lockLabel, lockList);
  const resets = button("Copy A to B", () => { comparison = structuredClone(active); display(); }, "quiet");
  const eligible = numberField("goalEligible", 12);
  const within = numberField("goalWithin", 12);
  const impact = numberField("goalImpact", Number.MAX_SAFE_INTEGER);
  const target = box("target-result");
  target.setAttribute("role", "status");
  const coverage = element("p", "", "sub");
  const steps = box("budget-steps");
  const explore = button("Find a missed option", () => {
    const row = missedOption();
    if (row) {
      eligible.value = row.eligible;
      within.value = row.within;
      impact.value = row.impact;
      search();
      finder.scrollIntoView({ block: "nearest" });
    }
  }, "quiet");
  explore.id = "findGap";
  const finder = box("surface block target-tool", box("title-row", element("h2", "Find the smallest budget"), explore),
    coverage,
    box("goal-fields", field("Minimum eligible", eligible), field("Minimum within limit", within),
      field("Maximum modeled failures", impact)), target, steps);
  const adjustments = box("compare-toolbar", field("Plan B objective", objective), field("Budget in days", days), resets, swaps);
  host.replaceChildren(cards, reviewRow, stressRow, box("surface comparison-tools", adjustments, trade, locks),
    finder, box("surface block", element("h2", "What changes by release"), candidates));
  const caveat = element("p", "In the exercise, isolation replays synthetic exposure evidence without renewing it. Imported operational releases need their own scoped proof.", "sub");
  trade.after(caveat);
  function missedOption() {
    return space.frontier.filter(row =>
      row.days <= comparison.days && !curves.some(p => p.days <= row.days && p.impact <= row.impact &&
        p.eligible >= row.eligible && p.within >= row.within))
      .sort((a, b) => b.days - a.days || b.eligible - a.eligible || a.impact - b.impact)[0];
  }
  function asSettings(row) {
    const preset = curves.find(p => p.days === row.days && p.impact === row.impact &&
      p.within === row.within && p.eligible === row.eligible);
    const config = { days: row.days, objective: preset?.objective ?? "custom", locked: [...comparison.locked] };
    if (!preset) config.actions = [...row.actions];
    return config;
  }
  function preview(row) {
    comparison = asSettings(row);
    display();
    host.scrollIntoView({ block: "start" });
    swaps.focus({ preventScroll: true });
  }
  function search() {
    steps.replaceChildren();
    if ([eligible, within, impact].some(input => !input.validity.valid)) {
      targets = null;
      target.textContent = "Use whole non-negative values. Release counts cannot exceed the portfolio size.";
      return;
    }
    const goals = { eligible: eligible.valueAsNumber, within: within.valueAsNumber, impact: impact.valueAsNumber };
    if (shock) targets = goals;
    const result = solveTargets(space, goals);
    const reference = findCapacity(curves, goals);
    const choices = capacitySteps(space, goals);
    if (choices.length) {
      const line = box("budget-sequence");
      const peak = Math.max(1, choices[0].impact);
      for (const row of choices) {
        const step = button("", () => preview(row));
        step.setAttribute("aria-label", "Preview " + row.days + " days with " + num(row.impact) + " failures in B");
        step.classList.toggle("meets-target", row.impact <= goals.impact);
        const fill = element("i");
        fill.style.width = 100 * row.impact / peak + "%";
        step.append(element("small", row.days + " days"), box("budget-band", fill), element("strong", num(row.impact)));
        line.append(step);
      }
      steps.append(element("small", "Fewest failures at each improvement in capacity, holding both minimums. Select a budget to preview it in B."), line);
    }
    if (!result) {
      const eligibleMax = Math.max(...space.frontier.map(row => row.eligible));
      const withinMax = Math.max(...space.frontier.map(row => row.within));
      target.textContent = "No strategy meets all three goals. " + (choices.length ?
        "The fewest failures with these minimums is " + num(choices.at(-1).impact) + "." :
        "At most " + eligibleMax + " can be eligible and at most " + withinMax + " within limit, considered separately. Check locks and supporting evidence.");
      return;
    }
    const set = button("Preview in B", () => preview(result));
    set.id = "tryBudget";
    const saved = reference ? reference.days - result.days : 0;
    const gain = !reference ? "None of the three presets meets these goals." : saved > 0 ?
      "The first matching preset costs " + reference.days + " days. Save " + saved + (saved === 1 ? " day" : " days") + " with a custom mix." :
      "A preset also meets the goals at this budget.";
    target.replaceChildren(box("node-text",
      element("strong", result.days + (result.days === 1 ? " engineer-day" : " engineer-days") + " · " + strategyNames[asSettings(result).objective]),
      element("span", result.eligible + " eligible · " + result.within + " within limit · " + num(result.impact) + " failures"), element("small", gain)), set);
  }
  function reviewCounts(other) {
    const options = getReview();
    reviewRow.hidden = !options;
    if (!options) return;
    const link = element("a", "Review planner →", "button");
    link.href = "#reviews";
    try {
      const metric = (label, plan) => {
        const { schedule, issues } = schedulePlan(plan, options);
        return box("node-text", element("strong", label + " · " + schedule.scheduled + " scheduled"),
          element("small", issues.length ? issues.join(" · ") : "Within constraints"));
      };
      reviewRow.replaceChildren(box("node-text", element("strong", "Owner reviews · Before stress"),
        element("small", options.slots + " × " + options.minutes + " min · " + options.parallel + " in parallel")),
        metric("A", base), metric("B", other), link);
    } catch (error) {
      reviewRow.replaceChildren(element("small", error.message), link);
    }
  }
  function display(updateLocks = true) {
    const scenarios = base.rows.map(row => row.scenario);
    caveat.hidden = !scenarios[0].synthetic;
    const at = base.rows[0].result.asOf;
    const other = planFleet(scenarios, at, comparison);
    reviewCounts(other);
    custom.hidden = comparison.objective !== "custom";
    objective.value = comparison.objective;
    days.min = custom.hidden ? 0 : other.daysUsed;
    days.value = comparison.days;
    swaps.disabled = false;
    const scope = shock ? " · Before stress" : "";
    cards.replaceChildren(summary(base, active, "baselineCard", "A · Working plan" + scope),
      summary(other, comparison, "candidateCard", "B · Alternative" + scope));
    const a = base.totals, b = other.totals;
    finder.querySelector("h2").textContent = shock ? "Find the smallest budget under stress" : "Find the smallest budget";
    eligible.parentNode.firstChild.textContent = shock ? "Minimum eligible before stress" : "Minimum eligible";
    within.parentNode.firstChild.textContent = shock ? "Minimum within limit under stress" : "Minimum within limit";
    impact.parentNode.firstChild.textContent = shock ? "Maximum stressed failures" : "Maximum modeled failures";
    stressRow.hidden = !shock;
    if (shock) {
      const score = (label, plan) => {
        const value = scorePlan(plan, shock);
        return box("node-text", element("strong", label + " · " + num(value.impact) + " failures"),
          element("small", value.within + " within limit"));
      };
      const dismiss = button("Clear test", () => { shock = null; display(false); }, "quiet");
      stressRow.replaceChildren(box("node-text", element("strong", "Stress comparison"),
        element("small", "+" + num(shock.traffic / 100) + "% traffic · +" + num(shock.recovery / 100) + "% recovery time")),
        score("A", base), score("B", other), dismiss);
    } else stressRow.replaceChildren();
    trade.textContent = (shock ? "B versus A before stress   ·   " : "B versus A   ·   ") + signed(b.after - a.after) + " modeled failures   ·   " +
      signed(b.eligibleAfter - a.eligibleAfter) + " eligible   ·   " + signed(b.withinAfter - a.withinAfter) +
      " within limit   ·   " + signed(other.daysUsed - base.daysUsed) + " days used";
    lockLabel.textContent = "Plan B locks (" + comparison.locked.length + ")";
    if (updateLocks) lockList.replaceChildren(...scenarios.map((scenario, i) => {
      const input = element("input");
      input.type = "checkbox";
      input.checked = comparison.locked.includes(i);
      input.onchange = () => {
        if (input.checked && comparison.objective === "custom") comparison.actions[i] = "current";
        comparison.locked = input.checked ? [...comparison.locked, i] : comparison.locked.filter(index => index !== i);
        display(false);
      };
      const label = element("label");
      label.append(input, scenario.service + " · " + scenario.build + " · " + scenario.environment);
      return label;
    }));
    const lines = base.rows.map((row, i) => {
      const next = other.rows[i];
      const detail = item => box("node-text", element("strong", item.option.label),
        element("small", item.option.days + "d · " + state(item.projected.status)));
      const aImpact = shock ? scorePlan({ rows: [row] }, shock).impact : row.projected.impact;
      const bImpact = shock ? scorePlan({ rows: [next] }, shock).impact : next.projected.impact;
      const diff = bImpact - aImpact;
      return [box("node-text", element("strong", row.scenario.service), element("small", row.scenario.build + " · " + row.scenario.environment + " · " + row.scenario.owner)),
        detail(row), detail(next), num(aImpact), num(bImpact),
        element("strong", signed(diff), diff < 0 ? "eligible" : diff ? "hold" : "")];
    });
    const metric = shock ? " stressed failures" : " failures";
    candidates.replaceChildren(table(["Service", "Plan A", "Plan B", "A" + metric, "B" + metric, "Change"], lines));
    curves = policyCurves(scenarios, at, comparison.locked, shock);
    space = buildFrontier(scenarios, at, comparison.locked, shock);
    coverage.textContent = "Exact search across " + num(space.combinations) + " combinations, using B’s locks and each team’s capacity. " +
      "The search retains " + space.frontier.length + " distinct trade-offs in cost, eligibility, coverage and failures.";
    explore.hidden = !missedOption();
    search();
  }
  objective.onchange = () => { comparison.objective = objective.value; delete comparison.actions; display(false); };
  days.oninput = () => {
    swaps.disabled = !days.validity.valid;
    if (!days.validity.valid) return;
    comparison.days = days.valueAsNumber;
    display(false);
  };
  days.onchange = () => { if (days.validity.valid) days.value = comparison.days; };
  for (const input of [eligible, within, impact]) input.oninput = search;
  return {
    stress() { return shock && { ...shock }; },
    recheck(plan) {
      base = plan;
      if (getReview()) reviewCounts(planFleet(base.rows.map(row => row.scenario), base.rows[0].result.asOf, comparison));
    },
    goals() { return shock && targets ? { ...targets } : null; },
    reset(value, test = null, goals = null) {
      shock = test;
      targets = goals;
      comparison = value ? structuredClone(value) : null;
      base = null;
      locks.open = false;
    },
    settings(current) {
      return structuredClone(comparison ?? { days: current.days, locked: current.locked, objective: current.objective === "review" ? "limits" : "review" });
    },
    render(plan, settings) {
      if (!base) {
        eligible.max = within.max = plan.rows.length;
        within.value = targets?.within ?? plan.totals.withinAfter;
        eligible.value = targets?.eligible ?? (shock ? plan.totals.eligibleAfter :
          planFleet(plan.rows.map(row => row.scenario), plan.rows[0].result.asOf,
            { ...settings, objective: "review" }).totals.eligibleAfter);
        impact.value = targets?.impact ?? plan.totals.after;
      }
      base = plan;
      active = settings;
      comparison = this.settings(settings);
      display();
    }
  };
}
