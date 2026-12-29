// filename: js/physics.js
// Small, purpose-built collision: axis-aligned boxes, ramps, terrain, the
// elevated track and the moving train. Units are metres.

export const STEP = 0.45; // tallest ledge you walk up without jumping
const CELL = 8;

export class Physics {
  constructor(terrain) {
    this.terrain = terrain;
    this.grid = new Map();
    this.extraGround = []; // functions (x, z, feet) -> height or -Infinity
    this.under = null; // a space below the terrain; see cavernPhysics()
    this.dynamic = []; // toggleable boxes (doors, seats); see door()
  }

  #insert(item) {
    for (let i = Math.floor((item.x0 - 1) / CELL); i <= Math.floor((item.x1 + 1) / CELL); i++)
      for (let j = Math.floor((item.z0 - 1) / CELL); j <= Math.floor((item.z1 + 1) / CELL); j++) {
        const key = i * 1000 + j;
        if (!this.grid.has(key)) this.grid.set(key, []);
        this.grid.get(key).push(item);
      }
  }

  box(x0, x1, y0, y1, z0, z1) {
    this.#insert({ x0, x1, y0, y1, z0, z1 });
  }

  /** A ceiling slab: stops heads and cameras, never pushes someone sideways. */
  ceilingBox(x0, x1, y0, y1, z0, z1) {
    this.#insert({ x0, x1, y0, y1, z0, z1, ceiling: true });
  }

  /** A box that can be switched on or off at runtime, for doors and seats. */
  door(x0, x1, y0, y1, z0, z1, enabled = true) {
    const handle = { x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1), z0: Math.min(z0, z1), z1: Math.max(z0, z1), enabled: enabled !== false };
    this.dynamic.push(handle);
    return handle;
  }

  #dynamicNear(x, z) {
    if (!this.dynamic.length) return [];
    const m = 0.15;
    return this.dynamic.filter((d) => d.enabled && x >= d.x0 - m && x <= d.x1 + m && z >= d.z0 - m && z <= d.z1 + m);
  }

  /** A slope from height h0 to h1 along "x" or "z" (h0 at the low coordinate). */
  ramp(x0, x1, z0, z1, axis, h0, h1) {
    this.#insert({ x0, x1, z0, z1, axis, h0, h1, y0: Math.min(h0, h1) - 0.3, y1: Math.max(h0, h1) });
  }

  near(x, z) {
    return this.grid.get(Math.floor(x / CELL) * 1000 + Math.floor(z / CELL)) ?? [];
  }

  static rampHeight(r, x, z) {
    const t = r.axis === "x" ? (x - r.x0) / (r.x1 - r.x0) : (z - r.z0) / (r.z1 - r.z0);
    return r.h0 + (r.h1 - r.h0) * Math.min(1, Math.max(0, t));
  }

  /** Highest surface under a point that feet at this height could stand on. */
  ground(x, z, feet) {
    let best = this.under && feet < this.under.top ? this.under.floor(x, z) : this.terrain(x, z);
    const m = 0.15;
    for (const s of [...this.near(x, z), ...this.#dynamicNear(x, z)]) {
      if (s.ceiling) continue;
      if (x < s.x0 - m || x > s.x1 + m || z < s.z0 - m || z > s.z1 + m) continue;
      const top = s.axis ? Physics.rampHeight(s, x, z) : s.y1;
      if (top <= feet + STEP && top > best) best = top;
    }
    for (const f of this.extraGround) best = Math.max(best, f(x, z, feet));
    return best;
  }

  /** Pushes a standing cylinder out of anything solid. Returns true if it hit. */
  collide(p, radius, height, { ignoreDynamic = false, ignoreDynamicKinds = null } = {}) {
    let hit = false;
    for (let pass = 0; pass < 2; pass++) {
      const items = ignoreDynamic
        ? this.near(p.x, p.z)
        : [...this.near(p.x, p.z), ...this.dynamic.filter((d) => d.enabled && !ignoreDynamicKinds?.has(d.kind))];
      for (const s of items) {
        if (s.ceiling) continue;
        const cx = Math.min(s.x1, Math.max(s.x0, p.x));
        const cz = Math.min(s.z1, Math.max(s.z0, p.z));
        let dx = p.x - cx;
        let dz = p.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= radius * radius) continue;
        const top = s.axis ? Physics.rampHeight(s, cx, cz) : s.y1;
        const bottom = s.axis ? top - 0.35 : s.y0;
        if (p.y + STEP >= top || p.y + height <= bottom) continue;
        hit = true;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          p.x = cx + (dx / d) * radius;
          p.z = cz + (dz / d) * radius;
        } else {
          // Inside the box: leave by the nearest side.
          const out = [p.x - s.x0, s.x1 - p.x, p.z - s.z0, s.z1 - p.z];
          const i = out.indexOf(Math.min(...out));
          if (i === 0) p.x = s.x0 - radius;
          else if (i === 1) p.x = s.x1 + radius;
          else if (i === 2) p.z = s.z0 - radius;
          else p.z = s.z1 + radius;
        }
      }
    }
    if (this.under && p.y < this.under.top && this.under.contain(p, radius)) hit = true;
    return hit;
  }

  /** Lowest ceiling above a head, for jumping. */
  ceiling(x, z, head) {
    let best = this.under && head < this.under.top ? this.under.roof(x, z) : Infinity;
    for (const s of [...this.near(x, z), ...this.dynamic.filter((d) => d.enabled)]) {
      if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
      const bottom = s.axis ? Physics.rampHeight(s, x, z) - 0.35 : s.y0;
      if (bottom >= head - 0.3 && bottom < best) best = bottom;
    }
    return best;
  }

  /** Is a point inside something solid? Used by the camera. */
  solidAt(x, y, z) {
    if (this.under && y < this.under.top) {
      if (this.under.solid(x, y, z)) return true;
    } else if (y < this.terrain(x, z) + 0.2) return true;
    for (const s of [...this.near(x, z), ...this.dynamic.filter((d) => d.enabled)]) {
      if (x < s.x0 - 0.2 || x > s.x1 + 0.2 || z < s.z0 - 0.2 || z > s.z1 + 0.2) continue;
      const top = s.axis ? Physics.rampHeight(s, x, z) : s.y1;
      const bottom = s.axis ? top - 0.35 : s.y0;
      if (y < top + 0.1 && y > bottom - 0.2) return true;
    }
    return false;
  }
}
