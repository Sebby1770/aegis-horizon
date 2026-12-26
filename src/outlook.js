import { $, button, element, num, pct, range } from "./review-view.js";
import { releaseLabel } from "./fleet-model.js";
import { firstBreach, sample } from "./stress-sweep.js";
import { shockBounds } from "./frontier.js";

const plus = basisPoints => "+" + pct(basisPoints / 100);
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });

function box(cls, ...items) {
  const el = element("div", null, cls);
  el.append(...items);
  return el;
}

function svg(tag, attrs, text) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, value] of Object.entries(attrs)) el.setAttribute(k, value);
  if (text !== undefined) el.textContent = text;
  return el;
}

function views(row) {
  return [{ scenario: row.scenario, result: row.result }, { scenario: row.proposed, result: row.projected }];
}

export function proposalPressure(plan) {
  const { maxTraffic, maxRecovery } = shockBounds(plan);
  const shock = { traffic: Math.min(2000, maxTraffic), recovery: Math.min(1000, maxRecovery) };
  const rows = plan.rows.flatMap((row, index) => {
    if (row.projected.status === "defer") return [];
    const test = sample(views(row)[1], shock.traffic, shock.recovery);
    return [{ index, label: releaseLabel(row.scenario, plan.rows), ...test }];
  });
  return { rows, shock, missed: rows.filter(r => r.band !== "within") };
}

function pressure(plan, planStress, inspect) {
  const host = $("outlook");
  const { rows, shock, missed } = proposalPressure(plan);
  host.hidden = !rows.length;
  host.replaceChildren();
  if (host.hidden) return;
  const first = missed[0];
  const headline = !missed.length ? "All active releases stay within their limits" :
    missed.length > 1 ? missed.length + " of " + rows.length + " releases miss their limits" :
    !first.cap ? first.label + " has no available budget" :
    first.label + " would exceed its limit by " + num(first.impact - first.cap) + " failures";
  const caption = "Proposal stress test · " + plus(shock.traffic) + " traffic · " + plus(shock.recovery) + " recovery time";
  const story = box("ol-story", element("span", caption, "eyebrow"), element("h2", headline));
  host.classList.toggle("ol-many", rows.length > 6);
  const bars = box("ol-meter");
  const hint = element("span", "", "ol-tooltip");
  hint.hidden = true;
  const max = Math.max(1.25, ...rows.map(test => test.cap ? test.impact / test.cap : 0));
  bars.style.setProperty("--threshold", 100 / max + "%");
  for (const r of rows) {
    const label = r.label + " · " + num(r.impact) + " modeled failures · " + num(r.cap) + " limit · inspect headroom";
    const open = button("", () => inspect(r.index, shock), r.band === "within" ? "eligible" : "hold");
    open.setAttribute("aria-label", label);
    const reveal = () => {
      hint.textContent = r.label + " · " + num(r.impact) + " of " + num(r.cap);
      hint.hidden = false;
    };
    open.onpointerenter = open.onfocus = reveal;
    open.onpointerleave = open.onblur = () => { hint.hidden = true; };
    open.onkeydown = event => { if (event.key === "Escape") hint.hidden = true; };
    open.dataset.release = r.index;
    open.style.setProperty("--fill", r.cap ? 100 * r.impact / r.cap / max + "%" : "100%");
    open.classList.toggle("no-cap", !r.cap);
    open.append(element("i"));
    bars.append(open);
  }
  const key = element("small");
  key.append(element("b", (rows.length - missed.length) + " / " + rows.length + " within limit"), element("span", "— 100%"));
  const go = button("Stress planner →", () => planStress(shock));
  go.id = "challengePlan";
  host.append(story, box("ol-bars", bars, key, hint), go);
}

// Draw the same rounded estimates used by the sweep. Only the curve is
// interpolated between samples. The cursor and crossing use exact values.
export function marginData(row, traffic, recovery, end) {
  return views(row).map(input => {
    const at = t => sample(input, t, recovery);
    const line = Array.from({ length: 41 }, (_, i) => at(Math.round(i * end / 40)).impact);
    return { line, point: at(traffic), crossing: firstBreach(input, recovery, end) };
  });
}

function plot(data, traffic, end, active, narrow) {
  const width = narrow ? 366 : 650, height = narrow ? 198 : 196;
  const left = narrow ? 50 : 58, right = width - 25, top = 16, bottom = height - 33;
  const limit = data[0].point.cap;
  const peak = Math.max(1, ...data.map(d => d.line.at(-1)));
  const max = Math.ceil(Math.max(peak, Math.min(limit, peak * 1.5)) * 1.08);
  const x = f => left + (right - left) * f;
  const y = n => bottom - (bottom - top) * n / max;
  const chart = svg("svg", { viewBox: "0 0 " + width + " " + height, "aria-hidden": "true" });
  for (let i = 0; i <= 4; i++) {
    const value = Math.round(max * i / 4);
    if (i && Math.round(max * (i - 1) / 4) === value) continue;
    chart.append(svg("line", { x1: left, x2: right, y1: y(value), y2: y(value), stroke: "#243948" }),
      svg("text", { x: left - 9, y: y(value) + 4, "text-anchor": "end" }, compact.format(value)));
  }
  const ticks = end === 0 ? 0 : end % 4 === 0 && end >= 400 ? 4 : 1;
  for (let i = 0; i <= ticks; i++) {
    const ratio = ticks ? i / ticks : 0;
    chart.append(svg("text", { x: x(ratio), y: height - 9, "text-anchor": "middle" }, plus(Math.round(end * ratio))));
  }
  const pos = x(end ? traffic / end : 0);
  chart.append(svg("line", { x1: pos, x2: pos, y1: top, y2: bottom, stroke: "#b6cbde", "stroke-opacity": .65 }));
  const colors = ["#94befd", "#6de9bd"];
  for (const index of [1 - active, active]) {
    const { line, point } = data[index];
    const d = line.map((v, i) => (i ? "L" : "M") + x(i / (line.length - 1)) + " " + y(v)).join(" ");
    const color = colors[index];
    if (active === index) chart.append(svg("path", { d: d + "V" + bottom + "H" + left + "Z", fill: color, opacity: .09 }));
    chart.append(svg("path", { d, fill: "none", stroke: color, "stroke-width": 3,
      "stroke-dasharray": index === active ? "none" : "5 4", "stroke-linejoin": "round" }));
    chart.append(svg("circle", { cx: pos, cy: y(point.impact), r: 5, fill: color, stroke: "#0d1926", "stroke-width": 2 }));
  }
  if (limit > 0 && limit <= max) chart.append(svg("line", { x1: left, x2: right, y1: y(limit), y2: y(limit),
    stroke: "#ffbe74", "stroke-width": 1.8, "stroke-dasharray": "8 5" }));
  return chart;
}

export function createOutlook(planStress, open) {
  const host = $("marginPanel");
  const story = element("p", "", "hm-note");
  const chart = box("hm-chart");
  const traffic = element("input"), recovery = element("select");
  const amount = element("output");
  const choices = box("hm-controls");
  const numbers = box("hm-values");
  const meta = box("hm-footer");
  const title = element("strong");
  const empty = element("p", "This release is deferred. Select an active release to inspect headroom.", "hm-empty");
  const trafficLabel = element("label", "Traffic increase");
  const recoveryLabel = element("label", "Recovery time");
  const trafficGroup = box("hm-traffic", trafficLabel, traffic);
  const boundary = button("First breach", () => { traffic.value = crossing; draw(); });
  const fit = button("Last fit", () => { traffic.value = crossing - 1; draw(); });
  const go = button("Plan for all releases →", () => planStress(shock()), "primary");
  let row, active, end, crossing;
  let state = { traffic: 2000, recovery: 1000 };
  traffic.type = "range";
  traffic.min = 0;
  traffic.step = 1;
  traffic.id = "hmTraffic";
  trafficLabel.htmlFor = traffic.id;
  trafficLabel.append(amount);
  amount.setAttribute("for", traffic.id);
  recovery.id = "hmRecovery";
  recoveryLabel.append(recovery);
  go.id = "hmPlan";
  fit.id = "hmLast";
  boundary.id = "hmNext";
  choices.append(trafficGroup, recoveryLabel);
  meta.append(fit, boundary, go);
  const limit = element("small");
  const content = box("hm-content", box("between", title, limit), numbers, chart, choices, story, meta);
  host.append(empty, content);
  const shock = () => ({ traffic: +traffic.value, recovery: +recovery.value });
  function draw() {
    if (!row || !host.clientWidth || empty.hidden === false) return;
    state = shock();
    const data = marginData(row, state.traffic, state.recovery, end);
    const point = data[active].point;
    crossing = data[active].crossing;
    amount.textContent = plus(state.traffic);
    traffic.setAttribute("aria-valuetext", amount.textContent);
    const narrow = chart.clientWidth < 490;
    chart.replaceChildren(plot(data, state.traffic, end, active, narrow));
    limit.textContent = "Limit " + num(point.cap);
    numbers.replaceChildren(...data.map(({ point: p }, i) => box("hm-value",
      element("span", (i ? "Proposed" : "Current") + (i === active ? " · selected" : "")),
      element("strong", range(p.impactMin, p.impact)))));
    const summary = !point.cap ? "No budget is available." : crossing === 0 ? "Already over limit without extra traffic." :
      crossing === null ? "Within limit through " + plus(end) + " traffic." :
      "Last fit at " + plus(crossing - 1) + " traffic. First breach at " + plus(crossing) + ".";
    story.textContent = (active ? "Proposed" : "Current") + " · " + summary + " Upper estimates determine fit.";
    fit.disabled = boundary.disabled = !crossing;
    traffic.disabled = end === 0;
  }
  traffic.oninput = recovery.onchange = draw;
  new ResizeObserver(draw).observe(chart);
  return {
    reset() { row = null; state = { traffic: 2000, recovery: 1000 }; },
    render(plan, index, proposed, mode) {
      pressure(plan, planStress, (i, shock) => { state = shock; open(i); });
      if (mode !== "margin") return;
      row = plan.rows[index];
      active = Number(proposed);
      empty.hidden = row.result.status !== "defer";
      content.hidden = !empty.hidden;
      if (content.hidden) return;
      const { maxTraffic, maxRecovery } = shockBounds(plan);
      end = Math.min(maxTraffic, 6000);
      traffic.max = end;
      traffic.value = Math.min(end, state.traffic);
      const selected = Math.min(maxRecovery, state.recovery);
      const options = new Set([0, 1000, 2000, 2500, 5000, selected]);
      recovery.replaceChildren(...[...options].sort((a, b) => a - b).filter(n => n <= maxRecovery)
        .map(n => new Option(n ? plus(n) : "As planned", n)));
      recovery.value = selected;
      title.textContent = releaseLabel(row.scenario, plan.rows) + " · stressed failures";
      draw();
    }
  };
}
