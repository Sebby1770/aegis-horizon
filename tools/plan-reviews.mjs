import { checkOrigin, Invalid, options, readInput, reportError } from "./cli-input.mjs";
import { MAX_DAYS, MAX_RELEASES, planFleet, readFleet } from "../src/fleet-model.js";
import { MODEL_VERSION } from "../src/release-model.js";
import { readSession } from "../src/strategy.js";
import { affordable, latestDelay, reviewDecision, reviewDefaults, validateReview } from "../src/review-window.js";

const usage = [
  "node tools/plan-reviews.mjs <file.json | -> [--human] [--exercise [--as-of <ISO time>]]",
  "    [--plan-b] [--days N] [--minimum-reviews N] [--delay N] [--minutes N] [--slots N] [--parallel N]",
  "    [--require-limits | --allow-over-limit] [--max-failures N | --no-ceiling]",
  "Maximize tentative owner reviews within the budget and window, then minimize engineering effort.",
  "Use a portfolio or saved planning session. Use --plan-b for its comparison plan and locks.",
  "By default require all active releases within limit and at least one scheduled review.",
  "Delay and slot length use minutes. Saved review settings apply unless overridden.",
  "Exit 0 for a match, 1 for a shortfall, 2 for invalid input. Read-only. See docs/plan-reviews.md."
].join("\n");

const flags = {
  flags: ["--plan-b", "--require-limits", "--allow-over-limit", "--no-ceiling"],
  numbers: { "--days": MAX_DAYS, "--minimum-reviews": MAX_RELEASES, "--delay": 1440,
    "--minutes": 120, "--slots": MAX_RELEASES, "--parallel": 4, "--max-failures": Number.MAX_SAFE_INTEGER }
};

function reviewOptions(opts, settings, saved) {
  if (opts["--require-limits"] && opts["--allow-over-limit"]) throw new Invalid("arguments");
  if (opts["--no-ceiling"] && opts["--max-failures"] !== undefined) throw new Invalid("arguments");
  const request = { ...reviewDefaults(settings.days), ...saved };
  for (const field of ["days", "delay", "minutes", "parallel", "slots"]) {
    if (opts["--" + field] !== undefined) request[field] = opts["--" + field];
  }
  if (opts["--require-limits"] || opts["--allow-over-limit"]) request.requireLimits = !opts["--allow-over-limit"];
  if (opts["--no-ceiling"]) request.maxFailures = null;
  if (opts["--max-failures"] !== undefined) request.maxFailures = opts["--max-failures"];
  try { return validateReview(request); }
  catch { throw new Invalid("arguments"); }
}

const iso = time => new Date(time).toISOString();

function summarize(plan, schedule) {
  return {
    used: plan.daysUsed, impact: plan.totals.after, within: plan.totals.withinAfter,
    eligible: plan.totals.eligibleAfter, scheduled: schedule.scheduled, slots: schedule.windows.length
  };
}

function recommendation({ candidate: plan, selected, rows, options }) {
  const best = affordable(rows, options.days);
  if (!best) return null;
  const { schedule, issues } = selected;
  // Gate on a reproduced schedule. Never count initial eligibility as a booking.
  if (issues.length || schedule.scheduled !== best.count || plan.daysUsed !== best.days || plan.totals.after !== best.impact) {
    throw new Invalid("schedule");
  }
  const delay = latestDelay(plan, options, schedule.scheduled);
  // Release positions are one-based. Raw evidence, names and free-text reasons
  // stay out of both output formats, including when a conflict blocks a review.
  return {
    ...summarize(plan, schedule),
    latestStart: delay === null ? null : iso(schedule.start + (delay - options.delay) * 60000),
    changes: plan.rows.flatMap(({ option }, i) => option.days ? [{ index: i + 1, option: option.id, days: option.days }] : []),
    windows: schedule.windows.map(({ start, end, entries }) =>
      ({ start: iso(start), end: iso(end), releases: entries.map(row => row.index + 1) })),
    excluded: schedule.excluded.map(({ index, status }) => ({ index: index + 1, status }))
  };
}

function evaluate(data, opts) {
  const { exercise } = opts;
  const asOf = opts.asOf ? iso(opts.asOf) : new Date().toISOString();
  checkOrigin(data?.scenarios, exercise);
  const session = data.kind === "aegis-planning" ? readSession(data, asOf) : null;
  const scenarios = session?.scenarios ?? readFleet(data, asOf);
  const comparison = opts["--plan-b"];
  const minimumReviews = opts["--minimum-reviews"] ?? 1;
  if ((comparison && !session) || minimumReviews < 1 || minimumReviews > scenarios.length) throw new Invalid("arguments");
  const settings = session ? (comparison ? session.comparison : session.settings) :
    { days: 8, objective: "limits", locked: [] };
  // A change to search capacity must not rewrite the saved reference plan.
  const baseline = planFleet(scenarios, asOf, settings);
  const search = reviewDecision(baseline, settings, reviewOptions(opts, settings, session?.review));
  const { days, locked, delay, minutes, parallel, slots, requireLimits, maxFailures } = search.options;
  const { schedule, active, issues } = search.baseline;
  const best = recommendation(search);
  const minimumDays = search.rows[minimumReviews]?.days ?? null;
  const extra = search.rowsBySlots[slots + 1];
  return {
    version: 1, model: MODEL_VERSION, advisoryOnly: true, exercise, asOf,
    source: session ? (comparison ? "comparison" : "working") : "fleet",
    releases: scenarios.length, active,
    days, locked: locked.map(i => i + 1), requireLimits, maxFailures, minimumReviews,
    window: { delay, minutes, parallel, slots, start: iso(schedule.start), end: iso(schedule.start + slots * minutes * 60000) },
    baseline: { objective: settings.objective, days: settings.days, issues, ...summarize(baseline, schedule) },
    best, blocked: search.blocked.map(i => i + 1),
    maximumReviews: search.rows.findLast(row => row)?.count ?? null, floorImpact: search.floorImpact,
    reviewsBySlots: search.rowsBySlots.slice(1, slots + 1).map(rows => affordable(rows, days)?.count ?? null),
    oneMoreSlot: extra ? { scheduled: affordable(extra, days)?.count ?? null, minimumDays: extra[minimumReviews]?.days ?? null } : null,
    daysByReviews: search.rows.map(row => row?.days ?? null),
    minimumDays, additionalDays: minimumDays === null ? null : Math.max(0, minimumDays - days),
    goalMet: best !== null && best.scheduled >= minimumReviews
  };
}

function summary(report) {
  const { exercise, asOf, window, locked, days, baseline, best, blocked, minimumReviews, additionalDays } = report;
  const release = index => "#" + index;
  const outcome = plan => plan.scheduled + " scheduled · " + plan.eligible + " eligible · " + plan.within +
    "/" + report.active + " active within limit · " + plan.used + " engineer-days · " +
    plan.impact.toLocaleString("en-US") + " modeled failures";
  const lines = [
    (exercise ? "Synthetic exercise" : "Operational inputs") + " · " + asOf,
    window.start + " to " + window.end + " · " + window.slots + " slots of " + window.minutes +
      " minutes · up to " + window.parallel + " in parallel",
    days + " engineer-days available · " + locked.length + " locked · " +
      (report.requireLimits ? "All active releases must fit their limits" : "Unscheduled releases may exceed limits"),
    report.maxFailures === null ? "No aggregate failure ceiling" :
      "Maximum modeled failures · " + report.maxFailures.toLocaleString("en-US"),
    "Reference plan · " + outcome(baseline) + (baseline.issues.length ? " · " + baseline.issues.join(" · ") : ""),
    best ? "Best affordable plan · " + outcome(best) : "No affordable plan under the selected constraints."
  ];
  if (blocked.length) lines.push("No within-limit option · " + blocked.map(release).join(", "));
  if (report.floorImpact !== null && report.maxFailures !== null && report.maxFailures < report.floorImpact) {
    lines.push("Lowest possible estimate · " + report.floorImpact.toLocaleString("en-US") + " modeled failures");
  }
  if (best) {
    if (best.changes.length) lines.push("Actions · " + best.changes.map(({ index, option, days }) =>
      release(index) + " " + option + " (" + days + "d)").join(" · "));
    for (const row of best.windows) lines.push(row.start + " to " + row.end + " · " + row.releases.map(release).join(", "));
    if (best.latestStart) lines.push("Latest start preserving this count with these actions · " + best.latestStart);
    if (best.excluded.length) lines.push("Unscheduled · " + best.excluded.map(({ index, status }) =>
      release(index) + " " + status).join(" · "));
  }
  lines.push("Review target · " + minimumReviews + " · " + (additionalDays === null ?
    "Unreachable in this window under the selected constraints" : report.goalMet ? "Met within budget" :
      additionalDays + " additional engineer-days needed"));
  const extra = report.oneMoreSlot;
  if (!report.goalMet && extra?.minimumDays != null && (report.minimumDays === null || extra.minimumDays < report.minimumDays)) {
    lines.push("With one more slot · " + extra.minimumDays + " engineer-days needed for the target");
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
    const report = evaluate(await readInput(opts.file), opts);
    console.log(opts.human ? summary(report) : JSON.stringify(report));
    process.exitCode = report.goalMet ? 0 : 1;
  } catch (error) {
    reportError(error, args, {
      schema: "Expected a complete portfolio or saved planning session with 1 to 12 valid releases.",
      schedule: "The allocation and owner review schedule do not agree. No result was published."
    });
  }
}
