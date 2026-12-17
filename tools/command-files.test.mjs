import test from "node:test";
import assert from "node:assert/strict";
import { createFleet, fleetFile, planFleet, validateFleet } from "../src/fleet-model.js";
import { allocationCsv, previewFiles } from "../src/command-files.js";

const time = "2026-12-17T01:00:00.000Z";
const file = (name, value) => new File([JSON.stringify(value)], name, { type: "application/json" });

test("valid files remain selectable alongside an invalid file, without admitting a partial bundle", async () => {
  const cases = createFleet(time);
  const malformed = fleetFile(cases.slice(3));
  malformed.scenarios[1].approval = true;
  const preview = await previewFiles([
    file("plan.json", cases[0]),
    file("other.json", fleetFile(cases.slice(1, 3))),
    file("invalid.json", malformed),
    new File(["{"], "syntax.json"),
    file("signed.json", { body: { schema: "aegis-horizon/review/1" } })
  ], time);
  assert.deepEqual(preview.entries.map(row => row.source), ["plan.json", "other.json", "other.json"]);
  assert.deepEqual(preview.entries.map(row => row.scenario), cases.slice(0, 3));
  assert.equal(preview.rejected.length, 3);
  assert.match(preview.rejected[0], /invalid.json.*approval/);
  assert.match(preview.rejected[1], /syntax.json.*JSON/);
  assert.match(preview.rejected[2], /signed.json.*Verify/);
  validateFleet(preview.entries.map(row => row.scenario), time);
});

test("batch limits apply before reading any files", async () => {
  let reads = 0;
  const fake = { name: "file.json", size: 1000001, async text() { reads++; return "{}"; } };
  for (const batch of [[], [fake, fake], Array(13).fill({ ...fake, size: 1 })]) {
    await assert.rejects(previewFiles(batch, time), /2 MB/);
  }
  assert.equal(reads, 0);
});

test("allocation CSV compares both plans, rechecks evidence, and quotes spreadsheet cells safely", () => {
  const cases = createFleet(time);
  cases[0].owner = ' \t=SUM("a", "b")\nSecond line';
  cases[0].policy.version = "\u200b+1";
  const plan = planFleet(cases, time);
  const csv = allocationCsv(plan, time);
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 7);
  assert.doesNotMatch(lines.join(""), /[\n\t\r]/);
  assert.ok(lines[1].includes('"\'  =SUM(""a"", ""b"") Second line"'));
  assert.ok(lines[1].includes('"\'\u200b+1"'));
  assert.match(lines[1], /"Faster recovery","2","4","8"/);
  assert.match(lines[1], /"120000","120000","45000","No","hold","current","current"/);
  assert.match(lines[1], /"40000","40000","45000","Yes","hold","current","mismatch"/);
  assert.match(lines[3], /"12000","12000","18000","Yes","eligible"/);
  const later = allocationCsv(plan, "2026-12-18T00:00:00.000Z");
  assert.match(later.split("\r\n")[3], /"12000","12000","18000","Yes","hold","expired","expired"/);
  assert.doesNotMatch(csv, /Exercise facilitator|fixture-recovery|rehearsal-fixture/);
});
