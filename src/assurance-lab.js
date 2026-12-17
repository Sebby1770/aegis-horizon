import { evaluateScenario } from "./release-model.js";
import { button, element, num, pct, range, verdicts } from "./review-view.js";

const TIME_STEPS = [1, 5, 15, 30, 60, 240, 1440];
const RATE_STEPS = [1, 2, 5, 10, 20];
const SCALE = 1_000_000;
const MAX_TIME = 525600;

// Shift the sample window near input bounds. The center assumption must occur
// exactly once, even for tiny fractions and the ends of the supported ranges.
function samples(value, step, min, max) {
  const anchor = Math.round(value * SCALE);
  const width = step * SCALE;
  const below = Math.floor((anchor - min * SCALE) / width);
  const above = Math.floor((max * SCALE - anchor) / width);
  const left = Math.min(below, Math.max(2, 4 - above));
  return Array.from({ length: 5 }, (_, i) => (anchor + (i - left) * width) / SCALE);
}

function evaluateTest(base, asOf, recoveryMin, failurePct, unknown) {
  const sources = { ...base.sources };
  const plan = { ...base, recoveryMin, failurePct, sources };
  if (recoveryMin !== base.recoveryMin) sources.recovery = "Stress test assumption · " + num(recoveryMin) + " min";
  if (failurePct !== base.failurePct) sources.failure = "Stress test assumption · " + pct(failurePct) + " failure";
  if (unknown && base.mode === "shared" && base.overlapPct !== null) {
    plan.overlapPct = null;
    sources.scope = "Stress test assumption · unknown cohort overlap";
  }
  const result = evaluateScenario(plan, asOf);
  const band = result.cap === 0 ? "empty" : result.impact <= result.cap ? "within" :
    result.impactMin <= result.cap ? "uncertain" : "over";
  return { plan, result, band };
}

export function stressMatrix(base, asOf, { minutes = 5, points = 5, unknown = false } = {}) {
  if (!TIME_STEPS.includes(minutes) || !RATE_STEPS.includes(points)) throw new RangeError("Choose supported stress steps.");
  const original = evaluateScenario(base, asOf);
  if (original.issues.length || base.mode === "defer") return null;
  const times = samples(base.recoveryMin, minutes, 1 / SCALE, MAX_TIME);
  const rates = samples(base.failurePct, points, 0, 100).reverse();
  const totals = { within: 0, uncertain: 0, over: 0, empty: 0 };
  const cells = rates.flatMap(rate => times.map(time => {
    const test = evaluateTest(base, asOf, time, rate, unknown);
    totals[test.band]++;
    return test;
  }));
  const anchor = rates.indexOf(base.failurePct) * times.length + times.indexOf(base.recoveryMin);
  return { times, rates, cells, totals, anchor };
}

// Find the last fitting minute at evaluator input precision. The continuous
// estimate may round up across an integer request boundary, so verify the count.
export function recoveryEdge(test) {
  const { plan, result } = test;
  if (!result.cap || result.allowedRecoveryMin === null) return null;
  const trial = minutes => evaluateTest(plan, result.asOf, minutes, plan.failurePct, false);
  let ticks = Math.min(MAX_TIME * SCALE, Math.round(result.allowedRecoveryMin * SCALE));
  let last = ticks ? trial(ticks / SCALE) : null;
  if (last && last.result.impact > result.cap) {
    ticks--;
    last = ticks ? trial(ticks / SCALE) : null;
  }
  const next = Math.floor(ticks / SCALE) + 1;
  return { last, breach: next <= MAX_TIME ? trial(next) : null };
}

const bandLabels = { within: "Within limit", uncertain: "Depends on overlap", over: "Over limit", empty: "No allocation" };
const count = r => range(r.impactMin, r.impact);
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 2 });
const group = (name, ...nodes) => {
  const view = element("div", null, name);
  view.append(...nodes);
  return view;
};

function stepChoice(name, values, initial, format) {
  const select = element("select");
  for (const value of values) select.append(new Option(format(value), value));
  select.value = initial;
  const label = element("label", name);
  label.append(select);
  return { label, select };
}

function mark(label, band) {
  const item = element("span", label);
  item.dataset.band = band;
  return item;
}

function cellDescription(test) {
  const { plan: s, result: r, band } = test;
  return num(s.recoveryMin) + " min · " + pct(s.failurePct) + " failure · " +
    count(r) + " failed requests · " + bandLabels[band];
}

function amountLabel(value) {
  const amount = element("span", compact.format(value));
  amount.dataset.narrow = short.format(value);
  return amount;
}

function balance({ result: r, band }) {
  if (!r.cap) return "No release allocation remains.";
  if (band === "uncertain") return "The impact range crosses the " + num(r.cap) + " limit.";
  if (r.headroom === 0) return (r.impactMin === r.impact ? "At" : "Upper estimate at") + " the " + num(r.cap) + " limit.";
  const gap = r.headroom < 0 ? range(r.impactMin - r.cap, r.impact - r.cap) + " over" :
    range(r.cap - r.impact, r.cap - r.impactMin) + " below";
  return gap + " the " + num(r.cap) + " limit.";
}

export function createAssuranceLab(container, onReview) {
  const minutes = stepChoice("Recovery step", TIME_STEPS, 5, x => num(x) + " min");
  const rate = stepChoice("Failure step", RATE_STEPS, 5, x => num(x) + " pp");
  const overlap = element("input");
  overlap.type = "checkbox";
  const whatIf = element("label", null, "al-overlap");
  whatIf.append(overlap, "Assume unknown overlap");
  const settings = group("al-settings", minutes.label, rate.label, whatIf);
  const summary = element("p", "", "al-summary");
  const grid = group("al-grid");
  grid.setAttribute("role", "group");
  grid.setAttribute("aria-label", "Failure rate by time to restore. Use arrow keys to explore cases.");
  const legend = group("al-legend");
  const help = element("p", "", "al-note");
  const mobileBalance = element("p", "", "al-feedback");
  mobileBalance.setAttribute("aria-hidden", "true");
  const matrix = group("surface al-matrix",
    group("al-header", element("h2", "Stress test"), summary), settings,
    element("p", "Recovery time in minutes →", "al-axis"), grid, mobileBalance, legend, help);
  const info = group("al-info");
  info.setAttribute("aria-live", "polite");
  info.setAttribute("aria-atomic", "true");
  const boundary = group("al-edge");
  const reset = button("Reset test", () => { defaults(); draw(); }, "link");
  const review = button("Review this test →", () => onReview(structuredClone(selected.plan)), "primary");
  const detail = group("surface al-detail",
    group("al-header", element("h2", "Selected test"), reset),
    info, boundary, review);
  const layout = group("al-layout", matrix, detail);
  const empty = group("surface al-empty", element("h2", "Stress test"));
  const message = element("p");
  empty.append(message);
  container.replaceChildren(layout, empty);
  let scenario, asOf, originalImpact, matrixData, selected, selection, controls, identity;

  function defaults() {
    minutes.select.value = 5;
    rate.select.value = 5;
    overlap.checked = false;
  }

  function highlight(test, index) {
    selected = test;
    selection = index;
    controls.forEach((cell, i) => {
      cell.setAttribute("aria-pressed", String(index === i));
      cell.tabIndex = (index ?? matrixData.anchor) === i ? 0 : -1;
    });
    const { plan: s, result: r, band } = test;
    const uncertain = r.exposureMinPct !== r.exposurePct;
    const rateLabel = pct(s.failurePct) + " failure";
    const exposure = range(r.exposureMinPct, r.exposurePct) + "% exposed";
    const amount = element("strong", count(r), "al-impact");
    const status = element("strong", verdicts[r.status]);
    status.dataset.tone = r.status;
    const tone = mark(balance(test), band);
    mobileBalance.textContent = tone.textContent;
    mobileBalance.dataset.band = band;
    const minute = evaluateScenario({ ...s, recoveryMin: 1 }, asOf);
    const difference = r.impact - originalImpact;
    const metrics = group("al-metrics",
      group("", element("small", "Failures in 1 min"), element("strong", count(minute))),
      group("", element("small", "Upper estimate vs base"),
        element("strong", (difference > 0 ? "+" : "") + num(difference))));
    const assumptions = element("p", num(s.recoveryMin) + " min · " + rateLabel + " · " + exposure, "al-note");
    info.replaceChildren(assumptions, amount, element("p", "Modeled failed requests"), tone, metrics,
      group("al-check", status, element("p", r.reasons.join(" ") || "Confirm the rollback owner before release.")));
    const edge = recoveryEdge(test);
    const title = element("h3", "Recovery boundary");
    const note = element("p");
    boundary.replaceChildren(title, note);
    if (!edge) {
      note.textContent = r.cap ? "At zero failures the model has no recovery boundary." :
        "The allocation is exhausted. Faster recovery alone cannot restore it.";
    } else if (!edge.last) {
      note.textContent = "Even the shortest supported recovery exceeds the limit at this failure rate.";
    } else if (!edge.breach) {
      note.textContent = "The entire supported recovery range fits at this failure rate.";
    } else {
      const last = edge.last.plan.recoveryMin;
      const breach = edge.breach.plan.recoveryMin;
      note.textContent = "At " + rateLabel + ", the limit allows " + num(last) +
        " min. At " + num(breach) + " min, the estimate reaches " + num(edge.breach.result.impact) +
        " failures" + (uncertain ? " at maximum exposure." : ".");
      const actions = group("al-actions");
      for (const [name, trial] of [["Test limit", edge.last], ["Test breach", edge.breach]]) {
        const index = matrixData.cells.findIndex(cell => cell.plan.recoveryMin === trial.plan.recoveryMin &&
          cell.plan.failurePct === trial.plan.failurePct);
        const action = button(name, () => {
          highlight(matrixData.cells[index] ?? trial, index < 0 ? null : index);
          boundary.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
        });
        action.setAttribute("aria-pressed", String(s.recoveryMin === trial.plan.recoveryMin));
        actions.append(action);
      }
      boundary.append(actions);
    }
  }

  function draw(restore) {
    matrixData = stressMatrix(scenario, asOf, {
      minutes: Number(minutes.select.value), points: Number(rate.select.value), unknown: overlap.checked
    });
    layout.hidden = !matrixData;
    empty.hidden = !!matrixData;
    if (!matrixData) {
      message.textContent = scenario.mode === "defer" ?
        "The release is deferred. Select an active rollout to test its limits." :
        "Check the release inputs before running a stress test.";
      return;
    }
    const { cells, anchor, totals, times, rates } = matrixData;
    whatIf.hidden = scenario.mode !== "shared" || !scenario.sharedPct || scenario.overlapPct === null;
    summary.textContent = totals.empty ? "No allocation" : totals.within + " of " + cells.length + " within limit";
    legend.replaceChildren(...Object.entries(totals).filter(([, n]) => n).map(([band, n]) =>
      mark(bandLabels[band] + " · " + n, band)), element("span", "Base rate and time", "al-base"));
    const unknown = cells[anchor].result.exposurePct !== cells[anchor].result.exposureMinPct;
    help.textContent = "Cells show rounded " + (unknown ? "upper estimates of " : "") +
      "failed requests. Select a cell for exact counts. Failure steps use percentage points (pp). " +
      "The count measures budget fit only. It does not predict likelihood.";
    const heading = element("span", "Rate", "al-failure");
    grid.replaceChildren(heading);
    for (const time of times) grid.append(element("span", num(time)));
    controls = cells.map((test, index) => {
      const { band, result: r } = test;
      if (index % times.length === 0) grid.append(element("span", pct(rates[index / times.length])));
      const cell = button("", () => highlight(test, index));
      cell.dataset.band = band;
      if (r.cap) {
        const fraction = r.impact / r.cap;
        const intensity = band === "within" ? 1 - fraction : Math.min(1, (fraction - 1) / 5);
        cell.style.setProperty("--al-shade", 100 * Math.max(0, intensity) + "%");
      }
      cell.dataset.anchor = String(index === anchor);
      cell.title = cellDescription(test) + (index === anchor ? " · Base rate and time" : "");
      cell.setAttribute("aria-label", cell.title);
      cell.append(amountLabel(r.impact));
      grid.append(cell);
      return cell;
    });
    const previous = restore && cells.findIndex(c => c.plan.recoveryMin === restore.recoveryMin &&
      c.plan.failurePct === restore.failurePct);
    if (restore && previous === -1) {
      highlight(evaluateTest(scenario, asOf, restore.recoveryMin, restore.failurePct, overlap.checked), null);
    } else {
      const index = previous ?? anchor;
      highlight(cells[index], index);
    }
  }

  grid.addEventListener("keydown", event => {
    const current = controls.indexOf(event.target);
    if (current < 0 || event.metaKey || event.altKey || event.ctrlKey) return;
    const size = matrixData.times.length;
    const column = current % size;
    const change = {
      ArrowDown: size, ArrowUp: -size, ArrowLeft: column ? -1 : 0,
      ArrowRight: column < size - 1 ? 1 : 0, Home: -column, End: size - column - 1
    }[event.key];
    if (!Number.isFinite(change)) return;
    event.preventDefault();
    const target = controls[current + change];
    if (target) {
      target.focus();
      target.click();
    }
  });
  minutes.select.onchange = rate.select.onchange = () => draw();
  overlap.onchange = () => draw(selected.plan);

  function render(next, result) {
    const key = JSON.stringify(next);
    const same = identity === key;
    if (same && asOf === result.asOf) return;
    if (!same) defaults();
    identity = key;
    scenario = next;
    originalImpact = result.impact;
    asOf = result.asOf;
    const focused = same && controls?.indexOf(document.activeElement);
    draw(same ? selected?.plan : undefined);
    if (focused >= 0 && same && !layout.hidden) controls[selection ?? matrixData.anchor].focus({ preventScroll: true });
  }

  return { render };
}
