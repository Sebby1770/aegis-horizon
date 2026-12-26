import { buildFrontier, scorePlan, shockBounds, solveTargets } from "./frontier.js";
import { planFleet } from "./fleet-model.js";
import { sample } from "./stress-sweep.js";
import { button, details, download, element, num, range, table } from "./review-view.js";

const meetsFloors = (row, goals) => row.eligible >= goals.eligible && row.within >= goals.within;
const meets = (row, goals) => meetsFloors(row, goals) && row.impact <= goals.impact;
const days = n => n + (n === 1 ? " day" : " days");
const format = n => "+" + num(n / 100) + "%";
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const inputs = plan => plan.rows.map(row => row.scenario);
const timestamp = plan => plan.rows[0].result.asOf;

// An infeasible target needs a visible shortfall. Never adjust a floor or
// ceiling to present a nearby plan as a match. Prefer the smallest shortfall
// in base eligibility, then coverage, then the lowest stressed upper estimate.
function closest(rows, goals) {
  const rank = (a, b) => Math.min(b.eligible, goals.eligible) - Math.min(a.eligible, goals.eligible) ||
    Math.min(b.within, goals.within) - Math.min(a.within, goals.within) || a.impact - b.impact ||
    a.days - b.days || b.eligible - a.eligible || b.within - a.within;
  return rows.reduce((best, row) => rank(row, best) < 0 ? row : best);
}

export function reserveSearch(plan, settings, shock, goals) {
  if (![goals.eligible, goals.within, goals.impact].every(n => Number.isSafeInteger(n) && n >= 0) ||
      goals.eligible > plan.rows.length || goals.within > plan.rows.length) {
    throw new RangeError("Choose whole numbers within the portfolio size and a non-negative failure ceiling.");
  }
  const space = buildFrontier(inputs(plan), timestamp(plan), settings.locked, shock);
  const minimum = solveTargets(space, goals);
  const nearest = minimum ?? closest(space.frontier, goals);
  const atBudget = minimum && minimum.days <= settings.days ? minimum :
    closest(space.frontier.filter(row => row.days <= settings.days), goals);
  const firstCover = space.frontier.find(row => meetsFloors(row, goals)) ?? null;
  return { ...space, minimum, nearest, atBudget, firstCover, goals, shock, working: { ...scorePlan(plan, shock), days: plan.daysUsed } };
}

function configFor(selected, settings) {
  return { days: selected.days, objective: "custom", locked: [...settings.locked], actions: [...selected.actions] };
}

export function reserveDetail(plan, settings, search, selected) {
  const config = configFor(selected, settings);
  const candidate = planFleet(inputs(plan), timestamp(plan), config);
  const { traffic, recovery } = search.shock;
  function evaluate({ proposed, projected, option }) {
    const { id: action, days } = option;
    const base = { action, days, eligible: projected.status === "eligible", impact: projected.impact };
    if (projected.status === "defer") return { ...base, stressed: null };
    const { impact, impactMin, cap, band } = sample({ scenario: proposed, result: projected }, traffic, recovery);
    return { ...base, stressed: { impact, impactMin, cap, band } };
  }
  const rows = plan.rows.map((row, i) => ({
    release: i + 1, locked: config.locked.includes(i), working: evaluate(row), selected: evaluate(candidate.rows[i])
  }));
  return { config, candidate, rows };
}

// Whitelist the portable numerical comparison. Do not include team names,
// service identifiers, imported observations or any free-form source fields.
export function reserveReport(plan, settings, search, selected) {
  const { candidate, rows } = reserveDetail(plan, settings, search, selected);
  const { result, scenario } = plan.rows[0];
  const { combinations, goals, shock, minimum, working } = search;
  return {
    kind: "aegis-stress-plan", version: 1, model: result.version, asOf: result.asOf, synthetic: scenario.synthetic,
    assumptions: "All active releases. Eligibility before stress. Separate conditional upper estimates. Advisory only.",
    increaseBasisPoints: shock, goals, combinations, minimumDays: minimum?.days ?? null,
    capacity: settings.days,
    working: { baseImpact: plan.totals.after, ...working },
    selected: { days: selected.days, baseImpact: candidate.totals.after, ...scorePlan(candidate, shock), meetsGoals: meets(selected, goals) },
    releases: rows
  };
}

function box(name, ...items) {
  const host = element("div", null, name);
  host.append(...items);
  return host;
}

function control(id, label, max, step = 1) {
  const input = element("input");
  Object.assign(input, { id, type: "number", step, min: 0, max, required: true });
  const holder = element("label", label);
  holder.append(input);
  return { input, holder };
}

function svg(tag, attrs, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

const describe = item => days(item.days) + " · " + num(item.impact) + " failures · " +
  item.within + " fit · " + item.eligible + " eligible";

// Scatter the entire efficient frontier. A dot is an attainable outcome.
// Connecting adjacent points would imply fractional budgets and actions.
function draw(plot, search, settings, selected, choose) {
  const width = plot.clientWidth;
  if (!width) return;
  const { frontier, goals, working } = search;
  const last = Math.max(1, settings.days, ...frontier.map(row => row.days));
  const peak = Math.max(1, working.impact, ...frontier.map(row => row.impact));
  const top = 28, bottom = 222, left = width < 420 ? 44 : 55, right = width - 20;
  const interval = Math.ceil(last / Math.max(2, Math.min(12, Math.floor((right - left) / 48))));
  const end = Math.ceil(last / interval) * interval;
  const x = d => left + d * (right - left) / end;
  const y = amount => bottom - amount * (bottom - top) / peak;
  const chart = svg("svg", { width: "100%", height: 258, role: "img",
    "aria-label": "Stressed failures by engineer-days. Selected mix with " + describe(selected) +
      ". Explore every point in the trade-off list below." });
  const line = (x1, y1, x2, y2, cls) => chart.append(svg("line", { x1, y1, x2, y2, class: cls }));
  for (let i = 0; i <= 4; i++) {
    const v = Math.round(peak * i / 4);
    if (i && v === Math.round(peak * (i - 1) / 4)) continue;
    line(left, y(v), right, y(v), "rv-grid-line");
    chart.append(svg("text", { x: left - 10, y: y(v) + 4, "text-anchor": "end" }, compact.format(v)));
  }
  for (let day = 0; day <= end; day += interval) {
    line(x(day), top, x(day), bottom, "rv-grid-line");
    chart.append(svg("text", { x: x(day), y: bottom + 23, "text-anchor": "middle" }, day + "d"));
  }
  if (goals.impact <= peak) line(left, y(goals.impact), right, y(goals.impact), "rv-limit");
  const budget = x(settings.days);
  line(budget, top - 5, budget, bottom + 4, "rv-budget");
  chart.append(svg("text", { x: Math.max(63, Math.min(width - 63, budget)), y: 15,
    "text-anchor": "middle", class: "rv-budget-text" }, days(settings.days) + " available"));
  const coords = frontier.map((row, i) => ({ x: x(row.days), y: y(row.impact), row, i }));
  for (const p of coords) {
    const point = svg("circle", { cx: p.x, cy: p.y, r: 4.6, class: meets(p.row, goals) ? "rv-hit" : "rv-miss" });
    point.append(svg("title", {}, describe(p.row)));
    chart.append(point);
  }
  const mark = svg("path", { d: "M0 -7 7 0 0 7 -7 0 Z", class: "rv-working",
    transform: "translate(" + x(working.days) + " " + y(working.impact) + ")" });
  mark.append(svg("title", {}, "Working plan · " + describe(working)));
  chart.append(mark, svg("circle", { cx: x(selected.days), cy: y(selected.impact), r: 10, class: "rv-ring" }));
  chart.onclick = event => {
    const rect = chart.getBoundingClientRect();
    const distance = p => Math.hypot(event.clientX - rect.left - p.x, event.clientY - rect.top - p.y);
    const point = coords.reduce((a, b) => distance(a) <= distance(b) ? a : b);
    if (distance(point) <= 14) choose(point.i);
  };
  plot.replaceChildren(chart);
}

function issues(row, goals) {
  const gaps = [];
  if (row.eligible < goals.eligible) gaps.push((goals.eligible - row.eligible) + " short on eligibility");
  if (row.within < goals.within) gaps.push((goals.within - row.within) + " short on coverage");
  if (row.impact > goals.impact) gaps.push(num(row.impact - goals.impact) + " failures above ceiling");
  return gaps.join(" · ");
}

function budgetNote(search, settings) {
  const { minimum, firstCover, nearest, goals } = search;
  if (!minimum) {
    if (firstCover) return "At least " + num(nearest.impact) + " failures remain when both minimums hold.";
    return nearest.eligible < goals.eligible ?
      "At most " + nearest.eligible + " eligible before stress. Check evidence and locks." :
      "At most " + nearest.within + " fit with " + goals.eligible + " or more eligible. Check release limits and locks.";
  }
  const delta = minimum.days - settings.days;
  const difference = delta > 0 ? days(delta) + " more than available." :
    delta < 0 ? days(-delta) + " below capacity." : "Exactly the available capacity.";
  return difference + (firstCover.days < minimum.days ?
    " Both minimums fit in " + days(firstCover.days) + " before applying the failure ceiling." : "");
}

function drawResults(container, plan, settings, search, selected) {
  const { candidate, rows } = reserveDetail(plan, settings, search, selected);
  const lines = rows.map(({ release, locked, working, selected: next }, i) => {
    const { scenario, option } = plan.rows[i];
    const match = candidate.rows[i];
    const label = box("node-text", element("strong", scenario.service),
      element("small", scenario.build + " · " + scenario.environment + (locked ? " · Locked" : "")));
    const action = (o, changed) => box("node-text", element("span", o.label, changed ? "good" : ""),
      element("small", days(o.days)));
    const value = test => test ? range(test.impactMin, test.impact) : "Deferred";
    const test = next.stressed;
    const fit = !test ? "Deferred" : !test.cap ? "No allocation" : test.band === "within" ?
      num(test.cap - test.impact) + " left" : test.band === "uncertain" ?
        "Up to " + num(test.impact - test.cap) + " over" : num(test.impact - test.cap) + " over";
    return [label, action(option, false), action(match.option, working.action !== next.action), value(working.stressed),
      box("node-text", element("strong", value(test)), element("small", fit,
        !test ? "" : test.band === "within" ? "good" : "warn")),
      element("span", !test ? "Deferred" : next.eligible ? "Eligible" : "Hold")];
  });
  const changes = rows.filter(row => row.working.action !== row.selected.action).length;
  container.replaceChildren(box("title-row", element("h2", "Changes by release"),
    element("span", changes + " of " + rows.length + " actions change", "sub")),
  table(["Release", "Working action", "Selected action", "Working stress", "Selected stress", "Base review"], lines));
}

export function createReserve(host, previewB) {
  let plan, settings, search, selected, pending;
  const traffic = control("rvTraffic", "Traffic increase (%)", 300, .01);
  const recovery = control("rvRecovery", "Recovery increase (%)", 300, .01);
  const eligible = control("rvEligible", "Min. base eligible", 12);
  const within = control("rvWithin", "Min. within limit", 12);
  const impact = control("rvCeiling", "Max. stressed failures", Number.MAX_SAFE_INTEGER);
  const fields = [traffic, recovery, eligible, within, impact];
  const reset = button("Reset targets", () => { pending = null; initialize(); }, "quiet");
  reset.id = "rvReset";
  const context = element("small");
  const intro = box("rv-controls surface", box("rv-fields", ...fields.map(f => f.holder), reset), context);
  const note = element("p", "", "rv-alert");
  note.setAttribute("role", "alert");
  const plot = box("rv-plot");
  const count = element("small");
  const legend = box("rv-legend", element("span", "Meets all goals"), element("span", "Misses a goal"),
    element("span", "Failure ceiling"), element("span", "Working plan"), element("span", "Selected"));
  const choices = element("select");
  choices.id = "rvChoices";
  choices.setAttribute("aria-label", "Select a stress plan by cost, stressed failures, coverage and base eligibility");
  const first = button("Minimum cost", () => choose(search.frontier.indexOf(search.nearest)));
  first.id = "rvMinimum";
  const same = button("At budget", () => choose(search.frontier.indexOf(search.atBudget)));
  same.id = "rvAtBudget";
  const graph = box("surface rv-graph", box("title-row", element("h2", "Stressed failures by budget"), count),
    legend, plot, box("rv-actions", choices, first, same));
  const summary = box("rv-status");
  summary.setAttribute("role", "status");
  const preview = button("Preview in B →", () => previewB(configFor(selected, settings), { ...search.shock }, { ...search.goals }), "primary");
  preview.id = "rvPreview";
  const save = button("Save report", () => download("aegis-stress-plan.json", reserveReport(plan, settings, search, selected)), "quiet");
  save.id = "rvExport";
  const card = box("surface rv-decision", summary, box("row", preview, save));
  const rows = box("surface rv-rows");
  const method = details("How this search works",
    element("p", "The search rechecks every feasible action mix against higher traffic and longer recovery. Each active release must stay within its own numerical limit to count. Deferrals never contribute to either count. The failure total adds upper estimates for separate faults that may overlap."),
    element("p", "Eligibility uses the original assumptions for each proposed action, before stress. The synthetic exercise replays exposure evidence for isolation. Operational releases need scoped proof. These results cannot approve a release."),
    element("p", "Each dot represents an efficient mix. Select one on the chart or use the list. The minimum uses the fewest days, then prioritizes base eligibility, coverage and fewer failures. If a match is impossible, the closest option minimizes shortfalls in eligibility and coverage in that order, then failures. The budget button repeats this selection within available capacity."),
    element("p", "Preview in B replaces the comparison proposal, including its locks and budget. It never changes working inputs. The unsigned report contains release numbers, action codes and modeled results without names or evidence. Review these details before sharing."));
  const body = box("rv-body", box("rv-main", graph, card), rows, method);
  host.replaceChildren(intro, note, body);
  choices.onchange = () => choose(choices.selectedIndex);
  for (const field of fields) field.input.oninput = update;
  const observer = new ResizeObserver(() => {
    if (search && plot.clientWidth) draw(plot, search, settings, selected, choose);
  });
  observer.observe(plot);

  function choose(index) {
    selected = search.frontier[index];
    choices.selectedIndex = index;
    const { working, minimum, goals } = search;
    const shortfall = issues(selected, goals);
    const mark = !minimum ? "No exact match" : minimum === selected ? "Minimum budget" :
      shortfall ? "Outside targets" : "Meets all goals";
    const limit = plan.rows.length;
    const header = box("between", element("span", mark, "eyebrow"),
      element("small", settings.locked.length + " locked"));
    const heading = element("strong", selected.days + (selected.days === 1 ? " engineer-day" : " engineer-days"), "rv-days");
    const reason = minimum && minimum !== selected ?
      "All goals first fit at " + days(minimum.days) + "." : budgetNote(search, settings);
    const description = element("p", reason, "sub");
    const metrics = table(["Measure", "Working", "Selected"], [
      ["Effort used", days(plan.daysUsed), days(selected.days)],
      ["Base eligible", working.eligible + " / " + limit, selected.eligible + " / " + limit],
      ["Within under stress", working.within + " / " + limit, selected.within + " / " + limit],
      ["Stressed failures", num(working.impact), num(selected.impact)]
    ]);
    const delta = selected.impact - working.impact;
    const change = element("p", shortfall || (delta === 0 ? "Same stressed failure count as the working plan." :
      num(Math.abs(delta)) + (delta < 0 ? " fewer" : " more") + " failures under stress."), shortfall || delta > 0 ? "warn" : "good");
    card.classList.toggle("rv-short", Boolean(shortfall));
    summary.replaceChildren(header, heading, description, metrics, change);
    first.setAttribute("aria-pressed", String(selected === search.nearest));
    same.setAttribute("aria-pressed", String(selected === search.atBudget));
    draw(plot, search, settings, selected, choose);
    drawResults(rows, plan, settings, search, selected);
  }

  function update() {
    if (plan.rows.every(row => row.result.status === "defer")) {
      body.hidden = true;
      context.textContent = "All releases are deferred.";
      note.textContent = "Include at least one active release to test a plan.";
      search = null;
      return;
    }
    const invalid = fields.find(f => !f.input.validity.valid || !/^(?:\d+|\d*\.\d{1,2})$/.test(f.input.value));
    body.hidden = Boolean(invalid);
    if (invalid) {
      context.textContent = "";
      const input = invalid.input;
      note.textContent = invalid.holder.firstChild.textContent + " must be between 0 and " + num(+input.max) +
        (input.step === "1" ? " in whole numbers." : " with at most two decimal places.");
      search = null;
      return;
    }
    note.textContent = "";
    const shock = { traffic: Math.round(traffic.input.valueAsNumber * 100), recovery: Math.round(recovery.input.valueAsNumber * 100) };
    const goals = { eligible: eligible.input.valueAsNumber, within: within.input.valueAsNumber, impact: impact.input.valueAsNumber };
    search = reserveSearch(plan, settings, shock, goals);
    count.textContent = num(search.frontier.length) + " outcomes · " + num(search.combinations) + " mixes";
    legend.children[2].textContent = goals.impact > Math.max(...search.frontier.map(r => r.impact), search.working.impact, 1)
      ? "Ceiling above chart" : "Failure ceiling";
    context.textContent = format(shock.traffic) + " traffic · " + format(shock.recovery) + " recovery time across all active releases. " +
      "Eligibility is checked before stress. " + (plan.rows.some(row => row.result.status === "defer") ? "Deferred releases count toward neither goal. " : "") +
      (traffic.input.max < 300 || recovery.input.max < 300 ?
        "Available increases are capped at " + traffic.input.max + "% traffic and " + recovery.input.max + "% recovery." : "");
    choices.replaceChildren(...search.frontier.map((row, i) => new Option(describe(row), String(i))));
    same.textContent = "Up to " + days(settings.days);
    first.textContent = search.minimum ? "Minimum cost" : "Closest fit";
    choose(search.frontier.indexOf(search.nearest));
  }

  function initialize() {
    const { maxTraffic, maxRecovery } = shockBounds(plan);
    traffic.input.max = maxTraffic / 100;
    recovery.input.max = maxRecovery / 100;
    traffic.input.value = (pending?.traffic ?? Math.min(2000, maxTraffic)) / 100;
    recovery.input.value = (pending?.recovery ?? Math.min(1000, maxRecovery)) / 100;
    const goals = pending?.goals;
    pending = null;
    within.input.max = eligible.input.max = plan.rows.length;
    eligible.input.value = goals?.eligible ?? plan.totals.eligibleAfter;
    within.input.value = goals?.within ?? plan.totals.withinAfter;
    impact.input.value = goals?.impact ?? plan.totals.after;
    update();
  }

  return {
    setShock(shock, goals = null) { pending = { ...shock, goals }; },
    reset() { plan = search = selected = pending = null; method.open = false; },
    render(nextPlan, nextSettings) {
      const fresh = !plan || pending;
      plan = nextPlan;
      settings = nextSettings;
      if (fresh) initialize();
      else update();
    }
  };
}
