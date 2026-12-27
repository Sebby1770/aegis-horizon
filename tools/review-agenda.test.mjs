import test from "node:test";
import assert from "node:assert/strict";
import { createFleet, planFleet } from "../src/fleet-model.js";
import { withMode } from "../src/release-model.js";
import { reviewDecision, reviewDefaults } from "../src/review-window.js";
import { reviewAgenda } from "../src/review-agenda.js";

const at = "2026-12-27T08:00:00.000Z";
const settings = { days: 8, objective: "limits", locked: [] };
const defaults = { ...reviewDefaults(), locked: [] };

function samePlan(cases, options = {}, named = false, clock = at) {
  const plan = planFleet(cases, clock, { days: 0 });
  return reviewAgenda(plan, plan, { ...defaults, ...options }, named);
}

test("review agenda shows the modeled cost of scheduling five reviews across three slots", () => {
  const working = planFleet(createFleet(at), at, settings);
  const { candidate, options } = reviewDecision(working, settings, reviewDefaults());
  const snapshot = structuredClone({ working, candidate, options });
  const html = reviewAgenda(working, candidate, options);
  assert.deepEqual({ working, candidate, options }, snapshot);
  assert.equal(html, reviewAgenda(working, candidate, options));
  for (const part of ["5 of 6", "3 slots of 30 minutes", "08:15 – 09:45", "09:15 – 09:45", "21h 15m",
    "R01, R05", "355,000", "180,000", "2 more reviews", "175,000", "1 release outside the window",
    "Verify exposure and recovery", "Synthetic exercise", "Unsigned · Advisory only", "Names omitted"]) {
    assert.ok(html.includes(part), part);
  }
  assert.equal(html.match(/to spare/g)?.length, 5);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /<(?:script|link|img|iframe|form)\b|https?:|url\(|\b(?:src|href)=/i);
  assert.doesNotMatch(html, /Global Sign-in|Identity SRE|auth-241|production|fixture-|Ledger API/);
});

test("the agenda never copies conflict text or evidence and only reveals escaped names on explicit opt-in", () => {
  const source = createFleet(at);
  const cases = [source[1], source[3]].map(s => ({
    ...s, owner: "Private owner", dependencies: s.dependencies.map(d => ({ ...d, to: "Private target" }))
  }));
  const hidden = samePlan(cases, { slots: 1 }, "true");
  assert.match(hidden, /Owner conflict/);
  assert.doesNotMatch(hidden, /Private|Checkout API|Funds transfer|cart-085|production/);
  const named = samePlan(cases, { slots: 1 }, true);
  assert.match(named, /Private owner/);
  assert.match(named, /cart-085/);
  assert.doesNotMatch(named, /Private target|fixture-|facilitator|rehearsal-fixture.json|Service catalog|Release director/);

  const attack = { ...source[1], synthetic: false, evidence: [], owner: "Ops & <img>",
    service: "A\u202e</bdi><script>bad</script>", build: "private-build", environment: "private-env" };
  const plain = samePlan([attack]);
  const explicit = samePlan([attack], {}, true);
  assert.match(plain, /Operational inputs/);
  assert.doesNotMatch(plain, /private-|bad|Ops/);
  assert.match(explicit, /A&lt;\/bdi&gt;&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(explicit, /Ops &amp; &lt;img&gt;/);
  assert.doesNotMatch(explicit, /<script|<img|\u202e|rehearsal-fixture/);
});

test("a review must stay eligible through its end, even across midnight or by a single millisecond", () => {
  const clock = "2026-12-27T23:35:00.000Z";
  const release = createFleet(clock)[1];
  const expiring = value => ({ ...release, evidence: release.evidence.map(e => ({ ...e, expiresAt: value })) });
  const fits = samePlan([expiring("2026-12-28T00:20:00.001Z")], {}, false, clock);
  assert.match(fits, /23:50 – 2026-12-28 00:20/);
  assert.match(fits, /2026-12-28 00:20:00.001/);
  assert.match(fits, /&lt;1 min/);
  const expires = samePlan([expiring("2026-12-28T00:20:00.000Z")], {}, false, clock);
  assert.match(expires, /No reviews scheduled/);
  assert.match(expires, /Recheck required/);
  assert.match(expires, /Exposure evidence expires at 2026-12-28 00:20 UTC/);
  assert.doesNotMatch(expires, /to spare|Infinity|NaN/);
});

test("plan totals and labels are recomputed, and out-of-budget plans retain explicit warnings", () => {
  const source = createFleet(at);
  const a = planFleet(source, at, settings);
  const b = planFleet(source, at, { objective: "review" });
  b.totals.after = 12345678;
  b.daysUsed = 0;
  b.rows[0].option = { id: "isolate", label: "private annotation" };
  b.rows[0].proposed = { ...b.rows[0].proposed, service: "stale name" };
  const html = reviewAgenda(a, b, { ...defaults, days: 6, maxFailures: 180000 }, true);
  assert.doesNotMatch(html, /12,345,678|private annotation|stale name/);
  assert.match(html, /Portfolio ceiling of 180,000 modeled failures/);
  assert.match(html, /over budget · above ceiling/);
  assert.match(html, /355,000/);
  assert.match(html, /Isolate cohort/);
  assert.throws(() => reviewAgenda(a, b, { ...defaults, locked: [0] }), /unavailable/);
  assert.throws(() => reviewAgenda(a, b, { ...defaults, maxFailures: "<img>" }), RangeError);
  assert.throws(() => reviewAgenda(a, b, { ...defaults, days: "2" }), RangeError);
  assert.throws(() => reviewAgenda(a, planFleet(source.toReversed(), at), defaults), /same portfolio/);
  assert.throws(() => reviewAgenda(a, planFleet(source, "2026-12-27T08:00:01Z"), defaults), /evaluation time/);
});

test("held, deferred and locked releases remain visible without inventing reviews", () => {
  const source = createFleet(at);
  const blocked = samePlan([source[0], withMode(source[1], "defer")], { locked: [0], maxFailures: 0 });
  assert.match(blocked, /release limit exceeded · above ceiling/);
  assert.match(blocked, /Reduce modeled failures by at least 75,000/);
  assert.match(blocked, /Locked/);
  assert.match(blocked, /Deferred/);
  assert.match(blocked, /2 releases outside the window/);
  const deferred = samePlan([withMode(source[1], "defer")]);
  assert.match(deferred, /All releases deferred/);
  assert.doesNotMatch(deferred, /0 \/ 0|NaN|undefined|Infinity|to spare|release limit exceeded/);
});
