// filename: js/pit-core.js
// The Blast Pit (issue #72): where it is, how a blast digs, and what you can do
// from the throwing platform. No graphics here, so all of it can be tested.
//
// The world service decides who throws and when a stick goes off
// (server/src/pit.js). It sends a list of blasts, and PitField digs the same
// hole from that list in every browser: heights are whole millimetres and the
// digging uses only sums, products and square roots, which come out the same
// everywhere. The drawn ground, the ground you walk on and the depth on the
// board are all read from this one field.
//
// It's a cartoon. A blast takes a rounded bite out of the ground and the sides
// slump. None of the numbers stand for real explosives, rock or safe distances.

const D = Math.SQRT1_2;

/** Sits on whole squares of the town's ground mesh (2.8 m), so the two meet without a gap. */
export const PIT = Object.freeze({ x: -81.2, z: 81.2, half: 14, radius: 12, cells: 50, cell: 0.56 });
/** Tenths of a metre from the middle. Must match server/src/pit.js. */
export const PIT_REACH = 98;
export const PIT_FUSE_MS = 4000;
export const PIT_BLASTS_MAX = 160;
export const PIT_FRESH_MS = 10_000;

/** The throwing platform stands on the corner nearest town. */
export const PLATFORM = Object.freeze({ x: PIT.x + 15.7 * D, z: PIT.z - 15.7 * D, floor: 1, half: 2.4 });
export const PIT_STAND = Object.freeze({ x: PLATFORM.x - 0.9, z: PLATFORM.z + 0.9 });
/** Where sticks leave from: head height at the front of the platform. */
export const THROW_FROM = Object.freeze({ x: PLATFORM.x - 1.4, y: PLATFORM.floor + 1.9, z: PLATFORM.z + 1.4 });
/** The gap in the railing, for walking down into the hole. An angle round the pit. */
export const PIT_GATE = Object.freeze({ angle: 0.36, half: 0.16 });
/** The painted ring round a live stick. Nobody is hurt inside it; it says where the show is. */
export const PIT_RING = 4.5;

/**
 * Things buried in the pit, always in the same places. `down` is how far the top
 * is under the old ground, `w`, `h` and `d` are metres. Digging uncovers them.
 */
export const FINDS = Object.freeze([
  Object.freeze({ id: "girder", name: "a riveted girder nobody remembers ordering", x: -4.6, z: -2.4, down: 2.5, w: 3.6, h: 0.7, d: 0.5 }),
  Object.freeze({ id: "wheel", name: "a locomotive wheel", x: 4.4, z: 3.2, down: 3.6, w: 1.9, h: 1.1, d: 0.5 }),
  Object.freeze({ id: "shell", name: "an ammonite the size of a cartwheel", x: -2.2, z: 5, down: 4.5, w: 1.7, h: 0.6, d: 1.7 }),
  Object.freeze({ id: "rivet", name: "the Great Rivet, which the whole town is evidently attached to", x: 0.8, z: -0.4, down: 5.9, w: 2.4, h: 1.2, d: 2.4 }),
]);

const N = PIT.cells;
const ROW = N + 1;
const CELL = Math.round(PIT.cell * 1000);
const HALF = PIT.half * 1000;
const RIM = PIT.radius * 1000;
export const DEEPEST = 7000; // mm
const START = 1400; // the quarry was already begun when you got here
const STEEPEST = 1.2; // the most the ground may rise per metre: a scramble, never a wall
const SIDE = Math.floor(CELL * STEEPEST);
const CORNER = Math.floor(CELL * Math.SQRT2 * STEEPEST);
const BITE = 3100;
const BANK = 420; // the highest a blast can pile dirt above the old ground

const hash = (a, b, c = 0) => {
  let t = Math.imul(a + 0x6d2b79f5, 0x9e3779b1) ^ Math.imul(b + 0x1b873593, 0x85ebca6b) ^ Math.imul(c + 0x2545f491, 0xc2b2ae35);
  t = Math.imul(t ^ (t >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return (t ^ (t >>> 15)) >>> 0;
};
/** -1000 to 1000, the same for the same inputs. */
const jitter = (a, b, c) => (hash(a, b, c) % 2001) - 1000;

export const inPit = (x, z) => Math.abs(x - PIT.x) <= PIT.half && Math.abs(z - PIT.z) <= PIT.half;

export class PitField {
  /** `natural(x, z)` is the town's own ground, in metres. */
  constructor(natural) {
    this.natural = natural;
    this.base = new Int32Array(ROW * ROW);
    this.low = new Int32Array(ROW * ROW); // as deep as each point may ever go
    this.high = new Int32Array(ROW * ROW);
    this.start = new Int32Array(ROW * ROW);
    this.h = new Int32Array(ROW * ROW);
    this.inside = new Uint8Array(ROW * ROW);
    const mm = (i, j) => Math.round(natural(PIT.x - PIT.half + i * PIT.cell, PIT.z - PIT.half + j * PIT.cell) * 1000);
    // The town's ground only has a corner every fifth point, so along the edge we follow its straight lines.
    const along = (k, at) => {
      const a = k - (k % 5);
      return k % 5 ? Math.round(at(a) + ((at(a + 5) - at(a)) * (k % 5)) / 5) : at(k);
    };
    for (let j = 0; j < ROW; j++)
      for (let i = 0; i < ROW; i++) {
        const q = i + j * ROW;
        const b = j % N === 0 ? along(i, (k) => mm(k, j)) : i % N === 0 ? along(j, (k) => mm(i, k)) : mm(i, j);
        const dx = i * CELL - HALF;
        const dz = j * CELL - HALF;
        const room = Math.floor(RIM - Math.sqrt(dx * dx + dz * dz));
        this.base[q] = this.low[q] = this.high[q] = this.start[q] = b;
        if (room <= 0) continue;
        this.inside[q] = 1;
        this.low[q] = b - Math.min(DEEPEST, room);
        this.high[q] = b + Math.min(BANK, room >> 2);
        const rough = Math.trunc((jitter(i, j, 7) * Math.min(90, room >> 4)) / 1000);
        this.start[q] = Math.max(this.low[q], b - Math.min(START, Math.trunc(room * 0.45)) + rough);
      }
    this.#slump(this.start);
    this.reset();
  }

  reset() {
    this.h.set(this.start);
    this.count = 0;
    this.version = (this.version ?? 0) + 1;
    this.scars = [];
  }

  /** One blast, at tenths of a metre from the middle. Always the next in the list. */
  dig(x, z) {
    const cx = x * 100;
    const cz = z * 100;
    const n = this.count;
    const { h, low, high, base, inside } = this;
    const here = this.#nearest(cx, cz);
    const down = Math.max(0, base[here] - h[here]);
    // Deeper ground is harder, so the bites get smaller on the way down.
    const depth = Math.max(260, 1250 - Math.trunc(down / 5.6));
    const size = BITE + Math.trunc((jitter(n, x, z) * 350) / 1000);
    const far = Math.trunc(size * 1.5);
    const from = (c) => Math.max(0, Math.floor((c - far + HALF) / CELL));
    const to = (c) => Math.min(N, Math.ceil((c + far + HALF) / CELL));
    for (let j = from(cz); j <= to(cz); j++)
      for (let i = from(cx); i <= to(cx); i++) {
        const q = i + j * ROW;
        if (!inside[q]) continue;
        const dx = i * CELL - HALF - cx;
        const dz = j * CELL - HALF - cz;
        const ragged = size + Math.trunc((jitter(i, j, n) * 260) / 1000);
        const d = Math.sqrt(dx * dx + dz * dz);
        const k = d / ragged;
        if (k < 1) h[q] -= Math.trunc(depth * (1 - k * k));
        else if (k < 1.5) h[q] += Math.trunc(150 * (1.5 - k) * (k - 1) * 16 * (0.6 + (hash(n, i, j) % 100) / 125));
        h[q] = Math.min(high[q], Math.max(low[q], h[q]));
      }
    this.#slump(h);
    this.scars.push({ x: cx / 1000, z: cz / 1000 });
    if (this.scars.length > 4) this.scars.shift();
    this.count += 1;
    this.version += 1;
  }

  #nearest(cx, cz) {
    const k = (c) => Math.min(N, Math.max(0, Math.round((c + HALF) / CELL)));
    return k(cx) + k(cz) * ROW;
  }

  /** Lets steep sides fall until nothing is steeper than STEEPEST. Two sweeps settle every point. */
  #slump(h) {
    const { inside } = this;
    const pull = (q, p, most) => {
      if (h[q] > h[p] + most) h[q] = h[p] + most;
    };
    for (let j = 1; j < N; j++)
      for (let i = 1; i < N; i++) {
        const q = i + j * ROW;
        if (!inside[q]) continue;
        pull(q, q - 1, SIDE);
        pull(q, q - ROW - 1, CORNER);
        pull(q, q - ROW, SIDE);
        pull(q, q - ROW + 1, CORNER);
      }
    for (let j = N - 1; j > 0; j--)
      for (let i = N - 1; i > 0; i--) {
        const q = i + j * ROW;
        if (!inside[q]) continue;
        pull(q, q + 1, SIDE);
        pull(q, q + ROW + 1, CORNER);
        pull(q, q + ROW, SIDE);
        pull(q, q + ROW - 1, CORNER);
      }
  }

  /** Ground height in metres at a town position, on the very triangles that are drawn. */
  height(x, z) {
    const u = Math.min(N, Math.max(0, (x - PIT.x + PIT.half) / PIT.cell));
    const v = Math.min(N, Math.max(0, (z - PIT.z + PIT.half) / PIT.cell));
    const i = Math.min(N - 1, Math.floor(u));
    const j = Math.min(N - 1, Math.floor(v));
    const fx = u - i;
    const fz = v - j;
    const { h } = this;
    const q = i + j * ROW;
    const [near, right, below, over] = [h[q], h[q + 1], h[q + ROW], h[q + ROW + 1]];
    const y = fx + fz <= 1 ? near + fx * (right - near) + fz * (below - near) : over + (1 - fx) * (below - over) + (1 - fz) * (right - over);
    return y / 1000;
  }

  /** Depth in metres and dug-out ground in cubic metres. */
  stats() {
    let deep = 0;
    let dug = 0;
    for (let q = 0; q < this.h.length; q++) {
      deep = Math.max(deep, this.base[q] - this.h[q]);
      dug += this.start[q] - this.h[q];
    }
    return { depth: deep / 1000, dug: Math.max(0, (dug / 1000) * PIT.cell * PIT.cell), blasts: this.count };
  }

  /** Which buried things show above the ground now. */
  found() {
    return FINDS.filter((f) => this.height(PIT.x + f.x, PIT.z + f.z) < this.natural(PIT.x + f.x, PIT.z + f.z) - f.down - 0.12).map((f) => f.id);
  }

  /** A short number that's equal when two browsers have dug the same hole. */
  fingerprint() {
    let t = 7;
    for (let q = 0; q < this.h.length; q++) if (this.inside[q]) t = hash(t, this.h[q] - this.base[q], q);
    return t;
  }
}

/** Triangles for the drawn ground, split the same way height() reads them. */
export function pitIndex() {
  const out = [];
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const q = i + j * ROW;
      out.push(q, q + ROW, q + 1, q + ROW, q + ROW + 1, q + 1);
    }
  return out;
}

/**
 * Keeps a field in step with what the service says. sync() takes each new view;
 * tick() digs whatever has gone off and returns the blasts this screen should
 * show, so a stick heard about late still gets its bang and an old one doesn't.
 */
export class PitTimeline {
  constructor(field) {
    this.field = field;
    this.turn = 0;
    this.list = []; // [{ x, z, boomAt }]; settled ones have boomAt 0
    this.done = 0;
  }

  /** Returns "refilled" when a pit we had seen dug starts again, otherwise null. */
  sync(view) {
    if (!view?.available) return null;
    const list = [];
    for (let i = 0; i + 1 < view.dug.length; i += 2) list.push({ x: view.dug[i], z: view.dug[i + 1], boomAt: 0 });
    list.push(...view.fresh);
    const same = view.turn === this.turn && list.length >= this.done && this.list.slice(0, this.done).every((b, i) => b.x === list[i].x && b.z === list[i].z);
    const had = this.turn > 0 && view.turn !== this.turn && this.done > 0;
    this.list = list;
    this.turn = view.turn;
    if (same) return null;
    this.field.reset();
    this.done = 0;
    return had ? "refilled" : null;
  }

  tick(now) {
    const booms = [];
    while (this.done < this.list.length && this.list[this.done].boomAt <= now) {
      const b = this.list[this.done];
      const y = this.field.height(PIT.x + b.x / 10, PIT.z + b.z / 10);
      this.field.dig(b.x, b.z);
      if (b.boomAt && now - b.boomAt < 2500) booms.push({ ...b, n: this.done, y });
      this.done += 1;
    }
    return booms;
  }

  /** Sticks in the air or fizzing on the ground right now. */
  live(now) {
    return this.list.slice(this.done).map((b, i) => ({ ...b, n: this.done + i, age: PIT_FUSE_MS - (b.boomAt - now) }));
  }
}

// ---------- Aiming ----------

/** Nearest allowed landing spot to a town position, in tenths of a metre from the middle. */
export function aimAt(x, z) {
  let ax = Math.round((x - PIT.x) * 10);
  let az = Math.round((z - PIT.z) * 10);
  if (!Number.isFinite(ax) || !Number.isFinite(az)) return { x: 0, z: 0 };
  const d = Math.hypot(ax, az);
  if (d > PIT_REACH) {
    ax = Math.trunc((ax / d) * PIT_REACH);
    az = Math.trunc((az / d) * PIT_REACH);
  }
  return { x: ax, z: az };
}
export const aimSpot = ({ x, z }) => ({ x: PIT.x + x / 10, z: PIT.z + z / 10 });

/** Where a line of sight meets the ground in the pit, or null. */
export function aimAlong(field, from, dir) {
  if (!(dir.y < -0.01)) return null;
  const at = (t) => ({ x: from.x + dir.x * t, y: from.y + dir.y * t, z: from.z + dir.z * t });
  const over = (p) => p.y - (inPit(p.x, p.z) ? field.height(p.x, p.z) : 0);
  let t = Math.max(0, (from.y - 2) / -dir.y);
  for (let i = 0; i < 400; i++, t += 0.15) {
    const p = at(t);
    if (over(p) <= 0) return inPit(p.x, p.z) ? { x: p.x, z: p.z } : null;
    if (p.y < -DEEPEST / 1000 - 1) return null;
  }
  return null;
}

/** Where to stand the camera so the whole pit fits, whatever shape the screen is. */
export function pitCamera(fov, aspect) {
  const tall = Math.tan((fov * Math.PI) / 360);
  const away = Math.min(46, Math.max(27, 12.8 / Math.min(tall * 1.15, tall * aspect)));
  const out = away * 0.74;
  return { x: PIT.x + out * D, y: away * 0.67, z: PIT.z - out * D, lookX: PIT.x, lookY: -1.5, lookZ: PIT.z };
}

export const nearPit = (pos, reach = 3) => Boolean(pos) && Math.hypot(pos.x - PIT_STAND.x, pos.z - PIT_STAND.z) <= reach && Math.abs((pos.y ?? 0) - PLATFORM.floor) < 1.5;
/** Is anyone standing where this would land? Nobody gets hurt, but it's rude. */
export const someoneThere = (aim, people) => {
  const s = aimSpot(aim);
  return people.find((p) => p && Math.hypot(p.x - s.x, p.z - s.z) < PIT_RING) ?? null;
};

/** Path of a thrown stick: 0 to 1 of the flight, landing at `to`. */
export const FLIGHT_MS = 1150;
export function flight(k, to) {
  k = Math.min(1, Math.max(0, k));
  const { x, y, z } = THROW_FROM;
  return { x: x + (to.x - x) * k, y: y + (to.y - y) * k + 4 * 4.2 * k * (1 - k), z: z + (to.z - z) * k };
}

const plural = (n, one) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
/** Feet and whole inches. This is a steel town. */
export function feet(metres) {
  const inches = Math.round(metres * 39.37008);
  return `${Math.floor(inches / 12)}' ${inches % 12}"`;
}
export const cubicYards = (m3) => plural(Math.round(m3 * 1.307951), "cubic yard");

/** What the desk's buttons may do right now, and the words to go with them. */
export function pitStatus(view, now, { reason = null, busy = false, blocked = false } = {}) {
  if (!view?.available) return { canThrow: false, canRefill: false, text: reason ?? "The pit is shut." };
  const total = view.dug.length / 2 + view.fresh.length;
  const live = view.fresh.filter((b) => b.boomAt > now);
  const full = total >= view.rules.maxBlasts;
  const wait = Math.max(0, view.readyAt - now);
  const canRefill = !busy && total > 0 && !live.length;
  if (live.length) {
    const s = Math.max(1, Math.ceil((live[0].boomAt - now) / 1000));
    return { canThrow: !busy && !full && !blocked && !wait, canRefill, text: `Fire in the hole! ${s}` };
  }
  if (full) return { canThrow: false, canRefill, text: "Nothing left to blow up. Refill the pit to start again." };
  if (blocked) return { canThrow: false, canRefill, text: `${blocked}. Pick another spot.` };
  if (wait) return { canThrow: false, canRefill, text: "Finding another stick…" };
  return { canThrow: !busy, canRefill, text: "Pick a spot, then throw." };
}

/** What each quality setting may draw. The number of blasts can't raise it. */
export function pitBudget(tier, { touch = false, calm = false } = {}) {
  const b = { low: { rocks: 40, dust: 26, dirt: 160 }, medium: { rocks: 90, dust: 48, dirt: 500 }, high: { rocks: 160, dust: 80, dirt: 1200 } }[tier] ?? { rocks: 90, dust: 48, dirt: 500 };
  const k = (touch ? 0.6 : 1) * (calm ? 0.4 : 1);
  return { rocks: Math.round(b.rocks * k), dust: Math.round(b.dust * k), dirt: Math.round(b.dirt * k) };
}
