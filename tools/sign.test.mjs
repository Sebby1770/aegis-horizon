import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";

import {
  canonicalJson,
  canonicalJsonBytes,
  digestPacketPayload,
  ensureDeviceKeys,
  exportPublicJwk,
  generateDeviceKeyPair,
  PACKET_ALG,
  signPacket,
  verifyExportedPacket,
  verifyPacket,
  webCryptoAvailable
} from "../src/sign.js";

describe("canonicalJson", () => {
  it("sorts object keys so signatures stay stable", () => {
    assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
    assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
    assert.equal(canonicalJson({ nested: { z: 0, a: true }, list: [2, 1] }), '{"list":[2,1],"nested":{"a":true,"z":0}}');
  });

  it("encodes the same object to identical bytes", () => {
    const left = canonicalJsonBytes({ mission: "rail", integrity: 71, csf: { recover: 80, govern: 70 } });
    const right = canonicalJsonBytes({ csf: { govern: 70, recover: 80 }, integrity: 71, mission: "rail" });
    assert.equal(Buffer.from(left).equals(Buffer.from(right)), true);
    const hex = createHash("sha256").update(Buffer.from(left)).digest("hex");
    assert.equal(createHash("sha256").update(Buffer.from(right)).digest("hex"), hex);
    assert.match(hex, /^[0-9a-f]{64}$/);
  });
});

describe("PACKET_ALG", () => {
  it("names ECDSA P-256 SHA-256", () => {
    assert.equal(PACKET_ALG, "ECDSA-P256-SHA256");
  });
});

describe("signPacket", () => {
  it("round-trips when WebCrypto is present", async (t) => {
    if (!webCryptoAvailable()) {
      t.skip("WebCrypto unavailable");
      return;
    }
    const keys = await generateDeviceKeyPair(true);
    const bytes = canonicalJsonBytes({ mission: "rail", integrity: 71 });
    const signature = await signPacket(bytes, keys.privateKey);
    assert.equal(typeof signature, "string");
    assert.equal(await verifyPacket(bytes, signature, keys.publicKey), true);
    assert.equal(await verifyPacket(canonicalJsonBytes({ mission: "rail", integrity: 70 }), signature, keys.publicKey), false);
  });
});

it("shares one signing identity for concurrent exports when persistent storage is blocked", async (t) => {
  const localStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() { throw new Error("Storage access denied"); }
  });
  t.after(() => {
    if (localStorageDescriptor) Object.defineProperty(globalThis, "localStorage", localStorageDescriptor);
    else delete globalThis.localStorage;
  });
  const [first, second] = await Promise.all([ensureDeviceKeys(), ensureDeviceKeys()]);
  assert.equal(first.privateKey, second.privateKey);
  assert.equal(first.privateKey.extractable, false);
  const bytes = canonicalJsonBytes({ continuity: 75 });
  assert.equal(await verifyPacket(bytes, await signPacket(bytes), first.publicKey), true);
});

describe("downloaded policy packet verification", () => {
  const payload = {
    project: "Aegis Horizon",
    mode: "resilience-twin-studio",
    mission: "Rail Net",
    integrity: 71,
    safeguards: { recovery: true, approvals: false }
  };
  // Match the original export format independently of the verifier.
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const packet = { ...payload, integrityDigest: { algorithm: "SHA-256", digest } };

  it("distinguishes older digest-only exports from signed packets", async () => {
    assert.equal(await digestPacketPayload(payload), digest);
    const reopened = JSON.parse(JSON.stringify(packet, null, 2));
    assert.equal((await verifyExportedPacket(reopened)).status, "digest-only");
    assert.equal((await verifyExportedPacket({ ...packet, integrity: 81 })).status, "invalid");
    assert.equal((await verifyExportedPacket({ ...packet, extra: true })).status, "invalid");
  });

  it("checks the signature even when an edited packet has a matching digest", async () => {
    const keys = await generateDeviceKeyPair();
    const publicKey = await exportPublicJwk(keys.publicKey);
    const signature = await signPacket(canonicalJsonBytes(payload), keys.privateKey);
    const signed = { ...packet, alg: PACKET_ALG, publicKey, signature };
    const result = await verifyExportedPacket(JSON.parse(JSON.stringify(signed)));
    assert.equal(result.status, "signed");
    const thumbprint = JSON.stringify({ crv: "P-256", kty: "EC", x: publicKey.x, y: publicKey.y });
    assert.equal(result.fingerprint, createHash("sha256").update(thumbprint).digest("hex"));
    const edited = { ...payload, integrity: 82 };
    assert.equal((await verifyExportedPacket({
      ...signed, ...edited, integrityDigest: { algorithm: "SHA-256", digest: await digestPacketPayload(edited) }
    })).status, "invalid");
    const replacementKey = await exportPublicJwk((await generateDeviceKeyPair()).publicKey);
    assert.equal((await verifyExportedPacket({ ...signed, publicKey: replacementKey })).status, "invalid");
    assert.equal((await verifyExportedPacket({ ...signed, signature: "bad base64!" })).status, "invalid");
    assert.equal((await verifyExportedPacket({ ...signed, alg: "unknown" })).status, "invalid");
    assert.equal((await verifyExportedPacket({ ...signed, integrityDigest: { algorithm: "SHA-256", digest: "0".repeat(64) } })).status, "invalid");
  });

  it("rejects unsupported packets and partially removed signatures", async () => {
    for (const input of [
      null, [], { profiles: [] }, { ...packet, project: "Other" }, payload,
      { ...packet, integrityDigest: { algorithm: "SHA-256", digest: [] } },
      { ...packet, alg: PACKET_ALG }, { ...packet, signature: null }, { ...packet, publicKey: {} }
    ]) {
      assert.equal((await verifyExportedPacket(input)).status, "invalid");
    }
  });

  it("distinguishes missing cryptographic evidence and unavailable browser support", async (t) => {
    assert.equal((await verifyExportedPacket({
      ...packet, integrityDigest: { algorithm: "SHA-256", digest: "unavailable" }
    })).status, "unverified");
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: undefined });
    t.after(() => Object.defineProperty(globalThis, "crypto", original));
    assert.equal(await digestPacketPayload(payload), "unavailable");
    assert.equal((await verifyExportedPacket(packet)).status, "unverified");
  });
});
