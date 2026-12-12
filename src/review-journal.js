import { signingStorageWarning } from "./sign.js";
import { byDependency, createTrial, JOURNAL_PREFIX, PILOT_PREFIX, pilotStats, publicBrief, readJournal,
  replayReview, saveEnvelope, signReview } from "./review-records.js";
import { evaluateScenario, samePolicyScope } from "./release-model.js";
import { $, button, details, download, element, facts, modes, notify, now, num, pct, range, readFile, table, verdicts, when } from "./review-view.js";

let records = [];
let current = null;
let verified = null;
let revision = null;
let generation = 0;
let importGeneration = 0;
let trials = [];
let copyToReview;
let workingScenario;
let reviewDeadline;

export const selectedRecord = () => current;
export function unlinkRevision() { revision = null; }

function localDate(iso) {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function scopeMatches(synthetic, filter) {
  return filter === "all" || (filter === "demo") === synthetic;
}

function renderPortfolio() {
  const rows = records.filter(r => scopeMatches(r.body.scenario.synthetic, $("portfolioFilter").value));
  const groups = byDependency(rows, now());
  $("groups").replaceChildren(groups.length ? table(
    ["Dependency", "Owner teams", "Services", "Reviews", "Holds", "Due", "Proof gaps", "Cohort overlap"],
    groups.map(g => [g.name, [...g.owners].join(", "), [...g.services].join(", "), g.total, g.holds, g.overdue, g.stale,
      [...g.overlap].map(v => v == null ? "Unknown" : pct(v)).join(", ") || "—"])
  ) : element("p", "Record a decision or verify a signed review to see current dependencies.", "sub"));
  const candidates = groups.flatMap(group => group.isolation.map(entry => ({ ...entry, dependency: group.name })));
  if (candidates.length) {
    $("groups").append(details("Which holds could isolation bring within budget?",
      element("p", "These signed reviews exceeded their limit with shared traffic. Each estimate reuses its original recovery and failure rate. Isolation still needs a separate rehearsal and owner review.", "sub"),
      table(["Dependency", "Release", "Shared", "Isolated", "Limit", "Budget test"], candidates.map(row =>
        [row.dependency, button(row.service + " / " + row.build, () => showRecord(rows.find(r => r.body.id === row.id)), "link"),
          num(row.shared), num(row.isolated), num(row.limit), row.fits ? "Within limit" : "Still over limit"]))));
  }
  $("history").replaceChildren(rows.length ? table(
    ["Service", "Disposition", "Evaluation", "Next review", "Failed requests", "Record"],
    rows.map(record => {
      const { id, scenario, assessment, decision } = record.body;
      const service = element("div", scenario.service);
      service.append(element("small", (scenario.synthetic ? "Exercise · " : "") + scenario.build));
      return [service, decision.disposition, when(assessment.asOf), when(decision.reviewAt),
        range(assessment.impactMin, assessment.impact), button("Open " + id.slice(0, 8), () => showRecord(record))];
    })
  ) : element("p", "No matching records in this browser.", "sub"));
  if (current && !rows.some(r => r.body.id === current.body.id)) current = null;
  $("selected").hidden = !current;
  if (!current) {
    $("selected").replaceChildren();
    $("paper").replaceChildren();
  }
}

function recordView(record, print = false) {
  const { scenario: s, id, assessment: a, decision: d, parent } = record.body;
  const container = document.createDocumentFragment();
  const buttons = element("div", null, "row");
  container.append(
    element("div", (s.synthetic ? "Synthetic exercise · " : "") + "Release review · " + id.slice(0, 8), "eyebrow"),
    element(print ? "h1" : "h2", s.service + " / " + d.disposition),
    element("p", s.build + " · " + s.environment + " · " + modes[s.mode] + " · " + when(a.asOf), "sub"),
    element("p", d.rationale),
    facts([
      ["Modeled impact", range(a.impactMin, a.impact) + " failed requests"],
      ["Release limit", num(a.cap) + " of " + num(a.remaining) + " remaining"],
      ["Accountable owner", s.owner], ["Reviewer", d.reviewer], ["Next review", when(d.reviewAt)]
    ]),
    element("h3", "Alternatives"),
    table(["Plan", "Effective exposure", "Failed requests"], a.alternatives.map(row =>
      [modes[row.mode], range(row.exposureMinPct, row.exposurePct) + "%", range(row.impactMin, row.impact)])),
    element("h3", "Next action"), element("p", d.next),
    element("h3", "Stop conditions"), element("p", d.stop)
  );
  if (d.dissent) container.append(element("h3", "Dissent"), element("p", d.dissent));
  const claims = a.evidence.filter(e => e.status === "current").map(e => e.claim);
  container.append(
    element("h3", "Model and evidence"),
    element("p", "Model " + a.version + " · Policy " + s.policy.version + " · " + num(s.rpm) +
      " requests/min · " + pct(s.failurePct) + " failure · " + num(s.recoveryMin) + " min recovery"),
    element("p", "Reviewed at evaluation: " + ([...new Set(claims)].join(", ") || "none") + ". " + a.reasons.join(" ")),
    element("p", "Signed record " + id + (parent ? " · Revision of " + parent : ""), "sub"),
    element("code", "SHA-256 " + record.digest)
  );
  if (print) return container;
  if (signingStorageWarning()) container.append(element("p", signingStorageWarning(), "warn"));

  const prior = records.find(row => row.body.id === parent)?.body;
  if (prior) {
    container.append(element("h3", "Changes from the prior decision"),
      facts([
        ["Disposition", prior.decision.disposition + " → " + d.disposition],
        ["Rollout", modes[prior.scenario.mode] + " → " + modes[s.mode]],
        ["Exposure", pct(prior.assessment.exposurePct) + " → " + pct(a.exposurePct)],
        ["Time to restore", num(prior.scenario.recoveryMin) + " → " + num(s.recoveryMin) + " min"],
        ["Modeled failures", num(prior.assessment.impact) + " → " + num(a.impact)],
        ["Policy version", prior.scenario.policy.version + " → " + s.policy.version]
      ]));
  }
  const compatible = samePolicyScope(s, workingScenario());
  const policy = compatible ? workingScenario().policy : s.policy;
  const latest = evaluateScenario({ ...s, policy }, now());
  container.append(element("h3", compatible ? "Replay against the working policy" : "Replay against the original policy"),
    element("p", "At evaluation · " + verdicts[a.status] + " · " + num(a.cap) + " limit. Today · " +
      verdicts[latest.status] + " · " + num(latest.cap) + " limit. " + latest.reasons.join(" ")),
    element("p", (compatible ? "" : "The working review has a different scope. ") + "Applied policy v" +
      policy.version + " from " + policy.owner + " to the archived inputs. Evidence and budget age are rechecked.", "sub"));
  buttons.append(
    button("Open as revision", () => {
      revision = id;
      copyToReview(structuredClone(s));
      location.hash = "review";
      notify("Working from " + id.slice(0, 8) + ". Signing creates a separate revision.");
    }, "primary"),
    button("Signed JSON", () => download("aegis-review-" + id + ".json", record)),
    button("Redacted summary", () => download("aegis-summary-" + id + ".json", publicBrief(record))),
    button("Print brief", () => {
      $("paper").replaceChildren(recordView(record, true));
      document.body.classList.add("printing-review");
      window.print();
    }),
    button("Delete locally", async () => {
      if (!window.confirm("Delete this local decision and its logged outcome?")) return;
      try {
        localStorage.removeItem(PILOT_PREFIX + id);
        localStorage.removeItem(JOURNAL_PREFIX + id);
        if (revision === id) revision = null;
        current = null;
        await refreshJournal();
      } catch { notify("Browser storage could not delete the record."); }
    }, "danger")
  );
  container.append(buttons);
  return container;
}

function showRecord(record, focus = true) {
  current = record;
  const section = $("selected");
  section.hidden = false;
  section.replaceChildren(recordView(record));
  $("paper").replaceChildren(recordView(record, true));
  if (focus) {
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: "start" });
  }
}

export async function refreshJournal() {
  const id = ++generation;
  try {
    const result = await readJournal(localStorage);
    if (id !== generation) return;
    records = result.records;
    $("journalWarning").textContent = result.rejected ? result.rejected + " records could not be verified and were excluded." : "";
  } catch {
    records = [];
    $("journalWarning").textContent = "Local decision storage is unavailable in this browser.";
  }
  current = records.find(r => r.body.id === current?.body.id) ?? null;
  renderPortfolio();
  if (current) showRecord(current, false);
  renderTrials();
}

async function admit(envelope) {
  saveEnvelope(localStorage, envelope);
  $("portfolioFilter").value = "all";
  await refreshJournal();
  const stored = records.find(r => r.body.id === envelope.body.id);
  if (!stored) throw new Error("Saved record could not be replayed. Check your browser storage.");
  location.hash = "portfolio";
  $("portfolio").hidden = false;
  showRecord(stored, false);
  requestAnimationFrame(() => {
    if (current?.body.id === stored.body.id && location.hash === "#portfolio") showRecord(current);
  });
}

function openDecision() {
  const s = workingScenario();
  const a = evaluateScenario(s, now());
  const f = $("decision");
  f.reset();
  f.querySelector("[role=alert]").textContent = "";
  const fields = f.elements;
  fields.disposition.value = { eligible: "Eligible for owner review", hold: "Hold", defer: "Defer" }[a.status];
  for (const option of fields.disposition.options) {
    option.disabled = a.status !== "eligible" && !["Hold", "Defer"].includes(option.value);
  }
  fields.dependency.value = (s.dependencies.find(d => d.shared) ?? s.dependencies[0])?.to || s.service;
  fields.reviewAt.value = localDate(reviewDeadline() > Date.now() + 60000 ? reviewDeadline() : Date.now() + 86400000);
  fields.rationale.value = a.reasons.join(" ") || "Current evidence supports the modeled release within its allocation.";
  fields.next.value = a.status === "eligible" ? "Confirm the release owner and review stop conditions." : "Rehearse the release and resolve the outstanding conditions.";
  fields.stop.value = "Pause if exposure exceeds the reviewed scope, required telemetry is unavailable or the release limit is exceeded.";
  $("signSummary").textContent = s.service + " · " + s.owner + " · " + verdicts[a.status] + (revision ? " · Revision of " + revision.slice(0, 8) : "");
  $("recordDialog").showModal();
}

function renderTrials() {
  const rows = [];
  for (const record of records) {
    try {
      const input = JSON.parse(localStorage.getItem(PILOT_PREFIX + record.body.id));
      if (input) rows.push(createTrial(record, input));
    } catch {
      // Untrusted trial data never overrides the signed assessment.
      $("journalWarning").textContent = "A malformed outcome was excluded.";
    }
  }
  trials = rows.filter(t => scopeMatches(t.synthetic, $("trialFilter").value));
  const stats = pilotStats(trials);
  $("metrics").replaceChildren(stats ? facts([
    ["Paired reviews", trials.length], ["Teams", stats.teams],
    ["Median preparation", stats.before + " → " + stats.after + " min"],
    ["Preparation range", stats.beforeRange.join("–") + " → " + stats.afterRange.join("–") + " min"],
    ["Median time reduction", pct(+stats.reduction.toFixed(1))],
    ["Follow-ups open", stats.open], ["Eligible decisions over limit", stats.misses]
  ]) : element("p", "No outcomes in this dataset. Log a signed review to begin.", "sub"));
  $("trials").replaceChildren();
  $("calibration").replaceChildren();
  if (stats) {
    $("trials").append(table(["Team / service", "Minutes", "Predicted", "Actual", "Corrections", "Outcome", "Review"],
      trials.map(t => [t.team + " · " + t.service, t.before + " → " + t.after, num(t.predicted), num(t.actual),
        t.corrections, (t.falseReassurance ? "Over limit · " : "") + t.outcome, button("Edit", () => openTrial(t.recordId))])));
    const services = new Map();
    for (const trial of trials) {
      if (!services.has(trial.service)) services.set(trial.service, []);
      services.get(trial.service).push(trial);
    }
    $("calibration").append(table(["Service", "Samples", "Model error", "Simple baseline error", "Over limit after eligibility"],
      [...services].map(([name, list]) => {
        const perf = pilotStats(list);
        return [name, list.length, num(+perf.errors.toFixed(1)), num(+perf.baselineErrors.toFixed(1)), perf.misses];
      })));
  } else $("calibration").append(element("p", "Add an observed outcome to compare the estimate with the simple baseline.", "sub"));
  $("exportPilot").disabled = !stats;
  $("gates").replaceChildren(facts([
    ["Paired reviews", trials.length + " / 6"], ["Participating teams", (stats?.teams ?? 0) + " / 2"],
    ["Preparation time reduction", stats ? pct(+stats.reduction.toFixed(1)) + " / 30% target" : "Awaiting data"],
    ["False reassurance", stats?.misses ? "Pause and review every miss" : stats ? "None recorded" : "Awaiting data"]
  ]));
}

function fillTrial(id) {
  const input = $("trial").elements;
  let row;
  try {
    const value = JSON.parse(localStorage.getItem(PILOT_PREFIX + id));
    if (value) row = createTrial(records.find(record => record.body.id === id), value);
  } catch { notify("An invalid outcome was skipped. Save again to replace it."); }
  for (const key of ["team", "before", "after", "actual", "corrections", "outcome"]) {
    input.namedItem(key).value = row?.[key] ?? ({ corrections: 0, outcome: "Confirmed" }[key] ?? "");
  }
  input.followedUp.checked = Boolean(row?.followedUp);
}

function openTrial(id) {
  if (!records.length) return notify("Sign a decision or add a verified record in Portfolio before logging an outcome.");
  const fields = $("trial").elements;
  fields.recordId.replaceChildren(...records.map(({ body }) =>
    new Option(body.scenario.service + " · " + body.id.slice(0, 8) + (body.scenario.synthetic ? " · Exercise" : ""), body.id)));
  fields.recordId.value = id || current?.body.id || records[0].body.id;
  fillTrial(fields.recordId.value);
  $("trial").querySelector("[role=alert]").textContent = "";
  $("trialDialog").showModal();
}

export function bindJournal(getScenario, onRevision, getDeadline) {
  reviewDeadline = getDeadline;
  window.addEventListener("afterprint", () => document.body.classList.remove("printing-review"));
  workingScenario = getScenario;
  copyToReview = onRevision;
  $("portfolioFilter").onchange = renderPortfolio;
  $("record").onclick = openDecision;
  $("decision").onsubmit = async event => {
    event.preventDefault();
    const form = $("decision");
    const save = form.querySelector("[type=submit]");
    save.disabled = true;
    try {
      const decision = Object.fromEntries(new FormData(form));
      decision.reviewAt = new Date(decision.reviewAt).toISOString();
      const record = await signReview(getScenario(), decision, now(), revision);
      await admit(record);
      $("recordDialog").close();
      revision = null;
    } catch (error) {
      form.querySelector("[role=alert]").textContent = error.message;
    } finally { save.disabled = false; }
  };
  $("recordFile").onchange = async event => {
    const id = ++importGeneration;
    verified = null;
    $("saveVerified").disabled = true;
    $("verification").textContent = "Checking signature and replaying the model…";
    try {
      const result = await replayReview(await readFile(event.target.files[0]));
      if (id !== importGeneration) return;
      verified = result.envelope;
      const { assessment, scenario } = verified.body;
      $("verification").textContent = "Signature verified. Replay matched " + scenario.service + " · " +
        verdicts[assessment.status] + " · " + num(assessment.impact) + " failed requests. Confirm the signer independently using this SHA-256 key fingerprint " + result.fingerprint;
      $("saveVerified").disabled = false;
    } catch (error) {
      if (id === importGeneration) $("verification").textContent = error.message;
    }
  };
  $("verifyDialog").onclose = () => {
    importGeneration++;
    verified = null;
    $("recordFile").value = "";
    $("saveVerified").disabled = true;
    $("verification").textContent = "";
  };
  $("saveVerified").onclick = async () => {
    try { await admit(verified); $("verifyDialog").close(); }
    catch (error) { $("verification").textContent = error.message; }
  };
  $("addTrial").onclick = () => openTrial();
  $("trialFilter").onchange = renderTrials;
  $("trial").elements.recordId.onchange = event => fillTrial(event.target.value);
  $("trial").onsubmit = event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData($("trial")));
    for (const k of ["before", "after", "actual", "corrections"]) values[k] = Number(values[k]);
    values.followedUp = Boolean(values.followedUp);
    try {
      const record = records.find(r => r.body.id === values.recordId);
      const row = createTrial(record, values);
      localStorage.setItem(PILOT_PREFIX + row.recordId, JSON.stringify(values));
      $("trialFilter").value = row.synthetic ? "demo" : "live";
      renderTrials();
      $("trialDialog").close();
    } catch (error) { $("trial").querySelector("[role=alert]").textContent = error.message; }
  };
  $("exportPilot").onclick = () => {
    const aliases = new Map();
    const report = trials.map(({ team, service, recordId, ...metrics }) => {
      if (!aliases.has(team)) aliases.set(team, "Team " + (aliases.size + 1));
      return { team: aliases.get(team), ...metrics };
    });
    download("aegis-pilot-results.json", { version: 1, rows: report, summary: pilotStats(trials) });
  };
  window.addEventListener("storage", event => {
    if (!event.key || event.key.startsWith(JOURNAL_PREFIX) || event.key.startsWith(PILOT_PREFIX)) refreshJournal();
  });
  refreshJournal();
}
