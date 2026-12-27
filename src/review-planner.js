import { element, button, num, table, now } from "./review-view.js";
import { MAX_DAYS, MAX_RELEASES, planFleet, releaseLabel } from "./fleet-model.js";
import { waveCalendar } from "./launch-waves.js";
import { reviewAgenda } from "./review-agenda.js";
import { reviewDefaults, reviewDecision, affordable, latestDelay, schedulePlan } from "./review-window.js";

const label = (n, word) => num(n) + " " + word + (n === 1 ? "" : "s");
const time = t => new Date(t).toISOString().slice(11, 16);
const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short", day: "numeric" });
const stamp = t => date.format(t) + " · " + time(t);
const hint = text => element("small", text);
const text = value => element("strong", value);
function box(name, ...items) {
  const node = element("div", null, name);
  node.append(...items);
  return node;
}
function action(name, title, run, style) {
  const node = button(title, run, style);
  node.id = "rp" + name;
  return node;
}
function save(name, type, content) {
  const link = element("a");
  link.href = URL.createObjectURL(new Blob([content], { type: type + ";charset=utf-8" }));
  link.download = "aegis-review-" + name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function reviewOutlook(host, plan, options) {
  host.hidden = plan.rows.every(row => row.projected.status === "defer");
  if (host.hidden) return;
  try {
    const { schedule, active } = schedulePlan(plan, options);
    const metric = box("rp-mini");
    metric.setAttribute("aria-hidden", "true");
    for (let i = 0; i < active; i++) metric.append(element("i", null, i < schedule.scheduled ? "booked" : ""));
    host.replaceChildren(box("node-text", element("span", "Review planner →", "eyebrow"),
      text(schedule.scheduled + " of " + active + " reviews fit"),
      hint("Working plan · " + label(options.slots, "slot") + " · " + options.parallel + " in parallel")), metric);
  } catch {
    host.replaceChildren(text("Check the review window →"));
  }
}

const fields = {
  days: ["Engineer-days", 0, MAX_DAYS], slots: ["Review slots", 1, MAX_RELEASES],
  parallel: ["In parallel", 1, 4], minutes: ["Minutes / slot", 5, 120],
  delay: ["Start in (min)", 0, 1440], maxFailures: ["Max. modeled failures", 0, Number.MAX_SAFE_INTEGER]
};

function renderSchedule(schedule, plan, parallel, openReview) {
  const body = box("rp-timeline");
  for (const [i, period] of schedule.windows.entries()) {
    const row = box("rp-block", box("rp-slot", element("small", "Slot " + (i + 1), "eyebrow"),
      text(time(period.start)), hint("to " + time(period.end)), hint(date.format(period.start))));
    const cells = box("rp-lanes");
    cells.style.setProperty("--tracks", parallel);
    for (const { index, scenario } of period.entries) {
      const entry = plan.rows[index];
      const event = button("", () => openReview(scenario), "rp-event");
      event.dataset.index = index;
      event.append(hint("R" + String(index + 1).padStart(2, "0") + "   ·   " + entry.option.label),
        text(releaseLabel(scenario, plan.rows)), hint(scenario.owner + " ↗"));
      event.title = "Open the proposed inputs for independent review";
      cells.append(event);
    }
    if (parallel > period.entries.length) {
      cells.append(box("rp-unused", hint(label(parallel - period.entries.length, "open place"))));
    }
    row.append(cells);
    body.append(row);
  }
  if (!schedule.scheduled) body.append(element("p", "No eligible release fits the window. Check the exclusions below.", "sub"));
  return body;
}

// Keep the exact effort at every change in attainable review count. Include
// the current selection even if it falls between two boundaries.
function reviewMatrix(result, pick) {
  const { options, rowsBySlots } = result;
  const days = new Set([options.days]);
  for (const frontier of rowsBySlots.slice(1)) {
    for (const row of frontier) if (row) days.add(row.days);
  }
  const highest = Math.max(...days);
  if (days.size < 5) {
    for (let d = Math.max(0, highest - 6); d <= Math.min(MAX_DAYS, highest + 2); d += 2) days.add(d);
  }
  const budgets = [...days].sort((a, b) => a - b);
  const grid = box("rp-grid");
  grid.style.setProperty("--cols", budgets.length);
  grid.append(hint("Slots"), ...budgets.map(n => hint(n + "d")));
  for (let s = 1; s < rowsBySlots.length; s++) {
    grid.append(hint(String(s)));
    for (const d of budgets) {
      const row = affordable(rowsBySlots[s], d);
      const cell = button(row ? String(row.count) : "–", () => pick(s, d));
      const description = label(s, "slot") + ", " + label(d, "engineer-day") + ", " +
        (row ? label(row.count, "review") + ", " + num(row.impact) + " failures" : "no matching allocation");
      cell.title = description;
      cell.setAttribute("aria-label", description);
      cell.dataset.budget = d;
      cell.dataset.slots = s;
      cell.setAttribute("aria-pressed", String(s === options.slots && d === options.days));
      if (row) cell.dataset.level = Math.ceil(4 * row.count / Math.max(1, result.baseline.active));
      grid.append(cell);
    }
  }
  return box("rp-grid-wrap", grid);
}

function releaseRows(result, openReview) {
  const { candidate, working, selected } = result;
  const { windows, excluded } = selected.schedule;
  const labels = { hold: "On hold", defer: "Deferred", capacity: "No slot", expires: "Recheck" };
  const rows = candidate.rows.map((r, i) => {
    const first = working.rows[i];
    const name = button(releaseLabel(r.scenario, candidate.rows) + " ↗", () => openReview(r.proposed), "link");
    name.dataset.case = i;
    const slot = windows.findIndex(w => w.entries.some(row => row.index === i));
    const entry = slot < 0 ? excluded.find(row => row.index === i) : windows[slot].entries.find(row => row.index === i);
    const note = slot < 0 ? entry.reasons.join(" ") : entry.limit.label + " · " + stamp(entry.limit.time) + " UTC";
    return [box("node-text", name, hint(r.scenario.owner)), box("node-text", text(first.option.label), hint(first.option.days + "d")),
      box("node-text" + (first.option.id !== r.option.id ? " rp-changed" : ""), text(r.option.label), hint(r.option.days + "d")),
      num(r.projected.impact), box("node-text", element("strong", slot < 0 ? labels[entry.status] : "Slot " + (slot + 1),
        slot < 0 ? "hold" : "eligible"), hint(note))];
  });
  return table(["Release", "Working", "Candidate", "Failures", "Review status"], rows);
}

export function createReviewPlanner(host, preview, openReview, presentation) {
  let working, settings, result, saved = null;
  const inputs = {};
  const controls = box("rp-fields");
  for (const [key, [title, min, max]] of Object.entries(fields)) {
    const input = element("input");
    Object.assign(input, { id: "rp" + key[0].toUpperCase() + key.slice(1), type: "number", min, max, step: 1,
      required: key !== "maxFailures", inputMode: "numeric", autocomplete: "off" });
    input.oninput = change;
    inputs[key] = input;
    const field = element("label", title);
    field.append(input);
    controls.append(field);
  }
  inputs.maxFailures.placeholder = "No ceiling";
  const limits = element("input");
  Object.assign(limits, { type: "checkbox", id: "rpLimits" });
  limits.onchange = change;
  const rule = element("label", "Keep every active release within its limit", "rp-check");
  rule.prepend(limits);
  const protect = action("Protect", "Use working total", () => pick({ maxFailures: working.totals.after }), "quiet");
  const reset = action("Reset", "Reset", () => { named.checked = false; saved = null; apply(reviewDefaults(settings.days)); update(); }, "quiet");
  const note = hint("");
  const warning = element("p", "", "rp-warning");
  warning.setAttribute("role", "alert");
  const form = box("surface rp-form", controls, box("rp-tools", rule, note, protect, reset), warning);
  const board = box("rp-main");
  const trade = box("rp-trade");
  trade.setAttribute("role", "status");
  const matrix = box("rp-matrix");
  const guide = box("rp-guide");
  const calendar = action("Calendar", "Calendar (.ics)", () => exportFile(true));
  const agenda = action("Agenda", "Save agenda", () => exportFile(false));
  const named = element("input");
  Object.assign(named, { type: "checkbox", id: "rpNames", autocomplete: "off" });
  const privacy = element("label", "Include service and build, plus owner and environment in agenda", "rp-check");
  privacy.prepend(named);
  const status = element("p", "", "sub");
  status.setAttribute("role", "status");
  const adopt = action("Preview", "Preview in B →", () => {
    if (current()) preview(result.config);
  }, "primary");
  const tools = box("rp-exports", box("row", adopt, agenda, calendar), privacy, status);
  const summary = box("surface rp-solution", trade, tools);
  const schedule = box("surface rp-agenda");
  const matrixCard = box("surface rp-analysis", matrix, guide);
  const changes = box("surface rp-changes");
  board.append(schedule, summary);
  host.replaceChildren(form, board, matrixCard, changes);

  function apply(options) {
    for (const [key, input] of Object.entries(inputs)) input.value = options[key] ?? "";
    limits.checked = options.requireLimits;
  }
  function pick(values) {
    for (const [key, value] of Object.entries(values)) inputs[key].value = value;
    change();
  }
  function invalidField() {
    return Object.keys(inputs).find(key => !inputs[key].validity.valid ||
      (inputs[key].value && !Number.isSafeInteger(inputs[key].valueAsNumber)));
  }
  function change() {
    named.checked = false;
    status.textContent = "";
    saved = invalidField() ? false : { requireLimits: limits.checked };
    if (saved) for (const [key, input] of Object.entries(inputs)) {
      saved[key] = input.value === "" ? null : input.valueAsNumber;
    }
    update();
  }

  // Confirm that a snapshot still describes the same UTC window and evidence.
  function current() {
    if (!result?.candidate) return false;
    const clock = Date.parse(now());
    const at = Date.parse(result.working.rows[0].result.asOf);
    const passed = value => {
      const t = typeof value === "number" ? value : Date.parse(value);
      return t > at && t <= clock;
    };
    if (clock < at || Math.ceil(clock / 60000) !== Math.ceil(at / 60000) ||
      working.rows.some(({ scenario: s }) => passed(s.policy.effectiveAt) || passed(s.policy.expiresAt) || passed(Date.parse(s.window.end) + 86400001) ||
        s.evidence.some(e => passed(e.expiresAt) || passed(e.reviewedAt)))) {
      update();
      status.textContent = "Window refreshed. Check the UTC times before continuing.";
      return false;
    }
    saved ??= reviewDefaults(settings.days);
    return true;
  }
  function exportFile(asCalendar) {
    if (!current()) { named.checked = false; return; }
    const include = named.checked;
    named.checked = false;
    try {
      const { selected, candidate, options } = result;
      if (asCalendar) {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
        save("window.ics", "text/calendar", waveCalendar(selected.schedule, now(), id, include));
      } else {
        save("agenda.html", "text/html", reviewAgenda(result.working, candidate, options, include));
      }
      status.textContent = (include ? "Named file prepared." : "Names omitted.") + " No invitations sent.";
    } catch (error) { status.textContent = error.message; }
  }

  function describe() {
    const { candidate, selected, baseline, options, next, blocked, floorImpact, rowsBySlots } = result;
    const { scheduled: before } = baseline.schedule;
    const count = selected?.schedule.scheduled ?? 0;
    const title = element("span", "Candidate · " + label(options.days, "engineer-day") + " available", "eyebrow");
    const heading = element("strong", candidate ? label(count, "review") + " fit" + (count === 1 ? "s" : "") :
      "No matching plan", "rp-count");
    trade.replaceChildren(title, heading);
    const steps = box("rp-actions");
    guide.replaceChildren(element("h2", "What would change the result?"), steps);
    if (!candidate) {
      const reason = floorImpact === null ? "No available action meets the individual limit for " +
        blocked.map(index => releaseLabel(working.rows[index].scenario, working.rows)).join(", ") + ". Check locks and release capacity." :
        !next ? "Even with all available work, the lowest total is " + num(floorImpact) + " modeled failures." :
        "Meeting the limits alone needs at least " + label(next.days, "engineer-day") + ".";
      trade.append(hint(reason));
      if (floorImpact !== null && !next) steps.append(action("Floor", "Set ceiling to " + num(floorImpact), () => pick({ maxFailures: floorImpact })));
      if (floorImpact === null) {
        const link = element("a", "Review actions and locks →", "button");
        link.href = "#allocation";
        steps.append(link);
      }
    } else {
      const delta = candidate.totals.after - working.totals.after;
      const row = (title, a, b) => box("rp-pair", hint(title), text(a), text(b));
      trade.append(box("rp-stats", row("Measure", "Working", "Candidate"),
        row("Scheduled", before, count), row("Effort used", working.daysUsed + "d", candidate.daysUsed + "d"),
        row("Within limit", working.totals.withinAfter + " / " + baseline.active, candidate.totals.withinAfter + " / " + baseline.active),
        row("Failures", num(working.totals.after), num(candidate.totals.after))),
        element("p", delta === 0 ? "Same modeled failure total." :
          num(Math.abs(delta)) + (delta > 0 ? " more" : " fewer") + " modeled failures than the working plan.",
        delta > 0 ? "hold" : delta < 0 ? "eligible" : "sub"));
      if (baseline.issues.length) trade.append(hint("Working plan · " + baseline.issues.join(" · ")));
      if (delta > 0) steps.append(action("Match", "Keep failures at or below " + num(working.totals.after),
        () => pick({ maxFailures: working.totals.after })));
      const later = rowsBySlots[options.slots + 1];
      const more = later && affordable(later, options.days);
      if (more?.count > count) steps.append(action("Longer", "Add a slot for " + label(more.count, "review"),
        () => pick({ slots: options.slots + 1 })));
    }
    if (next) {
      const level = affordable(result.rows, next.days);
      steps.append(action("Next", label(next.days, "day") + " for " + label(level.count, "review") + " →",
        () => pick({ days: next.days })));
    } else if (candidate && count < baseline.active) {
      guide.append(hint("Extra engineering time alone cannot fit another review in this window."));
    }
    if (selected?.schedule.excluded.some(r => r.status === "expires") && options.delay) {
      steps.append(action("Earlier", "Try the earliest start", () => pick({ delay: 0 })));
    }
    if (count) {
      const latest = latestDelay(candidate, options, count);
      const cutoff = selected.schedule.start + (latest - options.delay) * 60000;
      const latestText = latest === 1440 ? "These actions still fit at the 24-hour horizon." :
        "With these actions, " + label(count, "review") + " still fit" + (count === 1 ? "s" : "") +
        " starting at " + stamp(cutoff) + " UTC. One minute later, fewer fit.";
      guide.append(hint(latestText));
      if (latest < 1440) guide.append(action("Later", "Replan one minute later", () => pick({ delay: latest + 1 }), "link"));
    }
    guide.append(hint("Maximize scheduled reviews, then minimize effort, modeled failures and slots used. Evidence is checked through slot close."));
  }

  function update() {
    const focus = document.activeElement;
    const restore = host.contains(focus) && focus.tagName === "BUTTON" ?
      ["budget", "case", "index"].find(key => focus.dataset[key] != null) : null;
    presentation(false);
    board.hidden = matrixCard.hidden = changes.hidden = tools.hidden = true;
    status.textContent = "";
    result = null;
    warning.textContent = "";
    if (saved === false) {
      const [title, min, max] = fields[invalidField()];
      warning.textContent = title + " needs a whole number from " + min + " to " + num(max) + ".";
      return;
    }
    try {
      const options = saved || reviewDefaults(settings.days);
      working = planFleet(working.rows.map(row => row.scenario), now(), settings);
      result = reviewDecision(working, settings, options);
      const { selected, candidate, baseline } = result;
      note.textContent = label(settings.locked.length, "lock") + " · Before stress";
      protect.textContent = "Use working total · " + num(working.totals.after);
      if (!baseline.active) {
        warning.textContent = "All releases are deferred. Choose an active release before planning reviews.";
        result = null;
        return;
      }
      const chosen = selected?.schedule ?? baseline.schedule;
      const end = chosen.start + options.slots * options.minutes * 60000;
      schedule.replaceChildren(box("title-row", element("h2", selected ? "Proposed review window" : "Working plan only"),
        element("span", "Tentative · UTC", "eyebrow")),
        hint(stamp(chosen.start) + " – " + (date.format(end) === date.format(chosen.start) ? time(end) : stamp(end)) +
          " · " + label(options.slots, "slot") + " available · " + options.parallel + " in parallel"),
        renderSchedule(chosen, candidate ?? working, options.parallel, openReview),
        element("p", "Assumes the planned work is complete before reviews begin. Confirm delivery dates separately.", "rp-assumption"));
      if (selected) {
        tools.hidden = changes.hidden = false;
        calendar.disabled = !chosen.scheduled;
        changes.replaceChildren(box("title-row", element("h2", "Actions and exclusions"),
          element("span", label(chosen.excluded.length, "release") + " outside the window", "eyebrow")),
          releaseRows(result, openReview), hint("Select a release to inspect its proposed inputs. Reviews are tentative. Confirm owner availability and recheck evidence before acting."));
      }
      describe();
      matrix.replaceChildren(element("h2", "Reviews by budget and window"),
        hint("Choose a cell to set the slots and engineer-days. A dash means no allocation fits."),
        reviewMatrix(result, (slots, days) => pick({ slots, days })));
      board.hidden = matrixCard.hidden = false;
      presentation(Boolean(candidate));
      if (restore) {
        const suffix = restore === "budget" ? '[data-slots="' + focus.dataset.slots + '"]' : "";
        host.querySelector('[data-' + restore + '="' + focus.dataset[restore] + '"]' + suffix)?.focus({ preventScroll: true });
      } else if (focus?.id && !focus.isConnected) {
        (document.getElementById(focus.id) || inputs.days).focus({ preventScroll: true });
      }
    } catch (error) {
      result = null;
      board.hidden = matrixCard.hidden = changes.hidden = true;
      warning.textContent = error.message;
    }
  }
  return {
    result: () => current() ? result : null,
    clearConsent() { named.checked = false; },
    preferences: () => saved && { ...saved },
    reset(options = null) {
      saved = options && { ...options };
      named.checked = false;
      result = null;
    },
    render(plan, currentSettings) {
      working = plan;
      settings = currentSettings;
      if (saved !== false && !controls.contains(document.activeElement)) apply(saved || reviewDefaults(settings.days));
      update();
    }
  };
}
