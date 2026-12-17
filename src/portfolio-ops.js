import { evaluateScenario, samePolicyScope } from "./release-model.js";

const DAY = 86400000;

// The caller supplies verified journal entries. Follow explicit revision links
// only. A newer timestamp alone says nothing about which decision was replaced.
function revisions(records, now) {
  const index = new Map(records.map(record => [record.body.id, {
    record, previous: null, replacements: [], future: Date.parse(record.body.assessment.asOf) > now
  }]));
  for (const item of index.values()) {
    const { publicKey, body } = item.record;
    const parent = index.get(body.parent)?.record;
    if (!parent || item.future || publicKey.x !== parent.publicKey.x || publicKey.y !== parent.publicKey.y ||
        !samePolicyScope(body.scenario, parent.body.scenario) ||
        Date.parse(body.assessment.asOf) <= Date.parse(parent.body.assessment.asOf)) continue;
    item.previous = parent;
    index.get(body.parent).replacements.push(item.record);
  }
  // Keep concurrent branches visible until resolved by the decision owners.
  const roots = new Map();
  const leaves = new Map();
  const ordered = [...index.values()].sort((a, b) =>
    Date.parse(a.record.body.assessment.asOf) - Date.parse(b.record.body.assessment.asOf));
  for (const item of ordered) {
    const { id } = item.record.body;
    const root = roots.get(item.previous?.body.id) ?? id;
    roots.set(id, root);
    item.state = item.future ? "Future" : item.replacements.length ? "Superseded" : "Current";
    if (item.state === "Current") leaves.set(root, (leaves.get(root) ?? 0) + 1);
  }
  for (const item of index.values()) {
    item.parallel = item.state === "Current" && leaves.get(roots.get(item.record.body.id)) > 1;
  }
  return index;
}

function evidenceGaps(evidence) {
  const gaps = [];
  for (const claim of ["scope", "recovery"]) {
    const rows = evidence.filter(row => row.claim === claim);
    if (rows.some(row => row.status === "current")) continue;
    const statuses = new Set(rows.filter(row => row.status !== "superseded").map(row => row.status));
    const label = claim === "scope" ? "Scope" : "Recovery";
    gaps.push(label + " evidence " + ([...statuses].join(", ") || "unavailable"));
  }
  return gaps;
}

function actionFor(item, asOf, now) {
  const { decision, scenario } = item.record.body;
  const latest = evaluateScenario(scenario, asOf);
  const due = Date.parse(decision.reviewAt);
  const hold = decision.disposition === "Hold";
  const overdue = due <= now;
  const upcoming = !overdue && due <= now + DAY;
  const gaps = evidenceGaps(latest.evidence);
  const recheck = ["Approved", "Eligible for owner review"].includes(decision.disposition) && latest.status !== "eligible";
  const priority = overdue ? 0 : recheck || item.parallel ? 1 : hold ? 2 : gaps.length ? 3 : upcoming ? 4 : 5;
  return Object.assign(item, { due, priority, latest, hold, overdue, upcoming, gaps, recheck });
}

/** One replay per current decision, shared by the queue and dependency totals. */
export function portfolioSnapshot(records, asOf) {
  const now = Date.parse(asOf);
  if (!Number.isFinite(now)) throw new RangeError("Choose a valid portfolio review time.");
  const index = revisions(records, now);
  const history = [...index.values()];
  const actions = history.filter(item => item.state === "Current").map(item => actionFor(item, asOf, now));
  actions.sort((a, b) => a.priority - b.priority || a.due - b.due || a.record.body.id.localeCompare(b.record.body.id));
  return { asOf, index, history, actions };
}

export function searchHistory(history, query, filter) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return history.filter(({ state, record: { body } }) => {
    const { scenario, decision } = body;
    if (filter && filter !== state && filter !== decision.disposition) return false;
    const text = [body.id, body.parent, scenario.service, scenario.build, scenario.owner, scenario.environment,
      decision.dependency, decision.disposition, decision.reviewer, decision.next, state].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

// Maintain one physical line per action. Quoting alone does not stop a
// spreadsheet from interpreting strings starting with formula operators.
export function csvCell(value) {
  const text = String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ");
  const unsafe = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(text);
  return '"' + (unsafe ? "'" : "") + text.replaceAll('"', '""') + '"';
}

export function actionsCsv(actions, asOf) {
  const rows = [["Checked at", "Record ID", "Data", "Service", "Environment", "Build", "Owner", "Dependency",
    "Signed decision", "Replay status", "Recheck needed", "Evidence gaps", "Review timing", "Review at",
    "Next action", "Parallel revisions", "Replay reasons"]];
  for (const action of actions) {
    const { scenario, decision, id } = action.record.body;
    rows.push([asOf, id, scenario.synthetic ? "Exercise" : "Imported", scenario.service, scenario.environment,
      scenario.build, scenario.owner, decision.dependency, decision.disposition, action.latest.status,
      action.recheck ? "Yes" : "No", action.gaps.join(" / "),
      action.overdue ? "Overdue" : action.upcoming ? "Due within 24 hours" : "Scheduled",
      decision.reviewAt, decision.next, action.parallel ? "Yes" : "No", action.latest.reasons.join(" ")]);
  }
  return rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
