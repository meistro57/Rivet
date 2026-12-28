// filename: server/src/store.js
// Short-lived in-memory state: OAuth states, exchange tickets, refresh
// sessions and proof-of-possession challenges. Nothing here is written to disk
// and nothing here is logged.

import { sameHash, sha256B64url } from "./util.js";

export class MemoryStore {
  constructor({ clock = Date.now } = {}) {
    this.clock = clock;
    this.oauthStates = new Map();
    this.tickets = new Map();
    this.challenges = new Map();
    this.sessions = new Map();
  }

  #expired(record) {
    return record.expiresAt <= this.clock();
  }

  putOAuthState(record) {
    this.oauthStates.set(record.stateHash, record);
  }

  /**
   * Consumes a state only when the browser binding cookie matches. A wrong
   * cookie does not burn a legitimate visitor's pending state.
   */
  consumeOAuthState(state, binding) {
    const stateHash = sha256B64url(state);
    const record = this.oauthStates.get(stateHash);
    if (!record) return null;
    if (this.#expired(record)) {
      this.oauthStates.delete(stateHash);
      return null;
    }
    const bindingHash = sha256B64url(binding);
    if (!sameHash(record.bindingHash, bindingHash)) return null;
    this.oauthStates.delete(stateHash);
    return record;
  }

  putTicket(record) {
    this.tickets.set(record.ticketHash, record);
  }

  consumeTicket(ticket) {
    const ticketHash = sha256B64url(ticket);
    const record = this.tickets.get(ticketHash);
    if (!record) return null;
    this.tickets.delete(ticketHash);
    if (this.#expired(record)) return null;
    return record;
  }

  putChallenge(record) {
    this.challenges.set(record.challengeId, record);
  }

  consumeChallenge(challengeId) {
    const record = this.challenges.get(challengeId);
    if (!record) return null;
    this.challenges.delete(challengeId);
    if (this.#expired(record)) return null;
    return record;
  }

  createSession(refreshToken, session) {
    const refreshTokenHash = sha256B64url(refreshToken);
    this.sessions.set(refreshTokenHash, { ...session, refreshTokenHash });
  }

  getSession(refreshToken) {
    const refreshTokenHash = sha256B64url(refreshToken);
    const session = this.sessions.get(refreshTokenHash);
    if (!session) return null;
    if (this.#expired(session)) {
      this.sessions.delete(refreshTokenHash);
      return null;
    }
    return session;
  }

  rotateSession(oldRefreshToken, newRefreshToken, updates) {
    const oldHash = sha256B64url(oldRefreshToken);
    const current = this.sessions.get(oldHash);
    if (!current || this.#expired(current)) {
      if (current) this.sessions.delete(oldHash);
      return null;
    }
    this.sessions.delete(oldHash);
    const newHash = sha256B64url(newRefreshToken);
    const next = {
      ...current,
      ...updates,
      refreshTokenHash: newHash,
    };
    this.sessions.set(newHash, next);
    return next;
  }

  revokeSession(refreshToken, expectedPlayerPublicKey) {
    const hash = sha256B64url(refreshToken);
    const session = this.sessions.get(hash);
    if (!session) return false;
    if (expectedPlayerPublicKey && session.playerPublicKey !== expectedPlayerPublicKey) {
      return false;
    }
    this.sessions.delete(hash);
    return true;
  }

  revokeSessionsForAgent(agentId) {
    let removed = 0;
    for (const [hash, session] of this.sessions) {
      if (session.agentId === agentId) {
        this.sessions.delete(hash);
        removed += 1;
      }
    }
    return removed;
  }

  hasActiveCredential({ credentialId, residentId, playerPublicKey }) {
    if (typeof credentialId !== "string" || !credentialId) return false;
    const now = this.clock();
    for (const [hash, session] of this.sessions) {
      if (this.#expired(session)) {
        this.sessions.delete(hash);
        continue;
      }
      if (
        session.expiresAt > now &&
        session.currentCredentialId === credentialId &&
        session.residentId === residentId &&
        session.playerPublicKey === playerPublicKey
      ) {
        return true;
      }
    }
    return false;
  }

  cleanup() {
    const now = this.clock();
    for (const map of [this.oauthStates, this.tickets, this.challenges, this.sessions]) {
      for (const [key, record] of map) {
        if (record.expiresAt <= now) map.delete(key);
      }
    }
  }
}
