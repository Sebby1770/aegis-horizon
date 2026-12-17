import { receiveWorkingReview } from "./review-handoff.js";
import { createBriefing } from "./briefing.js";
import { createRecoveryCurve } from "./recovery-curve.js";
import { createWorkbench } from "./scenario-workbench.js";
import { bindPlanning } from "./pilot-planning.js";
import { bindHistorical } from "./historical.js";
import { createScenario, evaluateScenario, policyPack, previewImport, withMode, withRehearsal } from "./release-model.js";
import { $, button, details, download, drawExposure, element, facts, modes, notify, now, num, pct, range, readFile, table, verdicts, when } from "./review-view.js";
import { bindJournal, refreshJournal, selectedRecord, unlinkRevision } from "./review-journal.js";
import { managedSummary } from "./review-records.js";
import { bindManagedReviews } from "../managed/client.js";

let scenario = createScenario("shared", now());
let baseline = scenario;
let result;
let pendingInput;
let suggestedReview = Date.now() + 86400000;
let fileGeneration = 0;

function switchWorkspace() {
  const hash = location.hash.slice(1);
  const selected = ["portfolio", "pilot"].includes(hash) ? hash : "review";
  for (const id of ["review", "portfolio", "pilot"]) $(id).hidden = selected !== id;
  for (const link of document.querySelectorAll(".mast nav a")) {
    if (link.hash === "#" + selected) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (selected === "review") {
    drawExposure(scenario, result);
    if (!["workbench", "choices", "invest", "proof"].includes(hash)) window.scrollTo(0, 0);
    if (hash === "brief") briefing.open();
  } else {
    window.scrollTo(0, 0);
    refreshJournal();
  }
}

function chooseMode(mode) {
  if (mode === scenario.mode) return;
  const next = withMode(scenario, mode);
  const { issues } = evaluateScenario(next, now());
  if (issues.length) return notify(issues.join(" "));
  setScenario(next);
}

// Scenarios are replaced on edit. History never crosses release or revision boundaries.
const past = [], future = [];
let gesture;
for (const id of ["duration", "curve"]) {
  $(id).addEventListener("pointerdown", event => {
    if (event.button === 0 && event.isPrimary) gesture = { pointer: event.pointerId, captured: false };
  }, true);
}
for (const type of ["pointerup", "pointercancel"]) {
  window.addEventListener(type, event => {
    if (event.pointerId === gesture?.pointer) gesture = null;
  }, true);
}

function setScenario(next, original = false) {
  if (original || next.connectorError !== scenario.connectorError) {
    past.length = future.length = 0;
    gesture = null;
  } else {
    if (!gesture?.captured) {
      past.push(scenario);
      if (past.length > 40) past.shift();
      if (gesture) gesture.captured = true;
    }
    future.length = 0;
  }
  scenario = next;
  if (original) {
    baseline = next;
    suggestedReview = Date.now() + 86400000;
  }
  render();
}

function moveEdit(from, to) {
  if (!from.length) return;
  gesture = null;
  to.push(scenario);
  scenario = from.pop();
  render();
}
$("undo").onclick = () => moveEdit(past, future);
$("redo").onclick = () => moveEdit(future, past);
window.addEventListener("keydown", event => {
  if (event.defaultPrevented || event.altKey || !(event.ctrlKey || event.metaKey) ||
      event.key.toLowerCase() !== "z" || $("review").hidden || document.querySelector("dialog[open]") ||
      event.target.closest?.("input:not([type=range]), textarea, select, [contenteditable]")) return;
  event.preventDefault();
  $(event.shiftKey ? "redo" : "undo").click();
});

function selectChart(recovery) {
  $("showCurve").setAttribute("aria-pressed", String(recovery));
  $("showExposure").setAttribute("aria-pressed", String(!recovery));
  $("curve").hidden = !recovery;
  $("exposure").hidden = recovery;
  if (recovery) curve.render(scenario, result);
  else drawExposure(scenario, result);
}
$("showCurve").onclick = () => selectChart(true);
$("showExposure").onclick = () => selectChart(false);

function renderImpact() {
  const a = result;
  const s = scenario;
  $("origin").textContent = s.synthetic ? "Synthetic exercise" : "Imported data";
  $("service").textContent = s.service;
  $("build").textContent = s.build + " · " + s.environment;
  $("owner").textContent = "Owner · " + s.owner + "   /   " + s.policy.owner + " policy v" + s.policy.version +
    "   /   Review by " + when(suggestedReview) + " (proposed)";
  $("summary").dataset.tone = a.status;
  $("headline").textContent = verdicts[a.status];
  $("reason").textContent = a.reasons.length ? a.reasons.join(" ") :
    "The reviewed scope and recovery fit the release limit. The release owner makes the final call.";
  $("loss").textContent = range(a.impactMin, a.impact);
  $("delta").textContent = a.headroom === 0 ? "At the limit" :
    num(Math.abs(a.headroom)) + (a.headroom < 0 ? " over limit" : " below limit");
  const scale = Math.max(a.remaining, a.impact, 1);
  $("summary").style.setProperty("--bar", pct(a.impact / scale * 100));
  $("summary").style.setProperty("--cap", pct(a.cap / scale * 100));
  $("limit").textContent = num(a.cap) + " limit";
  $("remaining").textContent = num(a.remaining) + " budget remaining";
  $("scopeLabel").textContent = range(a.exposureMinPct, a.exposurePct) + "% effective exposure";
  const shared = s.dependencies.find(edge => edge.shared);
  const sharedName = shared?.to ?? "Shared dependency";
  $("rolloutLabel").textContent = sharedName;
  const contexts = {
    shared: pct(s.rolloutPct) + " of traffic receives the change. " + sharedName + " brings the exposed share to " +
      range(a.exposureMinPct, a.exposurePct) + "% after accounting for overlap.",
    isolated: "Isolation limits exposure to the " + pct(s.rolloutPct) + " rollout cohort. The isolation claim needs scoped rehearsal evidence.",
    full: "A full launch exposes all eligible traffic to the modeled fault.",
    defer: "Deferral avoids exposure from this change. The release team still owns the next review."
  };
  $("flowText").textContent = contexts[s.mode];
  $("scopeSource").textContent = "Exposure source · " + s.sources.scope + " · " +
    (s.overlapPct == null ? "Overlap unknown" : pct(s.overlapPct) + " cohort overlap");
  drawExposure(s, a);
  const edgeRows = a.dependencies.map(edge => {
    const path = element("div", edge.from + " → " + edge.to);
    path.append(element("small", edge.source + " · " + (edge.required ? "Required" : "Optional") +
      " · " + pct(edge.fallbackPct) + " fallback capacity"));
    const control = edge.shared ? button("Model sharing", () => chooseMode("shared")) :
      edge.required ? button("Model isolation", () => chooseMode("isolated")) : "Optional";
    if (typeof control !== "string") control.disabled = !s.rolloutPct;
    return [path, edge.active ? "In scope" : "Excluded", control];
  });
  $("edges").replaceChildren(table(["Dependency", "Path", "Scenario"], edgeRows));
  for (const control of $("modes").querySelectorAll("[data-mode]")) {
    control.disabled = !s.rolloutPct;
    control.setAttribute("aria-pressed", String(control.dataset.mode === s.mode));
  }
  $("duration").min = Math.min(1, s.recoveryMin);
  $("rangeMin").textContent = num(+$("duration").min) + " min";
  $("duration").step = Number.isInteger(s.recoveryMin) ? 1 : "any";
  $("duration").max = Math.max(60, Math.ceil(s.recoveryMin));
  $("duration").value = s.recoveryMin;
  $("rangeMax").textContent = $("duration").max + " min";
  $("minutes").textContent = num(s.recoveryMin) + " min";
  $("duration").setAttribute("aria-valuetext", $("minutes").textContent);
  const before = evaluateScenario(baseline, a.asOf);
  const limits = [
    ["Eligible traffic", num(s.rpm) + " req/min"],
    ["Failure within exposed traffic", pct(s.failurePct)],
    ["Maximum exposure at this duration", pct(+a.allowedExposurePct.toFixed(3))]
  ];
  if (before.impact !== a.impact) limits.push(["Original impact", num(before.impact) + " failed requests"]);
  $("thresholds").replaceChildren(facts(limits));
  const changes = [];
  if (s.mode !== baseline.mode) changes.push(["Rollout", modes[baseline.mode] + " → " + modes[s.mode]]);
  for (const [key, label] of [...fields, ["capacityDays", "Engineer-days"]]) {
    const read = obj => key.split(".").reduce((v, k) => v[k], obj) ?? "Unknown";
    if (read(s) !== read(baseline)) changes.push([label, read(baseline) + " → " + read(s)]);
  }
  $("changes").replaceChildren();
  if (changes.length) $("changes").append(details("Changes since opening · " + changes.length,
    facts(changes), element("p", verdicts[before.status] + " → " + verdicts[a.status])));
}

function renderChoices() {
  $("alternatives").replaceChildren(table(["Rollout", "Exposure", "Modeled failures", "Review result", "Selection"],
    result.alternatives.map(row => {
      const alternate = evaluateScenario(withMode(scenario, row.mode), result.asOf);
      const picked = scenario.mode === row.mode;
      const control = button(picked ? "Selected" : "Model option", () => {
        chooseMode(row.mode);
        $("headline").focus({ preventScroll: true });
        $("headline").scrollIntoView({ block: "center" });
      });
      control.disabled = picked || alternate.issues.length > 0;
      if (alternate.issues.length) control.title = alternate.issues.join(" ");
      control.setAttribute("aria-label", (picked ? "Selected " : "Model ") + modes[row.mode]);
      return [modes[row.mode], range(row.exposureMinPct, row.exposurePct) + "%",
        range(row.impactMin, row.impact), verdicts[alternate.status], control];
    })));
  $("capacity").value = scenario.capacityDays;
  if (scenario.mode === "defer") {
    $("investments").replaceChildren();
    $("constraint").textContent = "Choose a rollout before comparing interventions.";
    return;
  }
  $("investments").replaceChildren(table(["Intervention", "Days", "Exposure", "Restore", "Failures", "Capacity and cost"],
    result.options.map(option => {
      const state = option.pareto ? "Efficient choice" : option.reasons.join(" ");
      const name = element("div", option.label);
      if (option.id !== "current" && option.feasible) {
        name.append(element("small", ""), button("Try " + option.label.toLowerCase(), () => {
          const isolate = option.id === "both" || option.id === "isolate";
          const changed = isolate ? withMode(scenario, "isolated") : scenario;
          setScenario({ ...changed, recoveryMin: option.recoveryMin });
          $("headline").focus({ preventScroll: true });
          $("headline").scrollIntoView({ block: "center" });
        }, "link"));
      }
      return [name, num(option.days), pct(option.exposurePct), num(option.recoveryMin) + " min", num(option.impact), state];
    })));
  const possible = result.options.filter(o => o.impact <= result.cap && result.cap > 0 &&
    (scenario.rolloutPct || !["isolate", "both"].includes(o.id)));
  const minimum = Math.min(...possible.map(o => o.days));
  $("constraint").textContent = !possible.length ? "No modeled intervention fits this limit. Defer and review the policy with its owner." :
    minimum > scenario.capacityDays ? "Hold. The least costly option needs " + num(minimum - scenario.capacityDays) + " more engineer-days." :
    "Efficient choices balance lower effort and fewer failed requests. Evidence checks still apply.";
}

function renderProof() {
  const a = result;
  const count = new Set(a.evidence.filter(row => row.status === "current").map(row => row.claim)).size;
  $("readiness").textContent = count + " / 2 claims supported";
  $("rehearsal").hidden = !scenario.synthetic;
  $("observations").replaceChildren(table(["Claim", "Observation", "Reviewer", "Expires", "Status"],
    a.evidence.map(row => {
      const provenance = row.digest ? details("Source & scope",
        element("p", row.source + " · " + row.service + " · " + row.build + " · " + row.environment + " · " + row.mode),
        element("p", "Observed " + when(row.observedAt) + " · Reviewed " + when(row.reviewedAt)),
        element("code", "SHA-256 " + row.digest), element("p", row.rationale ?? row.reason)) : null;
      const claim = element("div", row.claim === "scope" ? "Exposure" : "Recovery");
      if (provenance) claim.append(provenance);
      const status = element("div", row.status, row.status === "current" ? "good" : "warn");
      if (row.status !== "current") status.append(element("small", row.reason));
      return [claim, row.value == null ? "Unknown" : num(row.value) + (row.unit === "percent" ? "%" : " min"),
        row.reviewer ?? "—", row.expiresAt ? when(row.expiresAt) : "—", status];
    })));
  for (const claim of ["scope", "recovery"]) {
    const conflicts = a.evidence.filter(row => row.status === "conflict" && row.claim === claim);
    if (conflicts.length) $("observations").append(button("Resolve " + claim + " conflict", () => resolveConflict(conflicts)));
  }
}

function resolveConflict(conflicts) {
  const form = $("resolve");
  form.reset();
  const error = form.querySelector("[role=alert]");
  error.textContent = "";
  form.elements.preferred.replaceChildren(...conflicts.map(row => new Option(
    num(row.value) + " " + row.unit + " · " + row.id + " · " + row.reviewer, row.id)));
  form.onsubmit = event => {
    event.preventDefault();
    const { preferred, reviewer, rationale } = Object.fromEntries(new FormData(form));
    const reviewedAt = now();
    const accepted = scenario.evidence.find(row => row.id === preferred);
    const replacements = conflicts.filter(row => row.id !== preferred).map(row => ({
      ...accepted, id: crypto.randomUUID(), reviewer: reviewer.trim(), reviewedAt,
      rationale: rationale.trim(), supersedes: row.id, disposition: "accepted"
    }));
    const next = { ...scenario, evidence: [...scenario.evidence, ...replacements] };
    const preview = previewImport(next, reviewedAt);
    if (preview.errors.length || !evaluateScenario(next, reviewedAt).evidence.some(row =>
        row.id === preferred && ["current", "mismatch"].includes(row.status))) {
      error.textContent = preview.errors.join(" ") || "Evidence changed. Check the dates and reopen this review.";
      return;
    }
    setScenario(next);
    $("resolveDialog").close();
  };
  $("resolveDialog").showModal();
}

function render() {
  result = evaluateScenario(scenario, now());
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
  curve.render(scenario, result);
  workbench.render(scenario, result);
  $("present").disabled = $("math").disabled = $("record").disabled = result.impact === null;
  if (result.impact === null) {
    $("headline").textContent = verdicts.hold;
    $("reason").textContent = result.issues.join(" ");
    $("summary").dataset.tone = "hold";
    $("loss").textContent = "Unknown";
    for (const id of ["edges", "investments", "observations", "alternatives", "thresholds", "changes"]) $(id).replaceChildren();
    return;
  }
  renderImpact();
  renderChoices();
  renderProof();
}

function showMath() {
  const a = result, s = scenario;
  $("calculation").replaceChildren(
    element("h3", "If this fault occurs"),
    element("p", num(s.rpm) + " requests/min × " + range(a.exposureMinPct, a.exposurePct) + "% exposed × " +
      pct(s.failurePct) + " failure × " + num(s.recoveryMin) + " min = " + range(a.impactMin, a.impact) + " failed requests."),
    element("p", "These are additional failed requests under the scenario. Counts round up to whole requests. The estimate does not assign an incident probability or count unique people.", "sub"),
    facts([
      ["Eligible requests in window", num(s.window.requests)], ["Success objective", pct(s.window.sloPct)],
      ["Allowed failures", num(a.budget)], ["Already spent", num(s.window.spent)], ["Remaining", num(a.remaining)],
      ["Release allocation", pct(s.policy.allocationPct) + " · " + num(a.cap) + " requests"],
      ["Break-even recovery", a.allowedRecoveryMin == null ? "Unbounded at this exposure" : num(a.allowedRecoveryMin) + " min"]
    ]),
    element("p", "Window · " + when(s.window.start) + " to " + when(s.window.end)),
    element("h3", "Input sources"),
    facts(Object.entries(s.sources)),
    element("p", "Policy " + s.policy.version + " · " + s.policy.owner + " · Evaluator " + a.version, "sub")
  );
  $("mathDialog").showModal();
}

const fields = [
  ["service", "Service"], ["build", "Build"], ["environment", "Environment"], ["owner", "Service owner"],
  ["rpm", "Eligible requests/min", 1e9], ["failurePct", "Incremental failure (%)", 100],
  ["rolloutPct", "Rollout share (%)", 100], ["sharedPct", "Shared share (%)", 100],
  ["overlapPct", "Overlap (%) · blank if unknown", 100], ["recoveryMin", "Recovery (min)", 525600],
  ["window.sloPct", "Success objective (%)", 100], ["window.requests", "Eligible requests", Number.MAX_SAFE_INTEGER],
  ["window.spent", "Failures spent", Number.MAX_SAFE_INTEGER], ["policy.allocationPct", "Release allocation (%)", 100],
  ["window.start", "Window start (ISO time)"], ["window.end", "Window end (ISO time)"],
  ["policy.owner", "Policy owner"], ["policy.version", "Policy version"],
  ["policy.effectiveAt", "Policy start (ISO, optional)"], ["policy.expiresAt", "Policy expiry (ISO, optional)"],
  ["sources.traffic", "Traffic source"], ["sources.scope", "Scope source"], ["sources.failure", "Failure source"],
  ["sources.recovery", "Recovery source"], ["sources.budget", "Budget source"]
];

function editInputs() {
  const panel = $("inputFields");
  panel.replaceChildren();
  for (const [key, label, max] of fields) {
    const row = element("label", label);
    const input = element("input");
    input.name = key;
    input.required = !["overlapPct", "policy.effectiveAt", "policy.expiresAt"].includes(key);
    input.maxLength = 240;
    if (max) {
      input.type = "number";
      input.min = 0;
      input.max = max;
      input.step = "any";
    }
    input.value = key.split(".").reduce((source, name) => source[name], scenario) ?? "";
    row.append(input);
    panel.append(row);
  }
  $("inputs").querySelector("[role=alert]").textContent = "";
  $("inputDialog").showModal();
}

$("inputs").onsubmit = event => {
  event.preventDefault();
  const next = structuredClone(scenario);
  for (const [key, , max] of fields) {
    const parts = key.split(".");
    const name = parts.pop();
    const target = parts.length ? next[parts[0]] : next;
    const value = $("inputs").elements.namedItem(key).value.trim();
    if (!value && !max) delete target[name];
    else target[name] = max ? (value ? Number(value) : null) : value;
  }
  if (next.policy.version === scenario.policy.version &&
      ["owner", "allocationPct", "effectiveAt", "expiresAt"].some(key => next.policy[key] !== scenario.policy[key])) {
    $("inputs").querySelector("[role=alert]").textContent = "Assign a different policy version when the terms change.";
    return;
  }
  const preview = previewImport(next, now());
  if (preview.errors.length) {
    $("inputs").querySelector("[role=alert]").textContent = preview.errors.join(" ");
    return;
  }
  $("inputDialog").close();
  applyInputs(preview.scenario);
};

function applyInputs(next) {
  const sameRelease = ["service", "build", "environment", "synthetic"].every(key => next[key] === scenario[key]);
  if (!sameRelease) unlinkRevision();
  setScenario(next, !sameRelease);
}

function stageImport(data) {
  if (!$("importDialog").open) $("importDialog").showModal();
  const { scenario: candidate, errors, warnings } = previewImport(data, now(), scenario);
  pendingInput = candidate;
  $("applyImport").disabled = !candidate;
  if (!candidate) {
    $("preview").textContent = errors.join(" ");
    return;
  }
  const a = evaluateScenario(candidate, now());
  $("preview").replaceChildren(element("h3", candidate.service + " / " + candidate.build),
    facts([
      ["Data source", candidate.synthetic ? "Synthetic exercise" : "Imported data"],
      ["Traffic", num(candidate.rpm) + " requests/min"], ["Aggregate through", when(candidate.window.end)],
      ["Scope", pct(a.exposurePct)], ["Recovery", num(candidate.recoveryMin) + " min"],
      ["Policy", candidate.policy.owner + " · v" + candidate.policy.version + " · " + pct(candidate.policy.allocationPct)],
      ["Budget source", candidate.sources.budget],
      ["Service owner", candidate.owner], ["Traffic source", candidate.sources.traffic],
      ["Scope source", candidate.sources.scope], ["Recovery source", candidate.sources.recovery],
      ["Observations", candidate.evidence.length], ["Release limit", num(a.cap) + " failed requests"],
      ["Review", verdicts[a.status]]
    ]), element("p", warnings.join(" "), "warn"));
}

$("inputFile").onchange = async event => {
  const ticket = ++fileGeneration;
  pendingInput = null;
  $("applyImport").disabled = true;
  try {
    const input = await readFile(event.target.files[0]);
    if (ticket === fileGeneration) stageImport(input);
  } catch (error) { if (ticket === fileGeneration) $("preview").textContent = error.message; }
};
$("importDialog").onclose = () => {
  fileGeneration++;
  pendingInput = null;
  $("inputFile").value = "";
  $("preview").replaceChildren();
  $("applyImport").disabled = true;
};
$("applyImport").onclick = () => {
  if (!pendingInput) return;
  applyInputs(pendingInput);
  $("importDialog").close();
  location.hash = "review";
  window.scrollTo(0, 0);
};
$("reset").onclick = () => {
  unlinkRevision();
  setScenario(createScenario("shared", now()), true);
  notify();
};
$("viewEvidence").onclick = () => {
  location.hash = "proof";
  $("proof").focus({ preventScroll: true });
  $("proof").scrollIntoView();
};
$("edit").onclick = editInputs;
$("math").onclick = showMath;
function changeRecovery(recoveryMin) {
  if (recoveryMin !== scenario.recoveryMin) setScenario({ ...scenario, recoveryMin });
}
$("duration").oninput = event => changeRecovery(+event.target.valueAsNumber.toFixed(6));
$("capacity").onchange = event => {
  const capacityDays = event.target.valueAsNumber;
  const candidate = { ...scenario, capacityDays };
  if (!event.target.checkValidity() || !Number.isFinite(capacityDays) || evaluateScenario(candidate, now()).issues.length) {
    event.target.value = scenario.capacityDays;
    notify("Enter available engineer-days between 0 and 1,000,000.");
    return;
  }
  setScenario(candidate);
};
$("exportPolicy").onclick = () => download("aegis-policy.json", policyPack(scenario));
$("exportTemplate").onclick = () => download("aegis-scenario.json", scenario);
for (const control of document.querySelectorAll("[data-mode]")) control.onclick = () => chooseMode(control.dataset.mode);
for (const control of document.querySelectorAll("[data-proof]")) {
  control.onclick = () => setScenario(withRehearsal(scenario, now(), control.dataset.proof));
}
for (const control of document.querySelectorAll("[data-close]")) control.onclick = () => control.closest("dialog").close();
for (const control of document.querySelectorAll("[data-open]")) control.onclick = () => $(control.dataset.open).showModal();

bindPlanning($("planning"));
bindHistorical($("historical"));
bindJournal(() => scenario, saved => setScenario(saved, true), () => suggestedReview);
bindManagedReviews($("managedReview"), () => managedSummary(selectedRecord()), stageImport, message => {
  if (!scenario.synthetic) setScenario({ ...scenario, connectorError: true });
  notify(message);
});
const workbench = createWorkbench($("workbench"), {
  getScenario: () => scenario,
  applyScenario(next) {
    unlinkRevision();
    setScenario(next, true);
    location.hash = "review";
    window.scrollTo(0, 0);
  },
  notify
});
const curve = createRecoveryCurve($("curve"), changeRecovery);
const briefing = createBriefing(() => scenario, next => setScenario(next));
$("briefDialog").addEventListener("close", checkFreshness);
$("present").onclick = () => briefing.open();
render();
switchWorkspace();
receiveWorkingReview(next => setScenario(next, true), notify);
window.addEventListener("hashchange", switchWorkspace);
new ResizeObserver(() => drawExposure(scenario, result)).observe($("path"));
function checkFreshness() {
  workbench.refresh();
  briefing.refresh();
  const next = evaluateScenario(scenario, now());
  if (next.status !== result.status || next.reasons.join() !== result.reasons.join() ||
      next.evidence.some((row, i) => row.status !== result.evidence[i]?.status)) render();
}
window.addEventListener("focus", checkFreshness);
window.setInterval(checkFreshness, 30000);
