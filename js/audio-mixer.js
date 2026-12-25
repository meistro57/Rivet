// filename: js/audio-mixer.js
// Persistent audio settings and the shared limiter-protected WebAudio mixer.

export const AUDIO_DEFAULTS = Object.freeze({
  muted: false,
  masterVolume: 1,
  musicVolume: 0.85,
  effectsVolume: 0.9,
});

export const AUDIO_LIMITER = Object.freeze({
  threshold: -3,
  knee: 0,
  ratio: 20,
  attack: 0.003,
  release: 0.25,
});

export const AUDIO_SMOOTH_SECONDS = 0.02;
export const FALLBACK_MASTER_HEADROOM = 0.75;
export const LEGACY_EFFECTS_GAIN = 0.35;

const isFiniteNumber = (value) =>
  value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));

export function clampVolume(value, fallback = 0) {
  return isFiniteNumber(value) ? Math.max(0, Math.min(1, Number(value))) : fallback;
}

export function cleanAudioSettings(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const musicSource = isFiniteNumber(source.musicVolume) ? source.musicVolume : source.listenVolume;
  return {
    muted: source.muted === true,
    masterVolume: clampVolume(source.masterVolume, AUDIO_DEFAULTS.masterVolume),
    musicVolume: clampVolume(musicSource, AUDIO_DEFAULTS.musicVolume),
    effectsVolume: clampVolume(source.effectsVolume, AUDIO_DEFAULTS.effectsVolume),
  };
}

export function mergeAudioSettings(current = {}, patch = {}) {
  const base = cleanAudioSettings(current);
  const source = patch && typeof patch === "object" ? patch : {};
  const next = { ...base };
  if ("muted" in source) next.muted = source.muted === true;
  if ("masterVolume" in source) next.masterVolume = clampVolume(source.masterVolume, base.masterVolume);
  if ("effectsVolume" in source) next.effectsVolume = clampVolume(source.effectsVolume, base.effectsVolume);
  if ("musicVolume" in source) next.musicVolume = clampVolume(source.musicVolume, base.musicVolume);
  else if ("listenVolume" in source) next.musicVolume = clampVolume(source.listenVolume, base.musicVolume);
  return next;
}

export function effectiveMixGains(settings = {}) {
  const clean = cleanAudioSettings(settings);
  if (clean.muted) return { master: 0, music: 0, effects: 0 };
  return {
    master: clean.masterVolume,
    music: clean.masterVolume * clean.musicVolume,
    effects: clean.masterVolume * clean.effectsVolume,
  };
}

function setGain(param, value, ctx, immediate, smoothSeconds) {
  if (!param) return;
  const target = Math.max(0, Math.min(1, Number(value) || 0));
  if (immediate || typeof param.setTargetAtTime !== "function") {
    param.value = target;
    return;
  }
  param.setTargetAtTime(target, Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0, smoothSeconds);
}

function setLimiterParam(param, value) {
  if (param && typeof param === "object") param.value = value;
}

export function createAudioMixer(ctx, initialSettings = {}, options = {}) {
  if (!ctx || typeof ctx.createGain !== "function") return null;
  const smoothSeconds = isFiniteNumber(options.smoothSeconds)
    ? Math.max(0, Number(options.smoothSeconds))
    : AUDIO_SMOOTH_SECONDS;
  const limiterSettings = { ...AUDIO_LIMITER, ...(options.limiter ?? {}) };
  const master = ctx.createGain();
  const music = ctx.createGain();
  const effects = ctx.createGain();
  music.connect(master);
  effects.connect(master);

  let limiter = null;
  if (typeof ctx.createDynamicsCompressor === "function") {
    limiter = ctx.createDynamicsCompressor();
    setLimiterParam(limiter.threshold, limiterSettings.threshold);
    setLimiterParam(limiter.knee, limiterSettings.knee);
    setLimiterParam(limiter.ratio, limiterSettings.ratio);
    setLimiterParam(limiter.attack, limiterSettings.attack);
    setLimiterParam(limiter.release, limiterSettings.release);
    master.connect(limiter);
    limiter.connect(ctx.destination);
  } else {
    master.connect(ctx.destination);
  }

  let current = cleanAudioSettings(initialSettings);
  const fallbackHeadroom = clampVolume(options.fallbackHeadroom, FALLBACK_MASTER_HEADROOM);
  const masterScale = limiter ? 1 : fallbackHeadroom;

  const apply = (patch = {}, { immediate = false } = {}) => {
    current = mergeAudioSettings(current, patch);
    setGain(master.gain, current.muted ? 0 : current.masterVolume * masterScale, ctx, immediate, smoothSeconds);
    setGain(music.gain, current.musicVolume, ctx, immediate, smoothSeconds);
    setGain(effects.gain, current.effectsVolume, ctx, immediate, smoothSeconds);
    return { ...current };
  };
  apply(current, { immediate: true });

  return {
    ctx,
    master,
    music,
    effects,
    limiter,
    get settings() {
      return { ...current };
    },
    get limited() {
      return Boolean(limiter);
    },
    get fallbackHeadroom() {
      return limiter ? 1 : fallbackHeadroom;
    },
    update(patch = {}, options = {}) {
      return apply(patch, options);
    },
    dispose() {
      for (const node of [effects, music, master, limiter]) {
        try {
          node?.disconnect?.();
        } catch {
          /* already disconnected */
        }
      }
    },
  };
}
