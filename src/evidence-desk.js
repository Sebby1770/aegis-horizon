import { evaluateScenario, observationMatchesScope } from "./release-model.js";
import { csvCell } from "./portfolio-ops.js";
import { button, element, modes, num, pct, verdicts } from "./review-view.js";

const HOUR = 3_600_000;
const labels = { eligible: "Eligible", proof: "Proof only", blocked: "Other holds", defer: "Deferred" };
const limits = { scope: "Exposure", recovery: "Recovery" };
const display = (claim, value) => claim === "scope" ? pct(value) : num(value) + " min";
const utc = iso => iso.slice(0, 10) + " · " + iso.slice(11, 19) + " UTC";
const iso = time => new Date(time).toISOString();

function claimSummary(scenario, result, claim) {
  const records = result.evidence.filter(e => e.claim === claim);
  const current = records.filter(e => e.status === "current");
  const target = display(claim, claim === "scope" ? result.exposurePct : scenario.recoveryMin);
  const name = limits[claim];
  if (current.length) {
    // Equal supporting observations can overlap. The claim survives until the last one expires.
    const deadline = iso(Math.max(...current.map(e => Date.parse(e.expiresAt))));
    return { target, deadline, status: "current", detail: display(claim, current[0].value) + " reviewed" };
  }
  const over = records.find(e => e.status === "mismatch" && observationMatchesScope(e, scenario));
  const status = over ? "over target" : ["conflict", "invalid", "expired", "rejected", "mismatch", "future", "superseded"]
    .find(state => records.some(e => e.status === state)) || "missing";
  const detail = over ? display(claim, over.value) + " observed" : {
    mismatch: "Wrong scope", conflict: "Conflicting results", expired: "Expired", rejected: "Rejected",
    future: "Future review", invalid: "Invalid record", superseded: "Superseded", missing: "Missing"
  }[status];
  const action = status === "conflict" ? "Resolve conflicting " + name.toLowerCase() + " observations with a reviewer. " : "";
  const test = claim === "scope" ? "Verify exposure of " : "Rehearse recovery in ";
  return { target, status, detail, action: action + test + target + " or less for this build and rollout." };
}

function nextCheck(scenario, claims, reviewAt) {
  // Policy and observations expire at their timestamps. Traffic goes stale strictly after 24h.
  const deadlines = [
    [Date.parse(scenario.window.end) + 24 * HOUR + 1, "Refresh reliability metrics"],
    [Date.parse(scenario.policy.expiresAt), "Renew the release policy"],
    [Date.parse(claims.scope.deadline), "Recheck exposure"],
    [Date.parse(claims.recovery.deadline), "Rehearse recovery"],
    [reviewAt, "Recheck the future-dated observation", " at "]
  ].filter(([time]) => Number.isFinite(time));
  const first = Math.min(...deadlines.map(([time]) => time));
  const tasks = deadlines.filter(([time]) => time === first).map(([, task, timing = " before "]) =>
    task + timing + iso(first) + ".");
  return { at: iso(first), tasks, reviewDue: first === reviewAt };
}

function otherActions(s, result) {
  const now = Date.parse(result.asOf);
  const actions = [];
  if (result.issues.length) actions.push("Resolve invalid inputs in Release review.");
  if (!result.cap) actions.push("Ask the policy owner to confirm a positive release allocation.");
  else if (result.impact > result.cap) {
    actions.push("Reduce modeled failures by at least " + num(result.impact - result.cap) + " or defer.");
  }
  if (result.exposureMinPct !== result.exposurePct) actions.push("Measure the overlap between rollout and shared traffic.");
  if (s.connectorError) actions.push("Restore the reliability source and refresh its metrics.");
  if (now - Date.parse(s.window.end) > 24 * HOUR) actions.push("Refresh the traffic window and failed request counts.");
  if (Date.parse(s.policy.effectiveAt) > now) actions.push("Wait for the release policy to take effect.");
  if (Date.parse(s.policy.expiresAt) <= now) actions.push("Renew the expired release policy with its owner.");
  return actions;
}

function inspect(scenario, index, asOf, anchor) {
  // A matching future review can contradict or replace the existing evidence.
  // At that boundary withhold the affected claim until a real recheck, even if
  // the pending observation would support it. Keep all records for handoff.
  const pending = scenario.evidence.filter(e => Date.parse(e.reviewedAt) > anchor && observationMatchesScope(e, scenario));
  const reviewAt = Math.min(...pending.map(e => Date.parse(e.reviewedAt)));
  const due = new Set(pending.filter(e => Date.parse(e.reviewedAt) <= Date.parse(asOf)).map(e => e.claim));
  const input = Date.parse(asOf) === anchor ? scenario : {
    ...scenario, evidence: scenario.evidence.filter(e => Date.parse(e.reviewedAt) <= anchor && !due.has(e.claim))
  };
  const result = evaluateScenario(input, asOf);
  const item = { index, scenario, result };
  if (result.status === "defer") {
    return { ...item, kind: "defer", actions: ["Reassess the rollout and its evidence before rescheduling."] };
  }
  item.scope = claimSummary(scenario, result, "scope");
  item.recovery = claimSummary(scenario, result, "recovery");
  if (result.status === "eligible") {
    const check = nextCheck(scenario, item, reviewAt);
    return { ...item, kind: "eligible", deadline: check.at, actions: check.tasks, reviewDue: check.reviewDue };
  }
  for (const claim of due) {
    item[claim] = { target: item[claim].target, status: "recheck", detail: "Recheck due" };
  }
  const gaps = [item.scope.action, item.recovery.action].filter(Boolean);
  const blockers = otherActions(scenario, result);
  if (due.size) blockers.unshift("Recheck the future-dated observations in Release review before relying on these claims.");
  // The evaluator emits one reason per unsupported claim. Additional checks in a
  // future model must block simulation until we understand their effects.
  if (!blockers.length && (!gaps.length || result.reasons.length !== gaps.length)) {
    blockers.push("Review the remaining hold reasons in Release review.");
  }
  return { ...item, kind: blockers.length ? "blocked" : "proof", actions: [...blockers, ...gaps] };
}

export function evidenceSnapshot(plan, proposed = false, hours = 0) {
  if (!Number.isFinite(hours) || hours < 0 || hours > 168) throw new Error("Choose a horizon of up to seven days.");
  const checkedAt = plan.rows[0].result.asOf;
  const anchor = Date.parse(checkedAt);
  const asOf = iso(anchor + Math.round(hours * HOUR));
  const rows = plan.rows.map((row, i) => inspect(proposed ? row.proposed : row.scenario, i, asOf, anchor));
  const count = kind => rows.filter(row => row.kind === kind).length;
  return {
    asOf, checkedAt, proposed, rows, eligible: count("eligible"), recoverable: count("proof"),
    blocked: count("blocked"), deferred: count("defer")
  };
}

// Counting selected cases is deliberately separate from release evaluation. No
// observations, expiry dates, evaluator verdicts or scenario objects are written.
export function testRenewals(snapshot, selected) {
  const indices = new Set(selected);
  const additional = snapshot.rows.filter(row => row.kind === "proof" && indices.has(row.index)).length;
  return { eligible: snapshot.eligible, additional, potential: snapshot.eligible + additional };
}

export function evidenceOutlook(plan, proposed) {
  const current = evidenceSnapshot(plan, proposed);
  const points = [0, 6, 12, 24, 48].map(hours => ({
    key: String(hours), label: hours ? "+" + hours + "h" : "Now",
    snapshot: hours ? evidenceSnapshot(plan, proposed, hours) : current
  }));
  const first = Math.min(...current.rows.filter(row => row.deadline).map(row => Date.parse(row.deadline)));
  const hours = (first - Date.parse(current.asOf)) / HOUR;
  if (Number.isFinite(first) && !points.some(point => Date.parse(point.snapshot.asOf) === first)) {
    const reviewDue = current.rows.some(row => row.reviewDue && Date.parse(row.deadline) === first);
    points.push({ key: "expiry", label: reviewDue ? "First check" : "First expiry", snapshot: evidenceSnapshot(plan, proposed, hours) });
  }
  return points.sort((a, b) => Date.parse(a.snapshot.asOf) - Date.parse(b.snapshot.asOf));
}

export function worklistCsv(snapshot, rows = snapshot.rows) {
  const columns = ["Checked at", "Evaluate at", "Data", "Plan", "Timing", "Model", "Service", "Build", "Environment",
    "Owner", "Mode", "Evaluation", "Exposure target", "Exposure proof", "Recovery target", "Recovery proof",
    "Next check by", "Owner actions"];
  const outlook = Date.parse(snapshot.checkedAt) !== Date.parse(snapshot.asOf);
  const values = rows.map(({ scenario: s, result, scope, recovery, deadline, actions }) => [
    snapshot.checkedAt, snapshot.asOf, s.synthetic ? "Synthetic exercise" : "Imported",
    snapshot.proposed ? "Proposed" : "Current", outlook ? "Projection from existing records" : "Snapshot", result.version,
    s.service, s.build, s.environment, s.owner, s.mode, result.status,
    scope?.target ?? "", scope?.status ?? "", recovery?.target ?? "", recovery?.status ?? "",
    deadline ?? (result.status === "hold" ? "At evaluation" : ""), actions.join(" ")
  ]);
  return [columns, ...values].map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function box(className, ...children) {
  const el = element("div", null, className);
  el.append(...children);
  return el;
}

function checkpoint(point, active, select) {
  const { key, label, snapshot: s } = point;
  const control = button("", () => select(key), "ed-point");
  control.dataset.checkpoint = key;
  control.setAttribute("aria-pressed", String(key === active));
  control.setAttribute("aria-label", label + " · " + s.eligible + " eligible, " + s.recoverable +
    " proof only, " + s.blocked + " other holds, " + s.deferred + " deferred");
  control.title = s.asOf;
  const stack = box("ed-stack");
  stack.setAttribute("aria-hidden", "true");
  for (const kind of ["eligible", "proof", "blocked", "defer"]) {
    for (const row of s.rows) if (row.kind === kind) stack.append(element("i", null, "ed-" + kind));
  }
  control.append(element("strong", s.eligible + " / " + s.rows.length), stack, element("span", label));
  return control;
}

function nextTask(row) {
  if (row.kind === "defer") return "Revisit later";
  if (row.deadline) return "By " + row.deadline.slice(5, 10) + " · " + row.deadline.slice(11, 16) + " UTC";
  if (row.kind === "blocked") return "Review constraints";
  return row.scope.action && row.recovery.action ? "Verify both claims" :
    row.scope.action ? "Verify exposure" : "Verify recovery";
}

function claimLine(claim, summary) {
  const valid = summary.status === "current";
  const detail = element("small", summary.detail);
  if (valid) detail.title = "Valid until " + summary.deadline;
  return box("ed-claim " + (valid ? "ed-eligible" : "ed-blocked"), element("span", limits[claim]),
    element("strong", "≤ " + summary.target), detail);
}

function actionPanel(row, openReview, forecast) {
  const { scenario: s, result } = row;
  const actions = element("ul", "", "ed-tasks");
  for (const text of row.actions) actions.append(element("li", text));
  const portable = document.body.hasAttribute("data-portable");
  const handoff = button(portable ? "Export for review" : "Open in Release review ↗", () => openReview(s), "primary");
  handoff.id = "edReview";
  const panel = box("ed-action surface",
    box("title-row", element("span", "Owner actions", "eyebrow"),
      element("span", forecast ? "Projection" : "At evaluation", "sub")),
    element("h2", s.service), element("p", [s.build, s.environment, modes[s.mode]].join(" · "), "sub"),
    element("p", s.owner, "ed-owner"), element("strong", verdicts[result.status], "ed-" + row.kind));
  if (row.scope) {
    panel.append(box("ed-claims", claimLine("scope", row.scope), claimLine("recovery", row.recovery)));
  }
  panel.append(actions, handoff, element("small", portable
    ? "The download contains the release inputs and original observations."
    : "Review uses the original evidence and checks it at opening time."));
  return panel;
}

function saveWorklist(snapshot, rows) {
  const text = worklistCsv(snapshot, rows);
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = element("a");
  link.download = "aegis-evidence-worklist.csv";
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createEvidenceDesk(host, openReview) {
  let points, snapshot, visible, previous;
  let at = "0", chosen;
  const selected = new Set();
  const outlook = box("ed-outlook");
  const date = element("span", "", "sub");
  const legend = box("ed-legend");
  for (const [kind, label] of Object.entries(labels)) legend.append(element("span", label, "ed-" + kind));
  const forecast = box("ed-forecast surface",
    box("title-row", element("h2", "Eligibility outlook"), date), outlook, legend,
    element("p", "Choose a checkpoint to age the records. Future reviews trigger a recheck when due.", "sub"));

  const score = box("ed-score");
  score.setAttribute("role", "status");
  const note = element("p", "", "sub");
  const all = button("Test all renewals", () => {
    for (const row of snapshot.rows) if (row.kind === "proof") selected.add(row.index);
    syncSimulation();
  }, "primary");
  const clear = button("Clear", () => { selected.clear(); syncSimulation(); }, "quiet");
  all.id = "edAll";
  clear.id = "edClear";
  const simulation = box("ed-simulation surface", element("h2", "Renewal simulation"),
    box("ed-metric", element("small", "Eligible → with selected renewals"), score), note, box("row", all, clear),
    element("small", "Assumes each selected team proves its targets. The simulation leaves every record unchanged."));

  const search = element("input");
  search.type = "search";
  search.placeholder = "Search service or owner";
  search.setAttribute("aria-label", "Search evidence by service or owner");
  search.maxLength = 180;
  const kind = element("select");
  kind.setAttribute("aria-label", "Filter owner queue");
  for (const [value, name] of Object.entries({ all: "All releases", ...labels })) {
    kind.add(new Option(name, value));
  }
  const list = box("ed-list");
  const count = element("small");
  const csv = button("Download CSV", () => saveWorklist(snapshot, visible), "quiet");
  csv.id = "edCsv";
  const queue = box("ed-queue surface", box("title-row", element("h2", "Owner queue"), csv),
    box("ed-filters", search, kind), list, count);
  const detail = box("ed-detail");
  host.replaceChildren(box("ed-layout", forecast, simulation, queue, detail));

  function syncSimulation() {
    for (const input of list.querySelectorAll("input")) input.checked = selected.has(+input.value);
    const { eligible, additional, potential } = testRenewals(snapshot, selected);
    score.replaceChildren(element("strong", eligible), element("span", "→"), element("strong", potential),
      element("small", "/ " + snapshot.rows.length));
    score.setAttribute("aria-label", eligible + " eligible, " + potential + " with selected renewals");
    note.textContent = additional ? "+" + additional + " could qualify for owner review with fresh proof." :
      snapshot.recoverable ? "Fresh proof alone could clear " + snapshot.recoverable +
        (snapshot.recoverable === 1 ? " hold." : " holds.") : "Fresh proof alone cannot clear any further holds.";
    clear.disabled = !additional;
    all.disabled = !snapshot.recoverable || additional === snapshot.recoverable;
  }

  function select(row) {
    chosen = row.index;
    for (const button of list.querySelectorAll("[data-release]")) {
      button.setAttribute("aria-pressed", String(+button.dataset.release === chosen));
    }
    detail.replaceChildren(actionPanel(row, openReview, at !== "0"));
  }

  function queueItem(row) {
    const { index, scenario: s } = row;
    const inspect = button("", () => {
      select(row);
      if (window.matchMedia("(max-width: 900px)").matches) {
        detail.querySelector("h2").tabIndex = -1;
        detail.querySelector("h2").focus({ preventScroll: true });
        detail.scrollIntoView({ block: "nearest" });
      }
    }, "ed-release");
    inspect.dataset.release = index;
    inspect.append(box("ed-identity", element("strong", s.service), element("small", s.owner + " · " + s.build + " · " + s.environment)),
      box("ed-task", element("span", labels[row.kind], "ed-" + row.kind), element("small", nextTask(row))));
    const toggle = element("input");
    toggle.type = "checkbox";
    toggle.value = index;
    toggle.setAttribute("aria-label", "Test renewal for " + [s.service, s.build, s.environment].join(" · "));
    toggle.disabled = row.kind !== "proof";
    toggle.onchange = () => {
      if (toggle.checked) selected.add(index);
      else selected.delete(index);
      select(row);
      syncSimulation();
    };
    const label = element("label");
    label.title = toggle.disabled ? "Only holds due solely to evidence can be tested." : "Test fresh proof";
    label.append(toggle);
    return box("ed-item", inspect, label);
  }

  function filter() {
    const query = search.value.trim().toLowerCase();
    const order = ["proof", "blocked", "eligible", "defer"];
    visible = snapshot.rows.filter(row => (kind.value === "all" || row.kind === kind.value) &&
      [row.scenario.service, row.scenario.owner, row.scenario.build, row.scenario.environment].some(text => text.toLowerCase().includes(query)))
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) ||
        (a.deadline && b.deadline ? Date.parse(a.deadline) - Date.parse(b.deadline) : a.index - b.index));
    list.replaceChildren();
    if (visible.length) {
      list.append(box("ed-columns", element("span", "Release / owner"), element("span", "Status / next step"),
        element("span", "Test")), ...visible.map(queueItem));
      select(visible.find(row => row.index === chosen) || visible[0]);
    } else {
      list.append(element("p", "No matching releases. Change the filter or search.", "sub"));
      detail.replaceChildren();
    }
    count.textContent = visible.length + " of " + snapshot.rows.length + " shown. CSV includes visible releases and owners. " +
      "Tests apply across all rows and stay out of the export.";
    csv.disabled = visible.length === 0;
    syncSimulation();
  }

  function show(key) {
    if (at !== key) { selected.clear(); chosen = undefined; }
    at = key;
    snapshot = points.find(point => point.key === at).snapshot;
    date.textContent = utc(snapshot.asOf);
    date.title = snapshot.asOf;
    for (const control of outlook.children) {
      control.setAttribute("aria-pressed", String(control.dataset.checkpoint === at));
    }
    filter();
  }
  search.oninput = filter;
  kind.onchange = filter;
  return {
    reset() {
      selected.clear();
      chosen = previous = undefined;
      points = snapshot = visible = undefined;
      for (const el of [score, note, date, list, count, outlook, detail]) el.replaceChildren();
      all.disabled = clear.disabled = csv.disabled = true;
      at = "0";
      search.value = "";
      kind.value = "all";
    },
    render(plan, proposed) {
      const focused = host.contains(document.activeElement) ? document.activeElement : null;
      const pointsBefore = snapshot;
      points = evidenceOutlook(plan, proposed);
      if (!points.some(point => point.key === at)) at = "0";
      const next = points.find(point => point.key === at).snapshot;
      if (previous !== proposed || pointsBefore?.rows.some((row, i) => {
        const target = next.rows[i];
        return !target || row.kind !== target.kind || row.scenario.mode !== target.scenario.mode ||
          row.scenario.recoveryMin !== target.scenario.recoveryMin;
      })) {
        selected.clear();
        chosen = undefined;
      }
      previous = proposed;
      outlook.replaceChildren(...points.map(point => checkpoint(point, at, show)));
      show(at);
      if (focused && !focused.isConnected) {
        const controls = host.querySelectorAll("button,input");
        Array.from(controls).find(control => control.isEqualNode(focused))?.focus({ preventScroll: true });
      }
    }
  };
}
