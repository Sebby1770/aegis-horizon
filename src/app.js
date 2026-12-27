import { openStudioStore } from "./studio-store.js";
import { evidenceLedger, normalizeReview } from "./studio-evidence.js";
import { createStudioPlanner } from "./studio-planner.js";
import { controlWeights, horizonProfiles, lenses, missions } from "./data.js";
import { readScenarioFromUrl, scenarioUrl } from "./share.js";
import { MAX_SNAPSHOTS, sanitizeSnapshotList } from "./sanitize.js";
import {
  DEFAULT_CONTROLS, DEFAULT_PRESSURE, DEFAULT_PROFILE_NAME, mergePortfolio, readPortfolio, sanitizeName
} from "./portfolio.js";
import { focusableWithin, nextFocusTarget } from "./focus.js";
import {
  techniqueCatalog,
  techniqueCoverage
} from "./techniques.js";
import {
  canonicalJsonBytes,
  digestPacketPayload,
  ensureDeviceKeys,
  signingStorageWarning,
  exportPublicJwk,
  PACKET_ALG,
  signPacket,
  verifyExportedPacket,
  webCryptoAvailable
} from "./sign.js";
import {
  STUDIO_MODEL,
  buildPacketCsv,
  buildPolicyRows as scorePolicyRows,
  clamp,
  compareMissions as scoreCompareMissions,
  continuityScore as scoreContinuity,
  controlDeltas,
  coverage as scoreCoverage,
  CSF_KEYS,
  CSF_LABELS,
  csfFunctions,
  decisionHeadline as scoreHeadline,
  decisionLoad as scoreDecisionLoad,
  decisionSummary as scoreSummary,
  evidenceReady as scoreEvidenceReady,
  integrityScore as scoreIntegrity,
  packetMarkdown,
  playbookBeats,
  resilienceIndex as scoreResilienceIndex,
  bestFlip,
  boardBlurb,
  continuityDrop,
  crownNeighbors,
  dominantPressure,
  hottestNode,
  horizonDrop,
  horizonStrip,
  faultSummary,
  redundancyScore,
  isolatedNodes,
  postureAdvice,
  worstFlip,
  pressureScore as scorePressure,
  pressureSweep,
  recoveryWindow as scoreRecoveryWindow,
  signalScore as scoreSignal,
  watchItems,
  weakestNode
} from "./score.js";

/** Legacy single-profile key (migrated on first load). */
const legacyProfileKey = "aegis-horizon-twin-profile";
/** Named multi-profile portfolio. */
const portfolioStorageKey = "aegis-horizon-portfolio-v1";
/** Comparison snapshots store. */
const snapshotsStorageKey = "aegis-horizon-snapshots-v1";

const state = {
  mission: "caremesh",
  evidenceLog: [],
  evaluatedOn: new Date().toISOString().slice(0, 10),
  lens: "board",
  horizon: 90,
  pressure: { ...DEFAULT_PRESSURE },
  controls: { ...DEFAULT_CONTROLS },
  activeProfileName: DEFAULT_PROFILE_NAME,
  pulse: 0,
  frameTime: 0,
  rehearsalStep: 0,
  heat: false,
  missionQuery: ""
};

let lastExportedPacket = null;

const initialProfile = profilePayload();

/** In-memory portfolio: { [name]: profilePayload } */
let portfolio = Object.create(null);

/** In-memory snapshots: Array<{ id, name, capturedAt, ...metrics }> */
let snapshots = [];

const els = {
  missionButtons: document.querySelector("#missionButtons"),
  missionSearch: document.querySelector("#missionSearch"),
  signStatus: document.querySelector("#signStatus"),
  utcClock: document.querySelector("#utcClock"),
  watchList: document.querySelector("#watchList"),
  faultPanel: document.querySelector("#faultPanel"),
  missionCode: document.querySelector("#missionCode"),
  missionTitle: document.querySelector("#missionTitle"),
  missionBrief: document.querySelector("#missionBrief"),
  sectorLabel: document.querySelector("#sectorLabel"),
  lensLabel: document.querySelector("#lensLabel"),
  horizonLabel: document.querySelector("#horizonLabel"),
  pressureValue: document.querySelector("#pressureValue"),
  agentValue: document.querySelector("#agentValue"),
  supplierValue: document.querySelector("#supplierValue"),
  dataValue: document.querySelector("#dataValue"),
  coverageScore: document.querySelector("#coverageScore"),
  integrityStatus: document.querySelector("#integrityStatus"),
  decisionStatus: document.querySelector("#decisionStatus"),
  continuityStatus: document.querySelector("#continuityStatus"),
  evidenceStatus: document.querySelector("#evidenceStatus"),
  twinCanvas: document.querySelector("#twinCanvas"),
  continuityCanvas: document.querySelector("#continuityCanvas"),
  crownLabel: document.querySelector("#crownLabel"),
  promiseLabel: document.querySelector("#promiseLabel"),
  mapTelemetry: document.querySelector("#mapTelemetry"),
  integrityRing: document.querySelector("#integrityRing"),
  integrityScore: document.querySelector("#integrityScore"),
  decisionHeadline: document.querySelector("#decisionHeadline"),
  decisionSummary: document.querySelector("#decisionSummary"),
  adviceList: document.querySelector("#adviceList"),
  boardBlurb: document.querySelector("#boardBlurb"),
  horizonStrip: document.querySelector("#horizonStrip"),
  horizonDrop: document.querySelector("#horizonDrop"),
  continuityDrop: document.querySelector("#continuityDrop"),
  dominantPressure: document.querySelector("#dominantPressure"),
  horizonCaption: document.querySelector("#horizonCaption"),
  decisionLoad: document.querySelector("#decisionLoad"),
  safeguardMetric: document.querySelector("#safeguardMetric"),
  recoveryWindow: document.querySelector("#recoveryWindow"),
  resilienceMetric: document.querySelector("#resilienceMetric"),
  csfPanel: document.querySelector("#csfPanel"),
  playbookList: document.querySelector("#playbookList"),
  playbookState: document.querySelector("#playbookState"),
  timelineClock: document.querySelector("#timelineClock"),
  timelineList: document.querySelector("#timelineList"),
  policyState: document.querySelector("#policyState"),
  policyList: document.querySelector("#policyList"),
  signalScore: document.querySelector("#signalScore"),
  signalList: document.querySelector("#signalList"),
  evidenceCount: document.querySelector("#evidenceCount"),
  evidenceList: document.querySelector("#evidenceList"),
  proofForm: document.querySelector("#proofForm"),
  proofModal: document.querySelector("#proofModal"),
  assetList: document.querySelector("#assetList"),
  pathList: document.querySelector("#pathList"),
  profileState: document.querySelector("#profileState"),
  profileNameInput: document.querySelector("#profileNameInput"),
  profileList: document.querySelector("#profileList"),
  agentRange: document.querySelector("#agentRange"),
  supplierRange: document.querySelector("#supplierRange"),
  dataRange: document.querySelector("#dataRange"),
  rehearseButton: document.querySelector("#rehearseButton"),
  nextBeatButton: document.querySelector("#nextBeatButton"),
  resetRehearsalButton: document.querySelector("#resetRehearsalButton"),
  exportButton: document.querySelector("#exportButton"),
  signPacketButton: document.querySelector("#signPacketButton"),
  verifyPacketButton: document.querySelector("#verifyPacketButton"),
  verifyPacketModal: document.querySelector("#verifyPacketModal"),
  closeVerifyPacket: document.querySelector("#closeVerifyPacket"),
  verifyPacketInput: document.querySelector("#verifyPacketInput"),
  verifyPacketResult: document.querySelector("#verifyPacketResult"),
  csvExportButton: document.querySelector("#csvExportButton"),
  markdownExportButton: document.querySelector("#markdownExportButton"),
  printReportButton: document.querySelector("#printReportButton"),
  sweepButton: document.querySelector("#sweepButton"),
  gapsButton: document.querySelector("#gapsButton"),
  compareMissionsButton: document.querySelector("#compareMissionsButton"),
  heatToggle: document.querySelector("#heatToggle"),
  helpButton: document.querySelector("#helpButton"),
  shareScenarioButton: document.querySelector("#shareScenarioButton"),
  saveProfileButton: document.querySelector("#saveProfileButton"),
  saveAsProfileButton: document.querySelector("#saveAsProfileButton"),
  exportPortfolioButton: document.querySelector("#exportPortfolioButton"),
  importPortfolioButton: document.querySelector("#importPortfolioButton"),
  importPortfolioInput: document.querySelector("#importPortfolioInput"),
  snapshotNameInput: document.querySelector("#snapshotNameInput"),
  captureSnapshotButton: document.querySelector("#captureSnapshotButton"),
  compareSnapshotsButton: document.querySelector("#compareSnapshotsButton"),
  snapshotList: document.querySelector("#snapshotList"),
  snapshotCount: document.querySelector("#snapshotCount"),
  compareModal: document.querySelector("#compareModal"),
  closeCompareModal: document.querySelector("#closeCompareModal"),
  compareSelectA: document.querySelector("#compareSelectA"),
  compareSelectB: document.querySelector("#compareSelectB"),
  compareResults: document.querySelector("#compareResults"),
  printReport: document.querySelector("#printReport"),
  printMissionTitle: document.querySelector("#printMissionTitle"),
  printMissionMeta: document.querySelector("#printMissionMeta"),
  printIntegrity: document.querySelector("#printIntegrity"),
  printContinuity: document.querySelector("#printContinuity"),
  printSafeguards: document.querySelector("#printSafeguards"),
  printDecisionLoad: document.querySelector("#printDecisionLoad"),
  printDecisionSummary: document.querySelector("#printDecisionSummary"),
  printPressureSummary: document.querySelector("#printPressureSummary"),
  printPolicyList: document.querySelector("#printPolicyList"),
  printTechniqueList: document.querySelector("#printTechniqueList"),
  printTimelineList: document.querySelector("#printTimelineList"),
  printEvidenceList: document.querySelector("#printEvidenceList"),
  printCsfList: document.querySelector("#printCsfList"),
  printResilienceIndex: document.querySelector("#printResilienceIndex"),
  printPlaybookList: document.querySelector("#printPlaybookList"),
  printGeneratedAt: document.querySelector("#printGeneratedAt"),
  printDigest: document.querySelector("#printDigest"),
  sweepModal: document.querySelector("#sweepModal"),
  closeSweepModal: document.querySelector("#closeSweepModal"),
  sweepTable: document.querySelector("#sweepTable"),
  gapsModal: document.querySelector("#gapsModal"),
  closeGapsModal: document.querySelector("#closeGapsModal"),
  gapsTable: document.querySelector("#gapsTable"),
  planContext: document.querySelector("#planContext"),
  planResults: document.querySelector("#planResults"),
  applyPlan: document.querySelector("#applyPlan"),
  discardPlan: document.querySelector("#discardPlan"),
  missionCompareModal: document.querySelector("#missionCompareModal"),
  closeMissionCompareModal: document.querySelector("#closeMissionCompareModal"),
  missionCompareSelectA: document.querySelector("#missionCompareSelectA"),
  missionCompareSelectB: document.querySelector("#missionCompareSelectB"),
  missionCompareResults: document.querySelector("#missionCompareResults"),
  helpOverlay: document.querySelector("#helpOverlay"),
  closeHelpOverlay: document.querySelector("#closeHelpOverlay")
};

const planner = createStudioPlanner(els.gapsModal, escapeHtml);
const twinCtx = els.twinCanvas.getContext("2d");
const continuityCtx = els.continuityCanvas.getContext("2d");

const colors = {
  background: "#050a14",
  panel: "#0a1628",
  line: "rgba(46, 211, 255, 0.16)",
  grid: "rgba(124, 255, 178, 0.08)",
  text: "#e8f6ff",
  muted: "#7f97a8",
  safe: "#7cffb2",
  cyan: "#2ed3ff",
  amber: "#ffbf5a",
  red: "#ff667d",
  blue: "#91a7ff",
  violet: "#c59bff"
};

const typeColor = {
  identity: colors.cyan,
  agent: colors.blue,
  device: colors.amber,
  data: colors.violet,
  crown: colors.safe,
  recovery: colors.safe,
  policy: colors.violet,
  edge: colors.cyan
};

function mission() {
  return missions[state.mission];
}

function lens() {
  return lenses[state.lens];
}

function horizon() {
  return horizonProfiles[state.horizon] ?? horizonProfiles[90];
}

function scoreArgs() {
  return [state, mission(), lens(), horizon(), controlWeights];
}

function pressureScore() {
  return scorePressure(...scoreArgs());
}

function coverage() {
  return scoreCoverage(...scoreArgs());
}

function integrityScore() {
  return scoreIntegrity(...scoreArgs());
}

function continuityScore() {
  return scoreContinuity(...scoreArgs());
}

function decisionLoad() {
  return scoreDecisionLoad(...scoreArgs());
}

function signalScore() {
  return scoreSignal(...scoreArgs());
}

function recoveryWindow() {
  return scoreRecoveryWindow(...scoreArgs());
}

function decisionHeadline(score) {
  return scoreHeadline(score, ...scoreArgs());
}

function decisionSummary(score) {
  return scoreSummary(score, ...scoreArgs());
}

function rehearsalIndex() {
  const last = Math.max(0, mission().timeline.length - 1);
  return clamp(Number(state.rehearsalStep) || 0, 0, last);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[char];
  });
}

/**
 * Coerces a value that must render as a number.
 *
 * Snapshot metrics are interpolated into innerHTML without escaping. They are
 * sanitised on the way in, but a template that assumes "this is a number"
 * should say so at the point it matters too.
 */
function num(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function setPressed(buttons, activeValue, dataName) {
  buttons.forEach((button) => {
    const active = button.dataset[dataName] === String(activeValue);
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function tickUtcClock() {
  if (!els.utcClock) return;
  const iso = new Date().toISOString();
  const day = iso.slice(0, 10);
  if (day !== state.evaluatedOn) {
    state.evaluatedOn = day;
    renderEvidence();
    renderCsfPanel();
    els.resilienceMetric.textContent = String(scoreResilienceIndex(...scoreArgs()));
    if (!els.gapsModal.hidden) renderPlanResults();
  }
  els.utcClock.dateTime = iso;
  els.utcClock.textContent = iso.slice(11, 19) + "Z";
}

function renderWatchList() {
  if (!els.watchList) return;
  const items = watchItems(mission());
  if (!items.length) {
    els.watchList.innerHTML = `<p class="muted-copy">No watch items.</p>`;
    return;
  }
  els.watchList.innerHTML = `
    <div class="csf-head"><span>Watch</span><strong>${items.length}</strong></div>
    <ul>
      ${items
        .map(
          (item) =>
            `<li><span>${escapeHtml(item.kind)}</span><strong>${escapeHtml(item.label)}</strong></li>`
        )
        .join("")}
    </ul>
  `;
}

function renderFaultPanel() {
  if (!els.faultPanel) return;
  const faults = faultSummary(mission());
  const rows = [];
  if (!faults.articulation.length) {
    rows.push({ kind: "spof", label: "none" });
  } else {
    for (const node of faults.articulation.slice(0, 4)) {
      rows.push({ kind: "spof", label: node.label });
    }
  }
  if (faults.stranded.length) {
    for (const node of faults.stranded.slice(0, 3)) {
      rows.push({ kind: "stranded", label: node.label });
    }
  } else if (faults.crown) {
    rows.push({ kind: "reach", label: "crown reachable" });
  }
  if (faults.blast && !faults.blast.unknown && faults.blast.disconnected.length) {
    rows.push({
      kind: "blast",
      label: `${faults.blast.removed.label} drops ${faults.blast.disconnected.length}`
    });
  }
  for (const lane of faults.recovery.slice(0, 2)) {
    rows.push({
      kind: "recover",
      label: lane.stranded || lane.hops == null ? `${lane.label} stranded` : `${lane.label} ${lane.hops} hop`
    });
  }
  if (faults.redundancy != null) {
    rows.push({ kind: "redundancy", label: String(faults.redundancy) });
  }
  if (!faults.bridges.length && faults.crown) {
    rows.push({ kind: "bridge", label: "none" });
  } else {
    for (const edge of faults.bridges.slice(0, 3)) {
      rows.push({ kind: "bridge", label: `${edge.fromLabel}–${edge.toLabel}` });
    }
  }
  els.faultPanel.innerHTML = `
    <div class="csf-head"><span>Continuity faults</span><strong>${rows.length}</strong></div>
    <ul>
      ${rows
        .map(
          (item) =>
            `<li><span>${escapeHtml(item.kind)}</span><strong>${escapeHtml(item.label)}</strong></li>`
        )
        .join("")}
    </ul>
  `;
}

function renderSignStatus() {
  if (!els.signStatus) return;
  const signed = Boolean(lastExportedPacket?.signed);
  els.signStatus.textContent = lastExportedPacket ? (signed ? "Last export signed" : "Last export unsigned") : "No packet exported";
  els.signStatus.classList.toggle("is-signed", signed);
  if (signed && signingStorageWarning()) {
    els.signStatus.textContent += " · Check key storage";
    els.signStatus.title = signingStorageWarning();
  }
}

function renderMissionButtons() {
  const query = state.missionQuery.trim().toLowerCase();
  const rows = Object.entries(missions).filter(([, item]) => {
    if (!query) return true;
    const haystack = [item.label, item.sector, item.code, item.title, item.crownJewel].join(" ").toLowerCase();
    return haystack.includes(query);
  });
  if (!rows.length) {
    els.missionButtons.innerHTML = `<p class="muted-copy">No sectors match “${escapeHtml(state.missionQuery)}”.</p>`;
    return;
  }
  els.missionButtons.innerHTML = rows
    .map(([key, item]) => {
      const active = key === state.mission ? " is-active" : "";
      const pressed = key === state.mission ? "true" : "false";
      return `
        <button class="mission-button sector-chip${active}" type="button" data-mission="${key}" aria-pressed="${pressed}">
          <span aria-hidden="true">${escapeHtml(item.code.split("-")[0])}</span>
          <strong>${escapeHtml(item.label)}</strong>
          <small>${escapeHtml(item.sector)}</small>
        </button>
      `;
    })
    .join("");
}

function buildPolicyRows(score) {
  return scorePolicyRows(score, ...scoreArgs());
}

function generatedPolicies(score) {
  return buildPolicyRows(score).map((row) => row.rule);
}

function renderTechniqueChips(techniqueIds) {
  return techniqueIds
    .map((id) => {
      const label = techniqueCatalog[id]?.label ?? id;
      return `<span class="technique-chip" title="${escapeHtml(techniqueCatalog[id]?.blurb ?? label)}">${escapeHtml(label)}</span>`;
    })
    .join("");
}

function renderPolicy(score) {
  const rows = buildPolicyRows(score);
  els.policyState.textContent = score >= 66 ? "Compiled" : "Repair";
  els.policyList.innerHTML = rows
    .map((row, index) => {
      return `
        <article class="policy-row">
          <span>${String(index + 1).padStart(2, "0")}</span>
          <div class="policy-body">
            <p>${escapeHtml(row.rule)}</p>
            <div class="technique-chips" aria-label="Defensive techniques">${renderTechniqueChips(row.techniques)}</div>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderTimeline() {
  const loadDelay = Math.max(0, Math.round((decisionLoad() - 20) / 6));
  const step = rehearsalIndex();
  const beats = mission().timeline.map(([time, action], index) => {
    const minutes = Number.parseInt(time, 10) + index * loadDelay;
    return { minutes, action, index };
  });
  const current = beats[step];
  const keepBeatFocus = els.timelineList.contains(document.activeElement);
  els.timelineClock.textContent = current
    ? `${String(current.minutes).padStart(2, "0")}m`
    : `${recoveryWindow()}m`;
  els.timelineList.innerHTML = beats
    .map((beat) => {
      const active = beat.index === step;
      return `
        <li${active ? ' class="is-active"' : ""}>
          <button type="button" data-beat="${beat.index}"${active ? ' aria-current="step"' : ""}>
            <span class="beat-time">${String(beat.minutes).padStart(2, "0")}m</span>
            <span>${escapeHtml(beat.action)}</span>
          </button>
        </li>
      `;
    })
    .join("");
  if (keepBeatFocus) els.timelineList.querySelector('[aria-current="step"]')?.focus({ preventScroll: true });
}

function renderSignals() {
  const score = signalScore();
  els.signalScore.textContent = `${score}%`;
  els.signalList.innerHTML = mission()
    .signals.map((signal, index) => {
      const heat = index === 0 && pressureScore() > 58 ? "hot" : index === 1 ? "watch" : "safe";
      return `
        <article class="signal-row" data-heat="${heat}">
          <strong>${escapeHtml(signal)}</strong>
        </article>
      `;
    })
    .join("");
}

function renderEvidence() {
  const ledger = evidenceLedger(state, mission());
  const ready = ledger.filter(row => row.status === "Current").length;
  els.evidenceCount.textContent = `${ready} of ${ledger.length} current`;
  els.evidenceStatus.textContent = `${ready}/${ledger.length}`;
  els.evidenceList.innerHTML = ledger.map(({ claim, status, history }, index) => {
    const latest = history.at(-1);
    const detail = latest?.source ? `${latest.source} · ${latest.owner} · through ${latest.expiresOn}` : "";
    return `<article class="evidence-row" data-ready="${status === "Current"}">
      <span>${status}</span>
      <div><strong>${escapeHtml(claim)}</strong><small>${escapeHtml(detail)}</small></div>
      <button type="button" class="icon-button is-wide" data-review="${index}"
        aria-label="Review ${escapeHtml(claim)}">Review</button>
    </article>`;
  }).join("");
}

function openEvidenceReview(index) {
  const row = evidenceLedger(state, mission())[index];
  const form = els.proofForm;
  form.reset();
  form.dataset.item = String(index);
  form.elements.observedOn.max = state.evaluatedOn;
  form.elements.observedOn.value = state.evaluatedOn;
  document.querySelector("#proofTitle").textContent = row.claim;
  document.querySelector("#proofScope").textContent =
    `${mission().label} · ${mission().code} · ${row.status}. The latest review supersedes the previous one.`;
  document.querySelector("#proofError").textContent = "";
  document.querySelector("#proofHistory").innerHTML = row.history.slice().reverse().map(review => {
    if (review.disposition === "Invalid") return "<li>Invalid imported record</li>";
    return `<li><div>
      <strong>${escapeHtml(review.disposition)} · ${escapeHtml(review.source)}</strong>
      <small>${escapeHtml(review.scope)} · ${review.observedOn} to ${review.expiresOn} · Owner ${escapeHtml(review.owner)}</small>
      <small>${escapeHtml(review.reviewer)} on ${review.reviewedAt.slice(0, 10)} · ${escapeHtml(review.reason)}</small>
    </div></li>`;
  }).join("") || "<li>No reviews yet.</li>";
  openOverlay(els.proofModal, form.elements.owner);
}

function recordEvidenceReview(event) {
  event.preventDefault();
  const form = els.proofForm;
  const index = Number(form.dataset.item);
  const entry = normalizeReview({
    ...Object.fromEntries(new FormData(form)),
    mission: state.mission,
    scope: mission().code,
    claim: mission().evidence[index],
    reviewedAt: new Date().toISOString()
  });
  if (!entry) {
    document.querySelector("#proofError").textContent =
      "Complete each field. Observation must be on or before today and the expiry date.";
    return;
  }
  state.evidenceLog = [...state.evidenceLog, entry];
  closeOverlay(els.proofModal);
  markProfileChanged();
  renderDashboard();
  els.evidenceList.querySelector(`[data-review="${index}"]`).focus();
}

function projections() {
  return horizonStrip(state, mission(), lens(), horizonProfiles, controlWeights);
}

function renderDashboard() {
  const active = mission();
  const score = integrityScore();
  const cover = coverage();
  const continuity = continuityScore();

  els.missionCode.textContent = active.code;
  els.sectorLabel.textContent = active.sector;
  els.missionTitle.textContent = active.title;
  els.missionBrief.textContent = active.brief;
  els.lensLabel.textContent = lens().label;
  els.horizonLabel.textContent = horizon().label;
  els.pressureValue.textContent = String(pressureScore());
  els.agentValue.value = String(state.pressure.agent);
  els.supplierValue.value = String(state.pressure.supplier);
  els.dataValue.value = String(state.pressure.data);
  els.coverageScore.textContent = `${cover}%`;

  els.integrityStatus.textContent = `${score}%`;
  els.decisionStatus.textContent = String(decisionLoad());
  els.continuityStatus.textContent = `${continuity}%`;
  els.crownLabel.textContent = active.crownJewel;
  els.promiseLabel.textContent = active.promise;
  const weak = weakestNode(active);
  const hot = hottestNode(active);
  const crown = crownNeighbors(active);
  const neighborLabels = crown.neighbors.map((node) => node.label).join(", ");
  const telemetry = [`${active.nodes.length} assets, ${active.links.length} trust paths`];
  if (weak) telemetry.push(`weakest ${weak.label}`);
  if (hot) telemetry.push(`hottest ${hot.label}`);
  if (crown.crown) {
    telemetry.push(neighborLabels ? `neighbors ${neighborLabels}` : "neighbors none");
  }
  const isolated = isolatedNodes(active);
  telemetry.push(
    isolated.length
      ? `isolated ${isolated.map((node) => node.label).join(", ")}`
      : "isolated none"
  );
  els.mapTelemetry.textContent = telemetry.join(" · ");
  els.assetList.innerHTML = active.nodes.map(node =>
    `<li>${escapeHtml(node.label)} · ${escapeHtml(node.type)} · ${assetScore(node)}%</li>`
  ).join("");
  els.pathList.innerHTML = active.links.map(([from, to, label]) => {
    const endpoints = [from, to].map(id => nodeById(active.nodes, id)?.label ?? id);
    return `<li>${escapeHtml(endpoints.join(" ↔ "))} · ${escapeHtml(label)}</li>`;
  }).join("");
  if (els.dominantPressure) {
    const pressure = dominantPressure(state);
    els.dominantPressure.textContent = `${pressure.key} ${Math.round(pressure.value)}`;
  }

  els.integrityRing.style.setProperty("--integrity", score);
  els.integrityRing.style.setProperty(
    "--integrity-color",
    score >= 66 ? colors.safe : score >= 48 ? colors.amber : colors.red
  );
  els.integrityScore.textContent = String(score);
  els.decisionHeadline.textContent = decisionHeadline(score);
  els.decisionSummary.textContent = decisionSummary(score);
  renderAdvice(score);
  els.boardBlurb.textContent = boardBlurb(score, active, weak);
  renderHorizonStrip();
  els.horizonCaption.textContent = `${horizon().caption} via ${lens().caption.toLowerCase()}`;
  els.decisionLoad.textContent = `${decisionLoad()} moves`;
  els.safeguardMetric.textContent = `${cover}%`;
  els.recoveryWindow.textContent = `${recoveryWindow()}m`;
  if (els.resilienceMetric) {
    els.resilienceMetric.textContent = String(scoreResilienceIndex(...scoreArgs()));
  }
  renderCsfPanel();
  renderPlaybook();
  renderSignStatus();
  renderWatchList();
  renderFaultPanel();

  renderTimeline();
  renderPolicy(score);
  renderSignals();
  renderEvidence();
  drawContinuity();
  if (!els.sweepModal.hidden) renderSweepTable();
  if (!els.gapsModal.hidden) renderGapsTable();
  if (!els.missionCompareModal.hidden) renderMissionCompare();
  // With animation paused the loop is not there to pick the change up.
  if (!twinFrame) drawTwin();
}

function resizeCanvas(canvas, ctx) {
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.floor(rect.width * ratio));
  const height = Math.max(1, Math.floor(rect.height * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return rect;
}

function drawGrid(ctx, width, height, spacing = 44) {
  ctx.save();
  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  for (let x = 0; x < width; x += spacing) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += spacing) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRadarField(ctx, width, height, pulse) {
  const cx = width * 0.5;
  const cy = height * 0.52;
  const maxR = Math.hypot(cx, cy) * 0.92;
  ctx.save();
  ctx.strokeStyle = "rgba(46, 211, 255, 0.12)";
  ctx.lineWidth = 1;
  for (let i = 1; i <= 5; i += 1) {
    ctx.beginPath();
    ctx.arc(cx, cy, (maxR / 5) * i, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx - maxR, cy);
  ctx.lineTo(cx + maxR, cy);
  ctx.moveTo(cx, cy - maxR);
  ctx.lineTo(cx, cy + maxR);
  ctx.stroke();

  const angle = (pulse * 0.018) % (Math.PI * 2);
  ctx.fillStyle = "rgba(46, 211, 255, 0.05)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, maxR, angle - 0.32, angle);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(124, 255, 178, 0.28)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(angle) * maxR, cy + Math.sin(angle) * maxR);
  ctx.stroke();
  ctx.restore();
}

function drawRecoveryLane(ctx, nodes, pulse) {
  const crownNode = nodes.find((node) => node.type === "crown");
  if (!crownNode) return;
  nodes
    .filter((node) => node.type === "recovery")
    .forEach((rec, index) => {
      const t = (pulse * 0.012 + index * 0.22) % 1;
      ctx.save();
      ctx.setLineDash([5, 9]);
      ctx.strokeStyle = `rgba(124, 255, 178, ${0.22 + 0.18 * Math.sin(pulse * 0.04 + index)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(rec.px, rec.py);
      ctx.lineTo(crownNode.px, crownNode.py);
      ctx.stroke();
      const px = rec.px + (crownNode.px - rec.px) * t;
      const py = rec.py + (crownNode.py - rec.py) * t;
      ctx.setLineDash([]);
      ctx.fillStyle = colors.safe;
      ctx.shadowColor = colors.safe;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(px, py, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
}

function nodeById(nodes, id) {
  return nodes.find((node) => node.id === id);
}

function drawDiamond(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.lineTo(x + radius, y);
  ctx.lineTo(x, y + radius);
  ctx.lineTo(x - radius, y);
  ctx.closePath();
}

function drawHex(ctx, x, y, radius) {
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const angle = Math.PI / 6 + (Math.PI * 2 * i) / 6;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawNodeShape(ctx, node, x, y, radius) {
  if (node.type === "crown" || node.type === "policy") {
    drawDiamond(ctx, x, y, radius);
    return;
  }
  if (node.type === "agent" || node.type === "device") {
    drawHex(ctx, x, y, radius);
    return;
  }
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
}

function nodeHeatColor(weight, alpha = 1) {
  const t = clamp(Number(weight) || 0, 0, 1);
  const r = Math.round(143 + (255 - 143) * t);
  const g = Math.round(240 + (191 - 240) * t);
  const b = Math.round(177 + (90 - 177) * t);
  return alpha === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function assetScore(node) {
  return Math.round(clamp(node.weight * 100 + pressureScore() * 0.18 - coverage() * 0.08, 5, 98));
}

function drawTwin() {
  const rect = resizeCanvas(els.twinCanvas, twinCtx);
  const width = rect.width;
  const height = rect.height;
  const active = mission();
  const score = integrityScore();
  const pulse = state.pulse;

  twinCtx.clearRect(0, 0, width, height);
  twinCtx.fillStyle = colors.background;
  twinCtx.fillRect(0, 0, width, height);
  drawGrid(twinCtx, width, height, 36);
  drawRadarField(twinCtx, width, height, pulse);

  const sweepX = (pulse * 1.4) % Math.max(width, 1);
  twinCtx.save();
  twinCtx.fillStyle = "rgba(71, 214, 255, 0.05)";
  twinCtx.fillRect(sweepX - 46, 0, 92, height);
  twinCtx.strokeStyle = "rgba(71, 214, 255, 0.25)";
  twinCtx.beginPath();
  twinCtx.moveTo(sweepX, 0);
  twinCtx.lineTo(sweepX, height);
  twinCtx.stroke();
  twinCtx.restore();

  const nodes = active.nodes.map((node) => ({
    ...node,
    px: node.x * width,
    py: node.y * height
  }));

  twinCtx.save();
  twinCtx.lineCap = "round";
  active.links.forEach(([fromId, toId, label], index) => {
    const from = nodeById(nodes, fromId);
    const to = nodeById(nodes, toId);
    // A link naming a node that no longer exists used to throw here, which
    // killed the animation frame and froze the twin for the rest of the
    // session. tools/validate.mjs now fails on such a link; this keeps a stale
    // catalog from taking the whole map down.
    if (!from || !to) return;
    const activity = (Math.sin(pulse * 0.038 + index * 0.9) + 1) / 2;
    const heat = clamp((pressureScore() / 100 + (from.weight + to.weight) / 2) / 2, 0, 1);
    const linkColor = heat > 0.7 ? colors.red : heat > 0.56 ? colors.amber : colors.cyan;
    const midX = (from.px + to.px) / 2;
    const midY = (from.py + to.py) / 2;
    const curve = (index % 2 === 0 ? -1 : 1) * (36 + activity * 18);

    twinCtx.strokeStyle =
      linkColor === colors.red
        ? `rgba(255, 102, 125, ${0.16 + activity * 0.3})`
        : linkColor === colors.amber
          ? `rgba(255, 191, 90, ${0.18 + activity * 0.3})`
          : `rgba(71, 214, 255, ${0.17 + activity * 0.26})`;
    twinCtx.lineWidth = 2 + activity * 2.3;
    twinCtx.beginPath();
    twinCtx.moveTo(from.px, from.py);
    twinCtx.quadraticCurveTo(midX, midY + curve, to.px, to.py);
    twinCtx.stroke();

    const gateSize = 6 + coverage() / 18;
    twinCtx.save();
    twinCtx.translate(midX, midY + curve * 0.42);
    twinCtx.rotate(Math.PI / 4);
    twinCtx.fillStyle = state.controls.attestation ? "rgba(143, 240, 177, 0.85)" : "rgba(255, 191, 90, 0.75)";
    twinCtx.fillRect(-gateSize / 2, -gateSize / 2, gateSize, gateSize);
    twinCtx.restore();

    const t = (pulse * 0.008 + index * 0.14) % 1;
    const particleX = from.px + (to.px - from.px) * t;
    const particleY = from.py + (to.py - from.py) * t + Math.sin(t * Math.PI) * curve * 0.55;
    twinCtx.fillStyle = score >= 66 ? colors.safe : score >= 48 ? colors.amber : colors.red;
    twinCtx.beginPath();
    twinCtx.arc(particleX, particleY, 3.4, 0, Math.PI * 2);
    twinCtx.fill();

    if (width > 620) {
      twinCtx.fillStyle = colors.muted;
      twinCtx.font = "600 11px Inter, ui-sans-serif, system-ui, sans-serif";
      twinCtx.textAlign = "center";
      twinCtx.fillText(label, midX, midY + curve * 0.42 - 12);
    }
  });
  twinCtx.restore();

  drawRecoveryLane(twinCtx, nodes, pulse);

  nodes.forEach((node, index) => {
    const nodeScale = Math.min(1, width / 540);
    const radius = (19 + node.weight * 17 + Math.sin(pulse * 0.035 + index) * 1.8) * nodeScale;
    const color = state.heat ? nodeHeatColor(node.weight) : (typeColor[node.type] ?? colors.cyan);

    twinCtx.save();
    twinCtx.shadowColor = color;
    twinCtx.shadowBlur = node.type === "crown" ? 24 : 14;
    twinCtx.fillStyle = state.heat ? nodeHeatColor(node.weight, 0.22) : colors.panel;
    twinCtx.strokeStyle = color;
    twinCtx.lineWidth = node.type === "crown" ? 3 : 2;
    drawNodeShape(twinCtx, node, node.px, node.py, radius);
    twinCtx.fill();
    twinCtx.stroke();
    twinCtx.shadowBlur = 0;

    if (node.type === "crown") {
      twinCtx.strokeStyle = `rgba(143, 240, 177, ${0.28 + Math.sin(pulse * 0.04) * 0.08})`;
      twinCtx.lineWidth = 2;
      twinCtx.beginPath();
      twinCtx.arc(node.px, node.py, radius + 20, 0, Math.PI * 2);
      twinCtx.stroke();
    }

    twinCtx.fillStyle = colors.text;
    twinCtx.font = "800 12px Inter, ui-sans-serif, system-ui, sans-serif";
    twinCtx.textAlign = "center";
    const labelHalfWidth = twinCtx.measureText(node.label).width / 2 + 4;
    const labelX = clamp(node.px, labelHalfWidth, width - labelHalfWidth);
    twinCtx.fillText(node.label, labelX, node.py + radius + 16);
    twinCtx.fillStyle = colors.muted;
    twinCtx.font = "700 11px Inter, ui-sans-serif, system-ui, sans-serif";
    twinCtx.fillText(`${assetScore(node)}%`, node.px, node.py + 4);
    twinCtx.restore();
  });

}

const reducedMotion =
  typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;

let twinFrame = 0;

function twinShouldAnimate() {
  return !document.hidden && !reducedMotion?.matches;
}

function twinLoop(timestamp) {
  if (timestamp - state.frameTime >= 32) {
    state.frameTime = timestamp;
    state.pulse += 1;
    drawTwin();
  }
  twinFrame = requestAnimationFrame(twinLoop);
}

function startTwin() {
  if (twinFrame) return;
  // A hidden tab still burned a full animation loop, and the map animates
  // continuously, which is exactly what prefers-reduced-motion asks us not to
  // do. Both cases render one static frame instead.
  if (!twinShouldAnimate()) {
    drawTwin();
    return;
  }
  twinFrame = requestAnimationFrame(twinLoop);
}

function stopTwin() {
  if (!twinFrame) return;
  cancelAnimationFrame(twinFrame);
  twinFrame = 0;
}

function syncTwinMotion() {
  stopTwin();
  startTwin();
}

function drawContinuity() {
  const rect = resizeCanvas(els.continuityCanvas, continuityCtx);
  const width = rect.width;
  const height = rect.height;
  const rows = projections();
  els.continuityCanvas.setAttribute("aria-label",
    "Continuity by horizon. " + rows.map(row => `${row.label} ${row.continuity}%`).join(", "));
  const padding = 28;
  const x = row => padding + (width - 2 * padding) * (row.days - 30) / 150;
  const y = row => height - padding - (row.continuity / 100) * (height - padding * 2);

  continuityCtx.save();
  continuityCtx.fillStyle = "#07101c";
  continuityCtx.fillRect(0, 0, width, height);
  drawGrid(continuityCtx, width, height, 38);
  continuityCtx.strokeStyle = colors.cyan;
  continuityCtx.lineWidth = 2;
  continuityCtx.beginPath();
  rows.forEach((row, index) => {
    if (index === 0) continuityCtx.moveTo(x(row), y(row));
    else continuityCtx.lineTo(x(row), y(row));
  });
  continuityCtx.stroke();
  continuityCtx.textAlign = "center";
  continuityCtx.font = "600 12px system-ui";
  rows.forEach(row => {
    continuityCtx.fillStyle = row.days === state.horizon ? colors.safe : colors.text;
    continuityCtx.fillText(row.label, x(row), height - 9);
    continuityCtx.fillText(`${row.continuity}%`, x(row), y(row) - 10);
    continuityCtx.beginPath();
    continuityCtx.arc(x(row), y(row), 4, 0, Math.PI * 2);
    continuityCtx.fill();
  });
  continuityCtx.restore();
}

/* ─── Profile / portfolio ─────────────────────────────────────────── */

/** Applies a decoded scenario to live state and redraws everything. */
function applyScenario(scenario) {
  closeOverlays();
  state.evidenceLog = [];
  state.rehearsalStep = 0;
  state.mission = scenario.mission;
  state.lens = scenario.lens;
  state.horizon = scenario.horizon;
  state.pressure = { ...scenario.pressure };
  state.controls = { ...scenario.controls };
  renderMissionButtons();
  updateControlsFromState();
  renderDashboard();
}

async function shareScenario() {
  const url = scenarioUrl(state, window.location.href);
  try {
    await navigator.clipboard.writeText(url);
    markProfileState("Link copied");
  } catch {
    // Clipboard access needs a secure context and permission; falling back to
    // the address bar still gives the reader something to copy by hand.
    window.history.replaceState(null, "", url);
    markProfileState("Link in URL");
  }
}

/**
 * Loads a posture handed over in the URL fragment.
 *
 * The fragment is cleared afterwards so a reload does not keep resurrecting the
 * shared posture over whatever the reader has since changed.
 */
function loadScenarioFromUrl() {
  const result = readScenarioFromUrl(window.location.href, {
    missions,
    lenses,
    horizons: horizonProfiles
  });
  if (!result) return;

  if (result.scenario) {
    applyScenario(result.scenario);
    markProfileState("Shared");
  } else {
    markProfileState("Bad link");
    console.warn(`Aegis Horizon: ${result.message}`);
  }

  window.history.replaceState(null, "", window.location.pathname + window.location.search);
}

function markProfileState(label) {
  if (els.profileState.textContent !== label) els.profileState.textContent = label;
}

function markProfileChanged() {
  markProfileState("Changed");
}

function profilePayload() {
  return {
    mission: state.mission,
    lens: state.lens,
    horizon: state.horizon,
    pressure: { ...state.pressure },
    controls: { ...state.controls },
    evidenceLog: state.evidenceLog,
    savedAt: new Date().toISOString()
  };
}

function applyProfile(profile) {
  state.mission = profile.mission;
  state.lens = profile.lens;
  state.horizon = profile.horizon;
  state.pressure = { ...profile.pressure };
  state.controls = { ...profile.controls };
  state.evidenceLog = profile.evidenceLog ?? [];
  state.rehearsalStep = 0;
}

function updateControlsFromState() {
  els.agentRange.value = String(state.pressure.agent);
  els.supplierRange.value = String(state.pressure.supplier);
  els.dataRange.value = String(state.pressure.data);

  document.querySelectorAll("[data-control]").forEach((input) => {
    input.checked = Boolean(state.controls[input.dataset.control]);
  });

  setPressed([...els.missionButtons.querySelectorAll("button")], state.mission, "mission");
  setPressed([...document.querySelectorAll("[data-lens]")], state.lens, "lens");
  setPressed([...document.querySelectorAll("[data-horizon]")], state.horizon, "horizon");
}

let studioStore;

function initialWorkspace() {
  const current = initialProfile;
  const profiles = Object.assign(Object.create(null), { [DEFAULT_PROFILE_NAME]: current });
  return { version: 1, profiles, current, activeProfile: DEFAULT_PROFILE_NAME, snapshots: [] };
}

// Keep legacy data intact until the first successful transaction. Only retire
// the exact values read for that transaction, in case an older tab saved again.
function legacyWorkspace() {
  const source = new Map();
  function read(key) {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    try {
      const data = JSON.parse(raw);
      source.set(key, raw);
      return data;
    } catch {
      return null;
    }
  }
  const data = read(portfolioStorageKey);
  const restored = readPortfolio(data, catalogs());
  const prior = restored ?? readPortfolio(read(legacyProfileKey), catalogs());
  const workspace = prior ?? initialWorkspace();
  if (!restored || !Array.isArray(data.snapshots)) {
    workspace.snapshots = sanitizeSnapshotList(read(snapshotsStorageKey), catalogs());
  }
  return {
    workspace,
    unsaved: !prior && !workspace.snapshots.length,
    retire() {
      for (const [key, raw] of source) {
        if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
      }
    }
  };
}

function storedWorkspace(data) {
  if (data === undefined) return legacyWorkspace();
  const workspace = readPortfolio(data, catalogs());
  if (!workspace) throw new Error("Unrecognized studio workspace");
  return { workspace, unsaved: false };
}

async function commitWorkspace(edit) {
  let input;
  try {
    if (!studioStore) throw new Error("Studio storage unavailable");
    const next = await studioStore.update(data => {
      input = storedWorkspace(data);
      return edit(input.workspace, input.unsaved);
    });
    portfolio = next.profiles;
    snapshots = next.snapshots;
    // A blocked legacy cleanup cannot invalidate the committed workspace.
    try { input.retire?.(); } catch { /* Older browser data remains on disk. */ }
    return next;
  } catch {
    markProfileState("Could not save locally");
    return null;
  }
}

function showActiveProfile(workspace) {
  state.activeProfileName = workspace.activeProfile;
  els.profileNameInput.value = workspace.activeProfile;
  applyProfile(workspace.current);
  updateControlsFromState();
  renderDashboard();
}

function renderProfileList() {
  const names = Object.keys(portfolio).sort((a, b) => a.localeCompare(b));
  if (names.length === 0) {
    els.profileList.innerHTML = `<li class="profile-empty">No saved profiles yet</li>`;
    return;
  }

  els.profileList.innerHTML = names
    .map((name) => {
      const active = name === state.activeProfileName ? " is-active" : "";
      const savedAt = portfolio[name]?.savedAt
        ? new Date(portfolio[name].savedAt).toLocaleString()
        : "";
      return `
        <li class="profile-item${active}" data-profile="${escapeHtml(name)}">
          <div class="profile-item-meta">
            <strong>${escapeHtml(name)}</strong>
            <small>${escapeHtml(savedAt)}</small>
          </div>
          <div class="profile-item-actions">
            <button type="button" data-profile-load="${escapeHtml(name)}" title="Load ${escapeHtml(name)}">Load</button>
            <button type="button" data-profile-delete="${escapeHtml(name)}" title="Delete ${escapeHtml(name)}">Del</button>
          </div>
        </li>
      `;
    })
    .join("");
}

async function saveProfile(forceName) {
  const name = sanitizeName(forceName ?? els.profileNameInput.value, state.activeProfileName || DEFAULT_PROFILE_NAME);
  const current = profilePayload();
  if (!await commitWorkspace(workspace => {
    workspace.profiles[name] = current;
    return { ...workspace, activeProfile: name, current };
  })) return;
  els.profileNameInput.value = name;
  state.activeProfileName = name;
  markProfileState("Saved");
  renderProfileList();
}

function saveAsProfile() {
  const name = sanitizeName(els.profileNameInput.value, "");
  if (!name) {
    els.profileNameInput.focus();
    markProfileState("Name?");
    return;
  }
  if (portfolio[name] && name !== state.activeProfileName) {
    const overwrite = window.confirm(`Profile "${name}" already exists. Overwrite?`);
    if (!overwrite) return;
  }
  saveProfile(name);
}

async function loadNamedProfile(name) {
  const workspace = await commitWorkspace(local => {
    if (!local.profiles[name]) return local;
    return { ...local, activeProfile: name, current: local.profiles[name] };
  });
  if (!workspace) return;
  if (!portfolio[name]) {
    renderProfileList();
    markProfileState("Profile unavailable");
    return;
  }
  showActiveProfile(workspace);
  markProfileState("Loaded");
  renderProfileList();
}

async function deleteNamedProfile(name) {
  if (!portfolio[name] || !window.confirm(`Delete profile "${name}"?`)) return;
  const deletingActive = state.activeProfileName === name;
  const workspace = await commitWorkspace(local => {
    delete local.profiles[name];
    if (!deletingActive) return local;
    const activeProfile = Object.keys(local.profiles)[0] ?? DEFAULT_PROFILE_NAME;
    return { ...local, activeProfile, current: local.profiles[activeProfile] ?? profilePayload() };
  });
  if (!workspace) return;
  if (deletingActive) showActiveProfile(workspace);
  markProfileState("Deleted");
  renderProfileList();
}

async function refreshSavedLists() {
  if (!studioStore) return;
  try {
    const { workspace } = storedWorkspace(await studioStore.read());
    // Preserve this tab's in-progress controls when another tab saves.
    portfolio = workspace.profiles;
    snapshots = workspace.snapshots;
    renderProfileList();
    renderSnapshotList();
    if (!els.compareModal.hidden) {
      fillCompareSelects();
      renderCompareResults();
    }
  } catch {
    markProfileState("Could not refresh saved profiles");
  }
}

async function loadPortfolioFromStorage() {
  let workspace;
  try {
    studioStore = await openStudioStore(refreshSavedLists);
    workspace = storedWorkspace(await studioStore.read()).workspace;
    markProfileState("Ready");
  } catch {
    // Never start a competing writable copy when the database is unavailable.
    studioStore = null;
    try { workspace = legacyWorkspace().workspace; } catch { workspace = initialWorkspace(); }
    markProfileState("Session only");
  }
  portfolio = workspace.profiles;
  snapshots = workspace.snapshots;
  state.activeProfileName = workspace.activeProfile;
  applyProfile(workspace.current);
}

function exportPortfolio() {
  const payload = {
    project: "Aegis Horizon",
    kind: "twin-portfolio",
    version: 1,
    exportedAt: new Date().toISOString(),
    activeProfile: state.activeProfileName,
    profiles: portfolio,
    current: profilePayload(),
    snapshots
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `aegis-horizon-portfolio-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  markProfileState("Exported");
}

async function importPortfolioFile(file) {
  let incoming;
  try {
    // Apply the storage cap after matching existing snapshot IDs.
    incoming = readPortfolio(JSON.parse(await file.text()), catalogs(), Infinity);
  } catch {
    // Unreadable files and malformed JSON share the same recovery path.
  }
  if (!incoming) {
    markProfileState("Invalid portfolio");
    return;
  }

  let skipped;
  const workspace = await commitWorkspace((local, unsaved) => {
    if (unsaved) {
      // The default sample on a first visit has never been saved by the user.
      local.profiles = Object.create(null);
    }
    const merged = mergePortfolio(local, incoming);
    skipped = merged.skipped;
    return merged.workspace;
  });
  if (!workspace) return;
  showActiveProfile(workspace);
  renderProfileList();
  renderSnapshotList();
  markProfileState(skipped ? `Imported · ${skipped} snapshots over limit` : "Imported");
}

/* ─── Snapshots ───────────────────────────────────────────────────── */

/** The catalogs a restored snapshot is allowed to reference. */
function catalogs() {
  return { missions, lenses, horizons: horizonProfiles };
}

async function captureSnapshot() {
  const name = sanitizeName(els.snapshotNameInput.value, `Snapshot ${snapshots.length + 1}`);
  els.snapshotNameInput.value = name;
  const snap = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    capturedAt: new Date().toISOString(),
    evidenceLog: state.evidenceLog.filter(row => row.mission === state.mission),
    modelVersion: STUDIO_MODEL,
    mission: state.mission,
    missionTitle: mission().title,
    code: mission().code,
    lens: state.lens,
    horizon: state.horizon,
    integrity: integrityScore(),
    continuity: continuityScore(),
    decisionLoad: decisionLoad(),
    coverage: coverage(),
    pressure: { ...state.pressure },
    controls: { ...state.controls }
  };
  if (!await commitWorkspace(local => ({
    ...local,
    snapshots: [snap, ...local.snapshots].slice(0, MAX_SNAPSHOTS)
  }))) return;
  renderSnapshotList();
  if (els.profileState.textContent === "Could not save locally") markProfileState("Snapshot saved");
  els.snapshotNameInput.value = "";
}

async function deleteSnapshot(id) {
  if (!await commitWorkspace(local => ({
    ...local,
    snapshots: local.snapshots.filter(snap => snap.id !== id)
  }))) return;
  renderSnapshotList();
  if (!els.compareModal.hidden) {
    fillCompareSelects();
    renderCompareResults();
  }
}

function renderSnapshotList() {
  els.snapshotCount.textContent = String(snapshots.length);
  if (snapshots.length === 0) {
    els.snapshotList.innerHTML = `<li class="profile-empty">No snapshots yet</li>`;
    return;
  }

  els.snapshotList.innerHTML = snapshots
    .map((snap) => {
      const when = Number.isFinite(Date.parse(snap.capturedAt)) ? new Date(snap.capturedAt).toLocaleString() : "Date unknown";
      return `
        <li class="snapshot-item" data-snapshot-id="${escapeHtml(snap.id)}">
          <div class="profile-item-meta">
            <strong>${escapeHtml(snap.name)}</strong>
            <small>I ${num(snap.integrity)}% · C ${num(snap.continuity)}% · ${escapeHtml(when)}</small>
          </div>
          <div class="profile-item-actions">
            <button type="button" data-snapshot-delete="${escapeHtml(snap.id)}" title="Delete snapshot">Del</button>
          </div>
        </li>
      `;
    })
    .join("");
}

function fillCompareSelects() {
  const options =
    snapshots.length === 0
      ? `<option value="">No snapshots</option>`
      : snapshots
          .map(
            (snap) =>
              `<option value="${escapeHtml(snap.id)}">${escapeHtml(snap.name)} (${num(snap.integrity)}/${num(snap.continuity)})</option>`
          )
          .join("");
  const prevA = els.compareSelectA.value;
  const prevB = els.compareSelectB.value;
  els.compareSelectA.innerHTML = options;
  els.compareSelectB.innerHTML = options;
  if (snapshots.length >= 2) {
    const recent = [...snapshots].sort((a, b) =>
      (Date.parse(b.capturedAt) || 0) - (Date.parse(a.capturedAt) || 0)
    );
    els.compareSelectB.value = recent.some(s => s.id === prevB) ? prevB : recent[0].id;
    const candidates = recent.filter(s => s.id !== els.compareSelectB.value);
    els.compareSelectA.value = candidates.some(s => s.id === prevA) ? prevA : candidates[0]?.id ?? "";
  } else if (snapshots.length === 1) {
    els.compareSelectA.value = snapshots[0].id;
    els.compareSelectB.value = snapshots[0].id;
  }
}

function deltaClass(value) {
  if (value > 0) return "delta-up";
  if (value < 0) return "delta-down";
  return "delta-flat";
}

function formatDelta(value, suffix = "") {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value}${suffix}`;
}

function snapshotEvidence(snap) {
  if (!snap.mission || snap.modelVersion !== STUDIO_MODEL) return "Unknown";
  const captured = { ...snap, evaluatedOn: snap.capturedAt.slice(0, 10) };
  return String(scoreEvidenceReady(captured, missions[snap.mission]));
}

function renderCompareResults() {
  const a = snapshots.find((s) => s.id === els.compareSelectA.value);
  const b = snapshots.find((s) => s.id === els.compareSelectB.value);

  if (!a || !b || a.id === b.id) {
    els.compareResults.textContent = snapshots.length < 2
      ? "Capture two snapshots to compare them."
      : "Choose a different snapshot for A or B.";
    return;
  }

  const dIntegrity = b.integrity - a.integrity;
  const dContinuity = b.continuity - a.continuity;
  const dLoad = b.decisionLoad - a.decisionLoad;
  const dCoverage = b.coverage - a.coverage;
  const dAgent = (b.pressure?.agent ?? 0) - (a.pressure?.agent ?? 0);
  const dSupplier = (b.pressure?.supplier ?? 0) - (a.pressure?.supplier ?? 0);
  const dData = (b.pressure?.data ?? 0) - (a.pressure?.data ?? 0);

  const changedControls = Object.entries(safeguardLabels()).filter(([key]) => a.controls[key] !== b.controls[key]);
  els.compareResults.innerHTML = `
    <div class="compare-headers">
      <div>
        <span>A</span>
        <strong>${escapeHtml(a.name)}</strong>
        <small>${escapeHtml(a.missionTitle || a.mission || "")}</small>
      </div>
      <div>
        <span>B</span>
        <strong>${escapeHtml(b.name)}</strong>
        <small>${escapeHtml(b.missionTitle || b.mission || "")}</small>
      </div>
    </div>
    <table class="compare-table">
      <thead>
        <tr><th>Metric</th><th>A</th><th>B</th><th>Δ (B−A)</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>Integrity</td>
          <td>${num(a.integrity)}%</td>
          <td>${num(b.integrity)}%</td>
          <td class="${deltaClass(dIntegrity)}">${formatDelta(dIntegrity, " pts")}</td>
        </tr>
        <tr>
          <td>Continuity</td>
          <td>${num(a.continuity)}%</td>
          <td>${num(b.continuity)}%</td>
          <td class="${deltaClass(dContinuity)}">${formatDelta(dContinuity, " pts")}</td>
        </tr>
        <tr>
          <td>Decision load</td>
          <td>${num(a.decisionLoad)}</td>
          <td>${num(b.decisionLoad)}</td>
          <td class="${deltaClass(-dLoad)}">${formatDelta(dLoad)}</td>
        </tr>
        <tr>
          <td>Safeguards</td>
          <td>${num(a.coverage)}%</td>
          <td>${num(b.coverage)}%</td>
          <td class="${deltaClass(dCoverage)}">${formatDelta(dCoverage, " pts")}</td>
        </tr>
        <tr>
          <td>Current evidence at capture</td>
          <td>${snapshotEvidence(a)}</td>
          <td>${snapshotEvidence(b)}</td>
          <td>—</td>
        </tr>
        <tr>
          <td>Agent authority</td>
          <td>${a.pressure?.agent ?? "—"}</td>
          <td>${b.pressure?.agent ?? "—"}</td>
          <td class="${deltaClass(-dAgent)}">${formatDelta(dAgent)}</td>
        </tr>
        <tr>
          <td>Supplier coupling</td>
          <td>${a.pressure?.supplier ?? "—"}</td>
          <td>${b.pressure?.supplier ?? "—"}</td>
          <td class="${deltaClass(-dSupplier)}">${formatDelta(dSupplier)}</td>
        </tr>
        <tr>
          <td>Data gravity</td>
          <td>${a.pressure?.data ?? "—"}</td>
          <td>${b.pressure?.data ?? "—"}</td>
          <td class="${deltaClass(-dData)}">${formatDelta(dData)}</td>
        </tr>
        <tr>
          <td>Horizon</td>
          <td>${a.horizon ? a.horizon + "d" : "—"}</td>
          <td>${b.horizon ? b.horizon + "d" : "—"}</td>
          <td class="delta-flat">${a.horizon === b.horizon ? "same" : `${a.horizon ?? "—"}→${b.horizon ?? "—"}`}</td>
        </tr>
        <tr>
          <td>Lens</td>
          <td>${escapeHtml(a.lens ?? "—")}</td>
          <td>${escapeHtml(b.lens ?? "—")}</td>
          <td class="delta-flat">${a.lens === b.lens ? "same" : `${escapeHtml(a.lens ?? "—")}→${escapeHtml(b.lens ?? "—")}`}</td>
        </tr>
        ${changedControls.map(([key, label]) => `<tr>
          <td>${escapeHtml(label)}</td><td>${a.controls[key] ? "On" : "Off"}</td>
          <td>${b.controls[key] ? "On" : "Off"}</td><td>${b.controls[key] ? "Enabled" : "Disabled"}</td>
        </tr>`).join("")}
      </tbody>
    </table>
  `;
}

function openCompareModal() {
  closeOverlays();
  fillCompareSelects();
  renderCompareResults();
  openOverlay(els.compareModal, els.closeCompareModal);
}

/* ─── Dialog focus management ─────────────────────────────────────── */

/** The control that opened the current dialog, so focus can go back to it. */
let overlayReturnFocus = null;

function openOverlay(element, initialFocus, trigger) {
  // Remember where focus came from before the dialog steals it. closeOverlays()
  // runs first in several callers, so only record a target outside any dialog.
  const active = trigger ?? document.activeElement;
  if (active instanceof HTMLElement && !active.closest(".modal-panel, .overlay")) {
    overlayReturnFocus = active;
  }
  element.hidden = false;
  initialFocus?.focus();
}

function closeOverlay(element) {
  if (element.hidden) return;
  const active = document.activeElement;
  element.hidden = true;
  // Only reclaim focus if it was inside the dialog we just hid — otherwise the
  // user has already moved on and we would yank them back.
  // WebKit can move focus to the body when a pointer activates a dialog button.
  if (active === document.body || (active instanceof HTMLElement && element.contains(active))) {
    if (overlayReturnFocus?.isConnected) overlayReturnFocus.focus();
    else active.blur();
  }
}

function openOverlayElement() {
  return document.querySelector(".modal-backdrop:not([hidden])");
}

/**
 * Keeps Tab inside an open dialog.
 *
 * aria-modal="true" tells assistive technology to ignore the background, but
 * the browser will still tab into it, so the keyboard has to be held here
 * explicitly.
 */
function trapOverlayFocus(event) {
  if (event.key !== "Tab") return;
  const overlay = openOverlayElement();
  if (!overlay) return;

  const focusable = focusableWithin(overlay);
  if (focusable.length === 0) {
    event.preventDefault();
    return;
  }

  const target = nextFocusTarget(focusable, document.activeElement, event.shiftKey);
  if (target) {
    event.preventDefault();
    target.focus();
  }
}

function closeCompareModal() {
  closeOverlay(els.compareModal);
}

/* ─── Packet export + print report ────────────────────────────────── */

function buildPacketPayload(generatedAt = new Date().toISOString()) {
  const active = mission();
  const score = integrityScore();
  const rows = buildPolicyRows(score);
  return {
    project: "Aegis Horizon",
    mode: "resilience-twin-studio",
    modelVersion: STUDIO_MODEL,
    evaluatedOn: state.evaluatedOn,
    projections: projections(),
    evidenceReview: evidenceLedger(state, active),
    mission: active.title,
    code: active.code,
    sector: active.sector,
    crownJewel: active.crownJewel,
    decisionLens: lens().label,
    horizonDays: state.horizon,
    integrity: score,
    continuity: continuityScore(),
    decisionLoad: decisionLoad(),
    pressure: { ...state.pressure },
    safeguards: { ...state.controls },
    tabletopTimeline: active.timeline,
    generatedPolicies: rows.map((row) => row.rule),
    policyTechniques: rows.map((row) => ({
      rule: row.rule,
      techniques: techniqueLabelsSafe(row.techniques)
    })),
    techniqueCoverage: techniqueCoverage(rows).map((t) => t.label),
    futuresSignals: active.signals,
    evidence: active.evidence,
    csf: csfFunctions(...scoreArgs()),
    resilienceIndex: scoreResilienceIndex(...scoreArgs()),
    playbook: playbookBeats(...scoreArgs()),
    profileName: state.activeProfileName,
    generatedAt
  };
}

function techniqueLabelsSafe(ids) {
  return ids.map((id) => techniqueCatalog[id]?.label ?? id);
}

function downloadPacketJson(payload, digest, signingFields) {
  const packet = { ...payload, integrityDigest: { algorithm: "SHA-256", digest }, ...signingFields };
  const blob = new Blob([JSON.stringify(packet, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `aegis-horizon-${payload.code.toLowerCase()}-${signingFields ? "signed" : "packet"}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  lastExportedPacket = { json: JSON.stringify(payload), generatedAt: payload.generatedAt, digest, signed: Boolean(signingFields) };
  renderSignStatus();
}

async function exportPacket() {
  const payload = buildPacketPayload();
  downloadPacketJson(payload, await digestPacketPayload(payload));
}

async function signAndExportPacket() {
  const payload = buildPacketPayload();
  const digest = await digestPacketPayload(payload);

  if (!webCryptoAvailable()) {
    downloadPacketJson(payload, digest);
    return;
  }

  try {
    const keys = await ensureDeviceKeys();
    const bytes = canonicalJsonBytes(payload);
    const signature = await signPacket(bytes, keys.privateKey);
    const publicKey = await exportPublicJwk(keys.publicKey);
    downloadPacketJson(payload, digest, { alg: PACKET_ALG, publicKey, signature });
  } catch {
    downloadPacketJson(payload, digest);
  }
}

function openVerifyPacket() {
  closeOverlays();
  els.verifyPacketInput.value = "";
  els.verifyPacketResult.replaceChildren();
  openOverlay(els.verifyPacketModal, els.verifyPacketInput);
}

async function checkPacketFile(file) {
  const output = els.verifyPacketResult;
  output.textContent = "Checking packet…";
  let result;
  if (file.size > 4 * 1024 * 1024) {
    result = { status: "invalid", detail: "Choose a policy packet smaller than 4 MiB." };
  } else {
    try {
      result = await verifyExportedPacket(JSON.parse(await file.text()));
    } catch {
      result = { status: "invalid", detail: "Unable to read this file as a JSON policy packet." };
    }
  }
  if (els.verifyPacketInput.files[0] !== file) return;
  const headings = {
    signed: "Signature verified",
    "digest-only": "Digest matches · unsigned",
    unverified: "Verification unavailable",
    invalid: "Verification failed"
  };
  const heading = document.createElement("strong");
  heading.textContent = headings[result.status];
  const detail = document.createElement("p");
  detail.className = "muted-copy";
  detail.textContent = result.detail;
  output.replaceChildren(heading, detail);
  if (result.fingerprint) {
    const fingerprint = document.createElement("p");
    fingerprint.textContent = `SHA-256 key fingerprint · ${result.fingerprint.match(/.{8}/g).join(" ")}`;
    output.append(fingerprint);
  }
}

async function preparePrintReport({ computeDigest }) {
  const active = mission();
  const score = integrityScore();
  const continuity = continuityScore();
  const cover = coverage();
  const rows = buildPolicyRows(score);
  const coverageList = techniqueCoverage(rows);
  const loadDelay = Math.max(0, Math.round((decisionLoad() - 20) / 6));

  // Reuse an exported digest only for the exact payload it covered.
  const payload = buildPacketPayload(lastExportedPacket?.generatedAt);
  const matchingExport = lastExportedPacket?.json === JSON.stringify(payload) ? lastExportedPacket : null;
  if (!matchingExport) payload.generatedAt = new Date().toISOString();

  els.printMissionTitle.textContent = active.title;
  els.printMissionMeta.textContent = `${active.code} · ${active.sector} · ${lens().label} lens · ${horizon().label} horizon · Profile: ${state.activeProfileName}`;
  document.querySelector("#printProjection").textContent =
    `${payload.modelVersion} · Evaluated ${payload.evaluatedOn} UTC · Integrity / continuity by horizon ` +
    payload.projections.map(row => `${row.label} ${row.integrity}% / ${row.continuity}%`).join(" · ");
  els.printIntegrity.textContent = `${score}%`;
  els.printContinuity.textContent = `${continuity}%`;
  els.printSafeguards.textContent = `${cover}%`;
  els.printDecisionLoad.textContent = String(decisionLoad());
  els.printDecisionSummary.textContent = `${decisionHeadline(score)}. ${decisionSummary(score)}`;
  const faults = faultSummary(active);
  const spof = faults.articulation.map((node) => node.label);
  const stranded = faults.stranded.map((node) => node.label);
  const faultLine = spof.length
    ? `Single points of failure: ${spof.join(", ")}.`
    : "No single point of failure on the trust graph.";
  const strandLine = stranded.length
    ? ` Stranded from the crown jewel: ${stranded.join(", ")}.`
    : " Every catalogued asset can reach the crown jewel.";
  const redundancy = redundancyScore(active);
  const bridgeLine =
    redundancy == null
      ? ""
      : ` Redundancy ${redundancy}. Bridge paths: ${
          faults.bridges.length
            ? faults.bridges.map((edge) => `${edge.fromLabel}–${edge.toLabel}`).join(", ")
            : "none"
        }.`;
  els.printPressureSummary.textContent = `Pressure — agent ${state.pressure.agent}, supplier ${state.pressure.supplier}, data ${state.pressure.data} (avg ${pressureScore()}). Safeguards: approvals ${state.controls.approvals ? "on" : "off"}, recovery ${state.controls.recovery ? "on" : "off"}, attestation ${state.controls.attestation ? "on" : "off"}, privacy ${state.controls.privacy ? "on" : "off"}. Crown jewel: ${active.crownJewel}. ${faultLine}${strandLine}${bridgeLine}`;

  els.printPolicyList.innerHTML = rows
    .map((row) => {
      const chips = row.techniques.map((id) => techniqueCatalog[id]?.label ?? id).join(", ");
      return `<li><strong>${escapeHtml(row.rule)}</strong><br><span class="print-chips">${escapeHtml(chips)}</span></li>`;
    })
    .join("");

  els.printTechniqueList.innerHTML = coverageList
    .map((t) => `<li><strong>${escapeHtml(t.label)}</strong> — ${escapeHtml(t.blurb)}</li>`)
    .join("");

  els.printTimelineList.innerHTML = active.timeline
    .map(([time, action], index) => {
      const minutes = Number.parseInt(time, 10) + index * loadDelay;
      return `<li><strong>${String(minutes).padStart(2, "0")}m</strong> — ${escapeHtml(action)}</li>`;
    })
    .join("");

  els.printEvidenceList.innerHTML = payload.evidenceReview
    .map(({ claim, status, history }) => {
      const last = history.at(-1);
      const detail = last?.source ? ` · ${last.source} · ${last.owner} · ${last.reviewer} · ${last.scope} · ${last.observedOn} to ${last.expiresOn} · ${last.reason}` : "";
      return `<li>${escapeHtml(claim)} — ${status}${escapeHtml(detail)}</li>`;
    })
    .join("");

  const csf = csfFunctions(...scoreArgs());
  const index = scoreResilienceIndex(...scoreArgs());
  const playbook = playbookBeats(...scoreArgs());
  if (els.printCsfList) {
    els.printCsfList.innerHTML = CSF_KEYS.map((key) => {
      return `<li><strong>${escapeHtml(CSF_LABELS[key])}</strong> — ${num(csf[key])}</li>`;
    }).join("");
  }
  if (els.printResilienceIndex) {
    els.printResilienceIndex.textContent = `Resilience index: ${num(index)}`;
  }
  if (els.printPlaybookList) {
    els.printPlaybookList.innerHTML = playbook
      .map((beat) => `<li><strong>${escapeHtml(beat.stage)}</strong> — ${escapeHtml(beat.action)}</li>`)
      .join("");
  }

  els.printGeneratedAt.textContent = `Generated ${new Date(payload.generatedAt).toLocaleString()} · Aegis Horizon · Local-first defensive twin`;
  if (!webCryptoAvailable() && !matchingExport) {
    els.printDigest.textContent = "SHA-256 unavailable in this browser.";
    return;
  }
  if (!matchingExport && !computeDigest) {
    // The native beforeprint event must populate the page synchronously.
    els.printDigest.textContent = "Choose Policy packet → Print in the studio to include a SHA-256 digest.";
    return;
  }
  const digest = matchingExport?.digest ?? await digestPacketPayload(payload);
  els.printDigest.textContent = digest === "unavailable" ? "SHA-256 unavailable in this browser." : `SHA-256 packet digest: ${digest}`;
}

async function printReport() {
  await preparePrintReport({ computeDigest: true });
  document.body.classList.add("is-printing");
  window.print();
  window.setTimeout(() => {
    document.body.classList.remove("is-printing");
  }, 400);
}

/* ─── Events ──────────────────────────────────────────────────────── */

function startRehearsal() {
  state.rehearsalStep = 0;
  els.rehearseButton.classList.add("is-busy");
  renderDashboard();
  window.setTimeout(() => els.rehearseButton.classList.remove("is-busy"), 460);
}

function nextRehearsalBeat() {
  const last = Math.max(0, mission().timeline.length - 1);
  state.rehearsalStep = Math.min(last, rehearsalIndex() + 1);
  renderDashboard();
}

function previousRehearsalBeat() {
  state.rehearsalStep = Math.max(0, rehearsalIndex() - 1);
  renderDashboard();
}

function resetRehearsal() {
  state.rehearsalStep = 0;
  renderDashboard();
}

function exportPacketCsv() {
  const csv = buildPacketCsv(integrityScore(), ...scoreArgs());
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `aegis-horizon-${mission().code.toLowerCase()}-packet.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function exportPacketMarkdown() {
  const markdown = packetMarkdown(integrityScore(), ...scoreArgs());
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `aegis-horizon-${mission().code.toLowerCase()}-packet.md`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function renderAdvice(score) {
  const items = postureAdvice(score, state);
  els.adviceList.innerHTML = items.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
}

function csfRadarSvg(csf) {
  const cx = 72;
  const cy = 72;
  const radius = 50;
  const axis = (index, mag) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / CSF_KEYS.length;
    return [cx + Math.cos(angle) * mag, cy + Math.sin(angle) * mag];
  };
  const ring = (scale) => CSF_KEYS.map((_, index) => axis(index, radius * scale).map((n) => n.toFixed(1)).join(",")).join(" ");
  const valuePts = CSF_KEYS.map((key, index) =>
    axis(index, radius * (num(csf[key]) / 100)).map((n) => n.toFixed(1)).join(",")
  ).join(" ");
  const short = { govern: "GV", identify: "ID", protect: "PR", detect: "DE", respond: "RS", recover: "RC" };
  const labels = CSF_KEYS.map((key, index) => {
    const [x, y] = axis(index, radius + 14);
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle">${escapeHtml(short[key])}</text>`;
  }).join("");
  return `
    <svg class="csf-radar" viewBox="0 0 144 144" role="img" aria-hidden="true">
      <polygon class="csf-ring" points="${ring(1)}"></polygon>
      <polygon class="csf-ring" points="${ring(0.66)}"></polygon>
      <polygon class="csf-ring" points="${ring(0.33)}"></polygon>
      <polygon class="csf-value" points="${valuePts}"></polygon>
      ${labels}
    </svg>
  `;
}

function renderCsfPanel() {
  if (!els.csfPanel) return;
  const csf = csfFunctions(...scoreArgs());
  const index = scoreResilienceIndex(...scoreArgs());
  const bars = CSF_KEYS.map((key) => {
    const value = num(csf[key]);
    return `
      <div class="csf-bar">
        <span>${escapeHtml(CSF_LABELS[key])}</span>
        <div class="csf-track" aria-hidden="true"><i style="width:${value}%"></i></div>
        <strong>${value}</strong>
      </div>
    `;
  }).join("");
  els.csfPanel.innerHTML = `
    <div class="csf-head">
      <span>NIST CSF 2.0 · Exercise scores</span>
      <strong>Index ${num(index)}</strong>
    </div>
    <div class="csf-body">
      ${csfRadarSvg(csf)}
      <div class="csf-bars">${bars}</div>
    </div>
  `;
}

function renderPlaybook() {
  if (!els.playbookList) return;
  const beats = playbookBeats(...scoreArgs());
  if (els.playbookState) {
    els.playbookState.textContent = `${beats.length} beats`;
  }
  els.playbookList.innerHTML = beats
    .map((beat, index) => {
      return `
        <li>
          <span>${String(index + 1).padStart(2, "0")} ${escapeHtml(beat.stage)}</span>
          <p>${escapeHtml(beat.action)}</p>
        </li>
      `;
    })
    .join("");
}

function renderHorizonStrip() {
  const rows = projections();
  els.horizonStrip.innerHTML = rows
    .map((row) => {
      return `
        <div aria-current="${row.days === state.horizon}">
          <span>${escapeHtml(row.label)}</span>
          <strong>${row.integrity}%</strong>
        </div>
      `;
    })
    .join("");
  const drop = horizonDrop(state, mission(), lens(), horizonProfiles, controlWeights);
  if (els.horizonDrop) {
    els.horizonDrop.textContent = drop
      ? `Integrity falls ${drop.drop} points from 30 to 180 days.`
      : "";
  }
  const continuity = continuityDrop(state, mission(), lens(), horizonProfiles, controlWeights);
  if (els.continuityDrop) {
    els.continuityDrop.textContent = continuity
      ? `Continuity falls ${continuity.drop} points over the same period.`
      : "";
  }
}

function closeSweepModal() {
  closeOverlay(els.sweepModal);
}

function closeGapsModal() {
  closeOverlay(els.gapsModal);
}

function closeMissionCompareModal() {
  closeOverlay(els.missionCompareModal);
}

function closeHelpOverlay() {
  closeOverlay(els.helpOverlay);
}

function closeOverlays() {
  const overlay = openOverlayElement();
  if (overlay) closeOverlay(overlay);
}

function renderSweepTable() {
  const samples = pressureSweep(...scoreArgs(), { key: "agent", steps: 9 });
  els.sweepTable.innerHTML = `
    <table class="compare-table sweep-table">
      <thead>
        <tr>
          <th>Agent pressure</th>
          <th>Integrity</th>
          <th>Continuity</th>
        </tr>
      </thead>
      <tbody>
        ${samples
          .map((row) => {
            return `
              <tr>
                <td>${Math.round(row.pressure)}</td>
                <td>${row.integrity}</td>
                <td>${row.continuity}</td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;
}

function openSweepModal() {
  closeOverlays();
  renderSweepTable();
  openOverlay(els.sweepModal, els.closeSweepModal);
}

function plannedSafeguards() {
  return Object.fromEntries([...els.gapsTable.querySelectorAll("[data-plan-control]")].map(
    (input) => [input.dataset.planControl, input.checked]
  ));
}

function renderPlanResults() {
  const [live, ...model] = scoreArgs();
  const controls = plannedSafeguards();
  const planned = { ...live, controls };
  const metrics = [
    ["Integrity", scoreIntegrity],
    ["Continuity", scoreContinuity],
    ["Coverage", scoreCoverage]
  ];
  els.planResults.innerHTML = metrics.map(([label, score]) => {
    const current = score(live, ...model);
    const projected = score(planned, ...model);
    const delta = projected - current;
    return `<tr>
      <th scope="row">${label}</th>
      <td>${current}%</td>
      <td>${projected}%</td>
      <td class="${deltaClass(delta)}">${formatDelta(delta)} pts</td>
    </tr>`;
  }).join("");
  const currentCsf = csfFunctions(live, ...model);
  const targetCsf = csfFunctions(planned, ...model);
  document.getElementById("planCsf").innerHTML = CSF_KEYS.map(key => {
    const change = targetCsf[key] - currentCsf[key];
    return `<tr><th scope="row">${escapeHtml(CSF_LABELS[key])}</th>
      <td>${currentCsf[key]}</td><td>${targetCsf[key]}</td>
      <td class="${deltaClass(change)}">${formatDelta(change)} pts</td></tr>`;
  }).join("");
  planner.refresh(controls, [live, ...model]);
}

function safeguardLabels() {
  return Object.fromEntries([...document.querySelectorAll("input[data-control]")].map(
    input => [input.dataset.control, input.labels[0].textContent.trim()]
  ));
}

function renderGapsTable() {
  const { flips } = controlDeltas(...scoreArgs());
  const best = bestFlip(...scoreArgs());
  const worst = worstFlip(...scoreArgs());
  const labels = safeguardLabels();
  planner.initialize(labels, mission());
  els.planContext.textContent = `${mission().title} · ${lens().label} · ${horizon().label}`;
  els.gapsTable.innerHTML = flips.map((flip) => {
    const key = escapeHtml(flip.key);
    let rank = "";
    if (flip.key === best?.key) rank = ' · <span class="is-best-flip">highest</span>';
    else if (flip.key === worst?.key) rank = ' · <span class="is-worst-flip">lowest</span>';
    const liveOn = state.controls[flip.key];
    return `<label class="plan-option">
      <input type="checkbox" data-plan-control="${key}" aria-labelledby="plan-label-${key}"
        aria-describedby="plan-effect-${key}" ${liveOn ? "checked" : ""}>
      <span id="plan-label-${key}">${escapeHtml(labels[flip.key] ?? flip.key)}</span>
      <small id="plan-effect-${key}">Live ${liveOn ? "on" : "off"} · Switch ${flip.wouldBe ? "on" : "off"}
        <strong class="${deltaClass(flip.dIntegrity)}">${formatDelta(flip.dIntegrity)} pts</strong>${rank}</small>
    </label>`;
  }).join("");
  renderPlanResults();
}

function applySafeguardPlan() {
  renderPlanResults();
  if (els.applyPlan.disabled) return;
  state.controls = plannedSafeguards();
  closeGapsModal();
  updateControlsFromState();
  markProfileChanged();
  renderDashboard();
}

function openGapsModal() {
  closeOverlays();
  renderGapsTable();
  openOverlay(els.gapsModal, els.closeGapsModal, els.gapsButton);
}

function missionOptionMarkup() {
  return Object.entries(missions)
    .map(([id, item]) => {
      return `<option value="${escapeHtml(id)}">${escapeHtml(id)} — ${escapeHtml(item.label)}</option>`;
    })
    .join("");
}

function fillMissionCompareSelects() {
  const markup = missionOptionMarkup();
  const previousA = els.missionCompareSelectA.value;
  const previousB = els.missionCompareSelectB.value;
  els.missionCompareSelectA.innerHTML = markup;
  els.missionCompareSelectB.innerHTML = markup;

  const ids = Object.keys(missions);
  const idA = missions[previousA] ? previousA : state.mission;
  const fallbackB = ids.find((id) => id !== idA) ?? idA;
  const idB = missions[previousB] && previousB !== idA ? previousB : fallbackB;

  els.missionCompareSelectA.value = idA;
  els.missionCompareSelectB.value = idB;
}

function renderMissionCompare() {
  const idA = els.missionCompareSelectA.value;
  const idB = els.missionCompareSelectB.value;
  if (!missions[idA] || !missions[idB]) {
    els.missionCompareResults.innerHTML = `<p class="muted-copy">Pick two missions to score at the current pressure and safeguards.</p>`;
    return;
  }

  const result = scoreCompareMissions(state, missions, lens(), horizon(), controlWeights, idA, idB);
  const labelA = missions[result.a.id]?.label ?? result.a.id;
  const labelB = missions[result.b.id]?.label ?? result.b.id;

  els.missionCompareResults.innerHTML = `
    <table class="compare-table">
      <thead>
        <tr>
          <th></th>
          <th>A · ${escapeHtml(labelA)}</th>
          <th>B · ${escapeHtml(labelB)}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th>Id</th>
          <td>${escapeHtml(result.a.id)}</td>
          <td>${escapeHtml(result.b.id)}</td>
        </tr>
        <tr>
          <th>Integrity</th>
          <td>${result.a.integrity}%</td>
          <td>${result.b.integrity}%</td>
        </tr>
        <tr>
          <th>Continuity</th>
          <td>${result.a.continuity}%</td>
          <td>${result.b.continuity}%</td>
        </tr>
        <tr>
          <th>Coverage</th>
          <td>${result.a.coverage}%</td>
          <td>${result.b.coverage}%</td>
        </tr>
      </tbody>
    </table>
    <p class="muted-copy">Same pressure and safeguards; only the mission catalog entry is swapped.</p>
  `;
}

function openMissionCompareModal() {
  closeOverlays();
  fillMissionCompareSelects();
  renderMissionCompare();
  openOverlay(els.missionCompareModal, els.closeMissionCompareModal);
}

function openHelpOverlay() {
  closeOverlays();
  openOverlay(els.helpOverlay, els.closeHelpOverlay);
}

function syncHeatToggle() {
  els.heatToggle.classList.toggle("is-active", state.heat);
  els.heatToggle.setAttribute("aria-pressed", String(state.heat));
}

function toggleHeat() {
  state.heat = !state.heat;
  syncHeatToggle();
  if (!twinFrame) drawTwin();
}

function bindEvents() {
  const controlsDrawer = document.getElementById("mission-controls");
  const compactLayout = window.matchMedia("(max-width: 900px)");
  controlsDrawer.open = !compactLayout.matches || window.location.hash === "#mission-controls";
  compactLayout.addEventListener("change", (event) => {
    controlsDrawer.open = !event.matches || controlsDrawer.contains(document.activeElement);
  });
  document.querySelector('.section-nav a[href="#mission-controls"]').addEventListener("click", () => {
    controlsDrawer.open = true;
  });

  const packetTools = document.querySelector(".packet-tools");
  document.addEventListener("pointerdown", (event) => {
    if (!packetTools.contains(event.target) && !event.target.closest(".modal-backdrop")) {
      packetTools.open = false;
    }
  });

  if (els.missionSearch) {
    els.missionSearch.addEventListener("input", () => {
      state.missionQuery = els.missionSearch.value;
      renderMissionButtons();
    });
  }

  els.missionButtons.addEventListener("click", (event) => {
    const button = event.target.closest("[data-mission]");
    if (!button) return;
    state.mission = button.dataset.mission;
    state.rehearsalStep = 0;
    setPressed([...els.missionButtons.querySelectorAll("button")], state.mission, "mission");
    markProfileChanged();
    renderDashboard();
  });

  document.querySelectorAll("[data-lens]").forEach((button) => {
    button.addEventListener("click", () => {
      state.lens = button.dataset.lens;
      setPressed([...document.querySelectorAll("[data-lens]")], state.lens, "lens");
      markProfileChanged();
      renderDashboard();
    });
  });

  document.querySelectorAll("[data-horizon]").forEach((button) => {
    button.addEventListener("click", () => {
      state.horizon = Number(button.dataset.horizon);
      setPressed([...document.querySelectorAll("[data-horizon]")], state.horizon, "horizon");
      markProfileChanged();
      renderDashboard();
    });
  });

  [
    [els.agentRange, "agent"],
    [els.supplierRange, "supplier"],
    [els.dataRange, "data"]
  ].forEach(([input, key]) => {
    input.addEventListener("input", () => {
      state.pressure[key] = Number(input.value);
      markProfileChanged();
      renderDashboard();
    });
  });

  document.querySelectorAll("[data-control]").forEach((input) => {
    input.addEventListener("change", () => {
      state.controls[input.dataset.control] = input.checked;
      markProfileChanged();
      renderDashboard();
    });
  });

  els.evidenceList.addEventListener("click", event => {
    const button = event.target.closest("[data-review]");
    if (button) openEvidenceReview(Number(button.dataset.review));
  });
  els.proofForm.addEventListener("submit", recordEvidenceReview);
  document.querySelector("#closeProof").addEventListener("click", () => closeOverlay(els.proofModal));
  els.proofModal.addEventListener("click", event => {
    if (event.target === els.proofModal) closeOverlay(els.proofModal);
  });
  planner.bind(renderPlanResults);
  els.rehearseButton.addEventListener("click", startRehearsal);
  els.nextBeatButton.addEventListener("click", nextRehearsalBeat);
  els.resetRehearsalButton.addEventListener("click", resetRehearsal);
  els.exportButton.addEventListener("click", () => void exportPacket());
  els.signPacketButton?.addEventListener("click", () => void signAndExportPacket());
  els.verifyPacketButton.addEventListener("click", openVerifyPacket);
  els.closeVerifyPacket.addEventListener("click", () => closeOverlay(els.verifyPacketModal));
  els.verifyPacketModal.addEventListener("click", (event) => {
    if (event.target === els.verifyPacketModal) closeOverlay(els.verifyPacketModal);
  });
  els.verifyPacketInput.addEventListener("change", () => {
    const file = els.verifyPacketInput.files[0];
    if (file) void checkPacketFile(file);
    else els.verifyPacketResult.replaceChildren();
  });
  els.csvExportButton.addEventListener("click", exportPacketCsv);
  els.markdownExportButton.addEventListener("click", exportPacketMarkdown);
  els.printReportButton.addEventListener("click", () => void printReport());
  els.sweepButton.addEventListener("click", openSweepModal);
  els.gapsButton.addEventListener("click", openGapsModal);
  els.compareMissionsButton.addEventListener("click", openMissionCompareModal);
  els.heatToggle.addEventListener("click", toggleHeat);
  els.helpButton.addEventListener("click", openHelpOverlay);

  els.timelineList.addEventListener("click", (event) => {
    const item = event.target.closest("[data-beat]");
    if (!item) return;
    state.rehearsalStep = Number(item.dataset.beat);
    renderDashboard();
  });

  els.saveProfileButton.addEventListener("click", () => saveProfile());
  els.saveAsProfileButton.addEventListener("click", saveAsProfile);

  els.profileList.addEventListener("click", (event) => {
    const loadBtn = event.target.closest("[data-profile-load]");
    if (loadBtn) {
      loadNamedProfile(loadBtn.dataset.profileLoad);
      return;
    }
    const delBtn = event.target.closest("[data-profile-delete]");
    if (delBtn) {
      deleteNamedProfile(delBtn.dataset.profileDelete);
    }
  });

  els.exportPortfolioButton.addEventListener("click", exportPortfolio);
  els.importPortfolioButton.addEventListener("click", () => els.importPortfolioInput.click());
  els.importPortfolioInput.addEventListener("change", () => {
    const file = els.importPortfolioInput.files?.[0];
    if (file) importPortfolioFile(file);
    els.importPortfolioInput.value = "";
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refreshSavedLists();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) void refreshSavedLists();
  });

  els.captureSnapshotButton.addEventListener("click", captureSnapshot);
  els.compareSnapshotsButton.addEventListener("click", openCompareModal);
  els.closeCompareModal.addEventListener("click", closeCompareModal);
  els.compareModal.addEventListener("click", (event) => {
    if (event.target === els.compareModal) closeCompareModal();
  });
  els.compareSelectA.addEventListener("change", renderCompareResults);
  els.compareSelectB.addEventListener("change", renderCompareResults);

  els.closeSweepModal.addEventListener("click", closeSweepModal);
  els.sweepModal.addEventListener("click", (event) => {
    if (event.target === els.sweepModal) closeSweepModal();
  });
  els.closeGapsModal.addEventListener("click", closeGapsModal);
  els.discardPlan.addEventListener("click", closeGapsModal);
  els.gapsTable.addEventListener("change", renderPlanResults);
  els.applyPlan.addEventListener("click", applySafeguardPlan);
  els.gapsModal.addEventListener("click", (event) => {
    if (event.target === els.gapsModal) closeGapsModal();
  });
  els.closeMissionCompareModal.addEventListener("click", closeMissionCompareModal);
  els.missionCompareModal.addEventListener("click", (event) => {
    if (event.target === els.missionCompareModal) closeMissionCompareModal();
  });
  els.missionCompareSelectA.addEventListener("change", renderMissionCompare);
  els.missionCompareSelectB.addEventListener("change", renderMissionCompare);
  els.closeHelpOverlay.addEventListener("click", closeHelpOverlay);
  els.helpOverlay.addEventListener("click", (event) => {
    if (event.target === els.helpOverlay) closeHelpOverlay();
  });

  els.snapshotList.addEventListener("click", (event) => {
    const delBtn = event.target.closest("[data-snapshot-delete]");
    if (delBtn) deleteSnapshot(delBtn.dataset.snapshotDelete);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (packetTools.open && !openOverlayElement()) {
        packetTools.open = false;
        packetTools.querySelector("summary").focus();
      }
      closeOverlays();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable='true']")) return;
    const overlay = openOverlayElement();
    if (overlay) {
      if (event.key === "?" && overlay === els.helpOverlay) {
        event.preventDefault();
        closeHelpOverlay();
      }
      return;
    }
    if (event.key === "?") {
      event.preventDefault();
      openHelpOverlay();
      return;
    }
    if (event.key === "r" || event.key === "R") {
      event.preventDefault();
      startRehearsal();
      return;
    }
    if (event.key === "n" || event.key === "N") {
      event.preventDefault();
      nextRehearsalBeat();
      return;
    }
    if (event.key === "0") {
      event.preventDefault();
      resetRehearsal();
      return;
    }
    if (event.key === "/") {
      event.preventDefault();
      controlsDrawer.open = true;
      els.missionSearch.focus();
      return;
    }
    if (event.key === "s" || event.key === "S") {
      event.preventDefault();
      void signAndExportPacket();
      return;
    }
    if (event.key === "]") {
      event.preventDefault();
      nextRehearsalBeat();
    } else if (event.key === "[") {
      event.preventDefault();
      previousRehearsalBeat();
    }
  });

  window.addEventListener("beforeprint", () => {
    if (!document.body.classList.contains("is-printing")) void preparePrintReport({ computeDigest: false });
    document.body.classList.add("is-printing");
  });
  window.addEventListener("afterprint", () => {
    document.body.classList.remove("is-printing");
  });

  els.shareScenarioButton?.addEventListener("click", () => void shareScenario());
  // Pasting a scenario link into an already-open tab is a fragment-only
  // navigation, which does not reload the page — pick it up here too.
  window.addEventListener("hashchange", loadScenarioFromUrl);
  document.addEventListener("keydown", trapOverlayFocus, true);
  window.addEventListener("resize", () => {
    drawContinuity();
    if (!twinFrame) drawTwin();
  });
  document.addEventListener("visibilitychange", syncTwinMotion);
  reducedMotion?.addEventListener?.("change", syncTwinMotion);
}

/* ─── Boot ────────────────────────────────────────────────────────── */

await loadPortfolioFromStorage();
renderMissionButtons();
els.profileNameInput.value = state.activeProfileName;
updateControlsFromState();
bindEvents();
syncHeatToggle();
renderProfileList();
renderSnapshotList();
renderDashboard();
tickUtcClock();
window.setInterval(tickUtcClock, 1000);
loadScenarioFromUrl();
startTwin();
