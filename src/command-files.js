import { MAX_RELEASES, createFleet, fleetFile, readFleet, validateFleet, withinLimit } from "./fleet-model.js";
import { sessionFile, readSession } from "./strategy.js";
import { evaluateScenario } from "./release-model.js";
import { csvCell, portfolioSnapshot } from "./portfolio-ops.js";
import { readJournal } from "./review-records.js";
import { $, button, download, element, modes, now, num, range, readFile, verdicts, when } from "./review-view.js";

const scope = s => s.synthetic ? "Synthetic exercise" : "Imported data";

// A malformed file is rejected as a unit. Other files remain selectable, and
// the combined selection must pass the same checks as a single bundle.
export async function previewFiles(files, asOf) {
  if (!files.length || files.length > MAX_RELEASES || files.reduce((sum, f) => sum + f.size, 0) > 2_000_000) {
    throw new Error("Choose 1 to " + MAX_RELEASES + " JSON files totaling at most 2 MB.");
  }
  const entries = [], rejected = [];
  for (const file of files) {
    try {
      const data = await readFile(file);
      if (data?.kind === "aegis-planning") {
        if (files.length !== 1) throw new Error("Load a planning session on its own.");
        const session = readSession(data, asOf);
        return { session, rejected, title: "Restore planning session", subtitle:
          "Saved " + when(session.saved) + " · " + session.settings.days + " days · " +
          session.settings.locked.length + " locked. " + (session.stress ?
          "Saved test · +" + num(session.stress.traffic / 100) + "% traffic · +" + num(session.stress.recovery / 100) +
          "% recovery time. " : "") + (session.review ?
          "Review planner · " + session.review.days + " days · " + session.review.slots + " slots. " : "") +
          "Rechecked now. Restore all releases together to preserve locks.",
          entries: session.scenarios.map(scenario => ({ scenario, source: file.name })) };
      }
      if (data?.body?.schema) throw new Error("Verify this signed record in Release review → Portfolio first.");
      const cases = data?.kind ? readFleet(data, asOf) : validateFleet([data], asOf);
      for (const scenario of cases) entries.push({ scenario, source: file.name });
    } catch (error) {
      rejected.push(file.name + " — " + error.message);
    }
  }
  return { entries, rejected, title: "File preview" };
}

async function previewJournal() {
  const { records, rejected } = await readJournal(localStorage);
  const { actions, history } = portfolioSnapshot(records, now());
  const entries = actions.map(({ record, parallel }) => {
    const { scenario, decision, assessment, id } = record.body;
    const source = "Signed " + decision.disposition + " · " + when(assessment.asOf) + " · " + id.slice(0, 8) +
      (parallel ? " · Parallel revisions" : "");
    return { scenario, source };
  });
  return {
    title: "Verified decisions",
    subtitle: entries.length + " current · " + (history.length - entries.length) +
      " superseded or future. Only the inputs are copied. Signed decisions stay in the journal.",
    rejected: rejected ? [rejected + " records failed verification and were excluded."] : [],
    entries
  };
}

const assessmentColumns = [
  "Mode", "Exposure low (%)", "Exposure high (%)", "Recovery (min)", "Failures low", "Failures high",
  "Release limit", "Within limit", "Review status", "Scope evidence", "Recovery evidence", "Review reasons"
];

function snapshot(s, asOf) {
  const r = evaluateScenario(s, asOf);
  if (r.issues.length) throw new Error(r.issues[0]);
  const evidence = claim => [...new Set(r.evidence.filter(e => e.claim === claim).map(e => e.status))].join(" / ");
  return [s.mode, r.exposureMinPct, r.exposurePct, s.recoveryMin, r.impactMin, r.impact, r.cap,
    withinLimit(r) ? "Yes" : "No", r.status, evidence("scope"), evidence("recovery"), r.reasons.join(" ")];
}

// Recheck dates at download time. Each line covers a release, never an
// inferred count of distinct people affected across services.
export function allocationCsv(plan, asOf) {
  const rows = [["Checked at", "Model", "Data", "Service", "Build", "Environment", "Owner", "Policy version",
    "Intervention", "Engineer-days", "Release capacity (days)", "Portfolio days used",
    ...assessmentColumns.map(label => "Current " + label), ...assessmentColumns.map(label => "Proposed " + label)]];
  for (const { scenario: s, result, proposed, option } of plan.rows) {
    rows.push([asOf, result.version, scope(s), s.service, s.build, s.environment, s.owner, s.policy.version,
      option.label, option.days, s.capacityDays, plan.daysUsed, ...snapshot(s, asOf), ...snapshot(proposed, asOf)]);
  }
  return rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function saveCsv(plan) {
  const data = allocationCsv(plan, now());
  const link = element("a");
  const url = URL.createObjectURL(new Blob([data], { type: "text/csv;charset=utf-8" }));
  link.href = url;
  link.download = "aegis-allocation.csv";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pickRow({ scenario: s, source }, asOf, checked) {
  const r = evaluateScenario(s, asOf);
  const label = element("label", "", "release-pick");
  const input = element("input");
  input.type = "checkbox";
  input.checked = checked;
  const description = element("span");
  description.append(
    element("strong", s.service + " · " + s.build + " · " + s.environment),
    element("small", scope(s) + " · " + modes[s.mode] + " · " + s.owner),
    element("small", verdicts[r.status] + " · " + range(r.impactMin, r.impact) + " failures / " + num(r.cap) + " limit"),
    element("small", source)
  );
  label.append(input, description);
  return { label, input };
}

export function bindCommandFiles({ getPlan, load, getSettings }) {
  const dialog = $("dataDialog"), fileInput = $("fleetFiles"), preview = $("previewArea");
  const fileError = $("fileError"), confirm = $("confirmLoad");
  let generation = 0;
  function clear() {
    generation++;
    preview.replaceChildren();
    fileInput.value = "";
    fileError.textContent = "";
    confirm.disabled = true;
    confirm.onclick = null;
  }

  function show({ entries, rejected = [], title, subtitle, session }) {
    const time = now();
    preview.replaceChildren(element("h3", title));
    if (subtitle) preview.append(element("p", subtitle, "sub"));
    if (rejected.length) {
      preview.append(element("p", "Excluded from this preview", "warn"));
      for (const reason of rejected) preview.append(element("p", reason, "sub"));
    }
    if (!entries.length) {
      fileError.textContent = "No releases available. Choose a scenario or portfolio file, or verify a decision in Release review.";
      return;
    }
    const rows = entries.map(entry => pickRow(entry, time, entries.length <= MAX_RELEASES));
    const count = element("span");
    count.setAttribute("role", "status");
    const controls = element("div", null, "row");
    controls.append(count);
    if (!session) controls.append(button("Clear selection", () => setAll(false), "link"));
    if (!session && entries.length <= MAX_RELEASES) controls.append(button("Select all", () => setAll(true), "link"));
    preview.append(controls);
    function setAll(checked) {
      for (const row of rows) row.input.checked = checked;
      check();
    }
    function check() {
      const selected = entries.filter((_, i) => rows[i].input.checked).map(entry => entry.scenario);
      count.textContent = selected.length + " of " + entries.length + " selected";
      confirm.disabled = true;
      try {
        validateFleet(selected, now());
        fileError.textContent = "";
        confirm.disabled = false;
        return selected;
      } catch (error) {
        fileError.textContent = error.message;
        return null;
      }
    }
    for (const { label, input } of rows) {
      input.disabled = Boolean(session);
      input.onchange = check;
      preview.append(label);
    }
    check();
    confirm.onclick = () => {
      const selected = check();
      if (!selected) return;
      try {
        load(structuredClone(selected), session);
        dialog.close();
      } catch (error) {
        fileError.textContent = error.message;
      }
    };
  }

  async function stage(reader) {
    clear();
    const ticket = generation;
    preview.textContent = "Checking releases…";
    try {
      const source = await reader();
      if (ticket === generation && dialog.open) show(source);
    } catch (error) {
      if (ticket !== generation || !dialog.open) return;
      preview.replaceChildren();
      fileError.textContent = error.message;
    }
  }

  $("loadData").onclick = () => { clear(); dialog.showModal(); };
  dialog.addEventListener("close", () => { if (!dialog.open) clear(); });
  $("stageDemo").onclick = () => stage(() => ({
    title: "Six-service demo", entries: createFleet(now()).map(scenario => ({ scenario, source: "Built-in exercise" }))
  }));
  $("stageJournal").onclick = () => stage(previewJournal);
  fileInput.onchange = () => {
    const files = Array.from(fileInput.files);
    if (files.length) stage(() => previewFiles(files, now()));
  };

  const exportDialog = $("exportDialog"), exportError = $("exportError");
  $("openExport").onclick = () => {
    $("includeReportNames").checked = false;
    $("reportPoint").textContent = getSettings().stress ?
      "Uses the stress point in Compare plans." : "Includes a traffic and recovery stress test.";
    exportError.textContent = "";
    exportDialog.showModal();
  };
  function save(exporter) {
    exportError.textContent = "";
    try {
      exporter(getPlan());
    } catch (error) {
      exportError.textContent = error.message;
    }
  }
  $("saveFleet").onclick = () => save(plan =>
    download("aegis-current-portfolio.json", fleetFile(plan.rows.map(row => row.scenario))));
  $("saveProposed").onclick = () => save(plan =>
    download("aegis-proposed-portfolio.json", fleetFile(plan.rows.map(row => row.proposed))));
  $("saveSession").onclick = () => save(plan => {
    const { settings, comparison, stress, goals, review } = getSettings();
    if (review === false) throw new Error("Correct the review planner inputs before saving a session.");
    if (stress && !goals) throw new Error("Correct the stress targets in Compare plans before saving a session.");
    download("aegis-planning.json", sessionFile(plan, settings, comparison, stress, goals, review));
  });
  $("saveCsv").onclick = () => save(saveCsv);
}
