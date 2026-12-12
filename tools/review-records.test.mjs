import { test } from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createScenario, evaluateScenario, previewImport, withRehearsal } from "../src/release-model.js";
import { byDependency, createTrial, managedSummary, pilotStats, publicBrief, readJournal,
  replayReview, saveEnvelope, signReview, JOURNAL_PREFIX } from "../src/review-records.js";
import { canonicalJsonBytes, ensureDeviceKeys, sha256Hex, signPacket } from "../src/sign.js";

const time = "2026-12-06T00:00:00.000Z";
const later = "2026-12-06T01:00:00.000Z";
const due = "2026-12-07T00:00:00.000Z";
const decision = {
  dependency: "Sessions", disposition: "Hold", reviewer: "Reviewer 1", reviewAt: due,
  rationale: "Shared traffic", next: "Rehearse again", stop: "At limit", dissent: "Sensitive note"
};
const shared = () => createScenario("shared", time);
const sign = () => signReview(shared(), decision, time);
const values = {
  before: 50, after: 35, actual: 125000, corrections: 1, team: "Alpha", outcome: "Revised", followedUp: false
};

test("replays a frozen decision and excludes personal fields from the redacted packet", async () => {
  const original = shared();
  const record = await signReview(original, decision, time);
  original.rpm = 1;
  const replay = await replayReview(JSON.parse(JSON.stringify(record)));
  assert.match(replay.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(replay.envelope.body.assessment.impact, 120000);
  assert.equal(record.publicKey.d, undefined);
  const brief = JSON.stringify(publicBrief(record));
  for (const privateValue of [original.owner, original.service, original.build, decision.reviewer, decision.dissent,
    decision.rationale, record.publicKey.x, record.signature]) assert.ok(!brief.includes(privateValue));
  assert.equal(managedSummary(record).failedRequests, 120000);
  assert.equal(managedSummary(null), null);
});

test("refuses modified fields, extra envelope data, unsigned decisions and altered evaluation results", async () => {
  const record = await sign();
  for (const edit of [r => r.body.decision.stop = "No stop", r => r.signature = "", r => r.publicKey.d = "x",
    r => r.extra = "untrusted", r => r.body.assessment.version = "4", r => r.body.scenario.rpm++]) {
    const copy = structuredClone(record);
    edit(copy);
    await assert.rejects(replayReview(copy));
  }
  // An intact signature alone cannot validate incorrect arithmetic.
  const { body, alg, publicKey } = structuredClone(record);
  body.assessment.impact = 0;
  const signed = { body, alg, publicKey };
  const signature = await signPacket(canonicalJsonBytes(signed), (await ensureDeviceKeys()).privateKey);
  const digest = await sha256Hex(canonicalJsonBytes(body));
  await assert.rejects(replayReview({ ...signed, digest, signature }), /Replay failed/);
});

test("blocks premature approval, blank rationale and past due dates", async () => {
  for (const patch of [{ disposition: "Approved" }, { rationale: " " }, { reviewAt: time }]) {
    await assert.rejects(signReview(shared(), { ...decision, ...patch }, time));
  }
  const s = createScenario("isolated", time);
  await assert.rejects(signReview(withRehearsal(s, time, "expired"), { ...decision, disposition: "Approved" }, time));
});

test("journal quarantines corruption, deduplicates IDs and retains both signed revisions", async () => {
  const storage = {
    getItem(k) { return this[k] ?? null; },
    setItem(k, v) { this[k] = v; }
  };
  const first = await sign();
  const second = await signReview(createScenario("isolated", time), { ...decision, disposition: "Approved" }, later, first.body.id);
  for (const entry of [first, first, second]) saveEnvelope(storage, entry);
  assert.throws(() => saveEnvelope(storage, { ...first, digest: "bad" }));
  storage[JOURNAL_PREFIX + "bad"] = "{";
  const { records, rejected } = await readJournal(storage);
  assert.equal(records.length, 2);
  assert.equal(rejected, 1);
  const [g] = byDependency(records, due);
  assert.deepEqual([g.total, g.holds, g.stale, g.overdue], [1, 0, 1, 1]);
  const other = { ...second, publicKey: { ...second.publicKey, x: "another signer" } };
  assert.equal(byDependency([first, other], later)[0].total, 2);
});

test("compares measured outcomes to a conservative simple baseline and keeps misses visible", async () => {
  const trial = createTrial(await sign(), values);
  assert.equal(trial.naive, 15000);
  const record = await signReview(createScenario("isolated", time), { ...decision, disposition: "Approved" }, time);
  const other = createTrial(record, { ...values, team: "Beta", actual: 45001 });
  assert.equal(other.falseReassurance, true);
  const stats = pilotStats([trial, other]);
  assert.equal(stats.reduction, 30);
  assert.equal(stats.teams, 2);
  assert.equal(stats.errors, (5000 + 30001) / 2);
  assert.equal(stats.misses, 1);
  assert.equal(pilotStats([]), null);
  assert.throws(() => createTrial(record, { ...values, before: 0 }));
});

test("rejects conflicting synthetic flags and invalidates expressly withdrawn proof", () => {
  const s = createScenario("isolated", time);
  const operational = { ...s, synthetic: false, evidence: [] };
  const evidence = s.evidence.map(e => ({ ...e, synthetic: false, digest: "a".repeat(64) }));
  const pack = { kind: "rehearsal", service: s.service, version: 1, synthetic: true, evidence };
  assert.equal(previewImport(pack, time, operational).scenario, null);
  assert.equal(previewImport(pack, time, s).scenario, null);
  s.evidence.push({ ...s.evidence[0], id: "withdraw", disposition: "rejected", rationale: "Bad sample",
    supersedes: s.evidence[0].id, reviewedAt: time });
  assert.equal(evaluateScenario(s, time).status, "hold");
  assert.equal(evaluateScenario(createScenario("defer", time), time).options.length, 0);
});

test("the distributed fallback packet verifies, replays and shows the isolation trade-off", async () => {
  const packet = JSON.parse(await readFile(new URL("../examples/signed-review.json", import.meta.url), "utf8"));
  const { envelope, fingerprint } = await replayReview(packet);
  assert.equal(fingerprint, "4c91266ec99088cd4fd434b6d8a433cbe9394b001fee45abc1c71d8cd564a566");
  const [group] = byDependency([envelope], due);
  const [option] = group.isolation;
  assert.deepEqual([option.shared, option.isolated, option.limit, option.fits], [120000, 15000, 45000, true]);
});
