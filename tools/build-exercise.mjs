import { readFile, writeFile } from "node:fs/promises";
import { createFleet, planFleet } from "../src/fleet-model.js";
import { buildFrontier, scorePlan, solveTargets } from "../src/frontier.js";
import { sessionFile } from "../src/strategy.js";
import { reviewDecision, reviewDefaults } from "../src/review-window.js";
import { reviewAgenda } from "../src/review-agenda.js";
import { portfolioReport } from "../src/portfolio-report.js";

// Only the built-in synthetic exercise can be published by this tool.
// Freeze the observation clock so future runs reproduce the decision.
const at = "2026-12-26T00:00:00.000Z";
const cases = createFleet(at);
const settings = { days: 8, objective: "limits", locked: [] };
const a = planFleet(cases, at, settings);
const stress = { traffic: 2000, recovery: 1000 };
const goals = scorePlan(a, null);
const selected = solveTargets(buildFrontier(cases, at, settings.locked, stress), goals);
if (!selected) throw new Error("The six-release exercise no longer has a matching plan.");
const b = { days: selected.days, objective: "custom", locked: [], actions: selected.actions };
const session = sessionFile(a, settings, b, stress, goals);
const window = { ...reviewDefaults(12), maxFailures: a.totals.after };
const review = reviewDecision(a, settings, window);
if (!review.candidate) throw new Error("The sample no longer has a review agenda.");
const reviewSession = sessionFile(a, settings, review.config, null, null, window);
const files = [
  ["review-session.json", JSON.stringify(reviewSession, null, 2) + "\n"],
  ["review-agenda.html", reviewAgenda(a, review.candidate, review.options)],
  ["stress-session.json", JSON.stringify(session, null, 2) + "\n"],
  ["decision-report.html", portfolioReport(a, settings, b, false, stress)]
];
for (const [name, content] of files) {
  const path = new URL("../examples/" + name, import.meta.url);
  if (process.argv.includes("--check")) {
    if (await readFile(path, "utf8") !== content) throw new Error("Run npm run demo to refresh " + name);
  } else await writeFile(path, content);
}
