import { $, button, details, element, modes, num, range, table, when } from "./review-view.js";
import { MAX_DAYS, objectives, planFleet, strategyNames, withinLimit } from "./fleet-model.js";


const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const failures = result => range(result.impactMin, result.impact);
const status = { hold: "Hold", eligible: "Eligible", defer: "Deferred" };

function group(className, ...items) {
  const node = element("div", null, className);
  node.append(...items);
  return node;
}
function measure(label, value) {
  return group("plan-measure", element("small", label), element("strong", value));
}
function flag(result) {
  const node = element("span", status[result.status], "status-chip " + result.status);
  if (result.reasons.length) node.title = result.reasons.join(" ");
  return node;
}
function describe(row) {
  const { scenario, proposed, option } = row;
  const changes = [];
  if (scenario.mode !== proposed.mode) changes.push(modes[proposed.mode]);
  if (scenario.recoveryMin !== proposed.recoveryMin) changes.push(num(proposed.recoveryMin) + " min recovery");
  return changes.length ? changes.join(" · ") : option.label;
}
function alternatives(plan, settings) {
  const plans = Object.fromEntries(Object.keys(objectives).map(objective => [objective,
    objective === settings.objective ? plan :
      planFleet(plan.rows.map(row => row.scenario), plan.rows[0].result.asOf, { ...settings, objective })
  ]));
  if (settings.objective === "custom") plans.custom = plan;
  return plans;
}

function synopsis(plans, settings) {
  const best = plans.review.totals;
  const min = plans.impact.totals;
  const current = plans[settings.objective].totals;
  const delta = best.eligibleAfter - current.eligibleAfter;
  if (delta > 0) return "Prioritize review would make " + delta + " more eligible, with " + num(best.after) +
    " modeled failures and " + best.withinAfter + " within limit.";
  if (min.after < current.after) return "Reduce failures would cut another " + num(current.after - min.after) +
    " modeled failures, with " + min.eligibleAfter + " eligible and " + min.withinAfter + " within limit.";
  const limits = plans.limits.totals;
  return limits.withinAfter > current.withinAfter ? "Meet more limits would cover " + limits.withinAfter +
    " releases at " + num(limits.after) + " modeled failures." :
    "This plan achieves the best eligible count, coverage and modeled failure total at this budget.";
}

function svg(tag, attributes, label) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  if (label != null) el.textContent = label;
  return el;
}

function chart(container, plans, settings) {
  const plan = plans[settings.objective];
  const width = container.clientWidth;
  if (!width) return;
  const height = 216;
  const left = 53, right = width - 22, bottom = height - 27, top = 14;
  const peak = Math.max(1, plan.totals.before);
  const limit = Math.max(settings.days, ...Object.keys(objectives).map(key => lastChange(plans[key])), 8);
  const x = i => left + (right - left) * i / limit;
  const y = n => bottom - (bottom - top) * n / peak;
  const plot = svg("svg", { width: "100%", height, role: "img",
    "aria-label": "Modeled failed requests by available engineer-days. At " + settings.days +
      " days. " + Object.entries(plans).map(([key, p]) => strategyNames[key] + " " + num(p.totals.after)).join(", ") });
  for (let i = 0; i <= 4; i++) {
    const value = Math.round(i / 4 * peak);
    plot.append(svg("line", { x1: left, x2: right, y1: y(value), y2: y(value), stroke: "#2b3b4d" }),
      svg("text", { x: left - 9, y: y(value) + 4, "text-anchor": "end" }, compact.format(value)));
  }
  const ticks = width < 470 ? 4 : 8;
  for (let i = 0; i <= ticks; i++) {
    const day = Math.round(i * limit / ticks);
    plot.append(svg("text", { x: x(day), y: height - 6, "text-anchor": "middle" }, day + "d"));
  }
  function line(rows, color, isActive) {
    const steps = rows.slice(0, limit + 1).map(({ impact }, i) =>
      i ? "H" + x(i) + "V" + y(impact) : "M" + left + " " + y(impact)).join(" ");
    if (isActive) plot.append(svg("path", { d: steps + "V" + bottom + "H" + left + "Z", fill: color, opacity: .085 }));
    plot.append(svg("path", { d: steps, fill: "none", stroke: color, "stroke-width": isActive ? 2.6 : 2,
      "stroke-linejoin": "round", "stroke-dasharray": isActive ? "none" : "4 4" }));
    plot.append(svg("circle", { cx: x(settings.days), cy: y(rows[settings.days].impact),
      r: isActive ? 5 : 4, fill: color, stroke: "#09141e", "stroke-width": 1.6 }));
  }
  plot.append(svg("line", { x1: x(settings.days), x2: x(settings.days), y1: top, y2: bottom,
    stroke: "#b0becd", "stroke-dasharray": "3 5" }));
  const secondary = Object.keys(plans).filter(key => key !== settings.objective);
  line(plans[secondary[0]].frontier, "#7edfff", false);
  line(plans[secondary[1]].frontier, "#d1adff", false);
  if (plan.frontier) line(plan.frontier, "#72efbd", true);
  else {
    line(plans[secondary[2]].frontier, "#ffbc82", false);
    plot.append(svg("circle", { cx: x(settings.days), cy: y(plan.totals.after), r: 7,
      fill: "#72efbd", stroke: "#09141e", "stroke-width": 2 }));
  }
  container.replaceChildren(plot);
  container.dataset.limit = limit;
}
function lastChange(plan) {
  const final = plan.outcomes.at(-1);
  return plan.outcomes.findIndex(r => r.impact === final.impact && r.within === final.within && r.eligible === final.eligible);
}

export function createPlanner(host, update, openReview, showMap) {
  let data;
  const slider = element("input");
  slider.type = "range";
  slider.min = 0;
  slider.max = MAX_DAYS;
  slider.id = "planDays";
  slider.oninput = () => update({ days: slider.valueAsNumber });
  const value = element("output");
  value.setAttribute("for", slider.id);
  const label = element("label", "Engineer-days available", "between");
  label.htmlFor = slider.id;
  label.append(value);
  const end = element("span");
  const objectivesPanel = group("objectives");
  const objectiveButtons = Object.entries(objectives).map(([key, title]) => {
    const option = button("", () => update({ objective: key }));
    option.dataset.objective = key;
    option.append(element("strong", title), element("small"));
    objectivesPanel.append(option);
    return option;
  });
  const strategy = element("p", null, "strategy");
  const start = element("span", "0 days");
  const controls = group("surface plan-setup", element("h2", "Allocate capacity"), label, slider,
    group("scale", start, end), objectivesPanel, strategy);
  const plot = group("frontier");
  const legend = group("plan-legend");
  const numbers = group("plan-measures");
  const panel = group("surface plan-curve", group("title-row", element("h2", "Failures by capacity"), legend), plot, numbers);
  const tableHost = element("div");
  const explanation = element("p", "", "sub");
  const distribution = group("surface block plan-table",
    group("title-row", element("h2", "Proposed work"), group("row",
      button("Reset plan", () => update({ days: 8, objective: "limits", locked: [] }), "quiet"),
      button("View on map →", showMap, "primary"))), explanation, tableHost,
    details("How the allocation works",
      element("p", "The planner compares keeping the current plan, faster recovery, isolation and both changes. It respects the shared capacity, each release’s capacity and any locks. Deferred changes stay deferred."),
      element("p", "Meet more limits prioritizes the count within budget, then fewer failed requests. Reduce failures prioritizes fewer failed requests, then more releases within budget. Ties use less effort. A change in priorities can move effort to another team."),
      element("p", "Prioritize review maximizes releases eligible for owner review, then how many meet their limits, then minimizes failures and effort. Exercise fixtures can replay exposure proof for isolation. Operational releases require matching observations."),
      element("p", "The graph uses the upper failure estimate at each whole day. Each release has its own budget. Adding separate fault estimates gives a planning comparison, not a forecast of simultaneous incidents or distinct people.")));
  host.replaceChildren(group("plan-grid", controls, panel), distribution);
  new ResizeObserver(() => { if (data) chart(plot, ...data); }).observe(plot);
  plot.onclick = event => {
    const rect = plot.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left - 53) / (rect.width - 75)));
    update({ days: Math.max(+slider.min, Math.round(fraction * Number(plot.dataset.limit))) });
  };

  function render(plan, settings) {
    const plans = alternatives(plan, settings);
    const { totals: t, daysUsed, rows } = plan;
    const size = rows.length;
    data = [plans, settings];
    const custom = settings.objective === "custom";
    slider.min = custom ? daysUsed : 0;
    start.textContent = slider.min + " days";
    slider.max = Math.max(8, 6 * size, settings.days);
    slider.value = settings.days;
    end.textContent = slider.max + " days";
    value.textContent = settings.days + " days";
    for (const item of objectiveButtons) {
      const current = item.dataset.objective === settings.objective;
      const totals = plans[item.dataset.objective].totals;
      item.setAttribute("aria-pressed", String(current));
      item.lastChild.textContent = totals.eligibleAfter + " eligible · " + totals.withinAfter + "/" + size + " within · " + num(totals.after) + " failures";
    }
    strategy.textContent = (custom ? "Custom allocation. Change actions below or choose a preset. " : "") + synopsis(plans, settings);
    legend.replaceChildren(...objectiveButtons.map(item => element("span", item.firstChild.textContent,
      item.dataset.objective === settings.objective ? "active" : "")));
    legend.querySelectorAll("span:not(.active)")[1].style.color = "#d1adff";
    if (custom) {
      legend.children[2].style.color = "#ffbc82";
      legend.append(element("span", "Custom", "active"));
    }
    chart(plot, plans, settings);
    numbers.replaceChildren(measure("Effort used", daysUsed + " / " + settings.days + "d"),
      measure("Fewer failures", num(t.before - t.after)), measure("Within limit", t.withinAfter + " / " + size),
      measure("Eligible", t.eligibleAfter + " / " + size));
    explanation.textContent = "Choose actions to customize the plan. Locks preserve the current release. Changes must fit the budget. " +
      settings.locked.length + " locked.";
    const focused = document.activeElement?.dataset.lock;
    const editing = document.activeElement?.dataset.action;
    const selected = rows.map(row => row.option.id);
    const lines = rows.map(({ scenario, result, proposed, projected, option }, index) => {
      const lock = element("input");
      lock.type = "checkbox";
      lock.dataset.lock = index;
      lock.checked = settings.locked.includes(index);
      lock.setAttribute("aria-label", "Lock " + scenario.service + " / " + scenario.build + " / " + scenario.environment);
      lock.onchange = () => {
        const locked = lock.checked ? [...settings.locked, index] : settings.locked.filter(i => i !== index);
        if (custom && lock.checked) selected[index] = "current";
        update(custom ? { locked, actions: selected } : { locked });
      };
      const name = group("node-text", element("strong", scenario.service), element("small", scenario.build + " · " + scenario.environment), element("small", scenario.owner));
      const proof = group("plan-check", flag(projected));
      if (projected.reasons.length && projected.status !== "defer") {
        proof.append(details("Reasons", ...projected.reasons.map(item => element("p", item))));
      }
      const select = element("select");
      select.dataset.action = index;
      select.setAttribute("aria-label", "Action for " + scenario.service + " / " + scenario.build + " / " + scenario.environment);
      for (const choice of plan.menus[index]) {
        const exceeds = daysUsed - option.days + choice.days > settings.days;
        const item = new Option(choice.label + " · " + choice.days + "d" + (exceeds ? " (over budget)" : ""), choice.id);
        item.disabled = exceeds;
        select.add(item);
      }
      select.value = option.id;
      select.disabled = lock.checked || select.options.length === 1;
      select.onchange = () => {
        selected[index] = select.value;
        update({ objective: "custom", actions: selected });
      };
      const change = group("node-text", select, element("small",
        modes[proposed.mode] + " · " + num(proposed.recoveryMin) + " min"));
      const budget = withinLimit(projected) ? "Within limit" : projected.status === "defer" ? "Deferred" : "Over or exhausted";
      const forecast = group("node-text", element("strong", failures(projected)), element("small", budget));
      const open = button("Review ↗", () => openReview(proposed), "link");
      open.setAttribute("aria-label", "Review proposal for " + scenario.service + " / " + scenario.build + " / " + scenario.environment);
      return [lock, name, change, num(option.days), failures(result), forecast, proof, open];
    });
    tableHost.replaceChildren(table(["Lock", "Release", "Intervention", "Days", "Current", "Proposed", "Evidence & policy", "Open"], lines));
    if (editing !== undefined) tableHost.querySelector('[data-action="' + editing + '"]')?.focus({ preventScroll: true });
    if (focused !== undefined) tableHost.querySelector('[data-lock="' + focused + '"]')?.focus({ preventScroll: true });
  }
  return { render };
}

export function renderBrief(plan, settings) {
  const { rows, totals: t, daysUsed } = plan;
  const count = rows.length;
  const change = t.before - t.after;
  const headline = change ? num(change) + " fewer modeled failures" : "No reduction in modeled failures";
  const context = rows[0].scenario.synthetic ? "Synthetic exercise" : "Imported inputs";
  const stamp = rows[0].result.asOf;
  const top = element("p", "Aegis Horizon 7.0   /   " + context + "   /   " + when(stamp) + "   /   " + strategyNames[settings.objective], "eyebrow");
  const summary = element("h2", headline);
  const score = group("plan-measures", measure("Engineer-days", daysUsed + " / " + settings.days),
    measure("Proposed impact", num(t.after)), measure("Within limit", t.withinAfter + " / " + count),
    measure("Eligible", t.eligibleAfter + " / " + count));
  const items = rows.map((row, index) => {
    const { scenario: s, result: r, projected: p, option } = row;
    const lock = settings.locked.includes(index) ? " · Locked" : "";
    const evidence = new Set(p.evidence.filter(e => e.status === "current").map(e => e.claim));
    const missing = ["scope", "recovery"].filter(claim => !evidence.has(claim));
    const reason = p.status === "defer" ? "Set a new review date" :
      missing.length ? "Verify " + missing.join(" and ") : p.reasons[0] ?? "Confirm stop conditions";
    const release = group("node-text", element("strong", s.service), element("small", s.owner + " · " + s.build + " · " + s.environment));
    const statusCell = group("node-text", flag(p), element("small", reason));
    return [release, describe(row) + lock, option.days, failures(r), failures(p), num(p.cap), statusCell];
  });
  const foot = element("small", "Unsigned working proposal · Model " + rows[0].result.version +
    ". Totals add upper estimates for separate conditional faults. They do not predict a single outage. Recheck every release before recording a decision.");
  const bars = group("impact-compare");
  for (const [label, value] of [["Current", t.before], ["Proposed", t.after]]) {
    const line = element("i");
    line.style.width = (100 * value / Math.max(1, t.before)) + "%";
    bars.append(group("comparison-row", element("span", label), group("comparison-track", line), element("strong", num(value))));
  }
  $("briefPaper").replaceChildren(top, summary, bars, score,
    element("p", synopsis(alternatives(plan, settings), settings)),
    table(["Release / owner", "Proposed work", "Days", "Current", "Proposed", "Limit", "Owner action"], items), foot);
}
