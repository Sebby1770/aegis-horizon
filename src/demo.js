import { createBriefing } from "./briefing.js";
import { createRecoveryCurve } from "./recovery-curve.js";
import { createScenario, evaluateScenario, withMode, withRehearsal } from "./release-model.js";
import { $, now, num, range, verdicts } from "./review-view.js";

// This portable exercise never loads outside inputs or opens local storage.
function exercise(key) {
  const time = now();
  const base = createScenario(key === "expired" ? "isolated" : "shared", time);
  switch (key) {
    case "overlap": return { ...base, overlapPct: null };
    case "expired": return withRehearsal(base, time, "expired");
    case "spent": return { ...base, window: { ...base.window, spent: 2160000 } };
    default: return base;
  }
}

let scenario = exercise("shared");
const briefing = createBriefing(() => scenario, render);
const curve = createRecoveryCurve($("curve"), recoveryMin => render({ ...scenario, recoveryMin }));

function render(plan) {
  scenario = plan;
  const result = evaluateScenario(plan, now());
  $("summary").dataset.tone = result.status;
  $("headline").textContent = verdicts[result.status];
  $("reason").textContent = result.reasons.join(" ") || "The owner can now review the stop conditions and decide.";
  $("loss").textContent = range(result.impactMin, result.impact);
  $("delta").textContent = num(result.cap) + " limit";
  $("scopeLabel").textContent = range(result.exposureMinPct, result.exposurePct) + "% exposed · " + num(plan.recoveryMin) + " min";
  for (const item of document.querySelectorAll("[data-mode]")) item.setAttribute("aria-pressed", String(item.dataset.mode === plan.mode));
  curve.render(plan, result);
}

function reset() { render(exercise($("exercise").value)); }
$("exercise").onchange = reset;
$("reset").onclick = reset;
$("present").onclick = () => briefing.open();
for (const item of document.querySelectorAll("[data-mode]")) item.onclick = () => render(withMode(scenario, item.dataset.mode));
function refresh() {
  briefing.refresh();
  render(scenario);
}
$("briefDialog").addEventListener("close", refresh);
window.addEventListener("focus", refresh);
window.setInterval(refresh, 30000);
reset();
briefing.open();
