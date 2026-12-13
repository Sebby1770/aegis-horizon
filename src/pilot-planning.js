import { button, details, download, element, facts, num, table } from "./review-view.js";

const CRITERIA = [
  ["decision", "Decision"], ["uncertainty", "Main uncertainty"], ["reversal", "Reversal condition"]
];
const INPUTS = [
  ["weeks", "Build weeks", 6, 520, 1],
  ["staff", "Full-time equivalents", 1.7, 1000, 10],
  ["pilotWeeks", "Pilot person-weeks", 10, 10000, 10],
  ["weeklyHours", "Hours per person-week", 40, 168, 1],
  ["teams", "Teams", 2, 100000, 1],
  ["reviews", "Reviews per team each month", 4, 100000, 1],
  ["minutes", "Minutes saved per review", 30, 10080, 1],
  ["maintenance", "Annual maintenance hours", 0, 10000000, 1]
];

export const PLAN_DEFAULTS = Object.freeze(Object.fromEntries(INPUTS.map(([key, , value]) => [key, value])));

/** Compare first-year time savings with one-time delivery effort and annual upkeep. */
export function operatingCase(inputs) {
  for (const [key, label, , max, scale] of INPUTS) {
    const value = inputs[key];
    if (!Number.isFinite(value) || value < 0 || value > max || !Number.isInteger(value * scale) ||
        (key === "weeklyHours" && value === 0)) throw new Error("Check the value for " + label.toLowerCase() + ".");
  }
  const { weeks, staff, pilotWeeks, weeklyHours, teams, reviews, minutes, maintenance } = inputs;
  // Calculate in tenths of a person-week, then whole minutes to avoid rounding up an exact break-even.
  const buildMinutes = weeks * (staff * 10) * weeklyHours * 6;
  const pilotMinutes = (pilotWeeks * 10) * weeklyHours * 6;
  const upfront = buildMinutes + pilotMinutes;
  const annualReviews = teams * reviews * 12;
  const savings = annualReviews * minutes;
  const target = upfront + maintenance * 60;
  const needed = perUnit => !target ? 0 : perUnit ? Math.ceil(target / perUnit) : null;
  return {
    buildHours: buildMinutes / 60, pilotHours: pilotMinutes / 60, upfrontHours: upfront / 60,
    annualReviews, annualHoursSaved: savings / 60, firstYearBalance: (savings - target) / 60,
    breakEvenReviews: needed(minutes), breakEvenTeams: needed(minutes * reviews * 12)
  };
}

export function scorePilot(reviewers, teams) {
  if (reviewers.length !== 5 || teams.length !== 2 || teams.some(v => !["yes", "no", "pending"].includes(v))) {
    throw new Error("Use five independent reviewers and two team responses.");
  }
  let completed = 0;
  let passed = 0;
  const misreads = [];
  for (const [i, reviewer] of reviewers.entries()) {
    const { seconds, misread } = reviewer;
    if (typeof misread !== "string" || misread.length > 100 ||
        CRITERIA.some(([key]) => typeof reviewer[key] !== "boolean") ||
        (seconds !== null && (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 86400))) {
      throw new Error("Check the answers and elapsed seconds for reviewer " + (i + 1) + ".");
    }
    if (misread.trim()) misreads.push({ reviewer: i + 1, label: misread.trim() });
    if (seconds === null) continue;
    completed++;
    if (seconds <= 90 && CRITERIA.every(([key]) => reviewer[key])) passed++;
  }
  return {
    completed, passed, misreads,
    comprehension: completed < 5 ? "Pending" : passed >= 4 ? "Met" : "Missed",
    returnIntent: teams.includes("no") ? "Missed" : teams.includes("pending") ? "Pending" : "Met"
  };
}

function field(type, name) {
  const input = element("input");
  input.type = type;
  input.setAttribute("aria-label", name);
  input.autocomplete = "off";
  return input;
}

function labeled(name, control) {
  const label = element("label", name);
  label.append(control);
  return label;
}

function planningControls() {
  const grid = element("div", null, "fields");
  const inputs = {};
  for (const [key, name, initial, max, scale] of INPUTS) {
    const input = field("number", name);
    input.min = key === "weeklyHours" ? 1 : 0;
    input.max = max;
    input.step = 1 / scale;
    input.value = initial;
    inputs[key] = input;
    grid.append(labeled(name, input));
  }
  const result = element("div");
  result.setAttribute("role", "status");
  const read = () => Object.fromEntries(INPUTS.map(([key]) => [key, inputs[key].valueAsNumber]));
  function refresh() {
    try {
      const r = operatingCase(read());
      const count = n => n === null ? "Unreachable" : num(n);
      result.replaceChildren(facts([
        ["Build + pilot effort", num(r.buildHours) + " + " + num(r.pilotHours) + " = " + num(r.upfrontHours) + " hours"],
        ["Annual reviews", num(r.annualReviews)], ["Annual time saved", num(r.annualHoursSaved) + " hours"],
        ["First-year balance after maintenance", num(r.firstYearBalance) + " hours"],
        ["First-year break-even", count(r.breakEvenReviews) + " reviews · " + count(r.breakEvenTeams) + " teams"]
      ]));
    } catch (error) {
      result.replaceChildren(element("p", error.message, "warn"));
    }
  }
  grid.addEventListener("input", refresh);
  const reset = button("Reset assumptions", () => {
    for (const [key, value] of Object.entries(PLAN_DEFAULTS)) inputs[key].value = value;
    refresh();
  });
  refresh();
  return details("Operating case and break-even",
    element("p", "Illustrative assumptions only. Compare one year of review time saved with the build, pilot and one year of maintenance. The starting case excludes maintenance and any value from incidents avoided."),
    grid, result, reset);
}

export function bindPlanning(container) {
  const rows = Array.from({ length: 5 }, (_, i) => {
    const name = "Reviewer " + (i + 1);
    const seconds = field("number", name + " seconds");
    Object.assign(seconds, { min: 1, max: 86400, step: 1 });
    const checks = CRITERIA.map(([, label]) => field("checkbox", name + " " + label.toLowerCase()));
    const misread = field("text", name + " misread label");
    misread.maxLength = 100;
    return [name, seconds, ...checks, misread];
  });
  const teams = [1, 2].map(i => {
    const select = element("select");
    select.append(new Option("Awaiting response", "pending"), new Option("Yes", "yes"), new Option("No", "no"));
    return labeled("Would team " + i + " use this again?", select);
  });
  const status = element("div");
  status.setAttribute("role", "status");
  const group = element("div", null, "fields");
  group.append(...teams);
  const session = element("div");
  session.append(table(["Reviewer", "Seconds", ...CRITERIA.map(([, name]) => name), "Misread label"], rows), group);
  function readSession() {
    const reviewers = rows.map(([, seconds, decision, uncertainty, reversal, misread]) => ({
      seconds: seconds.value || seconds.validity.badInput ? seconds.valueAsNumber : null,
      decision: decision.checked, uncertainty: uncertainty.checked, reversal: reversal.checked, misread: misread.value
    }));
    const responses = teams.map(label => label.querySelector("select").value);
    return { version: 1, reviewers, responses, results: scorePilot(reviewers, responses) };
  }
  const save = button("Download session", () => download("aegis-comprehension.json", readSession()));
  function refresh() {
    try {
      const r = readSession().results;
      status.replaceChildren(facts([
        ["Completed", r.completed + " / 5"], ["All three within 90 seconds", r.passed + " / 5 · " + r.comprehension],
        ["Both teams would return", r.returnIntent], ["Misread labels", r.misreads.length]
      ]));
      save.disabled = false;
    } catch (error) {
      status.replaceChildren(element("p", error.message, "warn"));
      save.disabled = true;
    }
  }
  session.addEventListener("input", refresh);
  refresh();
  container.append(
    element("h2", "Pilot planning"),
    element("p", "Keep the comprehension exercise separate from signed reviews. These entries last until you reload the page.", "sub"),
    details("Comprehension and team feedback",
      element("p", "Show the decision to five new reviewers separately. Enter elapsed seconds for each completed attempt, tick what they explained correctly and record any confusing label without names. At least four must explain all three items within 90 seconds. Ask both teams whether they would return."),
      session, status, save),
    planningControls()
  );
}
