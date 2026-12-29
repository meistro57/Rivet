// filename: server/src/contract.js
// The authentication contract shared with Mission 02 (browser login and peer
// verification). Every proof signs UTF-8 ASCII with | separators.
//
// Credentials look like: rivet1.<payload_b64url>.<signature_b64url>
// The Ed25519 signature covers the ASCII bytes of "rivet1.<payload_b64url>".

export const CREDENTIAL_PREFIX = "rivet1";
export const CREDENTIAL_VERSION = 1;
export const PROOF_PREFIX = "rivet-auth-v1";
export const OAUTH_SCOPES = "identify guilds.members.read";
export const OAUTH_COOKIE_NAME = "rivet_oauth";

export function exchangeMessage(audience, ticket) {
  return [PROOF_PREFIX, "exchange", audience, ticket].join("|");
}

export function refreshMessage(audience, challengeId, nonce, refreshToken) {
  return [PROOF_PREFIX, "refresh", audience, challengeId, nonce, refreshToken].join("|");
}

export function revokeMessage(audience, challengeId, nonce, refreshToken) {
  return [PROOF_PREFIX, "revoke", audience, challengeId, nonce, refreshToken].join("|");
}

/**
 * Fresh peer-to-peer proof of possession for Mission 02.
 * The verifier sends `nonce`; the prover signs with the credential's bound
 * player key. The peer ids are the WebRTC/Trystero ids of the two browsers.
 */
export function peerPopMessage(audience, credentialId, verifierPeerId, proverPeerId, nonce) {
  return [PROOF_PREFIX, "pop", audience, credentialId, verifierPeerId, proverPeerId, nonce].join("|");
}

/**
 * Mission 03 proof of possession: a browser proves it still holds the player
 * key bound to its short-lived credential before refreshing or removing live
 * presence. `presenceId` is a per-tab random value, not a resident identity.
 */
export function presenceHeartbeatMessage(audience, credentialId, presenceId, issuedAt) {
  return [PROOF_PREFIX, "presence", audience, credentialId, presenceId, issuedAt].join("|");
}

export function presenceDisconnectMessage(audience, credentialId, presenceId, issuedAt) {
  return [PROOF_PREFIX, "presence-disconnect", audience, credentialId, presenceId, issuedAt].join("|");
}

export function presenceListMessage(audience, credentialId, issuedAt) {
  return [PROOF_PREFIX, "presence-list", audience, credentialId, issuedAt].join("|");
}

/**
 * Mission 04 read-only integration proofs. The library and Works kiosks only
 * work for residents with an active, current credential bound to the browser
 * player key. The Works submission proof commits to the exact previewed
 * payload digest and idempotency key so a write cannot be altered in flight.
 */
export function hiveCatalogMessage(audience, credentialId, issuedAt) {
  return [PROOF_PREFIX, "hive-catalog", audience, credentialId, issuedAt].join("|");
}

/**
 * Venue-scoped private Hive interaction proof (issue #67). Binds the exact
 * action, venue, session and canonical payload digest so a message cannot be
 * replayed into another session or altered in flight.
 */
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

/**
 * Mission 05 durable world action proof. The payload digest is the base64url
 * SHA-256 of the canonical (sorted-key) JSON payload, binding the proof to the
 * exact action and mutation fields including idempotency keys.
 */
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

/**
 * Operator-provisioned AI resident exchange proof. The agent secret
 * authenticates the resident; the Ed25519 player key proof binds the issued
 * credential to the runner's fresh browser key.
 */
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
