// filename: js/quality.js
// Pure graphics-quality presets and the adaptive resolution governor.
// DOM-free so the bounds, hysteresis and recovery rules can be tested.

export const QUALITY_MODES = ["auto", "low", "medium", "high"];
export const QUALITY_LABELS = { auto: "Auto", low: "Low", medium: "Medium", high: "High" };
export const DEFAULT_QUALITY = "auto";

export function cleanQuality(value) {
  return QUALITY_MODES.includes(value) ? value : DEFAULT_QUALITY;
}

/** Resolve a saved mode into renderer/world settings for this device. */
export function presetFor(mode, { devicePixelRatio = 1, touch = false } = {}) {
  mode = cleanQuality(mode);
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const cap = Math.min(dpr, touch ? 1.6 : 2);
  const bounds = (max, min) => {
    max = Math.min(cap, max);
    min = Math.min(max, min);
    return { maxPixelRatio: max, minPixelRatio: min };
  };
  if (mode === "high") {
    return {
      mode,
      label: QUALITY_LABELS[mode],
      ...bounds(cap, cap),
      adaptive: false,
      shadowMapSize: touch ? 1024 : 2048,
      snowScale: 1,
    };
  }
  if (mode === "medium") {
    return {
      mode,
      label: QUALITY_LABELS[mode],
      ...bounds(touch ? 1.2 : 1.5, 0.65),
      adaptive: true,
      shadowMapSize: touch ? 768 : 1024,
      snowScale: 0.75,
    };
  }
  if (mode === "low") {
    return {
      mode,
      label: QUALITY_LABELS[mode],
      ...bounds(touch ? 0.9 : 1, 0.55),
      adaptive: true,
      shadowMapSize: 512,
      snowScale: 0.5,
    };
  }
  return {
    mode: "auto",
    label: QUALITY_LABELS.auto,
    ...bounds(cap, touch ? 0.7 : 0.65),
    adaptive: true,
    shadowMapSize: touch ? 1024 : 2048,
    snowScale: touch ? 0.7 : 1,
  };
}

export const GOVERNOR_DEFAULTS = {
  slowFrameMs: 37, // roughly below 27 fps; a stable 30 fps cap (33.3 ms) is not overload
  recoverFrameMs: 21, // roughly above 48 fps; the hysteresis gap avoids flapping
  slowWindowMs: 2400,
  recoverWindowMs: 3600,
  cooldownMs: 2400,
  downStep: 0.85,
  upStep: 1.08,
  maxGapMs: 250, // pauses, hidden tabs, background throttling and long GC spikes
};

/** Classify one frame without letting frame caps or pauses look like overload. */
export function classifyFrame(dtMs, options = {}) {
  const { hidden = false, slowFrameMs = GOVERNOR_DEFAULTS.slowFrameMs, recoverFrameMs = GOVERNOR_DEFAULTS.recoverFrameMs, maxGapMs = GOVERNOR_DEFAULTS.maxGapMs } = options;
  if (hidden) return "hidden";
  if (!Number.isFinite(dtMs) || dtMs <= 0) return "ignore";
  if (dtMs > maxGapMs) return "throttled";
  if (dtMs >= slowFrameMs) return "slow";
  if (dtMs <= recoverFrameMs) return "fast";
  return "capped";
}

export function createGovernor({
  minPixelRatio = 0.65,
  maxPixelRatio = 2,
  adaptive = true,
  initial = maxPixelRatio,
} = {}) {
  const min = Math.min(minPixelRatio, maxPixelRatio);
  return {
    adaptive: adaptive === true,
    minPixelRatio: min,
    maxPixelRatio,
    pixelRatio: Math.max(min, Math.min(maxPixelRatio, initial)),
    slowMs: 0,
    fastMs: 0,
    cooldownMs: 0,
  };
}

/**
 * Advance the resolution governor by one frame. Mutates and returns `state`
 * plus `changed`; callers only resize the renderer when `changed` is true.
 */
export function stepGovernor(state, { dtMs, hidden = false, ...overrides } = {}) {
  state.changed = false;
  if (!state.adaptive) return state;
  const options = { ...GOVERNOR_DEFAULTS, ...overrides };
  const kind = classifyFrame(dtMs, { hidden, ...options });
  if (kind === "hidden" || kind === "throttled" || kind === "ignore") {
    state.slowMs = Math.max(0, state.slowMs - (Number.isFinite(dtMs) ? dtMs : 0) * 0.5);
    state.fastMs = Math.max(0, state.fastMs - (Number.isFinite(dtMs) ? dtMs : 0) * 0.5);
    state.cooldownMs = Math.max(0, state.cooldownMs - (Number.isFinite(dtMs) ? dtMs : 0));
    return state;
  }
  state.cooldownMs = Math.max(0, state.cooldownMs - dtMs);
  if (kind === "slow") {
    state.slowMs += dtMs;
    state.fastMs = Math.max(0, state.fastMs - dtMs * 0.5);
  } else if (kind === "fast") {
    state.fastMs += dtMs;
    state.slowMs = Math.max(0, state.slowMs - dtMs * 0.5);
  } else {
    // A stable 30 fps cap or other capped cadence: neither overload nor headroom.
    state.slowMs = Math.max(0, state.slowMs - dtMs * 0.5);
    state.fastMs = Math.max(0, state.fastMs - dtMs * 0.5);
  }

  if (state.slowMs >= options.slowWindowMs && state.cooldownMs <= 0) {
    const next = Math.max(state.minPixelRatio, state.pixelRatio * options.downStep);
    state.slowMs = 0;
    state.fastMs = 0;
    if (next < state.pixelRatio - 1e-6) {
      state.pixelRatio = next;
      state.changed = true;
      state.cooldownMs = options.cooldownMs;
    }
    return state;
  }
  if (state.fastMs >= options.recoverWindowMs && state.cooldownMs <= 0) {
    const next = Math.min(state.maxPixelRatio, state.pixelRatio * options.upStep);
    state.fastMs = 0;
    state.slowMs = 0;
    if (next > state.pixelRatio + 1e-6) {
      state.pixelRatio = next;
      state.changed = true;
      state.cooldownMs = options.cooldownMs;
    } else {
      state.fastMs = 0;
    }
  }
  return state;
}
