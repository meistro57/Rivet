// filename: js/discord-auth.js
// Browser-side helpers for the Discord auth contract: local Ed25519 player
// keys, credential verification, proof-of-possession handlers, API calls and
// readable error descriptions. No Discord tokens or room secrets live here.

import { getPublicKeyAsync, signAsync, verifyAsync } from "../vendor/ed25519.js";
import { HIVE_VENUE_CONTRACT_VERSION } from "./hive-venues-core.js";

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

const CREDENTIAL_PREFIX = "rivet1";
const CREDENTIAL_VERSION = 1;
const PROOF_PREFIX = "rivet-auth-v1";
const MAX_CREDENTIAL_TTL_SECONDS = 300;
const CLOCK_SKEW_SECONDS = 60;
// Must match AGENT_ACTIONS in js/agent-core.js and server/src/agents.js: a credential
// carrying anything not listed here is refused by every browser.
export const AGENT_CAPABILITIES = Object.freeze(["look", "self", "map", "walk_to", "stop", "wave", "say", "jump", "interact"]);

export class AuthClientError extends Error {
  constructor(code, message = code, { status = 0, cause } = {}) {
    super(message);
    this.name = "AuthClientError";
    this.code = code;
    this.status = status;
    if (cause) this.cause = cause;
  }
}

export const b64 = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const unb64 = (value) => {
  if (typeof value !== "string" || !value || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("bad base64url");
  }
  const bin = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  if (b64(bytes) !== value) throw new Error("bad base64url");
  return bytes;
};

export function randomNonce(bytes = 24) {
  return b64(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function generatePlayerKey() {
  const secretBytes = crypto.getRandomValues(new Uint8Array(32));
  const publicKey = b64(await getPublicKeyAsync(secretBytes));
  return { secret: b64(secretBytes), publicKey };
}

export async function publicKeyForSecret(secret) {
  try {
    return b64(await getPublicKeyAsync(unb64(secret)));
  } catch {
    throw new AuthClientError("invalid_player_key");
  }
}

function isRawPublicKey(value) {
  try {
    return unb64(value).length === 32;
  } catch {
    return false;
  }
}

export function exchangeMessage(audience, ticket) {
  return [PROOF_PREFIX, "exchange", audience, ticket].join("|");
}

export function refreshMessage(audience, challengeId, nonce, refreshToken) {
  return [PROOF_PREFIX, "refresh", audience, challengeId, nonce, refreshToken].join("|");
}

export function revokeMessage(audience, challengeId, nonce, refreshToken) {
  return [PROOF_PREFIX, "revoke", audience, challengeId, nonce, refreshToken].join("|");
}

export function peerPopMessage(audience, credentialId, verifierPeerId, proverPeerId, nonce) {
  return [PROOF_PREFIX, "pop", audience, credentialId, verifierPeerId, proverPeerId, nonce].join("|");
}

export function presenceHeartbeatMessage(audience, credentialId, presenceId, issuedAt) {
  return [PROOF_PREFIX, "presence", audience, credentialId, presenceId, issuedAt].join("|");
}

export function presenceDisconnectMessage(audience, credentialId, presenceId, issuedAt) {
  return [PROOF_PREFIX, "presence-disconnect", audience, credentialId, presenceId, issuedAt].join("|");
}

export function presenceListMessage(audience, credentialId, issuedAt) {
  return [PROOF_PREFIX, "presence-list", audience, credentialId, issuedAt].join("|");
}

export function hiveCatalogMessage(audience, credentialId, issuedAt) {
  return [PROOF_PREFIX, "hive-catalog", audience, credentialId, issuedAt].join("|");
}

export function hiveVenueMessage(
  audience,
  credentialId,
  issuedAt,
  action,
  venueId,
  sessionId,
  payloadDigest,
) {
  return [
    PROOF_PREFIX,
    "hive-venue",
    audience,
    credentialId,
    issuedAt,
    action,
    venueId ?? "",
    sessionId ?? "",
    payloadDigest,
  ].join("|");
}

export function worksSubmitMessage(
  audience,
  credentialId,
  issuedAt,
  idempotencyKey,
  submissionDigest,
) {
  return [
    PROOF_PREFIX,
    "works-submit",
    audience,
    credentialId,
    issuedAt,
    idempotencyKey,
    submissionDigest,
  ].join("|");
}

export function worldMessage(audience, credentialId, issuedAt, action, payloadDigest) {
  return [
    PROOF_PREFIX,
    "world",
    audience,
    credentialId,
    issuedAt,
    action,
    payloadDigest,
  ].join("|");
}

export function agentExchangeMessage(audience, agentId, playerPublicKey, issuedAt) {
  return [
    PROOF_PREFIX,
    "agent-exchange",
    audience,
    agentId,
    playerPublicKey,
    issuedAt,
  ].join("|");
}

export function stableWorldStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableWorldStringify(item === undefined ? null : item)).join(",")}]`;
  }
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableWorldStringify(value[key])}`).join(",")}}`;
}

export async function worldPayloadDigest(payload = {}) {
  const bytes = new TextEncoder().encode(stableWorldStringify(payload));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signText(secret, message) {
  try {
    return b64(await signAsync(enc.encode(message), unb64(secret)));
  } catch {
    throw new AuthClientError("invalid_player_key");
  }
}

export const signExchangeProof = (secret, audience, ticket) =>
  signText(secret, exchangeMessage(audience, ticket));

export const signRefreshProof = (secret, audience, challengeId, nonce, refreshToken) =>
  signText(secret, refreshMessage(audience, challengeId, nonce, refreshToken));

export const signRevokeProof = (secret, audience, challengeId, nonce, refreshToken) =>
  signText(secret, revokeMessage(audience, challengeId, nonce, refreshToken));

export const signPeerPop = (secret, audience, credentialId, verifierPeerId, proverPeerId, nonce) =>
  signText(secret, peerPopMessage(audience, credentialId, verifierPeerId, proverPeerId, nonce));


export const signPresenceHeartbeat = (secret, audience, credentialId, presenceId, issuedAt) =>
  signText(secret, presenceHeartbeatMessage(audience, credentialId, presenceId, issuedAt));

export const signPresenceDisconnect = (secret, audience, credentialId, presenceId, issuedAt) =>
  signText(secret, presenceDisconnectMessage(audience, credentialId, presenceId, issuedAt));

export const signPresenceList = (secret, audience, credentialId, issuedAt) =>
  signText(secret, presenceListMessage(audience, credentialId, issuedAt));

export const signHiveCatalogProof = (secret, audience, credentialId, issuedAt) =>
  signText(secret, hiveCatalogMessage(audience, credentialId, issuedAt));

export const signHiveVenueProof = (
  secret,
  audience,
  credentialId,
  issuedAt,
  action,
  venueId,
  sessionId,
  payloadDigest,
) =>
  signText(
    secret,
    hiveVenueMessage(
      audience,
      credentialId,
      issuedAt,
      action,
      venueId,
      sessionId,
      payloadDigest,
    ),
  );

export const signWorksSubmitProof = (
  secret,
  audience,
  credentialId,
  issuedAt,
  idempotencyKey,
  submissionDigest,
) =>
  signText(
    secret,
    worksSubmitMessage(audience, credentialId, issuedAt, idempotencyKey, submissionDigest),
  );

export const signWorldProof = (secret, audience, credentialId, issuedAt, action, payloadDigest) =>
  signText(secret, worldMessage(audience, credentialId, issuedAt, action, payloadDigest));

export const signAgentExchangeProof = (
  secret,
  audience,
  agentId,
  playerPublicKey,
  issuedAt,
) =>
  signText(secret, agentExchangeMessage(audience, agentId, playerPublicKey, issuedAt));

export async function verifyPlayerProof(publicKey, message, signature) {
  try {
    const pub = unb64(publicKey);
    const sig = unb64(signature);
    if (pub.length !== 32 || sig.length !== 64) return false;
    return await verifyAsync(sig, enc.encode(message), pub);
  } catch {
    return false;
  }
}

export async function verifyCredential(
  credential,
  {
    issuer,
    audience,
    keyId,
    publicKey,
    expectedPlayerPublicKey,
    now = Date.now(),
    maxTtlSeconds = MAX_CREDENTIAL_TTL_SECONDS,
    clockSkewSeconds = CLOCK_SKEW_SECONDS,
  } = {},
) {
  const fail = (code) => {
    throw new AuthClientError(code);
  };
  if (typeof credential !== "string" || credential.length === 0 || credential.length > 4096) {
    fail("invalid_credential");
  }
  const parts = credential.split(".");
  if (parts.length !== 3 || parts[0] !== CREDENTIAL_PREFIX) fail("invalid_credential");
  const [, encodedPayload, encodedSignature] = parts;
  let payload;
  try {
    payload = JSON.parse(dec.decode(unb64(encodedPayload)));
  } catch {
    fail("invalid_credential");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) fail("invalid_credential");
  if (payload.v !== CREDENTIAL_VERSION) fail("unsupported_credential_version");
  if (typeof payload.kid !== "string" || payload.kid !== keyId) fail("unknown_key");
  if (payload.iss !== issuer) fail("wrong_issuer");
  if (payload.aud !== audience) fail("wrong_audience");
  const signingInput = `${CREDENTIAL_PREFIX}.${encodedPayload}`;
  if (!(await verifyPlayerProof(publicKey, signingInput, encodedSignature))) fail("bad_signature");
  if (typeof payload.sub !== "string" || !payload.sub) fail("invalid_subject");
  if (typeof payload.name !== "string" || payload.name.length > 64) fail("invalid_name");
  if (payload.kind !== undefined && payload.kind !== "human" && payload.kind !== "agent") {
    fail("invalid_credential_kind");
  }
  if (payload.kind === "agent") {
    if (typeof payload.agentId !== "string" || !/^[a-z][a-z0-9._-]{1,31}$/.test(payload.agentId)) {
      fail("invalid_agent_id");
    }
    if (payload.sub !== `agent:${payload.agentId}`) fail("invalid_subject");
    if (
      !Array.isArray(payload.capabilities) ||
      payload.capabilities.length > AGENT_CAPABILITIES.length ||
      new Set(payload.capabilities).size !== payload.capabilities.length ||
      !payload.capabilities.every(
        (cap) => typeof cap === "string" && AGENT_CAPABILITIES.includes(cap),
      )
    ) {
      fail("invalid_capabilities");
    }
  } else if (payload.agentId !== undefined || payload.capabilities !== undefined) {
    fail("invalid_credential_kind");
  }
  if (typeof payload.jti !== "string" || !payload.jti || payload.jti.length > 128) {
    fail("invalid_credential_id");
  }
  if (!isRawPublicKey(payload.pub)) fail("invalid_player_key");
  if (expectedPlayerPublicKey && payload.pub !== expectedPlayerPublicKey) {
    fail("player_key_mismatch");
  }
  if (!Number.isInteger(payload.iat) || !Number.isInteger(payload.exp)) fail("invalid_credential");
  if (payload.exp <= payload.iat) fail("invalid_credential");
  if (payload.exp - payload.iat > maxTtlSeconds) fail("credential_too_long_lived");
  const nowSeconds = Math.floor(now / 1000);
  if (payload.iat > nowSeconds + clockSkewSeconds) fail("credential_not_yet_valid");
  if (payload.exp <= nowSeconds) fail("credential_expired");
  return payload;
}

function isSecureAuthUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

function authBase(auth) {
  const base = typeof auth?.AUTH_BASE_URL === "string" ? auth.AUTH_BASE_URL.trim().replace(/\/+$/, "") : "";
  if (!base || !isSecureAuthUrl(base)) throw new AuthClientError("not_configured");
  return base;
}

export function validateDiscordConfig(auth) {
  if (!auth || typeof auth !== "object") return "Discord sign-in is not configured for this town.";
  for (const name of ["AUTH_BASE_URL", "ISSUER", "AUDIENCE", "ISSUER_KEY_ID", "ISSUER_PUBLIC_KEY"]) {
    if (typeof auth[name] !== "string" || !auth[name].trim()) {
      return "Discord sign-in is not configured correctly for this town.";
    }
  }
  if (!isSecureAuthUrl(auth.AUTH_BASE_URL)) {
    return "The Discord sign-in address must use https (http is allowed only on localhost).";
  }
  if (!isRawPublicKey(auth.ISSUER_PUBLIC_KEY)) {
    return "The Discord sign-in issuer key is not valid.";
  }
  return null;
}

export function startUrl(auth, playerPublicKey, returnUrl) {
  const base = authBase(auth);
  if (!isRawPublicKey(playerPublicKey)) throw new AuthClientError("invalid_player_key");
  if (typeof returnUrl !== "string" || !returnUrl) throw new AuthClientError("not_configured");
  const url = new URL(`${base}/auth/discord/start`);
  url.searchParams.set("player_pub", playerPublicKey);
  url.searchParams.set("return", returnUrl);
  return url.toString();
}

export function parseAuthHash(hash) {
  if (typeof hash !== "string" || !hash.startsWith("#")) return null;
  const params = new URLSearchParams(hash.slice(1));
  if (params.has("rivet_auth_error")) return { error: params.get("rivet_auth_error") };
  if (params.has("rivet_auth")) return { ticket: params.get("rivet_auth") };
  return null;
}

async function requestJson(url, { method = "GET", body, fetchImpl = globalThis.fetch, timeoutMs = 8000, keepalive = false, signal = null } = {}) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    try {
      response = await fetchImpl(url, {
        method,
        headers: {
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        ...(keepalive ? { keepalive: true } : {}),
      });
    } catch (error) {
      throw new AuthClientError(signal?.aborted ? "request_aborted" : "service_offline", undefined, { cause: error });
    }
    let data = null;
    const text = await response.text().catch(() => "");
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!response.ok) {
      const code = typeof data?.error === "string" ? data.error : `http_${response.status}`;
      throw new AuthClientError(code, code, { status: response.status });
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new AuthClientError("bad_response");
    }
    return data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.("abort", onAbort);
  }
}

export async function checkService({ auth, fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  try {
    const data = await requestJson(`${authBase(auth)}/health`, { fetchImpl, timeoutMs });
    if (data.ok !== true) throw new AuthClientError("service_offline");
    return true;
  } catch (error) {
    if (error instanceof AuthClientError && error.code === "not_configured") throw error;
    throw new AuthClientError("service_offline", undefined, { cause: error });
  }
}

async function validateSession(data, { auth, publicKey, now = Date.now() }) {
  if (!data || typeof data !== "object") throw new AuthClientError("bad_response");
  if (typeof data.credential !== "string") throw new AuthClientError("bad_response");
  if (typeof data.refreshToken !== "string" || !/^[A-Za-z0-9_-]{20,256}$/.test(data.refreshToken)) {
    throw new AuthClientError("bad_response");
  }
  let payload;
  try {
    payload = await verifyCredential(data.credential, {
      issuer: auth.ISSUER,
      audience: auth.AUDIENCE,
      keyId: auth.ISSUER_KEY_ID,
      publicKey: auth.ISSUER_PUBLIC_KEY,
      expectedPlayerPublicKey: publicKey,
      now,
    });
  } catch (error) {
    if (error instanceof AuthClientError && error.code === "credential_expired") {
      throw error;
    }
    throw new AuthClientError("bad_response", "Credential verification failed", { cause: error });
  }
  if (data.credentialId !== undefined && data.credentialId !== payload.jti) {
    throw new AuthClientError("bad_response");
  }
  if (data.issuer !== undefined && data.issuer !== auth.ISSUER) throw new AuthClientError("bad_response");
  if (data.audience !== undefined && data.audience !== auth.AUDIENCE) {
    throw new AuthClientError("bad_response");
  }
  if (data.resident && (data.resident.id !== payload.sub || data.resident.displayName !== payload.name)) {
    throw new AuthClientError("bad_response");
  }
  const matchmaking = data.matchmaking;
  if (
    !matchmaking ||
    typeof matchmaking.appId !== "string" ||
    !matchmaking.appId ||
    typeof matchmaking.roomId !== "string" ||
    !matchmaking.roomId ||
    typeof matchmaking.password !== "string" ||
    !matchmaking.password
  ) {
    throw new AuthClientError("bad_response");
  }
  const kind = payload.kind === "agent" ? "agent" : "human";
  if (kind === "agent") {
    if (!data.agent || data.agent.id !== payload.agentId) throw new AuthClientError("bad_response");
    if (
      !Array.isArray(data.agent.capabilities) ||
      data.agent.capabilities.length !== payload.capabilities.length ||
      !data.agent.capabilities.every((cap) => payload.capabilities.includes(cap))
    ) {
      throw new AuthClientError("bad_response");
    }
  }
  return {
    credential: data.credential,
    payload,
    refreshToken: data.refreshToken,
    resident: { id: payload.sub, displayName: payload.name },
    kind,
    agentId: payload.agentId ?? null,
    capabilities: kind === "agent" ? [...payload.capabilities] : [],
    matchmaking: {
      appId: matchmaking.appId,
      roomId: matchmaking.roomId,
      password: matchmaking.password,
    },
    expiresAt: payload.exp * 1000,
  };
}

export async function exchangeTicket({
  auth,
  secret,
  publicKey,
  ticket,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  now = Date.now(),
}) {
  if (typeof ticket !== "string" || !ticket) throw new AuthClientError("invalid_ticket");
  const signature = await signExchangeProof(secret, auth.AUDIENCE, ticket);
  const data = await requestJson(`${authBase(auth)}/auth/exchange`, {
    method: "POST",
    body: { ticket, signature },
    fetchImpl,
    timeoutMs,
  });
  return validateSession(data, { auth, publicKey, now });
}

/** Operator-provisioned AI resident exchange: agent secret + fresh player key. */
export async function createAgentSession({
  auth,
  agentId,
  agentSecret,
  secret,
  publicKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  now = Date.now(),
}) {
  if (typeof agentId !== "string" || !/^[a-z][a-z0-9._-]{1,31}$/.test(agentId)) {
    throw new AuthClientError("invalid_agent_id");
  }
  if (typeof agentSecret !== "string" || !agentSecret) {
    throw new AuthClientError("invalid_agent_credentials");
  }
  const issuedAt = Math.trunc(now);
  const signature = await signAgentExchangeProof(
    secret,
    auth.AUDIENCE,
    agentId,
    publicKey,
    issuedAt,
  );
  const data = await requestJson(`${authBase(auth)}/agent/exchange`, {
    method: "POST",
    body: { agentId, agentSecret, playerPublicKey: publicKey, issuedAt, signature },
    fetchImpl,
    timeoutMs,
  });
  const session = await validateSession(data, { auth, publicKey, now });
  if (session.kind !== "agent" || session.agentId !== agentId) {
    throw new AuthClientError("bad_response");
  }
  return session;
}

export async function refreshSession({
  auth,
  secret,
  publicKey,
  refreshToken,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  now = Date.now(),
}) {
  if (typeof refreshToken !== "string" || !refreshToken) throw new AuthClientError("invalid_session");
  const challenge = await requestJson(`${authBase(auth)}/auth/challenge`, {
    method: "POST",
    body: { playerPublicKey: publicKey, purpose: "refresh" },
    fetchImpl,
    timeoutMs,
  });
  if (
    typeof challenge.challengeId !== "string" ||
    typeof challenge.nonce !== "string" ||
    !challenge.challengeId ||
    !challenge.nonce
  ) {
    throw new AuthClientError("bad_response");
  }
  const signature = await signRefreshProof(
    secret,
    auth.AUDIENCE,
    challenge.challengeId,
    challenge.nonce,
    refreshToken,
  );
  const data = await requestJson(`${authBase(auth)}/auth/refresh`, {
    method: "POST",
    body: { refreshToken, challengeId: challenge.challengeId, signature },
    fetchImpl,
    timeoutMs,
  });
  return validateSession(data, { auth, publicKey, now });
}

export async function revokeSession({
  auth,
  secret,
  publicKey,
  refreshToken,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
}) {
  const challenge = await requestJson(`${authBase(auth)}/auth/challenge`, {
    method: "POST",
    body: { playerPublicKey: publicKey, purpose: "revoke" },
    fetchImpl,
    timeoutMs,
  });
  const signature = await signRevokeProof(
    secret,
    auth.AUDIENCE,
    challenge.challengeId,
    challenge.nonce,
    refreshToken,
  );
  return requestJson(`${authBase(auth)}/auth/revoke`, {
    method: "POST",
    body: { refreshToken, challengeId: challenge.challengeId, signature },
    fetchImpl,
    timeoutMs,
  });
}

function validPresenceId(presenceId) {
  return typeof presenceId === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(presenceId);
}

export async function sendPresenceHeartbeat({
  auth,
  secret,
  credential,
  credentialId,
  presenceId,
  fetchImpl = globalThis.fetch,
  timeoutMs = 4000,
  now = Date.now(),
}) {
  if (typeof credential !== "string" || !credential) {
    throw new AuthClientError("invalid_credential");
  }
  if (typeof credentialId !== "string" || !credentialId) {
    throw new AuthClientError("invalid_credential");
  }
  if (!validPresenceId(presenceId)) throw new AuthClientError("invalid_presence_id");
  const issuedAt = Math.trunc(now);
  const signature = await signPresenceHeartbeat(
    secret,
    auth.AUDIENCE,
    credentialId,
    presenceId,
    issuedAt,
  );
  const data = await requestJson(`${authBase(auth)}/presence/heartbeat`, {
    method: "POST",
    body: { credential, presenceId, issuedAt, signature },
    fetchImpl,
    timeoutMs,
  });
  if (data.ok !== true || typeof data.expiresAt !== "string") {
    throw new AuthClientError("bad_response");
  }
  return data;
}

export async function sendPresenceDisconnect({
  auth,
  secret,
  credential,
  credentialId,
  presenceId,
  fetchImpl = globalThis.fetch,
  timeoutMs = 4000,
  now = Date.now(),
  keepalive = typeof window !== "undefined",
}) {
  if (typeof credential !== "string" || !credential) {
    throw new AuthClientError("invalid_credential");
  }
  if (typeof credentialId !== "string" || !credentialId) {
    throw new AuthClientError("invalid_credential");
  }
  if (!validPresenceId(presenceId)) throw new AuthClientError("invalid_presence_id");
  const issuedAt = Math.trunc(now);
  const signature = await signPresenceDisconnect(
    secret,
    auth.AUDIENCE,
    credentialId,
    presenceId,
    issuedAt,
  );
  const data = await requestJson(`${authBase(auth)}/presence/disconnect`, {
    method: "POST",
    body: { credential, presenceId, issuedAt, signature },
    fetchImpl,
    timeoutMs,
    keepalive,
  });
  if (data.ok !== true) throw new AuthClientError("bad_response");
  return data;
}

export async function listPresence({
  auth,
  secret,
  credential,
  credentialId,
  fetchImpl = globalThis.fetch,
  timeoutMs = 4000,
  now = Date.now(),
}) {
  if (typeof credential !== "string" || !credential) {
    throw new AuthClientError("invalid_credential");
  }
  if (typeof credentialId !== "string" || !credentialId) {
    throw new AuthClientError("invalid_credential");
  }
  const issuedAt = Math.trunc(now);
  const signature = await signPresenceList(secret, auth.AUDIENCE, credentialId, issuedAt);
  const data = await requestJson(`${authBase(auth)}/presence/list`, {
    method: "POST",
    body: { credential, issuedAt, signature },
    fetchImpl,
    timeoutMs,
  });
  if (
    data.ok !== true ||
    !Number.isInteger(data.count) ||
    !Array.isArray(data.residents)
  ) {
    throw new AuthClientError("bad_response");
  }
  return data;
}

export async function fetchHiveCatalog({
  auth,
  secret,
  credential,
  credentialId,
  query = "",
  page = 1,
  pageSize = 12,
  sort = "newest",
  force = false,
  fetchImpl = globalThis.fetch,
  timeoutMs = 6000,
  now = Date.now(),
}) {
  if (typeof credential !== "string" || !credential) throw new AuthClientError("invalid_credential");
  if (typeof credentialId !== "string" || !credentialId) throw new AuthClientError("invalid_credential");
  const issuedAt = Math.trunc(now);
  const signature = await signHiveCatalogProof(secret, auth.AUDIENCE, credentialId, issuedAt);
  const data = await requestJson(`${authBase(auth)}/hive/catalog`, {
    method: "POST",
    body: {
      credential,
      issuedAt,
      signature,
      query: String(query ?? "").slice(0, 80),
      page: Number.isInteger(page) ? page : 1,
      pageSize: Number.isInteger(pageSize) ? pageSize : 12,
      sort: sort === "title" ? "title" : "newest",
      force: force === true,
    },
    fetchImpl,
    timeoutMs,
  });
  if (data.ok !== true || !Array.isArray(data.releases)) {
    throw new AuthClientError("bad_response");
  }
  return data;
}

export async function fetchHiveVenue({
  auth,
  secret,
  credential,
  credentialId,
  action,
  venueId,
  sessionId = "",
  payload = {},
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  now = Date.now(),
  signal = null,
}) {
  if (typeof credential !== "string" || !credential) throw new AuthClientError("invalid_credential");
  if (typeof credentialId !== "string" || !credentialId) throw new AuthClientError("invalid_credential");
  if (typeof action !== "string" || !action) throw new AuthClientError("invalid_action");
  if (typeof venueId !== "string" || !venueId) throw new AuthClientError("unknown_venue");
  const issuedAt = Math.trunc(now);
  const payloadDigest = await worldPayloadDigest(payload ?? {});
  const signature = await signHiveVenueProof(
    secret,
    auth.AUDIENCE,
    credentialId,
    issuedAt,
    action,
    venueId,
    sessionId,
    payloadDigest,
  );
  return requestJson(`${authBase(auth)}/hive/venue`, {
    method: "POST",
    body: {
      contract: HIVE_VENUE_CONTRACT_VERSION,
      credential,
      issuedAt,
      signature,
      action,
      venueId,
      sessionId,
      payload,
    },
    fetchImpl,
    timeoutMs,
    signal,
  });
}

export async function worldRequest({
  auth,
  secret,
  credential,
  credentialId,
  action,
  path = "/world/state",
  payload = {},
  fetchImpl = globalThis.fetch,
  timeoutMs = 6000,
  now = Date.now(),
}) {
  if (typeof credential !== "string" || !credential) throw new AuthClientError("invalid_credential");
  if (typeof credentialId !== "string" || !credentialId) throw new AuthClientError("invalid_credential");
  if (typeof action !== "string" || !action) throw new AuthClientError("invalid_action");
  const issuedAt = Math.trunc(now);
  const payloadDigest = await worldPayloadDigest(payload ?? {});
  const signature = await signWorldProof(
    secret,
    auth.AUDIENCE,
    credentialId,
    issuedAt,
    action,
    payloadDigest,
  );
  const data = await requestJson(`${authBase(auth)}${path}`, {
    method: "POST",
    body: { credential, issuedAt, action, payload: payload ?? {}, signature },
    fetchImpl,
    timeoutMs,
  });
  if (data.ok !== true) throw new AuthClientError("bad_response");
  return data;
}

export async function listWorksIssues({
  auth,
  query = "",
  limit = 10,
  fetchImpl = globalThis.fetch,
  timeoutMs = 6000,
}) {
  const url = new URL(`${authBase(auth)}/works/issues`);
  if (query) url.searchParams.set("query", String(query).slice(0, 80));
  url.searchParams.set("limit", String(Math.max(1, Math.min(20, limit))));
  const data = await requestJson(url.toString(), { fetchImpl, timeoutMs });
  if (data.ok !== true || !Array.isArray(data.issues)) {
    throw new AuthClientError("bad_response");
  }
  return data;
}

export async function submitWorksIssue({
  auth,
  secret,
  credential,
  credentialId,
  submission,
  idempotencyKey,
  submissionDigest,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  now = Date.now(),
}) {
  if (typeof credential !== "string" || !credential) throw new AuthClientError("invalid_credential");
  if (typeof credentialId !== "string" || !credentialId) throw new AuthClientError("invalid_credential");
  if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(idempotencyKey)) {
    throw new AuthClientError("invalid_idempotency_key");
  }
  if (typeof submissionDigest !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(submissionDigest)) {
    throw new AuthClientError("invalid_submission");
  }
  const issuedAt = Math.trunc(now);
  const signature = await signWorksSubmitProof(
    secret,
    auth.AUDIENCE,
    credentialId,
    issuedAt,
    idempotencyKey,
    submissionDigest,
  );
  const data = await requestJson(`${authBase(auth)}/works/issues`, {
    method: "POST",
    body: { credential, issuedAt, signature, idempotencyKey, submissionDigest, submission },
    fetchImpl,
    timeoutMs,
  });
  if (
    data.ok !== true ||
    !data.issue ||
    !Number.isInteger(data.issue.number) ||
    typeof data.issue.htmlUrl !== "string"
  ) {
    throw new AuthClientError("bad_response");
  }
  return data;
}

export function credentialNeedsRefresh(payload, now = Date.now(), marginMs = 60_000) {
  return !payload || payload.exp * 1000 - marginMs <= now;
}

export function describeAuthError(code) {
  return (
    {
      discord_denied: "Discord sign-in was cancelled.",
      role_required: "Your Discord account doesn't have the Rivet role in this town's server.",
      guild_required: "Your Discord account isn't in this town's Discord server.",
      membership_pending: "Your Discord membership is still pending approval.",
      oauth_failed: "Discord sign-in failed. Please try again.",
      auth_unavailable: "The sign-in service is unavailable right now. Try again shortly.",
      service_offline: "Can't reach the sign-in service. Check your connection and try again.",
      invalid_ticket: "That sign-in link expired or was already used. Start again.",
      invalid_state: "That sign-in link expired or didn't match this browser. Start again.",
      invalid_proof: "That sign-in could not be verified. Start again.",
      invalid_session: "Your session expired. Sign in with Discord again.",
      reauth_required: "Your Discord session expired. Sign in with Discord again.",
      credential_expired: "Your resident credential expired. Sign in again.",
      invalid_player_key: "This browser's resident key is damaged. Sign in again.",
      rate_limited: "Too many sign-in attempts. Wait a moment and try again.",
      not_configured: "Discord sign-in is not configured for this town.",
      invite_disabled: "This town uses Discord sign-in; invitation links aren't accepted here.",
      wrong_audience: "That credential is for a different town.",
      wrong_issuer: "That credential came from a different sign-in service.",
      bad_response: "The sign-in service returned an unexpected response. Try again.",
      library_disabled: "Grommet's Hive library integration is disabled.",
      library_unavailable: "Grommet's Hive library is unavailable right now.",
      invalid_catalog: "The Hive library returned a catalog Rivet could not read.",
      works_disabled: "Rivet Works is disabled on this deployment.",
      works_not_configured: "Issue submission is not configured yet.",
      duplicate_submission: "That report was just submitted. Wait a moment or change it.",
      idempotency_conflict: "That submission changed. Preview it again.",
      github_unavailable: "GitHub is unavailable right now. Nothing was submitted.",
      github_auth_failed: "GitHub authorization failed. Nothing was submitted.",
      github_rate_limited: "GitHub is rate-limiting requests. Wait a moment.",
      github_rejected: "GitHub rejected the report. Check the fields.",
      invalid_submission: "The report was not valid. Preview it again.",
      invalid_idempotency_key: "The report attempt was invalid. Preview it again.",
      world_disabled: "Durable town memory is disabled on this deployment.",
      live_world_mutations_disabled: "Construction and surprise scenarios are disabled on the live profile.",
      live_mining_disabled: "Mining is disabled on the live profile until the owner commissions it.",
      rate_limited_world: "Too many world actions right now. Wait a moment.",
      cell_occupied: "That plot cell is already occupied.",
      plot_full: "The test plot has reached its object limit.",
      scenario_not_active: "The scenario is not active right now.",
      scenario_not_discovered: "Find and inspect the hidden entrance first.",
      nothing_to_undo: "There is nothing to undo.",
      nothing_to_rollback: "There is nothing to roll back.",
      invalid_look: "That look is not valid.",
      invalid_rivets: "That collectible progress is not valid.",
      invalid_journal_text: "Write at least a couple of characters.",
      invalid_category: "Choose a feedback category.",
      journal_not_found: "That journal entry was not found.",
      not_owner: "You can only remove your own placed object.",
      agent_access_disabled: "AI resident access is disabled on this deployment.",
      invalid_agent_credentials: "That AI resident secret was not accepted.",
      invalid_agent_id: "That AI resident id is not valid.",
      agent_not_found: "That AI resident is not registered.",
      agent_paused: "This AI resident is paused by the operator.",
      agent_revoked: "This AI resident has been revoked.",
      agent_scope_denied: "AI residents cannot use that human-only town integration.",
      capability_denied: "This AI resident is not granted that capability.",
      invalid_capabilities: "That AI resident credential has invalid capabilities.",
    }[code] ?? `Sign-in failed (${code || "unknown error"}). Try again.`
  );
}
