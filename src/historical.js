import {
  createScenario, evaluateScenario, MODEL_VERSION, observationMatchesScope, previewImport, timestamp, withRehearsal
} from "./release-model.js";
import { button, details, download, element, facts, num, readFile, table, verdicts } from "./review-view.js";

const FORMAT = "historical-replay";
const MEASURES = ["rpm", "exposurePct", "failurePct", "recoveryMin"];

/** Fixed synthetic outcomes include misses and a case where the simpler estimate wins. */
export function historicalSample() {
  const exercises = [
    // Class, shared spillover %, recovery estimate, observed scope %, severity %, recovery min, failed requests.
    ["Identity", 35, 15, 38, 21, 16, 127680],
    ["Identity", 0, 15, 5, 20, 15, 15000],
    ["Identity", 10, 10, 22, 22, 12, 58080],
    ["Identity", 35, 10, 6, 20, 9, 10800],
    ["Identity", 0, 20, 5, 18, 16, 14400],
    ["Search", 15, 20, 21, 18, 19, 35910],
    ["Search", 30, 15, 37, 22, 14, 56980],
    ["Search", 0, 30, 5, 22, 32, 17600],
    ["Search", 5, 12, 12, 18, 11, 11880],
    ["Search", 20, 25, 24, 20, 23, 55200]
  ];
  const cases = exercises.map(([serviceClass, sharedPct, recoveryMin, exposurePct, failurePct, duration, failedRequests], i) => {
    const day = "2026-10-" + (10 + i);
    const cutoff = day + "T08:00:00Z";
    const id = serviceClass + "-" + (i + 1);
    const base = createScenario(sharedPct ? "shared" : "isolated", cutoff);
    const search = serviceClass === "Search";
    const rpm = search ? 50000 : 100000;
    const scenario = withRehearsal({
      ...base, build: "test-" + id, sharedPct, recoveryMin, rpm,
      service: search ? "Account Search" : base.service,
      owner: serviceClass + " SRE",
      sources: { ...base.sources, traffic: "Exercise aggregate " + id, scope: "Prior rehearsal " + id },
      window: { ...base.window, requests: search ? 2160000000 : 4320000000, spent: search ? 900000 : 1980000 },
      dependencies: search ? [
        { from: "Account Search", to: "Index", required: true, shared: false, fallbackPct: 0, source: "Search exercise" },
        { from: "Preferences", to: "Index", required: true, shared: true, fallbackPct: 0, source: "Search exercise" }
      ] : base.dependencies
    }, cutoff);
    return {
      id, serviceClass, cutoff, eventAt: day + "T09:00:00Z", scenario,
      observed: { at: day + "T10:00:00Z", failedRequests, rpm, exposurePct, failurePct, recoveryMin: duration }
    };
  });
  return { kind: FORMAT, version: 1, modelVersion: MODEL_VERSION, synthetic: true, cases };
}

function hasOnly(row, fields) {
  return row && typeof row === "object" && !Array.isArray(row) && Object.keys(row).every(key => fields.includes(key));
}

function replayCase(row, synthetic, asOf, seen) {
  if (!hasOnly(row, ["id", "serviceClass", "cutoff", "eventAt", "scenario", "observed"])) {
    throw new Error("Use the case fields from the example.");
  }
  const { id, serviceClass, cutoff, eventAt, scenario, observed } = row;
  if (typeof id !== "string" || !/^[\w-]{1,50}$/.test(id) || seen.has(id)) throw new Error("Use a unique case alias.");
  seen.add(id);
  if (typeof serviceClass !== "string" || !/^[\w-][\w -]{0,47}$/.test(serviceClass)) throw new Error("Provide a short service class.");
  if (!hasOnly(observed, ["at", "failedRequests", ...MEASURES]) ||
      !Number.isSafeInteger(observed.failedRequests) || observed.failedRequests < 0) {
    throw new Error("Supply the observed failed request count.");
  }
  if (![cutoff, eventAt, observed.at].every(timestamp) || Date.parse(cutoff) >= Date.parse(eventAt) ||
      Date.parse(eventAt) > Date.parse(observed.at) || Date.parse(observed.at) > Date.parse(asOf)) {
    throw new Error("The input cutoff must precede the event, followed by an observation available by today.");
  }
  for (const key of MEASURES) {
    const value = observed[key];
    if (value == null) continue;
    if (!Number.isFinite(value) || value < 0 || value > (key.endsWith("Pct") ? 100 : Number.MAX_SAFE_INTEGER)) {
      throw new Error("Check the observed " + key + " value.");
    }
  }
  if (scenario?.synthetic !== synthetic || Object.hasOwn(scenario, "kind")) {
    throw new Error("Use complete scenarios from one dataset type.");
  }

  // Results are computed exclusively from the archived scenario and its cutoff.
  // Outcome fields enter only the error and drift calculation below.
  const preview = previewImport(scenario, cutoff);
  if (preview.errors.length) throw new Error(preview.errors.join(" "));
  if (Date.parse(scenario.policy.effectiveAt) > Date.parse(cutoff)) {
    throw new Error("Use a policy in effect by the input cutoff.");
  }
  if (scenario.evidence.some(r => !observationMatchesScope(r, scenario) || Date.parse(r.reviewedAt) > Date.parse(cutoff))) {
    throw new Error("Use matching observations reviewed by the input cutoff.");
  }
  const result = evaluateScenario(scenario, cutoff);
  const baselineMode = scenario.mode === "shared" ? "isolated" : scenario.mode;
  const baseline = result.alternatives.find(alt => alt.mode === baselineMode).impact;
  const drift = {};
  for (const key of MEASURES) {
    const estimate = key === "exposurePct" ? result.exposurePct : scenario[key];
    drift[key] = observed[key] == null ? null : observed[key] - estimate;
  }
  return {
    id, serviceClass, cutoff, eventAt, predicted: result.impact, baseline, actual: observed.failedRequests,
    error: result.impact - observed.failedRequests, baselineError: baseline - observed.failedRequests,
    status: result.status, cap: result.cap, reasons: result.reasons, drift,
    missed: result.status === "eligible" && observed.failedRequests > result.cap
  };
}

function summarize(rows) {
  const mean = values => values.reduce((total, value) => total + value, 0) / values.length;
  const drift = {};
  for (const key of MEASURES) {
    const values = rows.map(row => row.drift[key]).filter(Number.isFinite);
    drift[key] = { count: values.length, mean: values.length ? mean(values) : null };
  }
  return {
    count: rows.length, missed: rows.filter(row => row.missed).length,
    modelError: mean(rows.map(row => Math.abs(row.error))),
    baselineError: mean(rows.map(row => Math.abs(row.baselineError))),
    drift
  };
}

/** Reject the batch as a whole. Dropping difficult cases would bias calibration. */
export function previewHistorical(batch, asOf) {
  if (!timestamp(asOf) || !hasOnly(batch, ["kind", "version", "modelVersion", "synthetic", "cases"]) ||
      batch.kind !== FORMAT || batch.version !== 1 || batch.modelVersion !== MODEL_VERSION ||
      typeof batch.synthetic !== "boolean" || !Array.isArray(batch.cases) ||
      !batch.cases.length || batch.cases.length > 100) {
    return { errors: ["Choose a matching historical replay file with 1 to 100 cases and a single dataset type."] };
  }
  const errors = [];
  const rows = [];
  const seen = new Set();
  for (const [index, row] of batch.cases.entries()) {
    try {
      rows.push(replayCase(row, batch.synthetic, asOf, seen));
    } catch (error) {
      errors.push("Case " + (index + 1) + ". " + error.message);
    }
  }
  if (errors.length) return { errors };
  const classes = [...new Set(rows.map(row => row.serviceClass))].map(serviceClass => ({
    serviceClass, ...summarize(rows.filter(row => row.serviceClass === serviceClass))
  }));
  return { errors, synthetic: batch.synthetic, rows, classes, totals: summarize(rows) };
}

function describeReplay(result) {
  return (result.synthetic ? "Synthetic exercises" : "Imported service reviews") +
    " · " + result.rows.length + " cases · " + result.classes.length + " service classes";
}

function replayReport(result) {
  const { rows, classes, totals } = result;
  const format = value => num(+value.toFixed(2));
  const delta = ({ mean, count }) => mean === null ? "Unknown" :
    (mean > 0 ? "+" : "") + format(mean) + " (n=" + count + ")";
  const report = element("div");
  report.append(
    element("h3", describeReplay(result)),
    facts([["Model mean error", format(totals.modelError)], ["Baseline mean error", format(totals.baselineError)],
      ["Eligible but over limit", totals.missed]]),
    element("p", "Errors are mean absolute differences in failed requests. The baseline uses the rollout share alone.", "sub"),
    table(["Service class", "Cases", "Model error", "Baseline error", "Misses"],
      classes.map(row => [row.serviceClass, row.count, format(row.modelError), format(row.baselineError), row.missed])),
    details("Assumption drift by service class",
      element("p", "Mean observed minus modeled values. Positive drift indicates underestimation. Missing measurements are excluded.", "sub"),
      table(["Class", "Requests/min", "Exposure (pts)", "Failure (pts)", "Recovery (min)"],
        classes.map(row => [row.serviceClass, ...MEASURES.map(key => delta(row.drift[key]))]))),
    details("Review all cases and errors", table(["Case / cutoff", "Decision", "Predicted", "Baseline", "Actual", "Model − actual"],
      rows.map(row => {
        const label = element("div", row.id);
        label.append(element("small", row.cutoff));
        const decision = element("div", verdicts[row.status]);
        decision.append(element("small", "Limit " + num(row.cap) + " · " + row.reasons.join(" ")));
        return [label, decision, num(row.predicted), num(row.baseline), num(row.actual), num(row.error)];
      })))
  );
  if (totals.missed) {
    report.append(element("h3", "Review before relying on the model", "warn"));
    for (const row of rows.filter(row => row.missed)) {
      report.append(element("p", row.id + " · " + num(row.actual) + " failed requests against a " +
        num(row.cap) + " limit. The model estimated " + num(row.predicted) + "."));
    }
  }
  return report;
}

export function bindHistorical(container) {
  const title = element("div", null, "title-row");
  const file = element("input");
  file.type = "file";
  file.accept = ".json,application/json";
  const label = element("label", "Preview a de-identified replay file");
  label.append(file);
  const preview = element("div");
  preview.setAttribute("role", "status");
  const chart = element("div");
  const clear = button("Clear results", () => {
    chart.replaceChildren();
    clear.hidden = true;
  });
  clear.hidden = true;
  let sequence = 0;
  function show(result) {
    sequence++;
    preview.replaceChildren();
    if (result.errors.length) {
      preview.append(element("p", result.errors.join(" "), "warn"));
      return;
    }
    chart.replaceChildren(replayReport(result));
    clear.hidden = false;
  }
  const sample = button("Run 10 exercises", () => show(previewHistorical(historicalSample(), "2026-10-20T00:00:00Z")));
  const exportExample = button("Download example", () => download("aegis-historical-exercises.json", historicalSample()));
  title.append(element("h2", "Historical replay"), sample);
  const actions = element("div", null, "row");
  actions.append(label, exportExample, clear);
  container.append(title,
    element("p", "Replay each case at its pre-event cutoff. Results stay in this tab and are separate from pilot outcomes.", "sub"),
    actions, details("How to prepare a replay file",
      element("p", "Download the synthetic example for the JSON format. For operational reviews, replace every example case and set synthetic to false on the batch, scenarios and observations."),
      element("p", "Use aliases and aggregates only. Include the original assumptions, budget and reviews available at the cutoff. Record actual failed requests separately, followed by any measured traffic, exposure, failure rate and recovery time."),
      element("p", "The file must contain 1 to 100 cases from a single model version. Dates and scope are checked locally. The tool cannot verify how the source data was collected.")),
    preview, chart);
  file.addEventListener("change", async () => {
    const selected = file.files[0];
    if (!selected) return;
    const request = ++sequence;
    file.value = "";
    preview.replaceChildren(element("p", "Checking historical data…"));
    try {
      const batch = await readFile(selected);
      if (request !== sequence) return;
      const result = previewHistorical(batch, new Date().toISOString());
      if (result.errors.length) return show(result);
      const row = element("div", null, "row");
      row.append(button("Use this batch", () => show(result), "primary"),
        button("Cancel preview", () => preview.replaceChildren()));
      preview.replaceChildren(element("h3", describeReplay(result)), row);
    } catch (error) {
      if (request === sequence) preview.replaceChildren(element("p", error.message, "warn"));
    }
  });
}
