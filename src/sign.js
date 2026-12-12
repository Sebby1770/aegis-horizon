/**
 * Local-only ECDSA P-256 packet signing.
 * Device key material never leaves the browser. No network.
 */

export const PACKET_ALG = "ECDSA-P256-SHA256";
export const DEVICE_KEY_NOTE = "device key, not a secret of the twin";

const IDB_NAME = "aegis-horizon-keys";
const IDB_STORE = "device";
const IDB_RECORD = "packet-signing-v1";
const LS_KEY = "aegis-horizon-device-jwk-v1";

let deviceKeysPromise = null;
let storageWarning = "";
export const signingStorageWarning = () => storageWarning;

export function webCryptoAvailable() {
  return Boolean(globalThis.crypto?.subtle);
}

/**
 * Deterministic JSON with sorted object keys so signatures stay stable.
 */
export function canonicalJson(value) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (type === "boolean" || type === "string") return JSON.stringify(value);
  if (type !== "object") return "null";
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

export function canonicalJsonBytes(value) {
  return new TextEncoder().encode(canonicalJson(value));
}

export async function sha256Hex(bytes) {
  const buffer = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Existing packet digests use the exporter's JSON key order. Signatures use sorted keys. */
export async function digestPacketPayload(payload) {
  if (!webCryptoAvailable()) return "unavailable";
  return sha256Hex(new TextEncoder().encode(JSON.stringify(payload)));
}

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < arr.length; i += 1) {
    binary += String.fromCharCode(arr[i]);
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(text) {
  const binary = globalThis.atob(String(text ?? ""));
  const arr = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    arr[i] = binary.charCodeAt(i);
  }
  return arr;
}

const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
const ECDSA_HASH = { name: "ECDSA", hash: "SHA-256" };

export async function generateDeviceKeyPair(extractable = true) {
  if (!webCryptoAvailable()) {
    throw new Error("WebCrypto unavailable");
  }
  return globalThis.crypto.subtle.generateKey(ECDSA, extractable, ["sign", "verify"]);
}

export async function exportPublicJwk(publicKey) {
  const jwk = await globalThis.crypto.subtle.exportKey("jwk", publicKey);
  return { ...jwk, note: DEVICE_KEY_NOTE };
}

async function importPublicKey(publicKey) {
  if (publicKey && typeof publicKey === "object" && publicKey.type === "public") {
    return publicKey;
  }
  const jwk = { ...publicKey };
  delete jwk.note;
  return globalThis.crypto.subtle.importKey("jwk", jwk, ECDSA, true, ["verify"]);
}

/**
 * Sign canonical packet bytes. `privateKey` may be omitted to use the device key.
 * Returns a base64 signature, or null when WebCrypto is missing.
 */
export async function signPacket(bytes, privateKey) {
  if (!webCryptoAvailable()) return null;
  const key = privateKey ?? (await ensureDeviceKeys())?.privateKey;
  if (!key) return null;
  const signature = await globalThis.crypto.subtle.sign(ECDSA_HASH, key, bytes);
  return bytesToBase64(signature);
}

/**
 * Verify a base64 (or ArrayBuffer) signature against packet bytes.
 */
export async function verifyPacket(bytes, signature, publicKey) {
  if (!webCryptoAvailable() || signature == null || !publicKey) return false;
  try {
    const key = await importPublicKey(publicKey);
    const sigBytes = typeof signature === "string" ? base64ToBytes(signature) : signature;
    return await globalThis.crypto.subtle.verify(ECDSA_HASH, key, sigBytes, bytes);
  } catch {
    return false;
  }
}

/** Check the downloaded envelope without loading a twin profile or accessing any device key. */
export async function verifyExportedPacket(packet) {
  if (packet?.project !== "Aegis Horizon" || packet.mode !== "resilience-twin-studio" ||
      typeof packet.mission !== "string" || !packet.mission.trim()) {
    return { status: "invalid", detail: "Choose a policy packet exported from Aegis Horizon." };
  }
  const { integrityDigest, signature, publicKey, alg, ...payload } = packet;
  const isSigned = ["signature", "publicKey", "alg"].some((key) => Object.hasOwn(packet, key));
  if (isSigned && (alg !== PACKET_ALG || typeof signature !== "string" || !signature ||
      publicKey?.kty !== "EC" || publicKey.crv !== "P-256" || typeof publicKey.x !== "string" ||
      typeof publicKey.y !== "string" || Object.hasOwn(publicKey, "d"))) {
    return { status: "invalid", detail: "The ECDSA P-256 signature or public key is missing or unsupported." };
  }
  if (integrityDigest?.algorithm !== "SHA-256") {
    return { status: "invalid", detail: "The packet needs a SHA-256 digest." };
  }
  if (integrityDigest.digest === "unavailable" && !isSigned) {
    return { status: "unverified", detail: "This export contains neither a digest nor a signature." };
  }
  if (typeof integrityDigest.digest !== "string" || !/^[\da-f]{64}$/i.test(integrityDigest.digest)) {
    return { status: "invalid", detail: "The SHA-256 digest is malformed." };
  }
  if (!webCryptoAvailable()) {
    return { status: "unverified", detail: "Open Aegis Horizon on localhost or HTTPS in a browser with WebCrypto." };
  }
  if (await digestPacketPayload(payload) !== integrityDigest.digest.toLowerCase()) {
    return { status: "invalid", detail: "The SHA-256 digest does not match the packet contents." };
  }
  if (!isSigned) {
    return { status: "digest-only", detail: "The contents match the enclosed SHA-256 digest. Anyone can recompute this digest." };
  }
  if (!(await verifyPacket(canonicalJsonBytes(payload), signature, publicKey))) {
    return { status: "invalid", detail: "The ECDSA signature does not match the packet contents and public key." };
  }
  const { kty, crv, x, y } = publicKey;
  const fingerprint = await sha256Hex(canonicalJsonBytes({ kty, crv, x, y }));
  return {
    status: "signed",
    detail: "The digest and signature match. Confirm the embedded public key’s fingerprint with the sender through a trusted channel to establish who signed it.",
    fingerprint
  };
}

/** A read-write transaction elects one key if several tabs sign for the first time. */
function storedIdbKeys(candidate, replaceExtractable = false) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(IDB_NAME, 1);
    let tx;
    let expired = false;
    const deadline = setTimeout(() => {
      expired = true;
      reject(new Error("The browser key store timed out."));
      try { tx?.abort(); } catch { /* The transaction may already be complete. */ }
    }, 2500);
    const fail = error => { clearTimeout(deadline); reject(error); };
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const db = open.result;
      if (expired) return db.close();
      tx = db.transaction(IDB_STORE, candidate ? "readwrite" : "readonly");
      const store = tx.objectStore(IDB_STORE);
      const read = store.get(IDB_RECORD);
      let selected;
      read.onsuccess = () => {
        const existing = read.result;
        selected = existing?.privateKey && existing?.publicKey ? existing : null;
        if (candidate && (!selected || (replaceExtractable && selected.privateKey.extractable))) {
          selected = candidate;
          store.put(candidate, IDB_RECORD);
        }
      };
      tx.oncomplete = () => { clearTimeout(deadline); db.close(); resolve(selected); };
      tx.onabort = () => { db.close(); fail(tx.error); };
    };
  });
}

async function importLegacyKeys(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.publicKey || !parsed?.privateKey) return null;
    const publicKey = await crypto.subtle.importKey("jwk", parsed.publicKey, ECDSA, true, ["verify"]);
    const privateKey = await crypto.subtle.importKey("jwk", parsed.privateKey, ECDSA, false, ["sign"]);
    return { publicKey, privateKey };
  } catch {
    return null;
  }
}

async function restrictKeys(stored) {
  const jwk = await crypto.subtle.exportKey("jwk", stored.privateKey);
  const privateKey = await crypto.subtle.importKey("jwk", jwk, ECDSA, false, ["sign"]);
  return { publicKey: stored.publicKey, privateKey };
}

// WebKit 26.5 and 27.2 on macOS can block the entire browsing context during the synchronous
// serialization of a CryptoKey, including in a worker. Reuse existing keys, but
// skip new writes there. A timeout handles asynchronous storage failures.
function canPersistKey() {
  const agent = globalThis.navigator?.userAgent ?? "";
  return !(/Macintosh/.test(agent) && /AppleWebKit/.test(agent) &&
    /Version\/(?:26\.5|27\.2)(?:[. ]|$)/.test(agent) && /Safari\//.test(agent));
}

async function loadOrCreateDeviceKeys() {
  let stored, raw;
  let available = true;
  try { raw = globalThis.localStorage?.getItem(LS_KEY); } catch { /* Storage may be disabled. */ }
  try {
    stored = await storedIdbKeys();
  } catch {
    available = false;
  }
  if (stored && !stored.privateKey.extractable) return stored;
  const legacy = stored ? null : await importLegacyKeys(raw);
  const candidate = stored ? await restrictKeys(stored) : legacy ?? await generateDeviceKeyPair(false);
  if (available && canPersistKey()) {
    try {
      const selected = await storedIdbKeys(candidate, !!stored);
      // Only remove the original after this transaction saved the same key.
      if (legacy && selected === candidate && localStorage.getItem(LS_KEY) === raw) localStorage.removeItem(LS_KEY);
      return selected;
    } catch { /* Keep the non-extractable copy available to this tab. */ }
  }
  storageWarning = stored
    ? "The browser could not upgrade its stored key. This tab uses a non-extractable copy."
    : legacy
      ? "The browser could not finish migrating the previous device key. Its original copy remains in local storage."
      : "The browser could not confirm permanent key storage. Your signing key may change when you reload. Keep the signed file and confirm its fingerprint.";
  return candidate;
}

/** Share a single signing identity between overlapping exports in this tab. */
export async function ensureDeviceKeys() {
  if (!webCryptoAvailable()) return null;
  deviceKeysPromise ??= loadOrCreateDeviceKeys().catch((error) => {
    deviceKeysPromise = null;
    throw error;
  });
  return deviceKeysPromise;
}
