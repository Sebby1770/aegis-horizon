/**
 * Pure scoring and packet helpers. Each lens presents the same underlying exercise.
 *
 * Scoring functions take (state, mission, lens, horizon, controlWeights)
 * so Node tests can evaluate posture without the studio shell.
 */

import { evidenceLedger } from "./studio-evidence.js";
import { techniqueCoverage, techniquesForPolicy } from "./techniques.js";

// The previous Board baseline now applies to every view. Revisions to these
// assumptions belong to a versioned model, independent of audience selection.
export const STUDIO_MODEL = "studio-3.0";
const integrityBaseline = 2;
const governanceBaseline = 6;
const coordinationBaseline = 8;

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function pressureScore(state, _mission, _lens, _horizon, _controlWeights) {
  return Math.round((state.pressure.agent + state.pressure.supplier + state.pressure.data) / 3);
}

export function coverage(state, _mission, _lens, _horizon, controlWeights) {
  const enabled = Object.entries(state.controls).reduce((total, [key, enabledFlag]) => {
    return total + (enabledFlag ? controlWeights[key] : 0);
  }, 0);
  const total = Object.values(controlWeights).reduce((sum, value) => sum + value, 0);
  return Math.round((enabled / total) * 100);
}

export function integrityScore(state, mission, lens, horizon, controlWeights) {
  const pressurePenalty =
    state.pressure.agent * 0.15 + state.pressure.supplier * 0.12 + state.pressure.data * 0.11;
  const safeguardLift = coverage(state, mission, lens, horizon, controlWeights) * 0.28;
  const recoveryLift = state.controls.recovery ? 4 : -4;
  const attestationLift = state.controls.attestation ? 4 : -3;
  return clamp(
    Math.round(
      mission.baseIntegrity +
        safeguardLift -
        pressurePenalty -
        horizon.drift +
        integrityBaseline +
        recoveryLift +
        attestationLift
    ),
    12,
    98
  );
}

export function continuityScore(state, mission, lens, horizon, controlWeights) {
  const recoveryLift = state.controls.recovery ? 10 : -8;
  const privacyLift = state.controls.privacy ? 3 : -4;
  return clamp(
    Math.round(
      mission.continuity +
        coverage(state, mission, lens, horizon, controlWeights) * 0.16 -
        pressureScore(state, mission, lens, horizon, controlWeights) * 0.13 -
        horizon.drift +
        recoveryLift +
        privacyLift
    ),
    8,
    98
  );
}

export function decisionLoad(state, mission, lens, horizon, controlWeights) {
  const horizonLoad = state.horizon === 180 ? 10 : state.horizon === 30 ? -2 : 4;
  return clamp(
    Math.round(
      coordinationBaseline +
        pressureScore(state, mission, lens, horizon, controlWeights) * 0.34 +
        mission.nodes.length +
        horizonLoad -
        coverage(state, mission, lens, horizon, controlWeights) * 0.09
    ),
    4,
    72
  );
}

export function evidenceReady(state, mission) {
  return evidenceLedger(state, mission).filter(item => item.status === "Current").length;
}

export function signalScore(state, mission, lens, horizon, controlWeights) {
  return clamp(
    mission.signal +
      Math.round((coverage(state, mission, lens, horizon, controlWeights) - 70) / 5) -
      Math.round((pressureScore(state, mission, lens, horizon, controlWeights) - 50) / 8),
    42,
    99
  );
}

export function recoveryWindow(state, mission, lens, horizon, controlWeights) {
  const lastStep = mission.timeline.at(-1)?.[0] ?? "30m";
  const baseline = Number.parseInt(lastStep, 10) || 30;
  const delay = Math.max(0, Math.round((decisionLoad(state, mission, lens, horizon, controlWeights) - 24) / 3));
  return clamp(baseline + delay - (state.controls.recovery ? 5 : 0), 12, 96);
}

export function decisionHeadline(score, _state, _mission, _lens, _horizon, _controlWeights) {
  if (score >= 82) return "Resilient by design";
  if (score >= 66) return "Continuity-first posture";
  if (score >= 48) return "Decision friction building";
  return "Policy debt is visible";
}

export function decisionSummary(score, _state, mission, lens, horizon, _controlWeights) {
  if (score >= 82) {
    return `${mission.crownJewel} has a strong modeled posture. Review each evidence item before using the ${lens.caption.toLowerCase()}.`;
  }
  if (score >= 66) {
    return `${mission.crownJewel} is defensible, but the next rehearsal should reduce authority and supplier ambiguity.`;
  }
  if (score >= 48) {
    return `${mission.crownJewel} needs clearer approval paths before the ${horizon.label} horizon arrives.`;
  }
  return `${mission.crownJewel} should not absorb more autonomy until missing safeguards are restored.`;
}

/**
 * Lowest-weight twin node. Ties keep the first node in the array.
 * @returns {{ id: string, label: string, weight: number } | null}
 */
export function weakestNode(mission) {
  const nodes = mission?.nodes ?? [];
  if (!nodes.length) return null;

  let weakest = nodes[0];
  for (let i = 1; i < nodes.length; i += 1) {
    if (nodes[i].weight < weakest.weight) weakest = nodes[i];
  }

  return { id: weakest.id, label: weakest.label, weight: weakest.weight };
}

/**
 * Highest-weight twin node. Ties keep the first node in the array.
 * @returns {{ id: string, label: string, weight: number } | null}
 */
export function hottestNode(mission) {
  const nodes = mission?.nodes ?? [];
  if (!nodes.length) return null;

  let hottest = nodes[0];
  for (let i = 1; i < nodes.length; i += 1) {
    if (nodes[i].weight > hottest.weight) hottest = nodes[i];
  }

  return { id: hottest.id, label: hottest.label, weight: hottest.weight };
}

/**
 * Compact operator watch list: weakest node, hottest node, then isolated nodes.
 * Capped at six rows. Pure; no DOM.
 */
export function watchItems(mission) {
  const items = [];
  const weak = weakestNode(mission);
  const hot = hottestNode(mission);
  if (weak) items.push({ kind: "weakest", id: weak.id, label: weak.label });
  if (hot && hot.id !== weak?.id) items.push({ kind: "hottest", id: hot.id, label: hot.label });
  for (const node of isolatedNodes(mission)) {
    if (items.some((item) => item.id === node.id)) continue;
    items.push({ kind: "isolated", id: node.id, label: node.label });
    if (items.length >= 6) break;
  }
  return items;
}

/**
 * Integrity and continuity at 30 / 90 / 180 without mutating the selected horizon.
 * Missing keys in horizonsMap are skipped.
 * @returns {Array<{ days: number, integrity: number, continuity: number, label: string }>}
 */
export function horizonStrip(state, mission, lens, horizonsMap, controlWeights) {
  const rows = [];
  for (const days of [30, 90, 180]) {
    const horizon = horizonsMap?.[days];
    if (!horizon) continue;
    rows.push({
      days,
      integrity: integrityScore(state, mission, lens, horizon, controlWeights),
      continuity: continuityScore(state, mission, lens, horizon, controlWeights),
      label: horizon.label
    });
  }
  return rows;
}

/**
 * Nodes linked (undirected) to the first type==="crown" node.
 * @returns {{ crown: { id: string, label: string } | null, neighbors: Array<{ id: string, label: string }> }}
 */
export function crownNeighbors(mission) {
  const nodes = mission?.nodes ?? [];
  const links = mission?.links ?? [];
  const crown = nodes.find((node) => node.type === "crown") ?? null;
  if (!crown) {
    return { crown: null, neighbors: [] };
  }

  const seen = new Set();
  const neighbors = [];
  for (const link of links) {
    const a = link?.[0];
    const b = link?.[1];
    let other = null;
    if (a === crown.id) other = b;
    else if (b === crown.id) other = a;
    if (!other || other === crown.id || seen.has(other)) continue;
    const node = nodes.find((entry) => entry.id === other);
    if (!node) continue;
    seen.add(other);
    neighbors.push({ id: node.id, label: node.label });
  }

  return { crown: { id: crown.id, label: crown.label }, neighbors };
}

/**
 * One-line board sentence. Omits the watch clause when weakest is missing.
 */
export function boardBlurb(score, mission, weakest) {
  const jewel = mission?.crownJewel ?? "";
  if (weakest?.label) {
    return `${jewel} at integrity ${score}; watch ${weakest.label}.`;
  }
  return `${jewel} at integrity ${score}.`;
}

/**
 * Integrity at 30d minus integrity at 180d. Null if either horizon is missing.
 * @returns {{ at30: number, at180: number, drop: number } | null}
 */
export function horizonDrop(state, mission, lens, horizonsMap, controlWeights) {
  const h30 = horizonsMap?.[30];
  const h180 = horizonsMap?.[180];
  if (!h30 || !h180) return null;
  const at30 = integrityScore(state, mission, lens, h30, controlWeights);
  const at180 = integrityScore(state, mission, lens, h180, controlWeights);
  return { at30, at180, drop: at30 - at180 };
}

/**
 * Control flip with the largest Δ integrity. Ties keep first key order from `controlDeltas`.
 * Null when there are no safeguard keys.
 */
export function bestFlip(state, mission, lens, horizon, controlWeights) {
  const { flips } = controlDeltas(state, mission, lens, horizon, controlWeights);
  if (!flips.length) return null;
  let best = flips[0];
  for (let i = 1; i < flips.length; i += 1) {
    if (flips[i].dIntegrity > best.dIntegrity) best = flips[i];
  }
  return best;
}

/**
 * Control flip with the smallest Δ integrity. Ties keep first key order from `controlDeltas`.
 * Null when there are no safeguard keys.
 */
export function worstFlip(state, mission, lens, horizon, controlWeights) {
  const { flips } = controlDeltas(state, mission, lens, horizon, controlWeights);
  if (!flips.length) return null;
  let worst = flips[0];
  for (let i = 1; i < flips.length; i += 1) {
    if (flips[i].dIntegrity < worst.dIntegrity) worst = flips[i];
  }
  return worst;
}

/**
 * Continuity at 30d minus continuity at 180d. Null if either horizon is missing.
 * @returns {{ at30: number, at180: number, drop: number } | null}
 */
export function continuityDrop(state, mission, lens, horizonsMap, controlWeights) {
  const h30 = horizonsMap?.[30];
  const h180 = horizonsMap?.[180];
  if (!h30 || !h180) return null;
  const at30 = continuityScore(state, mission, lens, h30, controlWeights);
  const at180 = continuityScore(state, mission, lens, h180, controlWeights);
  return { at30, at180, drop: at30 - at180 };
}

const PRESSURE_ORDER = ["agent", "supplier", "data"];

/**
 * Highest pressure axis. Ties keep agent, then supplier, then data.
 * @returns {{ key: string, value: number }}
 */
export function dominantPressure(state) {
  const pressure = state?.pressure ?? {};
  let key = PRESSURE_ORDER[0];
  let value = Number(pressure[key]) || 0;
  for (let i = 1; i < PRESSURE_ORDER.length; i += 1) {
    const nextKey = PRESSURE_ORDER[i];
    const nextValue = Number(pressure[nextKey]) || 0;
    if (nextValue > value) {
      key = nextKey;
      value = nextValue;
    }
  }
  return { key, value };
}

/**
 * Undirected degree per node. Self-loops do not increment. Unknown link ends are ignored.
 * @returns {Array<{ id: string, label: string, degree: number }>}
 */
export function nodeDegrees(mission) {
  const nodes = mission?.nodes ?? [];
  const links = mission?.links ?? [];
  const degrees = new Map();
  for (const node of nodes) {
    degrees.set(node.id, 0);
  }
  for (const link of links) {
    const a = link?.[0];
    const b = link?.[1];
    if (!a || !b || a === b) continue;
    if (degrees.has(a)) degrees.set(a, degrees.get(a) + 1);
    if (degrees.has(b)) degrees.set(b, degrees.get(b) + 1);
  }
  return nodes.map((node) => ({ id: node.id, label: node.label, degree: degrees.get(node.id) ?? 0 }));
}

/**
 * Nodes with degree 0, in catalog order.
 */
export function isolatedNodes(mission) {
  return nodeDegrees(mission).filter((node) => node.degree === 0);
}

/**
 * Up to three defensive posture lines from the passed integrity score and current safeguards.
 * @returns {string[]}
 */
export function postureAdvice(score, state) {
  const advice = [];
  if (!state?.controls?.approvals) {
    advice.push("Restore named-owner approvals");
  }
  if (!state?.controls?.recovery) {
    advice.push("Stand up an offline recovery owner");
  }
  if (score < 55) {
    advice.push("Pause new autonomy until safeguards return");
  }
  return advice.slice(0, 3);
}

/**
 * Build policy rules with defensive technique tags.
 * @returns {Array<{ rule: string, techniques: string[], source: "generated"|"mission" }>}
 */
export function buildPolicyRows(score, state, mission, _lens, _horizon, _controlWeights) {
  const generated = [];

  if (!state.controls.approvals) {
    generated.push(`IF ${mission.crownJewel} changes THEN require named owner approval before action.`);
  }
  if (!state.controls.recovery) {
    generated.push("IF continuity confidence drops THEN activate an offline recovery owner before automation proceeds.");
  }
  if (!state.controls.attestation) {
    generated.push("IF a system writes to a crown-jewel path THEN attach signed evidence to the decision record.");
  }
  if (!state.controls.privacy) {
    generated.push("IF people or sensitive context appears THEN enforce a privacy boundary before publishing.");
  }
  if (state.pressure.agent > 64) {
    generated.push("IF agent authority rises above threshold THEN convert high-impact actions to draft-only mode.");
  }
  if (state.pressure.supplier > 64) {
    generated.push("IF supplier coupling rises THEN require provenance before system-to-system trust.");
  }
  if (score < 55) {
    generated.push("IF integrity is tense THEN pause new autonomy until safeguards are restored.");
  }

  const rows = [];

  generated.forEach((rule) => {
    rows.push({
      rule,
      techniques: techniquesForPolicy(rule, state.mission),
      source: "generated"
    });
  });

  mission.policies.forEach((rule, index) => {
    rows.push({
      rule,
      techniques: techniquesForPolicy(rule, state.mission, index),
      source: "mission"
    });
  });

  return rows.slice(0, 5);
}

export function csvEscape(value) {
  const text = String(value ?? "");
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Serialize [section, item] records. Header is included by the caller.
 * @param {Array<[string, string]>} records
 */
export function serializeCsv(records) {
  return `${records.map((row) => row.map(csvEscape).join(",")).join("\n")}\n`;
}

/**
 * Packet CSV rows in deterministic section order: policies, techniques, timeline, evidence.
 * No secrets, digests, profiles, or pressure internals.
 * @returns {Array<[string, string]>}
 */
export function buildPacketCsvRecords(score, state, mission, lens, horizon, controlWeights) {
  const rows = buildPolicyRows(score, state, mission, lens, horizon, controlWeights);
  const records = [["section", "item"]];

  rows.forEach((row) => {
    records.push(["policies", row.rule]);
  });

  techniqueCoverage(rows).forEach((technique) => {
    records.push(["techniques", technique.label]);
  });

  mission.timeline.forEach(([time, action]) => {
    records.push(["timeline", `${time} ${action}`]);
  });

  evidenceLedger(state, mission).forEach(({ claim, status }) => {
    records.push(["evidence", `${claim} (${status})`]);
  });

  return records;
}

export function buildPacketCsv(score, state, mission, lens, horizon, controlWeights) {
  return serializeCsv(buildPacketCsvRecords(score, state, mission, lens, horizon, controlWeights));
}

const PRESSURE_KEYS = new Set(["agent", "supplier", "data"]);

function cloneTwinState(state) {
  return {
    ...state,
    pressure: { ...(state.pressure ?? {}) },
    controls: { ...(state.controls ?? {}) }
  };
}

/**
 * Sample integrity/continuity while sweeping one pressure axis from 0 to 100 inclusive.
 * Does not mutate the caller's state.
 * @returns {Array<{ pressure: number, integrity: number, continuity: number }>}
 */
export function pressureSweep(state, mission, lens, horizon, controlWeights, options = {}) {
  const key = PRESSURE_KEYS.has(options.key) ? options.key : "agent";
  const requested = Number(options.steps);
  const steps = Number.isFinite(requested) && requested >= 2 ? Math.round(requested) : 9;
  const cloned = cloneTwinState(state);
  const samples = [];

  for (let i = 0; i < steps; i += 1) {
    const pressure = (i / (steps - 1)) * 100;
    cloned.pressure[key] = pressure;
    samples.push({
      pressure,
      integrity: integrityScore(cloned, mission, lens, horizon, controlWeights),
      continuity: continuityScore(cloned, mission, lens, horizon, controlWeights)
    });
  }

  return samples;
}

/**
 * Score each safeguard flipped one at a time. Does not mutate the caller's state.
 * @returns {{
 *   currentIntegrity: number,
 *   currentContinuity: number,
 *   flips: Array<{ key: string, wouldBe: boolean, integrity: number, continuity: number, dIntegrity: number, dContinuity: number }>
 * }}
 */
export function controlDeltas(state, mission, lens, horizon, controlWeights) {
  const currentIntegrity = integrityScore(state, mission, lens, horizon, controlWeights);
  const currentContinuity = continuityScore(state, mission, lens, horizon, controlWeights);
  const flips = Object.keys(state.controls ?? {}).map((key) => {
    const cloned = cloneTwinState(state);
    const wouldBe = !cloned.controls[key];
    cloned.controls[key] = wouldBe;
    const integrity = integrityScore(cloned, mission, lens, horizon, controlWeights);
    const continuity = continuityScore(cloned, mission, lens, horizon, controlWeights);
    return {
      key,
      wouldBe,
      integrity,
      continuity,
      dIntegrity: integrity - currentIntegrity,
      dContinuity: continuity - currentContinuity
    };
  });

  return { currentIntegrity, currentContinuity, flips };
}

/**
 * Score two catalog missions with the same pressure and safeguards.
 * @returns {{ a: { id: string, integrity: number, continuity: number, coverage: number }, b: { id: string, integrity: number, continuity: number, coverage: number } }}
 */
export function compareMissions(state, missions, lens, horizon, controlWeights, idA, idB) {
  const side = (id) => {
    const entry = missions[id];
    return {
      id,
      integrity: integrityScore(state, entry, lens, horizon, controlWeights),
      continuity: continuityScore(state, entry, lens, horizon, controlWeights),
      coverage: coverage(state, entry, lens, horizon, controlWeights)
    };
  };

  return { a: side(idA), b: side(idB) };
}

/**
 * Small defensive packet as markdown. No secrets, profiles, or digests.
 */
export function packetMarkdown(score, state, mission, lens, horizon, controlWeights) {
  const continuity = continuityScore(state, mission, lens, horizon, controlWeights);
  const rows = buildPolicyRows(score, state, mission, lens, horizon, controlWeights);
  const policies = rows.map((row) => `- ${row.rule}`).join("\n");
  const timeline = mission.timeline.map(([time, action]) => `- ${time} ${action}`).join("\n");
  const evidence = evidenceLedger(state, mission).map(({ claim, status }) => `- ${claim} (${status})`).join("\n");
  const csf = csfFunctions(state, mission, lens, horizon, controlWeights);
  const index = resilienceIndex(state, mission, lens, horizon, controlWeights);
  const playbook = playbookBeats(state, mission, lens, horizon, controlWeights);
  const csfLines = CSF_KEYS.map((key) => `- ${CSF_LABELS[key]}: ${csf[key]}`).join("\n");
  const playbookLines = playbook.map((beat) => `- ${beat.stage}: ${beat.action}`).join("\n");

  return [
    `# ${mission.title}`,
    "",
    `Crown jewel: ${mission.crownJewel}`,
    "",
    `Integrity: ${score}`,
    `Continuity: ${continuity}`,
    `Resilience index: ${index}`,
    "",
    "## Policies",
    policies,
    "",
    "## Timeline",
    timeline,
    "",
    "## Evidence",
    evidence,
    "",
    "## NIST CSF 2.0 exercise scores",
    csfLines,
    "",
    "## Continuity playbook",
    playbookLines,
    "",
    continuityFaultMarkdown(mission)
  ].join("\n");
}

/**
 * Undirected trust graph. Self-loops and unknown endpoints are ignored.
 * Duplicate edges collapse. Neighbor order follows the catalog.
 */
function graphOf(mission) {
  const rawNodes = Array.isArray(mission?.nodes) ? mission.nodes : [];
  const nodes = [];
  const seen = new Set();
  for (const node of rawNodes) {
    if (!node || !node.id || seen.has(node.id)) continue;
    seen.add(node.id);
    nodes.push(node);
  }
  const order = new Map(nodes.map((node, index) => [node.id, index]));
  const adj = new Map(nodes.map((node) => [node.id, []]));
  const linked = new Set();
  for (const link of mission?.links ?? []) {
    const a = link?.[0];
    const b = link?.[1];
    if (!a || !b || a === b || !adj.has(a) || !adj.has(b)) continue;
    const key = order.get(a) < order.get(b) ? `${a}\0${b}` : `${b}\0${a}`;
    if (linked.has(key)) continue;
    linked.add(key);
    adj.get(a).push(b);
    adj.get(b).push(a);
  }
  for (const list of adj.values()) {
    list.sort((left, right) => order.get(left) - order.get(right));
  }
  return { nodes, adj };
}

function crownNode(nodes) {
  return nodes.find((node) => node.type === "crown") ?? null;
}

function bfs(adj, startId, skipId) {
  const dist = new Map();
  if (!startId || startId === skipId || !adj.has(startId)) return dist;
  const queue = [startId];
  dist.set(startId, 0);
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    for (const next of adj.get(current) ?? []) {
      if (next === skipId || dist.has(next)) continue;
      dist.set(next, dist.get(current) + 1);
      queue.push(next);
    }
  }
  return dist;
}

/**
 * Nodes whose removal increases the number of connected pieces.
 * Isolated nodes are not single points of failure. Catalog order.
 * @returns {Array<{ id: string, label: string, crown: boolean }>}
 */
export function articulationPoints(mission) {
  const { nodes, adj } = graphOf(mission);
  const disc = new Map();
  const low = new Map();
  const parent = new Map();
  const points = new Set();
  let time = 0;

  function visit(nodeId) {
    disc.set(nodeId, time);
    low.set(nodeId, time);
    time += 1;
    let children = 0;
    for (const next of adj.get(nodeId) ?? []) {
      if (!disc.has(next)) {
        children += 1;
        parent.set(next, nodeId);
        visit(next);
        low.set(nodeId, Math.min(low.get(nodeId), low.get(next)));
        const isRoot = !parent.has(nodeId);
        if (isRoot && children > 1) points.add(nodeId);
        if (!isRoot && low.get(next) >= disc.get(nodeId)) points.add(nodeId);
      } else if (next !== parent.get(nodeId)) {
        low.set(nodeId, Math.min(low.get(nodeId), disc.get(next)));
      }
    }
  }

  for (const node of nodes) {
    if (!disc.has(node.id)) visit(node.id);
  }
  return nodes
    .filter((node) => points.has(node.id))
    .map((node) => ({ id: node.id, label: node.label, crown: node.type === "crown" }));
}

/**
 * Hop distance from the crown jewel. Nodes with no path are stranded.
 * @returns {{ crown: {id: string, label: string}|null, hops: Array<{id: string, label: string, hops: number}>, stranded: Array<{id: string, label: string}>, farthest: {id: string, label: string, hops: number}|null, maxHops: number|null }}
 */
export function crownReach(mission) {
  const { nodes, adj } = graphOf(mission);
  const crown = crownNode(nodes);
  if (!crown) {
    return { crown: null, hops: [], stranded: [], farthest: null, maxHops: null };
  }
  const dist = bfs(adj, crown.id);
  const hops = [];
  const stranded = [];
  for (const node of nodes) {
    if (node.id === crown.id) continue;
    if (!dist.has(node.id)) stranded.push({ id: node.id, label: node.label });
    else hops.push({ id: node.id, label: node.label, hops: dist.get(node.id) });
  }
  let farthest = null;
  for (const row of hops) {
    if (!farthest || row.hops > farthest.hops) farthest = row;
  }
  return {
    crown: { id: crown.id, label: crown.label },
    hops,
    stranded,
    farthest,
    maxHops: farthest ? farthest.hops : 0
  };
}

/**
 * Assets that lose a path to the crown jewel if `nodeId` is removed.
 * Removing the crown itself strands every other asset.
 */
export function blastRadius(mission, nodeId) {
  const { nodes, adj } = graphOf(mission);
  const crown = crownNode(nodes);
  const removed = nodes.find((node) => node.id === nodeId) ?? null;
  const crownRef = crown ? { id: crown.id, label: crown.label } : null;
  if (!removed) {
    return { removed: null, crown: crownRef, disconnected: [], reachable: 0, unknown: true };
  }
  const removedRef = { id: removed.id, label: removed.label, crown: removed.type === "crown" };
  if (!crown) {
    return {
      removed: removedRef,
      crown: null,
      disconnected: [],
      reachable: Math.max(0, nodes.length - 1),
      unknown: false
    };
  }
  if (removed.id === crown.id) {
    return {
      removed: removedRef,
      crown: crownRef,
      disconnected: nodes.filter((node) => node.id !== crown.id).map((node) => ({ id: node.id, label: node.label })),
      reachable: 0,
      unknown: false
    };
  }
  const dist = bfs(adj, crown.id, removed.id);
  const disconnected = [];
  let reachable = 0;
  for (const node of nodes) {
    if (node.id === removed.id || node.id === crown.id) continue;
    if (dist.has(node.id)) reachable += 1;
    else disconnected.push({ id: node.id, label: node.label });
  }
  return { removed: removedRef, crown: crownRef, disconnected, reachable, unknown: false };
}

/**
 * Defensive continuity faults for the live mission graph.
 * Single points of failure, assets stranded from the crown, recovery hops,
 * and the blast radius of the first non-crown articulation point.
 */
export function faultSummary(mission) {
  const articulation = articulationPoints(mission);
  const reach = crownReach(mission);
  const focus = articulation.find((point) => !point.crown) || articulation[0] || null;
  const recovery = (Array.isArray(mission?.nodes) ? mission.nodes : [])
    .filter((node) => node && node.type === "recovery")
    .map((node) => {
      const hop = reach.hops.find((row) => row.id === node.id);
      const stranded = !reach.crown || reach.stranded.some((row) => row.id === node.id);
      return { id: node.id, label: node.label, hops: hop ? hop.hops : null, stranded };
    });
  return {
    articulation,
    stranded: reach.stranded,
    farthest: reach.farthest,
    maxHops: reach.maxHops,
    crown: reach.crown,
    blast: focus ? blastRadius(mission, focus.id) : null,
    recovery,
    bridges: trustBridges(mission),
    redundancy: redundancyScore(mission)
  };
}

/**
 * Unique undirected trust edges in catalog order. Self-loops are ignored.
 * @returns {Array<{ from: string, to: string, fromLabel: string, toLabel: string, label: string }>}
 */
export function trustEdges(mission) {
  const { nodes } = graphOf(mission);
  const labelOf = new Map(nodes.map((node) => [node.id, node.label]));
  const order = new Map(nodes.map((node, index) => [node.id, index]));
  const edges = [];
  const seen = new Set();
  for (const link of mission?.links ?? []) {
    const a = link?.[0];
    const b = link?.[1];
    if (!a || !b || a === b || !labelOf.has(a) || !labelOf.has(b)) continue;
    const key = order.get(a) < order.get(b) ? `${a}\0${b}` : `${b}\0${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({
      from: a,
      to: b,
      fromLabel: labelOf.get(a),
      toLabel: labelOf.get(b),
      label: typeof link?.[2] === "string" ? link[2] : ""
    });
  }
  return edges;
}

function withoutEdge(mission, edge) {
  const links = (mission?.links ?? []).filter((link) => {
    const a = link?.[0];
    const b = link?.[1];
    if (!a || !b) return false;
    return !((a === edge.from && b === edge.to) || (a === edge.to && b === edge.from));
  });
  return { ...mission, links };
}

/**
 * Edges whose removal strands an asset that could previously reach the crown.
 * No crown means there is no bridge list. Catalog edge order.
 */
export function trustBridges(mission) {
  const before = crownReach(mission);
  if (!before.crown) return [];
  const reachable = new Set(before.hops.map((row) => row.id));
  const bridges = [];
  for (const edge of trustEdges(mission)) {
    const after = crownReach(withoutEdge(mission, edge));
    const lost = after.stranded.some((row) => reachable.has(row.id));
    if (lost) bridges.push(edge);
  }
  return bridges;
}

/**
 * 0–100 continuity of the trust graph.
 * Full coverage of the crown with no bridge edges scores 100.
 * Each bridge edge halves its share of the edge set out of the score.
 * Returns null when the mission has no crown jewel node.
 */
export function redundancyScore(mission) {
  const { nodes } = graphOf(mission);
  if (!nodes.length) return null;
  const reach = crownReach(mission);
  if (!reach.crown) return null;
  const edges = trustEdges(mission);
  const bridges = trustBridges(mission);
  const coverage = (nodes.length - reach.stranded.length) / nodes.length;
  const penalty = edges.length ? bridges.length / edges.length : 0;
  return clamp(Math.round(100 * coverage * (1 - 0.5 * penalty)), 0, 100);
}

function continuityFaultMarkdown(mission) {
  const faults = faultSummary(mission);
  const spof = faults.articulation.length
    ? faults.articulation.map((node) => node.label).join(", ")
    : "none";
  const stranded = faults.stranded.length
    ? faults.stranded.map((node) => node.label).join(", ")
    : "none";
  const far = faults.farthest
    ? `${faults.farthest.label} (${faults.farthest.hops} hops)`
    : "none";
  const bridges = faults.bridges.length
    ? faults.bridges.map((edge) => `${edge.fromLabel}–${edge.toLabel}`).join(", ")
    : "none";
  const redundancy = faults.redundancy == null ? "n/a" : String(faults.redundancy);
  return [
    "## Continuity faults",
    `- Single points of failure: ${spof}`,
    `- Stranded from crown: ${stranded}`,
    `- Farthest trusted asset: ${far}`,
    `- Redundancy: ${redundancy}`,
    `- Bridge paths: ${bridges}`,
    ""
  ].join("\n");
}

const CSF_KEYS = ["govern", "identify", "protect", "detect", "respond", "recover"];

const CSF_LABELS = {
  govern: "Govern",
  identify: "Identify",
  protect: "Protect",
  detect: "Detect",
  respond: "Respond",
  recover: "Recover"
};

function boundedScore(value) {
  return clamp(Math.round(Number.isFinite(value) ? value : 0), 0, 100);
}

/**
 * NIST CSF 2.0 function scores derived from the live twin (pressure, safeguards,
 * coverage, integrity, continuity, horizon). Deterministic, 0..100, DOM-free.
 * @returns {{ govern: number, identify: number, protect: number, detect: number, respond: number, recover: number }}
 */
export function csfFunctions(state, mission, lens, horizon, controlWeights) {
  const integ = integrityScore(state, mission, lens, horizon, controlWeights);
  const cont = continuityScore(state, mission, lens, horizon, controlWeights);
  const cover = coverage(state, mission, lens, horizon, controlWeights);
  const pressure = pressureScore(state, mission, lens, horizon, controlWeights);
  const load = decisionLoad(state, mission, lens, horizon, controlWeights);
  const signal = signalScore(state, mission, lens, horizon, controlWeights);
  const ready = evidenceReady(state, mission, lens, horizon, controlWeights);
  const agent = Number(state?.pressure?.agent) || 0;
  const supplier = Number(state?.pressure?.supplier) || 0;
  const dataPressure = Number(state?.pressure?.data) || 0;
  const drift = Number(horizon?.drift) || 0;
  const controls = state?.controls ?? {};

  return {
    govern: boundedScore(
      cover * 0.38 +
        (controls.approvals ? 16 : 3) +
        (controls.privacy ? 10 : 0) +
        (controls.attestation ? 8 : 0) +
        governanceBaseline -
        drift * 1.2
    ),
    identify: boundedScore(
      signal * 0.32 + cover * 0.22 + (mission?.nodes?.length ?? 0) * 2.4 + ready * 4 - dataPressure * 0.16
    ),
    protect: boundedScore(
      integ * 0.4 + cover * 0.26 + (controls.approvals ? 12 : -4) + (controls.privacy ? 6 : -3) - agent * 0.15
    ),
    detect: boundedScore(
      signal * 0.36 +
        cover * 0.18 +
        (controls.attestation ? 18 : 3) +
        (controls.approvals ? 6 : 0) -
        supplier * 0.14 -
        pressure * 0.05
    ),
    respond: boundedScore(
      78 - load * 0.52 + (controls.approvals ? 12 : 0) + cover * 0.16 + (controls.recovery ? 6 : -4)
    ),
    recover: boundedScore(
      cont * 0.52 + (controls.recovery ? 20 : -10) + cover * 0.14 + (controls.attestation ? 6 : 0) - drift
    )
  };
}

/**
 * Weighted blend of CSF 2.0 functions. Protect and recover weigh slightly more
 * for a continuity twin. Finite 0..100.
 */
export function resilienceIndex(state, mission, lens, horizon, controlWeights) {
  const csf = csfFunctions(state, mission, lens, horizon, controlWeights);
  return boundedScore(
    csf.govern * 0.16 +
      csf.identify * 0.12 +
      csf.protect * 0.2 +
      csf.detect * 0.14 +
      csf.respond * 0.16 +
      csf.recover * 0.22
  );
}

/**
 * Five-row defensive playbook from timeline beats and live safeguards.
 * Stages are Detect → Contain → Recover → Attest → Brief. No attacker steps.
 * @returns {Array<{ stage: string, action: string }>}
 */
export function playbookBeats(state, mission, _lens, _horizon, _controlWeights) {
  const jewel = mission?.crownJewel || "the crown jewel";
  const timeline = Array.isArray(mission?.timeline) ? mission.timeline : [];
  const first = timeline[0]?.[1];
  const second = timeline[1]?.[1];
  const last = timeline.at(-1)?.[1];
  const controls = state?.controls ?? {};

  return [
    {
      stage: "Detect",
      action: first || `Watch telemetry around ${jewel} and freeze high-impact automation`
    },
    {
      stage: "Contain",
      action: controls.approvals
        ? `Hold changes to ${jewel} behind named-owner approval gates`
        : `Restore named-owner approval before any change to ${jewel}`
    },
    {
      stage: "Recover",
      action: controls.recovery
        ? second || `Activate the offline recovery lane for ${jewel}`
        : `Stand up an offline recovery owner for ${jewel}`
    },
    {
      stage: "Attest",
      action: controls.attestation
        ? `Attach signed evidence before restoring ${jewel}`
        : `Require signed evidence on every write path to ${jewel}`
    },
    {
      stage: "Brief",
      action: last || `Brief owners on ${jewel} continuity and remaining uncertainty`
    }
  ];
}

export { CSF_KEYS, CSF_LABELS };
