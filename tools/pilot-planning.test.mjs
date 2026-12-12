import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PLAN_DEFAULTS, operatingCase, scorePilot } from "../src/pilot-planning.js";

const plan = patch => operatingCase({ ...PLAN_DEFAULTS, ...patch });
const group = () => Array.from({ length: 5 }, () => ({
  seconds: 90, decision: true, uncertainty: true, reversal: true, misread: ""
}));

describe("pilot planning", () => {
  it("reconciles one year of time saved against build and pilot effort", () => {
    assert.deepEqual(plan({}), {
      buildHours: 408, pilotHours: 400, upfrontHours: 808, annualReviews: 96, annualHoursSaved: 48,
      firstYearBalance: -760, breakEvenReviews: 1616, breakEvenTeams: 34
    });
    assert.ok(plan({ teams: 33 }).firstYearBalance < 0);
    assert.ok(plan({ teams: 34 }).firstYearBalance > 0);
    assert.equal(plan({ maintenance: 8, teams: 34 }).firstYearBalance, 0);
    assert.equal(plan({ maintenance: 8 }).breakEvenTeams, 34);
    assert.equal(plan({ maintenance: 9 }).breakEvenTeams, 35);
  });

  it("keeps zero savings and no review volume distinct from zero effort", () => {
    assert.equal(plan({ minutes: 0 }).breakEvenReviews, null);
    assert.equal(plan({ reviews: 0 }).breakEvenTeams, null);
    assert.equal(plan({ reviews: 0 }).breakEvenReviews, 1616);
    assert.equal(plan({ weeks: 0, pilotWeeks: 0, minutes: 0 }).breakEvenTeams, 0);
    for (const patch of [{ staff: 1.77 }, { minutes: NaN }, { teams: -1 }, { maintenance: Infinity }, { weeklyHours: 0 }]) {
      assert.throws(() => plan(patch));
    }
  });

  it("requires five attempts, three criteria and a 90-second inclusive threshold", () => {
    const rows = group();
    rows[4].seconds = null;
    assert.equal(scorePilot(rows, ["yes", "pending"]).comprehension, "Pending");
    rows[4].seconds = 91;
    rows[4].misread = "   Release limit ";
    const r = scorePilot(rows, ["yes", "yes"]);
    assert.deepEqual(r, { completed: 5, passed: 4, comprehension: "Met", returnIntent: "Met",
      misreads: [{ reviewer: 5, label: "Release limit" }] });
    for (const criterion of ["decision", "uncertainty", "reversal"]) {
      rows[0][criterion] = false;
      assert.equal(scorePilot(rows, ["yes", "yes"]).comprehension, "Missed");
      rows[0][criterion] = true;
    }
  });

  it("collects both team decisions independently from reviewer performance", () => {
    assert.equal(scorePilot(group(), ["yes", "pending"]).returnIntent, "Pending");
    assert.equal(scorePilot(group(), ["no", "yes"]).returnIntent, "Missed");
    assert.throws(() => scorePilot(group(), ["yes"]));
    assert.throws(() => scorePilot(group().slice(1), ["yes", "yes"]));
    for (const patch of [{ seconds: 0 }, { seconds: 0.5 }, { uncertainty: "yes" }, { misread: "a".repeat(101) }]) {
      const rows = group();
      Object.assign(rows[1], patch);
      assert.throws(() => scorePilot(rows, ["yes", "yes"]));
    }
  });
});
