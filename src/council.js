import { $, button, element, num, when } from "./review-view.js";
import { objectives, planFleet, releaseLabel, strategyNames } from "./fleet-model.js";
import { evidenceSnapshot } from "./evidence-desk.js";
import { simulateIncident } from "./incident-room.js";
import { planWaves } from "./launch-waves.js";
import { windowSearch } from "./window-search.js";
import { latestDelay } from "./review-window.js";

function box(name, ...items) {
  const node = element("div", null, name);
  node.append(...items);
  return node;
}

export function renderPrompt(plan, settings) {
  const { rows, totals: t } = plan;
  const alternate = settings.objective === "review" ? "impact" : "review";
  const other = planFleet(rows.map(row => row.scenario), rows[0].result.asOf, { ...settings, objective: alternate });
  const b = other.totals;
  const question = b.eligibleAfter !== t.eligibleAfter ? "How many releases could reach review?" :
    "Where should the next engineer-day go?";
  const text = strategyNames[settings.objective] + " puts " + t.eligibleAfter + " of " + rows.length +
    " releases up for review. " + objectives[alternate] + " puts " + b.eligibleAfter +
    " up for review at the same budget, with " + num(b.after) + " modeled failures.";
  const link = element("a", "Compare plans →", "button");
  link.href = "#compare";
  $("decisionPrompt").replaceChildren(box("node-text", element("strong", question), element("small", text)), link);
}

function bars(rows, maximum) {
  const view = box("deck-bars");
  const max = maximum ?? Math.max(...rows.map(row => row[1]), 1);
  for (const [label, value, desc, active] of rows) {
    const bar = element("i");
    bar.style.width = Math.min(100, value / Math.max(1, max) * 100) + "%";
    const row = box("deck-bar" + (active ? " highlighted" : ""), element("span", label),
      box("deck-track", bar), element("strong", num(value)), element("small", desc));
    view.append(row);
  }
  return view;
}

function strip(rows) {
  return box("deck-strip", ...rows.map(([value, label]) =>
    box("deck-measure", element("strong", value), element("span", label))));
}

export function meetingData(plan, settings) {
  const rows = plan.rows;
  const scenarios = rows.map(row => row.scenario);
  const stamp = rows[0].result.asOf;
  const alternatives = Object.keys(objectives).map(key => {
    const option = settings.objective === key ? plan : planFleet(scenarios, stamp, { ...settings, objective: key });
    return { key, ...option.totals };
  });
  if (settings.objective === "custom") alternatives.unshift({ key: "custom", ...plan.totals });
  const proof = evidenceSnapshot(plan, true);
  const schedule = planWaves(rows.map(row => row.proposed), stamp);
  const incident = simulateIncident(plan, true);
  return { stamp, alternatives, proof, schedule, incident };
}

function buildSlides(plan, settings) {
  const { stamp, alternatives, proof, schedule, incident } = meetingData(plan, settings);
  const t = plan.totals, count = plan.rows.length;
  const heading = (plan.rows[0].scenario.synthetic ? "Synthetic exercise" : "Imported portfolio") +
    "   /   " + when(stamp) + "   /   " + strategyNames[settings.objective];
  const pages = [];
  function slide(section, title, text, chart, note, target) {
    const node = element("article", null, "deck-slide");
    node.append(box("deck-overline", element("span", "0" + (pages.length + 1) + "   /   " + section),
      element("span", heading)), element("h2", title), element("p", text, "deck-lead"), chart,
      element("p", note, "deck-note"));
    pages.push({ node, section, target });
  }
  const diff = t.before - t.after;
  slide("The proposal", num(diff) + " fewer modeled failures",
    "The proposal uses " + plan.daysUsed + " of " + settings.days + " engineer-days. " +
    t.withinAfter + " of " + count + " releases would meet their numerical limits. " +
    t.eligibleAfter + " qualify for owner review.",
    bars([["Current", t.before, t.eligibleBefore + " eligible"], ["Proposed", t.after, t.eligibleAfter + " eligible", true]]),
    "These totals add upper estimates for separate faults. They do not predict incident frequency or count unique users.", "allocation");
  slide("The trade-off", settings.objective === "custom" ? "Your mix and the three presets" : "One budget, three priorities",
    "Each strategy has " + settings.days + " engineer-days available and keeps " + settings.locked.length +
    " releases locked. Shorter bars mean fewer modeled failed requests.",
    bars(alternatives.map(item => [strategyNames[item.key], item.after,
      item.eligibleAfter + " eligible · " + item.withinAfter + " within limit", item.key === settings.objective]), t.before),
    plan.rows[0].scenario.synthetic ? "Exercise fixtures replay exposure evidence for isolation. Operational releases require separate scoped proof." :
      "The highlighted strategy is the working proposal. Compare plans to find the smallest budget that meets your goals.", "compare");
  slide("Evidence", proof.recoverable + " held for evidence alone",
    proof.recoverable ? "Owners need scoped observations that support the proposed exposure and recovery time." :
      "Review the remaining policy, budget and data requirements before making a decision.",
    strip([[proof.eligible, "Eligible now"], [proof.recoverable, "Evidence only"], [proof.blocked, "Other holds"], [proof.deferred, "Deferred"]]),
    "Even if every evidence gap is resolved, at most " + (proof.eligible + proof.recoverable) +
    " releases could reach owner review with the other inputs unchanged.", "evidence");
  const { optimized, list, parallel } = incident;
  const annotation = r => r.within + " of " + r.rows.length + " within limit";
  slide("Incident response", num(list.impact - optimized.impact) + " fewer failures by changing the order",
    optimized.rows.length ? "A separate drill assumes all active proposals encounter a fault together. Detection takes two minutes. Up to two teams roll back one service each at a time." :
      "There are no active releases in this portfolio. Deferred releases are excluded from the incident exercise.",
    bars([["In list order", list.impact, annotation(list)], ["Least failures", optimized.impact, annotation(optimized), true],
      ["Unlimited teams", parallel.impact, annotation(parallel)]]),
    "Rollback execution takes one fifth of each recovery target. This exercise does not establish that services will fail together.", "incident");
  const scheduleRows = schedule.windows.map(slot => box("deck-slot",
    element("strong", new Date(slot.start).toISOString().slice(5, 16).replace("T", " ") + " UTC"),
    element("span", slot.entries.map(entry => releaseLabel(entry.scenario, plan.rows)).join("   +   "))));
  slide("Next reviews", schedule.scheduled + " of " + count + " reviews fit the window",
    "Starting in 15 minutes, allow up to four 30-minute slots with two parallel reviewers. Each case needs valid evidence through the end of its slot.",
    scheduleRows.length ? box("deck-slots", ...scheduleRows) :
      box("deck-slots", element("strong", "No available reviews. Check the exclusion reasons in Launch windows.")),
    "Tentative schedule for the working proposal. Recheck evidence and availability with each owner. No deployment is authorized.", "waves");
  return pages;
}

const qty = (n, word) => num(n) + " " + word + (n === 1 ? "" : "s");
const utcTime = value => new Date(value).toISOString().slice(11, 16);
const utcDay = value => new Date(value).toISOString().slice(0, 10);
const stamp = value => new Date(value).toISOString().replace("T", " ").replace(/(:00)?\.000Z$|Z$/, "") + " UTC";
const ref = i => "R" + String(i + 1).padStart(2, "0");
const word = text => element("span", text);
const bold = text => element("strong", text);
const hint = text => element("small", text);

function allocationCard(title, plan, info, current) {
  const { active, schedule, issues } = info;
  const meter = box("rd-meter");
  meter.setAttribute("aria-hidden", "true");
  for (let i = 0; i < active; i++) meter.append(element("i", null, i < schedule.scheduled ? "in" : ""));
  const amount = num(plan.totals.after);
  return box("rd-allocation" + (current ? " rd-chosen" : ""),
    box("rd-label", word(title), hint(qty(plan.daysUsed, "engineer-day"))),
    box("rd-reviews", bold(schedule.scheduled), word("scheduled"), meter),
    box("rd-cost" + (amount.length > 12 ? " rd-long" : ""), bold(amount), hint("modeled failures")),
    hint(qty(plan.totals.eligibleAfter, "eligible release") + " · " +
      (active ? plan.totals.withinAfter + " of " + active + " within limit" : "All deferred")),
    ...(issues.length ? [element("small", issues.join(" · "), "rd-alert")] : []));
}

// Search the other ceiling policy at the same clock, preserving locks and the
// review window. Each row is the least effort for *at least* that many reviews.
function tradeoff(result) {
  const { working, selected, rows, options } = result;
  const limit = options.maxFailures ?? working.totals.after;
  const capped = options.maxFailures !== null;
  const other = windowSearch(working.rows.map(r => r.scenario), selected.schedule.asOf,
    { ...options, maxFailures: capped ? null : limit }).rows;
  const open = capped ? other : rows;
  const protectedRows = capped ? rows : other;
  const desired = selected.schedule.scheduled;
  const maximum = open.findLast(row => row).count;
  const indices = new Set([maximum, desired]);
  // A single allocation can cover multiple counts. Show where the price
  // changes, ending each flat stretch at its highest count.
  for (let i = maximum - 1; i >= 0 && indices.size < 4; i--) {
    if (open[i]?.days !== open[i + 1]?.days || protectedRows[i]?.days !== protectedRows[i + 1]?.days) indices.add(i);
  }
  const peak = Math.max(1, ...[...open, ...protectedRows].map(row => row?.days ?? 0));
  function price(row, active) {
    if (!row) return box("rd-price rd-miss", word("No qualifying plan"));
    const fill = element("i");
    fill.style.width = 100 * row.days / peak + "%";
    const line = box("rd-rule", fill);
    line.setAttribute("aria-hidden", "true");
    return box("rd-price" + (active ? " rd-current" : ""),
      box("rd-label", bold(qty(row.days, "day")), hint(num(row.impact) + " failures")), line);
  }
  const grid = box("rd-grid", box("rd-head", hint("At least"), hint("No ceiling"), hint(num(limit) + " ceiling")));
  for (const i of [...indices].sort((a, b) => a - b)) {
    grid.append(box("rd-tier" + (desired === i ? " rd-target" : ""),
      bold(qty(i, "review")), price(open[i], !capped), price(protectedRows[i], capped)));
  }
  const goal = protectedRows[maximum];
  const additional = goal && goal.days - options.days;
  const lead = !maximum ? "Even with no portfolio ceiling, no review fits this window." :
    !goal ? "The " + num(limit) + " ceiling rules out " + qty(maximum, "review") + " in this window at any budget." :
      "With a ceiling of " + num(limit) + ", scheduling " + qty(maximum, "review") + " takes at least " + qty(goal.days, "engineer-day") +
      (additional > 0 ? ". That is " + qty(additional, "day") + " beyond the budget." : ", within the available budget.");
  return { grid, lead };
}

function ownerWindow({ candidate, selected, options }) {
  const { schedule } = selected;
  const { windows, scheduled, synthetic } = schedule;
  const dense = windows.length > 4;
  const chart = box("rd-slots" + (dense ? " rd-dense" : ""));
  for (const slot of windows) {
    const group = box("rd-participants");
    for (const { index, scenario } of slot.entries) {
      const label = !dense && synthetic && scenario.service.length <= 26 ? " · " + scenario.service : "";
      group.append(word(ref(index) + label));
    }
    chart.append(box("rd-slot", box("rd-time", bold(utcTime(slot.start) + " – " + utcTime(slot.end)), hint(utcDay(slot.start))), group));
  }
  if (!scheduled) chart.append(bold("No eligible release fits before the window closes."));
  const delay = latestDelay(candidate, options, scheduled);
  const end = schedule.start + options.slots * options.minutes * 60000;
  const latest = scheduled && schedule.start + (delay - options.delay) * 60000;
  const lead = !scheduled ? "Check the hold reasons and test an earlier window." :
    "The latest start that preserves this count is " + stamp(latest) + ". Reviews may change slots when the start moves.";
  const note = qty(options.slots, "slot") + " of " + qty(options.minutes, "minute") + " · Up to " + options.parallel +
    " in parallel · Window closes " + stamp(end) + ". Complete the work before the first review.";
  return { chart, lead, note };
}

function followUp({ selected, candidate, working }) {
  const { windows, excluded, synthetic } = selected.schedule;
  const chart = box("rd-actions");
  function add(label, count, detail) {
    chart.append(box("rd-line", bold(count), word(label), hint(detail)));
  }
  const changed = candidate.rows.flatMap((row, index) => row.option.id !== working.rows[index].option.id ? [index] : []);
  const describe = (scenario, i) => synthetic && scenario.service.length <= 26 ? scenario.service : "Release " + (i + 1);
  if (changed.length && changed.length <= 2 && excluded.length <= 3) {
    for (const i of changed) {
      const { scenario, option } = candidate.rows[i];
      const work = option.days ? option.label + ". Allow " + qty(option.days, "engineer-day") + "." : "Keep current settings.";
      add(describe(scenario, i), ref(i), working.rows[i].option.label + " → " + work);
    }
  } else if (changed.length) add("Changed actions", changed.length, changed.map(ref).join(" · "));
  const groups = [
    ["hold", "On hold", "Resolve evidence, policy or budget gaps."],
    ["expires", "Recheck required", "Refresh inputs or move the meeting earlier."],
    ["capacity", "No slot", "Check owner conflicts and shared dependencies."],
    ["defer", "Deferred", "Reassess before scheduling."]
  ];
  for (const [status, label, task] of groups) {
    const items = excluded.filter(row => row.status === status);
    if (!items.length) continue;
    const [first] = items;
    const codes = synthetic && items.length === 1 && first.scenario.service.length <= 26 ?
      ref(first.index) + " · " + first.scenario.service : items.map(row => ref(row.index)).join(", ");
    const evidence = candidate.rows[first.index].projected.evidence;
    const expired = status === "hold" && items.length === 1 && evidence.some(e =>
      e.status === "expired" && !evidence.some(other => other.claim === e.claim && other.status === "current"));
    add(label, items.length, codes + ". " + (expired ? "Refresh expired evidence before review." : task));
  }
  const booked = windows.flatMap(w => w.entries).sort((a, b) => a.limit.time - b.limit.time);
  if (!excluded.length) add("Ready for owner review", booked.length,
    booked.map(r => ref(r.index)).join(" · ") + ". Confirm availability and stop conditions.");
  const first = booked[0]?.limit;
  const due = booked.filter(entry => entry.limit.time === first.time);
  const lead = first ? "Recheck " + qty(due.length, "scheduled release") + " by " + stamp(first.time) +
    ". " + first.label + " for " + ref(booked[0].index) + "." :
    "Revisit these releases before reserving time. No owner reviews are scheduled.";
  return { chart, lead };
}

function reviewSlides(result) {
  const { working, candidate, selected, baseline, options } = result;
  const { schedule } = selected;
  const pages = [];
  const heading = "Aegis Horizon   /   " + (schedule.synthetic ? "Synthetic exercise" : "Imported portfolio") + "   /   " + stamp(schedule.asOf);
  function slide(section, title, text, chart, note) {
    const node = element("article", null, "deck-slide rd-slide");
    node.append(box("deck-overline", word("0" + (pages.length + 1) + "   /   " + section), word(heading)),
      element("h2", title), element("p", text, "deck-lead"), chart, element("p", note, "deck-note"));
    pages.push({ node, section, target: "reviews" });
  }
  const diff = schedule.scheduled - baseline.schedule.scheduled;
  const failures = candidate.totals.after - working.totals.after;
  const outcome = diff ? "schedule " + Math.abs(diff) + (diff > 0 ? " more" : " fewer") +
    (Math.abs(diff) === 1 ? " review" : " reviews") : "keep the review count unchanged";
  const impact = failures ? "Modeled failures would " + (failures > 0 ? "rise" : "fall") + " by " + num(Math.abs(failures)) + "." :
    "The modeled failure total would stay the same.";
  slide("Funding decision", qty(schedule.scheduled, "review") + " for " + qty(candidate.daysUsed, "engineer-day"),
    "The candidate would " + outcome + ". " + impact,
    box("rd-pair", allocationCard("Working", working, baseline, false), allocationCard("Candidate", candidate, selected, true)),
    "Budget of " + qty(options.days, "engineer-day") + ". Totals add upper estimates from separate fault scenarios. Each owner must still decide.");
  const costs = tradeoff(result);
  slide("Failure ceiling", options.maxFailures === null ? "What if we cap failures?" : "The cost of the ceiling",
    costs.lead, costs.grid, "Minimum engineer-days by target. The highlighted row shows the selected count. " +
    (options.requireLimits ? "All active releases must fit their limits." : "Scheduled releases must fit their limits."));
  const timing = ownerWindow(result);
  slide("Review schedule", schedule.scheduled ? "Start at " + utcTime(schedule.start) + " UTC" : "No reviews scheduled",
    timing.lead, timing.chart, timing.note);
  const actions = followUp(result);
  slide("Owner actions", schedule.excluded.length ? qty(schedule.excluded.length, "release") + " outside the window" :
    "Every review fits", actions.lead, actions.chart,
    "Match release numbers to portfolio order. Recheck the agenda if evidence changes. No invitations sent or deployments authorized.");
  return pages;
}

export function createCouncil(dialog) {
  let pages, current, navigate;
  const progress = element("span", "", "eyebrow");
  const position = box("deck-progress");
  const contents = box("deck-pages");
  const closer = button("Close", () => dialog.close(), "quiet");
  const back = button("Previous", () => show(current - 1));
  const next = button("Next", () => show(current + 1), "primary");
  const explore = button("Explore", () => {
    const target = pages[current].target;
    dialog.close();
    navigate?.();
    location.hash = target;
  }, "quiet");
  const name = element("strong");
  const header = box("deck-header", name,
    box("row", button("Print slides", () => window.print(), "quiet"), closer));
  const footer = box("deck-footer", explore, position, box("row", progress, back, next));
  dialog.replaceChildren(header, contents, footer);
  function show(index) {
    current = Math.max(0, Math.min(index, pages.length - 1));
    for (const [i, page] of pages.entries()) {
      page.node.hidden = i !== current;
      position.children[i].setAttribute("aria-pressed", String(i === current));
    }
    back.disabled = current === 0;
    next.disabled = current === pages.length - 1;
    const link = document.querySelector('.room-nav a[href="#' + pages[current].target + '"]');
    explore.textContent = pages[current].target === "reviews" ? "Back to planner" : "Open " + link.textContent;
    progress.textContent = (current + 1) + " / " + pages.length;
    dialog.scrollTop = 0;
  }
  dialog.onkeydown = event => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      show(current + (event.key === "ArrowLeft" ? -1 : 1));
    }
  };
  contents.setAttribute("aria-live", "polite");
  return {
    open(plan, settings, useProposal, reviewResult) {
      const reviewing = Boolean(reviewResult?.candidate);
      name.textContent = reviewing ? "Review meeting" : "Aegis Horizon   /   Decision meeting";
      dialog.classList.toggle("rd-meeting", reviewing);
      dialog.setAttribute("aria-label", reviewing ? "Review meeting" : "Portfolio presentation");
      pages = reviewing ? reviewSlides(reviewResult) : buildSlides(plan, settings);
      navigate = reviewing ? null : useProposal;
      contents.replaceChildren(...pages.map(page => page.node));
      position.replaceChildren(...pages.map((page, i) => {
        const dot = button("", () => show(i));
        dot.setAttribute("aria-label", page.section);
        return dot;
      }));
      show(0);
      dialog.showModal();
    }
  };
}
