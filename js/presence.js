// filename: js/presence.js
// Browser-side presence health: signed heartbeats, bounded retry/backoff,
// visibility/network/renewal recovery and safe status diagnostics. No tokens,
// raw Discord ids or signed payloads are exposed in snapshots or logs.

import { sendPresenceDisconnect, sendPresenceHeartbeat } from "./discord-auth.js";

export const PRESENCE_INTERVAL_MS = 15_000;
export const PRESENCE_RETRY_MIN_MS = 2_000;
export const PRESENCE_RETRY_MAX_MS = 15_000;

export const PRESENCE_STATUS = Object.freeze({
  IDLE: "idle",
  CONNECTING: "connecting",
  CONFIRMED: "confirmed",
  RETRYING: "retrying",
  EXPIRED: "expired",
});

const STATUS_LABELS = {
  idle: "Not connected",
  connecting: "Connecting",
  confirmed: "Confirmed",
  retrying: "Retrying",
  expired: "Expired",
};

export function presenceStatusLabel(status) {
  return STATUS_LABELS[status] ?? "Retrying";
}

export function presenceErrorCategory(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  if (code === "credential_expired") return "credential";
  if (code === "invalid_player_key") return "key";
  if (["invalid_session", "reauth_required"].includes(code)) return "session";
  if (["invalid_proof", "invalid_presence_proof", "invalid_presence_id"].includes(code)) {
    return "proof";
  }
  if (code === "rate_limited") return "rate_limited";
  if (["service_offline", "auth_unavailable"].includes(code)) return "network";
  if (code === "bad_response" || (Number.isInteger(error?.status) && error.status >= 500)) {
    return "service";
  }
  return "other";
}

/** Short safe status text for the Resident panel, e.g. "Retrying (network)". */
export function describePresenceStatus(snapshot) {
  const status = snapshot?.status ?? PRESENCE_STATUS.IDLE;
  const category =
    snapshot?.errorCategory && ["retrying", "expired"].includes(status)
      ? ` (${snapshot.errorCategory})`
      : "";
  return `${presenceStatusLabel(status)}${category}`;
}

export function presenceStatusDetail(snapshot) {
  const status = snapshot?.status ?? PRESENCE_STATUS.IDLE;
  if (status === PRESENCE_STATUS.CONNECTING) {
    return "Contacting the town presence service for this tab.";
  }
  if (status === PRESENCE_STATUS.CONFIRMED) {
    return "Server-confirmed presence for this tab. Direct peer connections are separate.";
  }
  if (status === PRESENCE_STATUS.RETRYING) {
    const attempt = snapshot?.retryAttempt > 0 ? ` Attempt ${snapshot.retryAttempt}.` : "";
    return `Not confirmed by the server; retrying automatically.${attempt}`;
  }
  if (status === PRESENCE_STATUS.EXPIRED) {
    return "The presence credential expired. Credential renewal will restore it.";
  }
  return "Presence is not registered while outside town.";
}

function codedError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export class PresenceController {
  constructor({
    presenceId,
    getSession,
    getAuth = null,
    auth = null,
    sendHeartbeat = sendPresenceHeartbeat,
    sendDisconnect = sendPresenceDisconnect,
    now = Date.now,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
    intervalMs = PRESENCE_INTERVAL_MS,
    retryMinMs = PRESENCE_RETRY_MIN_MS,
    retryMaxMs = PRESENCE_RETRY_MAX_MS,
    onUpdate = () => {},
    logger = null,
  } = {}) {
    if (typeof presenceId !== "string" || !presenceId) {
      throw new Error("presenceId is required");
    }
    if (typeof getSession !== "function") throw new Error("getSession is required");
    this.presenceId = presenceId;
    this.getSession = getSession;
    this.getAuth = typeof getAuth === "function" ? getAuth : () => auth;
    this.sendHeartbeat = sendHeartbeat;
    this.sendDisconnect = sendDisconnect;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.intervalMs = intervalMs;
    this.retryMinMs = retryMinMs;
    this.retryMaxMs = retryMaxMs;
    this.onUpdate = onUpdate;
    this.logger = logger;

    this.active = false;
    this.status = PRESENCE_STATUS.IDLE;
    this.errorCategory = null;
    this.retryAttempt = 0;
    this.lastConfirmedAt = 0;
    this.expiresAt = 0;
    this.lastIssuedAt = 0;
    this.everRegistered = false;
    this.generation = 0;
    this.timer = null;
    this.inFlight = null;
    this.wakeAfterFlight = false;
  }

  snapshot() {
    return {
      status: this.status,
      errorCategory: this.errorCategory,
      retryAttempt: this.retryAttempt,
      lastConfirmedAt: this.lastConfirmedAt,
      expiresAt: this.expiresAt,
      active: this.active,
    };
  }

  #emit() {
    const snapshot = this.snapshot();
    try {
      this.onUpdate?.(snapshot);
    } catch {
      /* UI/diagnostics callbacks must not break presence */
    }
    if (this.logger) {
      try {
        this.logger(snapshot);
      } catch {
        /* logging must not break presence */
      }
    }
  }

  #update(status, errorCategory) {
    this.status = status;
    this.errorCategory = errorCategory;
    this.#emit();
  }

  #nextIssuedAt() {
    const wall = Math.trunc(this.now());
    const next = Math.max(this.lastIssuedAt + 1, Number.isFinite(wall) ? wall : 0);
    this.lastIssuedAt = next;
    return next;
  }

  #clearTimer() {
    if (this.timer === null) return;
    this.clearTimer(this.timer);
    this.timer = null;
  }

  #schedule(delay) {
    if (!this.active) return;
    this.#clearTimer();
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.#beat();
    }, delay);
  }

  start() {
    if (this.active) return this.wake();
    this.active = true;
    this.generation += 1;
    this.retryAttempt = 0;
    this.wakeAfterFlight = false;
    this.expiresAt = 0;
    this.#update(PRESENCE_STATUS.CONNECTING, null);
    return this.#beat();
  }

  wake() {
    if (!this.active) return Promise.resolve();
    this.#clearTimer();
    this.retryAttempt = 0;
    this.#update(PRESENCE_STATUS.CONNECTING, null);
    if (this.inFlight) {
      this.wakeAfterFlight = true;
      return this.inFlight;
    }
    return this.#beat();
  }

  #beat() {
    if (!this.active) return Promise.resolve();
    if (this.inFlight) {
      this.wakeAfterFlight = true;
      return this.inFlight;
    }
    const generation = this.generation;
    let session = null;
    try {
      session = this.getSession();
    } catch {
      session = null;
    }
    const issuedAt = this.#nextIssuedAt();
    let promise;
    promise = this.#performBeat(generation, session, issuedAt).finally(() => {
      if (this.inFlight !== promise) return;
      this.inFlight = null;
      if (this.active && this.wakeAfterFlight) {
        this.wakeAfterFlight = false;
        this.#clearTimer();
        void this.#beat();
      }
    });
    this.inFlight = promise;
    return promise;
  }

  async #performBeat(generation, session, issuedAt) {
    // Yield first so this.inFlight has been assigned before finally can run.
    await Promise.resolve();
    try {
      if (!session?.credential || !session?.payload?.jti) throw codedError("invalid_session");
      if (!session?.secret) throw codedError("invalid_player_key");
      const data = await this.sendHeartbeat({
        auth: this.getAuth(),
        secret: session.secret,
        credential: session.credential,
        credentialId: session.payload.jti,
        presenceId: this.presenceId,
        now: issuedAt,
      });
      if (!this.active || this.generation !== generation) return;
      const ttlMs =
        Number.isFinite(Number(data?.ttlSeconds)) && Number(data.ttlSeconds) > 0
          ? Number(data.ttlSeconds) * 1000
          : this.intervalMs * 3;
      this.everRegistered = true;
      this.retryAttempt = 0;
      this.lastConfirmedAt = this.now();
      this.expiresAt = this.lastConfirmedAt + ttlMs;
      this.#update(PRESENCE_STATUS.CONFIRMED, null);
      this.#schedule(this.intervalMs);
    } catch (error) {
      if (!this.active || this.generation !== generation) return;
      const category = presenceErrorCategory(error);
      if (category === "credential") {
        this.expiresAt = 0;
        this.retryAttempt = 0;
        this.#update(PRESENCE_STATUS.EXPIRED, category);
        this.#schedule(this.retryMaxMs);
        return;
      }
      this.retryAttempt += 1;
      const base = this.retryMinMs * 2 ** Math.min(this.retryAttempt - 1, 10);
      const floor = category === "rate_limited" ? 5_000 : this.retryMinMs;
      const delay = Math.min(this.retryMaxMs, Math.max(floor, base));
      this.#update(PRESENCE_STATUS.RETRYING, category);
      this.#schedule(delay);
    }
  }

  async stop() {
    const wasActive = this.active;
    this.active = false;
    this.generation += 1;
    this.#clearTimer();
    this.wakeAfterFlight = false;
    let session = null;
    try {
      session = this.getSession();
    } catch {
      session = null;
    }
    const shouldDisconnect =
      this.everRegistered &&
      Boolean(session?.credential) &&
      Boolean(session?.payload?.jti) &&
      Boolean(session?.secret);
    this.everRegistered = false;
    this.inFlight = null;
    if (wasActive || this.status !== PRESENCE_STATUS.IDLE) {
      this.#update(PRESENCE_STATUS.IDLE, null);
    }
    if (!shouldDisconnect) return;
    const issuedAt = this.#nextIssuedAt();
    try {
      await this.sendDisconnect({
        auth: this.getAuth(),
        secret: session.secret,
        credential: session.credential,
        credentialId: session.payload.jti,
        presenceId: this.presenceId,
        now: issuedAt,
      });
    } catch (error) {
      if (this.logger) {
        try {
          this.logger({ ...this.snapshot(), disconnectCategory: presenceErrorCategory(error) });
        } catch {
          /* ignore */
        }
      }
    }
  }
}
