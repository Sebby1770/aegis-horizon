import { bindCommandFiles } from "./command-files.js";
import { $, download, notify, now } from "./review-view.js";
import { createFleet, strategyNames, planFleet } from "./fleet-model.js";
import { createAssuranceLab } from "./assurance-lab.js";
import { createRolloutReplay } from "./rollout-replay.js";
import { openWorkingReview } from "./review-handoff.js";
import { renderOverview, renderStats } from "./decision-map.js";
import { createPlanner, renderBrief } from "./command-plan.js";

import { createComparison } from "./strategy.js";
import { createReviewPlanner, reviewOutlook } from "./review-planner.js";
import { reviewDefaults } from "./review-window.js";
import { createWaves } from "./launch-waves.js";
import { createEvidenceDesk } from "./evidence-desk.js";
import { createIncidentRoom } from "./incident-room.js";
import { createCanary } from "./canary.js";
import { createReserve } from "./reserve.js";
import { createStages } from "./rollout-stages.js";
import { portfolioReport } from "./portfolio-report.js";
import { createOutlook } from "./outlook.js";
import { createStressSweep } from "./stress-sweep.js";
import { createEditor } from "./portfolio-editor.js";
import { createCouncil, renderPrompt } from "./council.js";

const titles = { overview: "Release command", allocation: "Allocation", compare: "Compare plans",
  reserve: "Stress planner", stages: "Rollout stages", sweep: "Stress sweep", canary: "Canary monitor",
  reviews: "Review planner", evidence: "Evidence desk", waves: "Launch windows", stress: "Stress test", replay: "Rollout replay", incident: "Incident room" };
const tabs = Object.keys(titles);
const defaults = () => ({ days: 8, objective: "limits", locked: [] });
let settings = defaults();
let releases = createFleet(now());
let plan = planFleet(releases, now(), settings);
let selected = 0;
let proposed = false;
let active;
const scenarioToggle = $("showBase").parentNode;
const mapHead = scenarioToggle.parentNode;
const picker = $("servicePicker");
const lab = createAssuranceLab($("stress"), openReview);
const replay = createRolloutReplay($("replay"));
const planner = createPlanner($("allocation"), updatePlan, openReview, () => {
  setView(true);
  location.hash = "overview";
});
const controls = { select, chart: "map" };
for (const chart of ["map", "rank", "margin"]) {
  $(chart + "View").onclick = () => { controls.chart = chart; render(); };
}
const comparison = createComparison($("compare"), update => {
  proposed = true;
  updatePlan(update);
  notify("Plan B is now the working proposal. Your previous plan is available in B.");
}, () => reviews.preferences());
const reviews = createReviewPlanner($("reviews"), config => {
  const stress = comparison.stress(), goals = comparison.goals();
  if (stress && !goals) {
    notify("Correct the stress targets in Compare plans before previewing the schedule.");
    return;
  }
  comparison.reset(config, stress, goals);
  location.hash = "compare";
}, openReview, enabled => { $("presentMeeting").disabled = !enabled; });
const waves = createWaves($("waves"), openReview, timing => {
  reviews.reset({ ...(reviews.preferences() || reviewDefaults(settings.days)), ...timing });
  location.hash = "reviews";
});
const evidence = createEvidenceDesk($("evidence"), openReview);
const incident = createIncidentRoom($("incident"));
const council = createCouncil($("meeting"));
const reserve = createReserve($("reserve"), (config, shock, goals) => {
  comparison.reset(config, shock, goals);
  location.hash = "compare";
});
function planStress(shock) {
  reserve.setShock(shock);
  location.hash = "reserve";
}
const stages = createStages($("stages"), openReview);
const outlook = createOutlook(planStress, index => {
  proposed = true;
  controls.chart = "margin";
  select(index);
  $("marginPanel").scrollIntoView({ block: "nearest" });
  $("hmTraffic")?.focus({ preventScroll: true });
});
const sweep = createStressSweep($("sweep"), openReview, planStress);
const canary = createCanary($("canary"));
const portfolioViews = { evidence, waves, sweep, incident };

function pausePlayback() {
  replay.pause();
  incident.pause();
  canary.pause();
  stages.pause();
}
if ($("editPortfolio")) {
  const editor = createEditor($("portfolioEditor"), scenarios => load(scenarios));
  $("editPortfolio").onclick = () => {
    pausePlayback();
    refresh();
    editor.open(plan);
  };
}
const filters = { query: "", status: "all" };

function showRelease() {
  const row = plan.rows[selected];
  return proposed ? [row.proposed, row.projected] : [row.scenario, row.result];
}

function openReview(scenario) {
  openWorkingReview(scenario, message => {
    $("handoffIssue").textContent = message;
    $("handoffDownload").onclick = () => download("aegis-release.json", scenario);
    if (!$("relayError").open) $("relayError").showModal();
  });
}

function updatePlan(update) {
  const next = { ...settings, ...update };
  if (next.objective !== "custom") delete next.actions;
  plan = planFleet(releases, now(), next);
  settings = next;
  render();
}

function setView(useProposal) {
  if (proposed === useProposal) return;
  proposed = useProposal;
  render();
}

function select(index, focus = false) {
  selected = (index + releases.length) % releases.length;
  render();
  if (focus) {
    $("selectedRelease").querySelector("h2").focus({ preventScroll: true });
    $("selectedRelease").parentNode.scrollIntoView({ block: "nearest" });
  }
}

function render() {
  $("pageTitle").textContent = titles[active];
  $("presentPortfolio").hidden = active === "reviews";
  $("presentMeeting").disabled = false;
  $("activeStrategy").textContent = strategyNames[settings.objective];
  $("activeCapacity").textContent = plan.daysUsed + " / " + settings.days + " days · " + settings.locked.length + " locked";
  $("sourceBadge").textContent = releases[0].synthetic ? "Synthetic exercise" : "Imported data";
  $("releaseCount").textContent = releases.length + (releases.length === 1 ? " release" : " releases");
  $("showBase").setAttribute("aria-pressed", String(!proposed));
  $("showPlan").setAttribute("aria-pressed", String(proposed));
  picker.value = String(selected);
  const detail = active === "stress" || active === "replay" || active === "stages" || active === "canary";
  picker.parentNode.hidden = !detail;
  const host = detail || Object.hasOwn(portfolioViews, active) ? picker.parentNode.parentNode : mapHead;
  if (scenarioToggle.parentNode !== host) host.insertBefore(scenarioToggle, host === mapHead ? null : $("presentMeeting"));
  $("scopeMode").hidden = $("summaryStats").hidden = active !== "overview";
  $("scopeMode").textContent = proposed ? "Proposed" : "Current";
  if (active === "overview") {
    renderStats(plan, proposed, settings);
    renderOverview(plan, selected, proposed, filters, controls);
    renderPrompt(plan, settings);
    outlook.render(plan, selected, proposed, controls.chart);
    reviewOutlook($("rpOutlook"), plan, reviews.preferences() || reviewDefaults(settings.days));
  }
  if (active === "allocation") planner.render(plan, settings);
  if (active === "compare") comparison.render(plan, settings);
  if (active === "reserve") reserve.render(plan, settings);
  if (active === "reviews") reviews.render(plan, settings);
  if (active === "stages") stages.render(...showRelease());
  portfolioViews[active]?.render(plan, proposed);
  if (active === "canary") canary.render(...showRelease());
  if (active === "stress") lab.render(...showRelease());
  if (active === "replay") replay.render(...showRelease());
  if ($("council").open) renderBrief(plan, settings);
}

function revealView() {
  const nav = document.querySelector(".room-nav");
  const link = nav.querySelector("a[aria-current]");
  if (!link || nav.scrollWidth <= nav.clientWidth) return;
  nav.scrollLeft = link.getBoundingClientRect().left - nav.getBoundingClientRect().left +
    nav.scrollLeft - 4;
}
window.addEventListener("resize", revealView);
const rail = document.querySelector(".room-nav");
function showOverflow() {
  rail.classList.toggle("more-left", rail.scrollLeft > 4);
  rail.classList.toggle("more-right", rail.scrollWidth - rail.clientWidth - rail.scrollLeft > 4);
}
rail.addEventListener("scroll", showOverflow, { passive: true });
window.addEventListener("resize", showOverflow);

function navigate() {
  const hash = location.hash.slice(1);
  // Preserve shared twin postures and old studio anchors, including Pages subpaths.
  if (!document.body.hasAttribute("data-portable") &&
      (new URLSearchParams(hash).has("s") || ["twin", "mission-controls", "posture", "briefing"].includes(hash))) {
    location.replace("./studio.html" + location.search + location.hash);
    return;
  }
  if (active && active !== hash) {
    notify();
    if (active === "reviews") reviews.clearConsent();
  }
  active = tabs.includes(hash) ? hash : "overview";
  for (const name of tabs) $(name).hidden = name !== active;
  for (const el of document.querySelectorAll(".room-nav a")) {
    if (el.hash === "#" + active) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  }
  revealView();
  showOverflow();
  pausePlayback();
  plan = planFleet(releases, now(), settings);
  render();
  if (hash !== "content") window.scrollTo(0, 0);
}

function load(scenarios, session) {
  releases = scenarios;
  settings = session?.settings ?? defaults();
  controls.chart = "map";
  reserve.reset();
  reviews.reset(session?.review);
  outlook.reset();
  stages.reset();
  comparison.reset(session?.comparison, session?.stress, session?.goals);
  if (session?.stress) reserve.setShock(session.stress, session.goals);
  canary.reset();
  for (const view of Object.values(portfolioViews)) view.reset();
  selected = 0;
  proposed = false;
  filters.query = $("filterText").value = "";
  filters.status = $("filterStatus").value = "all";
  picker.replaceChildren(...releases.map((row, i) => new Option(row.service + " · " + row.build + " · " + row.environment, i)));
  notify();
  location.hash = "overview";
  navigate();
}

function refresh() {
  const next = planFleet(releases, now(), settings);
  const last = Date.parse(plan.rows[0].result.asOf);
  const current = Date.parse(next.rows[0].result.asOf);
  const crossed = stamp => (Date.parse(stamp) <= last) !== (Date.parse(stamp) <= current);
  // Plan B or another objective can rely on a record outside plan A's scope.
  const changed = releases.some(s => s.evidence.some(row => crossed(row.reviewedAt) || crossed(row.expiresAt))) ||
    next.rows.some((row, i) => ["result", "projected"].some(field => {
    const a = row[field], b = plan.rows[i][field];
    return a.status !== b.status || a.reasons.join() !== b.reasons.join() ||
      a.evidence.some((e, j) => e.status !== b.evidence[j]?.status);
  }));
  plan = next;
  if (changed || (active === "reviews" && Math.ceil(current / 60000) !== Math.ceil(last / 60000)) ||
      active === "evidence" || active === "waves" || active === "canary") render();
  else if (active === "compare") comparison.recheck(next);
  else if (active === "overview") reviewOutlook($("rpOutlook"), plan, reviews.preferences() || reviewDefaults(settings.days));
}
picker.onchange = () => select(+picker.value);
$("showBase").onclick = () => setView(false);
$("showPlan").onclick = () => setView(true);
$("prevRelease").onclick = () => select(selected - 1);
$("nextRelease").onclick = () => select(selected + 1);
$("reviewSelected").onclick = () => openReview(showRelease()[0]);
$("filterText").oninput = e => { filters.query = e.target.value; render(); };
$("filterStatus").onchange = e => { filters.status = e.target.value; render(); };
$("presentMeeting").onclick = () => {
  pausePlayback();
  refresh();
  if (active === "reviews") {
    const result = reviews.result();
    if (result?.candidate) council.open(result.working, settings, () => {}, result);
    return;
  }
  council.open(plan, settings, () => { proposed = true; render(); });
};
$("presentPortfolio").onclick = () => {
  pausePlayback();
  refresh();
  renderBrief(plan, settings);
  $("council").showModal();
};
$("printBrief").onclick = () => { refresh(); renderBrief(plan, settings); window.print(); };
$("editPlan").onclick = () => $("council").close();
for (const button of document.querySelectorAll("[data-dismiss]")) button.onclick = () => button.closest("dialog").close();
window.addEventListener("hashchange", navigate);
window.addEventListener("focus", refresh);
window.setInterval(refresh, 30000);
document.addEventListener("visibilitychange", () => { if (document.hidden) pausePlayback(); else refresh(); });
picker.replaceChildren(...releases.map((row, i) => new Option(row.service + " · " + row.build + " · " + row.environment, i)));
navigate();
bindCommandFiles({ getPlan: () => { refresh(); return plan; }, load,
  getSettings: () => ({ settings, comparison: comparison.settings(settings), stress: comparison.stress(), goals: comparison.goals(), review: reviews.preferences() }) });
$("saveReport").onclick = () => {
  const consent = $("includeReportNames");
  const include = Boolean(consent?.checked);
  if (consent) consent.checked = false;
  try {
    pausePlayback();
    refresh();
    const html = portfolioReport(plan, settings, comparison.settings(settings), include, comparison.stress());
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    link.href = url;
    link.download = "aegis-decision-report.html";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $("exportDialog")?.close();
    notify(include ? "Named report prepared. Review before sharing." : "Report prepared without names. Review before sharing.");
  } catch (error) {
    if ($("exportError")) $("exportError").textContent = error.message;
    else notify(error.message);
  }
};
window.addEventListener("load", () => {
  if (tabs.includes(location.hash.slice(1))) requestAnimationFrame(() => window.scrollTo(0, 0));
});

// The finder searches only this tab's working copies. No query goes in the URL.
const finder = $("finder");
const jump = $("jumpInput");
const matches = $("jumpResults");
function searchWorkspace() {
  const query = jump.value.toLowerCase().trim();
  const views = tabs.map(id => ({ name: id === "overview" ? "Overview" : titles[id], hint: "View", id }));
  const items = releases.map((s, i) => ({ name: s.service, hint: s.build + " · " + s.environment + " · " + s.owner, id: "overview", i }));
  const results = [...views, ...items].filter(item => (item.name + " " + item.hint).toLowerCase().includes(query));
  matches.replaceChildren(...results.map(({ name, hint, id, i }) => {
    const control = document.createElement("button");
    control.textContent = name;
    const meta = document.createElement("small");
    meta.textContent = hint;
    control.append(meta);
    control.onclick = () => {
      finder.close();
      if (i !== undefined) selected = i;
      if (location.hash === "#" + id) navigate();
      else location.hash = id;
      if (i !== undefined) requestAnimationFrame(() => {
        const heading = $("selectedRelease").querySelector("h2");
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: "nearest" });
      });
    };
    return control;
  }));
  if (!results.length) matches.textContent = "No matching views or releases.";
  matches.firstElementChild?.classList.add("first");
}
$("quickFind").onclick = () => {
  jump.value = "";
  searchWorkspace();
  finder.showModal();
  jump.focus();
};
$("mobileFind").onclick = () => $("quickFind").click();
jump.oninput = searchWorkspace;
finder.onkeydown = event => {
  if (event.target === jump && event.key === "Enter") {
    event.preventDefault();
    matches.firstElementChild?.click();
  } else if (["ArrowUp", "ArrowDown"].includes(event.key)) {
    const down = event.key === "ArrowDown";
    const row = document.activeElement;
    event.preventDefault();
    if (matches.contains(row)) (down ? row.nextElementSibling ?? jump : row.previousElementSibling ?? jump).focus();
    else (down ? matches.firstElementChild : matches.lastElementChild)?.focus();
  }
};
document.addEventListener("keydown", event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    $("quickFind").click();
  }
});
