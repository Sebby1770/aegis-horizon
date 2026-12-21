import test from "node:test";
import assert from "node:assert/strict";
import { createFleet, planFleet } from "../src/fleet-model.js";
import { evaluateScenario, withRehearsal } from "../src/release-model.js";
import { planWaves, waveCalendar } from "../src/launch-waves.js";

const now = "2026-12-21T23:30:00.000Z";
const plus = ms => new Date(Date.parse(now) + ms).toISOString();
const min = 60000;
const id = "0123456789abcdef".repeat(2);
const edge = to => ({ from: "Source", to, required: true, shared: false, fallbackPct: 0, source: "Test" });
const sample = createFleet(now)[1];
function independent(i, targets = [], service = "API " + i) {
  return withRehearsal({ ...sample, service, owner: "Team " + i, build: "v" + i,
    dependencies: targets.map(edge), policy: { ...sample.policy } }, now);
}
const scheduleIds = result => result.windows.map(w => w.entries.map(e => e.index));

test("schedules only eligible reviews, distinguishes the proposed plan and preserves inputs", () => {
  const fleet = createFleet(now);
  const original = structuredClone(fleet);
  const schedule = planWaves(fleet, now);
  assert.deepEqual(scheduleIds(schedule), [[1, 3], [4]]);
  assert.deepEqual(schedule.excluded.map(e => e.index), [0, 2, 5]);
  assert.equal(schedule.windows.at(-1).end, Date.parse(plus(75 * min)));
  const proposed = planFleet(fleet, now, { objective: "impact" }).rows.map(row => row.proposed);
  const next = planWaves(proposed, now);
  assert.equal(next.scheduled, proposed.filter(s => evaluateScenario(s, now).status === "eligible").length);
  assert.deepEqual(fleet, original);
  const deferred = withRehearsal({ ...sample, mode: "defer" }, now);
  assert.equal(planWaves([deferred], now).excluded[0].status, "defer");
});

test("separates common owners, service builds, active upstreams and the upstream service itself", () => {
  const first = independent(0, ["One", "Cart API"]);
  const owner = { ...independent(1), owner: " TｅaM   0\u200b " };
  const same = independent(2, [], first.service);
  const upstream = independent(3, ["Two", "cart api"]);
  const direct = independent(4, [], "Cart API");
  for (const other of [owner, same, upstream, direct]) {
    const plan = planWaves([first, other], now, { slots: 1 });
    assert.equal(plan.scheduled, 1);
    assert.equal(plan.available, 2);
    assert.equal(plan.needed, 2);
    assert.equal(plan.excluded[0].status, "capacity");
    assert.match(plan.excluded[0].reasons[0], /Same owner|Same service|Shared path/);
  }
  const isolated = withRehearsal({ ...upstream, mode: "isolated",
    dependencies: upstream.dependencies.map(e => ({ ...e, shared: true })) }, now);
  assert.equal(planWaves([first, isolated], now, { slots: 1 }).scheduled, 2);
});

test("uses the closing instant for expiring evidence, stale traffic and policy", () => {
  const first = independent(0);
  first.evidence[1].expiresAt = plus(45 * min);
  const expires = planWaves([first], now);
  assert.equal(expires.scheduled, 0);
  assert.match(expires.excluded[0].reasons[0], /Recovery evidence expires/);
  first.evidence.push({ ...first.evidence[1], id: "backup", expiresAt: plus(45 * min + 1) });
  assert.equal(planWaves([first], now).scheduled, 1);
  first.evidence.forEach(e => { e.expiresAt = plus(1500 * min); });
  assert.equal(planWaves([first], now, { delay: 1410 }).scheduled, 1);
  assert.equal(planWaves([first], now, { delay: 1411 }).scheduled, 0);
  first.policy.expiresAt = plus(45 * min);
  assert.match(planWaves([first], now).excluded[0].reasons[0], /Policy expires/);
  first.policy.expiresAt = plus(45 * min + 1);
  assert.equal(planWaves([first], now).scheduled, 1);
});

test("a conflicting observation inside a slot needs a fresh review even when both endpoints pass", () => {
  const s = independent(0);
  s.evidence.push({ ...s.evidence[1], id: "transient", reviewedAt: plus(20 * min), expiresAt: plus(30 * min), value: 20 });
  assert.equal(evaluateScenario(s, plus(15 * min)).status, "eligible");
  assert.equal(evaluateScenario(s, plus(20 * min)).status, "hold");
  assert.equal(evaluateScenario(s, plus(45 * min)).status, "eligible");
  assert.match(planWaves([s], now).excluded[0].reasons[0], /Future observation/);
});

test("earlier cutoffs take priority and the search avoids greedy under-allocation", () => {
  const first = independent(0);
  const second = independent(1);
  second.policy.expiresAt = plus(46 * min);
  assert.deepEqual(scheduleIds(planWaves([first, second], now, { parallel: 1 })), [[1], [0]]);
  const rows = [independent(0, ["a", "b"]), independent(1, ["a"]), independent(2, ["b"])];
  assert.deepEqual(scheduleIds(planWaves(rows, now, { slots: 1 })), [[1, 2]]);
  assert.deepEqual(scheduleIds(planWaves(rows, now, { slots: 2 })), [[1, 2], [0]]);
});

// Independent oracle. Assign each release to a slot or leave it out.
function enumerate(rows, maximum, capacity) {
  const groups = Array.from({ length: maximum }, () => []);
  let count = 0, used = 0;
  function search(index, n) {
    if (index === rows.length) {
      const length = groups.filter(slot => slot.length).length;
      if (n > count || (n === count && length < used)) [count, used] = [n, length];
      return;
    }
    const item = rows[index];
    search(index + 1, n);
    for (let slot = 0; slot < maximum; slot++) {
      if (groups[slot].length === capacity || slot >= item.deadline ||
          groups[slot].some(a => a.owner === item.owner || a.path === item.path)) continue;
      groups[slot].push(item);
      search(index + 1, n + 1);
      groups[slot].pop();
    }
  }
  search(0, 0);
  return [count, used];
}

test("matches exhaustive search across small conflict graphs, deadlines and capacities", () => {
  let seed = 8;
  const pick = n => ((seed = seed * 16807 % 2147483647) % n);
  for (let i = 0; i < 36; i++) {
    const cases = Array.from({ length: 6 }, () => ({ owner: "Team " + pick(5), path: "DB " + pick(5), deadline: pick(4) }));
    const fleet = cases.map(({ owner, path, deadline }, j) => {
      const s = independent(j, [path]);
      s.policy.expiresAt = plus((16 + 30 * deadline) * min);
      s.owner = owner;
      return s;
    });
    const parallel = 1 + pick(4), slots = 1 + pick(3);
    const result = planWaves(fleet, now, { parallel, slots });
    assert.deepEqual([result.scheduled, result.windows.length], enumerate(cases, slots, parallel));
    for (const { end, entries } of result.windows) {
      assert.ok(entries.length <= parallel);
      assert.equal(new Set(entries.map(e => e.scenario.owner)).size, entries.length);
      assert.equal(new Set(entries.map(e => e.upstreams[0])).size, entries.length);
      assert.ok(entries.every(e => evaluateScenario(e.scenario, new Date(end).toISOString()).status === "eligible"));
    }
  }
});

test("supports 12 releases, bounds controls and rejects malformed portfolios", () => {
  const releases = Array.from({ length: 12 }, (_, i) => independent(i));
  const result = planWaves(releases, plus(1), { parallel: 4, slots: 12 });
  assert.equal(result.start, Date.parse(plus(16 * min)));
  assert.equal(result.scheduled, 12);
  assert.equal(result.windows.length, 3);
  for (const options of [{ minutes: 4 }, { delay: 1441 }, { slots: 13 }, { parallel: 0 }, { delay: 0.5 }]) {
    assert.throws(() => planWaves(releases, now, options), RangeError);
  }
  assert.throws(() => planWaves([], now));
  assert.throws(() => planWaves([sample, sample], now));
  assert.throws(() => planWaves(releases, "2026-12-21"));
});

test("calendar labels are optional, folded at UTF-8 boundaries and unable to inject events", () => {
  const s = independent(0, [], "Orders,\\test;\r\nATTENDEE:x " + "🎉".repeat(42));
  const result = planWaves([s], now);
  const file = waveCalendar(result, now, id);
  assert.match(file, /STATUS:TENTATIVE\r\n/);
  assert.match(file, /DTSTART:20261221T234500Z\r\nDTEND:20261222T001500Z/);
  assert.match(file, /SUMMARY:\[Exercise\] Owner review #1/);
  assert.doesNotMatch(file, /Orders|Team 0|ATTENDEE|v0|fixture-/);
  const labeled = waveCalendar(result, now, id, true);
  assert.doesNotMatch(labeled, /\r\nATTENDEE/);
  assert.ok(labeled.split("\r\n").every(line => Buffer.byteLength(line) <= 75));
  assert.ok(labeled.replace(/\r\n /g, "").includes("Orders\\,\\\\test\\;  ATTENDEE:x " + "🎉".repeat(42)));
  assert.throws(() => waveCalendar(result, plus(16 * min), id));
  assert.throws(() => waveCalendar(result, now, id + "\n"));
  assert.throws(() => waveCalendar(planWaves([s], now, { delay: 1440 }), now, id));
});
