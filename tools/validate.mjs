import { readFile } from "node:fs/promises";

import { controlWeights, horizonProfiles, lenses, missions } from "../src/data.js";
import { decodeScenario, encodeScenario } from "../src/share.js";

const requiredFiles = [
  "studio.html",
  "index.html",
  "src/command.js",
  "src/frontier.js",
  "src/review-planner.js",
  "src/review-planner.css",
  "src/review-agenda.js",
  "src/review-window.js",
  "src/window-search.js",
  "tools/plan-reviews.mjs",
  "examples/review-session.json",
  "examples/review-agenda.html",
  "src/portfolio-report.js",
  "src/reserve.js",
  "src/reserve.css",
  "src/rollout-stages.js",
  "src/rollout-stages.css",
  "src/outlook.js",
  "src/outlook.css",
  "src/operations.css",
  "src/portfolio-editor.js",
  "src/portfolio-editor.css",
  "src/stress-sweep.js",
  "src/stress-sweep.css",
  "src/canary.js",
  "src/canary.css",
  "src/strategy.js",
  "src/strategy.css",
  "src/evidence-desk.js",
  "src/evidence-desk.css",
  "src/incident-room.js",
  "src/incident-room.css",
  "src/launch-waves.js",
  "src/launch-waves.css",
  "src/council.js",
  "src/council.css",
  "src/command.css",
  "src/fleet-model.js",
  "src/decision-map.js",
  "src/command-plan.js",
  "src/command-files.js",
  "src/review-handoff.js",
  "src/rollout-replay.js",
  "src/rollout-replay.css",
  "src/assurance-lab.js",
  "src/assurance-lab.css",
  "review.html",
  "src/review.js",
  "src/review.css",
  "src/demo.js",
  "src/briefing.js",
  "src/briefing.css",
  "src/portfolio-ops.js",
  "src/portfolio-ops.css",
  "src/recovery-curve.js",
  "src/recovery-curve.css",
  "src/scenario-workbench.js",
  "src/scenario-workbench.css",
  "src/review-journal.js",
  "src/review-records.js",
  "src/review-view.js",
  "src/release-model.js",
  "src/historical.js",
  "src/pilot-planning.js",
  "src/studio-evidence.js",
  "src/safeguard-plans.js",
  "src/studio-planner.js",
  "managed/client.js",
  "managed/client.css",
  "examples/fleet.json",
  "examples/stress-session.json",
  "examples/decision-report.html",
  "examples/service.json",
  "examples/policy.json",
  "examples/reliability.json",
  "examples/rehearsal.json",
  "examples/signed-review.json",
  "src/app.js",
  "src/studio-store.js",
  "src/share.js",
  "src/sanitize.js",
  "src/portfolio.js",
  "src/focus.js",
  "src/data.js",
  "src/score.js",
  "src/techniques.js",
  "src/sign.js",
  "src/styles.css",
  "assets/aegis-mark.svg",
  "README.md",
  "CHANGELOG.md",
  "SECURITY.md",
  "package.json",
  ".nojekyll"
];

async function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function validateShareRoundTrip() {
  // A scenario link is the one artefact that leaves the machine, so a broken
  // round trip must fail the build rather than surface as a bad link later.
  const posture = {
    mission: Object.keys(missions)[0],
    lens: Object.keys(lenses)[0],
    horizon: Number(Object.keys(horizonProfiles)[0]),
    pressure: { agent: 52, supplier: 44, data: 61 },
    controls: { approvals: true, recovery: false, attestation: true, privacy: false }
  };
  const catalogs = { missions, lenses, horizons: horizonProfiles };
  const decoded = decodeScenario(encodeScenario(posture), catalogs);
  await assert(Boolean(decoded.scenario), "scenario token must decode");
  await assert(
    JSON.stringify(decoded.scenario) === JSON.stringify(posture),
    "scenario token must round-trip unchanged"
  );
}

async function validateMissionGraphs() {
  for (const [key, mission] of Object.entries(missions)) {
    const ids = new Set(mission.nodes.map((node) => node.id));

    await assert(mission.nodes.length > 0, `${key} has no nodes`);
    await assert(ids.size === mission.nodes.length, `${key} has duplicate node ids`);

    for (const node of mission.nodes) {
      // Coordinates are drawn as fractions of the canvas, so anything outside
      // 0..1 renders off-screen.
      await assert(
        node.x >= 0 && node.x <= 1 && node.y >= 0 && node.y <= 1,
        `${key} node ${node.id} sits outside the canvas (x ${node.x}, y ${node.y})`
      );
      await assert(
        node.weight >= 0 && node.weight <= 1,
        `${key} node ${node.id} has an out-of-range weight (${node.weight})`
      );
      await assert(Boolean(node.label), `${key} node ${node.id} has no label`);
    }

    for (const [fromId, toId, label] of mission.links) {
      // A link naming a node that does not exist threw inside the animation
      // frame, which froze the twin map for the rest of the session.
      await assert(ids.has(fromId), `${key} link "${label}" starts at unknown node ${fromId}`);
      await assert(ids.has(toId), `${key} link "${label}" ends at unknown node ${toId}`);
    }

    await assert(mission.timeline.length > 0, `${key} has an empty tabletop timeline`);
    await assert(mission.evidence.length > 0, `${key} has no evidence items`);
    await assert(mission.signals.length > 0, `${key} has no futures signals`);
    await assert(Boolean(mission.crownJewel), `${key} names no crown jewel`);
  }
}

async function validateCatalogs() {
  await assert(Object.keys(lenses).length > 0, "lens catalog must not be empty");
  await assert(Object.keys(horizonProfiles).length > 0, "horizon catalog must not be empty");

  for (const [key, weight] of Object.entries(controlWeights)) {
    await assert(
      Number.isFinite(weight) && weight > 0,
      `control weight ${key} must be a positive number`
    );
  }

  for (const [key, profile] of Object.entries(horizonProfiles)) {
    await assert(Number.isFinite(profile.drift), `horizon ${key} has a non-numeric drift`);
    await assert(Number.isFinite(profile.maturity), `horizon ${key} has a non-numeric maturity`);
  }
}

async function main() {
  const files = await Promise.all(requiredFiles.map((path) => readFile(path, "utf8").then((content) => [path, content])));
  const byPath = Object.fromEntries(files);

  await assert(byPath["studio.html"].includes("src/app.js"), "studio.html must load the app module");
  await assert(byPath["studio.html"].includes("src/styles.css"), "studio.html must load the stylesheet");
  await assert(!/https?:\/\//.test(byPath["studio.html"]), "studio.html should not depend on remote assets");

  await assert(byPath["studio.html"].includes("review.html"), "studio must link to release reviews");
  await assert(byPath["index.html"].includes("./review.html#brief"), "command center must link to the executive demo");
  for (const path of ["src/review.js", "src/review.css", "managed/client.css",
    "src/briefing.css", "src/recovery-curve.css", "src/portfolio-ops.css", "src/scenario-workbench.css"]) {
    await assert(byPath["review.html"].includes(path), "missing release asset " + path);
  }
  for (const path of ["src/command.js", "src/command.css", "./studio.html", "./review.html"]) {
    await assert(byPath["index.html"].includes(path), "missing command center asset or workspace " + path);
  }
  await assert(!/https?:\/\//.test(byPath["index.html"]), "the command center has no remote dependencies");
  // Named profiles + portfolio import/export controls
  await assert(byPath["studio.html"].includes('id="profileNameInput"'), "profile name input required");
  await assert(byPath["studio.html"].includes('id="saveAsProfileButton"'), "Save As profile button required");
  await assert(byPath["studio.html"].includes('id="profileList"'), "saved profiles list required");
  await assert(byPath["studio.html"].includes('id="exportPortfolioButton"'), "export portfolio button required");
  await assert(byPath["studio.html"].includes('id="importPortfolioButton"'), "import portfolio button required");
  await assert(byPath["studio.html"].includes('id="importPortfolioInput"'), "import portfolio file input required");

  // Snapshots + compare
  await assert(byPath["studio.html"].includes('id="captureSnapshotButton"'), "snapshot capture button required");
  await assert(byPath["studio.html"].includes('id="compareSnapshotsButton"'), "compare snapshots button required");
  await assert(byPath["studio.html"].includes('id="compareModal"'), "compare modal required");
  await assert(byPath["studio.html"].includes('id="snapshotList"'), "snapshot list required");

  // Print report
  await assert(byPath["studio.html"].includes('id="printReportButton"'), "print report button required");
  await assert(byPath["studio.html"].includes('id="printReport"'), "print report article required");
  await assert(byPath["studio.html"].includes('id="printDigest"'), "print digest field required");

  // Rehearsal stepper + CSV
  await assert(byPath["studio.html"].includes('id="rehearseButton"'), "rehearse button required");
  await assert(byPath["studio.html"].includes('id="nextBeatButton"'), "next beat button required");
  await assert(byPath["studio.html"].includes('id="resetRehearsalButton"'), "reset rehearsal button required");
  await assert(byPath["studio.html"].includes('id="csvExportButton"'), "CSV export button required");
  await assert(byPath["src/app.js"].includes("rehearsalStep"), "app.js must track rehearsalStep");
  await assert(byPath["src/app.js"].includes("nextRehearsalBeat"), "app.js must advance rehearsal beats");
  await assert(byPath["src/app.js"].includes("exportPacketCsv"), "app.js must export CSV packets");
  await assert(byPath["src/app.js"].includes("exportPacketMarkdown"), "app.js must export markdown packets");
  await assert(byPath["src/app.js"].includes('event.key === "]"'), "app.js must bind ] for next beat");
  await assert(byPath["src/app.js"].includes('event.key === "["'), "app.js must bind [ for previous beat");
  await assert(byPath["src/app.js"].includes('event.key === "?"'), "app.js must bind ? for help");
  await assert(byPath["src/app.js"].includes('event.key === "r"'), "app.js must bind R for rehearsal");
  await assert(byPath["src/app.js"].includes('event.key === "n"'), "app.js must bind N for next beat");
  await assert(byPath["src/app.js"].includes('event.key === "0"'), "app.js must bind 0 for reset rehearsal");
  await assert(byPath["src/app.js"].includes('event.key === "s"'), "app.js must bind S for sign");

  // Sweep / mission compare / markdown / heatmap / help
  await assert(byPath["studio.html"].includes('id="sweepButton"'), "sweep button required");
  await assert(byPath["studio.html"].includes('id="sweepModal"'), "sweep modal required");
  await assert(byPath["studio.html"].includes('id="sweepTable"'), "sweep table required");
  await assert(byPath["studio.html"].includes('id="gapsButton"'), "gapsButton exists");
  await assert(byPath["studio.html"].includes('id="gapsModal"'), "gaps modal required");
  await assert(byPath["studio.html"].includes('id="gapsTable"'), "gaps table required");
  await assert(byPath["studio.html"].includes('id="adviceList"'), "advice list required");
  await assert(byPath["studio.html"].includes('id="compareMissionsButton"'), "compare missions button required");
  await assert(byPath["studio.html"].includes('id="missionCompareModal"'), "mission compare modal required");
  await assert(byPath["studio.html"].includes('id="missionCompareSelectA"'), "mission compare select A required");
  await assert(byPath["studio.html"].includes('id="missionCompareSelectB"'), "mission compare select B required");
  await assert(byPath["studio.html"].includes('id="markdownExportButton"'), "markdown export button required");
  await assert(byPath["studio.html"].includes('id="heatToggle"'), "heat toggle required");
  await assert(byPath["studio.html"].includes('id="helpOverlay"'), "help overlay required");
  await assert(byPath["studio.html"].includes('id="helpButton"'), "help button required");
  await assert(byPath["src/app.js"].includes("state.heat"), "app.js must track heat flag");
  await assert(byPath["src/app.js"].includes("pressureSweep"), "app.js must call pressureSweep");
  await assert(byPath["src/app.js"].includes("packetMarkdown"), "app.js must call packetMarkdown");
  await assert(byPath["src/app.js"].includes("nodeHeatColor"), "app.js must color nodes for heatmap");
  await assert(byPath["src/app.js"].includes("controlDeltas"), "app.js must call controlDeltas");
  await assert(byPath["src/app.js"].includes("weakestNode"), "app.js must call weakestNode");
  await assert(byPath["src/app.js"].includes("postureAdvice"), "app.js must call postureAdvice");
  await assert(byPath["src/app.js"].includes("horizonStrip"), "app.js must call horizonStrip");
  await assert(byPath["src/app.js"].includes("crownNeighbors"), "app.js must call crownNeighbors");
  await assert(byPath["src/app.js"].includes("boardBlurb"), "app.js must call boardBlurb");
  await assert(byPath["src/app.js"].includes("hottestNode"), "app.js must call hottestNode");
  await assert(byPath["src/app.js"].includes("horizonDrop"), "app.js must call horizonDrop");
  await assert(byPath["src/app.js"].includes("bestFlip"), "app.js must call bestFlip");
  await assert(byPath["src/app.js"].includes("worstFlip"), "app.js must call worstFlip");
  await assert(byPath["src/app.js"].includes("continuityDrop"), "app.js must call continuityDrop");
  await assert(byPath["src/app.js"].includes("dominantPressure"), "app.js must call dominantPressure");
  await assert(byPath["src/app.js"].includes("isolatedNodes"), "app.js must call isolatedNodes");
  await assert(byPath["src/app.js"].includes("openGapsModal"), "app.js must open the Gaps panel");
  await assert(byPath["studio.html"].includes('id="horizonStrip"'), "horizon strip required");
  await assert(byPath["studio.html"].includes('id="boardBlurb"'), "board blurb required");
  await assert(byPath["studio.html"].includes('id="horizonDrop"'), "horizon drop required");
  await assert(byPath["studio.html"].includes('id="continuityDrop"'), "continuity drop required");
  await assert(byPath["studio.html"].includes('id="dominantPressure"'), "dominant pressure required");
  await assert(byPath["studio.html"].includes('id="csfPanel"'), "csfPanel required");
  await assert(byPath["studio.html"].includes('id="playbookList"'), "playbookList required");
  await assert(byPath["studio.html"].includes('id="signPacketButton"'), "sign button required");
  await assert(byPath["src/app.js"].includes("csfFunctions"), "app.js must call csfFunctions");
  await assert(byPath["src/app.js"].includes("resilienceIndex"), "app.js must call resilienceIndex");
  await assert(byPath["src/app.js"].includes("playbookBeats"), "app.js must call playbookBeats");
  await assert(byPath["src/app.js"].includes("signPacket"), "app.js must call signPacket");
  await assert(byPath["src/app.js"].includes('from "./sign.js"'), "app.js must import sign module");

  // Scoring module
  await assert(byPath["src/app.js"].includes('from "./score.js"'), "app.js must import score module");
  await assert(byPath["src/score.js"].includes("export function clamp"), "score.js must export clamp");
  await assert(byPath["src/score.js"].includes("export function pressureScore"), "score.js must export pressureScore");
  await assert(byPath["src/score.js"].includes("export function coverage"), "score.js must export coverage");
  await assert(byPath["src/score.js"].includes("export function integrityScore"), "score.js must export integrityScore");
  await assert(byPath["src/score.js"].includes("export function continuityScore"), "score.js must export continuityScore");
  await assert(byPath["src/score.js"].includes("export function decisionLoad"), "score.js must export decisionLoad");
  await assert(byPath["src/score.js"].includes("export function evidenceReady"), "score.js must export evidenceReady");
  await assert(byPath["src/score.js"].includes("export function signalScore"), "score.js must export signalScore");
  await assert(byPath["src/score.js"].includes("export function recoveryWindow"), "score.js must export recoveryWindow");
  await assert(byPath["src/score.js"].includes("export function decisionHeadline"), "score.js must export decisionHeadline");
  await assert(byPath["src/score.js"].includes("export function decisionSummary"), "score.js must export decisionSummary");
  await assert(byPath["src/score.js"].includes("export function buildPolicyRows"), "score.js must export buildPolicyRows");
  await assert(byPath["src/score.js"].includes("export function buildPacketCsv"), "score.js must export buildPacketCsv");
  await assert(byPath["src/score.js"].includes("export function pressureSweep"), "score.js must export pressureSweep");
  await assert(byPath["src/score.js"].includes("export function compareMissions"), "score.js must export compareMissions");
  await assert(byPath["src/score.js"].includes("export function packetMarkdown"), "score.js must export packetMarkdown");
  await assert(byPath["src/score.js"].includes("export function controlDeltas"), "score.js must export controlDeltas");
  await assert(byPath["src/score.js"].includes("export function weakestNode"), "score.js must export weakestNode");
  await assert(byPath["src/score.js"].includes("export function postureAdvice"), "score.js must export postureAdvice");
  await assert(byPath["src/score.js"].includes("export function horizonStrip"), "score.js must export horizonStrip");
  await assert(byPath["src/score.js"].includes("export function crownNeighbors"), "score.js must export crownNeighbors");
  await assert(byPath["src/score.js"].includes("export function boardBlurb"), "score.js must export boardBlurb");
  await assert(byPath["src/score.js"].includes("export function hottestNode"), "score.js must export hottestNode");
  await assert(byPath["src/score.js"].includes("export function horizonDrop"), "score.js must export horizonDrop");
  await assert(byPath["src/score.js"].includes("export function bestFlip"), "score.js must export bestFlip");
  await assert(byPath["src/score.js"].includes("export function worstFlip"), "score.js must export worstFlip");
  await assert(byPath["src/score.js"].includes("export function continuityDrop"), "score.js must export continuityDrop");
  await assert(byPath["src/score.js"].includes("export function dominantPressure"), "score.js must export dominantPressure");
  await assert(byPath["src/score.js"].includes("export function isolatedNodes"), "score.js must export isolatedNodes");
  await assert(byPath["src/score.js"].includes("export function nodeDegrees"), "score.js must export nodeDegrees");
  await assert(byPath["src/score.js"].includes("export function csfFunctions"), "score.js must export csfFunctions");
  await assert(byPath["src/score.js"].includes("export function resilienceIndex"), "score.js must export resilienceIndex");
  await assert(byPath["src/score.js"].includes("export function playbookBeats"), "score.js must export playbookBeats");
  await assert(!/\bdocument\b/.test(byPath["src/score.js"]), "score.js must not use the DOM");
  await assert(!/\bwindow\b/.test(byPath["src/score.js"]), "score.js must not use window");

  // Techniques module
  await assert(byPath["src/techniques.js"].includes("techniqueCatalog"), "techniques.js must export techniqueCatalog");
  await assert(byPath["src/techniques.js"].includes("techniquesForPolicy"), "techniques.js must export techniquesForPolicy");
  await assert(byPath["src/techniques.js"].includes("Zero Trust"), "technique catalog should include Zero Trust");
  await assert(byPath["src/techniques.js"].includes("Human-in-the-loop"), "technique catalog should include Human-in-the-loop");
  await assert(byPath["src/app.js"].includes("from \"./techniques.js\""), "app.js must import techniques module");
  await assert(byPath["src/app.js"].includes("technique-chip"), "app.js must render technique chips");
  await assert(byPath["src/techniques.js"].includes("watergrid:"), "technique mapping must include watergrid");
  await assert(byPath["src/techniques.js"].includes("rail:"), "technique mapping must include rail");
  await assert(byPath["src/techniques.js"].includes("aviation:"), "technique mapping must include aviation");
  await assert(byPath["src/techniques.js"].includes("factory:"), "technique mapping must include factory");
  await assert(byPath["src/techniques.js"].includes("Network Isolation"), "technique catalog should include Network Isolation");
  await assert(byPath["src/techniques.js"].includes("Backup Restoration"), "technique catalog should include Backup Restoration");
  await assert(byPath["src/techniques.js"].includes("Sensor Diversity"), "technique catalog should include Sensor Diversity");
  await assert(byPath["src/techniques.js"].includes("Out-of-band Command"), "technique catalog should include Out-of-band Command");

  // Multi-profile storage + migration
  await assert(byPath["src/app.js"].includes("aegis-horizon-portfolio-v1"), "portfolio storage key required");
  await assert(byPath["src/app.js"].includes("aegis-horizon-twin-profile"), "legacy profile key migration required");
  await assert(byPath["src/app.js"].includes("exportPortfolio"), "exportPortfolio function required");
  await assert(byPath["src/app.js"].includes("importPortfolioFile"), "importPortfolioFile function required");
  await assert(byPath["src/app.js"].includes("captureSnapshot"), "captureSnapshot function required");
  await assert(byPath["src/app.js"].includes("preparePrintReport"), "preparePrintReport function required");

  // Print stylesheet + rehearsal highlight
  await assert(byPath["src/styles.css"].includes("@media print"), "print stylesheet required");
  await assert(byPath["src/styles.css"].includes(".print-report"), "print-report styles required");
  await assert(byPath["src/styles.css"].includes(".technique-chip"), "technique chip styles required");
  await assert(byPath["src/styles.css"].includes("is-printing"), "is-printing body class styles required");
  await assert(byPath["src/styles.css"].includes(".timeline-list li.is-active"), "active timeline beat styles required");
  await assert(byPath["src/styles.css"].includes(".help-keys"), "help overlay key styles required");
  await assert(byPath["src/styles.css"].includes(".icon-button.is-active"), "active toolbar button styles required");
  await assert(byPath["src/styles.css"].includes(".advice-list"), "advice list styles required");
  await assert(byPath["src/styles.css"].includes(".horizon-strip"), "horizon strip styles required");
  await assert(byPath["src/styles.css"].includes(".board-blurb"), "board blurb styles required");
  await assert(byPath["src/styles.css"].includes(".horizon-drop"), "horizon drop styles required");
  await assert(byPath["src/styles.css"].includes("is-best-flip"), "best-flip row styles required");
  await assert(byPath["src/styles.css"].includes("is-worst-flip"), "worst-flip row styles required");

  // The demo, service packs and all local modules must ship together.
  for (const page of ["review.html", "studio.html", "index.html"]) {
    const ids = [...byPath[page].matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    await assert(new Set(ids).size === ids.length, page + " contains duplicate IDs");
  }
  // Package version
  const pkg = JSON.parse(byPath["package.json"]);
  await assert(byPath["CHANGELOG.md"].includes(`[${pkg.version}]`), "CHANGELOG must include the package version");
  await assert(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, "no runtime npm dependencies allowed");
  await assert(byPath["CHANGELOG.md"].includes("[2.4.0]"), "CHANGELOG must include 2.4.0");
  await assert(byPath["CHANGELOG.md"].includes("[2.3.0]"), "CHANGELOG must include 2.3.0");
  await assert(byPath["src/score.js"].includes("export function trustBridges"), "score.js must export trustBridges");
  await assert(byPath["src/score.js"].includes("export function redundancyScore"), "score.js must export redundancyScore");
  await assert(byPath["src/app.js"].includes("redundancyScore"), "app.js must call redundancyScore");
  await assert(byPath["CHANGELOG.md"].includes("[2.2.0]"), "CHANGELOG must include 2.2.0");
  await assert(byPath["studio.html"].includes('id="faultPanel"'), "fault panel required");
  await assert(byPath["src/app.js"].includes("faultSummary"), "app.js must call faultSummary");
  await assert(byPath["src/score.js"].includes("export function articulationPoints"), "score.js must export articulationPoints");
  await assert(byPath["src/score.js"].includes("export function crownReach"), "score.js must export crownReach");
  await assert(byPath["src/score.js"].includes("export function blastRadius"), "score.js must export blastRadius");
  await assert(byPath["src/score.js"].includes("export function faultSummary"), "score.js must export faultSummary");
  await assert(byPath["studio.html"].includes('id="missionSearch"'), "mission search required");
  await assert(byPath["studio.html"].includes('id="signStatus"'), "sign status pill required");
  await assert(byPath["studio.html"].includes('id="utcClock"'), "utc clock required");
  await assert(byPath["studio.html"].includes('id="watchList"'), "watch list required");
  await assert(byPath["src/app.js"].includes("missionQuery"), "app.js must filter missions");
  await assert(byPath["src/score.js"].includes("export function watchItems"), "score.js must export watchItems");
  await assert(byPath["README.md"].includes("https://sebby1770.github.io/aegis-horizon/"), "README must document Pages URL");

  // No remote network calls in app modules (blob/data/local only)
  const appSources = requiredFiles.filter((p) => p.startsWith("src/") && p.endsWith(".js")).map((p) => byPath[p]).join("\n");
  await assert(!/fetch\s*\(/.test(appSources), "app code must not use fetch");
  await assert(!/XMLHttpRequest/.test(appSources), "app code must not use XMLHttpRequest");
  await assert(!/WebSocket/.test(appSources), "app code must not use WebSocket");

  const scenarioMatches = byPath["src/data.js"].match(/code: "/g) ?? [];
  await assert(scenarioMatches.length >= 11, "scenario catalog should include at least eleven scenarios");
  await assert(byPath["src/data.js"].includes("watergrid:"), "data.js must include watergrid mission");
  await assert(byPath["src/data.js"].includes("rail:"), "data.js must include rail mission");
  await assert(byPath["src/data.js"].includes("\n  grid:"), "data.js must include grid mission");
  await assert(byPath["src/data.js"].includes("aviation:"), "data.js must include aviation mission");
  await assert(byPath["src/data.js"].includes("factory:"), "data.js must include factory mission");
  await assert((byPath["src/data.js"].match(/id: "source-intake"|id: "plant-agent"|id: "dose-skid"|id: "quality-core"|id: "offline-dose"|id: "ops-console"/g) ?? []).length >= 6, "watergrid should define six nodes");

  await assert(byPath["src/sign.js"].includes("export async function signPacket"), "sign.js must export signPacket");
  await assert(byPath["src/sign.js"].includes("export async function verifyPacket"), "sign.js must export verifyPacket");
  await assert(byPath["src/sign.js"].includes("export function canonicalJsonBytes"), "sign.js must export canonicalJsonBytes");
  await assert(byPath["src/sign.js"].includes("ECDSA-P256-SHA256"), "sign.js must name ECDSA-P256-SHA256");
  await assert(byPath["src/styles.css"].includes("prefers-reduced-motion"), "styles must respect reduced motion");

  const unsafeTerms = ["reverse shell", "credential harvester", "exploit payload"];
  const scannedPaths = requiredFiles.filter((path) => path !== "tools/validate.mjs");
  const combined = scannedPaths.map((path) => byPath[path]).join("\n").toLowerCase();
  const unsafeHit = unsafeTerms.find((term) => combined.includes(term));
  await assert(!unsafeHit, `unsafe offensive term found: ${unsafeHit}`);

  await assert(
    byPath["src/share.js"].includes("export function encodeScenario"),
    "share.js must export encodeScenario"
  );
  await assert(
    byPath["src/share.js"].includes("export function decodeScenario"),
    "share.js must export decodeScenario"
  );
  await assert(
    byPath["src/sanitize.js"].includes("export function sanitizeSnapshotList"),
    "sanitize.js must export sanitizeSnapshotList"
  );
  await assert(
    !/\$\{(?:snap|a|b)\.(?:integrity|continuity|coverage|decisionLoad)\}/.test(byPath["src/app.js"]),
    "snapshot metrics must go through num() before reaching innerHTML"
  );
  await assert(
    byPath["src/app.js"].includes("trapOverlayFocus"),
    "dialogs must trap Tab focus"
  );
  await assert(
    !/els\.\w+Modal\.hidden = (?:true|false);/.test(byPath["src/app.js"]) &&
      !/els\.helpOverlay\.hidden = (?:true|false);/.test(byPath["src/app.js"]),
    "dialogs must open and close through openOverlay/closeOverlay so focus is restored"
  );
  await validateShareRoundTrip();

  await validateMissionGraphs();
  await validateCatalogs();


  console.log(
    `Validated ${requiredFiles.length} files, ${scenarioMatches.length} scenarios, score/rehearsal/csv/sweep/gaps/compare/markdown/heat/help/horizon/blurb/csf/playbook/sign features, v${pkg.version}.`
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
