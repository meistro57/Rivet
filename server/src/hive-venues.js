// filename: server/src/hive-venues.js
// Server-side venue-scoped private Hive conversations (issue #67). Every
// interaction is authenticated and bound to one resident and one opaque
// session. The default provider is a deterministic local mock; an optional
// explicitly approved operator-configured ChatBridge adapter can be enabled.
// No credentials, private chat or service tokens ever reach the browser.

import {
  HIVE_VENUE_ACTIONS,
  HIVE_VENUE_CONTRACT_VERSION,
  HIVE_VENUE_LIMITS,
  hiveVenueById,
  isHiveVenueRequestId,
  isHiveVenueSessionId,
  normalizeHiveVenueText,
  publicHiveVenueAgent,
  venuePermitsOperation,
} from "../../js/hive-venues-core.js";
import { AuthError } from "./errors.js";
import { randomToken } from "./util.js";

const ENDED_RETENTION_MS = 60_000;
const START_REPLAY_RETENTION_MS = 10 * 60_000;
const RATE_WINDOW_MS = 60_000;
const MAX_START_REPLAYS = 2000;
const MOCK_LABEL = "Deterministic mock provider (development)";
const LIVE_LABEL = "Operator-configured ChatBridge adapter";
const CONVERSATION_PERMISSION = "conversation";

function stableHash(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const MOCK_GREETING =
  "Hello! Grommet [AI] here behind the listening counter. This is the deterministic mock venue adapter, so nothing leaves this town service and no live model is called. Ask about the shop, the approved music library or what the doors do.";

const LIVE_GREETING =
  "Hello! Grommet [AI] here behind the listening counter. This private venue session is connected to the operator-configured adapter. Messages stay in this session; no tools or private memory are available.";

const MOCK_REPLIES = Object.freeze([
  "The shelves only hold approved releases. I can point you at the catalogue kiosk, but I never copy media or guess at tracks that are not listed.",
  "The shop speakers stay fixed at the storefront. Listening is always your choice, and the mixer and Sound Off still apply.",
  "Private venue conversations stay in this session only. I do not post them to town chat, store them on disk or share them with other residents.",
  "A short message is plenty. I answer with fixed development lines, keep the history bounded and forget the session when you stop or walk away.",
  "If a real ChatBridge adapter is configured later, the same versioned contract will carry approved messages. Until then this mock is what answers.",
  "Take your time. The price tags, record bins and warm lamps are all original Rivet furniture, and the door is yours to walk back out of.",
]);

function mockReplyFor(text) {
  const lower = text.toLowerCase();
  if (/\b(hello|hi|hey|greetings)\b/.test(lower)) {
    return "Hello! Good to see you at the counter. The mock adapter is awake and keeping its answers short, private and strictly about Grommet's Grooves.";
  }
  if (/\b(hours?|open|closed|door)\b/.test(lower)) {
    return "Public hours are posted by the shop and the door stays usable. I have no lock authority, and leaving the room ends this private conversation safely.";
  }
  if (/\b(record|album|track|music|song|listen|catalog|catalogue|library)\b/.test(lower)) {
    return "The approved music library is read-only here. Browse the shelving or the listening counter for the catalogue; this mock venue adapter does not invent tracks, play audio or call paid services.";
  }
  if (/\b(who|grommet|you|identity|verified|ai)\b/.test(lower)) {
    return "I am Grommet [AI], the registered record shop proprietor at this counter. This build answers through the deterministic mock provider, not a live model.";
  }
  return MOCK_REPLIES[stableHash(lower) % MOCK_REPLIES.length];
}

/** Read a bounded JSON response from an upstream provider without following redirects. */
async function readBoundedJson(response, maxBytes) {
  const contentLength =
    typeof response?.headers?.get === "function" ? response.headers.get("content-length") : null;
  if (contentLength !== null && contentLength !== undefined && contentLength !== "") {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try {
        await response.body?.cancel?.();
      } catch {
        /* ignore body cleanup errors */
      }
      throw new AuthError("provider_unavailable", 502);
    }
  }
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let text = null;
  if (response?.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            /* ignore body cleanup errors */
          }
          throw new AuthError("provider_unavailable", 502);
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock?.();
      } catch {
        /* ignore lock cleanup errors */
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    text = decoder.decode(merged);
  } else if (typeof response?.text === "function") {
    text = await response.text();
    if (encoder.encode(text).byteLength > maxBytes) throw new AuthError("provider_unavailable", 502);
  } else if (typeof response?.json === "function") {
    const data = await response.json();
    const encoded = encoder.encode(JSON.stringify(data ?? null));
    if (encoded.byteLength > maxBytes) throw new AuthError("provider_unavailable", 502);
    return data;
  } else {
    throw new AuthError("provider_unavailable", 502);
  }
  if (encoder.encode(text).byteLength > maxBytes) throw new AuthError("provider_unavailable", 502);
  try {
    return JSON.parse(text);
  } catch {
    throw new AuthError("provider_unavailable", 502);
  }
}

export class HiveVenueService {
  constructor({
    enabled = false,
    provider = "mock",
    chatUrl = null,
    apiToken = null,
    approved = false,
    permissions = [],
    timeoutMs = 5000,
    maxReplyBytes = 16_384,
    maxProviderConcurrency = 4,
    sessionTtlMs = 15 * 60 * 1000,
    maxMessagesPerSession = HIVE_VENUE_LIMITS.maxMessagesPerSession,
    ratePerMinute = 20,
    maxSessionsPerResident = 3,
    agents = null,
    fetchImpl = globalThis.fetch,
    clock = Date.now,
    logger = null,
  } = {}) {
    this.enabled = enabled === true;
    this.provider = provider === "chatbridge" ? "chatbridge" : "mock";
    this.chatUrl = chatUrl || null;
    this.apiToken = apiToken || null;
    this.chatApproved = approved === true;
    this.providerPermissions = Array.isArray(permissions)
      ? [
          ...new Set(
            permissions
              .filter((value) => typeof value === "string" && value.trim())
              .map((value) => value.trim().toLowerCase()),
          ),
        ]
      : [];
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 5000;
    this.maxReplyBytes = Number.isInteger(maxReplyBytes) && maxReplyBytes >= 256 ? maxReplyBytes : 16_384;
    this.maxProviderConcurrency =
      Number.isInteger(maxProviderConcurrency) && maxProviderConcurrency > 0 ? maxProviderConcurrency : 4;
    this.sessionTtlMs = Number.isFinite(sessionTtlMs) && sessionTtlMs > 0 ? sessionTtlMs : 15 * 60 * 1000;
    this.maxMessagesPerSession =
      Number.isInteger(maxMessagesPerSession) && maxMessagesPerSession > 0
        ? maxMessagesPerSession
        : HIVE_VENUE_LIMITS.maxMessagesPerSession;
    this.ratePerMinute = Number.isInteger(ratePerMinute) && ratePerMinute > 0 ? ratePerMinute : 20;
    this.maxSessionsPerResident =
      Number.isInteger(maxSessionsPerResident) && maxSessionsPerResident > 0 ? maxSessionsPerResident : 3;
    this.agents = agents;
    this.fetchImpl = fetchImpl;
    this.clock = clock;
    this.logger = logger;
    this.sessions = new Map();
    this.rates = new Map();
    this.startReplays = new Map();
    this.providerInflight = 0;
  }

  #requireEnabled() {
    if (!this.enabled) throw new AuthError("venues_disabled", 503);
  }

  #requireChatApproval() {
    if (this.provider !== "chatbridge") return;
    if (!this.chatApproved) throw new AuthError("provider_not_approved", 403);
    if (
      this.providerPermissions.length !== 1 ||
      this.providerPermissions[0] !== CONVERSATION_PERMISSION
    ) {
      throw new AuthError("provider_permissions_denied", 403);
    }
  }

  #venueOrThrow(venueId) {
    const venue = hiveVenueById(venueId);
    if (!venue) throw new AuthError("unknown_venue", 404);
    if (!venuePermitsOperation(venue.id, "converse")) throw new AuthError("invalid_action", 403);
    return venue;
  }

  #requireAgent(venue) {
    if (this.provider === "chatbridge") this.#requireChatApproval();
    if (!this.agents) {
      if (this.provider === "chatbridge") throw new AuthError("agent_not_provisioned", 503);
      return "not_configured";
    }
    const agent = this.agents.get(venue.agent.id);
    if (!agent) throw new AuthError("agent_not_provisioned", 503);
    if (agent.revoked) throw new AuthError("agent_revoked", 403);
    if (agent.paused) throw new AuthError("agent_paused", 503);
    return "active";
  }

  #providerInfo() {
    return {
      id: this.provider,
      label: this.provider === "mock" ? MOCK_LABEL : LIVE_LABEL,
      live: this.provider !== "mock",
      mock: this.provider === "mock",
    };
  }

  #connectionInfo(venue) {
    return this.provider === "mock"
      ? { status: "mock", label: venue.connection.mockLabel }
      : { status: "connected", label: venue.connection.liveLabel };
  }

  #abortSessionProvider(session) {
    if (!session?.providerControllers?.size) return;
    for (const controller of session.providerControllers) {
      try {
        controller.abort();
      } catch {
        /* already aborted */
      }
    }
    session.providerControllers.clear();
  }

  #inactiveError(session) {
    if (session.status === "expired" || session.expiresAt <= this.clock()) {
      return new AuthError("session_expired", 410);
    }
    if (session.status !== "active") return new AuthError("session_ended", 410);
    if (this.sessions.get(session.id) !== session) return new AuthError("session_not_found", 404);
    return new AuthError("provider_unavailable", 502);
  }

  #sessionOrThrow(sessionId, venue, residentId, now) {
    if (!isHiveVenueSessionId(sessionId)) throw new AuthError("invalid_payload", 400);
    const session = this.sessions.get(sessionId);
    if (!session || session.residentId !== residentId || session.venueId !== venue.id) {
      throw new AuthError("session_not_found", 404);
    }
    if (session.expiresAt <= now || session.status === "expired") {
      session.status = "expired";
      this.#abortSessionProvider(session);
      throw new AuthError("session_expired", 410);
    }
    if (session.status !== "active") {
      this.#abortSessionProvider(session);
      throw new AuthError("session_ended", 410);
    }
    return session;
  }

  #snapshot(session, venue, reply = null) {
    return {
      ok: true,
      contract: HIVE_VENUE_CONTRACT_VERSION,
      venue: { id: venue.id, name: venue.name },
      session: {
        id: session.id,
        venueId: venue.id,
        status: session.status,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
        lastSeq: session.lastSeq,
        remainingMessages: Math.max(0, this.maxMessagesPerSession - session.userMessages),
      },
      agent: publicHiveVenueAgent(venue),
      provider: this.#providerInfo(),
      connection: this.#connectionInfo(venue),
      messages: session.messages.slice(-HIVE_VENUE_LIMITS.historyMessages).map((message) => ({ ...message })),
      reply: reply ? { ...reply } : null,
      limits: {
        messageChars: HIVE_VENUE_LIMITS.messageChars,
        replyChars: HIVE_VENUE_LIMITS.replyChars,
        historyMessages: HIVE_VENUE_LIMITS.historyMessages,
        maxMessagesPerSession: this.maxMessagesPerSession,
      },
    };
  }

  #enforceMessageRate(residentId, now) {
    const cutoff = now - RATE_WINDOW_MS;
    const recent = (this.rates.get(residentId) ?? []).filter((at) => at > cutoff);
    if (recent.length >= this.ratePerMinute) {
      const error = new AuthError("rate_limited", 429);
      error.retryAfter = Math.max(1, Math.ceil((recent[0] + RATE_WINDOW_MS - now) / 1000));
      this.rates.set(residentId, recent);
      throw error;
    }
    recent.push(now);
    this.rates.set(residentId, recent);
  }

  #prune(now) {
    for (const [id, session] of this.sessions) {
      if (
        session.expiresAt <= now ||
        (session.status !== "active" && session.endedAt && now - session.endedAt > ENDED_RETENTION_MS)
      ) {
        if (session.status === "active") session.status = "expired";
        this.#abortSessionProvider(session);
        this.sessions.delete(id);
      }
    }
    for (const [residentId, times] of this.rates) {
      const recent = times.filter((at) => at > now - RATE_WINDOW_MS);
      if (recent.length) this.rates.set(residentId, recent);
      else this.rates.delete(residentId);
    }
    for (const [key, entry] of this.startReplays) {
      if (now - entry.at > START_REPLAY_RETENTION_MS) this.startReplays.delete(key);
    }
    while (this.startReplays.size > MAX_START_REPLAYS) {
      this.startReplays.delete(this.startReplays.keys().next().value);
    }
  }

  #pruneResidentSessions(residentId) {
    const active = [...this.sessions.values()]
      .filter((session) => session.residentId === residentId && session.status === "active")
      .sort((a, b) => a.createdAt - b.createdAt);
    while (active.length >= this.maxSessionsPerResident) {
      const oldest = active.shift();
      if (!oldest) break;
      oldest.status = "ended";
      oldest.endedAt = this.clock();
      this.#abortSessionProvider(oldest);
    }
  }

  async #chatbridgeReply(venue, session, userText, now, seq) {
    this.#requireChatApproval();
    if (!this.chatUrl || typeof this.fetchImpl !== "function") {
      throw new AuthError("provider_unavailable", 502);
    }
    if (session.status !== "active" || session.expiresAt <= this.clock()) {
      throw this.#inactiveError(session);
    }
    if (this.providerInflight >= this.maxProviderConcurrency) {
      const error = new AuthError("provider_busy", 503);
      error.retryAfter = 1;
      throw error;
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    session.providerControllers.add(controller);
    let acquired = false;
    const history = [
      ...session.messages.slice(-HIVE_VENUE_LIMITS.historyMessages).map((message) => ({
        role: message.role,
        text: message.text,
      })),
      { role: "user", text: userText },
    ];
    const payload = {
      contract: HIVE_VENUE_CONTRACT_VERSION,
      venue: { id: venue.id, name: venue.name },
      agent: { id: venue.agent.id, displayName: venue.agent.displayName },
      permissions: [...this.providerPermissions],
      sessionId: session.id,
      sequence: seq,
      message: userText,
      messages: history,
      now,
    };
    try {
      this.providerInflight += 1;
      acquired = true;
      let response;
      try {
        response = await this.fetchImpl(this.chatUrl, {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "user-agent": "rivet-town-hive",
            ...(this.apiToken ? { authorization: `Bearer ${this.apiToken}` } : {}),
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
          redirect: "error",
        });
      } catch {
        if (controller.signal.aborted && !timedOut) throw this.#inactiveError(session);
        throw new AuthError("provider_unavailable", 502);
      }
      if (
        !response ||
        response.ok === false ||
        response.redirected === true ||
        (Number.isInteger(response.status) && (response.status < 200 || response.status >= 300))
      ) {
        throw new AuthError("provider_unavailable", 502);
      }
      let data;
      try {
        data = await readBoundedJson(response, this.maxReplyBytes);
      } catch (error) {
        if (controller.signal.aborted && !timedOut) throw this.#inactiveError(session);
        if (error instanceof AuthError) throw error;
        throw new AuthError("provider_unavailable", 502);
      }
      if (controller.signal.aborted) {
        if (!timedOut) throw this.#inactiveError(session);
        throw new AuthError("provider_unavailable", 502);
      }
      if (session.status !== "active" || session.expiresAt <= this.clock()) {
        throw this.#inactiveError(session);
      }
      const raw = typeof data?.reply === "string"
        ? data.reply
        : typeof data?.reply?.text === "string"
          ? data.reply.text
          : typeof data?.message?.text === "string"
            ? data.message.text
            : typeof data?.text === "string"
              ? data.text
              : "";
      const text = normalizeHiveVenueText(raw, HIVE_VENUE_LIMITS.replyChars);
      if (!text) throw new AuthError("provider_unavailable", 502);
      return { text, mock: false };
    } finally {
      clearTimeout(timer);
      session.providerControllers.delete(controller);
      if (acquired) this.providerInflight = Math.max(0, this.providerInflight - 1);
    }
  }

  async #replyFor(venue, session, text, now, seq) {
    if (this.provider === "mock") return { text: mockReplyFor(text), mock: true };
    return this.#chatbridgeReply(venue, session, text, now, seq);
  }

  #startReplayKey(residentId, credentialId, issuedAt, venue, payload) {
    if (typeof payload.requestId === "string" && payload.requestId) {
      return ["request", residentId, venue.id, payload.requestId].join("|");
    }
    if (typeof credentialId !== "string" || !credentialId) return null;
    if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0) return null;
    const operation = typeof payload.operation === "string" ? payload.operation : "converse";
    return [residentId, credentialId, issuedAt, venue.id, operation].join("|");
  }

  #start(venue, residentId, payload, now, { credentialId = null, issuedAt = null } = {}) {
    if (payload.operation !== undefined && payload.operation !== "converse") {
      if (typeof payload.operation !== "string" || !venuePermitsOperation(venue.id, payload.operation)) {
        throw new AuthError("invalid_action", 403);
      }
    }
    if (payload.requestId !== undefined && !isHiveVenueRequestId(payload.requestId)) {
      throw new AuthError("invalid_request_id", 400);
    }
    this.#requireAgent(venue);
    const replayKey = this.#startReplayKey(residentId, credentialId, issuedAt, venue, payload);
    if (replayKey) {
      const replay = this.startReplays.get(replayKey);
      if (replay) {
        const existing = this.sessions.get(replay.sessionId);
        if (!existing || existing.residentId !== residentId || existing.venueId !== venue.id) {
          throw new AuthError("invalid_replay", 409);
        }
        if (existing.expiresAt <= now) {
          existing.status = "expired";
          this.#abortSessionProvider(existing);
          throw new AuthError("session_expired", 410);
        }
        return this.#snapshot(existing, venue);
      }
    }
    this.#prune(now);
    this.#pruneResidentSessions(residentId);
    const provider = this.#providerInfo();
    const session = {
      id: randomToken(18),
      residentId,
      venueId: venue.id,
      status: "active",
      createdAt: now,
      expiresAt: now + this.sessionTtlMs,
      lastActivityAt: now,
      lastSeq: 0,
      reservedSeq: 0,
      userMessages: 0,
      messages: [
        {
          id: "greeting",
          role: "agent",
          text: provider.mock ? MOCK_GREETING : LIVE_GREETING,
          at: now,
          mock: provider.mock,
        },
      ],
      requests: new Map(),
      inflight: new Map(),
      providerControllers: new Set(),
    };
    this.sessions.set(session.id, session);
    if (replayKey) {
      this.startReplays.set(replayKey, { sessionId: session.id, at: now });
      if (this.startReplays.size > MAX_START_REPLAYS) {
        this.startReplays.delete(this.startReplays.keys().next().value);
      }
    }
    return this.#snapshot(session, venue);
  }

  async #message(venue, session, residentId, payload, now, { authorize = null } = {}) {
    const requestId = payload.requestId;
    if (!isHiveVenueRequestId(requestId)) throw new AuthError("invalid_request_id", 400);
    const seq = payload.seq;
    if (!Number.isSafeInteger(seq) || seq < 1) throw new AuthError("invalid_payload", 400);
    const text = normalizeHiveVenueText(payload.text, HIVE_VENUE_LIMITS.messageChars);
    if (!text) throw new AuthError("invalid_message", 400);
    this.#requireAgent(venue);
    const existing = session.requests.get(requestId);
    if (existing) {
      if (existing.seq !== seq || existing.text !== text) throw new AuthError("invalid_replay", 409);
      return existing.response;
    }
    const inflight = session.inflight.get(requestId);
    if (inflight) {
      if (inflight.seq !== seq || inflight.text !== text) throw new AuthError("invalid_replay", 409);
      return inflight.promise;
    }
    if (session.inflight.size > 0) {
      if (seq !== session.reservedSeq + 1) throw new AuthError("invalid_sequence", 409);
      throw new AuthError("request_in_flight", 409);
    }
    const expectedSeq = (session.reservedSeq ?? session.lastSeq) + 1;
    if (seq !== expectedSeq) throw new AuthError("invalid_sequence", 409);
    if (session.userMessages >= this.maxMessagesPerSession) {
      throw new AuthError("session_full", 429);
    }
    this.#enforceMessageRate(residentId, now);
    const previousReserved = session.reservedSeq ?? session.lastSeq;
    session.reservedSeq = seq;
    const entry = { seq, text, promise: null };
    session.inflight.set(requestId, entry);
    entry.promise = (async () => {
      try {
        const reply = await this.#replyFor(venue, session, text, now, seq);
        // Revalidate session state, agent availability and resident authorization
        // after awaiting the provider before committing anything.
        if (this.sessions.get(session.id) !== session) throw new AuthError("session_not_found", 404);
        if (session.status !== "active" || session.expiresAt <= this.clock()) {
          if (session.status === "active") session.status = "expired";
          this.#abortSessionProvider(session);
          throw this.#inactiveError(session);
        }
        this.#requireAgent(venue);
        if (typeof authorize === "function") {
          let allowed = false;
          try {
            allowed = await authorize();
          } catch {
            allowed = false;
          }
          if (!allowed) throw new AuthError("invalid_session", 401);
        }
        if (this.sessions.get(session.id) !== session) throw new AuthError("session_not_found", 404);
        if (session.status !== "active" || session.expiresAt <= this.clock()) {
          if (session.status === "active") session.status = "expired";
          this.#abortSessionProvider(session);
          throw this.#inactiveError(session);
        }
        this.#requireAgent(venue);
        if (session.reservedSeq !== seq || session.lastSeq !== previousReserved) {
          throw new AuthError("invalid_sequence", 409);
        }
        const userMessage = {
          id: `u${seq}`,
          role: "user",
          text,
          at: now,
          mock: false,
        };
        const agentMessage = {
          id: `a${seq}`,
          role: "agent",
          text: reply.text,
          at: now,
          mock: reply.mock === true,
        };
        session.messages.push(userMessage, agentMessage);
        const overflow = session.messages.length - HIVE_VENUE_LIMITS.historyMessages * 2;
        if (overflow > 0) session.messages.splice(0, overflow);
        session.lastSeq = seq;
        session.reservedSeq = seq;
        session.userMessages += 1;
        session.lastActivityAt = now;
        const response = this.#snapshot(session, venue, agentMessage);
        session.requests.set(requestId, { seq, text, response });
        while (session.requests.size > HIVE_VENUE_LIMITS.maxMessagesPerSession * 2) {
          session.requests.delete(session.requests.keys().next().value);
        }
        return response;
      } catch (error) {
        if (session.reservedSeq === seq && session.lastSeq === previousReserved) {
          session.reservedSeq = previousReserved;
        }
        throw error;
      } finally {
        session.inflight.delete(requestId);
      }
    })();
    return entry.promise;
  }

  #close(venue, session, status, now) {
    if (session.status === "active") {
      session.status = status;
      session.endedAt = now;
      session.lastActivityAt = now;
    }
    this.#abortSessionProvider(session);
    return this.#snapshot(session, venue);
  }

  async handle({
    action,
    venueId,
    sessionId = "",
    payload = {},
    residentId,
    credentialId = null,
    issuedAt = null,
    authorize = null,
  } = {}) {
    this.#requireEnabled();
    if (!HIVE_VENUE_ACTIONS.includes(action)) throw new AuthError("invalid_action", 400);
    const venue = this.#venueOrThrow(venueId);
    if (typeof residentId !== "string" || !residentId) throw new AuthError("invalid_session", 401);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new AuthError("invalid_payload", 400);
    }
    const now = this.clock();
    if (action === "start") {
      if (sessionId) throw new AuthError("invalid_payload", 400);
      return this.#start(venue, residentId, payload, now, { credentialId, issuedAt });
    }
    const session = this.#sessionOrThrow(sessionId, venue, residentId, now);
    if (action === "message") {
      return this.#message(venue, session, residentId, payload, now, { authorize });
    }
    if (action === "resume") {
      this.#requireAgent(venue);
      session.lastActivityAt = now;
      return this.#snapshot(session, venue);
    }
    if (action === "cancel") return this.#close(venue, session, "cancelled", now);
    if (action === "end") return this.#close(venue, session, "ended", now);
    throw new AuthError("invalid_action", 400);
  }

  cleanup() {
    this.#prune(this.clock());
  }
}
