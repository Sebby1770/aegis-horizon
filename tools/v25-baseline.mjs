// Optional historical audit. Run with "node tools/v25-baseline.mjs" in a clone
// containing v2.5. The ordinary test suite works in shallow checkouts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const revision = "45b53a6291643c25fbc825cf3a753271dde917d4";
const read = file => execFileSync("git", ["show", revision + ":src/" + file], {
  cwd: new URL("../", import.meta.url), encoding: "utf8"
});
const dir = mkdtempSync(join(tmpdir(), "aegis-v25-"));
try {
  // Run the pinned scoring code and two original view functions in isolation.
  // Only the evidence renderer needs a small stand-in for its DOM targets.
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  for (const file of ["data.js", "score.js", "techniques.js", "portfolio.js", "sanitize.js"]) {
    writeFileSync(join(dir, file), read(file));
  }
  const app = read("app.js");
  const views = app.slice(app.indexOf("function renderEvidence()"), app.indexOf("function renderDashboard()"));
  writeFileSync(join(dir, "views.js"), `
    import { clamp, coverage as cover, pressureScore as pressure, evidenceReady as ready } from "./score.js";
    export function inspect(state, active, lens, profile, weights) {
      const args = [state, active, lens, profile, weights];
      const mission = () => active, horizon = () => profile, escapeHtml = value => value;
      const coverage = () => cover(...args), pressureScore = () => pressure(...args), evidenceReady = () => ready(...args);
      const els = { evidenceCount: {}, evidenceStatus: {}, evidenceList: {} };
      ${views}
      renderEvidence();
      return { chart: Math.round(futureSeries().at(-1)), evidence: els.evidenceStatus.textContent,
        attestationReady: /data-ready="true">\\s*<span>Ready<\\/span>\\s*<strong>Device attestation/.test(els.evidenceList.innerHTML) };
    }`);
  const load = file => import(pathToFileURL(join(dir, file)));
  const { missions, lenses, horizonProfiles, controlWeights } = await load("data.js");
  const { DEFAULT_CONTROLS, DEFAULT_PRESSURE } = await load("portfolio.js");
  const { integrityScore, continuityScore, recoveryWindow } = await load("score.js");
  const { inspect } = await load("views.js");
  const state = { mission: "caremesh", lens: "board", horizon: 90, pressure: DEFAULT_PRESSURE, controls: DEFAULT_CONTROLS };
  const args = s => [s, missions[s.mission], lenses[s.lens], horizonProfiles[s.horizon], controlWeights];
  const roles = Object.keys(lenses).map(lens => {
    const input = args({ ...state, lens });
    return [lenses[lens].label, integrityScore(...input), recoveryWindow(...input)];
  });
  assert.deepEqual(roles, [["Board", 71, 32], ["SOC", 69, 35], ["Trust", 68, 34]]);
  const forecast = [30, 90, 180].map(horizon => {
    const input = args({ ...state, horizon });
    return [horizon, continuityScore(...input), inspect(...input).chart];
  });
  assert.deepEqual(forecast, [[30, 96, 80], [90, 91, 93], [180, 85, 98]]);
  const { evidence, attestationReady } = inspect(...args(state));
  assert.deepEqual([DEFAULT_CONTROLS.attestation, evidence, attestationReady], [false, "3/4", true]);

  const keys = Object.keys(DEFAULT_CONTROLS);
  const combinations = Array.from({ length: 2 ** keys.length }, (_, mask) =>
    Object.fromEntries(keys.map((k, i) => [k, Boolean(mask & (1 << i))])));
  const all = combinations.pop();
  const levels = [0, 50, 100];
  let pairs = 0, worse = 0, ties = 0;
  for (const mission of Object.keys(missions)) for (const lens of Object.keys(lenses)) {
    for (const horizon of [30, 90, 180]) {
      for (const agent of levels) for (const supplier of levels) for (const data of levels) {
        const sample = controls => args({ mission, lens, horizon, pressure: { agent, supplier, data }, controls });
        const full = sample(all);
        const integrity = integrityScore(...full), continuity = continuityScore(...full);
        for (const choice of combinations) {
          const partial = sample(choice);
          const i = integrityScore(...partial), c = continuityScore(...partial);
          pairs++;
          if (integrity < i || continuity < c) worse++;
          if (integrity === i && continuity === c) ties++;
        }
      }
    }
  }
  assert.deepEqual([pairs, worse], [40095, 0]);
  console.log(JSON.stringify({ revision, roles, forecast, evidence, attestationEnabled: DEFAULT_CONTROLS.attestation,
    attestationReady, pairs, worse, ties }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
