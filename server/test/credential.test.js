// filename: server/test/credential.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  issueCredential,
  loadSigningKeyFromPem,
  residentIdFor,
  verifyCredential,
} from "../src/crypto.js";
import { generateSigningKey } from "../src/crypto.js";
import { b64urlEncode, sha256 } from "../src/util.js";
import { OAUTH_SCOPES } from "../src/contract.js";

function newKey() {
  const generated = generateSigningKey();
  const loaded = loadSigningKeyFromPem(generated.privateKeyPem);
  return { ...loaded, ...generated };
}

function issue({ signingKey, keyId = "k1", ttlSeconds = 300, now = Date.now(), audience = "town-a", playerKey, subject } = {}) {
  return issueCredential({
    signingKey,
    signingKeyId: keyId,
    issuer: "https://auth.example",
    audience,
    subject: subject ?? "resident-1",
    displayName: "Alice",
    playerPublicKey: playerKey ?? newKey().publicKeyRaw,
    ttlSeconds,
    now,
  });
}

function rejects(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

test("credential issues, verifies and keeps minimal identity fields", () => {
  const key = newKey();
  const player = newKey();
  const now = 1_800_000_000_000;
  const issued = issue({ signingKey: key, playerKey: player.publicKeyRaw, now, subject: "resident-hash" });
  const publicKeys = new Map([["k1", key.publicKeyRaw]]);
  const payload = verifyCredential(issued.credential, {
    issuer: "https://auth.example",
    audience: "town-a",
    publicKeys,
    now,
    expectedPlayerPublicKey: player.publicKeyRaw,
    maxTtlSeconds: 300,
  });
  assert.equal(payload.v, 1);
  assert.equal(payload.iss, "https://auth.example");
  assert.equal(payload.aud, "town-a");
  assert.equal(payload.sub, "resident-hash");
  assert.equal(payload.name, "Alice");
  assert.equal(payload.pub, player.publicKeyRaw);
  assert.equal(payload.kid, "k1");
  assert.equal(payload.jti, issued.credentialId);
  assert.equal(payload.exp - payload.iat, 300);
  assert.equal(issued.credential.startsWith("rivet1."), true);
  assert.equal(issued.credential.split(".").length, 3);
  assert.equal(JSON.stringify(payload).includes("discord-access"), false);
  assert.equal(OAUTH_SCOPES, "identify guilds.members.read");
});

test("credential rejects tampering, wrong town, wrong issuer, expiry and key mismatch", () => {
  const key = newKey();
  const otherKey = newKey();
  const player = newKey();
  const now = 1_800_000_000_000;
  const issued = issue({ signingKey: key, playerKey: player.publicKeyRaw, now });
  const publicKeys = new Map([["k1", key.publicKeyRaw]]);
  const base = {
    issuer: "https://auth.example",
    audience: "town-a",
    publicKeys,
    now,
    expectedPlayerPublicKey: player.publicKeyRaw,
  };
  verifyCredential(issued.credential, base);

  const [prefix, payloadPart, sigPart] = issued.credential.split(".");
  const forgedPayload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  forgedPayload.name = "Mallory";
  const forgedToken = `${prefix}.${b64urlEncode(JSON.stringify(forgedPayload))}.${sigPart}`;
  rejects(() => verifyCredential(forgedToken, base), "bad_signature");

  const badSig = `${prefix}.${payloadPart}.${b64urlEncode(Buffer.alloc(64, 1))}`;
  rejects(() => verifyCredential(badSig, base), "bad_signature");

  rejects(() => verifyCredential(issued.credential, { ...base, issuer: "https://other.example" }), "wrong_issuer");
  rejects(() => verifyCredential(issued.credential, { ...base, audience: "town-b" }), "wrong_audience");
  rejects(
    () => verifyCredential(issued.credential, { ...base, now: now + 300_000 }),
    "credential_expired",
  );
  rejects(
    () => verifyCredential(issued.credential, { ...base, now: now + 301_000 }),
    "credential_expired",
  );
  rejects(
    () => verifyCredential(issued.credential, { ...base, now: now - 120_000 }),
    "credential_not_yet_valid",
  );
  rejects(
    () => verifyCredential(issued.credential, { ...base, expectedPlayerPublicKey: otherKey.publicKeyRaw }),
    "player_key_mismatch",
  );
  rejects(
    () => verifyCredential(issued.credential, { ...base, publicKeys: new Map([["k1", otherKey.publicKeyRaw]]) }),
    "bad_signature",
  );
  rejects(
    () => verifyCredential(issued.credential, { ...base, publicKeys: new Map([["other", key.publicKeyRaw]]) }),
    "unknown_key",
  );
  rejects(() => verifyCredential("not-a-token", base), "invalid_credential");
  rejects(() => verifyCredential(`${prefix}.${payloadPart}`, base), "invalid_credential");
});

test("credential rejects long lifetimes and supports key rotation with previous public keys", () => {
  const key = newKey();
  const oldKey = newKey();
  const now = 1_800_000_000_000;
  const tooLong = issue({ signingKey: key, keyId: "k2", ttlSeconds: 301, now });
  const publicKeys = new Map([
    ["k2", key.publicKeyRaw],
    ["k1", oldKey.publicKeyRaw],
  ]);
  rejects(
    () =>
      verifyCredential(tooLong.credential, {
        issuer: "https://auth.example",
        audience: "town-a",
        publicKeys,
        now,
        maxTtlSeconds: 300,
      }),
    "credential_too_long_lived",
  );

  const oldIssued = issue({ signingKey: oldKey, keyId: "k1", now });
  const payload = verifyCredential(oldIssued.credential, {
    issuer: "https://auth.example",
    audience: "town-a",
    publicKeys,
    now,
  });
  assert.equal(payload.kid, "k1");
});

test("resident ids are stable per user and do not expose the raw Discord id", () => {
  const first = residentIdFor({
    audience: "town-a",
    guildId: "111",
    discordUserId: "100000000000000001",
  });
  const again = residentIdFor({
    audience: "town-a",
    guildId: "111",
    discordUserId: "100000000000000001",
  });
  const other = residentIdFor({
    audience: "town-a",
    guildId: "111",
    discordUserId: "100000000000000002",
  });
  assert.equal(first, again);
  assert.notEqual(first, other);
  assert.notEqual(first, "100000000000000001");
  assert.equal(first, b64urlEncode(sha256(`rivet-resident-v1|town-a|111|100000000000000001`)));
});
