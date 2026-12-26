import { evaluateScenario, impactCount } from "./release-model.js";
import { button, details, download, element, num, pct, range, verdicts } from "./review-view.js";

const routes = ["shared", "isolated"];
const labels = { shared: "Shared", isolated: "Isolated" };
const milestones = [1, 5, 10, 25, 50, 100];
const validStage = p => Number.isFinite(p) && p > 0 && p <= 100 && Number(p.toFixed(6)) === p;
const round = x => Number(x.toFixed(6));
const original = s => s.mode === "full" ? 100 : s.rolloutPct;

// The pinned hypothesis holds the observed intersection constant only
// inside its physical bounds. Both the shared union and the upper bound
// with unknown overlap are monotone in the size of the rollout cohort.
function intersection(s, p, overlap) {
  if (overlap === "unknown") return null;
  return Math.min(p, Math.max(s.overlapPct, round(p + s.sharedPct - 100)));
}

function sample(s, mode, p, overlap, target) {
  const isolated = mode === "isolated";
  const x = intersection(s, p, overlap);
  const low = isolated ? p : x === null ? Math.max(p, s.sharedPct) : round(p + s.sharedPct - x);
  const high = isolated || x !== null ? low : Math.min(100, round(p + s.sharedPct));
  const impact = impactCount(s, high, s.recoveryMin);
  const impactMin = impactCount(s, low, s.recoveryMin);
  return { exposureMinPct: low, exposurePct: high, impactMin, impact, fits: target > 0 && impact <= target };
}

function boundary(s, mode, overlap, target) {
  // Zero is a sentinel for no positive stage, never an executable release.
  let low = 0, high = 10001;
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    if (sample(s, mode, middle / 100, overlap, target).fits) low = middle;
    else high = middle;
  }
  return { last: low ? low / 100 : null, next: high <= 10000 ? high / 100 : null };
}

export function planStages(s, asOf, { reserve = 0, overlap = s.overlapPct === null ? "unknown" : "pinned", custom = null } = {}) {
  const base = evaluateScenario(s, asOf);
  if (base.issues.length) throw new Error("Check release inputs before rehearsal.");
  if (base.status === "defer") return null;
  if (!Number.isInteger(reserve) || reserve < 0 || reserve > 95 ||
      !(overlap === "unknown" || overlap === "pinned" && s.overlapPct !== null) ||
      custom !== null && !validStage(custom)) throw new Error("Check stage percentage, reserve and overlap.");
  const target = Number(BigInt(base.cap) * BigInt(100 - reserve) / 100n);
  const limits = Object.fromEntries(routes.map(mode => [mode, boundary(s, mode, overlap, target)]));
  const points = new Set([...milestones, original(s)]);
  if (custom !== null) points.add(custom);
  const stages = [...points].sort((a, b) => a - b).map(rolloutPct => ({
    rolloutPct, shared: sample(s, "shared", rolloutPct, overlap, target),
    isolated: sample(s, "isolated", rolloutPct, overlap, target)
  }));
  return { kind: "aegis-rollout-stages", version: 1, model: base.version, synthetic: s.synthetic, asOf,
    advisoryOnly: true, cap: base.cap, reservePct: reserve, target, overlap, sharedPct: s.sharedPct,
    pinnedPct: overlap === "pinned" ? s.overlapPct : null, recoveryMin: s.recoveryMin,
    limits, stages };
}

// A staged hypothesis is a separate working copy. Never replay or transfer
// observations into a different rollout, isolation strategy or exposure.
export function stageScenario(s, mode, rolloutPct, overlap) {
  if (s.mode === "defer" || !routes.includes(mode) || !validStage(rolloutPct) ||
      !(overlap === "unknown" || overlap === "pinned" && s.overlapPct !== null)) {
    throw new Error("Choose a valid active rollout stage.");
  }
  const copy = structuredClone(s);
  if (mode === s.mode && rolloutPct === s.rolloutPct && (mode === "isolated" ||
      overlap === "pinned" || s.overlapPct === null)) return copy;
  // A 100% rehearsal really is a full launch, even for a smaller source cohort.
  if (rolloutPct === 100 && s.mode === "full") return copy;
  copy.mode = rolloutPct === 100 ? "full" : mode;
  copy.rolloutPct = rolloutPct;
  copy.overlapPct = intersection(s, rolloutPct, overlap);
  copy.evidence = [];
  copy.sources.scope = "Rollout rehearsal · " + pct(rolloutPct) + " traffic · " +
    (copy.mode === "full" ? "full launch" : mode === "isolated" ? "assumed isolation" :
      copy.overlapPct === null ? "unknown overlap" : pct(copy.overlapPct) + " assumed overlap");
  return copy;
}

function box(cls, ...nodes) {
  const host = element("div", null, cls);
  host.append(...nodes);
  return host;
}
function field(label, widget) {
  const node = element("label");
  node.append(typeof label === "string" ? element("span", label) : label, widget);
  return node;
}
function control(tag, id, options) {
  const node = element(tag);
  node.id = "rs" + id;
  if (tag === "select") {
    for (const [value, name] of Object.entries(options)) node.add(new Option(name, value));
  } else Object.assign(node, options);
  return node;
}
function action(label, id, fn, cls) {
  const node = button(label, fn, cls);
  node.id = "rs" + id;
  return node;
}
function metric(title, value) {
  return box("rs-metric", element("small", title), element("strong", value));
}
const amount = row => range(row.impactMin, row.impact);
const displayLimit = limit => limit === null ? "None" : pct(limit);
const caption = (s, p, overlap) => {
  const x = intersection(s, p, overlap);
  if (x === null) return "Unknown overlap · bands show the possible range.";
  return pct(x) + " assumed overlap" + (x === s.overlapPct ? "." : " · adjusted to fit both cohorts.");
};

export function createStages(host, openReview) {
  let source, at, plan, selected, preview, timer;
  const mode = control("select", "Mode", { shared: "Shared service", isolated: "Isolated cohort" });
  const overlap = control("select", "Overlap", { pinned: "Pinned", unknown: "Unknown" });
  const reserve = control("input", "Reserve", { type: "range", min: 0, max: 95, step: 1, value: 0 });
  const reserveText = element("span", "", "rs-value");
  const resetButton = action("Reset", "Reset", resetInputs, "quiet");
  const save = action("Save report", "Export", () => {
    pause();
    download("aegis-rollout-stages.json", { ...plan, selectedPct: selected, route: mode.value,
      assumptions: "Each stage tests a separate fault. Upper estimates must fit the target. Boundaries use 0.01 percentage points. No evidence or approval is included." });
  }, "quiet");
  const controls = box("surface rs-controls", field("Rollout strategy", mode), field("Shared overlap", overlap),
    field(box("between", element("span", "Budget reserve"), reserveText), reserve), box("row", resetButton, save));
  const cursor = control("input", "Cursor", { type: "range", min: 0, step: 1 });
  cursor.setAttribute("aria-label", "Rollout stage");
  const playback = element("small");
  playback.setAttribute("role", "status");
  function showStop() {
    pause();
    playback.textContent = "Playback stopped at " + pct(selected) + ". This stage exceeds the target or has no allocation.";
  }
  const play = action("Play", "Play", () => {
    if (timer) return pause();
    const index = Number(cursor.value);
    const start = index === plan.stages.length - 1 || !plan.stages[index][mode.value].fits ? 0 : index;
    select(start);
    if (!plan.stages[start][mode.value].fits) return showStop();
    play.textContent = "Pause";
    timer = setInterval(() => {
      const next = Number(cursor.value) + 1;
      select(next);
      if (!plan.stages[next][mode.value].fits) showStop();
      else if (next === plan.stages.length - 1) pause();
    }, 1050);
  });
  const last = action("Last fit", "Last", () => inspect(plan.limits[mode.value].last));
  const next = action("First breach", "Next", () => inspect(plan.limits[mode.value].next));
  const plot = box("rs-plot");
  const peakLabel = element("small");
  const legend = box("rs-legend", element("span", "Shared", "rs-shared"), element("span", "Isolated", "rs-isolated"),
    element("span", "Target", "rs-target"));
  const numbers = box("rs-limits");
  const custom = control("input", "Custom", { type: "number", min: 0.000001, max: 100, step: "any", required: true });
  const add = action("Test stage", "Test", () => {
    if (!validStage(custom.valueAsNumber)) {
      custom.setCustomValidity("Enter a positive percentage up to 100 with at most six decimal places.");
      custom.reportValidity();
      return;
    }
    inspect(custom.valueAsNumber);
  });
  custom.oninput = () => { pause(); custom.setCustomValidity(""); };
  custom.onkeydown = e => { if (e.key === "Enter") add.click(); };
  const chart = box("surface rs-chart", box("between", element("h2", "Failures by rollout stage"), legend),
    box("between rs-axis", element("small", "Cohort"), peakLabel), plot,
    box("rs-player", play, cursor, last, next),
    playback);
  const status = box("rs-reading");
  status.setAttribute("aria-live", "polite");
  const review = action(document.body.hasAttribute("data-portable") ? "Export stage for review" : "Review this stage ↗", "Review", () => { pause(); openReview(structuredClone(preview)); }, "primary");
  const detailsPanel = box("surface rs-card", status,
    box("rs-edit", field("Custom stage (%)", custom), add), review);
  const tableHint = element("p");
  const tryIsolation = action("Try isolation →", "Isolate", () => {
    mode.value = "isolated";
    inspect(selected);
    mode.focus({ preventScroll: true });
  }, "quiet");
  const handoff = box("rs-note", tableHint, tryIsolation);
  const info = details("How the boundaries work",
    element("p", "The maximum and first breach use 0.01 percentage point increments. None means no positive stage on this grid fits. Custom stages can be finer. A positive budget must remain after the reserve, rounded down to whole failures."),
    element("p", "Shared exposure is rollout plus shared traffic minus overlap. The pinned assumption keeps the recorded overlap wherever possible and adjusts it to fit the two cohorts and their union. Unknown overlap uses the full feasible range. The upper bound determines fit."),
    element("p", "Isolation assumes only the chosen cohort is exposed. A changed stage or strategy needs new scoped observations. A full rollout exposes everyone. The review uses the original policy limit. The reserve is a rehearsal goal only."),
    element("p", "Save report exports an unsigned comparison with timestamps, counts, percentages and recovery time. It omits names, identifiers and observations. Recheck before sharing."));
  const panel = box("rs-panel", controls, numbers, box("rs-layout", chart, detailsPanel), handoff, info);
  const empty = box("surface rs-empty", element("h2", "Release deferred"),
    element("p", "Choose an active release to rehearse rollout stages.", "sub"));
  host.replaceChildren(panel, empty);
  function pause() {
    clearInterval(timer);
    timer = null;
    play.textContent = "Play";
  }
  function reset() { pause(); source = null; }
  function resetInputs() {
    pause();
    mode.value = source.mode === "shared" ? "shared" : "isolated";
    overlap.options[0].disabled = source.overlapPct === null;
    overlap.value = source.overlapPct === null ? "unknown" : "pinned";
    overlap.disabled = source.overlapPct === null;
    reserve.value = 0;
    custom.setCustomValidity("");
    inspect(original(source));
  }
  cursor.oninput = () => { pause(); select(Number(cursor.value)); };
  reserve.oninput = mode.onchange = overlap.onchange = () => inspect(selected);
  function inspect(p) {
    pause();
    plan = planStages(source, at, { reserve: +reserve.value, overlap: overlap.value, custom: p });
    reserveText.textContent = pct(plan.reservePct);
    numbers.replaceChildren(metric("Release limit", num(plan.cap)), metric("Target after reserve", num(plan.target)),
      metric("Shared maximum", displayLimit(plan.limits.shared.last)), metric("Isolated maximum", displayLimit(plan.limits.isolated.last)));
    const peak = Math.max(1, ...plan.stages.map(item => item.shared.impact));
    peakLabel.textContent = labels[mode.value] + " upper estimate · 0 to " + num(peak);
    cursor.max = plan.stages.length - 1;
    const rows = plan.stages.map((stage, i) => {
      const row = button("", () => { pause(); select(i); }, "rs-track");
      row.setAttribute("aria-label", pct(stage.rolloutPct) + " rollout · Shared " + amount(stage.shared) +
        " · Isolated " + amount(stage.isolated) + " modeled failures");
      const bars = box("rs-bars");
      bars.setAttribute("aria-hidden", "true");
      for (const key of routes) {
        const data = stage[key];
        const bar = element("i", "", "rs-" + key);
        bar.style.width = 100 * data.impact / peak + "%";
        const solid = element("b");
        solid.style.width = 100 * data.impactMin / Math.max(1, data.impact) + "%";
        bar.append(solid);
        bars.append(bar);
      }
      if (plan.target <= peak) {
        const tick = element("span");
        tick.style.left = 100 * plan.target / peak + "%";
        bars.append(tick);
      }
      const value = stage[mode.value];
      row.append(element("span", pct(stage.rolloutPct)), bars, element("strong", num(value.impact), value.fits ? "rs-fit" : "rs-over"));
      return row;
    });
    plot.replaceChildren(...rows);
    select(plan.stages.findIndex(row => row.rolloutPct === p));
  }
  function select(i) {
    const row = plan.stages[i];
    selected = row.rolloutPct;
    playback.textContent = "Playback stops at the first tested breach. Each bar represents a separate fault.";
    cursor.value = i;
    cursor.setAttribute("aria-valuetext", pct(selected) + " of traffic");
    for (const [index, el] of Array.from(plot.children).entries()) el.setAttribute("aria-pressed", String(index === i));
    const route = mode.value, data = row[route];
    const limits = plan.limits[route];
    last.disabled = limits.last === null || selected === limits.last;
    next.disabled = limits.next === null || selected === limits.next;
    custom.value = selected;
    custom.setCustomValidity("");
    preview = stageScenario(source, route, selected, overlap.value);
    const result = evaluateScenario(preview, at);
    const difference = plan.target - data.impact;
    const headline = !plan.target ? "No budget left" : data.fits ? difference ? "Within target" : "At target" :
      data.impact <= plan.cap ? "Reserve used" : "Over release limit";
    detailsPanel.dataset.fit = data.fits ? "yes" : "no";
    const note = !plan.target ? "A stage needs a positive budget after the reserve." :
      num(Math.abs(difference)) + (difference < 0 ? " over target" : " remaining to target") +
      " · " + pct(data.exposurePct) + " exposed at most";
    status.replaceChildren(element("span", labels[route] + " · " + pct(selected) + " rollout", "eyebrow"),
      element("h2", headline), element("strong", amount(data), "rs-impact"),
      element("small", "Modeled failures · " + num(plan.recoveryMin) + " min recovery"),
      element("p", note, "rs-difference"),
      box("rs-pair", metric("Shared", amount(row.shared)), metric("Isolated", amount(row.isolated))),
      element("small", pct(plan.sharedPct) + " shared traffic · " + caption(source, selected, overlap.value)));
    tryIsolation.hidden = route !== "shared" || row.shared.fits || !row.isolated.fits;
    tableHint.textContent = "Stage review · " + verdicts[result.status] + ". " +
      (preview.evidence.length < source.evidence.length ? "Changed scope excludes original observations. " : "") +
      (result.reasons[0] ?? "Confirm conditions with the release owner.") +
      (tryIsolation.hidden ? " No rollout is executed." : " Isolation would fit the target.");
  }
  return {
    render(s, result) {
      const changed = !source || ["service", "build", "environment", "mode", "rolloutPct", "sharedPct", "overlapPct", "recoveryMin"]
        .some(key => s[key] !== source[key]);
      source = s;
      at = result.asOf;
      empty.hidden = s.mode !== "defer";
      panel.hidden = !empty.hidden;
      if (panel.hidden) { pause(); return; }
      if (changed || !plan) resetInputs();
      else inspect(selected);
    },
    pause, reset
  };
}
