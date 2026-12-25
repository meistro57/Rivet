// filename: js/race-core.js
// Timed races around town: the courses, one player's run, and the shared board.
// No graphics and no clock of its own, so a test can drive a run step by step.
//
// Times are timed by each player's own browser and shared directly. There is no
// referee; times faster than a sprint in a straight line are thrown out.

import { DECK } from "./train.js";

export const COUNTDOWN_MS = 3000;
export const GROUP_START_RADIUS = 9; // others this close to the start join in
export const RUN_LIMIT_MS = 5 * 60_000;
const TOP_SPEED = 7.6;
const CHECK_RADIUS = 2.4;
const CHECK_HEIGHT = 2.2;

const course = (id, name, blurb, color, start, checks) =>
  Object.freeze({ id, name, blurb, color, start: Object.freeze(start), checks: Object.freeze(checks.map(Object.freeze)) });

// Every course has been run end to end by a test that drives the real player
// and collision code, so each jump is known to be makeable.
export const COURSES = Object.freeze([
  course("square-dash", "Square Dash", "One flat lap of the ring road.", "#5fe0a4", { x: 5, y: 0.05, z: 30, yaw: Math.PI / 2 }, [
    { x: 30, y: 0.05, z: 30 },
    { x: 30, y: 0.05, z: 0 },
    { x: 30, y: 0.05, z: -27.5 },
    { x: 0, y: 0.05, z: -26.2 },
    { x: -30, y: 0.05, z: -27.5 },
    { x: -30, y: 0.05, z: 0 },
    { x: -30, y: 0.05, z: 30 },
    { x: -5, y: 0.05, z: 30 },
  ]),
  course("rooftop-run", "Rooftop Run", "Up the station stairs, over the shops and back down to the street.", "#ffc64a", { x: -36.5, y: 0.05, z: -58, yaw: Math.PI / 2 }, [
    { x: -17.8, y: DECK, z: -58 },
    { x: -20.6, y: 7.29, z: -46.5 },
    { x: -31, y: 6.39, z: -46 },
    { x: -10.5, y: 8.19, z: -47 },
    { x: -9, y: DECK, z: -58.6 },
    { x: 17.6, y: DECK, z: -58 },
    { x: 20.6, y: 7.09, z: -46.5 },
    { x: 30, y: 7.99, z: -45 },
    { x: 28, y: 0.05, z: -31 },
  ]),
  course("tower-climb", "Tower Climb", "Four flights to the top of the water tower.", "#ff6a3c", { x: 36.6, y: 0.15, z: -52.4, yaw: Math.PI / 2 }, [
    { x: 52.4, y: 5, z: -52.4 },
    { x: 52.4, y: 10, z: -37.6 },
    { x: 37.6, y: 15, z: -37.6 },
    { x: 37.6, y: 20, z: -52.2 },
  ]),
]);

export const getCourse = (id) => COURSES.find((c) => c.id === id) ?? null;

export function courseLength(c) {
  let total = 0;
  let from = c.start;
  for (const to of c.checks) {
    total += Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    from = to;
  }
  return total;
}

/** No honest run can beat this. The slack covers cutting every checkpoint's edge. */
export const fastestPossibleMs = (c) =>
  Math.floor(((courseLength(c) - CHECK_RADIUS * 2 * c.checks.length) / TOP_SPEED) * 1000);

export const validTime = (id, ms) => {
  const c = getCourse(id);
  return Boolean(c) && Number.isSafeInteger(ms) && ms >= fastestPossibleMs(c) && ms <= RUN_LIMIT_MS;
};

export function formatTime(ms) {
  if (!Number.isFinite(ms)) return "—";
  const tenths = Math.floor(ms / 100);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

export const nearStart = (pos, radius = 2.6) =>
  COURSES.find((c) => Math.hypot(c.start.x - pos.x, c.start.z - pos.z) <= radius && Math.abs(c.start.y - pos.y) < 1.5) ?? null;

export class RaceRun {
  constructor() {
    this.phase = "idle"; // idle | countdown | running
    this.course = null;
    this.next = 0;
    this.startsAt = 0;
  }

  get active() {
    return this.phase !== "idle";
  }

  begin(id, now) {
    const c = getCourse(id);
    if (!c || this.active) return false;
    this.course = c;
    this.next = 0;
    this.phase = "countdown";
    this.startsAt = now + COUNTDOWN_MS;
    return true;
  }

  stop() {
    this.phase = "idle";
    this.course = null;
    this.next = 0;
  }

  elapsed(now) {
    return this.phase === "running" ? Math.max(0, Math.round(now - this.startsAt)) : 0;
  }
  secondsToGo(now) {
    return this.phase === "countdown" ? Math.max(1, Math.ceil((this.startsAt - now) / 1000)) : 0;
  }
  get target() {
    return this.course?.checks[this.next] ?? null;
  }

  /** Returns "go", "check", "finish", "timeout" or null. On "finish", `lastMs` holds the time. */
  update(pos, now) {
    if (this.phase === "countdown") {
      if (now < this.startsAt) return null;
      this.phase = "running";
      return "go";
    }
    if (this.phase !== "running") return null;
    if (this.elapsed(now) > RUN_LIMIT_MS) {
      this.stop();
      return "timeout";
    }
    const t = this.target;
    if (Math.hypot(t.x - pos.x, t.z - pos.z) > CHECK_RADIUS || Math.abs(t.y - pos.y) > CHECK_HEIGHT) return null;
    this.next += 1;
    if (this.next < this.course.checks.length) return "check";
    this.lastMs = this.elapsed(now);
    this.lastCourse = this.course;
    this.stop();
    return "finish";
  }
}

export const cleanBests = (raw) => {
  const out = {};
  for (const c of COURSES) if (validTime(c.id, raw?.[c.id])) out[c.id] = raw[c.id];
  return out;
};

/** Best time per player per course, for whoever has been seen this visit. */
export class RaceBoard {
  constructor(limit = 32) {
    this.limit = limit;
    this.rows = new Map(COURSES.map((c) => [c.id, new Map()]));
  }

  /** Returns true if this is a new best for that player. */
  record(id, key, name, ms) {
    if (!validTime(id, ms)) return false;
    const rows = this.rows.get(id);
    const old = rows.get(key);
    if (old && old.ms <= ms) return false;
    if (!old && rows.size >= this.limit) return false;
    rows.set(key, { key, name, ms });
    return true;
  }

  top(id, count = 5) {
    return [...(this.rows.get(id)?.values() ?? [])].sort((a, b) => a.ms - b.ms).slice(0, count);
  }
}
