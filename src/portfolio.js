import { normalizeEvidenceLog } from "./studio-evidence.js";
import { CONTROL_KEYS, MAX_SNAPSHOTS, sanitizeSnapshotList } from "./sanitize.js";

export const DEFAULT_PROFILE_NAME = "Default";
export const DEFAULT_PRESSURE = { agent: 52, supplier: 44, data: 61 };
export const DEFAULT_CONTROLS = { approvals: true, recovery: true, attestation: false, privacy: true };

export function sanitizeName(raw, fallback = DEFAULT_PROFILE_NAME) {
  return (typeof raw === "string" && raw.trim().replace(/\s+/g, " ").slice(0, 48).trimEnd()) || fallback;
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function pressureValue(value, fallback) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : fallback;
}

function normalizeProfile(profile, catalogs) {
  if (!record(profile)) return null;
  const { mission, lens = "board", horizon = 90 } = profile;
  if (typeof mission !== "string" || !Object.hasOwn(catalogs.missions, mission) ||
      typeof lens !== "string" || !Object.hasOwn(catalogs.lenses, lens) ||
      !["number", "string"].includes(typeof horizon) || !Object.hasOwn(catalogs.horizons, horizon)) {
    return null;
  }

  const pressure = Object.fromEntries(Object.entries(DEFAULT_PRESSURE).map(([key, fallback]) =>
    [key, pressureValue(profile.pressure?.[key], fallback)]
  ));
  const controls = Object.fromEntries(CONTROL_KEYS.map(key => {
    const value = profile.controls?.[key];
    return [key, profile.controls == null ? DEFAULT_CONTROLS[key] : value === true || value === 1 || value === "true"];
  }));
  const clean = { mission, lens, horizon: Number(horizon), pressure, controls };
  const evidenceLog = normalizeEvidenceLog(profile.evidenceLog, catalogs.missions);
  if (evidenceLog.length) clean.evidenceLog = evidenceLog;
  if (typeof profile.savedAt === "string" && Number.isFinite(Date.parse(profile.savedAt))) {
    clean.savedAt = profile.savedAt;
  }
  return clean;
}

/** Read the v1 backup, the local workspace record, or a legacy standalone profile. */
export function readPortfolio(data, catalogs, snapshotLimit = MAX_SNAPSHOTS) {
  if (!record(data)) return null;
  const standalone = !Object.hasOwn(data, "profiles") && Object.hasOwn(data, "mission");
  if (!standalone && (!record(data.profiles) || (data.version != null && data.version !== 1))) return null;
  const source = standalone ? { [DEFAULT_PROFILE_NAME]: data } : data.profiles;
  const profiles = Object.create(null);
  const names = new Map();
  for (const [rawName, raw] of Object.entries(source)) {
    const profile = normalizeProfile(raw, catalogs);
    if (!profile) continue;
    const name = availableName(profiles, sanitizeName(rawName), profile);
    profiles[name] ??= profile;
    names.set(rawName, name);
  }

  const requestedName = sanitizeName(data.activeProfile);
  const restoredCurrent = normalizeProfile(data.current, catalogs);
  let activeProfile = names.get(data.activeProfile);
  if (!activeProfile && restoredCurrent && typeof data.activeProfile === "string") {
    activeProfile = availableName(profiles, requestedName, restoredCurrent);
  }
  activeProfile ??= Object.hasOwn(profiles, requestedName) ? requestedName : Object.keys(profiles)[0] ?? requestedName;
  const current = restoredCurrent ?? profiles[activeProfile];
  if (!current) return null;
  const snapshots = sanitizeSnapshotList(data.snapshots, catalogs, snapshotLimit);
  return { version: 1, profiles, activeProfile, current, snapshots };
}

function samePosture(a, b) {
  return a.mission === b.mission && a.lens === b.lens && a.horizon === b.horizon &&
    Object.keys(DEFAULT_PRESSURE).every(key => a.pressure[key] === b.pressure[key]) &&
    CONTROL_KEYS.every(key => a.controls[key] === b.controls[key]) &&
    JSON.stringify(a.evidenceLog ?? []) === JSON.stringify(b.evidenceLog ?? []);
}

function availableName(profiles, name, profile) {
  let candidate = name;
  for (let i = 2; profiles[candidate] && !samePosture(profiles[candidate], profile); i++) {
    const suffix = ` (${i})`;
    candidate = name.slice(0, 48 - suffix.length).trimEnd() + suffix;
  }
  return candidate;
}

/** Local snapshots take precedence at the cap. Identical re-imports are idempotent. */
export function mergePortfolio(local, incoming) {
  const profiles = Object.assign(Object.create(null), local.profiles);
  let activeProfile = incoming.activeProfile;
  for (const [name, profile] of Object.entries(incoming.profiles)) {
    const dest = availableName(profiles, name, profile);
    profiles[dest] ??= profile;
    if (name === incoming.activeProfile) activeProfile = dest;
  }

  if (!Object.hasOwn(incoming.profiles, incoming.activeProfile)) {
    activeProfile = availableName(profiles, incoming.activeProfile, incoming.current);
  }

  const snapshots = [...local.snapshots];
  const ids = new Set(snapshots.map(s => s.id));
  let skipped = 0;
  for (const snap of incoming.snapshots) {
    if (ids.has(snap.id)) continue;
    ids.add(snap.id);
    if (snapshots.length < MAX_SNAPSHOTS) snapshots.push(snap);
    else skipped++;
  }
  snapshots.sort((a, b) => (Date.parse(b.capturedAt) || 0) - (Date.parse(a.capturedAt) || 0));
  return { workspace: { ...incoming, activeProfile, profiles, snapshots }, skipped };
}
