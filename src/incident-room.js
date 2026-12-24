import { impactCount } from "./release-model.js";
import { MAX_RELEASES, releaseLabel } from "./fleet-model.js";
import { button, details, element, num, range, table } from "./review-view.js";

const SCALE = 1_000_000;
const ticks = t => Math.round(t * SCALE);
const minutes = t => t / SCALE;
const bitIndex = bit => 31 - Math.clz32(bit);
const estimate = (job, stop) => impactCount(job.scenario, job.result.exposurePct, minutes(stop));
const withinLimit = (job, impact) => job.result.cap > 0 && impact <= job.result.cap;

function services(plan, proposed) {
  if (!Array.isArray(plan?.rows) || !plan.rows.length || plan.rows.length > MAX_RELEASES) {
    throw new RangeError("Select a valid release portfolio.");
  }
  return plan.rows.map((row, index) => {
    const scenario = proposed ? row.proposed : row.scenario;
    const result = proposed ? row.projected : row.result;
    // Same execution assumption as Rollout replay. The shared clock replaces
    // each original detection and decision delay.
    const duration = Math.max(1, Math.round(ticks(scenario.recoveryMin) / 5));
    const paths = new Set(result.dependencies.filter(e => e.active && e.required && e.fallbackPct < 100)
      .map(e => e.to));
    return { index, scenario, result, duration, paths };
  }).filter(job => job.result.status !== "defer");
}

export function incidentDependencies(plan, proposed = false) {
  const counts = new Map();
  for (const { paths } of services(plan, proposed)) {
    for (const name of paths) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count > 1).map(([name, count]) => ({ name, count }));
}

// All jobs are ready at detection. With nonnegative failure rates there is
// always an optimum with no idle gaps inside each team's sequence. First
// optimize every possible one-team subset, trying each job in last place.
// The completion time of the last job depends only on the subset.
function dispatch(jobs, teams, detection, objective) {
  const n = jobs.length;
  const original = jobs.map((_, i) => i);
  if (teams === n) return original.map(i => [i]);
  const size = 1 << n;
  const slots = new Uint8Array(size);
  const duration = new Float64Array(size);
  const work = Array(size);
  work[0] = { impact: 0, misses: 0 };
  function better(impact, misses, best) {
    if (!best) return true;
    const delta = impact - best.impact;
    const lost = misses - best.misses;
    return (objective === "limits" ? lost || delta : delta || lost) < 0;
  }

  for (let set = 1; set < size; set++) {
    const bit = set & -set;
    slots[set] = slots[set ^ bit] + 1;
    duration[set] = duration[set ^ bit] + jobs[bitIndex(bit)].duration;
    const stop = detection + duration[set];
    // Prefer the higher index for last place to keep input order on ties.
    for (let seq = set; seq; ) {
      const i = bitIndex(seq);
      seq ^= 1 << i;
      const rest = work[set ^ (1 << i)];
      const loss = estimate(jobs[i], stop);
      const impact = loss + rest.impact;
      const misses = Number(!withinLimit(jobs[i], loss)) + rest.misses;
      if (better(impact, misses, work[set])) work[set] = { impact, misses, last: i };
    }
  }

  // Partition into nonempty teams. Assign the lowest remaining bit to the
  // next team so team permutations aren't searched. At n=12, O(k * 3^n)
  // is bounded. Reconstruct only the winning queues.
  const memo = Array.from({ length: teams + 1 }, () => Array(size));
  function solve(set, count) {
    if (count === 1) return work[set];
    if (memo[count][set]) return memo[count][set];
    const first = set & -set;
    let best;
    for (let other = set ^ first; other; other = (other - 1) & (set ^ first)) {
      if (slots[other] < count - 1) continue;
      const group = set ^ other;
      const tail = solve(other, count - 1);
      const impact = work[group].impact + tail.impact;
      const misses = work[group].misses + tail.misses;
      if (better(impact, misses, best)) best = { group, impact, misses };
    }
    return memo[count][set] = best;
  }

  let pending = size - 1;
  return Array.from({ length: teams }, (_, i) => {
    let group = solve(pending, teams - i).group ?? pending;
    pending ^= group;
    const queue = [];
    while (group) {
      const last = work[group].last;
      queue.push(last);
      group ^= 1 << last;
    }
    return queue.reverse();
  });
}

function listOrder(jobs, teams) {
  const loads = Array(teams).fill(0);
  const queues = loads.map(() => []);
  jobs.forEach((job, i) => {
    const next = loads.indexOf(Math.min(...loads));
    loads[next] += job.duration;
    queues[next].push(i);
  });
  return queues;
}

function schedule(jobs, queues, detection) {
  const rows = [];
  let impact = 0, impactMin = 0, within = 0, end = 0;
  for (const [team, queue] of queues.entries()) {
    let start = detection;
    for (const i of queue) {
      const job = jobs[i];
      const { scenario, result, index, duration } = job;
      const finish = start + duration;
      const loss = estimate(job, finish);
      const lower = impactCount(scenario, result.exposureMinPct, minutes(finish));
      const fits = withinLimit(job, loss);
      const cause = fits ? "Within limit" : !result.cap ? "No allocation" :
        estimate(job, duration) > result.cap ? "Execution time" :
        estimate(job, detection + duration) > result.cap ? "Detection delay" : "Team queue";
      rows.push({
        index, scenario, result, team: team + 1, start: minutes(start), finish: minutes(finish),
        impact: loss, impactMin: lower, within: fits, cause
      });
      start = finish;
      impact += loss;
      impactMin += lower;
      within += Number(fits);
      end = Math.max(end, finish);
    }
  }
  rows.sort((a, b) => a.start - b.start || a.team - b.team);
  return { rows, impact, impactMin, within, end: minutes(end) };
}

// At most 12 jobs each execute for 105,120 minutes. Even the full serial sum
// at 1e9 requests/min and 30 min to detection stays below MAX_SAFE_INTEGER.
export function simulateIncident(plan, proposed = false, {
  teams = 2, detection = 2, dependency = null, objective = "impact"
} = {}) {
  if (!Number.isInteger(teams) || teams < 1 || teams > MAX_RELEASES) throw new RangeError("Invalid team count.");
  if (!Number.isFinite(detection) || detection < 0 || detection > 30 || minutes(ticks(detection)) !== detection) {
    throw new RangeError("Set detection between 0 and 30 minutes with at most six decimal places.");
  }
  if (!["impact", "limits"].includes(objective)) throw new RangeError("Invalid response objective.");
  const jobs = services(plan, proposed).filter(job => dependency === null || job.paths.has(dependency));
  if (dependency !== null && jobs.length < 2) throw new RangeError("Choose an active shared dependency.");
  teams = Math.min(teams, jobs.length);
  const delay = ticks(detection);
  return {
    teams, detection, dependency, objective,
    optimized: schedule(jobs, dispatch(jobs, teams, delay, objective), delay),
    list: schedule(jobs, listOrder(jobs, teams), delay),
    parallel: schedule(jobs, jobs.map((_, i) => [i]), delay)
  };
}

export function incidentFrame(outcome, detection, time) {
  if (!Number.isFinite(time)) throw new RangeError("Invalid incident time.");
  const elapsed = Math.max(0, Math.min(ticks(time), ticks(outcome.end)));
  let impact = 0, impactMin = 0, restored = 0;
  const rows = outcome.rows.map(row => {
    const done = elapsed >= ticks(row.finish);
    const upper = done ? row.impact : estimate(row, elapsed);
    const lower = done ? row.impactMin : impactCount(row.scenario, row.result.exposureMinPct, minutes(elapsed));
    impact += upper;
    impactMin += lower;
    restored += Number(done);
    const state = done ? "Restored" : elapsed < ticks(detection) ? "Undetected" :
      elapsed < ticks(row.start) ? "Queued" : "Rolling back";
    return { state, impact: upper, impactMin: lower };
  });
  return { rows, impact, impactMin, restored, elapsed: minutes(elapsed) };
}

const strategies = { optimized: "Optimized order", list: "List order", parallel: "One team per release" };
const presets = () => ({ teams: 2, detection: 2, dependency: null, objective: "impact" });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const timeLabel = minute => "T+" + num(minute) + " min";
const losses = value => range(value.impactMin, value.impact);
const percent = value => 100 * Math.min(1, Math.max(0, value)) + "%";

function box(className, ...children) {
  const node = element("div", null, className);
  node.append(...children);
  return node;
}

function select(label, values = []) {
  const field = element("select");
  field.setAttribute("aria-label", label);
  for (const [value, title] of values) field.add(new Option(title, value));
  return field;
}

function slider(label, min, max, step) {
  const control = element("input");
  Object.assign(control, { type: "range", min, max, step });
  control.setAttribute("aria-label", label);
  return control;
}

function timelineRow(row, rows, end, detection, seek) {
  const { scenario, team, start, finish, result } = row;
  const title = button(releaseLabel(scenario, rows), () => seek(finish), "ir-service");
  const label = "Team " + team + " · " + timeLabel(finish);
  title.title = scenario.service + " · " + scenario.build + " · " + scenario.environment + " · " + label;
  title.setAttribute("aria-label", "Jump to restoration of " + scenario.service + " · " + scenario.build + " · " + scenario.environment + " · " + label);
  const track = box("ir-track");
  track.setAttribute("aria-hidden", "true");
  function span(kind, from, to) {
    const bar = element("i", null, "ir-" + kind);
    bar.style.left = percent(from / end);
    bar.style.width = percent((to - from) / end);
    if (from < to) track.append(bar);
  }
  span("blind", 0, detection);
  span("wait", detection, start);
  span("work", start, finish);
  if (!row.within) {
    const mark = element("i", null, "ir-miss");
    mark.style.left = percent((result.allowedRecoveryMin ?? 0) / end);
    track.append(mark);
  }
  track.append(element("i", null, "ir-head"));
  const amount = element("strong");
  const status = element("small");
  const line = box("ir-line", box("ir-name", title, element("small", label)), track, box("ir-amount", amount, status));
  function update(frame) {
    amount.textContent = num(frame.impact);
    amount.className = !withinLimit(row, frame.impact) ? "warn" : "";
    status.textContent = frame.state;
    line.dataset.phase = frame.state;
  }
  return { line, update };
}

function outcomeTable(outcome) {
  const rows = outcome.rows.map(row => {
    const { scenario, result, start, finish, team } = row;
    const cell = box("ir-release", element("strong", scenario.service),
      element("small", scenario.build + " · " + scenario.environment));
    return [cell, String(team), num(start), num(finish), losses(row), num(result.cap),
      element("span", row.cause, row.within ? "good" : "warn")];
  });
  return table(["Release", "Team", "Start (min)", "Restored (min)", "Failures", "Limit", "Constraint"], rows);
}

function comparison(simulation) {
  const { optimized, list, parallel } = simulation;
  const diff = list.impact - optimized.impact;
  const change = optimized.within - list.within;
  const impact = diff === 0 ? "Both orders have the same modeled failures." :
    "The optimized order yields " + num(Math.abs(diff)) + (diff > 0 ? " fewer" : " more") + " modeled failures than list order.";
  const limits = !change ? "Both meet the same number of limits." :
    "Releases within limit " + (change > 0 ? "rise" : "fall") + " from " + list.within + " to " + optimized.within + ".";
  const gap = optimized.impact - parallel.impact;
  const ceiling = gap ? " A team per release lowers the optimized total by " + num(gap) + "." : "";
  return impact + " " + limits + ceiling;
}

export function createIncidentRoom(host) {
  let plan, proposed, simulation, outcome, animation;
  let settings = presets(), strategy = "optimized", elapsed = 0, lanes = [];

  const scope = select("Fault scope");
  const team = slider("Response teams", 1, MAX_RELEASES, 1);
  const detection = slider("Incident detection delay", 0, 30, .25);
  const priority = select("Optimize for", [["impact", "Fewer failures"], ["limits", "More limits met"]]);
  const teamValue = element("span");
  const detectionValue = element("span");
  const resetButton = button("Reset incident", () => { reset(); render(plan, proposed); }, "quiet");
  function field(label, control, value) {
    const wrapper = element("label");
    const head = box("between", label);
    if (value) head.append(value);
    wrapper.append(head, control);
    return wrapper;
  }
  const controls = box("surface ir-settings", field("Fault scope", scope), field("Response teams", team, teamValue),
    field("Detection delay", detection, detectionValue), field("Optimize for", priority), resetButton);
  const empty = element("p", "All releases are deferred. Load a portfolio with an active release to simulate a fault.", "surface ir-empty");
  const lost = element("strong", "", "ir-loss");
  const restored = element("span", "", "ir-restored");
  const clock = element("span", "", "ir-clock");
  const scrub = slider("Incident time", 0, 10000, 1);
  const play = button("Play", toggle, "primary ir-play");
  const restart = button("Start", () => seek(0), "quiet");
  const finish = button("End", () => seek(outcome.end), "quiet");
  const trackPlot = box("ir-plot");
  const legend = box("ir-legend", element("span", "Detection", "ir-blind"), element("span", "Waiting", "ir-wait"),
    element("span", "Rollback", "ir-work"), element("span", "Limit crossed", "ir-cross"));
  const timeline = box("surface ir-timeline",
    box("title-row ir-top", box("ir-headings", element("h2", "Recovery timeline"), restored),
      box("ir-total", lost, element("small", "Modeled failures so far"))),
    trackPlot, legend, box("ir-player", play, restart, scrub, finish, clock));

  const note = element("p", "", "ir-note");
  note.setAttribute("role", "status");
  const sample = element("p", "", "sub");
  const options = box("ir-options");
  const buttons = {};
  for (const [key, name] of Object.entries(strategies)) {
    const control = button("", () => { strategy = key; showStrategy(); }, "ir-option");
    const count = element("strong");
    const info = element("small");
    const meter = element("i");
    control.append(box("between", element("span", name), count), box("ir-bar", meter), info);
    options.append(control);
    buttons[key] = { control, count, meter, info };
  }
  const compare = box("surface ir-comparison", element("h2", "Compare dispatch"), sample, options, note);
  const chart = box("ir-dashboard", timeline, compare);
  const selection = element("span", "", "mono");
  const tableHost = box("ir-table");
  const detail = box("surface block ir-results", box("title-row", element("h2", "Dispatch order"), selection), tableHost,
    element("p", "Times start at fault onset. Constraints show why each upper estimate misses its numerical limit. Review decisions and evidence stay unchanged.", "sub"),
    details("How this exercise works",
      element("p", "All selected releases fail at once. A shared dependency includes active required paths to the same target with less than full fallback. The path selects the group. Each release keeps its own exposure and failure assumptions."),
      element("p", "One team handles one rollback at a time. Execution takes one fifth of the recovery target. No work starts before detection. Failures build at a constant rate until restoration. There is no additional decision delay."),
      element("p", "List order assigns the next release in the portfolio to the first free team. Optimization considers every grouping and order, using your second priority to break ties. One team per release is the best possible parallel response under these assumptions."),
      element("p", "Counts sum upper estimates across releases. Shared traffic can be counted more than once. The table shows ranges for uncertain overlap. This is a rehearsal only. It cannot send commands or grant approvals.")));
  host.replaceChildren(controls, empty, chart, detail);

  function pause() {
    if (animation !== undefined) cancelAnimationFrame(animation);
    animation = undefined;
    play.textContent = "Play";
  }

  function draw(time) {
    const frame = incidentFrame(outcome, simulation.detection, time);
    elapsed = frame.elapsed;
    const fraction = elapsed / outcome.end;
    trackPlot.style.setProperty("--ir-progress", percent(fraction));
    scrub.value = String(Math.round(fraction * 10000));
    clock.textContent = timeLabel(Number(elapsed.toFixed(2)) || elapsed);
    scrub.setAttribute("aria-valuetext", timeLabel(elapsed) + ", " + frame.restored + " restored, " + num(frame.impact) + " modeled failures");
    lost.textContent = num(frame.impact);
    restored.textContent = frame.restored + " of " + lanes.length + " restored · " + strategies[strategy];
    frame.rows.forEach((row, i) => lanes[i].update(row));
  }

  function seek(time) {
    pause();
    draw(time);
  }

  function toggle() {
    if (animation !== undefined) return pause();
    if (elapsed === outcome.end) draw(0);
    const from = elapsed;
    const then = performance.now();
    function step(now) {
      if (host.hidden || document.hidden) return pause();
      draw(from + outcome.end * Math.max(0, now - then) / 13000);
      if (elapsed < outcome.end) animation = requestAnimationFrame(step);
      else pause();
    }
    play.textContent = "Pause";
    animation = requestAnimationFrame(step);
  }

  function showStrategy() {
    outcome = simulation[strategy];
    for (const [key, b] of Object.entries(buttons)) b.control.setAttribute("aria-pressed", key === strategy);
    lanes = outcome.rows.map(row => timelineRow(row, outcome.rows, outcome.end, settings.detection, seek));
    const axis = box("ir-axis");
    for (let i = 0; i <= 4; i++) axis.append(element("span", compact.format(i * outcome.end / 4)));
    trackPlot.replaceChildren(box("ir-line ir-scale", element("span", "Minutes"), axis, element("span", "Failures")), ...lanes.map(l => l.line));
    tableHost.replaceChildren(outcomeTable(outcome));
    selection.textContent = strategies[strategy] + " · " + outcome.within + " / " + lanes.length + " within limit";
    seek(outcome.end);
  }

  function update() {
    pause();
    simulation = simulateIncident(plan, proposed, settings);
    const count = simulation.list.rows.length;
    team.max = Math.max(1, count);
    team.value = simulation.teams || 1;
    teamValue.textContent = String(simulation.teams);
    detection.value = settings.detection;
    detectionValue.textContent = num(settings.detection) + " min";
    detection.setAttribute("aria-valuetext", detectionValue.textContent);
    priority.value = settings.objective;
    chart.hidden = detail.hidden = !count;
    team.disabled = count < 2;
    detection.disabled = priority.disabled = !count;
    empty.hidden = !!count;
    if (!count) return;
    const max = Math.max(1, ...Object.keys(strategies).map(key => simulation[key].impact));
    for (const [key, b] of Object.entries(buttons)) {
      const result = simulation[key];
      b.count.textContent = num(result.impact);
      b.meter.style.width = percent(result.impact / max);
      b.info.textContent = result.within + " / " + count + " within limit · " + num(result.end) + " min to restore";
    }
    note.textContent = comparison(simulation);
    sample.textContent = "Final upper estimates for simultaneous faults across " + count +
      (count === 1 ? " release." : " releases.") + " Shared requests can count more than once.";
    showStrategy();
  }

  function reset() {
    pause();
    settings = presets();
    strategy = "optimized";
    simulation = null;
  }

  function render(next, useProposal) {
    plan = next;
    proposed = useProposal;
    const groups = incidentDependencies(plan, proposed);
    if (!groups.some(group => group.name === settings.dependency)) settings.dependency = null;
    scope.replaceChildren(new Option("All active releases", ""));
    groups.forEach(({ name, count }) => scope.add(new Option(name + " · " + count, name)));
    scope.value = settings.dependency ?? "";
    scope.disabled = !groups.length;
    update();
  }

  scrub.oninput = () => seek(scrub.valueAsNumber * outcome.end / 10000);
  scope.onchange = () => { settings.dependency = scope.value || null; update(); };
  team.oninput = () => { settings.teams = team.valueAsNumber; update(); };
  detection.oninput = () => { settings.detection = detection.valueAsNumber; update(); };
  priority.onchange = () => { settings.objective = priority.value; strategy = "optimized"; update(); };

  return { render, reset, pause, snapshot: () => simulation };
}
