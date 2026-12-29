// filename: js/trail-core.js
// Whispering Creek Trail (issue #73): where the woodland path, footbridge,
// waterfall, plunge pool and overlook are, the ground they reshape, and how
// loud the water should be from a given spot. No graphics or audio here, so
// all of it can be tested under Node.

export const TRAIL = Object.freeze({
  id: "whispering-creek-trail",
  name: "Whispering Creek Trail",
  feature: "TRAIL",
  kind: "trail",
  color: "#2f6f5c",
  trailhead: Object.freeze({ x: 108.2, y: 0.15, z: -7.2 }),
  overlook: Object.freeze({ x: 101.0, y: 0.15, z: -64.0 }),
  waterfall: Object.freeze({ x: 94.2, y: 0.0, z: -80.2 }),
  waterfallLip: Object.freeze({ x: 94.15, y: 3.28, z: -81.7 }),
  pool: Object.freeze({ x: 93.5, z: -70.5, rx: 9.0, rz: 9.2, level: 0.0, bottom: -0.95, shore: 0.5 }),
  bridge: Object.freeze({ x0: 77.5, x1: 98.5, z: -50, deck: 0.62, halfWidth: 1.25 }),
  streamEndZ: -53.2,
});

/** The square of ground this place owns, on whole 2.8 m town squares. */
export const TRAIL_DIG = Object.freeze({
  x0: 78.4,
  x1: 114.8,
  z0: -98.0,
  z1: -53.2,
  step: 0.7,
});
export const TRAIL_GRID = Object.freeze({
  ...TRAIL_DIG,
  nx: 52, // 36.4 m / 0.7 m
  nz: 64, // 44.8 m / 0.7 m
  row: 53,
});

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export const creekCenterX = (z) => 90 + Math.sin(z / 24) * 4;
export const upstreamX = (z) => 93.5 + Math.sin((z + 100) / 9) * 0.8;
const cliffX = (z) => upstreamX(Math.min(z, TRAIL.waterfallLip.z));
export const STREAM_START_Z = TRAIL.pool.z + TRAIL.pool.rz;
export const STREAM_DROP_END_Z = STREAM_START_Z + 3.0;
export const FALL_FACE_END_Z = TRAIL.pool.z - TRAIL.pool.rz + 1.1;
export const outletX = (z) => lerp(TRAIL.pool.x, creekCenterX(TRAIL.streamEndZ), clamp((z - STREAM_START_Z) / (TRAIL.streamEndZ - STREAM_START_Z), 0, 1));

export function poolRadius(x, z) {
  const p = TRAIL.pool;
  return Math.hypot((x - p.x) / p.rx, (z - p.z) / p.rz);
}

/** Water height of the little outlet stream, from the pool down into the creek. */
export function streamSurface(z) {
  if (z <= STREAM_DROP_END_Z) return lerp(TRAIL.pool.level, -0.7, clamp((z - STREAM_START_Z) / 3.0, 0, 1));
  return -0.7;
}

function basinTarget(r) {
  const p = TRAIL.pool;
  if (r <= 0.82) return p.bottom;
  if (r < 1.22) return lerp(p.bottom, p.shore, smooth(0.82, 1.22, r));
  return p.shore;
}

function cliffTarget(x, z) {
  const cx = cliffX(z);
  const reach = 1 - smooth(2.6, 5.6, Math.abs(x - cx));
  if (reach <= 0) return null;
  if (z <= TRAIL.waterfallLip.z) {
    const channel = 1 - smooth(0.8, 2.1, Math.abs(x - upstreamX(z)));
    return { height: lerp(3.42, 3.02, channel), reach };
  }
  if (z < FALL_FACE_END_Z) {
    const t = smooth(TRAIL.waterfallLip.z, FALL_FACE_END_Z, z);
    const face = lerp(3.42, TRAIL.pool.bottom, t);
    return { height: face, reach };
  }
  return null;
}

function channelHeight(x, z, h) {
  if (z < STREAM_START_Z || z > TRAIL_DIG.z1) return h;
  const t = clamp((z - STREAM_START_Z) / (TRAIL.streamEndZ - STREAM_START_Z), 0, 1);
  const half = lerp(1.7, 3.0, t);
  const dx = Math.abs(x - outletX(z));
  const carve = 1 - smooth(half * 0.65, half + 1.1, dx);
  if (carve <= 0) return h;
  const bed = streamSurface(z) - 0.34;
  return lerp(h, Math.min(h, bed), carve);
}

/** The ground this place would have before the edges are feathered back into town. */
export function constructedHeight(x, z, natural) {
  const { x0, x1, z0, z1 } = TRAIL_DIG;
  const edge = Math.min(x - x0, x1 - x, z - z0, z1 - z);
  const blend = smooth(0, 2.8, edge);
  if (blend <= 0) return natural;

  let h = natural;
  const r = poolRadius(x, z);
  if (r < 1.22) h = basinTarget(r);
  else if (r < 2.25) h = lerp(TRAIL.pool.shore, natural, smooth(1.22, 2.25, r));

  const cliff = cliffTarget(x, z);
  if (cliff !== null) h = lerp(h, cliff.height, cliff.reach);
  h = channelHeight(x, z, h);
  return lerp(natural, h, blend);
}

/** A regular heightfield whose triangles are exactly what the walker stands on. */
export class TrailField {
  constructor(natural) {
    this.natural = natural;
    const { x0, z0, step, nx, nz, row } = TRAIL_GRID;
    this.h = new Float64Array((nx + 1) * (nz + 1));
    const base = 2.8; // the town's ground grid
    for (let j = 0; j <= nz; j++)
      for (let i = 0; i <= nx; i++) {
        const x = x0 + i * step;
        const z = z0 + j * step;
        let h;
        if (i === 0 || i === nx || j === 0 || j === nz) {
          // Meet the town's own 2.8 m ground triangles along the exact same line.
          if (j === 0 || j === nz) {
            const gx = Math.min(nx * step - base, Math.floor((x - x0) / base) * base);
            const xa = x0 + gx;
            const t = (x - xa) / base;
            h = natural(xa, z) * (1 - t) + natural(xa + base, z) * t;
          } else {
            const gz = Math.min(nz * step - base, Math.floor((z - z0) / base) * base);
            const za = z0 + gz;
            const t = (z - za) / base;
            h = natural(x, za) * (1 - t) + natural(x, za + base) * t;
          }
        } else h = constructedHeight(x, z, natural(x, z));
        this.h[i + j * row] = Math.round(h * 1000) / 1000;
      }
  }

  /** Height in metres on the same triangle split as the drawn mesh. */
  height(x, z) {
    const { x0, z0, step, nx, nz, row } = TRAIL_GRID;
    const u = clamp((x - x0) / step, 0, nx);
    const v = clamp((z - z0) / step, 0, nz);
    const i = Math.min(nx - 1, Math.floor(u));
    const j = Math.min(nz - 1, Math.floor(v));
    const fx = u - i;
    const fz = v - j;
    const q = i + j * row;
    const near = this.h[q];
    const right = this.h[q + 1];
    const below = this.h[q + row];
    const over = this.h[q + row + 1];
    if (fx + fz <= 1) return near + fx * (right - near) + fz * (below - near);
    return over + (1 - fx) * (below - over) + (1 - fz) * (right - over);
  }
}

/** Triangles for the drawn ground, matching TrailField.height(). */
export function trailIndex() {
  const { nx, nz, row } = TRAIL_GRID;
  const out = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const q = i + j * row;
      out.push(q, q + row, q + 1, q + row, q + row + 1, q + 1);
    }
  return out;
}

// ---------- Paths ----------

export const TRAIL_ROUTES = Object.freeze({
  east: Object.freeze([
    [108.2, -7.2], [107.0, -14.0], [105.4, -22.0], [104.2, -31.0], [103.2, -40.0], [102.2, -48.0],
    [102.2, -54.0], [101.8, -59.0], [101.0, -64.0],
  ]),
  bridgeSpur: Object.freeze([[102.2, -48.0], [102.0, -50.0], [100.2, -50.6], [98.5, -50.0]]),
  west: Object.freeze([
    [75.5, -50.0], [74.7, -47.2], [75.0, -43.5], [76.2, -39.0], [77.6, -33.5], [78.8, -27.0],
    [79.8, -20.0], [80.4, -13.0], [80.2, -8.0], [78.4, -5.2], [76.8, -2.4],
  ]),
  trailhead: Object.freeze([[102.6, -3.8], [105.0, -5.4], [108.2, -7.2]]),
});

export const TRAIL_PATHS = Object.freeze([...TRAIL_ROUTES.east, ...TRAIL_ROUTES.bridgeSpur, ...TRAIL_ROUTES.west, ...TRAIL_ROUTES.trailhead]);

function segmentDistance(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1) : 0;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export function distanceToPath(x, z, line) {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) best = Math.min(best, segmentDistance(x, z, line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]));
  return best;
}

export function distanceToTrail(x, z) {
  let best = Infinity;
  for (const line of Object.values(TRAIL_ROUTES)) best = Math.min(best, distanceToPath(x, z, line));
  return best;
}

/** Should a town tree step aside here for the path, pool, bridge or overlook? */
export function trailClearAt(x, z) {
  const t = TRAIL.trailhead;
  if (Math.hypot(x - t.x, z - t.z) < 4.8) return true;
  const o = TRAIL.overlook;
  if (Math.hypot(x - o.x, z - o.z) < 4.6) return true;
  const b = TRAIL.bridge;
  if (x > b.x0 - 1 && x < b.x1 + 1 && Math.abs(z - b.z) < b.halfWidth + 1.8) return true;
  if (distanceToTrail(x, z) < 2.1) return true;
  if (poolRadius(x, z) < 1.55) return true;
  if (z > TRAIL.waterfallLip.z - 14 && z < TRAIL.waterfallLip.z + 6.5 && Math.abs(x - cliffX(z)) < 7.2) return true;
  return false;
}

/** Smoothly resample a polyline so ribbons and fences can follow hills. */
export function sampleRoute(points, step = 0.9) {
  const out = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 0; k < n; k++) out.push([lerp(ax, bx, k / n), lerp(az, bz, k / n)]);
  }
  out.push(points[points.length - 1]);
  return out;
}

// ---------- Sound and detail budgets ----------

export const TRAIL_AUDIO = Object.freeze({
  creekNear: 2.5,
  creekFar: 36,
  fallNear: 4,
  fallFar: 92,
  forestNear: 1,
  forestFar: 44,
});

export function distanceGain(distance, near, far) {
  if (!Number.isFinite(distance)) return 0;
  if (distance <= near) return 1;
  if (distance >= far) return 0;
  return 0.5 * (1 + Math.cos(Math.PI * ((distance - near) / (far - near))));
}

const creekLine = [];
for (let z = -110; z <= 126; z += 4) creekLine.push([creekCenterX(z), z]);

function distanceToCreek(x, z) {
  let best = Infinity;
  for (let i = 0; i + 1 < creekLine.length; i++) {
    const a = creekLine[i];
    const b = creekLine[i + 1];
    best = Math.min(best, segmentDistance(x, z, a[0], a[1], b[0], b[1]));
  }
  return best;
}

/** How loud creek, waterfall, leaves and birds should be from a position, 0 to 1 each. */
export function trailAudioLevels(pos) {
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return { creek: 0, fall: 0, forest: 0, birds: 0, dCreek: Infinity, dFall: Infinity, dTrail: Infinity };
  const dCreek = distanceToCreek(pos.x, pos.z);
  const dFall = Math.hypot(pos.x - TRAIL.waterfall.x, pos.z - TRAIL.waterfall.z);
  const dTrail = distanceToTrail(pos.x, pos.z);
  const creek = distanceGain(dCreek, TRAIL_AUDIO.creekNear, TRAIL_AUDIO.creekFar) * 0.55;
  const fall = distanceGain(dFall, TRAIL_AUDIO.fallNear, TRAIL_AUDIO.fallFar) * 0.9;
  const forest = distanceGain(dTrail, TRAIL_AUDIO.forestNear, TRAIL_AUDIO.forestFar) * 0.42;
  const birds = forest * (1 - distanceGain(dFall, 8, 42) * 0.75) * 0.9;
  return { creek, fall, forest, birds, dCreek, dFall, dTrail };
}

const TRAIL_BUDGETS = Object.freeze({
  low: Object.freeze({ mist: 18, ferns: 90, fallLayers: 1, shafts: false, detail: 0 }),
  medium: Object.freeze({ mist: 36, ferns: 160, fallLayers: 2, shafts: false, detail: 1 }),
  high: Object.freeze({ mist: 64, ferns: 240, fallLayers: 3, shafts: true, detail: 2 }),
});

export function trailBudget(tier, { touch = false } = {}) {
  const id = Object.prototype.hasOwnProperty.call(TRAIL_BUDGETS, tier) ? tier : "medium";
  const b = TRAIL_BUDGETS[id];
  const scale = touch ? 0.65 : 1;
  return { tier: id, mist: Math.round(b.mist * scale), ferns: Math.round(b.ferns * scale), fallLayers: b.fallLayers, shafts: b.shafts && !touch, detail: b.detail };
}
