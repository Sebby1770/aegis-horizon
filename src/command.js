import { bindCommandFiles } from "./command-files.js";
import { $, download, notify, now } from "./review-view.js";
import { createFleet, planFleet } from "./fleet-model.js";
import { createAssuranceLab } from "./assurance-lab.js";
import { createRolloutReplay } from "./rollout-replay.js";
import { openWorkingReview } from "./review-handoff.js";
import { renderOverview, renderStats } from "./decision-map.js";
import { createPlanner, renderBrief } from "./command-plan.js";

const tabs = ["overview", "allocation", "stress", "replay"];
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
const controls = { select };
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
  settings = { ...settings, ...update };
  plan = planFleet(releases, now(), settings);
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
  $("sourceBadge").textContent = releases[0].synthetic ? "Synthetic exercise" : "Imported data";
  $("releaseCount").textContent = releases.length + (releases.length === 1 ? " release" : " releases");
  $("showBase").setAttribute("aria-pressed", String(!proposed));
  $("showPlan").setAttribute("aria-pressed", String(proposed));
  picker.value = String(selected);
  const detail = active === "stress" || active === "replay";
  picker.parentNode.hidden = !detail;
  const host = detail ? picker.parentNode.parentNode : mapHead;
  if (scenarioToggle.parentNode !== host) host.insertBefore(scenarioToggle, detail ? $("presentPortfolio") : null);
  $("summaryStats").hidden = detail || active === "allocation";
  if (active === "overview") {
    renderStats(plan, proposed, settings);
    renderOverview(plan, selected, proposed, filters, controls);
  }
  if (active === "allocation") planner.render(plan, settings);
  if (active === "stress") lab.render(...showRelease());
  if (active === "replay") replay.render(...showRelease());
  if ($("council").open) renderBrief(plan, settings);
}

function navigate() {
  const hash = location.hash.slice(1);
  // Preserve shared twin postures and old studio anchors, including Pages subpaths.
  if (!document.body.hasAttribute("data-portable") &&
      (new URLSearchParams(hash).has("s") || ["twin", "mission-controls", "posture", "briefing"].includes(hash))) {
    location.replace("./studio.html" + location.search + location.hash);
    return;
  }
  active = tabs.includes(hash) ? hash : "overview";
  for (const name of tabs) $(name).hidden = name !== active;
  for (const el of document.querySelectorAll(".room-nav a")) {
    if (el.hash === "#" + active) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  }
  replay.pause();
  plan = planFleet(releases, now(), settings);
  render();
  if (hash !== "content") window.scrollTo(0, 0);
}

function load(scenarios) {
  releases = scenarios;
  settings = defaults();
  selected = 0;
  proposed = false;
  filters.query = $("filterText").value = "";
  filters.status = $("filterStatus").value = "all";
  picker.replaceChildren(...releases.map((row, i) => new Option(row.service + " · " + row.build, i)));
  notify();
  location.hash = "overview";
  navigate();
}

function refresh() {
  const next = planFleet(releases, now(), settings);
  const changed = next.rows.some((row, i) => ["result", "projected"].some(field => {
    const a = row[field], b = plan.rows[i][field];
    return a.status !== b.status || a.reasons.join() !== b.reasons.join() ||
      a.evidence.some((e, j) => e.status !== b.evidence[j]?.status);
  }));
  plan = next;
  if (changed) render();
}
picker.onchange = () => select(+picker.value);
$("showBase").onclick = () => setView(false);
$("showPlan").onclick = () => setView(true);
$("prevRelease").onclick = () => select(selected - 1);
$("nextRelease").onclick = () => select(selected + 1);
$("reviewSelected").onclick = () => openReview(showRelease()[0]);
$("filterText").oninput = e => { filters.query = e.target.value; render(); };
$("filterStatus").onchange = e => { filters.status = e.target.value; render(); };
$("presentPortfolio").onclick = () => {
  replay.pause();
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
document.addEventListener("visibilitychange", () => document.hidden ? replay.pause() : refresh());
picker.replaceChildren(...releases.map((row, i) => new Option(row.service + " · " + row.build, i)));
navigate();
bindCommandFiles({ getPlan: () => { refresh(); return plan; }, load });
window.addEventListener("load", () => {
  if (tabs.includes(location.hash.slice(1))) requestAnimationFrame(() => window.scrollTo(0, 0));
});
