// filename: js/cinematic-core.js
// Rules for the Cinematic renderer (issue #70): what it may spend on each
// device, when it steps down or gives up, how weather turns into a mood, and
// the Resonance Storm's timeline. No graphics here, so all of it can be tested.

export const RENDERERS = Object.freeze(["classic", "cinematic"]);
export const RENDERER_LABELS = Object.freeze({ classic: "Classic", cinematic: "Cinematic" });
export const cleanRenderer = (value) => (RENDERERS.includes(value) ? value : "classic");

/** Hard ceilings. No preset, device or future tweak may go past these. */
export const LIMITS = Object.freeze({
  particles: 256 * 256,
  pixels: 3840 * 2160,
  lamps: 12,
  shaftSteps: 20,
  mirrorSteps: 28,
  bloomLevels: 6,
  boltPoints: 1200,
});

export const TIERS = Object.freeze(["low", "medium", "high"]);

const tier = (o) => Object.freeze(o);
// `field` is the side of the square particle texture: 128 means 16,384 particles.
// `air` is the size of the haze, shaft, shade and mirror buffers next to the picture.
const BUDGETS = Object.freeze({
  desktop: Object.freeze({
    low: tier({ field: 64, samples: 0, air: 0.5, shade: 0, shaftSteps: 8, mirrorSteps: 12, bloomLevels: 4, lamps: 6, detail: true }),
    medium: tier({ field: 128, samples: 4, air: 0.5, shade: 8, shaftSteps: 12, mirrorSteps: 20, bloomLevels: 5, lamps: 8, detail: true }),
    high: tier({ field: 256, samples: 4, air: 0.5, shade: 14, shaftSteps: 20, mirrorSteps: 28, bloomLevels: 6, lamps: 12, detail: true }),
  }),
  touch: Object.freeze({
    low: tier({ field: 48, samples: 0, air: 0.34, shade: 0, shaftSteps: 0, mirrorSteps: 0, bloomLevels: 3, lamps: 4, detail: false }),
    medium: tier({ field: 64, samples: 0, air: 0.4, shade: 0, shaftSteps: 8, mirrorSteps: 10, bloomLevels: 4, lamps: 6, detail: true }),
    high: tier({ field: 96, samples: 2, air: 0.5, shade: 6, shaftSteps: 10, mirrorSteps: 14, bloomLevels: 4, lamps: 8, detail: true }),
  }),
});

/** The tier a Graphics quality setting starts on. Auto starts in the middle and may step down. */
export const startTier = (quality) => (TIERS.includes(quality) ? quality : "medium");

export function budgetFor(name, { touch = false } = {}) {
  const id = TIERS.includes(name) ? name : "medium";
  const b = BUDGETS[touch ? "touch" : "desktop"][id];
  return { tier: id, ...b, particles: b.field * b.field };
}

/**
 * Can this browser run it? Touch, screen size and browser name are never
 * reasons to say no: only missing GPU features are.
 */
export function cinematicSupport({ webgl2 = false, colorBufferFloat = false, colorBufferHalfFloat = false, vertexTextures = 0, maxTextureSize = 0 } = {}) {
  if (!webgl2) return { ok: false, reason: "webgl2" };
  if (!colorBufferFloat && !colorBufferHalfFloat) return { ok: false, reason: "hdr" };
  if (vertexTextures < 1) return { ok: false, reason: "vertex-textures" };
  if (maxTextureSize < 2048) return { ok: false, reason: "texture-size" };
  return { ok: true, reason: null, fullFloat: colorBufferFloat };
}

const FALLBACK = Object.freeze({
  webgl2: "This browser doesn't have WebGL 2, which Cinematic needs.",
  hdr: "This graphics chip can't draw to high-range buffers, which Cinematic needs.",
  "vertex-textures": "This graphics chip can't animate particles the way Cinematic needs.",
  "texture-size": "This graphics chip's textures are too small for Cinematic.",
  failed: "Cinematic couldn't start on this device.",
  lost: "The graphics chip reset itself.",
  slow: "Cinematic was running too slowly here.",
});
export const fallbackText = (reason) => `${FALLBACK[reason] ?? FALLBACK.failed} You're on Classic now, and everything else is the same.`;

/** Estimated GPU memory for the effect buffers, in megabytes. The town itself isn't counted. */
export function bufferMegabytes(width, height, budget, { fullFloat = true } = {}) {
  const px = Math.max(1, width) * Math.max(1, height);
  const half = px * budget.air * budget.air;
  const scene = px * (8 + 4) * Math.max(1, budget.samples) + (budget.samples ? px * 12 : 0);
  const lit = px * 8;
  const air = half * 8 * (budget.shade ? 4 : 2) + (budget.mirrorSteps ? half * 16 : 0);
  const bloom = px * 8 * 2 * (1 / 3);
  const field = budget.particles * 2 * (fullFloat ? 16 : 8);
  return (scene + lit + air + bloom + field) / 1048576;
}

// ---------- Stepping down ----------

export const GUARD = Object.freeze({ slowMs: 42, windowMs: 5000, settleMs: 4000, maxGapMs: 250 });

export function createGuard(name = "medium") {
  return { tier: TIERS.includes(name) ? name : "medium", slow: 0, settle: GUARD.settleMs, gaveUp: false };
}

/**
 * One frame. Returns null, or "step" when the tier has just gone down, or
 * "giveup" when the lowest tier still isn't keeping up. Hidden tabs and long
 * pauses never count, and neither does the first moment after a change.
 */
export function stepGuard(guard, { dtMs, hidden = false, atFloor = true }) {
  if (guard.gaveUp || hidden || !(dtMs > 0) || dtMs > GUARD.maxGapMs) return null;
  if (guard.settle > 0) {
    guard.settle -= dtMs;
    return null;
  }
  guard.slow = dtMs >= GUARD.slowMs ? guard.slow + dtMs : Math.max(0, guard.slow - dtMs * 2);
  // Let the resolution governor do what it can first.
  if (guard.slow < GUARD.windowMs || !atFloor) return null;
  guard.slow = 0;
  guard.settle = GUARD.settleMs;
  const i = TIERS.indexOf(guard.tier);
  if (i > 0) {
    guard.tier = TIERS[i - 1];
    return "step";
  }
  guard.gaveUp = true;
  return "giveup";
}

// ---------- Mood ----------

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));

export const CALM_MOOD = Object.freeze({ falling: "none", amount: 0, cover: 0.3, storm: 0, wet: 0, haze: 0.16, wind: Object.freeze({ x: 0.5, z: 0.2 }) });

/**
 * What a weather snapshot should feel like. The snapshot stays the authority on
 * what the weather is; this only says how to paint it.
 */
export function moodFor(weather, { winter = false, below = false } = {}) {
  if (below) return { ...CALM_MOOD, falling: "dust", amount: 0.55, cover: 0, haze: 0.35, wind: { x: 0.05, z: 0.02 } };
  const type = weather?.type ?? "clear";
  const k = Math.max(0.3, clamp01(weather?.intensity ?? 0.5));
  const speed = Math.min(14, Math.max(0, Number(weather?.wind?.speed) || 0));
  const angle = ((Number(weather?.wind?.direction) || 0) * Math.PI) / 180;
  const wind = { x: Math.cos(angle) * speed + 0.4, z: Math.sin(angle) * speed + 0.2 };
  // A winter town always has a little snow in the air, as Classic does.
  const base = winter ? { falling: "snow", amount: 0.45 } : { falling: "dust", amount: 0.2 };
  const mood = { ...CALM_MOOD, ...base, wind };
  if (type === "clouds") return { ...mood, cover: 0.55 + 0.3 * k, haze: 0.4 };
  if (type === "rain") return winter ? { ...mood, falling: "snow", amount: 0.6 + 0.4 * k, cover: 0.85, haze: 0.6 } : { ...mood, falling: "rain", amount: 0.35 + 0.65 * k, cover: 0.9, storm: 0.35 * k, wet: 0.6 + 0.4 * k, haze: 0.55 };
  if (type === "snow") return { ...mood, falling: "snow", amount: 0.5 + 0.5 * k, cover: 0.8, haze: 0.6 };
  if (type === "fog") return { ...mood, cover: 0.7, haze: 1 + 0.8 * k, wet: winter ? 0 : 0.35 };
  if (type === "wind") return { ...mood, falling: winter ? "snow" : "leaves", amount: 0.4 + 0.4 * k, cover: 0.4 };
  if (type === "thunder") return { ...mood, falling: "rain", amount: 0.6 + 0.4 * k, cover: 1, storm: 0.6 + 0.4 * k, wet: 1, haze: 0.8 };
  return mood;
}

/** Part-way between two moods, for a storm that builds and passes. */
export function mixMood(a, b, k) {
  const mix = (x, y) => x + (y - x) * k;
  const later = k > 0.12;
  return {
    falling: later ? b.falling : a.falling,
    amount: later ? b.amount * k : a.amount,
    cover: mix(a.cover, b.cover),
    storm: mix(a.storm, b.storm),
    wet: mix(a.wet, b.wet),
    haze: mix(a.haze, b.haze),
    wind: { x: mix(a.wind.x, b.wind.x), z: mix(a.wind.z, b.wind.z) },
  };
}

/** Eases one mood towards another so weather rolls in instead of cutting over. */
export function easeMood(now, target, dt, seconds = 4) {
  const k = seconds <= 0 ? 1 : 1 - Math.exp(-dt / (seconds / 3));
  const mix = (a, b) => a + (b - a) * k;
  // Rain can't become snow in the air: thin one out before the other starts.
  const swap = now.falling !== target.falling;
  const amount = mix(now.amount, swap ? 0 : target.amount);
  return {
    falling: swap && amount < 0.03 ? target.falling : now.falling,
    amount,
    cover: mix(now.cover, target.cover),
    storm: mix(now.storm, target.storm),
    wet: mix(now.wet, target.wet),
    haze: mix(now.haze, target.haze),
    wind: { x: mix(now.wind.x, target.wind.x), z: mix(now.wind.z, target.wind.z) },
  };
}

// ---------- The Resonance Storm ----------
// An original set piece for the Graphics Lab: four pylons, a rolling sky, arcs
// that climb and a slow return to normal. Same seed, same storm, every time.

export function seeded(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const STORM = Object.freeze({
  seconds: 60,
  gather: 9, // clouds roll in
  peak: 40, // the last strike
  calm: 60, // back to normal
  strikes: 26,
  boltSeconds: 0.34,
  minGap: 0.36,
});

/** Every strike in one storm: when, from which pylon, and whether it joins two pylons or the sky. */
export function stormStrikes(seed, pylons = 4) {
  const rand = seeded(seed);
  const list = [];
  for (let i = 0; i < STORM.strikes; i++) {
    const t = (i + 0.2 + rand() * 0.6) / STORM.strikes;
    // Closer together towards the end.
    const at = STORM.gather + (STORM.peak - STORM.gather) * (1 - Math.pow(1 - t, 1.5));
    const from = Math.floor(rand() * pylons);
    const arc = rand() < 0.45;
    const to = arc ? (from + 1 + Math.floor(rand() * (pylons - 1))) % pylons : -1;
    list.push({ at, from, to, power: 0.55 + 0.45 * rand(), seed: Math.floor(rand() * 2 ** 31) });
  }
  list.sort((a, b) => a.at - b.at);
  // Never more than three flashes in a second, however the numbers fall.
  for (let i = 1; i < list.length; i++) list[i].at = Math.max(list[i].at, list[i - 1].at + STORM.minGap);
  return list;
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How far in we are: 0 is a normal evening, 1 is the height of it. */
export function stormLevel(t) {
  if (!(t > 0) || t >= STORM.calm) return 0;
  return smooth(0, STORM.gather, t) * (1 - smooth(STORM.peak, STORM.calm, t));
}

/**
 * Sky brightness from the strikes at time `t`. Reduced flashes never blink:
 * the pylons hold one soft, steady glow instead.
 */
export function stormFlash(strikes, t, { calm = false } = {}) {
  if (calm) return 0.1 * stormLevel(t);
  let light = 0;
  for (const s of strikes) {
    const age = t - s.at;
    if (age < 0 || age > 0.6) continue;
    light = Math.max(light, s.power * Math.exp(-age * 7));
  }
  return Math.min(1, light);
}

/** A jagged path from a to b with a few side branches, as flat [x0,y0,z0, x1,y1,z1, width] segments. */
export function boltSegments(a, b, seed, { depth = 6, jag = 0.16, branches = 5 } = {}) {
  const rand = seeded(seed);
  const out = [];
  const path = (from, to, levels, spread, width, forks) => {
    let points = [from, to];
    let reach = spread * Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    for (let l = 0; l < levels; l++) {
      const next = [points[0]];
      for (let i = 1; i < points.length; i++) {
        const p = points[i - 1];
        const q = points[i];
        next.push([0, 1, 2].map((k) => (p[k] + q[k]) / 2 + (rand() - 0.5) * reach), q);
      }
      points = next;
      reach *= 0.6;
    }
    for (let i = 1; i < points.length && out.length < LIMITS.boltPoints * 7; i++) {
      const thin = 1 - (0.6 * i) / points.length;
      out.push(...points[i - 1], ...points[i], width * thin);
    }
    for (let f = 0; f < forks; f++) {
      const i = 1 + Math.floor(rand() * (points.length - 2));
      const p = points[i];
      const len = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) * (0.12 + 0.2 * rand());
      const dir = [rand() - 0.5, (Math.sign(to[1] - from[1]) || -1) * (0.35 + rand() * 0.5), rand() - 0.5];
      const n = Math.hypot(...dir);
      path(p, p.map((v, k) => v + (dir[k] / n) * len), Math.max(2, levels - 2), spread * 1.2, width * 0.45, 0);
    }
  };
  path([...a], [...b], depth, jag, 1, branches);
  return out;
}

// ---------- The Graphics Lab ----------

/** Fixed cameras for before-and-after pictures. `clock` is seconds into the 20-minute town day. */
export const LAB_SHOTS = Object.freeze([
  Object.freeze({ id: "day", name: "Daytime", month: 5, clock: 404, weather: null, from: [21, 3.1, -21.5], to: [16, 2.8, -22.5], look: [-14, 4.6, -40], focus: [4, 0, -30] }),
  Object.freeze({ id: "golden", name: "Golden hour", month: 9, clock: 908, weather: { type: "wind", intensity: 0.4, wind: { speed: 3, direction: 20 } }, from: [25, 2.5, -3.2], to: [21, 2.3, -4.4], look: [-20, 5.6, 9], focus: [4, 0, 2] }),
  Object.freeze({ id: "snow", name: "Snowy night", month: 11, clock: 60, weather: { type: "snow", intensity: 0.7, wind: { speed: 2, direction: 40 } }, from: [-7, 2.3, -27], to: [-10, 2.2, -28.5], look: [-20.6, 3, -39], focus: [-15, 0, -28] }),
  Object.freeze({ id: "storm", name: "Resonance Storm", month: 5, clock: 1010, weather: null, storm: true, from: [2, 3.4, 33], to: [-3, 2.9, 29], look: [0, 8.5, 0], focus: [0, 0, 8] }),
]);
export const getShot = (id) => LAB_SHOTS.find((s) => s.id === id) ?? LAB_SHOTS[0];

/** A slow drift there and back, the same every time. */
export function shotCamera(shot, t) {
  const k = 0.5 - 0.5 * Math.cos((t / 16) * Math.PI * 2);
  return [0, 1, 2].map((i) => shot.from[i] + (shot.to[i] - shot.from[i]) * k);
}

/** A number from a web address: finite and in range, or the default. Blank, words and Infinity all mean the default. */
export function boundedNumber(raw, { min, max, fallback, whole = false }) {
  if (raw === null || raw === undefined || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const v = Math.min(max, Math.max(min, n));
  return whole ? Math.round(v) : v;
}

export const LAB_LIMITS = Object.freeze({ ratio: 3, pixels: 3840 * 2160, axis: 4096, warm: 60, seconds: 600, frames: 300 });

/** The pixel ratio to really use, so the canvas itself never goes past the pixel and side limits. */
export function safePixelRatio(width, height, wanted, { maxAxis = LAB_LIMITS.axis } = {}) {
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const axis = Math.min(LAB_LIMITS.axis, maxAxis > 0 ? maxAxis : LAB_LIMITS.axis);
  const ask = Number.isFinite(wanted) && wanted > 0 ? Math.min(wanted, LAB_LIMITS.ratio) : 1;
  return Math.min(ask, axis / w, axis / h, Math.sqrt(LAB_LIMITS.pixels / (w * h)));
}

/** Reads the lab's web address. Whatever is in it, what comes out is safe to run. */
export function labOptions(search, { touch = false, devicePixelRatio = 1 } = {}) {
  const q = new URLSearchParams(search);
  const one = (name, list, fallback) => (list.includes(q.get(name)) ? q.get(name) : fallback);
  const usual = Math.min(Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1, touch ? 1.25 : 1.5);
  return {
    still: q.get("still") === "1",
    calm: q.get("calm") === "1",
    shot: one("shot", LAB_SHOTS.map((s) => s.id), "storm"),
    view: one("view", ["classic", "cinematic", "split"], "split"),
    tier: one("tier", TIERS, touch ? "medium" : "high"),
    ratio: boundedNumber(q.get("ratio"), { min: 0.25, max: LAB_LIMITS.ratio, fallback: usual }),
    t: boundedNumber(q.get("t"), { min: 0, max: LAB_LIMITS.seconds, fallback: 0 }),
    warm: boundedNumber(q.get("warm"), { min: 1, max: LAB_LIMITS.warm, fallback: 12, whole: true }),
  };
}

export function percentiles(times) {
  const s = [...times].filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return { samples: 0, median: 0, p95: 0, p99: 0, fps: 0 };
  const at = (q) => Number(s[Math.min(s.length - 1, Math.floor(s.length * q))].toFixed(3));
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return { samples: s.length, median: at(0.5), p95: at(0.95), p99: at(0.99), fps: Number((1000 / mean).toFixed(1)) };
}
