import test from "node:test";
import assert from "node:assert/strict";
import { createFleet } from "../src/fleet-model.js";
import { canaryTrace, inspectCanary, readCanary } from "../src/canary.js";

const at = "2026-12-24T08:00:00.000Z";
const release = createFleet(at)[0];
const sample = () => canaryTrace(release, at);
const replay = (trace, opts) => inspectCanary(trace, release, at, opts);

test("a 16-minute regression stops on the second breach and measures later failures without mutating evidence", () => {
  const before = structuredClone(release);
  const trace = sample();
  const run = replay(trace);
  assert.equal(run.frames.length, 16);
  assert.equal(run.frames[7].signal, "clear");
  assert.equal(run.frames[8].signal, "hold");
  assert.equal(run.frames[9].signal, "stop");
  assert.equal(run.stop.index, 9);
  assert.equal(run.stop.failed, 435);
  assert.equal(run.afterStop, 2639);
  assert.equal(run.frames.at(-1).failed, 3074);
  assert.equal(run.releaseStatus, "hold");
  assert.equal(replay(trace, { consecutive: 1 }).stop.index, 8);
  assert.equal(replay(trace, { consecutive: 3 }).stop.index, 10);
  assert.equal(replay(trace, { limitBps: 300 }).stop.index, 13);
  assert.deepEqual(release, before);
  assert.deepEqual(trace, sample());
});

test("the first stop stays latched after recovery or a fatal signal in a sparse minute", () => {
  const trace = canaryTrace(release, at, "healthy");
  assert.equal(replay(trace).stop, null);
  Object.assign(trace.buckets[3], { canaryRequests: 1, canaryFailures: 0, fatal: true });
  const run = replay(trace);
  assert.equal(run.stop.index, 3);
  assert.match(run.stop.triggers[0], /fatal/);
  assert.equal(run.frames[3].sampled, false);
  assert.ok(run.frames.slice(3).every(frame => frame.signal === "stop"));
  assert.equal(run.frames[15].triggers.length, 0);
});

test("sample floors break a run, missing groups block clear, and stale input cannot clear", () => {
  const trace = canaryTrace(release, at, "noisy");
  assert.equal(replay(trace).frames[15].signal, "hold");
  assert.equal(replay(trace).stop, null);
  Object.assign(trace.buckets[1], { canaryRequests: 0, canaryFailures: 0 });
  const missing = replay(trace);
  assert.equal(missing.frames[1].canary, null);
  assert.equal(missing.frames[1].delta, null);
  assert.ok(missing.frames.slice(1).every(frame => frame.signal === "hold"));
  const ok = canaryTrace(release, at, "healthy");
  assert.equal(inspectCanary(ok, release, "2026-12-24T08:03:00Z").stale, false);
  const old = inspectCanary(ok, release, "2026-12-24T08:03:00.001Z");
  assert.equal(old.stale, true);
  assert.ok(old.frames.every(frame => frame.signal === "hold"));
  const interrupted = sample();
  Object.assign(interrupted.buckets[9], { controlRequests: 499, controlFailures: 0 });
  assert.equal(replay(interrupted).stop.index, 11);
});

test("exact inclusive thresholds and emergency limits hold at the count boundaries", () => {
  const trace = canaryTrace(release, at, "healthy");
  const first = trace.buckets[0];
  Object.assign(first, { canaryRequests: 500, canaryFailures: 6, controlRequests: 500, controlFailures: 1 });
  assert.equal(replay(trace, { consecutive: 1 }).stop.index, 0);
  first.controlFailures = 2;
  assert.equal(replay(trace, { consecutive: 1 }).stop, null);
  Object.assign(first, { canaryRequests: 1_000_000_000, canaryFailures: 10_999_999,
    controlRequests: 1_000_000_000, controlFailures: 1_000_000 });
  const highLimit = { ...release, window: { ...release.window, requests: 1e12, spent: 0 } };
  assert.equal(inspectCanary(trace, highLimit, at, { consecutive: 1 }).stop, null);
  first.canaryFailures++;
  assert.equal(inspectCanary(trace, highLimit, at, { consecutive: 1 }).stop.index, 0);
  Object.assign(first, { canaryRequests: 500, canaryFailures: 25, controlRequests: 0, controlFailures: 0 });
  assert.match(replay(trace).stop.triggers[0], /reached 5%/);
  first.canaryRequests = 499;
  assert.equal(replay(trace).stop, null);
  Object.assign(first, { canaryRequests: 1e7, canaryFailures: 45000 });
  assert.match(replay(trace).stop.triggers[0], /release limit/);
  const exhausted = { ...release, window: { ...release.window, spent: release.window.requests } };
  assert.equal(inspectCanary(sample(), exhausted, at).stop.index, 0);
});

test("validated operational traces stay within release, rollout, policy and data scope", () => {
  const operational = { ...release, synthetic: false, evidence: [] };
  assert.throws(() => canaryTrace(operational, at), /synthetic/);
  assert.throws(() => inspectCanary(sample(), operational, at), /matching release/);
  const trace = { ...sample(), synthetic: false };
  assert.equal(inspectCanary(trace, operational, at).synthetic, false);
  for (const change of [{ service: "Other" }, { build: "new" }, { environment: "dev" }, { mode: "isolated" },
    { rolloutPct: 50 }, { policyVersion: "3" }, { kind: "report" }, { version: 0 }, { approved: true }]) {
    assert.throws(() => replay({ ...sample(), ...change }));
  }
});

test("rejects future, non-consecutive, oversized, empty and malformed traces", () => {
  for (const row of [{ canaryRequests: -1 }, { canaryFailures: 2001 }, { controlRequests: 1e9 + 1 },
    { controlFailures: 2.2 }, { controlRequests: 3 }, { canaryRequests: "10000" }, { end: at },
    { end: "2026-02-30T07:45:00Z" }, { end: "2026-12-24T09:00:00Z" }, { fatal: 0 }, { unknown: true }]) {
    const trace = sample();
    Object.assign(trace.buckets[0], row);
    assert.throws(() => replay(trace));
  }
  assert.throws(() => replay({ ...sample(), buckets: [] }));
  assert.throws(() => replay({ ...sample(), buckets: Array(121).fill(sample().buckets[0]) }));
  for (const opts of [{ limitBps: 0 }, { limitBps: 1.5 }, { consecutive: 4 }, { consecutive: -1 }]) {
    assert.throws(() => replay(sample(), opts));
  }
});

test("file reader rejects invalid UTF-8, duplicate properties and files over 256 KB", async () => {
  assert.deepEqual(await readCanary(new Blob([JSON.stringify(sample())])), sample());
  for (const contents of ['{"nested":{"x":1,"\\u0078":2}}', new Uint8Array([255]), "[]".repeat(150001)]) {
    await assert.rejects(readCanary(new Blob([contents])));
  }
});
