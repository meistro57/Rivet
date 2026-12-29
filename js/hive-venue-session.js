// filename: js/hive-venue-session.js
// Client-side private conversation state machine for venue-scoped Hive
// interactions (issue #67). DOM-free and transport-injected so Node tests can
// drive start, stop, cancel, retry, reconnect, offline, sequence and expiry
// behavior. History lives in memory only: nothing is broadcast to town chat,
// written to localStorage, shared with peers or sent to another venue.

import {
  HIVE_VENUE_CONTRACT_VERSION,
  HIVE_VENUE_LIMITS,
  HiveVenueError,
  describeHiveVenueError,
  hiveVenueById,
  isHiveVenueSessionId,
  normalizeHiveVenueResponse,
  normalizeHiveVenueText,
  publicHiveVenueAgent,
} from "./hive-venues-core.js";

const LIVE = new Set(["starting", "active", "sending", "reconnecting"]);

function hexId(bytes = 18) {
  const data = new Uint8Array(bytes);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(data);
  else for (let i = 0; i < bytes; i += 1) data[i] = Math.floor(Math.random() * 256);
  return Array.from(data, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function errorCode(error) {
  if (typeof error?.code === "string" && error.code) return error.code;
  if (error?.name === "AbortError") return "request_aborted";
  return "service_offline";
}

export class HiveVenueSession {
  constructor({ venue, request, now = Date.now, onUpdate = null, idFactory = null } = {}) {
    const resolved = hiveVenueById(venue?.id ?? venue);
    if (!resolved) throw new HiveVenueError("unknown_venue");
    this.venue = resolved;
    this.request = request;
    this.now = now;
    this.onUpdate = typeof onUpdate === "function" ? onUpdate : null;
    this.idFactory = typeof idFactory === "function" ? idFactory : () => hexId(18);
    this.turn = 0;
    this.epoch = 0;
    this.controller = null;
    this.disposed = false;
    this.online = true;
    this.status = "idle";
    this.sessionId = null;
    this.messages = [];
    this.agent = publicHiveVenueAgent(resolved);
    this.provider = {
      id: "unknown",
      label: "Venue adapter not connected yet",
      live: false,
      mock: false,
    };
    this.connection = { status: "idle", label: "Not connected" };
    this.error = null;
    this.notice = null;
    this.pending = null;
    this.startRequestId = null;
    this.lastSeq = 0;
    this.expiresAt = 0;
    this.remainingMessages = HIVE_VENUE_LIMITS.maxMessagesPerSession;
  }

  snapshot() {
    const live = LIVE.has(this.status);
    return Object.freeze({
      venue: this.venue,
      contract: HIVE_VENUE_CONTRACT_VERSION,
      status: this.status,
      live,
      sessionId: this.sessionId,
      messages: Object.freeze(this.messages.map((message) => Object.freeze({ ...message }))),
      agent: this.agent,
      provider: Object.freeze({ ...this.provider }),
      connection: Object.freeze({ ...this.connection }),
      error: this.error,
      errorText: this.error ? describeHiveVenueError(this.error) : "",
      notice: this.notice,
      pending: this.pending ? Object.freeze({ ...this.pending }) : null,
      lastSeq: this.lastSeq,
      expiresAt: this.expiresAt,
      remainingMessages: this.remainingMessages,
      online: this.online,
      canStart: this.online && !live && (this.status !== "idle" || !this.sessionId),
      canStop: Boolean(this.sessionId) && live,
      canCancel: live,
      canRetry: Boolean(this.pending) || ["error", "offline", "disconnected"].includes(this.status),
      canReconnect: Boolean(this.sessionId) && ["error", "offline", "disconnected"].includes(this.status),
      canSend: Boolean(this.sessionId) && ["active", "offline"].includes(this.status) && !this.pending,
    });
  }

  #emit() {
    if (this.disposed) return;
    this.onUpdate?.(this.snapshot());
  }

  #newRequestId() {
    const id = String(this.idFactory());
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      this.turn += 1;
      return `rivet-turn-${String(this.turn).padStart(8, "0")}`.slice(0, 64);
    }
    return id;
  }

  #apply(response) {
    this.sessionId = response.session.id;
    this.lastSeq = response.session.lastSeq;
    this.expiresAt = response.session.expiresAt;
    this.remainingMessages = response.session.remainingMessages;
    this.messages = response.messages.map((message) => ({ ...message }));
    this.agent = response.agent;
    this.provider = { ...response.provider };
    this.connection = { ...response.connection };
  }

  async #call(action, payload = {}) {
    const epoch = this.epoch;
    const controller = new AbortController();
    this.controller = controller;
    try {
      const raw = await this.request({
        action,
        venueId: this.venue.id,
        sessionId: this.sessionId ?? "",
        payload,
        signal: controller.signal,
      });
      if (epoch !== this.epoch) throw new HiveVenueError("request_aborted");
      return normalizeHiveVenueResponse(raw, this.venue);
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }

  async start() {
    if (this.disposed || LIVE.has(this.status)) return false;
    this.epoch += 1;
    const epoch = this.epoch;
    this.controller?.abort();
    this.cancelRequested = false;
    this.error = null;
    this.notice = null;
    this.pending = null;
    this.sessionId = null;
    this.messages = [];
    this.lastSeq = 0;
    this.expiresAt = 0;
    if (!this.online) {
      this.status = "offline";
      this.error = "service_offline";
      this.#emit();
      return false;
    }
    if (!this.startRequestId) this.startRequestId = this.#newRequestId();
    this.status = "starting";
    this.#emit();
    try {
      const response = await this.#call("start", {
        operation: "converse",
        requestId: this.startRequestId,
      });
      if (epoch !== this.epoch) return false;
      this.#apply(response);
      this.startRequestId = null;
      this.status = response.session.status === "active" ? "active" : response.session.status;
      this.error = null;
      this.#emit();
      return this.status === "active";
    } catch (error) {
      if (epoch !== this.epoch) return false;
      const code = errorCode(error);
      if (code === "request_aborted" && this.cancelRequested) return false;
      this.error = code;
      this.status =
        code === "service_offline"
          ? "offline"
          : ["invalid_session", "invalid_credential", "invalid_proof", "auth_required"].includes(code)
            ? "disconnected"
            : "error";
      this.#emit();
      return false;
    }
  }

  async send(text) {
    if (this.disposed || !this.sessionId || this.pending) return false;
    if (!["active", "offline"].includes(this.status)) return false;
    const clean = normalizeHiveVenueText(text, HIVE_VENUE_LIMITS.messageChars);
    if (!clean) {
      this.error = "invalid_message";
      this.#emit();
      return false;
    }
    this.pending = {
      requestId: this.#newRequestId(),
      seq: this.lastSeq + 1,
      text: clean,
    };
    return this.#sendPending();
  }

  async #sendPending() {
    if (!this.pending) return false;
    if (!this.online) {
      this.status = "offline";
      this.error = "service_offline";
      this.#emit();
      return false;
    }
    this.epoch += 1;
    const epoch = this.epoch;
    const pending = { ...this.pending };
    this.cancelRequested = false;
    this.status = "sending";
    this.error = null;
    this.notice = null;
    this.#emit();
    try {
      const response = await this.#call("message", {
        requestId: pending.requestId,
        seq: pending.seq,
        text: pending.text,
      });
      if (epoch !== this.epoch) return false;
      this.pending = null;
      this.#apply(response);
      this.status = response.session.status === "active" ? "active" : response.session.status;
      this.error = null;
      this.#emit();
      return this.status === "active";
    } catch (error) {
      if (epoch !== this.epoch) return false;
      const code = errorCode(error);
      if (code === "request_aborted" && this.cancelRequested) return false;
      this.error = code;
      if (code === "service_offline") this.status = "offline";
      else if (["invalid_session", "invalid_credential", "invalid_proof", "auth_required"].includes(code)) this.status = "disconnected";
      else if (["session_expired", "session_not_found", "session_ended"].includes(code)) this.status = "expired";
      else this.status = "error";
      if (["session_expired", "session_not_found", "session_ended", "session_full"].includes(code)) {
        this.pending = null;
      }
      if (this.status === "expired") {
        this.sessionId = null;
        this.notice = "The private conversation expired. Start a new one.";
      }
      this.#emit();
      return false;
    }
  }

  async retry() {
    if (this.disposed || !this.online) {
      if (!this.online) {
        this.status = "offline";
        this.error = "service_offline";
        this.#emit();
      }
      return false;
    }
    if (this.pending) {
      if (["session_expired", "session_not_found", "session_ended"].includes(this.error)) {
        this.pending = null;
        return this.start();
      }
      if (this.sessionId && ["offline", "disconnected"].includes(this.status)) {
        const ok = await this.reconnect();
        if (!ok) return false;
        if (!this.pending) return true;
      }
      return this.#sendPending();
    }
    if (this.sessionId && ["error", "offline", "disconnected"].includes(this.status)) {
      const ok = await this.reconnect();
      if (ok) return true;
    }
    if (["expired", "ended", "cancelled", "idle"].includes(this.status) || !this.sessionId) return this.start();
    return false;
  }

  async reconnect() {
    if (this.disposed || !this.sessionId) return false;
    if (!this.online) {
      this.status = "offline";
      this.error = "service_offline";
      this.#emit();
      return false;
    }
    this.epoch += 1;
    const epoch = this.epoch;
    this.controller?.abort();
    this.cancelRequested = false;
    this.error = null;
    this.notice = null;
    this.status = "reconnecting";
    this.#emit();
    try {
      const response = await this.#call("resume", {});
      if (epoch !== this.epoch) return false;
      this.#apply(response);
      if (this.pending && this.pending.seq <= response.session.lastSeq) this.pending = null;
      this.status = response.session.status === "active" ? "active" : response.session.status;
      this.notice = "Reconnected to the private conversation.";
      this.#emit();
      return this.status === "active";
    } catch (error) {
      if (epoch !== this.epoch) return false;
      const code = errorCode(error);
      this.error = code;
      if (code === "service_offline") {
        this.status = "offline";
      } else if (["invalid_session", "invalid_credential", "invalid_proof", "auth_required"].includes(code)) {
        this.status = "disconnected";
      } else if (["session_expired", "session_not_found", "session_ended"].includes(code)) {
        this.status = "expired";
        this.sessionId = null;
        this.pending = null;
        this.notice = "The private conversation expired. Start a new one.";
      } else {
        this.status = "error";
      }
      this.#emit();
      return false;
    }
  }

  async cancel() {
    if (this.disposed) return false;
    const sessionId = this.sessionId;
    const hadPending = Boolean(this.pending);
    this.epoch += 1;
    this.cancelRequested = true;
    this.controller?.abort();
    this.pending = null;
    this.startRequestId = null;
    this.error = null;
    this.notice = hadPending ? "Request cancelled." : "Conversation cancelled.";
    this.status = "cancelled";
    this.sessionId = null;
    this.expiresAt = 0;
    this.#emit();
    if (sessionId && this.online) {
      try {
        await this.request({
          action: "cancel",
          venueId: this.venue.id,
          sessionId,
          payload: {},
          signal: null,
        });
      } catch {
        /* local cancel is authoritative for this panel; server expires anyway */
      }
    }
    return true;
  }

  async stop(reason = "stopped") {
    if (this.disposed) return false;
    const sessionId = this.sessionId;
    const wasLive = LIVE.has(this.status) || Boolean(sessionId);
    this.epoch += 1;
    this.cancelRequested = true;
    this.controller?.abort();
    this.pending = null;
    this.startRequestId = null;
    this.error = null;
    this.status = "ended";
    this.sessionId = null;
    this.expiresAt = 0;
    this.notice =
      reason === "left_venue" || reason === "left_town"
        ? "The private conversation closed when you left the venue."
        : "Conversation ended.";
    this.#emit();
    if (sessionId && this.online) {
      try {
        await this.request({
          action: "end",
          venueId: this.venue.id,
          sessionId,
          payload: {},
          signal: null,
        });
      } catch {
        /* best effort: the server session expires on its own */
      }
    }
    return wasLive;
  }

  async leaveVenue(reason = "left_venue") {
    return this.stop(reason);
  }

  setOnline(online) {
    const next = online !== false;
    if (next === this.online) return;
    this.online = next;
    if (!next) {
      if (["active", "sending", "reconnecting"].includes(this.status)) {
        this.status = "offline";
        this.error = "service_offline";
      }
    }
    this.#emit();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.epoch += 1;
    this.controller?.abort();
    this.pending = null;
    this.startRequestId = null;
    this.sessionId = null;
    this.onUpdate = null;
  }

  static isSessionId(value) {
    return isHiveVenueSessionId(value);
  }
}
