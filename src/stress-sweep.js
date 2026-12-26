import { releaseLabel } from "./fleet-model.js";
import { impactCount } from "./release-model.js";
import { button, details, download, element, num, range } from "./review-view.js";

const SPANS = [30, 60, 120, 300];
const BPS = 10000n;
const units = value => BigInt(Math.round(value * 1e6));
const grow = (value, increase) => Number((units(value) * (BPS + BigInt(increase)) + BPS / 2n) / BPS) / 1e6;
const increaseLabel = points => (points ? "+" : "") + num(points / 100) + "%";
const pair = ["current", "proposed"];

// Stay inside both scenarios' input domains. All increases are whole basis
// points, multiplied before rounding each input to the evaluator's precision.
export function available(value, ceiling, bound) {
  const maximum = units(ceiling) * BPS / units(value) - BPS;
  return Number(maximum < BigInt(bound) ? maximum : BigInt(bound));
}

function ticks(limit) {
  if (!limit) return [0];
  const steps = Math.min(6, limit);
  return Array.from({ length: steps + 1 }, (_, i) => Math.round(limit * i / steps));
}

function activeRows(plan) {
  return plan.rows.flatMap(({ scenario, result, proposed, projected }, index) => {
    if (result.status === "defer") return [];
    const paths = new Set(result.dependencies.filter(edge => edge.active && edge.required && edge.fallbackPct < 100)
      .map(edge => edge.to));
    return [{ index, paths, current: { scenario, result }, proposed: { scenario: proposed, result: projected } }];
  });
}

export function sweepScopes(plan) {
  const scopes = new Map();
  for (const { paths } of activeRows(plan)) {
    for (const path of paths) scopes.set(path, (scopes.get(path) ?? 0) + 1);
  }
  return [...scopes].filter(([, count]) => count >= 2).map(([name, count]) => ({ name, count }));
}

export function sample({ scenario, result }, traffic, recovery) {
  const rpm = grow(scenario.rpm, traffic);
  const recoveryMin = grow(scenario.recoveryMin, recovery);
  const inputs = { rpm, failurePct: scenario.failurePct };
  const impact = impactCount(inputs, result.exposurePct, recoveryMin);
  const impactMin = impactCount(inputs, result.exposureMinPct, recoveryMin);
  const cap = result.cap;
  const band = !cap ? "empty" : impact <= cap ? "within" : impactMin <= cap ? "uncertain" : "over";
  return { rpm, recoveryMin, impact, impactMin, cap, band };
}

function summarize(rows, view, traffic, recovery) {
  const cases = rows.map(row => ({ index: row.index, ...sample(row[view], traffic, recovery) }));
  return {
    impact: cases.reduce((sum, test) => sum + test.impact, 0),
    impactMin: cases.reduce((sum, test) => sum + test.impactMin, 0),
    within: cases.filter(test => test.band === "within").length,
    uncertain: cases.filter(test => test.band === "uncertain").length,
    cases
  };
}

function point(rows, traffic, recovery) {
  return { traffic, recovery, current: summarize(rows, "current", traffic, recovery),
    proposed: summarize(rows, "proposed", traffic, recovery) };
}

export function buildSweep(plan, { dependency = null, span = 60 } = {}) {
  if (!SPANS.includes(span)) throw new RangeError("Choose a supported sweep range.");
  // Keep membership fixed from the current portfolio so isolation in a
  // proposed scenario cannot hide a release from the paired comparison.
  const rows = activeRows(plan).filter(row => dependency === null || row.paths.has(dependency));
  if (dependency !== null && rows.length < 2) throw new RangeError("Choose a shared upstream service.");
  if (!rows.length) return null;
  let maxTraffic = span * 100;
  let maxRecovery = span * 100;
  for (const row of rows) {
    for (const view of pair) {
      const { rpm, recoveryMin } = row[view].scenario;
      maxTraffic = available(rpm, 1e9, maxTraffic);
      maxRecovery = available(recoveryMin, 525600, maxRecovery);
    }
  }
  const traffic = ticks(maxTraffic);
  const recovery = ticks(maxRecovery).reverse();
  const cells = recovery.flatMap(y => traffic.map(x => point(rows, x, y)));
  return { rows, traffic, recovery, cells, maxTraffic, maxRecovery, span, dependency };
}

// For fixed recovery, modeled failures never decrease as traffic rises.
// Binary search with the same upward request rounding used in Release review.
export function firstBreach(input, recovery, maxTraffic) {
  const fits = x => sample(input, x, recovery).band === "within";
  if (!fits(0)) return 0;
  if (fits(maxTraffic)) return null;
  let low = 0, high = maxTraffic;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return high;
}

export function inspectSweep(sweep, traffic, recovery) {
  if (!Number.isInteger(traffic) || !Number.isInteger(recovery) ||
      traffic < 0 || recovery < 0 || traffic > sweep.maxTraffic || recovery > sweep.maxRecovery) {
    throw new RangeError("Choose increases inside the common range in whole basis points.");
  }
  const result = point(sweep.rows, traffic, recovery);
  for (const view of pair) {
    const data = result[view];
    data.cases.forEach((item, i) => {
      item.crossing = firstBreach(sweep.rows[i][view], recovery, sweep.maxTraffic);
    });
    data.cases.sort((a, b) => (a.crossing ?? Infinity) - (b.crossing ?? Infinity) ||
      b.impact - b.cap - (a.impact - a.cap) || a.index - b.index);
  }
  return result;
}

export function sweepScenario(sweep, inspection, view, index) {
  const test = inspection[view].cases.find(row => row.index === index);
  const source = sweep.rows.find(row => row.index === index)[view].scenario;
  const copy = structuredClone(source);
  copy.rpm = test.rpm;
  copy.recoveryMin = test.recoveryMin;
  if (inspection.traffic) copy.sources.traffic = "Stress sweep assumption · " + increaseLabel(inspection.traffic) + " traffic";
  if (inspection.recovery) copy.sources.recovery = "Stress sweep assumption · " + increaseLabel(inspection.recovery) + " recovery time";
  return copy;
}

export function sweepReport(sweep, inspection) {
  const { scenario, result } = sweep.rows[0].current;
  function summary({ cases, ...fields }) { return fields; }
  return {
    kind: "aegis-stress-sweep", version: 1, model: result.version, synthetic: scenario.synthetic, asOf: result.asOf,
    scope: sweep.dependency === null ? "active" : "current-dependency",
    releases: sweep.rows.map(row => row.index + 1),
    assumptions: "Increases in basis points. Upper estimates count against each release limit. Separate fault scenarios may overlap. No evidence verdicts.",
    maxTraffic: sweep.maxTraffic, maxRecovery: sweep.maxRecovery,
    samples: sweep.cells.map(({ traffic, recovery, current, proposed }) =>
      ({ traffic, recovery, current: summary(current), proposed: summary(proposed) })),
    selected: { traffic: inspection.traffic, recovery: inspection.recovery },
    thresholds: pair.flatMap(view => inspection[view].cases.map(({ index, crossing, impactMin, impact, cap, band }) =>
      ({ view, release: index + 1, firstTrafficBreach: crossing, impactMin, impact, cap, band })))
  };
}

const bands = { within: "Within limit", over: "Over limit", uncertain: "Depends on overlap", empty: "No allocation" };
const names = { current: "Current", proposed: "Proposed" };
const impact = row => range(row.impactMin, row.impact);

function box(className, ...children) {
  const node = element("div", null, className);
  node.append(...children);
  return node;
}
function field(title, select) {
  const label = element("label", title);
  label.append(select);
  return label;
}
function selectedCase(test, name) {
  return name + " · " + test.within + " within limit · " + impact(test) + " modeled failures";
}

export function createStressSweep(host, openReview, planStress) {
  const scope = element("select");
  scope.id = "swScope";
  const span = element("select");
  span.id = "swSpan";
  for (const value of SPANS) span.append(new Option("+" + value + "%", value));
  const map = box("sw-map");
  map.setAttribute("role", "group");
  map.setAttribute("aria-label", "Releases within their limit. Use arrow keys to change the traffic and recovery increases.");
  const subtitle = element("p", "", "sw-hint");
  const legend = box("sw-legend", element("span", "All fit"), element("span", "Some fit"), element("span", "None fit"));
  const mobile = element("p", "", "sw-mobile sw-hint");
  const title = box("title-row", element("h2", "Budget coverage"),
    button("Reset sweep", () => { reset(); rebuild(); }, "quiet"));
  const matrix = box("surface sw-matrix", title,
    box("sw-config", field("Release group", scope), field("Sweep up to", span)),
    box("sw-axes", element("span", "↑ Recovery increase (%)"), element("span", "Traffic increase (%) →")), map, mobile,
    box("sw-key", legend, element("small", "Striped · overlap uncertain")), subtitle);
  const status = box("sw-status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");
  const crossingNote = element("p", "", "sw-hint");
  const next = button("Test next breach", () => select(nextCrossing, recovery), "primary");
  next.id = "swNext";
  const last = button("Test last fit", () => select(nextCrossing - 1, recovery));
  last.id = "swLast";
  const controls = box("sw-tests", last, next);
  const optimize = button("Plan for this stress point →", () => planStress({ traffic, recovery }));
  optimize.id = "swPlan";
  const panel = box("surface sw-panel", status,
    box("sw-boundary", element("h3", "Next traffic threshold"), crossingNote, controls, optimize));
  const layout = box("sw-layout", matrix, panel);
  const order = box("sw-order");
  const explanation = element("p", "", "sw-hint");
  const save = button("Export sweep JSON", () => download("aegis-stress-sweep.json", sweepReport(sweep, inspection)), "quiet");
  save.id = "swReport";
  const report = box("surface block sw-report",
    box("title-row", element("h2", "Order of budget breaches"), save), explanation, order,
    details("How to read the sweep",
      element("p", "Both plans use the same release group. Shared upstream groups use active, required paths in the current plan with less than 100% fallback. The sweep shocks the callers together without assuming the upstream caused a fault."),
      element("p", "Each cell increases request rate and recovery duration relative to that plan, holding the historical traffic window, failure rate, exposure and limit fixed. Inputs round to six decimal places. The common domain ends where either plan reaches an evaluator maximum."),
      element("p", "Coverage counts only releases with a positive allocation and an upper estimate within that limit. Overlap uncertainty can put the upper estimate over a limit while the lower estimate still fits. Counted requests may overlap between services."),
      element("p", "These conditional tests establish neither probability nor eligibility. Open a case to review the original evidence against changed assumptions. The unsigned report uses portfolio numbers, includes numerical limits and estimates, and omits names and evidence.")));
  const empty = box("surface block sw-empty", element("h2", "No active releases"),
    element("p", "All releases are deferred. Load an active release to test changes in traffic and recovery time.", "sw-hint"));
  host.replaceChildren(layout, report, empty);

  let plan, sweep, inspection, nextCrossing;
  let view = "current", traffic = 0, recovery = 0, columns = [], buttons = [];

  function reset() {
    scope.value = "";
    span.value = "60";
    traffic = recovery = 0;
  }
  reset();

  function rebuild() {
    sweep = buildSweep(plan, { dependency: scope.value || null, span: Number(span.value) });
    layout.hidden = report.hidden = !sweep;
    empty.hidden = Boolean(sweep);
    if (!sweep) return;
    optimize.hidden = Boolean(sweep.dependency) || !planStress;
    const size = sweep.rows.length;
    const deferred = plan.rows.filter(row => row.result.status === "defer").length;
    const bounded = Math.min(sweep.maxRecovery, sweep.maxTraffic) < sweep.span * 100;
    subtitle.textContent = "Each cell counts releases within limit out of " + size + "." +
      (deferred ? " " + deferred + " deferred excluded." : "") +
      (bounded ? " Range reduced to stay inside model limits." : " Increases are relative to each plan.");
    const selectedY = sweep.recovery.includes(recovery) ? recovery : 0;
    select(Math.min(traffic, sweep.maxTraffic), selectedY, map.contains(document.activeElement));
  }

  function drawMap(focus) {
    const custom = !sweep.traffic.includes(traffic);
    columns = custom ? [...sweep.traffic, traffic].sort((a, b) => a - b) : sweep.traffic;
    map.style.setProperty("--sw-count", columns.length);
    const nodes = [], size = sweep.rows.length;
    buttons = [];
    let selected;
    for (const [i, y] of sweep.recovery.entries()) {
      const scale = element("span", num(y / 100));
      if (y === recovery) scale.className = "sw-active";
      nodes.push(scale);
      for (const x of columns) {
        const j = sweep.traffic.indexOf(x);
        const data = j < 0 ? point(sweep.rows, x, y) : sweep.cells[i * sweep.traffic.length + j];
        const test = data[view], ratio = test.within / size;
        const label = increaseLabel(x) + " traffic · " + increaseLabel(y) + " recovery · " +
          selectedCase(data.current, "Current") + " · " + selectedCase(data.proposed, "Proposed") +
          (test.uncertain ? " · " + test.uncertain + " depend on overlap" : "");
        const cell = button(String(test.within), () => select(x, y, true));
        cell.title = label;
        cell.dataset.coverage = ratio === 1 ? "all" : ratio === 0 ? "none" : ratio >= .5 ? "most" : "some";
        cell.dataset.uncertain = String(test.uncertain > 0);
        cell.style.setProperty("--sw-shade", Math.round(100 * ratio) + "%");
        cell.setAttribute("aria-label", label);
        const active = x === traffic && y === recovery;
        cell.setAttribute("aria-pressed", String(active));
        cell.tabIndex = active ? 0 : -1;
        if (active) selected = cell;
        buttons.push(cell);
        nodes.push(cell);
      }
    }
    nodes.push(element("span"));
    for (const x of columns) {
      const label = element("span", num(x / 100), x === traffic ? "sw-active" : "");
      if (x > 0 && x % 100 !== 0) {
        label.classList.add("sw-exact");
        label.title = increaseLabel(x);
      }
      nodes.push(label);
    }
    map.replaceChildren(...nodes);
    if (focus) selected?.focus({ preventScroll: true });
    mobile.textContent = increaseLabel(traffic) + " traffic · " + increaseLabel(recovery) + " recovery · " + selectedCase(inspection[view], names[view]);
  }

  map.onkeydown = event => {
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    const width = columns.length;
    const x = index % width, y = Math.floor(index / width);
    const position = { ArrowUp: [x, y - 1], ArrowDown: [x, y + 1], ArrowLeft: [x - 1, y],
      ArrowRight: [x + 1, y], Home: [0, y], End: [width - 1, y] }[event.key];
    if (!Array.isArray(position)) return;
    event.preventDefault();
    const [col, row] = position;
    if (columns[col] !== undefined && sweep.recovery[row] !== undefined) select(columns[col], sweep.recovery[row], true);
  };

  function drawDetail() {
    const selected = inspection[view], total = sweep.rows.length;
    const largest = selected.cases.reduce((a, b) => a.impact >= b.impact ? a : b);
    const driver = releaseLabel(plan.rows[largest.index].scenario, plan.rows);
    const paired = box("sw-pair");
    for (const key of pair) {
      const data = inspection[key];
      const bar = element("i");
      bar.style.width = 100 * data.impact / Math.max(1, inspection.current.impact, inspection.proposed.impact) + "%";
      const row = box("sw-pair-row", box("between", element("span", names[key]),
        element("strong", data.within + " / " + total + " within limit")),
        box("sw-meter", bar), element("small", impact(data) + " modeled failures"));
      row.classList.toggle("selected", key === view);
      paired.append(row);
    }
    const count = selected.uncertain;
    const detail = !largest.impact ? "No failures in this scenario." :
      driver + " contributes the largest upper estimate at " + num(largest.impact) + ".";
    status.replaceChildren(element("span", names[view] + " · Selected shock", "eyebrow"),
      element("h2", increaseLabel(traffic) + " traffic · " + increaseLabel(recovery) + " recovery"),
      element("strong", impact(selected), "sw-impact"),
      element("small", "Modeled failures across separate fault scenarios"), paired,
      element("p", detail + (count ? " " + count + (count === 1 ? " range crosses" : " ranges cross") + " a limit due to uncertain overlap." : ""), "sw-hint"));
    const first = selected.cases.find(t => t.crossing > traffic);
    nextCrossing = first?.crossing;
    controls.hidden = !first;
    if (first) {
      const tied = selected.cases.filter(t => t.crossing === first.crossing).length - 1;
      const who = releaseLabel(plan.rows[first.index].scenario, plan.rows) + (tied ? " and " + tied + " more" : "");
      crossingNote.textContent = who + " · last fit at " + increaseLabel(nextCrossing - 1) +
        ", first breach at " + increaseLabel(nextCrossing) + " with this recovery time.";
    } else {
      crossingNote.textContent = selected.within ? "No additional breaches through " + increaseLabel(sweep.maxTraffic) +
        " traffic at this recovery time." : "No release fits its limit at this point. Check individual budgets below.";
    }
    last.disabled = nextCrossing === traffic + 1;
  }

  function drawOrder() {
    explanation.textContent = names[view] + " · Recovery time " + increaseLabel(recovery) +
      ". Each bar shows how much traffic growth a release can absorb. The white marker is the selected increase.";
    const maximum = sweep.maxTraffic || 1;
    order.replaceChildren(...inspection[view].cases.map(test => {
      const s = plan.rows[test.index].scenario;
      const boundary = test.crossing;
      const name = box("node-text", element("strong", s.service), element("small", s.owner + " · " + s.build + " · " + s.environment));
      const limit = boundary === 0 ? (test.cap ? "At risk at base traffic" : "No allocation") :
        boundary === null ? "Fits through " + increaseLabel(sweep.maxTraffic) : "First breach " + increaseLabel(boundary);
      const gauge = box("sw-meter", element("i"), element("b"));
      gauge.style.setProperty("--sw-bar", (boundary === null ? 100 : boundary * 100 / maximum) + "%");
      gauge.style.setProperty("--sw-at", traffic * 100 / maximum + "%");
      const edge = box("sw-edge", element("span", limit), gauge);
      const totals = box("node-text", element("strong", impact(test)), element("small", num(test.cap) + " limit"));
      const open = button("Review ↗", () => openReview(sweepScenario(sweep, inspection, view, test.index)), "link");
      open.setAttribute("aria-label", "Review stressed " + s.service + " " + s.build + " " + s.environment);
      const line = box("sw-line", name, edge, totals, element("span", bands[test.band]), open);
      line.dataset.band = test.band;
      return line;
    }));
  }
  function select(x, y, focus = false) {
    traffic = x;
    recovery = y;
    inspection = inspectSweep(sweep, x, y);
    drawMap(focus);
    drawDetail();
    drawOrder();
  }
  scope.onchange = span.onchange = () => { traffic = recovery = 0; rebuild(); };

  return {
    reset,
    render(nextPlan, proposed) {
      plan = nextPlan;
      view = proposed ? "proposed" : "current";
      const previous = scope.value;
      const choices = sweepScopes(plan);
      scope.replaceChildren(new Option("All active releases", ""),
        ...choices.map(({ name, count }) => new Option(name + " · " + count, name)));
      if (choices.some(({ name }) => name === previous)) scope.value = previous;
      rebuild();
    }
  };
}
