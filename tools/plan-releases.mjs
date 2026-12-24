import { checkOrigin, Invalid, options, readInput, reportError } from "./cli-input.mjs";
import { buildFrontier, solveTargets } from "../src/frontier.js";
import { MAX_DAYS, MAX_RELEASES, objectives, planFleet, readFleet, strategyNames } from "../src/fleet-model.js";
import { MODEL_VERSION } from "../src/release-model.js";
import { findCapacity, policyCurves, readSession } from "../src/strategy.js";

const usage = [
  "node tools/plan-releases.mjs <file.json | -> [--human] [--exercise [--as-of <ISO time>]]",
  "    [--days N] [--plan-b] [--exact] [--minimum-eligible N] [--minimum-within N] [--max-failures N]",
  "Compare a portfolio or saved planning session. Use --plan-b for the session's comparison settings.",
  "Search the three presets or use --exact to cover every legal action mix under the selected locks.",
  "Exit 0 for a match within budget, 1 for a shortfall or no match, 2 for invalid input.",
  "Read-only. See docs/plan-releases.md for defaults and examples."
].join("\n");

const flags = {
  flags: ["--plan-b", "--exact"],
  numbers: { "--days": MAX_DAYS, "--minimum-eligible": MAX_RELEASES, "--minimum-within": MAX_RELEASES,
    "--max-failures": Number.MAX_SAFE_INTEGER }
};

function plan(data, opts) {
  const { exercise } = opts;
  const asOf = (opts.asOf ? new Date(opts.asOf) : new Date()).toISOString();
  checkOrigin(data?.scenarios, exercise);
  const session = data.kind === "aegis-planning" ? readSession(data, asOf) : null;
  const scenarios = session?.scenarios ?? readFleet(data, asOf);
  const comparison = opts["--plan-b"];
  if (comparison && !session) throw new Invalid("arguments");
  const settings = session ? (comparison ? session.comparison : session.settings) :
    { objective: "limits", days: 8, locked: [] };
  const days = opts["--days"] ?? settings.days;
  const { locked, objective } = settings;
  const curves = policyCurves(scenarios, asOf, locked);
  const strategies = curves.filter(row => row.days === days);
  const custom = objective === "custom" ? planFleet(scenarios, asOf, settings) : null;
  const baseline = custom ? { within: custom.totals.withinAfter, impact: custom.totals.after } :
    strategies.find(row => row.objective === objective);
  const goals = {
    eligible: opts["--minimum-eligible"] ?? strategies.find(row => row.objective === "review").eligible,
    within: opts["--minimum-within"] ?? baseline.within,
    impact: opts["--max-failures"] ?? baseline.impact
  };
  if (goals.eligible > scenarios.length || goals.within > scenarios.length) throw new Invalid("arguments");
  // A different strategy may meet the same goals at a lower capacity.
  // Search every budget. Secondary metrics need not be monotone in effort.
  const preset = findCapacity(curves, goals);
  const space = opts["--exact"] ? buildFrontier(scenarios, asOf, locked) : null;
  const mix = space && solveTargets(space, goals);
  const match = !space ? preset : mix && {
    days: mix.days, used: mix.days, eligible: mix.eligible, within: mix.within, impact: mix.impact, objective: "custom"
  };
  const changes = [];
  if (match) {
    const { rows } = planFleet(scenarios, asOf, { days: match.days, objective: match.objective, locked, actions: mix?.actions });
    rows.forEach(({ option }, index) => {
      if (option.days) changes.push({ index: index + 1, option: option.id, days: option.days });
    });
  }
  // Only publish planner-owned labels, file positions and aggregate counts.
  // Raw input and evaluator messages can contain private names or observation IDs.
  return {
    version: 1, model: MODEL_VERSION, advisoryOnly: true, exercise, asOf,
    source: session ? (comparison ? "comparison" : "working") : "fleet",
    ...(space ? { search: "exact", combinations: space.combinations, frontierSize: space.frontier.length,
      firstPresetDays: preset?.days ?? null } : {}),
    ...(custom ? { savedAllocation: { days: settings.days, used: custom.daysUsed, eligible: custom.totals.eligibleAfter,
      within: custom.totals.withinAfter, impact: custom.totals.after } } : {}),
    releases: scenarios.length, locked: locked.map(i => i + 1), days, objective, goals, strategies,
    earliest: match ? { ...match, changes } : null,
    withinBudget: match !== null && match.days <= days,
    additionalDays: match ? Math.max(0, match.days - days) : null
  };
}

function summary(report) {
  const { exercise, asOf, goals, locked, releases, days, strategies, earliest, additionalDays } = report;
  const format = n => n.toLocaleString("en-US");
  const outcome = row => row.eligible + " eligible · " + row.within + " within limit · " +
    format(row.impact) + " modeled failures";
  const lines = [
    (exercise ? "Synthetic exercise" : "Operational inputs") + " · " + asOf,
    releases + " releases · " + days + " engineer-days available · " + locked.length + " locked",
    "Goals · at least " + goals.eligible + " eligible and " + goals.within + " within limit · at most " +
      format(goals.impact) + " modeled failures",
    ...(report.savedAllocation ? ["Saved allocation · " + report.savedAllocation.used + " days used · " +
      outcome(report.savedAllocation)] : []),
    ...strategies.map(row => objectives[row.objective] + " · " + row.used + " days used · " + outcome(row))
  ];
  if (report.search === "exact") {
    lines.push("Exact search · " + format(report.combinations) + " action combinations · " +
      (report.firstPresetDays === null ? "no matching preset" : "first matching preset at " + report.firstPresetDays + " days"));
  }
  if (earliest) {
    lines.push("First match · " + earliest.days + " engineer-days · " + strategyNames[earliest.objective] +
      " · " + outcome(earliest));
    lines.push(additionalDays ? "Budget shortfall · " + additionalDays + " additional engineer-days" : "Within budget");
    if (earliest.changes.length) lines.push("First match changes · " + earliest.changes.map(item =>
      "#" + item.index + " " + item.option + " (" + item.days + "d)").join(" · "));
  } else {
    lines.push(report.search === "exact" ? "No legal action mix meets these goals under the selected locks." :
      "No match under these three strategies across 0–72 engineer-days with the selected locks.");
  }
  lines.push("Advisory only. Recheck evidence and obtain owner decisions before launch.");
  return lines.join("\n");
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  console.log(usage);
} else {
  try {
    const opts = options(args, flags);
    const report = plan(await readInput(opts.file), opts);
    console.log(opts.human ? summary(report) : JSON.stringify(report));
    process.exitCode = report.withinBudget ? 0 : 1;
  } catch (error) {
    reportError(error, args, { schema: "Expected a complete portfolio or saved planning session with 1 to 12 valid releases." });
  }
}
