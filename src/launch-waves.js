import { MAX_RELEASES, validateFleet } from "./fleet-model.js";
import { evaluateScenario, observationMatchesScope, timestamp } from "./release-model.js";
import { button, details, element, now } from "./review-view.js";

const MINUTE = 60_000;
const defaults = { delay: 15, minutes: 30, parallel: 2, slots: 4 };
const iso = time => new Date(time).toISOString();
const key = name => name.normalize("NFKC").toLowerCase().replace(/\p{Cf}/gu, "").trim().replace(/\s+/g, " ");
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const at = time => iso(time).slice(11, 16);
const day = time => date.format(new Date(time));
const utc = time => day(time) + " " + at(time) + " UTC";

// A current claim survives until its last supporting observation expires.
// A future review could supersede or contradict current evidence, even briefly.
// Stop there for a fresh check instead of assuming it will help the release.
function cutoff(s, result) {
  const limits = [
    { time: Date.parse(s.window.end) + 1440 * MINUTE + 1, label: "Traffic data becomes stale" },
    { time: Date.parse(s.policy.expiresAt), label: "Policy expires" }
  ];
  for (const claim of ["scope", "recovery"]) {
    const current = result.evidence.filter(e => e.claim === claim && e.status === "current");
    limits.push({ time: Math.max(...current.map(e => Date.parse(e.expiresAt))),
      label: claim === "scope" ? "Exposure evidence expires" : "Recovery evidence expires" });
  }
  for (const e of result.evidence) {
    if (e.status === "future" && observationMatchesScope(e, s)) {
      limits.push({ time: Date.parse(e.reviewedAt), label: "Future observation needs a new check" });
    }
  }
  return limits.filter(limit => Number.isFinite(limit.time)).sort((a, b) => a.time - b.time)[0];
}

export function waveConflict(a, b) {
  if (key(a.scenario.owner) === key(b.scenario.owner)) return "Same owner · " + a.scenario.owner;
  if (key(a.scenario.service) === key(b.scenario.service)) return "Same service · " + a.scenario.service;
  const targets = new Set([b.scenario.service, ...b.upstreams].map(key));
  const target = [a.scenario.service, ...a.upstreams].find(name => targets.has(key(name)));
  return target ? "Shared path · " + target : null;
}

// Store the earliest finish for every subset. All jobs are available from the start
// and eligibility can only close, so a later finish cannot enable a better extension.
// Enumerating every possible last group costs at most 3^12 subset pairs.
function pack(candidates, parallel, slots) {
  const size = 1 << candidates.length;
  const population = new Uint8Array(size);
  const latest = new Uint8Array(size);
  const finish = new Uint8Array(size).fill(255);
  const last = new Uint16Array(size);
  const waiting = new Uint32Array(size);
  const conflicts = candidates.map(a => candidates.reduce((bits, b, i) =>
    a !== b && waveConflict(a, b) ? bits | (1 << i) : bits, 0));
  finish[0] = 0;
  latest[0] = MAX_RELEASES;
  // Higher bits represent earlier deadlines, then earlier portfolio entries.
  function prefer(a, b) {
    return population[a] !== population[b] ? population[a] > population[b] :
      finish[a] !== finish[b] ? finish[a] < finish[b] : a > b;
  }
  let chosen = 0, potential = 0;
  for (let set = 1; set < size; set++) {
    const rest = set & (set - 1);
    const i = 31 - Math.clz32(set ^ rest);
    population[set] = population[rest] + 1;
    if (population[set] <= parallel && !(rest & conflicts[i])) {
      latest[set] = Math.min(latest[rest], candidates[i].lastSlot);
    }
    for (let group = set; group; group = (group - 1) & set) {
      const prefix = set ^ group, slot = finish[prefix] + 1;
      if (slot > latest[group] || slot > finish[set]) continue;
      // Fill early slots first. Break remaining ties toward the earliest deadline.
      const cost = waiting[prefix] + slot * (population[group] * MAX_RELEASES * size + group);
      if (slot === finish[set] && cost >= waiting[set]) continue;
      finish[set] = slot;
      last[set] = group;
      waiting[set] = cost;
    }
    if (finish[set] <= slots && prefer(set, chosen)) chosen = set;
    if (finish[set] !== 255 && prefer(set, potential)) potential = set;
  }
  const groups = [];
  while (chosen) {
    const group = last[chosen];
    groups.unshift(candidates.filter((_, i) => group & (1 << i)).reverse());
    chosen ^= group;
  }
  return { groups, available: population[potential], needed: finish[potential] };
}

export function waveWindow(scenarios, asOf, options = {}) {
  const { delay, minutes, parallel, slots } = { ...defaults, ...options };
  if (![delay, minutes, parallel, slots].every(Number.isInteger) || delay < 0 || delay > 1440 ||
      minutes < 5 || minutes > 120 || parallel < 1 || parallel > 4 || slots < 1 || slots > MAX_RELEASES) {
    throw new RangeError("Choose a valid start delay, slot length, review capacity and slot count.");
  }
  validateFleet(scenarios, asOf);
  const start = (Math.ceil(Date.parse(asOf) / MINUTE) + delay) * MINUTE;
  const duration = minutes * MINUTE;
  if (!timestamp(iso(start)) || !timestamp(iso(start + MAX_RELEASES * duration))) {
    throw new RangeError("Choose a window within the supported calendar.");
  }
  return { delay, minutes, parallel, slots, start, duration };
}

// A proposed action can change the evidence scope and active dependencies.
// Both the fixed schedule and the allocation search must check the same facts.
export function waveEntry(scenario, result, index, { start, duration }) {
  const row = { scenario, index, status: result.status, reasons: result.reasons,
    upstreams: [...new Set(result.dependencies.filter(e => e.active).map(e => e.to))] };
  if (result.status !== "eligible") return row;
  const limit = cutoff(scenario, result);
  let lastSlot = Math.min(MAX_RELEASES, Math.floor((limit.time - 1 - start) / duration));
  // Verify the last admissible close before using the uninterrupted interval.
  while (lastSlot > 0 && evaluateScenario(scenario, iso(start + lastSlot * duration)).status !== "eligible") lastSlot--;
  return { ...row, limit, lastSlot: Math.max(0, lastSlot) };
}

export function planWaves(scenarios, asOf, options = {}) {
  const window = waveWindow(scenarios, asOf, options);
  const { start, duration, parallel, slots } = window;
  const rows = scenarios.map((scenario, index) => waveEntry(scenario, evaluateScenario(scenario, asOf), index, window));
  const candidates = rows.filter(row => row.lastSlot)
    .sort((a, b) => b.limit.time - a.limit.time || b.index - a.index);
  const { groups, available, needed } = pack(candidates, parallel, slots);
  const windows = groups.map((entries, index) => ({
    start: start + index * duration, end: start + (index + 1) * duration, entries
  }));
  const booked = new Set(groups.flat());
  const excluded = rows.filter(row => !booked.has(row)).map(row => {
    if (row.status !== "eligible") return row;
    if (!row.lastSlot) return { ...row, status: "expires",
      reasons: [row.limit.label + " at " + utc(row.limit.time) + ". Try an earlier or shorter slot."] };
    const overlap = groups.slice(0, row.lastSlot).flat().find(other => waveConflict(row, other));
    return { ...row, status: "capacity", reasons: [
      overlap ? waveConflict(row, overlap) + " with " + overlap.scenario.service + "." : "Parallel review capacity reached.",
      row.lastSlot <= slots ? "Review earlier or refresh inputs before " + utc(row.limit.time) + "." :
        "Allow more slots or adjust the window."
    ] };
  });
  return { start, asOf, windows, excluded, scheduled: booked.size, available, needed, synthetic: scenarios[0].synthetic };
}

// RFC 5545 uses CRLF and 75-octet physical lines, including continuation space.
function fold(line) {
  const encoder = new TextEncoder();
  let length = 0, folded = "";
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (length + bytes > 75) {
      folded += "\r\n ";
      length = 1;
    }
    folded += character;
    length += bytes;
  }
  return folded;
}

function calendarText(value) {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/[\\;,]/g, "\\$&");
}

export function waveCalendar(schedule, stamp, id, includeNames = false) {
  if (!timestamp(stamp) || !timestamp(iso(stamp)) || !/^[a-f0-9]{32}$/.test(id) ||
      !schedule.windows.length || Date.parse(stamp) > schedule.start || Date.parse(stamp) < Date.parse(schedule.asOf)) {
    throw new Error("Refresh the window before exporting a calendar.");
  }
  const time = value => iso(value).slice(0, 19).replace(/[-:]/g, "") + "Z";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Aegis Horizon//Owner review//EN"];
  for (const period of schedule.windows) {
    for (const { index, scenario } of period.entries) {
      const label = includeNames ? " - " + calendarText(scenario.service + " / " + scenario.build) : "";
      lines.push("BEGIN:VEVENT", "UID:" + id + "-" + index + "@aegis.invalid", "DTSTAMP:" + time(stamp),
        "DTSTART:" + time(period.start), "DTEND:" + time(period.end), "CLASS:PRIVATE", "STATUS:TENTATIVE",
        "SUMMARY:" + (schedule.synthetic ? "[Exercise] " : "") + "Owner review #" + (index + 1) + label,
        "DESCRIPTION:Recheck all evidence before review. This event grants no release approval.", "END:VEVENT");
    }
  }
  return [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}

function group(className, ...nodes) {
  const block = element("div", null, className);
  block.append(...nodes);
  return block;
}

const settings = {
  delay: ["Start in", [0, 5, 15, 30, 60, 120, 240, 480, 720, 1320, 1380, 1440]],
  minutes: ["Slot length", [5, 10, 15, 20, 30, 45, 60, 90, 120]],
  parallel: ["Parallel reviews", [1, 2, 3, 4]],
  slots: ["Maximum slots", Array.from({ length: MAX_RELEASES }, (_, i) => i + 1)]
};

function duration(value) {
  return value === 0 ? "Next minute" : value % 60 ? value + " min" : value === 60 ? "1 hour" : value / 60 + " hours";
}

export function createWaves(host, openReview, planWindow) {
  const form = group("lw-form");
  const selects = {};
  for (const [name, [label, values]] of Object.entries(settings)) {
    const control = element("select");
    control.name = name;
    control.id = "lw-" + name;
    for (const n of values) {
      const timed = name === "minutes" || name === "delay";
      control.add(new Option(timed ? duration(n) : String(n), String(n)));
    }
    control.value = String(defaults[name]);
    control.onchange = () => update(now());
    const field = element("label", label);
    field.append(control);
    form.append(field);
    selects[name] = control;
  }

  const timing = () => Object.fromEntries(Object.entries(selects).map(([name, select]) => [name, Number(select.value)]));
  const count = element("strong");
  const time = element("p", "", "sub");
  const summary = group("lw-summary", count, time);
  summary.setAttribute("role", "status");
  const board = group("lw-board");
  const queue = group("lw-queue");
  const clock = element("p", "", "lw-clock");
  const tip = group("lw-tip");
  const message = element("p", "", "lw-message");
  message.setAttribute("role", "status");
  const names = element("input");
  names.type = "checkbox";
  const consent = element("label", "Include service names and builds");
  consent.prepend(names);
  const save = button("Download calendar (.ics)", exportCalendar, "primary");
  const scheduleCard = group("surface lw-schedule",
    group("title-row", element("h2", "Owner review schedule"), element("span", "Tentative · UTC", "eyebrow")),
    summary, board);
  const tools = group("surface lw-controls",
    group("title-row", element("h2", "Launch window"), button("Reset window", () => {
      reset();
      update(now());
    }, "quiet")), form, clock, tip,
    button("Plan work for this window →", () => planWindow(timing()), "lw-plan"),
    group("lw-export", save, consent,
      element("small", "One event per review. Owners and evidence stay out of the file. No invites are sent."), message));
  host.append(group("lw-layout", scheduleCard, tools), queue,
    details("How are reviews scheduled?",
      element("p", "Each slot holds independent owner reviews. Two reviews with the same owner, service or active dependency target need different slots. A review of the dependency itself also gets a separate slot."),
      element("p", "The planner fits the most eligible reviews, then uses the fewest slots. Ties favor the earliest cutoffs, then portfolio order. Each review needs current inputs through its closing time. A future observation in scope triggers a fresh check."),
      element("p", "Times round up to the minute. Each calendar download creates a separate snapshot. Recheck inputs before review and remove older events before importing a new file. Scheduling grants no approval.")));

  let scenarios, schedule;
  function reset() {
    names.checked = false;
    for (const [key, select] of Object.entries(selects)) select.value = String(defaults[key]);
    message.textContent = "";
  }

  function exportCalendar() {
    const stamp = now();
    if (Date.parse(stamp) > schedule.start || Date.parse(stamp) < Date.parse(schedule.asOf)) {
      update(stamp);
      message.textContent = "Window refreshed. Confirm the new UTC times before downloading.";
      return;
    }
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
    const file = waveCalendar(schedule, stamp, id, names.checked);
    const link = element("a");
    link.href = URL.createObjectURL(new Blob([file], { type: "text/calendar;charset=utf-8" }));
    link.download = "aegis-owner-reviews.ics";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    message.textContent = "Calendar prepared. Remove previous snapshots before importing.";
  }

  function review(row, scheduled) {
    const { service, build, environment, owner } = row.scenario;
    const link = button("", () => openReview(row.scenario), scheduled ? "lw-entry" : "lw-case");
    link.dataset.reviewIndex = String(row.index);
    link.setAttribute("aria-label", "Open review for " + service + " · " + build + " · " + environment);
    link.append(group("lw-name", element("span", "#" + (row.index + 1)), element("strong", service)),
      element("small", owner + " · " + build + " · " + environment));
    if (scheduled) link.append(element("small", "Recheck by " + utc(row.limit.time), "lw-recheck"));
    return link;
  }

  function showWindow(period, i) {
    const from = group("lw-time", element("span", "Slot " + (i + 1), "eyebrow"),
      element("strong", at(period.start) + " – " + at(period.end)),
      element("small", day(period.start) + (day(period.start) === day(period.end) ? "" : " – " + day(period.end))));
    const entries = group("lw-entries", ...period.entries.map(row => review(row, true)));
    return group("lw-slot", from, entries);
  }

  function showQueue(rows) {
    queue.replaceChildren();
    queue.hidden = !rows.length;
    if (!rows.length) return;
    const reasons = { hold: "On hold", defer: "Deferred", expires: "Recheck", capacity: "No slot" };
    const items = rows.map(row => group("lw-blocked", review(row, false),
      element("span", reasons[row.status], "lw-tag"), element("p", row.reasons.join(" "))));
    queue.append(group("surface block", element("h2", "Outside the window · " + rows.length), ...items));
  }

  function update(asOf) {
    // The portfolio clock refreshes while this view is open. Keep keyboard focus
    // on the same release even if it moves from the schedule to the queue.
    const focused = document.activeElement;
    const reviewIndex = host.contains(focused) ? focused.dataset.reviewIndex : undefined;
    const tipFocus = tip.contains(focused);
    message.textContent = "";
    const options = timing();
    try {
      schedule = planWaves(scenarios, asOf, options);
    } catch (error) {
      count.textContent = "Window unavailable";
      time.textContent = error.message;
      save.disabled = true;
      clock.textContent = "";
      board.replaceChildren();
      tip.replaceChildren();
      showQueue([]);
      return;
    }
    const { start, windows, scheduled, excluded, available, needed } = schedule;
    count.textContent = scheduled + " / " + scenarios.length + " scheduled";
    time.textContent = windows.length ?
      windows.length + (windows.length === 1 ? " slot" : " slots") + " · " +
      duration(windows.length * options.minutes) + " · Finish " + utc(windows.at(-1).end) :
      "No review fits this window. Check the reasons below.";
    clock.textContent = "First slot starts " + utc(start);
    board.replaceChildren(...windows.map(showWindow));
    if (!windows.length) {
      board.append(group("lw-empty", element("strong", "No tentative events"),
        element("p", "An eligible review needs valid evidence and policy through the end of its slot.", "sub")));
    }
    tip.replaceChildren();
    if (available > scheduled) {
      const more = available - scheduled;
      tip.append(button("Allow " + needed + " slots for " + more + " more " + (more === 1 ? "review" : "reviews"), () => {
        selects.slots.value = String(needed);
        selects.slots.focus({ preventScroll: true });
        update(now());
      }, "link"));
    } else if (options.delay && excluded.some(row => row.status === "expires")) {
      tip.append(button("Try the earliest start", () => {
        selects.delay.value = "0";
        selects.delay.focus({ preventScroll: true });
        update(now());
      }, "link"));
    } else {
      tip.append(element("small", "Each slot separates matching owners, services and active dependencies."));
    }
    save.disabled = !scheduled;
    showQueue(excluded);
    if (reviewIndex !== undefined) {
      host.querySelector('[data-review-index="' + reviewIndex + '"]')?.focus({ preventScroll: true });
    } else if (tipFocus) {
      (tip.querySelector("button") || selects.delay).focus({ preventScroll: true });
    }
  }
  return {
    reset,
    render(plan, proposed) {
      scenarios = plan.rows.map(row => proposed ? row.proposed : row.scenario);
      update(plan.rows[0].result.asOf);
    }
  };
}
