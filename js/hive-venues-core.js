// filename: js/hive-venues-core.js
// Reusable venue-scoped Hive interaction framework (issue #67). DOM-free and
// shared by the browser and the auth service: registered venues, service and
// agent identities, interaction anchors, permitted operations, bounded message
// rules, the versioned rivet-hive-venue/1 contract and response validation.

export const HIVE_VENUE_CONTRACT_VERSION = "rivet-hive-venue/1";
export const HIVE_VENUE_FEATURE = "HIVE_VENUES";

export const HIVE_VENUE_OPERATIONS = Object.freeze(["converse", "catalog_preview"]);

export const HIVE_VENUE_LIMITS = Object.freeze({
  messageChars: 400,
  replyChars: 600,
  historyMessages: 24,
  maxMessagesPerSession: 40,
  requestIdMin: 16,
  requestIdMax: 64,
  sessionIdMin: 16,
  sessionIdMax: 64,
  maxTextField: 600,
});

export const HIVE_VENUE_ACTIONS = Object.freeze(["start", "message", "resume", "cancel", "end"]);

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * Venue registry. Each entry registers who the venue belongs to (a room and a
 * service), which provisioned AI resident answers there, where the human
 * interacts and which operations are permitted. Future Hive venues add one
 * frozen entry here and one anchor in their room; no new network channel or
 * private-chat authority is needed.
 */
export const HIVE_VENUES = Object.freeze({
  "grommet-grooves": Object.freeze({
    id: "grommet-grooves",
    name: "Grommet's Grooves",
    feature: HIVE_VENUE_FEATURE,
    kind: "music-shop",
    roomId: "grommet-grooves",
    counter: Object.freeze({ x: 3.25, z: -2.45, radius: 1.15 }),
    anchor: Object.freeze({
      id: "grommet-counter",
      venueId: "grommet-grooves",
      roomId: "grommet-grooves",
      kind: "converse",
      operation: "converse",
      x: 3.25,
      z: -2.45,
      radius: 1.15,
      label: "talk to Grommet at the counter",
      prompt: "talk to Grommet at the counter",
      action: "talk",
    }),
    service: Object.freeze({
      id: "hive-music-library",
      name: "Hive music library",
      description: "Approved read-only music catalogue and Grommet's venue adapter.",
      operations: Object.freeze(["converse", "catalog_preview"]),
    }),
    agent: Object.freeze({
      id: "grommet",
      kind: "agent",
      name: "Grommet",
      displayName: "Grommet [AI]",
      role: "Record shop proprietor / sound steward",
      identity: "registered-ai-resident",
      verified: true,
      label: "Verified AI resident identity",
    }),
    connection: Object.freeze({
      mockLabel: "Connected to the local venue adapter (deterministic mock)",
      liveLabel: "Connected to the operator-configured venue adapter",
    }),
  }),
});

export const HIVE_VENUE_IDS = Object.freeze(Object.keys(HIVE_VENUES));
export const HIVE_VENUE_LIST = Object.freeze(Object.values(HIVE_VENUES));

export function hiveVenueById(id) {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(HIVE_VENUES, id)
    ? HIVE_VENUES[id]
    : null;
}

export function hiveVenueForRoom(roomId) {
  return HIVE_VENUE_LIST.find((venue) => venue.roomId === roomId) ?? null;
}

export function hiveVenueAnchorsForRoom(roomId) {
  return Object.freeze(
    HIVE_VENUE_LIST.filter((venue) => venue.roomId === roomId).map((venue) => venue.anchor),
  );
}

export function venuePermitsOperation(venueId, operation) {
  const venue = hiveVenueById(venueId);
  if (!venue) return false;
  return HIVE_VENUE_OPERATIONS.includes(operation) && venue.service.operations.includes(operation);
}

export function publicHiveVenueAgent(venue) {
  const source = hiveVenueById(venue?.id ?? venue)?.agent ?? venue?.agent;
  if (!source) return null;
  return Object.freeze({
    id: source.id,
    kind: "agent",
    name: source.name,
    displayName: source.displayName,
    role: source.role,
    identity: source.identity,
    verified: source.verified === true,
    label: source.label,
  });
}

/** Normalize untrusted message text; returns null when it is empty or invalid. */
export function normalizeHiveVenueText(value, maxChars = HIVE_VENUE_LIMITS.messageChars) {
  if (typeof value !== "string") return null;
  if (value.length > maxChars * 4 + 200) return null;
  const text = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join(" ")
    .trim();
  if (!text || text.length > maxChars) return null;
  return text;
}

export function isHiveVenueRequestId(value) {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

export function isHiveVenueSessionId(value) {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

export class HiveVenueError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.name = "HiveVenueError";
    this.code = code;
    this.status = status;
  }
}

const SESSION_STATUSES = new Set(["active", "ended", "cancelled", "expired"]);
const MESSAGE_ROLES = new Set(["user", "agent"]);

function normalizeAgent(raw, venue) {
  const fallback = publicHiveVenueAgent(venue);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;
  const id = typeof raw.id === "string" && ID_PATTERN.test(raw.id) ? raw.id : null;
  if (!id) return null;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : null;
  if (!name) return null;
  const displayName = typeof raw.displayName === "string" && raw.displayName.trim()
    ? raw.displayName.trim().slice(0, 96)
    : `${name} [AI]`;
  if (!displayName.endsWith(" [AI]")) return null;
  return Object.freeze({
    id,
    kind: "agent",
    name,
    displayName,
    role: typeof raw.role === "string" && raw.role.trim() ? raw.role.trim().slice(0, 120) : fallback?.role ?? "AI resident",
    identity: typeof raw.identity === "string" && raw.identity.trim() ? raw.identity.trim().slice(0, 80) : fallback?.identity ?? "registered-ai-resident",
    verified: raw.verified === true,
    label: typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 120) : fallback?.label ?? "Verified AI resident identity",
  });
}

function normalizeMessage(raw, { maxChars = HIVE_VENUE_LIMITS.replyChars } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!MESSAGE_ROLES.has(raw.role)) return null;
  const text = normalizeHiveVenueText(raw.text, maxChars);
  if (!text) return null;
  const id = typeof raw.id === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(raw.id) ? raw.id : null;
  if (!id) return null;
  const at = Number.isFinite(raw.at) && raw.at >= 0 ? raw.at : 0;
  const message = {
    id,
    role: raw.role,
    text,
    at,
    mock: raw.mock === true,
  };
  return Object.freeze(message);
}

const PROVIDER_FALLBACK = Object.freeze({
  id: "mock",
  label: "Deterministic mock provider (development)",
  live: false,
  mock: true,
});

function normalizeProvider(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return PROVIDER_FALLBACK;
  const id = typeof raw.id === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(raw.id) ? raw.id : "mock";
  const live = raw.live === true;
  return Object.freeze({
    id,
    label: typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 160) : "Venue adapter",
    live,
    mock: raw.mock === true || !live,
  });
}

/**
 * Validate one rivet-hive-venue/1 response before the panel renders anything.
 * Unknown fields are dropped and every bound is enforced again on the client.
 */
export function normalizeHiveVenueResponse(data, venueOrId = null) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new HiveVenueError("bad_response");
  if (data.contract !== HIVE_VENUE_CONTRACT_VERSION) throw new HiveVenueError("unsupported_contract");
  if (data.ok !== true) throw new HiveVenueError(typeof data.error === "string" ? data.error : "bad_response");
  const venue = hiveVenueById(venueOrId?.id ?? venueOrId ?? data.venue?.id);
  if (!venue) throw new HiveVenueError("unknown_venue");
  if (data.venue && (data.venue.id !== venue.id || typeof data.venue.name !== "string")) {
    throw new HiveVenueError("bad_response");
  }
  const sessionRaw = data.session;
  if (!sessionRaw || typeof sessionRaw !== "object" || Array.isArray(sessionRaw)) throw new HiveVenueError("bad_response");
  if (!isHiveVenueSessionId(sessionRaw.id)) throw new HiveVenueError("bad_response");
  if (sessionRaw.venueId !== venue.id) throw new HiveVenueError("bad_response");
  if (!SESSION_STATUSES.has(sessionRaw.status)) throw new HiveVenueError("bad_response");
  const createdAt = Number.isFinite(sessionRaw.createdAt) ? sessionRaw.createdAt : 0;
  const expiresAt = Number.isFinite(sessionRaw.expiresAt) ? sessionRaw.expiresAt : 0;
  const lastSeq = Number.isInteger(sessionRaw.lastSeq) && sessionRaw.lastSeq >= 0 ? sessionRaw.lastSeq : 0;
  const remainingMessages = Number.isInteger(sessionRaw.remainingMessages) && sessionRaw.remainingMessages >= 0
    ? sessionRaw.remainingMessages
    : 0;
  const session = Object.freeze({
    id: sessionRaw.id,
    venueId: venue.id,
    status: sessionRaw.status,
    createdAt,
    expiresAt,
    lastSeq,
    remainingMessages,
  });
  const agent = normalizeAgent(data.agent, venue);
  if (!agent || !agent.displayName.endsWith(" [AI]")) throw new HiveVenueError("bad_response");
  const provider = normalizeProvider(data.provider);
  const connectionRaw = data.connection && typeof data.connection === "object" ? data.connection : {};
  const connection = Object.freeze({
    status: typeof connectionRaw.status === "string" ? connectionRaw.status.slice(0, 32) : provider.mock ? "mock" : "connected",
    label: typeof connectionRaw.label === "string" && connectionRaw.label.trim()
      ? connectionRaw.label.trim().slice(0, 160)
      : provider.mock
        ? venue.connection.mockLabel
        : venue.connection.liveLabel,
  });
  const rawMessages = Array.isArray(data.messages) ? data.messages : [];
  const messages = [];
  for (const item of rawMessages.slice(-HIVE_VENUE_LIMITS.historyMessages)) {
    const message = normalizeMessage(item);
    if (!message) throw new HiveVenueError("bad_response");
    messages.push(message);
  }
  let reply = null;
  if (data.reply !== null && data.reply !== undefined) {
    reply = normalizeMessage(data.reply);
    if (!reply) throw new HiveVenueError("bad_response");
  }
  return Object.freeze({
    ok: true,
    contract: HIVE_VENUE_CONTRACT_VERSION,
    venue: Object.freeze({ id: venue.id, name: venue.name }),
    session,
    agent,
    provider,
    connection,
    messages: Object.freeze(messages),
    reply,
    limits: Object.freeze({
      messageChars: HIVE_VENUE_LIMITS.messageChars,
      replyChars: HIVE_VENUE_LIMITS.replyChars,
      historyMessages: HIVE_VENUE_LIMITS.historyMessages,
      maxMessagesPerSession: HIVE_VENUE_LIMITS.maxMessagesPerSession,
    }),
  });
}

export function describeHiveVenueError(code) {
  return (
    {
      auth_required: "Private Hive conversations need a verified Discord resident session. Sign in with Discord first.",
      venues_disabled: "The private Hive venue adapter is switched off on this server.",
      unknown_venue: "That Hive venue is not registered.",
      unsupported_contract: "This town and the venue service speak different contract versions.",
      invalid_contract: "This town and the venue service speak different contract versions.",
      invalid_action: "That venue action is not allowed.",
      invalid_payload: "That venue request was not valid.",
      invalid_message: `Messages must be 1–${HIVE_VENUE_LIMITS.messageChars} characters of plain text.`,
      invalid_request_id: "That venue request could not be identified.",
      invalid_sequence: "That message arrived out of order. Press Retry.",
      invalid_replay: "That venue request was already used with different content.",
      request_in_flight: "Grommet [AI] is still answering the previous message. Wait for it, then press Retry.",
      session_not_found: "This private conversation is no longer available. Start a new one.",
      session_expired: "This private conversation expired. Start a new one.",
      session_ended: "This private conversation has ended. Start a new one.",
      session_full: "This conversation reached its message limit. Stop and start a new one.",
      session_limit: "Too many private conversations are open. Stop one and try again.",
      rate_limited: "You're sending messages too quickly. Wait a moment and press Retry.",
      provider_busy: "Grommet's venue provider is busy right now. Wait a moment and press Retry.",
      provider_not_approved: "The real ChatBridge venue provider has not been explicitly approved for this server.",
      provider_permissions_denied: "The real ChatBridge venue provider is not limited to conversation-only permissions.",
      provider_unavailable: "Grommet's venue provider is unavailable right now. Press Retry.",
      agent_unavailable: "Grommet [AI] is not available right now.",
      agent_paused: "Grommet [AI] is paused right now.",
      agent_revoked: "Grommet [AI] has been revoked and cannot answer.",
      agent_not_provisioned: "Grommet [AI] is not provisioned on this server yet.",
      service_offline: "Can't reach the town service. Check your connection and press Retry.",
      invalid_session: "Your resident sign-in expired. Reload and sign in again.",
      invalid_credential: "Your resident sign-in expired. Reload and sign in again.",
      invalid_proof: "That venue request could not be verified.",
      bad_response: "The venue service sent a response Rivet could not read.",
      request_aborted: "The request was cancelled.",
    }[code] ?? `Venue request failed (${code || "unknown error"}).`
  );
}

const LIVE_SESSION_STATUSES = new Set(["starting", "active", "sending", "reconnecting"]);

export function isHiveVenueSessionLive(status) {
  return LIVE_SESSION_STATUSES.has(status);
}

/** Leaving the venue (or town) must close a live private session safely. */
export function hiveVenueDepartureReason({ status, inRoom, inTown } = {}) {
  if (!isHiveVenueSessionLive(status)) return null;
  if (inTown === false) return "left_town";
  if (inRoom === false) return "left_venue";
  return null;
}
