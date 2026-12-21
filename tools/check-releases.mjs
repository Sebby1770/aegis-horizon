import { checkOrigin, Invalid, options, readInput, reportError } from "./cli-input.mjs";
import { readFleet, validateFleet } from "../src/fleet-model.js";
import { evaluateScenario, MODEL_VERSION } from "../src/release-model.js";

const usage = "node tools/check-releases.mjs [--human] [--exercise [--as-of <ISO time>]] <file.json | ->";

// Input validation errors can contain user-provided names and keys. Even an
// evidence reason may include an observation ID. Only publish fixed codes.
const reasonCodes = [
  ["No failure allocation", "no_allocation"],
  ["Modeled failures exceed", "over_limit"],
  ["Confirm the overlap", "unknown_overlap"],
  ["The reliability source", "source_unavailable"],
  ["The reliability aggregate", "stale_window"],
  ["The release policy", "inactive_policy"],
  ["Exposure evidence", "scope_evidence"],
  ["Recovery evidence", "recovery_evidence"],
  ["The change is deferred", "deferred"]
];

function check(data, { exercise, asOf }) {
  const time = asOf ? new Date(asOf).toISOString() : new Date().toISOString();
  const bundle = data?.kind === "aegis-fleet";
  // Reject an operational time override before calling the evaluator.
  const inputs = bundle ? data.scenarios : [data];
  checkOrigin(inputs, exercise);
  const releases = bundle ? readFleet(data, time) : validateFleet(inputs, time);
  const counts = { eligible: 0, hold: 0, defer: 0 };
  const results = releases.map((scenario, i) => {
    const { issues, status, impactMin, impact, cap, reasons } = evaluateScenario(scenario, time);
    if (issues.length || !Object.hasOwn(counts, status)) throw new Invalid("schema");
    counts[status]++;
    const flags = reasons.map(reason => reasonCodes.find(([prefix]) => reason.startsWith(prefix))?.[1] ?? "needs_review");
    return { index: i + 1, status, impactMin, impact, cap, flags };
  });
  return { version: 1, model: MODEL_VERSION, advisoryOnly: true, exercise, asOf: time, counts, results };
}

function summary({ asOf, exercise, counts, results }) {
  const format = n => n.toLocaleString("en-US");
  const lines = [
    (exercise ? "Synthetic exercise" : "Operational inputs") + " · " + asOf,
    counts.eligible + " eligible for owner review · " + counts.hold + " on hold · " + counts.defer + " deferred"
  ];
  for (const { index, status, impactMin, impact, cap, flags } of results) {
    const estimate = (impactMin === impact ? "" : format(impactMin) + "–") + format(impact);
    lines.push("#" + index + " " + status.toUpperCase() + " · " + estimate + " modeled failures · " +
      format(cap) + " limit" + flags.map(code => " · " + code.replaceAll("_", " ")).join(""));
  }
  lines.push("Advisory only. The release owner makes the decision.");
  return lines.join("\n");
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  console.log(usage + "\nRead-only. Exit 0 for all eligible, 1 for hold or defer, 2 for invalid input.\nSee docs/check-releases.md.");
} else {
  try {
    const opts = options(args);
    const report = check(await readInput(opts.file), opts);
    console.log(opts.human ? summary(report) : JSON.stringify(report));
    process.exitCode = report.counts.eligible === report.results.length ? 0 : 1;
  } catch (error) {
    reportError(error, args);
  }
}
