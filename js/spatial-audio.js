// filename: js/spatial-audio.js
// Fixed-position storefront audio. One media stream per listener is played
// through a PannerNode mounted at the shop speakers with smooth distance gain.
// Audio is never opened without an explicit gesture and hearing consent.

import { audioContext, musicDestination, unlockAudio } from "./sound.js";

export const SPATIAL_TUNING = Object.freeze({
  nearMetres: 3,
  farMetres: 30,
  unloadMetres: 38,
  smoothSeconds: 0.12,
  maxVolume: 1,
});

/** Inside a shop the same stream is full and open; outside it fades and is muffled through the frontage. */
export const INTERIOR_ACOUSTICS = Object.freeze({
  insideGain: 1,
  outsideGain: 1,
  outsideLowpassHz: 1900,
  insideLowpassHz: 12000,
  smoothSeconds: 0.16,
});

export function interiorAcousticLevel({ distance, volume = 0.7, muted = false, consent = false, tuning = SPATIAL_TUNING, inside = false, acoustics = INTERIOR_ACOUSTICS }) {
  if (muted || !consent) return { gain: 0, lowpassHz: acoustics.outsideLowpassHz, inside: Boolean(inside) };
  if (inside) {
    const bounded = Math.max(0, Math.min(SPATIAL_TUNING.maxVolume, Number(volume) || 0));
    return { gain: bounded * acoustics.insideGain, lowpassHz: acoustics.insideLowpassHz, inside: true };
  }
  return {
    gain: targetGain({ distance, volume, muted, consent, tuning }) * acoustics.outsideGain,
    lowpassHz: acoustics.outsideLowpassHz,
    inside: false,
  };
}

export function createSpatialTuning(overrides = {}) {
  const near = Number(overrides.nearMetres ?? SPATIAL_TUNING.nearMetres);
  const far = Number(overrides.farMetres ?? SPATIAL_TUNING.farMetres);
  const unload = Number(overrides.unloadMetres ?? SPATIAL_TUNING.unloadMetres);
  return {
    nearMetres: Number.isFinite(near) ? Math.max(0.5, Math.min(20, near)) : SPATIAL_TUNING.nearMetres,
    farMetres:
      Number.isFinite(far) && far > 0
        ? Math.max(2, Math.min(120, far))
        : SPATIAL_TUNING.farMetres,
    unloadMetres:
      Number.isFinite(unload) && unload > 0
        ? Math.max(2, Math.min(160, unload))
        : SPATIAL_TUNING.unloadMetres,
    smoothSeconds:
      Number.isFinite(Number(overrides.smoothSeconds)) && Number(overrides.smoothSeconds) >= 0
        ? Math.min(2, Number(overrides.smoothSeconds))
        : SPATIAL_TUNING.smoothSeconds,
  };
}

/** Smooth cosine fade: full at near, silent at far, no discontinuity. */
export function distanceGain(distance, tuning = SPATIAL_TUNING) {
  if (!Number.isFinite(distance)) return 0;
  const near = tuning.nearMetres;
  const far = Math.max(near + 0.001, tuning.farMetres);
  if (distance <= near) return 1;
  if (distance >= far) return 0;
  const t = (distance - near) / (far - near);
  return 0.5 * (1 + Math.cos(Math.PI * t));
}

export function targetGain({
  distance,
  volume = 0.7,
  muted = false,
  consent = false,
  tuning = SPATIAL_TUNING,
} = {}) {
  if (muted || !consent) return 0;
  const bounded = Math.max(0, Math.min(SPATIAL_TUNING.maxVolume, Number(volume) || 0));
  return bounded * distanceGain(distance, tuning);
}

export function isAllowedStreamUrl(value, allowedOrigins) {
  if (typeof value !== "string" || !value || value.length > 2048) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
    return false;
  }
  const origins = allowedOrigins instanceof Set ? allowedOrigins : new Set(allowedOrigins ?? []);
  return origins.has(url.origin);
}

function setListenerFromCamera(ctx, listener, listenerPose) {
  if (!listener || !listenerPose) return;
  const p = listenerPose.position;
  const f = listenerPose.forward;
  const up = listenerPose.up ?? { x: 0, y: 1, z: 0 };
  if (listener.positionX) {
    listener.positionX.setTargetAtTime(p.x, ctx.currentTime, 0.03);
    listener.positionY.setTargetAtTime(p.y, ctx.currentTime, 0.03);
    listener.positionZ.setTargetAtTime(p.z, ctx.currentTime, 0.03);
    listener.forwardX.setTargetAtTime(f.x, ctx.currentTime, 0.03);
    listener.forwardY.setTargetAtTime(f.y, ctx.currentTime, 0.03);
    listener.forwardZ.setTargetAtTime(f.z, ctx.currentTime, 0.03);
    listener.upX.setTargetAtTime(up.x, ctx.currentTime, 0.03);
    listener.upY.setTargetAtTime(up.y, ctx.currentTime, 0.03);
    listener.upZ.setTargetAtTime(up.z, ctx.currentTime, 0.03);
  } else {
    listener.setPosition?.(p.x, p.y, p.z);
    listener.setOrientation?.(f.x, f.y, f.z, up.x, up.y, up.z);
  }
}

export class SpatialStorefrontAudio {
  constructor({
    position,
    tuning = SPATIAL_TUNING,
    allowedOrigins = new Set(),
    volume = 0.7,
    isMuted = () => false,
    consent = false,
    contextFactory = () => audioContext(),
    unlock = () => unlockAudio(),
    AudioCtor = typeof Audio === "function" ? Audio : null,
    now = () => Date.now(),
  } = {}) {
    this.position = { ...position };
    this.tuning = createSpatialTuning(tuning);
    this.allowedOrigins = allowedOrigins;
    this.volume = Math.max(0, Math.min(1, Number(volume) || 0));
    this.isMuted = isMuted;
    this.consent = consent === true;
    this.contextFactory = contextFactory;
    this.unlock = unlock;
    this.AudioCtor = AudioCtor;
    this.now = now;
    this.ctx = null;
    this.gainNode = null;
    this.panner = null;
    this.filter = null;
    this.source = null;
    this.audio = null;
    this.track = null;
    this.playing = false;
    this.silent = false;
    this.lastError = null;
    this.lastTargetGain = 0;
    this.lastDistance = Infinity;
    this.lastInside = false;
    this.lastLowpassHz = INTERIOR_ACOUSTICS.outsideLowpassHz;
    this.silentStartAt = 0;
    this.silentOffset = 0;
    this.loaded = false;
  }

  #graph() {
    if (!this.ctx) this.ctx = this.contextFactory();
    const ctx = this.ctx;
    if (!ctx) return null;
    if (!this.gainNode) {
      this.gainNode = ctx.createGain();
      this.gainNode.gain.value = 0;
      this.gainNode.connect(musicDestination(ctx) ?? ctx.destination);
    }
    if (!this.panner) {
      this.panner = ctx.createPanner();
      this.panner.panningModel = "HRTF";
      this.panner.distanceModel = "linear";
      this.panner.refDistance = 1;
      this.panner.maxDistance = 10000;
      this.panner.rolloffFactor = 0;
      this.#placePanner();
      if (typeof ctx.createBiquadFilter === "function") {
        this.filter = ctx.createBiquadFilter();
        this.filter.type = "lowpass";
        this.filter.frequency.value = this.lastLowpassHz;
        if (this.filter.Q) this.filter.Q.value = 0.4;
        this.filter.connect(this.panner);
      }
      this.panner.connect(this.gainNode);
    }
    return ctx;
  }

  #placePanner() {
    if (!this.panner) return;
    if (this.panner.positionX) {
      this.panner.positionX.value = this.position.x;
      this.panner.positionY.value = this.position.y;
      this.panner.positionZ.value = this.position.z;
    } else {
      this.panner.setPosition?.(this.position.x, this.position.y, this.position.z);
    }
  }

  async unlockContext() {
    const ctx = this.#graph();
    if (!ctx) return false;
    const unlocked = await this.unlock();
    if (!unlocked && ctx.state !== "running") {
      this.lastError = "audio_locked";
      return false;
    }
    this.lastError = null;
    return true;
  }

  setConsent(consent) {
    this.consent = consent === true;
    if (!this.consent) {
      this.#pauseElement();
      this.#smoothTarget(0);
    }
    return this.consent;
  }

  setVolume(volume) {
    this.volume = Math.max(0, Math.min(1, Number(volume) || 0));
    return this.volume;
  }

  #smoothTarget(value) {
    this.lastTargetGain = value;
    if (!this.ctx || !this.gainNode) return;
    const param = this.gainNode.gain;
    const now = this.ctx.currentTime;
    if (typeof param.setTargetAtTime === "function") {
      param.setTargetAtTime(value, now, Math.max(0.01, this.tuning.smoothSeconds));
    } else {
      param.value = value;
    }
  }

  #pauseElement() {
    if (this.audio) {
      try {
        this.audio.pause();
      } catch {
        /* already gone */
      }
    }
  }

  #teardownSource() {
    if (this.audio) {
      this.#pauseElement();
      this.audio.removeAttribute?.("src");
      try {
        this.audio.load?.();
      } catch {
        /* ignore */
      }
      this.audio = null;
    }
    try {
      this.source?.disconnect?.();
    } catch {
      /* ignore */
    }
    this.source = null;
  }

  unload() {
    this.#teardownSource();
    this.track = null;
    this.playing = false;
    this.silent = false;
    this.loaded = false;
    this.#smoothTarget(0);
  }

  dispose() {
    this.unload();
    if (this.panner) {
      try {
        this.panner.disconnect();
      } catch {
        /* ignore */
      }
      this.panner = null;
    }
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        /* ignore */
      }
      this.gainNode = null;
    }
    if (this.filter) {
      try {
        this.filter.disconnect();
      } catch {
        /* ignore */
      }
      this.filter = null;
    }
    this.ctx = null;
  }

  async load({ track, startAtSeconds = 0, playing = false, consent = this.consent } = {}) {
    if (!track || typeof track.id !== "string") {
      this.unload();
      return false;
    }
    this.consent = consent === true;
    const sameTrack = this.track?.id === track.id;
    const start = Number.isFinite(startAtSeconds) ? Math.max(0, startAtSeconds) : 0;
    if (sameTrack && this.loaded) {
      this.playing = playing === true;
      if (this.silent) {
        this.silentOffset = start;
        this.silentStartAt = this.now();
      } else if (this.audio) {
        try {
          if (Math.abs((this.audio.currentTime || 0) - start) > 1.2) this.audio.currentTime = start;
        } catch {
          /* metadata may not be ready yet */
        }
        if (this.playing && this.consent) await this.#play();
        else this.#pauseElement();
      }
      return true;
    }

    this.unload();
    this.track = { id: track.id, title: track.title, artist: track.artist };
    this.silent = track.silent === true || !track.streamUrl;
    if (this.silent) {
      this.silentOffset = start;
      this.silentStartAt = this.now();
      this.loaded = true;
      this.playing = playing === true;
      return true;
    }
    if (!isAllowedStreamUrl(track.streamUrl, this.allowedOrigins)) {
      this.lastError = "stream_not_allowed";
      this.track = null;
      return false;
    }
    const ctx = this.#graph();
    if (!ctx || !this.AudioCtor) {
      this.lastError = "audio_unavailable";
      this.track = null;
      return false;
    }
    const audio = new this.AudioCtor();
    audio.crossOrigin = "anonymous";
    audio.preload = "auto";
    audio.src = track.streamUrl;
    this.audio = audio;
    this.source = ctx.createMediaElementSource(audio);
    this.source.connect(this.filter ?? this.panner);
    this.loaded = true;
    this.playing = playing === true;
    const seek = () => {
      if (!this.audio) return;
      try {
        this.audio.currentTime = start;
      } catch {
        /* ignore */
      }
    };
    audio.addEventListener?.("loadedmetadata", seek, { once: true });
    if (this.playing && this.consent && (await this.unlockContext())) {
      await this.#play();
    }
    return true;
  }

  async #play() {
    if (!this.audio) return false;
    try {
      await this.audio.play();
      this.lastError = null;
      return true;
    } catch {
      this.playing = false;
      this.lastError = "gesture_required";
      return false;
    }
  }

  async setPlayback({ playing, consent = this.consent, startAtSeconds } = {}) {
    this.consent = consent === true;
    this.playing = playing === true;
    if (!this.playing) {
      this.#pauseElement();
      return true;
    }
    if (this.silent) {
      if (Number.isFinite(startAtSeconds)) {
        this.silentOffset = Math.max(0, startAtSeconds);
        this.silentStartAt = this.now();
      } else if (!this.silentStartAt) {
        this.silentStartAt = this.now();
      }
      return true;
    }
    if (!this.consent) return false;
    if (!(await this.unlockContext())) return false;
    return this.#play();
  }

  currentTimeSeconds() {
    if (!this.track) return 0;
    if (this.silent) {
      if (!this.playing) return this.silentOffset;
      return this.silentOffset + Math.max(0, (this.now() - this.silentStartAt) / 1000);
    }
    return Number.isFinite(this.audio?.currentTime) ? this.audio.currentTime : 0;
  }

  update({ listener = null, distance = Infinity, volume = this.volume, consent = this.consent, muted, inside = false } = {}) {
    const isMuted = muted === undefined ? this.isMuted() : muted;
    this.lastDistance = distance;
    this.lastInside = inside === true;
    this.volume = Math.max(0, Math.min(1, Number(volume) || 0));
    this.consent = consent === true;
    if (this.ctx && listener) setListenerFromCamera(this.ctx, this.ctx.listener, listener);
    if (this.ctx && this.panner) this.#placePanner();
    const acoustic = interiorAcousticLevel({
      distance,
      volume: this.volume,
      muted: isMuted,
      consent: this.consent,
      tuning: this.tuning,
      inside: this.lastInside,
      acoustics: this.acoustics ?? INTERIOR_ACOUSTICS,
    });
    this.lastLowpassHz = acoustic.lowpassHz;
    if (this.filter?.frequency && this.ctx) {
      const t = this.ctx.currentTime;
      if (typeof this.filter.frequency.setTargetAtTime === "function") {
        this.filter.frequency.setTargetAtTime(acoustic.lowpassHz, t, INTERIOR_ACOUSTICS.smoothSeconds);
      } else {
        this.filter.frequency.value = acoustic.lowpassHz;
      }
    }
    const target = this.track ? acoustic.gain : 0;
    this.#smoothTarget(target);
    if (isMuted || !this.consent) this.#pauseElement();
    return target;
  }
}
