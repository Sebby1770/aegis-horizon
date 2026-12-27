import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createFleet, planFleet } from "../src/fleet-model.js";
import { readSession, sessionFile } from "../src/strategy.js";
import { affordable, latestDelay, reviewDecision, reviewDefaults, schedulePlan, validateReview } from "../src/review-window.js";

const at = "2026-12-26T00:00:00.000Z";
const settings = { days: 8, objective: "limits", locked: [] };
const a = planFleet(createFleet(at), at, settings);
const review = { ...reviewDefaults(12), maxFailures: 180000 };

test("the matrix prices all effort thresholds including slots above and below the current selection", () => {
  const { rowsBySlots, selected, config, working, next } = reviewDecision(a, settings, review);
  assert.equal(working, a);
  assert.equal(next, undefined);
  assert.equal(selected.schedule.scheduled, 5);
  assert.deepEqual(selected.issues, []);
  assert.deepEqual(config.actions, ["isolate", "current", "isolate", "current", "isolate", "current"]);
  assert.deepEqual(rowsBySlots.slice(1).map(rows => [7,8,9,10,11,12].map(days =>
    affordable(rows, days)?.count ?? null)), [
      [null,2,2,2,2,2], [null,3,3,4,4,4], [null,3,3,4,4,5], [null,3,3,4,4,5], [null,3,3,4,4,5]
    ]);
  assert.equal(reviewDecision(a, settings, { ...review, days: 9 }).next.days, 10);
  assert.equal(reviewDecision(a, settings, { ...review, days: 0 }).next.days, 8);
  assert.deepEqual(schedulePlan(a, { ...review, days: 0, maxFailures: 1 }).issues, ["over budget", "above ceiling"]);
});

test("the last viable start uses UTC minutes and expires at the exact close", () => {
  for (const seconds of [0, 1, 30]) {
    const time = new Date(Date.parse(at) + seconds * 1000).toISOString();
    const plan = planFleet(createFleet(time), time, settings);
    const { candidate, selected } = reviewDecision(plan, settings, review);
    const count = selected.schedule.scheduled;
    const delay = latestDelay(candidate, review, count);
    assert.equal(delay, 1289);
    assert.equal(schedulePlan(candidate, { ...review, delay }).schedule.scheduled, count);
    assert.equal(schedulePlan(candidate, { ...review, delay: delay + 1 }).schedule.scheduled, 4);
    assert.equal(latestDelay(candidate, review, 0), null);
  }
});

test("a saved review rechecks evidence and rejects extra booking or policy fields", async () => {
  const file = JSON.parse(await readFile(new URL("../examples/review-session.json", import.meta.url)));
  assert.deepEqual(readSession(file, at).review, review);
  const later = "2026-12-28T00:00:00Z";
  const restored = readSession(file, later);
  const stale = reviewDecision(planFleet(restored.scenarios, later, restored.settings), restored.settings, restored.review);
  assert.equal(stale.selected.schedule.scheduled, 0);
  assert.equal(stale.selected.schedule.windows.length, 0);
  for (const edit of [{ version: 3 }, { review: null }, { stress: null }, { goals: {} },
    { review: { ...review, approved: true } }, { review: { ...review, parallel: 0 } },
    { review: { ...review, delay: 1441 } }, { review: { ...review, maxFailures: 1.5 } }]) {
    assert.throws(() => readSession({ ...file, ...edit }, at));
  }
  for (const key of Object.keys(review)) {
    const incomplete = { ...review };
    delete incomplete[key];
    assert.throws(() => validateReview(incomplete));
  }
});

test("stress and review constraints persist independently without upgrading ordinary sessions", () => {
  const { config } = reviewDecision(a, settings, review);
  const stress = { traffic: 250, recovery: 90 }, goals = { eligible: 1, within: 5, impact: 180000 };
  assert.equal(sessionFile(a, settings, settings).version, 1);
  assert.equal(sessionFile(a, settings, config).version, 2);
  assert.equal(sessionFile(a, settings, config, stress, goals).version, 3);
  const session = sessionFile(a, settings, config, stress, goals, review);
  assert.equal(session.version, 4);
  const parsed = readSession(JSON.parse(JSON.stringify(session)), at);
  assert.deepEqual(parsed.review, review);
  assert.deepEqual(parsed.goals, goals);
  assert.deepEqual(parsed.stress, stress);
  assert.equal(Object.hasOwn(parsed, "schedule"), false);
});
