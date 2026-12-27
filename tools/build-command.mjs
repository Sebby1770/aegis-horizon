import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const path = name => new URL("../" + name, import.meta.url);
const read = name => readFile(path(name), "utf8");
const output = "examples/command-center.html";

// Restrict the portable build to the local evaluator and presentation modules.
// Demo-only adapters handle synthetic file exports and keep data in one tab.
const modules = new Map();
for (const name of ["command", "command-plan", "decision-map", "fleet-model", "review-view", "release-model",
  "assurance-lab", "rollout-replay", "portfolio-ops", "strategy", "evidence-desk", "incident-room",
  "launch-waves", "council", "frontier", "stress-sweep", "canary", "rollout-stages", "reserve", "portfolio-report", "outlook",
  "review-planner", "review-agenda", "window-search", "review-window"]) {
  modules.set(name, await read("src/" + name + ".js"));
}
modules.set("portfolio-editor", "export function createEditor() {}");
modules.set("command-files", `
import { $, download, now } from "./review-view.js";
import { createFleet, fleetFile } from "./fleet-model.js";

export function bindCommandFiles({ getPlan, load }) {
  $("resetDemo").onclick = () => load(createFleet(now()));
  $("savePlan").onclick = () => {
    const cases = getPlan().rows.map(row => row.proposed);
    download("aegis-proposed-exercise.json", fleetFile(cases));
  };
}`);
modules.set("review-handoff", `
export function openWorkingReview(scenario, fallback) {
  fallback("This offline exercise does not include the full release workspace.");
}`);

// Embedded modules have no relative file base. Use bare names and one import
// map to keep each dependency single-instance, as it is in the full workspace.
const imports = {};
for (const [name, source] of modules) {
  const code = source.replace(/from "\.\/([a-z-]+)\.js";/g, (_, imported) => {
    if (!modules.has(imported)) throw new Error("Review this portable dependency before inclusion: " + imported);
    return 'from "' + imported + '";';
  });
  if (/\b(localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket)\b|\b(fetch|window\.open)\s*\(/.test(code)) {
    throw new Error("Portable module contains a network or storage API: " + name);
  }
  imports[name] = "data:text/javascript;charset=utf-8," + encodeURIComponent(code);
}
const map = JSON.stringify({ imports });
const entry = 'import "command";';
const hash = value => "'sha256-" + createHash("sha256").update(value).digest("base64") + "'";
const policy = "default-src 'none'; script-src " + hash(map) + " " + hash(entry) +
  " data:; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
const mark = "data:image/svg+xml;base64," + (await readFile(path("assets/aegis-mark.svg"))).toString("base64");

let html = await read("index.html");
function replace(pattern, next) {
  if (!pattern.test(html)) throw new Error("Portable template no longer matches index.html: " + pattern);
  html = html.replace(pattern, () => next);
}
replace(/<meta charset="utf-8">/, `<meta charset="utf-8">
  <!-- Aegis Horizon · Generated with npm run demo from the command center and shared evaluator. -->
  <meta http-equiv="Content-Security-Policy" content="${policy}">`);
replace(/<title>.*?<\/title>/, "<title>Aegis Horizon · Offline command center</title>");
replace(/<body class="command">/, '<body class="command" data-portable>');
replace(/<script type="module" src="\.\/src\/command\.js"><\/script>/,
  `<script type="importmap">${map}</script>
  <script type="module">${entry}</script>`);
replace(/<\/head>/, `  <style>
    @media (max-width: 780px) {
      [data-portable] .mast-inner { padding-block: 10px; }
      [data-portable] .mast-inner > .eyebrow { display: none; }
    }
  </style>
</head>`);
html = html.replaceAll("./assets/aegis-mark.svg", mark);
replace(/<link rel="stylesheet" href="\.\/src\/portfolio-editor\.css">\s*/, "");
for (const [tag, file] of html.matchAll(/<link rel="stylesheet" href="\.\/(src\/[a-z-]+\.css)">/g)) {
  const css = await read(file);
  html = html.replace(tag, () => "<style>\n" + css + "</style>");
}
replace(/<nav aria-label="Workspaces">[\s\S]*?<\/nav>/, '<span class="eyebrow">Offline exercise</span>');
replace(/<button id="loadData"[\s\S]*?<button id="openExport".*?<\/button>/,
  `<button class="quiet" id="resetDemo">Reset</button>
        <button class="quiet" id="saveReport" title="Download a standalone decision report">Report</button>
        <button class="quiet" id="savePlan" title="Save proposed release inputs as JSON">Save plan</button>`);
replace(/<dialog id="portfolioEditor".*?<\/dialog>\s*/, "");
replace(/<dialog id="dataDialog"[\s\S]*?<\/dialog>\s*/, "");
replace(/<dialog id="exportDialog"[\s\S]*?<\/dialog>\s*/, "");
replace(/<footer>[\s\S]*?<\/footer>/,
  "<footer>Offline exercise · All inputs are synthetic. Changes last until reload. Save plan downloads the proposed release inputs.</footer>");
replace(/<p class="sub">Save the scenario with its complete evidence.*?<\/p>/,
  '<p class="sub">Download this synthetic case, then choose Import in Release review in the full application.</p>');
replace(/<button class="primary" id="reviewSelected">.*?<\/button>/,
  '<button class="primary" id="reviewSelected">Export for review</button>');
if (/\b(?:href|src)="(?!#|data:)|type="file"/.test(html)) {
  throw new Error("Remove any external references or file pickers from the offline exercise.");
}

if (process.argv.includes("--check")) {
  if (await read(output) !== html) throw new Error("Run npm run demo to refresh the portable command center.");
} else await writeFile(path(output), html);
