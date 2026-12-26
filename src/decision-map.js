import { $, button, element, facts, modes, num, pct, range, table, verdicts } from "./review-view.js";

import { releaseLabel, withinLimit } from "./fleet-model.js";

const statusName = { hold: "Hold", eligible: "Eligible", defer: "Deferred" };
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const failures = result => range(result.impactMin, result.impact);
const ns = "http://www.w3.org/2000/svg";
function svg(tag, attributes) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}
function group(className, ...children) {
  const node = element("div", null, className);
  node.append(...children);
  return node;
}
function chip(status) {
  return element("span", statusName[status], "status-chip " + status);
}
function gauge(result) {
  const node = svg("svg", { viewBox: "0 0 38 38", width: 36, height: 36, "aria-hidden": true });
  const usage = result.cap ? Math.min(1, result.impact / result.cap) : Number(result.impact > 0);
  const circle = { cx: 19, cy: 19, r: 15.5, fill: "none", "stroke-width": 2.6 };
  node.append(svg("circle", { ...circle, stroke: "#2d4254" }),
    svg("circle", { ...circle, stroke: "currentColor", pathLength: 100,
      "stroke-dasharray": (100 * usage) + " 100", transform: "rotate(-90 19 19)" }),
    svg("path", { d: result.status === "hold" ? "M19 12v8m0 5v.1" :
      result.status === "eligible" ? "m13 19 4 4 8-9" : "M15 14v10m8-10v10", fill: "none",
    stroke: "currentColor", "stroke-width": 2.6, "stroke-linecap": "round", "stroke-linejoin": "round" }));
  return node;
}

function blocks(values) {
  const strip = group("status-strip");
  strip.setAttribute("aria-hidden", "true");
  for (const value of values) strip.append(element("i", "", value));
  return strip;
}

export function renderStats(plan, proposed, settings) {
  const { rows, totals, daysUsed } = plan;
  const results = rows.map(row => proposed ? row.projected : row.result);
  const count = results.length;
  const hold = results.filter(r => r.status === "hold").length;
  const eligible = results.filter(r => r.status === "eligible").length;
  const within = results.filter(withinLimit).length;
  const impact = proposed ? totals.after : totals.before;
  const low = results.reduce((sum, r) => sum + r.impactMin, 0);
  function metric(title, value, caption, accent = "") {
    return group("stat-box " + accent, element("span", title), element("strong", value), caption);
  }
  const left = settings.days - daysUsed;
  const reduction = totals.before - totals.after;
  const countText = eligible + " eligible" + (hold + eligible < count ? " · " + (count - eligible - hold) + " deferred" : "");
  const current = metric("On hold", String(hold), group("stat-foot",
    blocks(results.map(r => r.status)), element("small", countText)), hold ? "amber" : "");
  const limits = metric("Within release limit", within + " / " + count, element("small", "Numerical budget only"));
  const total = metric("Modeled failures", num(impact),
    element("small", low === impact ? "Across separate fault scenarios" : "Range " + range(low, impact)));
  const change = metric(proposed ? "Reduction vs current" : "Potential reduction", num(reduction),
    element("a", daysUsed + " engineer-days" + (left ? " · " + left + " unused" : "") + " →"), "green");
  change.lastChild.href = "#allocation";
  $("summaryStats").replaceChildren(current, limits, total, change);
}

// Use one primary upstream label per service. A catalog edge describes a
// dependency and is not evidence that all of its callers fail together.
export function upstream(s) {
  const edges = s.dependencies;
  return (edges.find(e => e.shared && e.required) ?? edges.find(e => e.required) ??
    edges.find(e => e.shared) ?? edges[0])?.to ?? null;
}

function dependencyIcon() {
  const node = svg("svg", { viewBox: "0 0 48 48", width: 40, height: 40, "aria-hidden": "true",
    stroke: "currentColor", "stroke-width": 1.7, fill: "none", "stroke-linejoin": "round" });
  node.append(svg("path", { d: "M24 3 42 13.5v21L24 45 6 34.5v-21Z", opacity: .54 }),
    svg("path", { d: "M24 14v10m0 0-9 5m9-5 9 5" }));
  for (const [cx, cy] of [[24,14],[15,29],[33,29],[24,24]]) node.append(svg("circle", { cx, cy, r: 3, fill: "#132636" }));
  return node;
}

let observer;
function drawMap(data, selected, select) {
  const host = $("releaseMap");
  const previous = document.activeElement;
  const focused = host.contains(previous) ? previous.dataset.focus : null;
  const groups = new Map();
  for (const [i, { s }] of data.entries()) {
    const key = upstream(s);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  const left = group("map-list"), right = group("map-list hubs");
  const wires = svg("svg", { "aria-hidden": true, class: "wires" });
  const paths = [];
  const max = Math.max(1, ...data.map(item => item.r.impact));
  for (const [name, indices] of groups) {
    const active = indices.includes(selected);
    const subset = indices.map(i => data[i]);
    const held = subset.filter(item => item.r.status === "hold").length;
    const hub = button("", () => select(indices[(indices.indexOf(selected) + 1) % indices.length], true), "hub");
    hub.dataset.focus = "hub-" + indices[0];
    hub.setAttribute("aria-label", (name ?? "No path listed") + ". Select next linked release");
    hub.classList.toggle("active", active);
    const summary = indices.length + (indices.length === 1 ? " release" : " releases") + " · " + held + " on hold";
    hub.append(dependencyIcon(), group("node-text", element("strong", name ?? "No path listed"), element("small", summary)));
    const slot = group("hub-slot", hub);
    slot.style.gridRow = "span " + indices.length;
    right.append(slot);
    for (const i of indices) {
      const { s, r } = data[i];
      const control = button("", () => select(i, matchMedia("(max-width: 960px)").matches), "service-node " + r.status);
      control.dataset.focus = "service-" + i;
      control.setAttribute("aria-pressed", String(i === selected));
      control.setAttribute("aria-label", s.service + " / " + s.build + " / " + s.environment + " · " + statusName[r.status] + " · " +
        failures(r) + " modeled failures · " + (name ?? "No upstream listed"));
      control.append(gauge(r), group("node-text", element("strong", s.service),
        element("small", s.build + (data.some(item => item.s !== s && item.s.service === s.service && item.s.build === s.build) ? " / " + s.environment : "") + " · " + range(r.exposureMinPct, r.exposurePct) + "% exposed")),
        element("span", short.format(r.impact), "node-amount"));
      left.append(control);
      const width = 1.7 + Math.sqrt(r.impact / max) * 10;
      const line = svg("g", { class: r.status + (selected === i ? " selected" : "") });
      const path = svg("path", { "stroke-width": width + 5, "stroke-opacity": .12 });
      const edge = svg("path", { "stroke-width": width, "stroke-opacity": .32 });
      const pulse = svg("path", { class: "pulse", "stroke-width": 2, "stroke-dasharray": "3 14" });
      const dot = svg("circle", { r: 3, fill: "currentColor" });
      line.append(path, edge, pulse, dot);
      if (name != null) wires.append(line);
      paths.push({ control, hub, path, edge, pulse, dot });
    }
  }
  observer?.disconnect();
  right.style.gridTemplateRows = "repeat(" + data.length + ", 1fr)";
  host.replaceChildren(wires, left, right);
  function position() {
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const centers = paths.map(({ control, hub }) => {
      const a = control.getBoundingClientRect(), b = hub.getBoundingClientRect();
      return [a.right - rect.left, a.top + a.height / 2 - rect.top, b.left - rect.left, b.top + b.height / 2 - rect.top];
    });
    paths.forEach(({ path, edge, pulse, dot }, i) => {
      const [x1, y1, x2, y2] = centers[i];
      const m = (x1 + x2) / 2;
      for (const node of [path, edge, pulse]) node.setAttribute("d", "M" + x1 + " " + y1 +
        " C" + m + " " + y1 + " " + m + " " + y2 + " " + x2 + " " + y2);
      dot.setAttribute("cx", x1 + 2);
      dot.setAttribute("cy", y1);
    });
  }
  observer = new ResizeObserver(position);
  observer.observe(host);
  position();
  if (focused) host.querySelector('[data-focus="' + focused + '"]')?.focus({ preventScroll: true });
}

function renderSelected({ s, r }, index, size, proposed) {
  const host = $("selectedRelease");
  $("selectedIndex").textContent = (proposed ? "Proposed" : "Current") + " · " + (index + 1) + " of " + size;
  const heading = element("h2", s.service);
  heading.tabIndex = -1;
  const cap = Math.max(r.cap, r.impact, 1);
  const bar = group("meter", element("i"), element("b"));
  bar.setAttribute("aria-hidden", "true");
  bar.style.setProperty("--bar", pct(r.impact * 100 / cap));
  bar.style.setProperty("--cap", pct(r.cap * 100 / cap));
  const message = !r.cap ? "No allocation" : r.headroom === 0 ? "At limit" :
    num(Math.abs(r.headroom)) + (r.headroom < 0 ? " over limit" : " below limit");
  const budget = group("detail-budget", element("small", "Modeled failed requests"),
    element("strong", failures(r)), bar, group("scale", element("span", num(r.cap) + " limit"), element("span", message)));
  const claims = new Set(r.evidence.filter(e => e.status === "current").map(e => e.claim));
  const reason = r.reasons[0] ?? "Within budget with current support for exposure and recovery. Owner review is required.";
  host.dataset.tone = r.status;
  host.replaceChildren(group("title-row", heading, chip(r.status)), element("p", s.owner + " · " + s.environment, "sub"),
    budget, facts([["Plan", modes[s.mode]], ["Exposed traffic", range(r.exposureMinPct, r.exposurePct) + "%"],
      ["Recovery", num(s.recoveryMin) + " min"], ["Supported claims", claims.size + " / 2"]]),
    element("p", reason, "decision-reason"));
}

export function renderOverview(plan, selected, proposed, filters, { select, chart }) {
  const rows = plan.rows.map(row => proposed ? { s: row.proposed, r: row.projected } : { s: row.scenario, r: row.result });
  for (const id of ["map", "rank", "margin"]) $(id + "View").setAttribute("aria-pressed", String(chart === id));
  $("releaseMap").hidden = $("mapKey").hidden = chart !== "map";
  $("impactRank").hidden = chart !== "rank";
  $("marginPanel").hidden = chart !== "margin";
  if (chart !== "rank") $("impactRank").replaceChildren();
  if (chart === "map") drawMap(rows, selected, select);
  else {
    observer?.disconnect();
    $("releaseMap").replaceChildren();
    if (chart === "rank") rankImpact(plan, selected, select);
  }
  renderSelected(rows[selected], selected, rows.length, proposed);
  if (chart === "margin") $("selectedIndex").textContent += " · Base";
  const list = [];
  rows.forEach(({ s, r }, index) => {
    if (filters.status !== "all" && filters.status !== r.status) return;
    if (![s.owner, s.service, s.environment, s.build, upstream(s)].join(" ").toLowerCase().includes(filters.query.trim().toLowerCase())) return;
    const service = button(s.service, () => select(index, true), "link");
    const link = element("a", "Stress test →");
    link.href = "#stress";
    link.onclick = event => {
      event.preventDefault();
      select(index);
      location.hash = "stress";
    };
    const flag = chip(r.status);
    flag.title = verdicts[r.status];
    list.push([group("node-text", service, element("small", s.build + " · " + s.environment + " · " + s.owner)), upstream(s) ?? "—",
      failures(r), num(r.cap), flag, link]);
  });
  $("releaseTable").replaceChildren(list.length ? table(
    ["Release", "Primary upstream", "Modeled failures", "Limit", "Status", "Explore"], list)
    : element("p", "No releases match these filters.", "sub"));
}

// Both bars in every row use one scale. Show extreme limits as out of
// range instead of compressing all the modeled values into a few pixels.
function rankImpact(plan, selected, select) {
  const host = $("impactRank");
  const focus = host.contains(document.activeElement) ? document.activeElement.dataset.rank : null;
  const ranked = plan.rows.map(({ scenario, result, projected }, index) => ({
    scenario, index, before: result.impact, after: projected.impact, limit: result.cap,
    reduction: result.impact - projected.impact
  })).sort((a, b) => b.reduction - a.reduction || b.before - a.before || a.index - b.index);
  const scale = Math.max(1, ...ranked.map(r => Math.max(r.before, r.after)));
  const total = plan.totals.before - plan.totals.after;
  const top = ranked[0];
  const intro = group("rank-summary", element("strong", total ?
    releaseLabel(top.scenario, plan.rows) + " accounts for " + pct(Math.round(1000 * top.reduction / total) / 10) + " of the reduction" :
    "No change in modeled failures"),
  element("small", "Upper estimates by release · common scale from 0 to " + num(scale)));
  const legend = group("legend", element("span", "Current", "key rank-base"), element("span", "Proposed", "key eligible"),
    element("span", "Limit in range", "rank-tick"));
  const list = group("rank-list");
  for (const { scenario, index, before, after, reduction, limit } of ranked) {
    const row = button("", () => select(index, matchMedia("(max-width: 960px)").matches), "rank-row");
    row.dataset.rank = index;
    row.setAttribute("aria-pressed", String(index === selected));
    row.setAttribute("aria-label", scenario.service + " / " + scenario.build + " / " + scenario.environment + " · " + num(before) + " current · " +
      num(after) + " proposed · " + num(limit) + " limit · reduction " + num(reduction));
    const bars = group("rank-bars");
    for (const amount of [before, after]) {
      const bar = element("i");
      bar.style.width = (100 * amount / scale) + "%";
      bars.append(bar);
    }
    if (limit <= scale) {
      const tick = element("b");
      tick.style.left = 100 * limit / scale + "%";
      bars.append(tick);
    }
    const name = group("node-text", element("strong", releaseLabel(scenario, plan.rows)),
      element("small", num(before) + " → " + num(after)));
    row.append(name, bars, group("rank-delta", element("strong", reduction ? "−" + num(reduction) : "No change"),
      element("small", num(limit) + " limit")));
    list.append(row);
  }
  host.replaceChildren(intro, list, legend);
  if (focus) host.querySelector('[data-rank="' + focus + '"]')?.focus({ preventScroll: true });
}
