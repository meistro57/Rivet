// filename: server/src/presence.js
// Authenticated live resident presence. Records are keyed by the opaque
// resident id from signed credentials, never by Discord ids or display names.
// Multiple tabs/devices are tracked as separate connections under one resident.
// The record shape includes future AI/agent fields, but agent presence is
// refused until a later release explicitly enables an operator-approved gateway.

import { AuthError } from "./errors.js";
import { sanitizeDisplayName } from "./util.js";

export const PRESENCE_KINDS = Object.freeze({
  HUMAN: "human",
  AGENT: "agent",
});

const RESIDENT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const PRESENCE_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const SOURCE_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const CAPABILITY_PATTERN = /^[a-z][a-z0-9_.:-]{0,63}$/;

export class PresenceRegistry {
  constructor({ ttlMs = 45_000, clock = Date.now, allowAgents = false } = {}) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error("ttlMs must be positive");
    this.ttlMs = ttlMs;
    this.clock = clock;
    this.allowAgents = allowAgents === true;
    this.residents = new Map();
  }

  #purge(now) {
    for (const [residentId, resident] of this.residents) {
      for (const [presenceId, connection] of resident.connections) {
        if (connection.expiresAt <= now) resident.connections.delete(presenceId);
      }
      if (resident.connections.size === 0) this.residents.delete(residentId);
    }
  }

  #normalize({ residentId, displayName, kind, source, capabilities, label }) {
    if (typeof residentId !== "string" || !RESIDENT_ID_PATTERN.test(residentId)) {
      throw new AuthError("invalid_resident", 400);
    }
    if (kind !== PRESENCE_KINDS.HUMAN && kind !== PRESENCE_KINDS.AGENT) {
      throw new AuthError("invalid_resident_kind", 400);
    }
    if (kind === PRESENCE_KINDS.AGENT && !this.allowAgents) {
      throw new AuthError("agent_access_disabled", 403);
    }
    if (typeof source !== "string" || !SOURCE_PATTERN.test(source)) {
      throw new AuthError("invalid_presence_source", 400);
    }
    if (kind === PRESENCE_KINDS.HUMAN && source !== "browser") {
      throw new AuthError("invalid_presence_source", 400);
    }
    const caps = Array.isArray(capabilities) ? capabilities : [];
    if (
      caps.length > 32 ||
      !caps.every((cap) => typeof cap === "string" && CAPABILITY_PATTERN.test(cap))
    ) {
      throw new AuthError("invalid_capabilities", 400);
    }
    return {
      residentId,
      displayName: sanitizeDisplayName(displayName),
      kind,
      source,
      capabilities: [...new Set(caps)],
      label: typeof label === "string" ? sanitizeDisplayName(label).slice(0, 64) : "",
    };
  }

  #snapshot(resident) {
    let lastSeenAt = 0;
    let expiresAt = 0;
    for (const connection of resident.connections.values()) {
      if (connection.lastSeenAt > lastSeenAt) lastSeenAt = connection.lastSeenAt;
      if (connection.expiresAt > expiresAt) expiresAt = connection.expiresAt;
    }
    return {
      id: resident.residentId,
      displayName: resident.displayName,
      kind: resident.kind,
      source: resident.source,
      label: resident.label || null,
      capabilities: [...resident.capabilities],
      connections: resident.connections.size,
      lastSeenAt: new Date(lastSeenAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  #requirePresenceId(presenceId) {
    if (typeof presenceId !== "string" || !PRESENCE_ID_PATTERN.test(presenceId)) {
      throw new AuthError("invalid_presence_id", 400);
    }
  }

  connectionIssuedAt(residentId, presenceId) {
    const now = this.clock();
    this.#purge(now);
    const connection = this.residents.get(residentId)?.connections.get(presenceId);
    return connection ? connection.issuedAt : null;
  }

  heartbeat({
    residentId,
    displayName,
    credentialId,
    credentialExpiresAt,
    presenceId,
    issuedAt,
    kind = PRESENCE_KINDS.HUMAN,
    source = "browser",
    capabilities = [],
    label = "",
  }) {
    const now = this.clock();
    this.#purge(now);
    const identity = this.#normalize({
      residentId,
      displayName,
      kind,
      source,
      capabilities,
      label,
    });
    this.#requirePresenceId(presenceId);
    if (typeof credentialId !== "string" || !credentialId || credentialId.length > 128) {
      throw new AuthError("invalid_credential_id", 400);
    }
    if (!Number.isFinite(credentialExpiresAt) || credentialExpiresAt <= now) {
      throw new AuthError("credential_expired", 401);
    }
    if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0) {
      throw new AuthError("invalid_proof", 401);
    }

    let resident = this.residents.get(identity.residentId);
    if (resident && resident.kind !== identity.kind) {
      throw new AuthError("resident_kind_conflict", 409);
    }
    if (!resident) {
      resident = {
        residentId: identity.residentId,
        displayName: identity.displayName,
        kind: identity.kind,
        source: identity.source,
        label: identity.label,
        capabilities: identity.capabilities,
        connections: new Map(),
      };
      this.residents.set(identity.residentId, resident);
    }

    const previous = resident.connections.get(presenceId);
    if (previous && issuedAt <= previous.issuedAt) {
      throw new AuthError("invalid_presence_proof", 401);
    }

    resident.displayName = identity.displayName;
    resident.source = identity.source;
    resident.label = identity.label;
    resident.capabilities = identity.capabilities;

    const expiresAt = Math.min(now + this.ttlMs, credentialExpiresAt);
    resident.connections.set(presenceId, {
      presenceId,
      issuedAt,
      lastSeenAt: now,
      expiresAt,
      credentialId,
      credentialExpiresAt,
    });

    return {
      resident: this.#snapshot(resident),
      connection: {
        presenceId,
        issuedAt,
        lastSeenAt: new Date(now).toISOString(),
        expiresAt: new Date(expiresAt).toISOString(),
      },
    };
  }

  disconnect({ residentId, presenceId }) {
    const now = this.clock();
    this.#purge(now);
    this.#requirePresenceId(presenceId);
    const resident = this.residents.get(residentId);
    if (!resident) return false;
    const removed = resident.connections.delete(presenceId);
    if (removed && resident.connections.size === 0) this.residents.delete(residentId);
    return removed;
  }

  disconnectResident(residentId) {
    const now = this.clock();
    this.#purge(now);
    return this.residents.delete(residentId);
  }

  get(residentId) {
    const now = this.clock();
    this.#purge(now);
    const resident = this.residents.get(residentId);
    return resident ? this.#snapshot(resident) : null;
  }

  list({ kind } = {}) {
    const now = this.clock();
    this.#purge(now);
    const residents = [...this.residents.values()]
      .filter((resident) => kind === undefined || resident.kind === kind)
      .map((resident) => this.#snapshot(resident))
      .sort((a, b) => {
        const byName = a.displayName.localeCompare(b.displayName, "en", { sensitivity: "base" });
        return byName !== 0 ? byName : a.id.localeCompare(b.id);
      });
    return residents;
  }

  summary() {
    const residents = this.list();
    return {
      count: residents.length,
      connections: residents.reduce((total, resident) => total + resident.connections, 0),
      residents,
    };
  }

  cleanup() {
    this.#purge(this.clock());
  }

  clear() {
    this.residents.clear();
  }
}
