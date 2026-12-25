// filename: js/shared-playback.js
// Metadata-only shared storefront playback state. Peers exchange track ids,
// play/pause/stop and position markers; media is always resolved and streamed
// locally from the authorized library, never sent over the peer connection.

export const SHOP_PLAYBACK_POLICY = Object.freeze({
  cooldownMs: 1200,
  maxInboundPerSecond: 4,
  minSyncDriftMs: 900,
  syncIntervalMs: 4000,
  maxPositionMs: 24 * 60 * 60 * 1000,
});

const TRACK_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function trackIdOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "string" && TRACK_ID_PATTERN.test(value) ? value : undefined;
}

export function sanitizePlaybackMessage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const shopId = typeof raw.shopId === "string" && TRACK_ID_PATTERN.test(raw.shopId) ? raw.shopId : null;
  if (!shopId) return null;
  const rev = Number(raw.rev);
  if (!Number.isSafeInteger(rev) || rev < 0 || rev > 10_000_000) return null;
  const trackId = trackIdOrNull(raw.trackId);
  if (trackId === undefined) return null;
  if (typeof raw.playing !== "boolean") return null;
  const positionMs = Number(raw.positionMs);
  if (!Number.isFinite(positionMs) || positionMs < 0 || positionMs > SHOP_PLAYBACK_POLICY.maxPositionMs) {
    return null;
  }
  const updatedBy = typeof raw.updatedBy === "string" && raw.updatedBy.length <= 128 ? raw.updatedBy : "";
  if (!updatedBy) return null;
  if (trackId === null && raw.playing) return null;
  return { shopId, rev, trackId, playing: raw.playing, positionMs, updatedBy };
}

export class SharedPlayback {
  constructor({
    shopId,
    peerId,
    now = () => Date.now(),
    cooldownMs = SHOP_PLAYBACK_POLICY.cooldownMs,
    maxInboundPerSecond = SHOP_PLAYBACK_POLICY.maxInboundPerSecond,
    onLocalChange = () => {},
    onRemoteChange = () => {},
  } = {}) {
    if (!shopId || !TRACK_ID_PATTERN.test(shopId)) throw new Error("invalid_shop_id");
    if (!peerId || typeof peerId !== "string") throw new Error("invalid_peer_id");
    this.shopId = shopId;
    this.peerId = peerId;
    this.now = now;
    this.cooldownMs = cooldownMs;
    this.maxInboundPerSecond = maxInboundPerSecond;
    this.onLocalChange = onLocalChange;
    this.onRemoteChange = onRemoteChange;
    this.state = {
      rev: 0,
      trackId: null,
      playing: false,
      positionMs: 0,
      updatedAt: now(),
      updatedBy: peerId,
    };
    this.lastLocalAt = -Infinity;
    this.lastSyncAt = 0;
    this.inbound = new Map();
  }

  positionMsAt(now = this.now()) {
    if (!this.state.playing || !this.state.trackId) return this.state.positionMs;
    return Math.min(
      SHOP_PLAYBACK_POLICY.maxPositionMs,
      this.state.positionMs + Math.max(0, now - this.state.updatedAt),
    );
  }

  snapshot(now = this.now()) {
    return {
      shopId: this.shopId,
      rev: this.state.rev,
      trackId: this.state.trackId,
      playing: this.state.playing,
      positionMs: this.positionMsAt(now),
      updatedBy: this.state.updatedBy,
    };
  }

  #localReady(now) {
    if (now - this.lastLocalAt < this.cooldownMs) return false;
    this.lastLocalAt = now;
    return true;
  }

  #commit(next, now) {
    this.state = {
      ...this.state,
      ...next,
      rev: this.state.rev + 1,
      updatedAt: now,
      updatedBy: this.peerId,
    };
    const snapshot = this.snapshot(now);
    this.lastSyncAt = now;
    this.onLocalChange(snapshot);
    return { applied: true, snapshot };
  }

  localPlay(trackId, { now = this.now(), positionMs = 0 } = {}) {
    if (typeof trackId !== "string" || !TRACK_ID_PATTERN.test(trackId)) {
      return { applied: false, reason: "invalid_track" };
    }
    if (!this.#localReady(now)) return { applied: false, reason: "cooldown" };
    return this.#commit(
      {
        trackId,
        playing: true,
        positionMs: Math.max(0, Math.min(SHOP_PLAYBACK_POLICY.maxPositionMs, Number(positionMs) || 0)),
      },
      now,
    );
  }

  localPause({ now = this.now() } = {}) {
    if (!this.state.trackId) return { applied: false, reason: "no_track" };
    if (!this.state.playing) return { applied: false, reason: "already_paused" };
    if (!this.#localReady(now)) return { applied: false, reason: "cooldown" };
    return this.#commit({ playing: false, positionMs: this.positionMsAt(now) }, now);
  }

  localResume({ now = this.now() } = {}) {
    if (!this.state.trackId) return { applied: false, reason: "no_track" };
    if (this.state.playing) return { applied: false, reason: "already_playing" };
    if (!this.#localReady(now)) return { applied: false, reason: "cooldown" };
    return this.#commit({ playing: true, positionMs: this.state.positionMs }, now);
  }

  localStop({ now = this.now() } = {}) {
    if (!this.state.trackId) return { applied: false, reason: "no_track" };
    if (!this.#localReady(now)) return { applied: false, reason: "cooldown" };
    return this.#commit({ trackId: null, playing: false, positionMs: 0 }, now);
  }

  localSeek(positionMs, { now = this.now() } = {}) {
    if (!this.state.trackId) return { applied: false, reason: "no_track" };
    const position = Number(positionMs);
    if (!Number.isFinite(position)) return { applied: false, reason: "invalid_position" };
    if (!this.#localReady(now)) return { applied: false, reason: "cooldown" };
    return this.#commit(
      {
        positionMs: Math.max(0, Math.min(SHOP_PLAYBACK_POLICY.maxPositionMs, position)),
        playing: this.state.playing,
      },
      now,
    );
  }

  receive(raw, fromPeerId, { now = this.now(), isAllowedTrack = () => true } = {}) {
    const message = sanitizePlaybackMessage(raw);
    if (!message) return { accepted: false, reason: "invalid" };
    if (message.shopId !== this.shopId) return { accepted: false, reason: "wrong_shop" };
    if (message.updatedBy === this.peerId && !fromPeerId) {
      return { accepted: false, reason: "self" };
    }
    const stamps = (this.inbound.get(fromPeerId) ?? []).filter((at) => now - at < 1000);
    if (stamps.length >= this.maxInboundPerSecond) {
      this.inbound.set(fromPeerId, stamps);
      return { accepted: false, reason: "rate_limited" };
    }
    stamps.push(now);
    this.inbound.set(fromPeerId, stamps);
    if (message.trackId !== null && !isAllowedTrack(message.trackId)) {
      return { accepted: false, reason: "unknown_track" };
    }

    const current = this.state;
    let sync = false;
    if (message.rev < current.rev) return { accepted: false, reason: "stale" };
    if (message.rev === current.rev) {
      if (message.updatedBy !== current.updatedBy) {
        if (message.updatedBy <= current.updatedBy) return { accepted: false, reason: "conflict_lost" };
      } else {
        const drift = Math.abs(message.positionMs - this.positionMsAt(now));
        if (!message.playing || drift < SHOP_PLAYBACK_POLICY.minSyncDriftMs) {
          return { accepted: false, reason: "in_sync" };
        }
        sync = true;
      }
    }
    if (message.trackId === null && message.playing) return { accepted: false, reason: "invalid" };
    this.state = {
      rev: message.rev,
      trackId: message.trackId,
      playing: message.playing,
      positionMs: message.positionMs,
      updatedAt: now,
      updatedBy: message.updatedBy,
    };
    const snapshot = this.snapshot(now);
    this.onRemoteChange(snapshot, { sync, fromPeerId });
    return { accepted: true, sync, snapshot };
  }

  syncDue(now = this.now()) {
    if (!this.state.trackId || !this.state.playing) return false;
    if (this.state.updatedBy !== this.peerId) return false;
    if (now - this.lastSyncAt < SHOP_PLAYBACK_POLICY.syncIntervalMs) return false;
    this.lastSyncAt = now;
    return true;
  }

  forgetPeer(peerId) {
    this.inbound.delete(peerId);
  }
}
