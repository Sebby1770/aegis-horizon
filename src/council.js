import { $, button, element, num, when } from "./review-view.js";
import { objectives, planFleet, releaseLabel, strategyNames } from "./fleet-model.js";
import { evidenceSnapshot } from "./evidence-desk.js";
import { simulateIncident } from "./incident-room.js";
import { planWaves } from "./launch-waves.js";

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
    navigate();
    location.hash = target;
  }, "quiet");
  const header = box("deck-header", element("strong", "Aegis Horizon   /   Decision meeting"),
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
    explore.textContent = "Open " + link.textContent;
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
    open(plan, settings, useProposal) {
      pages = buildSlides(plan, settings);
      navigate = useProposal;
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
