import { MAX_DAYS, objectives, planFleet, validateFleet } from "./fleet-model.js";
import { MODEL_VERSION, timestamp } from "./release-model.js";
import { element, button, num, table } from "./review-view.js";

const fields = (obj, keys) => obj && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));

function checkSettings(item, count) {
  if (!fields(item, ["days", "objective", "locked"]) || !Number.isInteger(item.days) ||
      item.days < 0 || item.days > MAX_DAYS || typeof item.objective !== "string" ||
      !Object.hasOwn(objectives, item.objective) || !Array.isArray(item.locked) ||
      new Set(item.locked).size !== item.locked.length ||
      item.locked.some(i => !Number.isInteger(i) || i < 0 || i >= count)) {
    throw new Error("Invalid capacity, objective or release locks in this session.");
  }
}

export function readSession(data, asOf) {
  if (!fields(data, ["kind", "version", "model", "saved", "scenarios", "settings", "comparison"]) ||
      data.kind !== "aegis-planning" || data.version !== 1 || data.model !== MODEL_VERSION ||
      !timestamp(data.saved) || new TextEncoder().encode(JSON.stringify(data, null, 2)).length > 2_000_000) {
    throw new Error("Expected a complete Aegis planning session of at most 2 MB.");
  }
  validateFleet(data.scenarios, asOf);
  checkSettings(data.settings, data.scenarios.length);
  checkSettings(data.comparison, data.scenarios.length);
  return structuredClone(data);
}

export function sessionFile(plan, settings, comparison) {
  const saved = plan.rows[0].result.asOf;
  return readSession({
    kind: "aegis-planning", version: 1, model: MODEL_VERSION, saved,
    scenarios: plan.rows.map(row => row.scenario), settings, comparison
  }, saved);
}

// Compare the three policies the allocation screen can actually reproduce.
// Each call computes all 73 capacities. We never interpolate across switches.
export function policyCurves(scenarios, asOf, locked) {
  return Object.keys(objectives).flatMap(objective =>
    planFleet(scenarios, asOf, { objective, locked }).outcomes.map(result => ({ objective, ...result })));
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
    element("h2", objectives[settings.objective]), element("strong", num(totals.after)), element("small", "Modeled failed requests"));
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

export function createComparison(host, adopt) {
  let comparison, base, active, curves;
  const objective = element("select");
  objective.id = "compareObjective";
  for (const [id, label] of Object.entries(objectives)) objective.append(new Option(label, id));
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
  const finder = box("surface block target-tool", element("h2", "Find the smallest budget"),
    element("p", "Search all 73 budgets under each of the three objectives, using plan B’s locks. Results cover these strategies only.", "sub"),
    box("goal-fields", field("Minimum eligible", eligible), field("Minimum within limit", within),
      field("Maximum modeled failures", impact)), target);
  const adjustments = box("compare-toolbar", field("Plan B objective", objective), field("Budget in days", days), resets, swaps);
  host.replaceChildren(cards, box("surface comparison-tools", adjustments, trade, locks),
    finder, box("surface block", element("h2", "What changes by release"), candidates));
  const caveat = element("p", "In the exercise, isolation replays synthetic exposure evidence without renewing it. Imported operational releases need their own scoped proof.", "sub");
  trade.after(caveat);
  function search() {
    if ([eligible, within, impact].some(input => !input.validity.valid)) {
      target.textContent = "Use whole non-negative values. Release counts cannot exceed the portfolio size.";
      return;
    }
    const result = findCapacity(curves, {
      eligible: eligible.valueAsNumber, within: within.valueAsNumber, impact: impact.valueAsNumber
    });
    if (!result) {
      target.textContent = "No strategy meets all three goals. Relax a goal, review locks or update the underlying evidence.";
      return;
    }
    const set = button("Preview in B", () => {
      comparison = { ...comparison, days: result.days, objective: result.objective };
      display();
      host.scrollIntoView({ block: "start" });
    });
    set.id = "tryBudget";
    target.replaceChildren(box("node-text",
      element("strong", result.days + (result.days === 1 ? " engineer-day" : " engineer-days") + " · " + objectives[result.objective]),
      element("span", result.eligible + " eligible · " + result.within + " within limit · " + num(result.impact) + " failures")), set);
  }
  function display(updateLocks = true) {
    const scenarios = base.rows.map(row => row.scenario);
    caveat.hidden = !scenarios[0].synthetic;
    const at = base.rows[0].result.asOf;
    const other = planFleet(scenarios, at, comparison);
    objective.value = comparison.objective;
    days.value = comparison.days;
    swaps.disabled = false;
    cards.replaceChildren(summary(base, active, "baselineCard", "A · Working plan"),
      summary(other, comparison, "candidateCard", "B · Alternative"));
    const a = base.totals, b = other.totals;
    trade.textContent = "B versus A   ·   " + signed(b.after - a.after) + " modeled failures   ·   " +
      signed(b.eligibleAfter - a.eligibleAfter) + " eligible   ·   " + signed(b.withinAfter - a.withinAfter) +
      " within limit   ·   " + signed(other.daysUsed - base.daysUsed) + " days used";
    lockLabel.textContent = "Plan B locks (" + comparison.locked.length + ")";
    if (updateLocks) lockList.replaceChildren(...scenarios.map((scenario, i) => {
      const input = element("input");
      input.type = "checkbox";
      input.checked = comparison.locked.includes(i);
      input.onchange = () => {
        comparison.locked = input.checked ? [...comparison.locked, i] : comparison.locked.filter(index => index !== i);
        display(false);
      };
      const label = element("label");
      label.append(input, scenario.service + " · " + scenario.build);
      return label;
    }));
    const lines = base.rows.map((row, i) => {
      const next = other.rows[i];
      const detail = item => box("node-text", element("strong", item.option.label),
        element("small", item.option.days + "d · " + state(item.projected.status)));
      const diff = next.projected.impact - row.projected.impact;
      return [box("node-text", element("strong", row.scenario.service), element("small", row.scenario.build + " · " + row.scenario.owner)),
        detail(row), detail(next), num(row.projected.impact), num(next.projected.impact),
        element("strong", signed(diff), diff < 0 ? "eligible" : diff ? "hold" : "")];
    });
    candidates.replaceChildren(table(["Service", "Plan A", "Plan B", "A failures", "B failures", "Change"], lines));
    curves = policyCurves(scenarios, at, comparison.locked);
    search();
  }
  objective.onchange = () => { comparison.objective = objective.value; display(false); };
  days.oninput = () => {
    swaps.disabled = !days.validity.valid;
    if (!days.validity.valid) return;
    comparison.days = days.valueAsNumber;
    display(false);
  };
  days.onchange = () => { if (days.validity.valid) days.value = comparison.days; };
  for (const input of [eligible, within, impact]) input.oninput = search;
  return {
    recheck(plan) { base = plan; },
    reset(value) { comparison = value ? structuredClone(value) : null; base = null; locks.open = false; },
    settings(current) {
      return structuredClone(comparison ?? { ...current, objective: current.objective === "review" ? "limits" : "review" });
    },
    render(plan, settings) {
      if (!base) {
        eligible.max = within.max = plan.rows.length;
        within.value = plan.totals.withinAfter;
        eligible.value = Math.max(plan.totals.eligibleAfter, planFleet(plan.rows.map(row => row.scenario),
          plan.rows[0].result.asOf, { ...settings, objective: "review" }).totals.eligibleAfter);
        impact.value = plan.totals.after;
      }
      base = plan;
      active = settings;
      comparison = this.settings(settings);
      display();
    }
  };
}
