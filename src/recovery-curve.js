import { evaluateScenario } from "./release-model.js";
import { button, element, modes, num, range } from "./review-view.js";

const MIN_TIME = 0.000001;
const MAX_TIME = 525600;
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const short = value => compact.format(value);
const precision = n => Number(n.toFixed(6));
const labels = { shared: "Shared", isolated: "Isolated", full: "Full", defer: "Deferred" };

// The continuous crossing may round to a time one micro-minute over budget.
// Check the nearest model input against the exact, whole-request calculation.
function budgetTime(scenario, result) {
  const limit = result.allowedRecoveryMin;
  if (!result.cap || !limit || limit > MAX_TIME) return null;
  let time = precision(limit);
  if (time && evaluateScenario({ ...scenario, recoveryMin: time }, result.asOf).headroom < 0) {
    time = precision(time - MIN_TIME);
  }
  return time || null;
}

export function recoveryCurveData(scenario, result, minimumHorizon = 30) {
  if (result.impact === null) return null;
  const minutes = scenario.recoveryMin;
  let horizon = 30;
  while (horizon < MAX_TIME && horizon < Math.max(minutes, minimumHorizon)) {
    horizon = Math.min(MAX_TIME, horizon * 2);
  }
  const end = evaluateScenario({ ...scenario, recoveryMin: horizon }, result.asOf);
  const comparison = scenario.rolloutPct === 0 ? (scenario.mode === "full" ? "defer" : "full")
    : ["shared", "full"].includes(scenario.mode) ? "isolated" : "shared";
  function series(mode) {
    const current = result.alternatives.find(row => row.mode === mode);
    const last = end.alternatives.find(row => row.mode === mode);
    return { ...current, end: last.impact, endMin: last.impactMin };
  }
  const active = series(scenario.mode);
  const other = series(comparison);
  const limit = budgetTime(scenario, result);
  const limitLabel = !result.cap ? "No allocation" : scenario.mode === "defer" ? "Deferred"
    : result.allowedRecoveryMin === null ? "No failures modeled"
    : result.allowedRecoveryMin > MAX_TIME ? "Over " + num(MAX_TIME) + " min"
    : limit ? num(limit) + " min" : "Under " + num(MIN_TIME) + " min";
  const delta = result.headroom;
  const balance = delta === 0 ? (result.cap ? "At limit" : "No allocation")
    : num(Math.abs(delta)) + (delta < 0 ? " over limit" : " below limit");
  return { minutes, horizon, active, other, limit, limitLabel, balance, delta, cap: result.cap };
}

function svg(tag, attrs, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

function stepFor(peak) {
  const target = Math.max(1, peak / 4);
  const unit = 10 ** Math.floor(Math.log10(target));
  const step = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * unit >= target);
  return Math.ceil(step * unit);
}

function draw(plot, data, width) {
  const { minutes, horizon, active, other, cap } = data;
  const top = 14;
  const bottom = 194;
  const left = 55;
  const right = width - 24;
  const step = stepFor(Math.max(cap, active.end, other.end));
  const x = t => left + t / horizon * (right - left);
  const y = count => bottom - count / (4 * step) * (bottom - top);
  const cross = x(minutes);
  const marker = num(minutes) + " min";
  const tagWidth = marker.length * 7.3 + 12;
  const tagX = Math.max(tagWidth / 2, Math.min(width - tagWidth / 2, cross));
  const layer = svg("g", { "aria-hidden": true });
  function line(x1, y1, x2, y2, style) {
    layer.append(svg("line", { x1, y1, x2, y2, class: style }));
  }
  function tick(x, y, text, style, anchor = "middle") {
    layer.append(svg("text", { x, y, class: style, "text-anchor": anchor }, text));
  }
  layer.append(svg("rect", { x: left, y: top, width: right - left, height: y(cap) - top, class: "rc-over" }));
  for (let i = 0; i <= 4; i++) {
    const row = y(step * i);
    line(left, row, right, row, "rc-grid");
    if (Math.abs(row - y(cap)) > 16) tick(left - 9, row + 4, short(step * i), "rc-axis", "end");
  }
  const ticks = width < 430 ? 3 : 6;
  for (let i = 0; i <= ticks; i++) {
    const t = horizon * i / ticks;
    line(x(t), top, x(t), bottom, "rc-grid");
    if (Math.abs(x(t) - tagX) > tagWidth / 2 + 24) tick(x(t), bottom + 23, short(t), "rc-axis");
  }
  const origin = left + "," + bottom;
  const end = right + "," + y(active.end);
  layer.append(svg("polygon", { points: [origin, end, right + "," + bottom].join(" "), class: "rc-area" }));
  for (const series of [active, other]) {
    const style = series === active ? "rc-plan" : "rc-comparison";
    if (series.endMin !== series.end) {
      const points = [origin, right + "," + y(series.end), right + "," + y(series.endMin)];
      layer.append(svg("polygon", { points: points.join(" "), class: style + " rc-band" }));
    }
    line(left, bottom, right, y(series.end), style);
  }
  line(left, y(cap), right, y(cap), "rc-rule");
  tick(left - 9, y(cap) + 4, short(cap), "rc-rule-label", "end");
  line(cross, top, cross, bottom + 7, "rc-guide");
  for (const series of [other, active]) {
    layer.append(svg("circle", {
      cx: cross, cy: y(series.impact), r: series === active ? 5.5 : 4.5,
      class: (series === active ? "rc-plan" : "rc-comparison") + " rc-dot"
    }));
  }
  layer.append(svg("rect", { x: tagX - tagWidth / 2, y: bottom + 7, width: tagWidth, height: 24, rx: 5, class: "rc-tag" }));
  tick(tagX, bottom + 23, marker, "rc-tag-text");
  plot.setAttribute("viewBox", "0 0 " + width + " 230");
  plot.replaceChildren(layer);
  return { left, right };
}

function key(label, value, style) {
  const item = element("span", label, "rc-key " + style);
  item.append(element("strong", value));
  return item;
}

export function createRecoveryCurve(container, onMinutes) {
  const legend = element("div", null, "rc-legend");
  const plot = svg("svg", {
    role: "slider", tabindex: "0", "aria-label": "Time to restore in minutes",
    "aria-valuemin": MIN_TIME, class: "rc-plot"
  });
  const caption = element("div", null, "rc-caption");
  const balance = element("strong");
  const hint = element("p", null, "rc-hint");
  const info = element("div", "Complete the release inputs to model recovery.", "sub");
  let data;
  let bounds;
  let drag;
  const test = button("", () => onMinutes(data.limit), "rc-test");
  caption.append(balance, test);
  container.classList.add("recovery-curve");
  container.replaceChildren(info, legend, plot, caption, hint);

  function repaint() {
    const width = plot.clientWidth;
    if (data && width) bounds = draw(plot, data, width);
  }
  new ResizeObserver(repaint).observe(plot);

  function select(event) {
    if (!data || !bounds) return;
    const x = event.clientX - plot.getBoundingClientRect().left;
    const fraction = (x - bounds.left) / (bounds.right - bounds.left);
    const minutes = Math.round(fraction * data.horizon);
    const value = Math.min(data.horizon, Math.max(1, minutes));
    if (value !== data.minutes) onMinutes(value);
  }
  plot.addEventListener("pointerdown", event => {
    if (!data || event.button !== 0 || !event.isPrimary) return;
    plot.focus({ preventScroll: true });
    plot.setPointerCapture(event.pointerId);
    // Keep the time axis fixed as a drag moves across a zoom boundary.
    drag = { horizon: data.horizon, x: event.clientX, y: event.clientY, touch: event.pointerType === "touch" };
    if (!drag.touch) select(event);
  });
  plot.addEventListener("pointermove", event => {
    if (!drag || !plot.hasPointerCapture(event.pointerId)) return;
    if (drag.touch) {
      // A vertical swipe belongs to the page and should leave the plan alone.
      if (Math.abs(event.clientX - drag.x) <= Math.max(5, Math.abs(event.clientY - drag.y))) return;
      drag.touch = false;
    }
    select(event);
  });
  plot.addEventListener("pointerup", event => {
    if (drag?.touch && Math.abs(event.clientY - drag.y) <= 5) select(event);
  });
  plot.addEventListener("lostpointercapture", () => { drag = null; });
  plot.addEventListener("keydown", event => {
    if (!data) return;
    const { minutes, horizon } = data;
    const next = {
      Home: MIN_TIME, End: horizon, PageDown: minutes - 5, PageUp: minutes + 5,
      ArrowLeft: minutes - 1, ArrowDown: minutes - 1, ArrowRight: minutes + 1, ArrowUp: minutes + 1
    }[event.key];
    if (!Number.isFinite(next)) return;
    event.preventDefault();
    onMinutes(precision(Math.max(MIN_TIME, Math.min(horizon, next))));
  });

  function render(scenario, result) {
    data = recoveryCurveData(scenario, result, drag?.horizon);
    info.hidden = Boolean(data);
    for (const item of [legend, plot, caption, hint]) item.toggleAttribute("hidden", !data);
    if (!data) return;
    const { minutes, horizon, active, other, cap, delta, limit, limitLabel } = data;
    const count = row => range(row.impactMin, row.impact);
    const describe = row => modes[row.mode] + " " + count(row);
    legend.replaceChildren(
      element("span", "Failed requests", "rc-unit"),
      key(labels[active.mode], count(active), "rc-plan"),
      key(labels[other.mode], count(other), "rc-comparison"),
      key("Limit", num(cap), "rc-rule")
    );
    plot.setAttribute("aria-valuemax", horizon);
    plot.setAttribute("aria-valuenow", minutes);
    plot.setAttribute("aria-valuetext", num(minutes) + " minutes. Failed requests. " +
      describe(active) + ". " + describe(other) + ". Limit " + num(cap) + ". " + data.balance + ".");
    balance.textContent = data.balance;
    balance.className = delta < 0 || !cap ? "rc-warning" : "rc-good";
    test.disabled = !limit;
    test.textContent = (limit ? "Test budget limit · " : "Budget limit · ") + limitLabel;
    hint.textContent = "Drag or use arrow keys to change recovery time." +
      ([active, other].some(row => row.exposurePct !== row.exposureMinPct)
        ? " Shading shows uncertain overlap. Lines use the upper bound." : "");
    repaint();
  }
  return { render };
}
