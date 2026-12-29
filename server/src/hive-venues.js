// filename: server/src/hive-venues.js
// Server-side venue-scoped private Hive conversations (issue #67). Every
// interaction is authenticated and bound to one resident and one opaque
// session. The default provider is a deterministic local mock; an optional
// operator-configured ChatBridge adapter URL can be enabled explicitly. No
// credentials, private chat or service tokens ever reach the browser.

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
const RATE_WINDOW_MS = 60_000;
const MOCK_LABEL = "Deterministic mock provider (development)";
const LIVE_LABEL = "Operator-configured ChatBridge adapter";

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

export class HiveVenueService {
  constructor({
    enabled = false,
    provider = "mock",
    chatUrl = null,
    apiToken = null,
    timeoutMs = 5000,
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
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 5000;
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
  }

  #requireEnabled() {
    if (!this.enabled) throw new AuthError("venues_disabled", 503);
  }

  #venueOrThrow(venueId) {
    const venue = hiveVenueById(venueId);
    if (!venue) throw new AuthError("unknown_venue", 404);
    if (!venuePermitsOperation(venue.id, "converse")) throw new AuthError("invalid_action", 403);
    return venue;
  }

  #requireAgent(venue) {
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

  #sessionOrThrow(sessionId, venue, residentId, now) {
    if (!isHiveVenueSessionId(sessionId)) throw new AuthError("invalid_payload", 400);
    const session = this.sessions.get(sessionId);
    if (!session || session.residentId !== residentId || session.venueId !== venue.id) {
      throw new AuthError("session_not_found", 404);
    }
    if (session.expiresAt <= now || session.status === "expired") {
      session.status = "expired";
      throw new AuthError("session_expired", 410);
    }
    if (session.status !== "active") throw new AuthError("session_ended", 410);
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
      if (session.expiresAt <= now || (session.status !== "active" && session.endedAt && now - session.endedAt > ENDED_RETENTION_MS)) {
        this.sessions.delete(id);
      }
    }
    for (const [residentId, times] of this.rates) {
      const recent = times.filter((at) => at > now - RATE_WINDOW_MS);
      if (recent.length) this.rates.set(residentId, recent);
      else this.rates.delete(residentId);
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
    }
  }

  async #chatbridgeReply(venue, session, userText, now) {
    if (!this.chatUrl || typeof this.fetchImpl !== "function") {
      throw new AuthError("provider_unavailable", 502);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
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
      sessionId: session.id,
      sequence: session.lastSeq + 1,
      message: userText,
      messages: history,
      now,
    };
    let data;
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
      });
      if (!response || !response.ok) throw new AuthError("provider_unavailable", 502);
      data = await response.json();
    } catch (error) {
      if (error instanceof AuthError) throw error;
      throw new AuthError("provider_unavailable", 502);
    } finally {
      clearTimeout(timer);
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
  }

  async #replyFor(venue, session, text, now) {
    if (this.provider === "mock") return { text: mockReplyFor(text), mock: true };
    return this.#chatbridgeReply(venue, session, text, now);
  }

  #start(venue, residentId, payload, now) {
    if (payload.operation !== undefined && payload.operation !== "converse") {
      if (typeof payload.operation !== "string" || !venuePermitsOperation(venue.id, payload.operation)) {
        throw new AuthError("invalid_action", 403);
      }
    }
    this.#requireAgent(venue);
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
    };
    this.sessions.set(session.id, session);
    return this.#snapshot(session, venue);
  }

  async #message(venue, session, residentId, payload, now) {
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
    if (seq !== session.lastSeq + 1) throw new AuthError("invalid_sequence", 409);
    if (session.userMessages >= this.maxMessagesPerSession) throw new AuthError("session_full", 429);
    this.#enforceMessageRate(residentId, now);
    const reply = await this.#replyFor(venue, session, text, now);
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
    session.userMessages += 1;
    session.lastActivityAt = now;
    const response = this.#snapshot(session, venue, agentMessage);
    session.requests.set(requestId, { seq, text, response });
    while (session.requests.size > HIVE_VENUE_LIMITS.maxMessagesPerSession * 2) {
      session.requests.delete(session.requests.keys().next().value);
    }
    return response;
  }

  #close(venue, session, status, now) {
    if (session.status === "active") {
      session.status = status;
      session.endedAt = now;
      session.lastActivityAt = now;
    }
    return this.#snapshot(session, venue);
  }

  async handle({ action, venueId, sessionId = "", payload = {}, residentId } = {}) {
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
      return this.#start(venue, residentId, payload, now);
    }
    const session = this.#sessionOrThrow(sessionId, venue, residentId, now);
    if (action === "message") return this.#message(venue, session, residentId, payload, now);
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
