import { evaluateScenario, timestamp } from "./release-model.js";
import { button, details, download, element, num, now, table, verdicts } from "./review-view.js";

const MINUTE = 60_000;
const SAMPLE = 500;
const MAX_BYTES = 256_000;
const STALE_AFTER = 3 * MINUTE;
const profiles = { regression: "Regression", healthy: "Healthy", noisy: "Noisy samples" };
const labels = { stop: "Stop rollout", hold: "Pause and inspect", clear: "Within guardrails" };
const scope = s => ({
  service: s.service, build: s.build, environment: s.environment, mode: s.mode,
  rolloutPct: s.rolloutPct, policyVersion: s.policy.version, synthetic: s.synthetic
});
const fields = (row, keys) => row && typeof row === "object" && !Array.isArray(row) &&
  Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key));
const minute = index => "T+" + (index + 1) + " min";
const rate = value => value === null ? "—" : num(+value.toFixed(4)) + "%";
const stamp = value => new Date(value).toISOString().slice(0, 16).replace("T", " ") + " UTC";

// A fixed traffic ramp makes playback reproducible across exercise releases.
// These paired samples are independent of the conditional fault model.
export function canaryTrace(s, asOf, profile = "regression") {
  if (!s.synthetic || typeof profile !== "string" || !Object.hasOwn(profiles, profile) || !timestamp(asOf)) {
    throw new Error("Choose a synthetic release, valid exercise and evaluation time.");
  }
  const counts = [3, 4, 3, 5, 8, 11, 7, 9, 21, 24, 18, 22, 16, 20, 18, 19];
  if (profile === "regression") counts.splice(8, 8, 165, 220, 315, 292, 458, 608, 553, 413);
  const end = Math.floor(Date.parse(asOf) / MINUTE) * MINUTE;
  return {
    kind: "aegis-canary", version: 1, ...scope(s),
    buckets: counts.map((count, i) => {
      const low = profile === "noisy" && [5, 9, 15].includes(i);
      return {
        end: new Date(end - (counts.length - i - 1) * MINUTE).toISOString(),
        canaryRequests: low ? 80 : i < 4 ? 2000 : i < 8 ? 5000 : 10000,
        canaryFailures: low ? 3 : count,
        controlRequests: 10000, controlFailures: [18, 21, 16, 23, 17][i % 5], fatal: false
      };
    })
  };
}

const bucketKeys = ["end", "canaryRequests", "canaryFailures", "controlRequests", "controlFailures", "fatal"];
function validate(trace, scenario, asOf) {
  const expected = scope(scenario);
  if (!fields(trace, ["kind", "version", ...Object.keys(expected), "buckets"]) ||
      trace.kind !== "aegis-canary" || trace.version !== 1) throw new Error("Expected a version 1 Aegis canary file.");
  if (Object.keys(expected).some(key => trace[key] !== expected[key])) {
    throw new Error("Select the matching release, rollout, environment, policy and exercise type.");
  }
  if (!Array.isArray(trace.buckets) || !trace.buckets.length || trace.buckets.length > 120) {
    throw new Error("Supply between 1 and 120 consecutive one-minute buckets.");
  }
  let previous;
  for (const [i, row] of trace.buckets.entries()) {
    const issue = message => { throw new Error("Minute " + (i + 1) + ". " + message); };
    if (!fields(row, bucketKeys) || typeof row.fatal !== "boolean") issue("Check the bucket fields and fatal flag.");
    if (!timestamp(row.end) || Date.parse(row.end) > Date.parse(asOf)) issue("Use a completed timestamp with a timezone.");
    const time = Date.parse(row.end);
    if (previous !== undefined && time - previous !== MINUTE) issue("One-minute buckets must be consecutive.");
    previous = time;
    for (const arm of ["canary", "control"]) {
      const n = row[arm + "Requests"], f = row[arm + "Failures"];
      if (!Number.isSafeInteger(n) || n < 0 || n > 1e9 || !Number.isSafeInteger(f) || f < 0 || f > n) {
        issue("Use whole " + arm + " request and failure counts, with at most one billion requests.");
      }
    }
  }
}

export async function readCanary(file) {
  if (!file || file.size > MAX_BYTES) throw new Error("Choose a JSON file no larger than 256 KB.");
  try {
    const source = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    const parsed = JSON.parse(source);
    // JSON.parse silently discards earlier values for duplicate properties.
    // Reject them even when the same name uses different escape sequences.
    const stack = [];
    for (const [token, key, colon] of source.matchAll(/("(?:[^"\\]|\\.)*")\s*(:?)|[{}]/g)) {
      if (token === "{") stack.push(new Set());
      else if (token === "}") stack.pop();
      else if (colon) {
        const name = JSON.parse(key);
        if (stack.at(-1).has(name)) throw new Error();
        stack.at(-1).add(name);
      }
    }
    return parsed;
  } catch {
    throw new Error("Provide a UTF-8 JSON file with unique field names.");
  }
}

// Count arithmetic decides threshold crossings. Rounded labels never decide.
function excess(row, bps) {
  const n = BigInt(row.canaryRequests), m = BigInt(row.controlRequests);
  return (BigInt(row.canaryFailures) * m - BigInt(row.controlFailures) * n) * 10000n >= BigInt(bps) * n * m;
}

export function inspectCanary(trace, scenario, asOf, { limitBps = 100, consecutive = 2 } = {}) {
  if (!Number.isInteger(limitBps) || limitBps < 25 || limitBps > 300 ||
      !Number.isInteger(consecutive) || consecutive < 1 || consecutive > 3) throw new Error("Invalid comparison thresholds.");
  const result = evaluateScenario(scenario, asOf);
  if (result.issues.length) throw new Error("Choose valid release inputs before monitoring.");
  validate(trace, scenario, asOf);
  const last = trace.buckets.at(-1);
  const stale = Date.parse(asOf) - Date.parse(last.end) > STALE_AFTER;
  let failed = 0, run = 0, missing = false, stop = null;
  const frames = trace.buckets.map((row, index) => {
    const { canaryRequests: n, controlRequests: m, canaryFailures: f, controlFailures: g } = row;
    const sampled = n >= SAMPLE && m >= SAMPLE;
    const canary = n ? 100 * f / n : null, control = m ? 100 * g / m : null;
    const over = sampled && excess(row, limitBps);
    run = over ? run + 1 : 0;
    failed += f;
    if (!n || !m) missing = true;
    const triggers = [];
    if (row.fatal) triggers.push("A fatal event was reported.");
    if (failed >= result.cap) triggers.push("Canary failures reached the release limit.");
    if (n >= SAMPLE && f * 100 >= n * 5) triggers.push("The canary failure rate reached 5%.");
    if (run >= consecutive) triggers.push("The excess failure rate reached the threshold for " + consecutive +
      (consecutive === 1 ? " minute." : " consecutive minutes."));
    if (!stop && triggers.length) stop = { index, end: row.end, failed, triggers };
    const holds = [];
    if (!sampled) holds.push("Collect at least 500 requests in each group per minute.");
    if (missing) holds.push("A group had no samples. Check for missing traffic or telemetry.");
    if (m >= SAMPLE && g * 100 >= m * 5) holds.push("The control failure rate reached 5%. Investigate the baseline.");
    if (over && run < consecutive) holds.push("Check whether the excess persists in the next minute.");
    if (stale) holds.push("The latest sample is over three minutes old. Refresh telemetry.");
    const signal = stop ? "stop" : holds.length ? "hold" : "clear";
    return {
      end: row.end, canary, control, failed, run, sampled, signal, triggers, holds,
      delta: n && m ? canary - control : null
    };
  });
  return {
    asOf, synthetic: trace.synthetic, releaseStatus: result.status, cap: result.cap, stale,
    limitBps, consecutive, frames, stop, afterStop: stop ? failed - stop.failed : null
  };
}

function box(name, ...items) {
  const node = element("div", null, name);
  node.append(...items);
  return node;
}

function field(text, control, value) {
  const node = element("label");
  const title = box("between", element("span", text));
  if (value) title.append(value);
  node.append(title, control);
  return node;
}

function select(id, options) {
  const node = element("select");
  node.id = id;
  for (const [value, text] of Object.entries(options)) node.add(new Option(text, value));
  return node;
}

function range(id, min, max, value, step = 1) {
  return Object.assign(element("input"), { id, type: "range", min, max, value, step });
}

function svg(type, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", type);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text != null) node.textContent = text;
  return node;
}

function drawChart(plot, report, cursor) {
  const { frames, stop, limitBps } = report;
  const width = plot.clientWidth;
  if (!width) return;
  const height = 260, left = 48, right = width - 16, top = 36, bottom = height - 30;
  const limits = frames.map(f => f.control === null ? null : Math.min(100, f.control + limitBps / 100));
  const peak = Math.min(100, Math.ceil(Math.max(...frames.map(f => f.canary), ...limits, 1) * 1.1 * 2) / 2);
  const x = i => frames.length === 1 ? (left + right) / 2 : left + i * (right - left) / (frames.length - 1);
  const y = v => bottom - v * (bottom - top) / peak;
  const chart = svg("svg", { width, height, role: "img",
    "aria-label": "Canary and control failure rates by minute. " +
      (stop ? "First stop at " + minute(stop.index) + "." : "No stop in this trace.") });
  function line(x1, y1, x2, y2, stroke, dash = "none") {
    chart.append(svg("line", { x1, y1, x2, y2, stroke, "stroke-dasharray": dash }));
  }
  const colorAt = stop ? (frames.length === 1 ? 0 : stop.index / (frames.length - 1)) : 1;
  const stroke = svg("linearGradient", { id: "cmStroke", gradientUnits: "userSpaceOnUse",
    x1: left, x2: right, y1: 0, y2: 0 });
  const fill = svg("linearGradient", { id: "cmFill", x1: 0, x2: 0, y1: 0, y2: 1 });
  for (const [offset, opacity] of [[0, .36], [1, .02]]) {
    fill.append(svg("stop", { offset, "stop-color": stop ? "#ffac78" : "#77e7c2", "stop-opacity": opacity }));
  }
  stroke.append(svg("stop", { offset: colorAt, "stop-color": "#77edc0" }),
    svg("stop", { offset: colorAt, "stop-color": "#ffac78" }));
  chart.append(fill, stroke);
  if (stop) chart.append(svg("rect", { x: x(stop.index), y: top, width: right - x(stop.index),
    height: bottom - top, fill: "#ff9779", opacity: .075 }));
  for (let i = 0; i <= 4; i++) {
    const v = peak * i / 4;
    line(left, y(v), right, y(v), "#233748");
    chart.append(svg("text", { x: left - 7, y: y(v) + 4, "text-anchor": "end" }, rate(v)));
  }
  let divisions = Math.max(1, Math.min(frames.length - 1, Math.floor((right - left) / 58)));
  while (divisions > 3 && (frames.length - 1) % divisions) divisions--;
  for (let i = 0; i <= divisions; i++) {
    const index = Math.round((frames.length - 1) * i / divisions);
    line(x(index), top, x(index), bottom, "#1e3042");
    chart.append(svg("text", { x: x(index), y: height - 10, "text-anchor": "middle" }, index + 1 + "m"));
    if (frames.length === 1) break;
  }
  // Missing observations split a line so that gaps never appear as zeroes.
  function series(values, color, dash, shade) {
    let points = [];
    function segment() {
      if (!points.length) return;
      const path = "M" + points.join(" L");
      if (shade) chart.append(svg("path", { d: path + " V" + bottom + " H" + points[0][0] + " Z", fill: "url(#cmFill)" }));
      chart.append(svg("path", { d: path, stroke: color, "stroke-dasharray": dash, "stroke-width": shade ? 2.7 : 1.8,
        fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" }));
      if (points.length === 1) chart.append(svg("circle", { cx: points[0][0], cy: points[0][1], r: 3, fill: color }));
      points = [];
    }
    values.forEach((value, i) => value === null ? segment() : points.push([x(i), y(value)]));
    segment();
  }
  series(frames.map(frame => frame.canary), "url(#cmStroke)", "none", true);
  series(frames.map(frame => frame.control), "#72d5ff", "5 4");
  series(limits, "#c3b3ff", "2 5");
  if (stop) {
    const at = x(stop.index);
    const tag = Math.min(right - 45, Math.max(left + 36, at));
    line(at, top - 3, at, bottom, "#ffac78", "5 4");
    chart.append(svg("rect", { x: tag - 41, y: 8, rx: 5, width: 82, height: 21, fill: "#4a3022" }),
      svg("text", { x: tag, y: 22, "text-anchor": "middle", class: "cm-alert" }, "STOP · " + (stop.index + 1) + "m"));
  }
  const row = frames[cursor];
  line(x(cursor), top, x(cursor), bottom, "#eef7ff");
  for (const [v, fill] of [[row.control, "#72d5ff"], [row.canary, row.signal === "stop" ? "#ffac78" : "#77edc0"]]) {
    if (v !== null) chart.append(svg("circle", { cx: x(cursor), cy: y(v), r: 5, fill, stroke: "#0c1824", "stroke-width": 2 }));
  }
  plot.replaceChildren(chart);
}

function summary(report) {
  const { frames, stop, afterStop, stale, asOf, cap, synthetic, releaseStatus, limitBps, consecutive } = report;
  return {
    kind: "aegis-canary-report", version: 1, advisoryOnly: true, synthetic, asOf, releaseStatus,
    start: new Date(Date.parse(frames[0].end) - MINUTE).toISOString(), end: frames.at(-1).end,
    guardrails: { limitBps, consecutive, minSamples: SAMPLE, absolutePct: 5, maxAgeMinutes: 3, failureLimit: cap },
    stale, minutes: frames.length, lastSignal: frames.at(-1).signal, firstStop: stop && {
      minute: stop.index + 1, end: stop.end, triggers: stop.triggers, sampledFailures: stop.failed
    },
    sampledFailures: frames.at(-1).failed, sampledFailuresAfterStop: afterStop,
    insufficientMinutes: frames.filter(frame => !frame.sampled).length,
    finalHolds: frames.at(-1).holds
  };
}

export function createCanary(host) {
  const portable = document.body.hasAttribute("data-portable");
  let scenario, result, trace, report, position, timer, generation = 0, imported = false;
  const profile = select("cmProfile", profiles);
  const limit = range("cmLimit", 25, 300, 100, 25);
  const tolerance = element("span", "", "cm-value");
  limit.setAttribute("aria-label", "Excess threshold in percentage points");
  const confirm = select("cmConfirm", { 1: "1 minute", 2: "2 minutes", 3: "3 minutes" });
  confirm.value = "2";
  const save = button("Save report", () => {
    renderTrace(false);
    if (report) download("aegis-canary-report.json", summary(report));
  });
  save.id = "cmExport";
  const choose = field("Exercise", profile);
  const tools = box("row cm-tools");
  const controls = box("surface cm-controls", choose, field("Excess threshold", limit, tolerance),
    field("Confirm over", confirm), tools);
  const issue = element("p", "", "cm-issue");
  issue.setAttribute("role", "alert");
  const empty = box("surface cm-empty", element("h2", "Load a canary trace"),
    element("p", "Choose paired one-minute canary and control counts for this service, build and rollout.", "sub"));
  const tag = element("span", "", "eyebrow cm-context");
  const clock = element("span", "", "cm-clock");
  const cursor = range("cmCursor", 0, 15, 15);
  cursor.setAttribute("aria-label", "Canary replay minute");
  const play = button("Play", toggle, "primary");
  play.id = "cmPlay";
  const first = button("First stop", () => seek(report.stop.index));
  first.id = "cmFirst";
  const step = button("Step", () => seek(position + 1));
  const player = box("cm-player", play, button("Start", () => seek(0)), step, cursor, first);
  const plot = box("cm-plot");
  const legend = box("cm-legend", element("span", "Canary", "cm-candidate"),
    element("span", "Control", "cm-control"), element("span", "Control + threshold", "cm-threshold"));
  const chart = box("surface cm-chart", box("title-row", element("h2", "Failure rate by minute"), clock), legend, plot, player);
  const alert = element("h2");
  const message = element("p", "", "cm-message");
  const numbers = box("cm-numbers");
  const note = element("p", "", "cm-review");
  const verdict = box("surface cm-verdict", tag, alert, message, numbers, note);
  const stats = box("surface cm-stats");
  const history = box("cm-history");
  const log = details("Inspect all one-minute samples", history);
  const dashboard = box("cm-dashboard", box("cm-top", chart, verdict), stats, log);
  const how = details("Guardrails and calculation notes",
    element("p", "Compare the failure rates of two groups in the same minute. The excess threshold is in percentage points. Each group needs 500 requests. Sparse data resets the consecutive count. A missing group or stale trace blocks a clear result."),
    element("p", "A fatal event, reaching the cumulative canary failure limit, a sampled canary rate of 5% or the configured run of excess failures triggers a stop. The first stop stays in effect for the rest of the replay. Controls are for this exercise only."),
    element("p", "The chart shows the entire trace. Its cursor shows what was known at a minute, with the latest trace freshness checked separately. The count after the first stop includes every later canary failure. It cannot establish how many an earlier rollback would have prevented."),
    element("p", "Synthetic trials use 2,000, 5,000 and 10,000 canary requests per minute against 10,000 controls. These samples are independent of modeled rollout exposure. Compare observed counts with the release limit as a reference, never as new evidence or a revised budget."),
    element("p", "Reports contain times, aggregate counts, thresholds and decisions. They omit service names, owners, builds and raw samples. No control sends rollout commands or changes release eligibility."));
  host.replaceChildren(controls, issue, empty, dashboard, how);
  if (!portable) {
    const picker = element("input");
    picker.id = "cmImport";
    picker.type = "file";
    picker.accept = "application/json,.json";
    picker.hidden = true;
    picker.onchange = async () => {
      const file = picker.files[0];
      if (!file) return;
      picker.value = "";
      const ticket = ++generation;
      pause();
      try {
        const candidate = await readCanary(file);
        if (ticket !== generation) return;
        inspectCanary(candidate, scenario, now());
        trace = candidate;
        imported = true;
        renderTrace(true);
      } catch (error) {
        if (ticket !== generation) return;
        clearImported();
        if (scenario.synthetic) {
          profile.add(new Option("No trace loaded", "empty"));
          profile.value = "empty";
          profile.selectedOptions[0].disabled = true;
        }
        renderTrace(true);
        issue.textContent = error.message;
      }
    };
    tools.append(picker, button("Load trace", () => picker.click(), "quiet"));
    const description = details("Local trace format",
      element("p", "Use Load trace for a UTF-8 JSON file up to 256 KB. Start with the selected scope below and provide 1 to 120 consecutive one-minute buckets. Use actual measurements in operational releases. Fill both groups with non-negative integer request and failure counts. Send a zero request count for missing samples. Set fatal to true for an immediate stop."),
      element("pre", "", "cm-template"),
      element("p", "Times, service names and builds can be sensitive. The input stays in this tab. Changing release scope or loading a new portfolio clears it."));
    host.append(description);
  }
  tools.append(save);


  function pause() {
    clearInterval(timer);
    timer = undefined;
    play.textContent = "Play";
  }

  function toggle() {
    if (timer !== undefined) return pause();
    if (!report) return;
    if (position === report.frames.length - 1) show(0);
    play.textContent = "Pause";
    timer = setInterval(() => {
      if (host.hidden || document.hidden || !report) return pause();
      show(position + 1);
      if (position === report.frames.length - 1) pause();
    }, 750);
  }

  function show(index) {
    position = Math.max(0, Math.min(index, report.frames.length - 1));
    const frame = report.frames[position], raw = trace.buckets[position];
    cursor.value = String(position);
    cursor.setAttribute("aria-valuetext", minute(position) + " · " + labels[frame.signal]);
    clock.textContent = (position + 1) + " / " + report.frames.length + " min";
    step.disabled = position === report.frames.length - 1;
    verdict.dataset.signal = frame.signal;
    tag.textContent = (imported ? "Local trace" : "Exercise") + " · " + stamp(frame.end);
    alert.textContent = labels[frame.signal];
    const stop = report.stop;
    const alerts = frame.signal === "stop" ? ["First stop at " + minute(stop.index) + ".", ...stop.triggers,
      ...frame.triggers.filter(reason => !stop.triggers.includes(reason)), ...frame.holds] : frame.holds;
    message.textContent = alerts.join(" ") || "No alert in this minute. Continue to monitor both groups.";
    const delta = frame.delta === null ? "—" : (frame.delta > 0 ? "+" : "") + num(+frame.delta.toFixed(4)) + " pp";
    const values = [
      ["Canary rate", rate(frame.canary), num(raw.canaryFailures) + " / " + num(raw.canaryRequests)],
      ["Control rate", rate(frame.control), num(raw.controlFailures) + " / " + num(raw.controlRequests)],
      ["Difference", delta, frame.sampled ? "Enough samples" : "Low sample"],
      ["Failures to date", num(frame.failed), num(report.cap) + " limit"]
    ];
    numbers.replaceChildren(...values.map(([label, value, detail]) =>
      box("cm-metric", element("small", label), element("strong", value), element("small", detail))));
    note.textContent = "Release review · " + verdicts[report.releaseStatus] + ". Telemetry cannot grant approval.";
    drawChart(plot, report, position);
  }

  function seek(index) {
    pause();
    show(index);
  }

  function checked() {
    try {
      report = inspectCanary(trace, scenario, now(), { limitBps: +limit.value, consecutive: +confirm.value });
      return true;
    } catch (error) {
      pause();
      report = null;
      issue.textContent = error.message;
      dashboard.hidden = true;
      empty.hidden = false;
      save.disabled = true;
      return false;
    }
  }

  function showLog() {
    history.replaceChildren(table(["Minute", "Bucket end", "Canary failures / total", "Control failures / total", "Signal"],
      report.frames.map((frame, i) => {
        const row = trace.buckets[i];
        const jump = button(minute(i), () => {
          seek(i);
          cursor.focus({ preventScroll: true });
          plot.scrollIntoView({ block: "center" });
        }, "link");
        return [jump, stamp(frame.end),
          num(row.canaryFailures) + " / " + num(row.canaryRequests),
          num(row.controlFailures) + " / " + num(row.controlRequests),
          [labels[frame.signal], ...frame.triggers, ...frame.holds].join(" ")];
      })));
  }

  function renderTrace(restart) {
    if (restart) pause();
    choose.hidden = !scenario.synthetic;
    issue.textContent = "";
    tolerance.textContent = num(+limit.value / 100) + " pp";
    limit.setAttribute("aria-valuetext", num(+limit.value / 100) + " percentage points");
    dashboard.hidden = !trace;
    empty.hidden = Boolean(trace);
    save.disabled = !trace;
    if (!trace) { report = null; return; }
    if (!checked()) return;
    const { frames, stop, afterStop, stale } = report;
    legend.querySelector(".cm-candidate").classList.toggle("cm-split", Boolean(stop));
    if (stale) issue.textContent = "The trace is over three minutes old. Check the latest counts before making a decision.";
    if (imported && scenario.synthetic && profile.value !== "local") {
      profile.querySelector('[value="empty"]')?.remove();
      profile.add(new Option("Imported exercise", "local"));
      profile.value = "local";
    }
    cursor.max = frames.length - 1;
    play.disabled = frames.length === 1;
    first.disabled = !stop;
    const metrics = [
      ["First stop", stop ? minute(stop.index) : "None", "Across the full trace"],
      ["At first stop", stop ? num(stop.failed) : "—", "Canary failures"],
      ["After first stop", stop ? num(afterStop) : "—", "Later failures in the trace"],
      ["Full trace", num(frames.at(-1).failed), "Canary failures in " + frames.length + " min"]
    ];
    stats.replaceChildren(...metrics.map(([label, value, explanation]) =>
      box("cm-metric", element("small", label), element("strong", value), element("small", explanation))));
    if (log.open) showLog();
    show(restart ? frames.length - 1 : position);
  }

  function clearImported() {
    generation++;
    imported = false;
    profile.querySelector('[value="local"],[value="empty"]')?.remove();
    trace = null;
  }
  function reset() {
    pause();
    clearImported();
    profile.value = "regression";
    limit.value = "100";
    confirm.value = "2";
    position = 0;
    report = scenario = result = null;
    log.open = false;
    history.replaceChildren();
    dashboard.hidden = true;
  }
  function render(next, evaluation) {
    const changed = !scenario || JSON.stringify(scope(scenario)) !== JSON.stringify(scope(next));
    if (changed) reset();
    scenario = next;
    result = evaluation;
    if (!imported && scenario.synthetic && profile.value !== "empty") {
      trace = canaryTrace(scenario, result.asOf, profile.value);
    }
    const template = host.querySelector(".cm-template");
    if (template) {
      template.textContent = JSON.stringify({ kind: "aegis-canary", version: 1, ...scope(scenario), buckets: [{
        end: "YYYY-MM-DDTHH:mm:00Z", canaryRequests: 0, canaryFailures: 0, controlRequests: 0, controlFailures: 0, fatal: false
      }] }, null, 2);
    }
    renderTrace(changed || !report);
  }
  profile.onchange = () => {
    clearImported();
    trace = canaryTrace(scenario, now(), profile.value);
    renderTrace(true);
  };
  limit.oninput = confirm.onchange = () => { pause(); renderTrace(false); };
  cursor.oninput = () => seek(+cursor.value);
  plot.onclick = event => {
    const rect = plot.getBoundingClientRect();
    seek(Math.round((event.clientX - rect.left - 48) / (rect.width - 64) * (report.frames.length - 1)));
  };
  log.ontoggle = () => { if (log.open && report) showLog(); };
  new ResizeObserver(() => { if (report && !host.hidden) drawChart(plot, report, position); }).observe(plot);
  return { render, pause, reset };
}
