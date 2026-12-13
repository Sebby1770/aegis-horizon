import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsCsv, portfolioSnapshot, searchHistory } from "../src/portfolio-ops.js";
import { createScenario, withRehearsal } from "../src/release-model.js";
import { byDependency, readJournal, saveEnvelope, signReview } from "../src/review-records.js";

const time = hours => new Date(Date.parse("2026-12-06T00:00:00Z") + hours * 3600000).toISOString();
const scenario = (mode = "isolated") => createScenario(mode, time(0));
const decision = {
  disposition: "Hold", dependency: "Sessions", reviewer: "Release lead", reviewAt: time(48),
  rationale: "Pending tests", next: "Repeat rehearsal", stop: "Excess traffic", dissent: "Private notes"
};
const sign = (changes = {}, input = scenario(), hour = 0, parent = null) =>
  signReview(input, { ...decision, ...changes }, time(hour), parent?.body.id);

test("the queue uses verified entries and separates due dates from open decisions", async () => {
  const storage = { getItem(key) { return this[key] ?? null; }, setItem(key, value) { this[key] = value; } };
  const past = await sign({ reviewAt: time(1), disposition: "Defer" });
  const deadline = await sign({ reviewAt: time(25), disposition: "Approved" });
  const scheduled = await sign();
  const tampered = structuredClone(await sign());
  tampered.body.decision.next = "Changed after signing";
  for (const r of [past, deadline, scheduled, scheduled, tampered]) saveEnvelope(storage, r);
  const { records, rejected } = await readJournal(storage);
  assert.equal(rejected, 1);
  const { actions } = portfolioSnapshot(records, time(1));
  assert.deepEqual(actions.map(r => [r.record.body.id, r.hold, r.overdue, r.upcoming, r.gaps.length]), [
    [past.body.id, false, true, false, 0], [scheduled.body.id, true, false, false, 0],
    [deadline.body.id, false, false, true, 0]
  ]);
  assert.equal(actions[1].latest.status, "eligible");
  assert.throws(() => portfolioSnapshot(records, "unknown"), RangeError);
});

test("replays expired evidence without overwriting signed approvals or double counting a missing claim", async () => {
  const record = await sign({ disposition: "Approved" });
  const earlier = portfolioSnapshot([record], time(22)).actions[0];
  assert.equal(earlier.recheck, false);
  const [row] = portfolioSnapshot([record], time(23)).actions;
  assert.equal(row.recheck, true);
  assert.equal(row.hold, false);
  assert.deepEqual(row.gaps, ["Scope evidence expired", "Recovery evidence expired"]);
  assert.equal(record.body.assessment.status, "eligible");
  assert.equal(record.body.decision.disposition, "Approved");
  const missing = await sign({}, withRehearsal(scenario(), time(0), "missing"));
  const conflict = await sign({}, withRehearsal(scenario(), time(0), "conflict"));
  const snapshot = portfolioSnapshot([missing, conflict], time(2));
  assert.deepEqual(snapshot.actions.find(row => row.record === conflict).gaps, ["Recovery evidence conflict"]);
  assert.equal(byDependency([missing, conflict], time(2))[0].stale, 2);
});

test("policy expiry forces a recheck even with two current claims and a future deadline", async () => {
  const input = scenario();
  input.policy.expiresAt = time(1);
  const record = await sign({ disposition: "Eligible for owner review" }, input);
  const [row] = portfolioSnapshot([record], time(1)).actions;
  assert.deepEqual([row.recheck, row.hold, row.overdue, row.upcoming, row.gaps.length], [true, false, false, false, 0]);
  assert.match(row.latest.reasons.join(), /policy is outside/);
});

test("revision chains are order independent and future evaluations cannot retire an open hold", async () => {
  const first = await sign({}, scenario("shared"));
  const next = await sign({ disposition: "Approved" }, scenario(), 1, first);
  const last = await sign({ disposition: "Approved" }, scenario(), 2, next);
  const records = [last, first, next];
  assert.deepEqual(portfolioSnapshot(records, time(0)).actions.map(item => item.record), [first]);
  const snapshot = portfolioSnapshot(records, time(1));
  assert.deepEqual(snapshot.history.map(item => item.state), ["Future", "Superseded", "Current"]);
  assert.equal(snapshot.index.get(first.body.id).replacements[0], next);
  const [group] = byDependency(records, time(2));
  assert.deepEqual([group.total, group.holds, group.isolation.length], [1, 0, 0]);
  assert.equal(portfolioSnapshot(records, time(2)).actions[0].record, last);
});

test("unrelated records keep their holds and both branches of a fork remain visible", async () => {
  const first = await sign();
  const left = await sign({}, scenario(), 1, first);
  const right = await sign({}, scenario(), 2, first);
  const newer = await sign({}, scenario(), 3, right);
  const { actions } = portfolioSnapshot([first, left, right, newer], time(4));
  assert.equal(actions.length, 2);
  assert.ok(actions.every(row => row.parallel));
  const sameTime = await sign({}, scenario(), 0, first);
  const otherScope = await sign({}, { ...scenario(), service: "Search" }, 1, first);
  const otherKey = { ...left, publicKey: { ...left.publicKey, y: "different" } };
  for (const entry of [sameTime, otherScope, otherKey]) {
    const snapshot = portfolioSnapshot([first, entry], time(4));
    assert.equal(snapshot.index.get(entry.body.id).previous, null);
    assert.equal(snapshot.actions.length, 2);
  }
});

test("history combines multi-term search with revision state or signed disposition", async () => {
  const parent = await sign();
  const record = await sign({ disposition: "Approved" }, scenario(), 1, parent);
  const { history } = portfolioSnapshot([parent, record], time(1));
  assert.deepEqual(searchHistory(history, "  iDentity   SESSIONS 241 ", "Approved").map(r => r.record), [record]);
  assert.equal(searchHistory(history, parent.body.id, "Superseded")[0].record, parent);
  assert.equal(searchHistory(history, "pending", "Current").length, 0);
  assert.equal(searchHistory(history, "", "").length, 2);
});

test("CSV quotes text, neutralizes formula prefixes, preserves the clock and omits private fields", async () => {
  const input = { ...scenario(), owner: '\t=SUM(1,2)', build: '\u200B-7', service: '+Test, "Search"' };
  const record = await sign({ dependency: '\uFEFF@import', next: '\r\n＝1,"extra"\nline' }, input);
  const { actions, asOf } = portfolioSnapshot([record], time(1));
  const csv = actionsCsv(actions, asOf);
  assert.equal(csv.trimEnd().split("\n").length, 2);
  for (const value of ["' =SUM(1,2)", "'\u200B-7", "'+Test, \"\"Search\"\"", "'\uFEFF@import", "' ＝1,\"\"extra\"\" line", time(1)]) {
    assert.ok(csv.includes(value), value);
  }
  for (const value of [decision.dissent, decision.reviewer, decision.stop, decision.rationale, record.signature]) {
    assert.ok(!csv.includes(value));
  }
});
