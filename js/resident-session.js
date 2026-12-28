// filename: js/resident-session.js
// Pure decisions for the local Discord resident session and peer refusals.
// Kept DOM-free so the lifecycle can be tested outside a browser.

export const RESIDENCE_END_CODES = new Set([
  "role_required",
  "guild_required",
  "membership_pending",
  "reauth_required",
  "invalid_session",
  "invalid_proof",
  "agent_access_disabled",
  "agent_not_found",
  "agent_paused",
  "agent_revoked",
]);

export const TOKEN_CLEAR_CODES = new Set([
  ...RESIDENCE_END_CODES,
  "invalid_ticket",
  "invalid_state",
]);

/** Keep the tab's player key material on every refreshed/exchanged session. */
export function attachResidentKey(session, keys) {
  if (
    typeof keys?.secret !== "string" ||
    !keys.secret ||
    typeof keys?.publicKey !== "string" ||
    !keys.publicKey
  ) {
    const error = new Error("invalid_player_key");
    error.code = "invalid_player_key";
    throw error;
  }
  return { ...session, secret: keys.secret, publicKey: keys.publicKey };
}

export function credentialExpired(payload, now = Date.now()) {
  const exp = payload?.exp;
  return !Number.isFinite(exp) || now >= exp * 1000;
}

/** Trusted local auth outcomes that must end the residence, or null to keep trying. */
export function residenceFailureReason({ code, payload, now = Date.now() } = {}) {
  if (RESIDENCE_END_CODES.has(code)) return code;
  if (credentialExpired(payload, now)) return "credential_expired";
  return null;
}

/** Refusals in Discord mode are connection-local; legacy ledger notices stay as-is. */
export function classifyRefusal(reason, mode = "invite") {
  const normalized = ["void", "used", "invalid", "expired", "wrong-town"].includes(reason)
    ? reason
    : "invalid";
  if (mode === "discord") {
    return {
      peerLocal: true,
      localSession: false,
      clearCredentials: false,
      reason: normalized,
      notice: "Another player couldn't verify this connection. You're still signed in.",
    };
  }
  const notices = {
    void: "Your pass was cancelled by someone further up your invite chain. Other players can't see you now.",
    used: "Someone here says your invite was already used by another person, so they can't let you in. Ask for a new one. If you're moving devices, use your pass link instead.",
    invalid: "Another player's browser couldn't check your pass. One of you may have an old version of the page, so try reloading.",
  };
  return {
    peerLocal: false,
    localSession: false,
    clearCredentials: false,
    reason: normalized,
    notice: notices[normalized] ?? "Your residence couldn't be verified. Sign in with Discord again.",
  };
}
