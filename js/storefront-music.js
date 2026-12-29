// filename: js/storefront-music.js
// Orchestrates Grommet's Grooves: catalog fetching, metadata-only shared shop
// playback, one spatial WebAudio stream mounted at the storefront speakers,
// opt-in hearing consent, smooth gain, and cleanup when leaving range or
// signing out.

import { HiveCatalogClient, HiveClientError, fixtureCatalog, formatDuration } from "./hive-library.js";
import { SharedPlayback, SHOP_PLAYBACK_POLICY } from "./shared-playback.js";
import { SpatialStorefrontAudio, createSpatialTuning, distanceGain } from "./spatial-audio.js";
import { fetchHiveCatalog, randomNonce } from "./discord-auth.js";

export const GROMET_SHOP_ID = "grommet-grooves";

export function hiveConfig(config = {}) {
  const raw = config.HIVE_LIBRARY ?? {};
  const origins = Array.isArray(raw.MEDIA_ORIGINS)
    ? raw.MEDIA_ORIGINS
    : typeof raw.MEDIA_ORIGINS === "string"
      ? raw.MEDIA_ORIGINS.split(",").map((value) => value.trim()).filter(Boolean)
      : [];
  return {
    enabled: raw.ENABLED === true,
    mediaOrigins: new Set(origins),
    tuning: createSpatialTuning({
      nearMetres: raw.NEAR_METRES,
      farMetres: raw.FAR_METRES,
      unloadMetres: raw.UNLOAD_METRES,
      smoothSeconds: raw.SMOOTH_SECONDS,
    }),
    defaultVolume: Number.isFinite(Number(raw.VOLUME)) ? Math.max(0, Math.min(1, Number(raw.VOLUME))) : 0.7,
  };
}

export class StorefrontMusic {
  constructor({
    config,
    getSession,
    speakerPosition,
    initialSettings = {},
    isMuted = () => false,
    externalVolume = false,
    fetchImpl = globalThis.fetch,
    audio: providedAudio = null,
    library: providedLibrary = null,
    now = () => Date.now(),
    onUpdate = () => {},
    onSettingsChange = () => {},
  } = {}) {
    this.config = hiveConfig(config);
    this.getSession = getSession;
    this.now = now;
    this.onUpdate = onUpdate;
    this.onSettingsChange = onSettingsChange;
    this.localId = randomNonce(12);
    this.volume = Math.max(
      0,
      Math.min(1, Number.isFinite(Number(initialSettings.volume)) ? Number(initialSettings.volume) : this.config.defaultVolume),
    );
    this.consent = initialSettings.consent === true;
    this.externalVolume = externalVolume === true;
    this.shared = initialSettings.shared !== false;
    this.catalog = null;
    this.tracks = new Map();
    this.loading = false;
    this.error = null;
    this.notice = null;
    this.lastCommandNotice = null;
    this.transport = { broadcast: () => {}, sendTo: () => {} };
    this.sessionTrack = null;
    this.unloadedOutOfRange = false;

    this.library =
      providedLibrary ??
      new HiveCatalogClient({
        enabled: this.config.enabled,
        mediaOrigins: this.config.mediaOrigins,
        now,
        requestCatalog: async (params) => {
          const session = this.getSession?.();
          if (!session?.credential || !session?.payload?.jti || !session?.secret) {
            throw new HiveClientError("invalid_session");
          }
          if (!session.auth) throw new HiveClientError("library_disabled");
          return fetchHiveCatalog({
            auth: session.auth,
            secret: session.secret,
            credential: session.credential,
            credentialId: session.payload.jti,
            ...params,
            fetchImpl,
            now: now(),
          });
        },
      });

    this.audio =
      providedAudio ??
      new SpatialStorefrontAudio({
        position: speakerPosition ?? { x: -20.6, y: 4.05, z: -38.28 },
        tuning: this.config.tuning,
        allowedOrigins: this.config.mediaOrigins,
        volume: this.externalVolume ? 1 : this.volume,
        isMuted,
        consent: this.consent,
        now,
      });

    this.playback = new SharedPlayback({
      shopId: GROMET_SHOP_ID,
      peerId: this.localId,
      now,
      onLocalChange: (snapshot) => this.#handleLocalChange(snapshot),
      onRemoteChange: (snapshot, info) => this.#handleRemoteChange(snapshot, info),
    });
  }

  setTransport({ broadcast = () => {}, sendTo = () => {} } = {}) {
    this.transport = { broadcast, sendTo };
  }

  settings() {
    return { volume: this.volume, consent: this.consent, shared: this.shared };
  }

  #changed() {
    this.onUpdate(this.view());
  }

  #settingsChanged() {
    this.onSettingsChange(this.settings());
    this.#changed();
  }

  view() {
    const snapshot = this.playback.snapshot(this.now());
    const track = snapshot.trackId ? this.tracks.get(snapshot.trackId) ?? null : null;
    return {
      catalog: this.catalog,
      loading: this.loading,
      error: this.error,
      notice: this.notice,
      lastCommandNotice: this.lastCommandNotice,
      active: Boolean(snapshot.trackId),
      trackId: snapshot.trackId,
      track,
      playing: snapshot.playing,
      positionMs: this.playback.positionMsAt(this.now()),
      durationMs: track?.durationSeconds ? track.durationSeconds * 1000 : 0,
      volume: this.volume,
      consent: this.consent,
      shared: this.shared,
      audioLoaded: this.audio.loaded,
      audioError: this.audio.lastError,
      distance: this.audio.lastDistance,
      gain: this.audio.lastTargetGain,
      rangeGain: distanceGain(this.audio.lastDistance, this.config.tuning),
      positionText: formatTime(this.playback.positionMsAt(this.now()) / 1000),
      durationText: formatDuration(track?.durationSeconds ?? 0),
      playbackMode: "spatial",
    };
  }

  async prepare() {
    return this.loadCatalog({ pageSize: 50 });
  }

  async loadCatalog(options = {}) {
    this.loading = true;
    this.error = null;
    this.#changed();
    try {
      const result = await this.library.list({
        query: options.query ?? "",
        page: options.page ?? 1,
        pageSize: options.pageSize ?? 12,
        sort: options.sort === "title" ? "title" : "newest",
        force: options.force === true,
      });
      this.catalog = result;
      this.notice = result.active ? null : result.notice ?? null;
      for (const release of result.releases) if (release?.id) this.tracks.set(release.id, release);
      this.loading = false;
      if (this.catalog.active && this.playback.state.trackId) {
        const track = this.tracks.get(this.playback.state.trackId);
        if (track) await this.#loadTrackForState(track);
      }
      this.#changed();
      return result;
    } catch (error) {
      this.loading = false;
      this.error = error?.code ?? "library_unavailable";
      this.#changed();
      throw error;
    }
  }

  async ensureTrack(trackId) {
    if (this.tracks.has(trackId)) return this.tracks.get(trackId);
    try {
      await this.loadCatalog({ pageSize: 50, force: false });
    } catch {
      return null;
    }
    return this.tracks.get(trackId) ?? null;
  }

  async enableAudio() {
    this.consent = true;
    this.audio.setConsent(true);
    await this.audio.unlockContext();
    this.#settingsChanged();
    if (this.playback.state.trackId && this.playback.state.playing) {
      const track = this.tracks.get(this.playback.state.trackId);
      if (track) await this.#loadTrackForState(track);
    }
    return this.consent;
  }

  async setConsent(consent) {
    this.consent = consent === true;
    this.audio.setConsent(this.consent);
    if (this.consent) await this.audio.unlockContext();
    this.#settingsChanged();
    if (this.consent && this.playback.state.trackId && this.playback.state.playing) {
      const track = this.tracks.get(this.playback.state.trackId);
      if (track) await this.#loadTrackForState(track);
    }
    return this.consent;
  }

  setVolume(volume) {
    this.volume = Math.max(0, Math.min(1, Number(volume) || 0));
    this.audio.setVolume(this.externalVolume ? 1 : this.volume);
    this.#settingsChanged();
    return this.volume;
  }

  setShared(shared) {
    this.shared = shared === true;
    this.#settingsChanged();
    if (this.shared && this.playback.state.trackId) {
      this.transport.broadcast(this.playback.snapshot(this.now()));
    }
  }

  checkTrack(trackId) {
    const track = this.tracks.get(trackId);
    if (!track) return { ok: false, error: "unknown_track" };
    if (!track.playable && !track.silent) return { ok: false, error: "stream_not_allowed" };
    return { ok: true, track };
  }

  async playTrack(trackId) {
    const check = this.checkTrack(trackId);
    if (!check.ok) {
      this.lastCommandNotice = check.error;
      this.#changed();
      return false;
    }
    if (!this.consent) await this.enableAudio();
    const result = this.playback.localPlay(trackId, { now: this.now() });
    this.lastCommandNotice = result.applied ? null : result.reason;
    if (result.applied) await this.#loadTrackForState(check.track);
    this.#changed();
    return result.applied;
  }

  async togglePlay() {
    if (!this.playback.state.trackId) return false;
    if (this.playback.state.playing) {
      const result = this.playback.localPause({ now: this.now() });
      this.lastCommandNotice = result.applied ? null : result.reason;
      return result.applied;
    }
    if (!this.consent) await this.enableAudio();
    const result = this.playback.localResume({ now: this.now() });
    this.lastCommandNotice = result.applied ? null : result.reason;
    if (result.applied) {
      const track = this.tracks.get(this.playback.state.trackId);
      if (track) await this.#loadTrackForState(track);
    }
    return result.applied;
  }

  stop() {
    const result = this.playback.localStop({ now: this.now() });
    this.lastCommandNotice = result.applied ? null : result.reason;
    if (result.applied) {
      this.audio.unload();
      this.unloadedOutOfRange = false;
    }
    return result.applied;
  }

  async seekSeconds(seconds) {
    const target = Math.max(0, Number(seconds) || 0);
    const result = this.playback.localSeek(target * 1000, { now: this.now() });
    this.lastCommandNotice = result.applied ? null : result.reason;
    if (result.applied) {
      const track = this.tracks.get(this.playback.state.trackId);
      if (track) await this.#loadTrackForState(track);
    }
    this.#changed();
    return result.applied;
  }

  queue() {
    return this.catalog?.releases ?? [];
  }

  async step(direction) {
    const queue = this.queue();
    if (!queue.length) return false;
    const index = queue.findIndex((item) => item.id === this.playback.state.trackId);
    const nextIndex = index < 0 ? 0 : (index + direction + queue.length) % queue.length;
    return this.playTrack(queue[nextIndex].id);
  }

  async next() {
    return this.step(1);
  }

  async previous() {
    return this.step(-1);
  }

  #handleLocalChange(snapshot) {
    if (this.shared) this.transport.broadcast(snapshot);
    const track = snapshot.trackId ? this.tracks.get(snapshot.trackId) : null;
    if (!track || !snapshot.playing) {
      if (!track) this.audio.unload();
      else {
        this.audio.load({
          track,
          startAtSeconds: snapshot.positionMs / 1000,
          playing: false,
          consent: this.consent,
        });
      }
      this.#changed();
      return;
    }
    void this.#loadTrackForState(track);
  }

  async #handleRemoteChange(snapshot, { sync } = {}) {
    if (!snapshot.trackId || !snapshot.playing) {
      this.audio.unload();
      this.#changed();
      return;
    }
    let track = this.tracks.get(snapshot.trackId);
    if (!track) track = await this.ensureTrack(snapshot.trackId);
    if (!track) {
      this.error = "track_unavailable";
      this.#changed();
      return;
    }
    if (this.consent) await this.#loadTrackForState(track);
    else this.audio.unload();
    this.#changed();
  }

  async #loadTrackForState(track) {
    const snapshot = this.playback.snapshot(this.now());
    if (!track || snapshot.trackId !== track.id) return;
    const loaded = await this.audio.load({
      track,
      startAtSeconds: snapshot.positionMs / 1000,
      playing: snapshot.playing,
      consent: this.consent,
    });
    if (!loaded) this.error = this.audio.lastError ?? "stream_not_allowed";
    else if (this.error === "stream_not_allowed") this.error = null;
    this.#changed();
  }

  receive(message, fromPeerId) {
    if (!this.shared) return { accepted: false, reason: "personal_mode" };
    const result = this.playback.receive(message, fromPeerId, { now: this.now() });
    if (result.accepted) this.#changed();
    return result;
  }

  sendSnapshotTo(peerId) {
    if (!this.playback.state.trackId) return false;
    this.transport.sendTo(this.playback.snapshot(this.now()), peerId);
    return true;
  }

  forgetPeer(peerId) {
    this.playback.forgetPeer(peerId);
  }

  tick({ listener = null, position = null, muted, inside = false, now = this.now() } = {}) {
    const distance = position
      ? Math.hypot(
          position.x - this.audio.position.x,
          position.z - this.audio.position.z,
        )
      : Infinity;
    if (this.playback.state.trackId && this.playback.state.playing) {
      const elapsed = this.playback.positionMsAt(now);
      const track = this.tracks.get(this.playback.state.trackId);
      if (track?.durationSeconds && elapsed >= track.durationSeconds * 1000 + 250) {
        const result = this.playback.localStop({ now });
        if (result.applied) {
          this.audio.unload();
          this.unloadedOutOfRange = false;
        }
      } else if (this.playback.state.trackId) {
        if (distance > this.config.tuning.unloadMetres) {
          if (this.audio.loaded) {
            this.audio.unload();
            this.unloadedOutOfRange = true;
          }
        } else if (
          this.unloadedOutOfRange &&
          distance <= this.config.tuning.farMetres &&
          this.consent &&
          track
        ) {
          this.unloadedOutOfRange = false;
          void this.#loadTrackForState(track);
        } else if (this.consent && !this.audio.loaded && track && distance <= this.config.tuning.farMetres) {
          void this.#loadTrackForState(track);
        }
      }
    }
    this.lastInside = inside === true;
    this.audio.update({
      listener,
      distance,
      volume: this.externalVolume ? 1 : this.volume,
      consent: this.consent,
      muted,
      inside: this.lastInside,
    });
    if (this.shared && this.playback.syncDue(now)) {
      this.transport.broadcast(this.playback.snapshot(now));
    }
    return this.audio.lastTargetGain;
  }

  leaveRange() {
    if (this.audio.loaded) {
      this.audio.unload();
      this.unloadedOutOfRange = true;
    }
  }

  dispose() {
    this.audio.dispose();
    this.unloadedOutOfRange = false;
  }
}

function formatTime(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export { SHOP_PLAYBACK_POLICY, fixtureCatalog };
