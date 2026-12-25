// filename: js/train.js
// The elevated line. Where the train is depends only on the clock, so every
// player sees it in the same place without anything being sent.

import * as T from "../vendor/three.js";

const HALF = 62; // half-width of the loop
const R = 14; // corner radius
const S = HALF - R;
const ARC = (Math.PI / 2) * R;
export const LOOP = 8 * S + 4 * ARC;
export const DECK = 7; // platform and car floor height
export const RAIL = 6.55;
export const CAR_LENGTH = 11.4;
const CAR_HALF_WIDTH = 1.5;
const SPACING = 12;
const CARS = 3;

const DWELL = 11;
const TRAVEL = 26;
export const PERIOD = 2 * (DWELL + TRAVEL);

/** Point on the loop. Starts at the north station and runs clockwise from above. */
export function track(s) {
  s = ((s % LOOP) + LOOP) % LOOP;
  const side = (LOOP / 4);
  const k = Math.floor((s + S) / side) % 4;
  const local = ((s + S) % side) - S; // -S..S straight, then the arc
  let u, v, hu, hv;
  if (local <= S) [u, v, hu, hv] = [local, HALF, 1, 0];
  else {
    const a = (local - S) / R;
    [u, v, hu, hv] = [S + Math.sin(a) * R, S + Math.cos(a) * R, Math.cos(a), -Math.sin(a)];
  }
  return { ...turn(k, u, v), h: turn(k, hu, hv) };
}

/** Side-of-town coordinates: k = 0 north, 1 east, 2 south, 3 west. */
export function turn(k, u, v) {
  switch (k & 3) {
    case 0: return { x: u, z: -v };
    case 1: return { x: v, z: u };
    case 2: return { x: -u, z: v };
    default: return { x: -v, z: -u };
  }
}

/** Distance from the track's centre line. */
export function trackDistance(x, z) {
  const qx = Math.abs(x) - S;
  const qz = Math.abs(z) - S;
  const out = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
  return Math.abs(out - R);
}

export class Train {
  constructor(scene) {
    this.cars = [];
    for (let i = 0; i < CARS; i++) {
      const g = buildCar(i);
      scene.add(g);
      this.cars.push({ group: g, x: 0, z: 0, yaw: 0, cos: 1, sin: 0 });
    }
    this.speed = 0;
    this.update(Date.now() / 1000);
  }

  /** Distance along the loop at a time, plus what the train is doing. */
  static schedule(time) {
    const t = time % PERIOD;
    const second = t >= PERIOD / 2;
    const u = second ? t - PERIOD / 2 : t;
    const base = second ? LOOP / 2 : 0;
    const station = second ? "South" : "North";
    if (u < DWELL) return { s: base, stopped: true, station, wait: DWELL - u };
    const p = (u - DWELL) / TRAVEL;
    return {
      s: base + (LOOP / 2) * p * p * (3 - 2 * p),
      stopped: false,
      station: second ? "North" : "South",
      wait: PERIOD / 2 - u,
    };
  }

  update(time) {
    const now = Train.schedule(time);
    this.now = now;
    this.cars.forEach((c, i) => {
      const mid = now.s + (1 - i) * SPACING;
      const a = track(mid + 4);
      const b = track(mid - 4);
      c.x = (a.x + b.x) / 2;
      c.z = (a.z + b.z) / 2;
      c.yaw = Math.atan2(-(a.z - b.z), a.x - b.x);
      c.cos = Math.cos(c.yaw);
      c.sin = Math.sin(c.yaw);
      c.group.position.set(c.x, 0, c.z);
      c.group.rotation.y = c.yaw;
    });
  }

  toLocal(i, x, z) {
    const c = this.cars[i];
    const dx = x - c.x;
    const dz = z - c.z;
    return { x: dx * c.cos - dz * c.sin, z: dx * c.sin + dz * c.cos };
  }
  toWorld(i, x, z) {
    const c = this.cars[i];
    return { x: c.x + x * c.cos + z * c.sin, z: c.z - x * c.sin + z * c.cos };
  }

  /** Which car is under this point, or -1. */
  carAt(x, z) {
    for (let i = 0; i < CARS; i++) {
      const p = this.toLocal(i, x, z);
      if (Math.abs(p.x) <= CAR_LENGTH / 2 + 0.35 && Math.abs(p.z) <= CAR_HALF_WIDTH + 0.25) return i;
    }
    return -1;
  }
}

function buildCar(index) {
  const g = new T.Group();
  const mat = (color, extra) => new T.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.25, ...extra });
  const green = mat(0x1f5a48);
  const cream = mat(0xeadfc4);
  const steel = mat(0x3a4248, { metalness: 0.5 });
  const wood = mat(0x9a6b3f, { metalness: 0 });
  const lamp = mat(0xffe2a8, { emissive: 0xffc56b, emissiveIntensity: 1.2 });
  const batches = new Map();
  const add = (w, h, d, x, y, z, m) => {
    if (!batches.has(m)) batches.set(m, []);
    batches.get(m).push(new T.BoxGeometry(w, h, d).translate(x, y, z));
  };
  const addAll = (w, h, d, x, y, z, m) => {
    if (Array.isArray(x)) for (const px of x) add(w, h, d, px, y, z, m);
    else add(w, h, d, x, y, z, m);
  };
  const L = CAR_LENGTH;
  add(L, 0.12, 3, 0, DECK - 0.06, 0, wood);
  add(L, 0.26, 2.7, 0, DECK - 0.25, 0, steel);
  // Outer side is closed, the station side is open.
  add(L, 0.95, 0.1, 0, DECK + 0.47, -1.45, green);
  add(L, 0.1, 0.16, 0, DECK + 1, -1.45, cream);
  addAll(0.1, 0.95, 0.9, [-L / 2 + 0.1, L / 2 - 0.1], DECK + 0.47, -1.02, green);
  addAll(0.1, 0.95, 0.9, [-L / 2 + 0.1, L / 2 - 0.1], DECK + 0.47, 1.02, green);
  for (const x of [-L / 2 + 0.1, -L / 6, L / 6, L / 2 - 0.1])
    for (const z of [-1.42, 1.42]) add(0.1, 2.6, 0.1, x, DECK + 1.3, z, cream);
  add(L + 0.3, 0.14, 3.3, 0, DECK + 2.66, 0, green);
  add(L, 0.12, 2, 0, DECK + 2.78, 0, cream);
  add(L - 2.4, 0.08, 0.5, 0, DECK + 0.45, -1.1, wood);
  addAll(0.08, 0.45, 0.4, [-3.6, 0, 3.6], DECK + 0.22, -1.1, steel);
  addAll(0.5, 0.06, 0.3, [-3, 0, 3], DECK + 2.56, 0, lamp);
  if (index === 0) for (const z of [-0.9, 0.9]) add(0.08, 0.2, 0.3, L / 2 + 0.06, DECK - 0.25, z, lamp);
  for (const [material, list] of batches) {
    const merged = T.mergeGeometries(list, false);
    list.forEach((box) => box.dispose());
    const mesh = new T.Mesh(merged, material);
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
  }
  return g;
}
