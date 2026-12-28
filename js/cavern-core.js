// filename: js/cavern-core.js
// The Hidden Cavern, without any graphics: its shape, its floor and walls, the
// daily chime sequence, and the shared puzzle state. DOM-free and Three-free,
// so the whole place can be walked and solved in a Node test.
//
// The cavern is a set of circles (rooms) and capsules (tunnels) joined into one
// smooth outline, sitting 40 m under the test plot. "Local" coordinates put the
// foot of the ladder at 0, 0 with the tunnels running toward -z.

export const CAVERN_ORIGIN = Object.freeze({ x: 3.4, y: -40, z: -34.2 });
export const UNDERGROUND_TOP = -20; // anything below this height is in the cavern

const room = (id, x, z, r, h) => Object.freeze({ id, x, z, r, h });
const tunnel = (id, x0, z0, x1, z1, r, h) => Object.freeze({ id, x0, z0, x1, z1, r, h });

export const CAVERN_SHAPES = Object.freeze([
  room("landing", 0, 0, 5, 5.4),
  tunnel("adit", 0, -4, 0, -14, 2.2, 4.2),
  room("hall", 0, -25, 12.5, 9),
  tunnel("west", -10, -25, -20, -21, 2.1, 4.2),
  room("grotto", -26, -19, 7.5, 6),
  tunnel("east", 10, -27, 20, -31, 2.1, 4.2),
  room("lake", 28, -34, 9, 7),
  tunnel("north", 0, -36, 0, -46, 2.1, 4.4),
  room("vault", 0, -52, 7, 7),
]);

export const GATE_Z = -41;

/** The four chimes. `dots` is how many rivets mark each one, so colour is never the only cue. */
export const CHIMES = Object.freeze([
  Object.freeze({ id: "ember", name: "Ember", dots: 1, color: "#ff6a3c", x: -6.5, z: -20 }),
  Object.freeze({ id: "brass", name: "Brass", dots: 2, color: "#ffc64a", x: 6.5, z: -20 }),
  Object.freeze({ id: "verdigris", name: "Verdigris", dots: 3, color: "#5fe0a4", x: 6.5, z: -30.5 }),
  Object.freeze({ id: "night", name: "Night", dots: 4, color: "#6fa8ff", x: -6.5, z: -30.5 }),
]);

/** Chalk marks. Ids match the server's scenario clues, so both count together. */
export const MURALS = Object.freeze([
  Object.freeze({ id: "lantern-mark", name: "Lantern tally", x: -31.2, z: -17.4, yaw: Math.PI / 2 - 0.3, from: 0, to: 3, label: "first" }),
  Object.freeze({ id: "chalk-map", name: "Chalk map", x: 34.6, z: -36.4, yaw: -Math.PI / 2 - 0.34, from: 3, to: 5, label: "last" }),
]);

export const HEART = Object.freeze({ x: 0, z: -53 });
export const LADDER = Object.freeze({ x: 0, z: 3.1 });
export const ARRIVAL = Object.freeze({ x: 0, z: 0.6, yaw: Math.PI });
export const LEDGER = Object.freeze({ x: -3.2, z: -0.6 }); // the town record, when the world service is on
export const SEQUENCE_LENGTH = 5;
/** How far from a crystal or the vault a peer may be and still have their action believed. */
export const REACH_SLACK = 7;

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function shapeDistance(s, x, z) {
  if (s.x0 === undefined) return Math.hypot(x - s.x, z - s.z) - s.r;
  const dx = s.x1 - s.x0;
  const dz = s.z1 - s.z0;
  const t = clamp01(((x - s.x0) * dx + (z - s.z0) * dz) / (dx * dx + dz * dz));
  return Math.hypot(x - s.x0 - dx * t, z - s.z0 - dz * t) - s.r;
}

/** Metres to the cavern outline: negative inside, positive in solid rock. */
export function cavernDistance(x, z, shapes = CAVERN_SHAPES) {
  let best = Infinity;
  for (const s of shapes) best = Math.min(best, shapeDistance(s, x, z));
  return best;
}

export function cavernFloor(x, z) {
  const ripple = 0.08 * Math.sin(x / 2.7) * Math.cos(z / 3.1);
  const lake = 1.1 * (1 - smooth(2, 6.5, Math.hypot(x - 28, z + 34)));
  const vault = 0.6 * smooth(36, 44, -z) * (1 - smooth(6, 12, Math.abs(x)));
  return ripple - lake + vault;
}

/** Height of the roof above the floor. Falls to zero at the walls, so it closes like a shell. */
export function cavernHeadroom(x, z, shapes = CAVERN_SHAPES) {
  let best = 0;
  for (const s of shapes) {
    const depth = -shapeDistance(s, x, z);
    if (depth <= 0) continue;
    const t = 1 - Math.min(1, depth / Math.min(s.r, 3.5));
    best = Math.max(best, s.h * Math.sqrt(1 - t * t));
  }
  return best;
}

export const toLocal = (p) => ({ x: p.x - CAVERN_ORIGIN.x, z: p.z - CAVERN_ORIGIN.z });
export const toWorld = (p, lift = 0) => ({
  x: p.x + CAVERN_ORIGIN.x,
  y: CAVERN_ORIGIN.y + cavernFloor(p.x, p.z) + lift,
  z: p.z + CAVERN_ORIGIN.z,
});
export const isUnderground = (y) => y < UNDERGROUND_TOP;

/**
 * What Physics needs to know about a space below the terrain. `gateOpen` is
 * asked every time, because someone else may solve the puzzle while you wait.
 * `shapes` and `barriers` let an optional branch (the mine) join on: a barrier
 * is a wall across a tunnel, { x, z, dx, dz, closed() }, with dx, dz pointing in.
 */
export function cavernPhysics(gateOpen = () => true, { shapes = CAVERN_SHAPES, barriers = [] } = {}) {
  const { x: ox, y: oy, z: oz } = CAVERN_ORIGIN;
  return {
    top: UNDERGROUND_TOP,
    floor: (x, z) => oy + cavernFloor(x - ox, z - oz),
    roof: (x, z) => oy + cavernFloor(x - ox, z - oz) + cavernHeadroom(x - ox, z - oz, shapes),
    solid(x, y, z) {
      const lx = x - ox;
      const lz = z - oz;
      if (cavernDistance(lx, lz, shapes) > -0.25) return true;
      const floor = oy + cavernFloor(lx, lz);
      if (y < floor + 0.2 || y > floor + cavernHeadroom(lx, lz, shapes) - 0.45) return true;
      for (const b of barriers) {
        const inwards = (lx - b.x) * b.dx + (lz - b.z) * b.dz;
        if (Math.abs(inwards) < 0.5 && Math.hypot(lx - b.x, lz - b.z) < 3 && b.closed()) return true;
      }
      return !gateOpen() && Math.abs(lz - GATE_Z) < 0.35 && Math.abs(lx) < 3;
    },
    /** Slides a standing cylinder back inside the outline. Returns true if it moved. */
    contain(p, radius) {
      let hit = false;
      const limit = -(radius + 0.4);
      for (let i = 0; i < 6; i++) {
        const lx = p.x - ox;
        const lz = p.z - oz;
        const d = cavernDistance(lx, lz, shapes);
        if (d <= limit) break;
        const e = 0.05;
        const gx = cavernDistance(lx + e, lz, shapes) - cavernDistance(lx - e, lz, shapes);
        const gz = cavernDistance(lx, lz + e, shapes) - cavernDistance(lx, lz - e, shapes);
        const g = Math.hypot(gx, gz);
        if (g < 1e-6) break;
        p.x -= (gx / g) * (d - limit);
        p.z -= (gz / g) * (d - limit);
        hit = true;
      }
      // The gate only holds from the hall side, so nobody is ever locked in.
      const lz = p.z - oz;
      if (!gateOpen() && Math.abs(p.x - ox) < 3 && lz < GATE_Z + 0.3 + radius && lz > GATE_Z - 0.4) {
        p.z = oz + GATE_Z + 0.3 + radius;
        hit = true;
      }
      // Barriers work the same way: a wall from outside, a way out from inside.
      for (const b of barriers) {
        const dx = p.x - ox - b.x;
        const dz = p.z - oz - b.z;
        const inwards = dx * b.dx + dz * b.dz;
        const hold = -(0.5 + radius);
        if (inwards <= hold || inwards >= 0.4 || Math.hypot(dx, dz) > 3 || !b.closed()) continue;
        p.x += (hold - inwards) * b.dx;
        p.z += (hold - inwards) * b.dz;
        hit = true;
      }
      return hit;
    },
  };
}

// ---------- The daily sequence ----------

export const cavernDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/**
 * Same town and date, same answer, in every browser. No chime ever repeats back
 * to back. Salted by town so the test town never gives away the live answer.
 */
export function chimeSequence(day, town = "") {
  let h = 0x811c9dc5;
  for (const c of `rivet-cavern|${town}|${day}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  const out = [];
  while (out.length < SEQUENCE_LENGTH) {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t ^ (t + Math.imul(t ^ (t >>> 7), 61 | t))) >>> 0;
    const n = ((t ^ (t >>> 14)) >>> 0) % CHIMES.length;
    if (n !== out.at(-1)) out.push(n);
  }
  return out;
}

export function muralText(mural, answer) {
  const notes = answer.slice(mural.from, mural.to);
  const list = notes.map((n) => `${CHIMES[n].name} (${CHIMES[n].dots})`).join(", ");
  return `The ${mural.label} ${notes.length} chimes: ${list}`;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REV_JUMP = 5000;

/**
 * Shared puzzle state. There is no referee: every browser works out the same
 * answer, so "the gate is open" is only believed when it comes with the right
 * notes. An open gate stays open for the rest of the (UTC) day.
 */
export class CavernPuzzle {
  constructor({ now = () => Date.now(), saved = null, town = "" } = {}) {
    this.now = now;
    this.town = town;
    this.#fresh(cavernDay(now()));
    if (saved?.day === this.day && saved.open === true) this.#solve();
  }

  #fresh(day) {
    this.day = day;
    this.answer = chimeSequence(day, this.town);
    this.progress = [];
    this.rev = 0;
    this.by = "";
    this.open = false;
  }
  #solve() {
    this.open = true;
    this.progress = [...this.answer];
  }

  /** Starts a new puzzle after midnight UTC. Returns true when that happens. */
  rollover() {
    const day = cavernDay(this.now());
    if (day === this.day) return false;
    this.#fresh(day);
    return true;
  }

  /** Returns "play" (already open), "right", "wrong" or "solved". */
  strike(note, by = "local") {
    if (!Number.isInteger(note) || note < 0 || note >= CHIMES.length) return null;
    this.rollover();
    if (this.open) return "play";
    this.rev += 1;
    this.by = by;
    if (note !== this.answer[this.progress.length]) {
      this.progress = note === this.answer[0] ? [note] : [];
      return "wrong";
    }
    this.progress.push(note);
    if (this.progress.length < this.answer.length) return "right";
    this.#solve();
    return "solved";
  }

  message(kind = "sync", note = null) {
    return { k: kind, day: this.day, rev: this.rev, by: this.by, progress: [...this.progress], open: this.open, note };
  }

  /**
   * May this browser take the heart now? One per day, and only ever forward:
   * winding the clock back can't reopen a day that has already paid out.
   */
  canTakeHeart(lastDay) {
    this.rollover();
    return this.open && !(typeof lastDay === "string" && DAY_PATTERN.test(lastDay) && lastDay >= this.day);
  }

  /** Takes another player's state. Returns { note, solved, wrong } or null if it was nonsense. */
  receive(m) {
    this.rollover();
    if (!m || typeof m !== "object" || (m.k !== "strike" && m.k !== "sync")) return null;
    if (typeof m.day !== "string" || !DAY_PATTERN.test(m.day) || m.day !== this.day) return null;
    if (!Number.isSafeInteger(m.rev) || m.rev < 0 || m.rev > this.rev + MAX_REV_JUMP) return null;
    if (typeof m.by !== "string" || m.by.length > 128) return null;
    if (!Array.isArray(m.progress) || m.progress.length > this.answer.length) return null;
    // Progress is only ever a dense, correct opening of the sequence, so check it is one.
    for (let i = 0; i < m.progress.length; i++) {
      if (!Number.isInteger(m.progress[i]) || m.progress[i] !== this.answer[i]) return null;
    }
    const complete = m.progress.length === this.answer.length;
    if ((m.open === true) !== complete) return null;
    const note = m.k === "strike" && Number.isInteger(m.note) && m.note >= 0 && m.note < CHIMES.length ? m.note : null;
    const before = this.progress.length;
    let solved = false;
    if (complete) {
      solved = !this.open;
      this.#solve();
      this.rev = Math.max(this.rev, m.rev);
    } else if (m.k === "sync" && m.progress.length < before) {
      // A snapshot may catch us up but never undo what we've seen.
    } else if (!this.open && (m.rev > this.rev || (m.rev === this.rev && m.by > this.by))) {
      this.rev = m.rev;
      this.by = m.by;
      this.progress = [...m.progress];
    }
    return { note, solved, wrong: note !== null && !this.open && this.progress.length < before };
  }

  toJSON() {
    return { day: this.day, open: this.open };
  }
}

/** Merge heart bookkeeping from two tabs without letting a stale tab rewind it. */
export function mergeHeartProgress(local = {}, stored = {}) {
  const heartDay =
    typeof stored?.heartDay === "string" && !(local?.heartDay >= stored.heartDay)
      ? stored.heartDay
      : local?.heartDay;
  return {
    heartDay: typeof heartDay === "string" ? heartDay : undefined,
    hearts: Math.max(Number(local?.hearts) || 0, Number(stored?.hearts) || 0),
  };
}

/**
 * Could someone standing at `pos` really have done this? Keeps a peer from
 * ringing crystals or claiming the vault from the other side of town.
 */
export function plausibleCavernAct(message, pos) {
  if (!pos || !isUnderground(pos.y)) return false;
  const at = message.k === "heart" ? HEART : CHIMES[message.note];
  const p = toLocal(pos);
  return Boolean(at) && Math.hypot(at.x - p.x, at.z - p.z) <= REACH_SLACK;
}

/** The nearest thing you can use down there, or null. `pos` is in world space. */
export function cavernInteraction(pos, { open = false, taken = false, ledger = false } = {}) {
  const p = toLocal(pos);
  const near = (t, r) => Math.hypot(t.x - p.x, t.z - p.z) <= r;
  if (near(LADDER, 2)) return { kind: "ladder" };
  if (ledger && near(LEDGER, 2)) return { kind: "ledger" };
  if (open && !taken && near(HEART, 2.4)) return { kind: "heart" };
  let best = null;
  let reach = 2.3;
  CHIMES.forEach((c, index) => {
    const d = Math.hypot(c.x - p.x, c.z - p.z);
    if (d <= reach) {
      reach = d;
      best = { kind: "chime", index };
    }
  });
  if (best) return best;
  const mural = MURALS.find((m) => near(m, 3.4));
  return mural ? { kind: "mural", mural } : null;
}
