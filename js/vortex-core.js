// filename: js/vortex-core.js
// Ohm's Vortex Lab (issue #71): where it is, what the controls may do, and how
// people share them. No graphics here, so all of it can be tested.
//
// This is a toy. Numbers run from 0 to 10 and mean "more swirl" or "more glow".
// They aren't speeds, mixtures or pressures, and nothing models real fire.
//
// Sharing works like the town's other games: no server decides, every browser
// applies the same rules, and only settings travel, never particles.
//   - One person holds the controls at a time. Holding lapses in seconds unless
//     it's renewed, so a closed laptop can't lock the lab.
//   - Each change has the next revision number, so late and repeated messages do
//     nothing. If two people grab the levers together, the lower id gets them.
//   - If the holder vanishes, everything shuts down. If they step away politely,
//     it runs on for a while and then shuts down.

export const LAB = Object.freeze({ x: -78.6, z: -78.6, floor: 1, half: 9.6, radius: 4.4, height: 13 });
const D = Math.SQRT1_2;
/** The console stands between the chamber and the way in from town. */
export const CONSOLE = Object.freeze({ x: LAB.x + 6.5 * D, z: LAB.z + 6.5 * D, yaw: Math.PI / 4 });
export const STAND = Object.freeze({ x: LAB.x + 8 * D, z: LAB.z + 8 * D });
/** Where to watch from while working the desk: off to one side, clear of the name board. */
export const VIEWPOINT = Object.freeze({ x: LAB.x + 17.6 * Math.cos(0.27), y: LAB.floor + 5.2, z: LAB.z + 17.6 * Math.sin(0.27), lookY: LAB.floor + 6.3 });
export const REACH = 3.2; // how near you must be to work the console

export const DIALS = Object.freeze([
  Object.freeze({ id: "swirl", name: "Swirl", hint: "How tightly it winds" }),
  Object.freeze({ id: "lift", name: "Lift", hint: "How fast it climbs" }),
  Object.freeze({ id: "wobble", name: "Turbulence", hint: "How much it staggers about" }),
  Object.freeze({ id: "dust", name: "Particles", hint: "How much is flying around" }),
  Object.freeze({ id: "mist", name: "Mist", hint: "How thick the cloud is" }),
  Object.freeze({ id: "fuel", name: "Pretend propane", hint: "Stage effect only. Sets how big the flame looks" }),
]);
export const TINTS = Object.freeze([
  Object.freeze({ id: "steam", name: "Steam", color: "#c3d3dc" }),
  Object.freeze({ id: "copper", name: "Copper", color: "#d98a55" }),
  Object.freeze({ id: "verdigris", name: "Verdigris", color: "#4fb59a" }),
  Object.freeze({ id: "violet", name: "Violet", color: "#8d78d8" }),
  Object.freeze({ id: "gold", name: "Gold", color: "#dbab3c" }),
]);

export const IDLE = Object.freeze({ on: false, dir: 1, swirl: 6, lift: 5, wobble: 3, dust: 6, mist: 5, fuel: 0, lit: false, tint: 0 });

export const LEASE_MS = 12_000;
export const RENEW_MS = 4_000;
export const RUN_ON_MS = 90_000;
export const LOCKOUT_MS = 3_000;
const GRACE_MS = 1_500; // for messages still on their way
const CONTEST_MS = 3_000; // how long two grabs count as "together"
const REV_MAX = 1e9;
const REV_JUMP = 256;

const dial = (v) => (Number.isInteger(v) && v >= 0 && v <= 10 ? v : null);

/** A complete, valid set of controls, or null. Anything odd is refused whole, never patched up. */
export function cleanControls(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.on !== "boolean" || typeof raw.lit !== "boolean" || (raw.dir !== 1 && raw.dir !== -1)) return null;
  if (!Number.isInteger(raw.tint) || raw.tint < 0 || raw.tint >= TINTS.length) return null;
  const out = { on: raw.on, dir: raw.dir, lit: raw.lit, tint: raw.tint };
  for (const { id } of DIALS) {
    out[id] = dial(raw[id]);
    if (out[id] === null) return null;
  }
  return settle(out);
}

/** The interlock: no flame without a running vortex and something to burn. */
const settle = (c) => ({ ...c, lit: c.lit && c.on && c.fuel > 0 });

export const nearConsole = (pos, reach = REACH) =>
  Boolean(pos) && Number.isFinite(pos.x) && Math.hypot(pos.x - STAND.x, pos.z - STAND.z) <= reach && Math.abs((pos.y ?? 0) - LAB.floor) < 2.5;
/** Other people's positions arrive late and rounded, so give them more room. */
export const plausibleOperator = (pos) => nearConsole(pos, REACH + 3.5);

export class VortexControl {
  constructor({ self = "local", now = () => Date.now() } = {}) {
    this.self = self;
    this.now = now;
    this.rev = 0;
    this.holder = null;
    this.heldSince = 0;
    this.leaseUntil = 0;
    this.shutAt = 0; // when it stops by itself, if nobody is at the controls
    this.lockedUntil = 0;
    this.controls = { ...IDLE };
    this.synced = new Set();
  }

  get mine() {
    return this.holder === this.self && this.now() < this.leaseUntil;
  }
  get free() {
    return this.holder === null || this.now() >= this.leaseUntil;
  }
  get locked() {
    return this.now() < this.lockedUntil;
  }

  message(k) {
    const now = this.now();
    return { k, rev: this.rev, held: this.holder, left: this.holder ? Math.max(0, Math.round(this.leaseUntil - now)) : Math.max(0, Math.round(this.shutAt - now)), controls: { ...this.controls } };
  }

  #hold() {
    if (this.holder !== this.self) this.heldSince = this.now();
    this.holder = this.self;
    this.leaseUntil = this.now() + LEASE_MS;
    this.shutAt = 0;
    this.rev += 1;
  }

  /** Takes the controls if nobody has them. Returns the message to send, or null. */
  claim() {
    if (this.mine) return this.renew();
    if (!this.free) return null;
    this.tick();
    this.#hold();
    return this.message("set");
  }
  renew() {
    if (!this.mine) return null;
    this.#hold();
    return this.message("set");
  }
  /** Changes some controls. Only the holder can. */
  set(patch) {
    if (!this.mine) return null;
    const next = cleanControls({ ...this.controls, ...patch });
    if (!next || (this.locked && next.on)) return null;
    this.controls = next;
    this.#hold();
    return this.message("set");
  }
  /** Steps away. What's running runs on for a while. */
  release() {
    if (!this.mine) return null;
    this.rev += 1;
    this.holder = null;
    this.leaseUntil = 0;
    this.shutAt = this.controls.on ? this.now() + RUN_ON_MS : 0;
    return this.message("free");
  }
  /** The big red button. Anyone at the console can press it, whoever has the levers. */
  stop() {
    this.#shut();
    this.rev += 1;
    this.lockedUntil = this.now() + LOCKOUT_MS;
    return this.message("stop");
  }

  #shut() {
    this.controls = { ...IDLE };
    this.holder = null;
    this.leaseUntil = this.shutAt = 0;
  }

  /** Call often. Returns "lost", "timeout" or null when it shuts itself down. */
  tick() {
    const now = this.now();
    if (this.holder && now >= this.leaseUntil + GRACE_MS) {
      const was = this.controls.on;
      this.#shut();
      return was ? "lost" : null;
    }
    if (!this.holder && this.shutAt && now >= this.shutAt) {
      this.#shut();
      return "timeout";
    }
    return null;
  }

  /** Someone left town. If they had the levers, everything stops now. */
  forget(id) {
    this.synced.delete(id);
    if (this.holder !== id) return false;
    const was = this.controls.on;
    this.#shut();
    this.rev += 1;
    return was;
  }

  /**
   * Applies a message from `from`. `near` says whether we saw them standing at
   * the console. Returns true if anything changed.
   */
  receive(d, from, { near = false } = {}) {
    if (!d || typeof d !== "object" || !["set", "free", "stop", "sync"].includes(d.k)) return false;
    if (!Number.isInteger(d.rev) || d.rev < 1 || d.rev > REV_MAX) return false;
    if (d.held !== null && (typeof d.held !== "string" || !d.held || d.held.length > 64)) return false;
    if (!Number.isFinite(d.left) || d.left < 0) return false;
    const controls = cleanControls(d.controls);
    if (!controls) return false;
    const now = this.now();

    if (d.k === "sync") {
      // One look each at how things stand, when we meet.
      if (this.synced.has(from)) return false;
      this.synced.add(from);
      if (d.rev <= this.rev) return false;
      this.rev = d.rev;
      this.holder = d.held === this.self ? null : d.held;
      this.controls = controls;
      this.leaseUntil = this.holder ? now + Math.min(d.left, LEASE_MS) : 0;
      this.shutAt = !this.holder && controls.on ? now + Math.min(d.left, RUN_ON_MS) : 0;
      return true;
    }

    if (!near || d.rev > this.rev + REV_JUMP) return false;
    if (d.k === "stop") {
      if (d.rev < this.rev) d = { ...d, rev: this.rev + 1 }; // a stop is never too late
      this.#shut();
      this.rev = d.rev;
      this.lockedUntil = now + LOCKOUT_MS;
      return true;
    }
    if (d.k === "free") {
      if (this.holder !== from || d.rev <= this.rev) return false;
      this.rev = d.rev;
      this.holder = null;
      this.leaseUntil = 0;
      this.controls = controls;
      this.shutAt = controls.on ? now + RUN_ON_MS : 0;
      return true;
    }
    // "set": you can only ever speak for yourself.
    if (d.held !== from) return false;
    if (this.locked && controls.on) return false;
    const theirs = this.holder === from;
    const open = this.holder === null || now >= this.leaseUntil;
    // Both reached for it in the same moment: the lower id has it, on every screen.
    const contested = !theirs && !open && from < this.holder && now - this.heldSince < CONTEST_MS;
    if (!contested && (d.rev <= this.rev || (!theirs && !open))) return false;
    if (!theirs) this.heldSince = now;
    this.rev = Math.max(this.rev, d.rev);
    this.holder = from;
    this.controls = controls;
    this.leaseUntil = now + LEASE_MS;
    this.shutAt = 0;
    return true;
  }
}

// ---------- What it looks like, as numbers ----------

/**
 * Eases the picture towards the controls, so levers have weight and nothing
 * snaps. `phase` and `climb` only ever move forward smoothly, whatever changes.
 */
export function createFlow() {
  return { spin: 0, swirl: 0, lift: 0, wobble: 0, dust: 0, mist: 0, heat: 0, dir: 1, phase: 0, climb: 0, sway: 0 };
}
export function stepFlow(flow, controls, dt, { calm = false } = {}) {
  dt = Math.min(0.1, Math.max(0, dt));
  const to = (k, target, seconds) => (flow[k] += (target - flow[k]) * (1 - Math.exp(-dt / seconds)));
  const on = controls.on ? 1 : 0;
  to("spin", on, on ? 2.2 : 1.6);
  to("swirl", (on * controls.swirl) / 10, 1.4);
  to("lift", (on * controls.lift) / 10, 1.2);
  to("wobble", ((calm ? 0.35 : 1) * controls.wobble) / 10, 0.9);
  to("dust", controls.dust / 10, 0.8);
  to("mist", controls.mist / 10, 0.9);
  // It catches with a whoosh and dies back slowly. Reduced flashes makes it slow both ways.
  to("heat", controls.lit ? 0.25 + (0.75 * controls.fuel) / 10 : 0, controls.lit ? (calm ? 2.5 : 0.7) : 1.1);
  // Turning round means slowing down, stopping and winding up again.
  to("dir", controls.dir, 1.6);
  const pace = calm ? 0.35 : 1;
  flow.phase += dt * flow.dir * (0.4 + 6.2 * flow.swirl) * flow.spin * pace;
  flow.climb += dt * (0.05 + 0.62 * flow.lift) * flow.spin * pace;
  flow.sway += dt * (0.5 + 1.3 * flow.wobble) * pace;
  return flow;
}

/** What each quality setting may draw. The controls can't raise it. */
export function vortexBudget(tier, { touch = false } = {}) {
  const b = { low: { particles: 1500, steps: 14 }, medium: { particles: 5000, steps: 26 }, high: { particles: 14000, steps: 42 } }[tier] ?? { particles: 5000, steps: 26 };
  return touch ? { particles: Math.round(b.particles * 0.4), steps: Math.round(b.steps * 0.6) } : b;
}
