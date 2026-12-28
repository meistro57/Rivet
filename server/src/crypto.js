// filename: server/src/crypto.js
// Ed25519 keys, raw-key compatibility with the browser's noble-ed25519
// bundle, and signed town credentials.

import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
} from "node:crypto";
import { readFileSync } from "node:fs";
import {
  CREDENTIAL_PREFIX,
  CREDENTIAL_VERSION,
} from "./contract.js";
import { AGENT_ACTIONS } from "./agents.js";
import { AuthError } from "./errors.js";
import {
  b64urlDecode,
  b64urlEncode,
  randomToken,
  sha256B64url,
} from "./util.js";

// DER prefix for an Ed25519 SubjectPublicKeyInfo; raw public keys are 32 bytes.
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function isRawEd25519PublicKey(value) {
  try {
    return b64urlDecode(value).length === 32;
  } catch {
    return false;
  }
}

export function isEd25519Signature(value) {
  try {
    return b64urlDecode(value).length === 64;
  } catch {
    return false;
  }
}

export function rawPublicKeyToKeyObject(rawB64) {
  const raw = b64urlDecode(rawB64);
  if (raw.length !== 32) throw new Error("invalid Ed25519 public key");
  const key = createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, raw]),
    format: "der",
    type: "spki",
  });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("not an Ed25519 public key");
  return key;
}

export function keyObjectToRawPublicKey(keyObject) {
  const der = keyObject.export({ format: "der", type: "spki" });
  if (der.length !== SPKI_ED25519_PREFIX.length + 32 || !der.subarray(0, 12).equals(SPKI_ED25519_PREFIX)) {
    throw new Error("not an Ed25519 public key");
  }
  return b64urlEncode(der.subarray(12));
}

export function loadSigningKeyFromPem(pem) {
  const privateKey = createPrivateKey(pem);
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("signing key must be Ed25519");
  const publicKey = createPublicKey(privateKey);
  return {
    privateKey,
    publicKey,
    publicKeyRaw: keyObjectToRawPublicKey(publicKey),
  };
}

export function loadSigningKeyFromFile(filePath) {
  return loadSigningKeyFromPem(readFileSync(filePath, "utf8"));
}

export function generateSigningKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    publicKeyRaw: keyObjectToRawPublicKey(publicKey),
  };
}

export function signEd25519(privateKey, message) {
  return b64urlEncode(cryptoSign(null, Buffer.from(message, "utf8"), privateKey));
}

export function verifyEd25519(publicKeyRawB64, message, signatureB64) {
  try {
    if (!isEd25519Signature(signatureB64)) return false;
    const publicKey = rawPublicKeyToKeyObject(publicKeyRawB64);
    return cryptoVerify(
      null,
      Buffer.from(message, "utf8"),
      publicKey,
      b64urlDecode(signatureB64),
    );
  } catch {
    return false;
  }
}

/** Stable pseudonymous resident id; raw Discord user ids stay server-side. */
export function residentIdFor({ audience, guildId, discordUserId }) {
  return sha256B64url(`rivet-resident-v1|${audience}|${guildId}|${discordUserId}`);
}

export function issueCredential({
  signingKey,
  signingKeyId,
  issuer,
  audience,
  subject,
  displayName,
  playerPublicKey,
  ttlSeconds,
  now = Date.now(),
  credentialId = randomToken(16),
  kind = "human",
  agentId = null,
  capabilities = [],
}) {
  const iat = Math.floor(now / 1000);
  const exp = iat + ttlSeconds;
  const payload = {
    v: CREDENTIAL_VERSION,
    iss: issuer,
    aud: audience,
    sub: subject,
    name: displayName,
    pub: playerPublicKey,
    iat,
    exp,
    jti: credentialId,
    kid: signingKeyId,
  };
  if (kind === "agent") {
    if (typeof agentId !== "string" || !/^[a-z][a-z0-9._-]{1,31}$/.test(agentId)) {
      throw new Error("agentId is required for agent credentials");
    }
    if (
      !Array.isArray(capabilities) ||
      !capabilities.every((cap) => typeof cap === "string" && AGENT_ACTIONS.includes(cap))
    ) {
      throw new Error("agent credentials require a valid capabilities list");
    }
    payload.kind = "agent";
    payload.agentId = agentId;
    payload.capabilities = [...new Set(capabilities)];
  } else if (kind !== "human") {
    throw new Error("unsupported credential kind");
  }
  const encodedPayload = b64urlEncode(JSON.stringify(payload));
  const signingInput = `${CREDENTIAL_PREFIX}.${encodedPayload}`;
  const credential = `${signingInput}.${signEd25519(signingKey.privateKey, signingInput)}`;
  return {
    credential,
    payload,
    credentialId,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyCredential(
  credential,
  {
    issuer,
    audience,
    publicKeys,
    now = Date.now(),
    expectedPlayerPublicKey,
    maxTtlSeconds = 300,
    clockSkewSeconds = 60,
  },
) {
  const reject = (reason) => {
    throw new AuthError(reason, 401);
  };
  if (typeof credential !== "string" || credential.length > 4096) reject("invalid_credential");
  const parts = credential.split(".");
  if (parts.length !== 3 || parts[0] !== CREDENTIAL_PREFIX) reject("invalid_credential");
  const [, encodedPayload, signature] = parts;
  let payload;
  try {
    payload = JSON.parse(b64urlDecode(encodedPayload).toString("utf8"));
  } catch {
    reject("invalid_credential");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) reject("invalid_credential");
  if (payload.v !== CREDENTIAL_VERSION) reject("unsupported_credential_version");
  if (typeof payload.kid !== "string" || !payload.kid) reject("invalid_credential");
  const keyForKid = publicKeys instanceof Map ? publicKeys.get(payload.kid) : publicKeys?.[payload.kid];
  if (!keyForKid) reject("unknown_key");
  if (!verifyEd25519(keyForKid, `${CREDENTIAL_PREFIX}.${encodedPayload}`, signature)) {
    reject("bad_signature");
  }
  if (payload.iss !== issuer) reject("wrong_issuer");
  if (payload.aud !== audience) reject("wrong_audience");
  if (typeof payload.sub !== "string" || !payload.sub) reject("invalid_subject");
  if (typeof payload.name !== "string" || payload.name.length > 64) reject("invalid_name");
  if (payload.kind !== undefined && payload.kind !== "human" && payload.kind !== "agent") {
    reject("invalid_credential_kind");
  }
  if (payload.kind === "agent") {
    if (typeof payload.agentId !== "string" || !/^[a-z][a-z0-9._-]{1,31}$/.test(payload.agentId)) {
      reject("invalid_agent_id");
    }
    if (payload.sub !== `agent:${payload.agentId}`) reject("invalid_subject");
    if (
      !Array.isArray(payload.capabilities) ||
      payload.capabilities.length > AGENT_ACTIONS.length ||
      new Set(payload.capabilities).size !== payload.capabilities.length ||
      !payload.capabilities.every(
        (cap) => typeof cap === "string" && AGENT_ACTIONS.includes(cap),
      )
    ) {
      reject("invalid_capabilities");
    }
  } else if (payload.agentId !== undefined || payload.capabilities !== undefined) {
    reject("invalid_credential_kind");
  }
  if (typeof payload.jti !== "string" || !payload.jti || payload.jti.length > 128) {
    reject("invalid_credential_id");
  }
  if (!isRawEd25519PublicKey(payload.pub)) reject("invalid_player_key");
  if (expectedPlayerPublicKey && payload.pub !== expectedPlayerPublicKey) {
    reject("player_key_mismatch");
  }
  if (!Number.isInteger(payload.iat) || !Number.isInteger(payload.exp)) reject("invalid_credential");
  if (payload.exp <= payload.iat) reject("invalid_credential");
  if (payload.exp - payload.iat > maxTtlSeconds) reject("credential_too_long_lived");
  const nowSeconds = Math.floor(now / 1000);
  if (payload.iat > nowSeconds + clockSkewSeconds) reject("credential_not_yet_valid");
  if (payload.exp <= nowSeconds) reject("credential_expired");
  return payload;
}
