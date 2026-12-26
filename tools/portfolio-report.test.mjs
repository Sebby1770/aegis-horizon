import test from "node:test";
import assert from "node:assert/strict";
import { createFleet, planFleet } from "../src/fleet-model.js";
import { withMode } from "../src/release-model.js";
import { portfolioReport } from "../src/portfolio-report.js";

const at = "2026-12-26T08:00:00.000Z";
const a = { days: 8, objective: "limits", locked: [] };
const b = { ...a, objective: "review" };
const report = (cases, named = false, shock = null) => portfolioReport(planFleet(cases, at, a), a, b, named, shock);

test("report compares the two actual strategies, proof status, shock and incident drill", () => {
  const html = report(createFleet(at));
  for (const value of ["328,000", "508,000", "180,000", "355,000", "175,000", "237,600", "468,600",
    "R01 crosses", "52,800", "59,050", "R01, R05 are eligible only in B", "Evidence gaps only"]) {
    assert.ok(html.includes(value), value);
  }
  assert.equal(html, report(createFleet(at)));
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /<(?:script|link|img|iframe|form)\b|https?:|url\(/i);
  assert.match(html, /Unsigned · Advisory only/);
});

test("names require explicit consent, are escaped as text and never expose private evidence", () => {
  const s = { ...createFleet(at)[0], service: "A <script>alert(1)</script>", owner: "Owner & <img src=x>",
    build: "special-build", environment: "private-region", synthetic: false, evidence: [] };
  const plain = report([s], "yes");
  const named = report([s], true);
  assert.match(plain, /Operational inputs/);
  assert.doesNotMatch(plain, /special-build|private-region|alert\(1\)|img src/);
  assert.match(named, /Owner &amp; &lt;img src=x&gt;/);
  assert.match(named, /A &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(named, /special-build/);
  for (const html of [plain, named]) assert.doesNotMatch(html, /<script|<img|Session service|sign-in aggregate|Release director/i);
});

test("custom work and locks recalculate a stale plan without publishing derived labels", () => {
  const fleet = createFleet(at);
  const plan = planFleet(fleet, at, a);
  plan.totals.after = 12345678;
  plan.rows[0].option = { id: "irrelevant", label: "LEAK" };
  const mix = { ...a, objective: "custom", actions: ["isolate", "current", "current", "current", "isolate", "current"] };
  const html = portfolioReport(plan, mix, { ...b, locked: [0] });
  assert.match(html, /118,000/);
  assert.match(html, /1 locked/);
  assert.doesNotMatch(html, /LEAK|12,345,678/);
  assert.throws(() => portfolioReport(plan, { ...mix, days: 7 }, b), /exceeds/);
});

test("honors custom stresses at exact basis point boundaries up to the model ceiling", () => {
  const fleet = createFleet(at);
  const point = traffic => report(fleet, false, { traffic, recovery: 0 });
  assert.match(point(1250), /No additional releases/);
  const html = point(1251);
  for (const part of ["Traffic +12.51%", "202,520", "45,004", "R01 crosses"]) assert.ok(html.includes(part));
  assert.match(point(30000), /Traffic \+300%/);
  for (const value of [-1, 1.5, "100", 30001]) assert.throws(() => point(value), RangeError);
  const max = [{ ...fleet[0], rpm: 1e9 }];
  assert.match(report(max), /exceed the model/);
  assert.throws(() => report(max, false, { traffic: 1, recovery: 0 }), RangeError);
});

test("does not count deferred cases in drills or suggest approval for a zero budget", () => {
  const [one] = createFleet(at);
  const deferred = report([withMode(one, "defer")]);
  assert.match(deferred, /All releases deferred/);
  assert.doesNotMatch(deferred, /NaN|Infinity|undefined|Optimized/);
  const blocked = report([{ ...one, policy: { ...one.policy, allocationPct: 0 } }]);
  assert.match(blocked, /Request a positive failure allocation/);
});
