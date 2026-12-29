// filename: js/agent-core.js
// Bounded action surface and deterministic navigation for verified AI
// residents. No DOM or rendering imports: the real Player and Physics code can
// be driven from tests, while movement and animation run locally each frame
// without waiting for an LLM.

import { ATTRACTIONS } from "./attractions.js";
import { ARRIVAL, CAVERN_ORIGIN, LADDER, cavernDistance, cavernFloor, isUnderground, toWorld } from "./cavern-core.js";
import { CAVERN_HATCH } from "./plot.js";

export const AGENT_ACTIONS = Object.freeze(["look", "self", "map", "walk_to", "stop", "wave", "say", "jump", "interact"]);

/** Actions an operator must provision explicitly; everything else is default-on. */
export const AGENT_OPT_IN_ACTIONS = Object.freeze(["say", "jump", "interact"]);

/** What a new resident gets without any extra grant. */
export const AGENT_DEFAULT_CAPABILITIES = Object.freeze(
  AGENT_ACTIONS.filter((action) => !AGENT_OPT_IN_ACTIONS.includes(action)),
);

export const AGENT_LABEL_SUFFIX = " [AI]";

export function agentDisplayName(name) {
  const clean = String(name ?? "").trim();
  if (!clean) return "AI resident";
  return clean.endsWith(AGENT_LABEL_SUFFIX) ? clean : `${clean}${AGENT_LABEL_SUFFIX}`;
}

export const AGENT_LIMITS = Object.freeze({
  walkRadius: 110,
  gridCell: 2,
  gridPaddingCells: 4,
  maxExpanded: 12000,
  bodyRadius: 0.42,
  bodyHeight: 1.75,
  waypointReach: 0.75,
  reach: 0.95,
  sayMaxChars: 200,
  sayMinIntervalMs: 2000,
  sayPerMinute: 20,
  lookRadius: 15,
  landmarkRadius: 25,
  lookMaxPlayers: 10,
  emoteHoldMs: 2600,
  stuckSeconds: 0.75,
  // The cavern sits 40 m below the test plot, so it needs its own bounds and
  // walkability band; surface limits (walkRadius, walkableAt's -0.5..2.5) do
  // not describe it.
  cavernRadius: 80,
  cavernFloorMin: -50,
  cavernFloorMax: -30,
  jumpCooldownMs: 1200,
  interactRadius: 2.7,
});

export const AGENT_LANDMARKS = Object.freeze({
  "grommet-grooves": Object.freeze({
    id: "grommet-grooves",
    name: "Grommet's Grooves",
    x: -20.6,
    z: -35.5,
  }),
  "town-square": Object.freeze({
    id: "town-square",
    name: "Town square",
    x: 0,
    z: 20,
  }),
  "north-street": Object.freeze({
    id: "north-street",
    name: "North street",
    x: 0,
    z: -45,
  }),
  "east-street": Object.freeze({
    id: "east-street",
    name: "East street",
    x: 45,
    z: 0,
  }),
  "south-street": Object.freeze({
    id: "south-street",
    name: "South street",
    x: 0,
    z: 45,
  }),
  "west-street": Object.freeze({
    id: "west-street",
    name: "West street",
    x: -45,
    z: 0,
  }),
});

export const AGENT_PATROL = Object.freeze([
  "grommet-grooves",
  "north-street",
  "east-street",
  "south-street",
  "west-street",
  "town-square",
]);

const ZERO_INPUT = Object.freeze({ x: 0, y: 0, run: false, jump: false });

const round = (value, digits = 2) => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

/** Which floor a point belongs to: the cavern is more than 20 m under the town. */
export function regionOf(y) {
  return Number.isFinite(y) && isUnderground(y) ? "cavern" : "surface";
}

/** Radius and feet-height band for a region. Never loosened: each region has its own. */
export function regionLimits(region, limits = AGENT_LIMITS) {
  if (region === "cavern") {
    return {
      radius: limits.cavernRadius ?? AGENT_LIMITS.cavernRadius,
      minY: limits.cavernFloorMin ?? AGENT_LIMITS.cavernFloorMin,
      maxY: limits.cavernFloorMax ?? AGENT_LIMITS.cavernFloorMax,
      origin: CAVERN_ORIGIN,
    };
  }
  return { radius: limits.walkRadius, minY: -0.5, maxY: 2.5, origin: { x: 0, z: 0 } };
}

function walkableAt(physics, x, z, limits = AGENT_LIMITS, region = "surface") {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const bounds = regionLimits(region, limits);
  if (Math.hypot(x - bounds.origin.x, z - bounds.origin.z) > bounds.radius) return null;
  let y;
  try {
    // Feet at 0.25 (or 0.25 below the cavern ceiling band) so the probe asks the
    // right floor's ground() and collide() rules, exactly as a player on it.
    y = physics.ground(x, z, region === "cavern" ? -39.75 : 0.25);
  } catch {
    return null;
  }
  if (!Number.isFinite(y) || y < bounds.minY || y > bounds.maxY) return null;
  if (region === "cavern") {
    // Must still be in the cavern's own air: off the rock, under the roof.
    const lx = x - CAVERN_ORIGIN.x;
    const lz = z - CAVERN_ORIGIN.z;
    if (cavernDistance(lx, lz) > -0.6) return null;
    if (y - CAVERN_ORIGIN.y > cavernFloor(lx, lz) + 6) return null;
  }
  const probe = { x, y, z };
  let hit = true;
  try {
    hit = physics.collide(probe, limits.bodyRadius, limits.bodyHeight);
  } catch {
    return null;
  }
  return hit ? null : y;
}

function cellPoint(cell, origin = { x: 0, z: 0 }) {
  return {
    x: origin.x + cell.cx * AGENT_LIMITS.gridCell,
    z: origin.z + cell.cz * AGENT_LIMITS.gridCell,
  };
}

function pointToCell(x, z, origin = { x: 0, z: 0 }) {
  const cell = AGENT_LIMITS.gridCell;
  return { cx: Math.round((x - origin.x) / cell), cz: Math.round((z - origin.z) / cell) };
}

function snapFreeCell(physics, start, limits, isFree, origin = { x: 0, z: 0 }, region = "surface") {
  const reach = regionLimits(region, limits).radius;
  const max = Math.ceil(reach / AGENT_LIMITS.gridCell) + limits.gridPaddingCells;
  const pad = limits.gridPaddingCells;
  for (let radius = 0; radius <= pad; radius += 1) {
    let best = null;
    let bestDistance = Infinity;
    for (let dcz = -radius; dcz <= radius; dcz += 1) {
      for (let dcx = -radius; dcx <= radius; dcx += 1) {
        if (Math.max(Math.abs(dcx), Math.abs(dcz)) !== radius) continue;
        const cx = start.cx + dcx;
        const cz = start.cz + dcz;
        if (Math.abs(cx) > max || Math.abs(cz) > max) continue;
        if (!isFree(cx, cz)) continue;
        const p = cellPoint({ cx, cz }, origin);
        const distance = Math.hypot(
          p.x - (origin.x + start.cx * limits.gridCell),
          p.z - (origin.z + start.cz * limits.gridCell),
        );
        if (distance < bestDistance) {
          best = { cx, cz };
          bestDistance = distance;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

function pushHeap(heap, node) {
  heap.push(node);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = (index - 1) >> 1;
    if (heap[parent].f <= node.f) break;
    heap[index] = heap[parent];
    index = parent;
  }
  heap[index] = node;
}

function popHeap(heap) {
  const root = heap[0];
  const last = heap.pop();
  if (heap.length && last) {
    let index = 0;
    const length = heap.length;
    while (true) {
      let child = index * 2 + 1;
      if (child >= length) break;
      if (child + 1 < length && heap[child + 1].f < heap[child].f) child += 1;
      if (heap[child].f >= last.f) break;
      heap[index] = heap[child];
      index = child;
    }
    heap[index] = last;
  }
  return root;
}

const keyOf = (cx, cz) => `${cx},${cz}`;

function segmentWalkable(physics, a, b, limits) {
  const dist = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.max(1, Math.ceil(dist / 0.5));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    if (walkableAt(physics, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, limits) === null) {
      return false;
    }
  }
  return true;
}

function smoothPath(physics, points, limits) {
  if (points.length <= 2) return points;
  const out = [points[0]];
  let index = 0;
  while (index < points.length - 1) {
    let next = points.length - 1;
    while (next > index + 1 && !segmentWalkable(physics, points[index], points[next], limits)) {
      next -= 1;
    }
    out.push(points[next]);
    index = next;
  }
  return out;
}

/** Collision-aware grid A* between two town points using actual Physics. */
export function findPath(physics, from, to, options = {}) {
  const limits = { ...AGENT_LIMITS, ...options };
  if (!physics || !from || !to) return { ok: false, error: "invalid_path" };
  if (!Number.isFinite(to.x) || !Number.isFinite(to.z)) return { ok: false, error: "invalid_target" };
  if (!Number.isFinite(from.x) || !Number.isFinite(from.z)) return { ok: false, error: "invalid_position" };
  // One path never crosses between floors: the surface grid and the cavern
  // grid are separate walkability problems, joined only by the hatch.
  const region = options.region ?? regionOf(from.y ?? 0.25);
  const bounds = regionLimits(region, limits);
  const origin = bounds.origin;
  if (Math.hypot(to.x - origin.x, to.z - origin.z) > bounds.radius) return { ok: false, error: "out_of_bounds" };
  if (options.region === undefined && Number.isFinite(to.y) && regionOf(to.y) !== region) {
    return { ok: false, error: "out_of_bounds" };
  }

  const freeCache = new Map();
  const isFree = (cx, cz) => {
    const key = keyOf(cx, cz);
    if (freeCache.has(key)) return freeCache.get(key);
    const p = cellPoint({ cx, cz }, origin);
    const free = walkableAt(physics, p.x, p.z, limits, region) !== null;
    freeCache.set(key, free);
    return free;
  };
  const maxCell = Math.ceil(bounds.radius / limits.gridCell) + limits.gridPaddingCells;
  const inside = (cx, cz) => Math.abs(cx) <= maxCell && Math.abs(cz) <= maxCell;
  const free = (cx, cz) => inside(cx, cz) && isFree(cx, cz);

  const startCell = snapFreeCell(physics, pointToCell(from.x, from.z, origin), limits, isFree, origin, region);
  const goalCell = snapFreeCell(physics, pointToCell(to.x, to.z, origin), limits, isFree, origin, region);
  if (!startCell || !goalCell) return { ok: false, error: "no_path" };

  let cells;
  if (startCell.cx === goalCell.cx && startCell.cz === goalCell.cz) {
    cells = [{ ...startCell }];
  } else {
    const open = [];
    const gScore = new Map();
    const cameFrom = new Map();
    const closed = new Set();
    const startKey = keyOf(startCell.cx, startCell.cz);
    const goalKey = keyOf(goalCell.cx, goalCell.cz);
    gScore.set(startKey, 0);
    pushHeap(open, { ...startCell, key: startKey, g: 0, f: heuristic(startCell, goalCell) });
    const dirs = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, Math.SQRT2],
      [1, -1, Math.SQRT2],
      [-1, 1, Math.SQRT2],
      [-1, -1, Math.SQRT2],
    ];
    let found = false;
    let expanded = 0;
    while (open.length && expanded < limits.maxExpanded) {
      const current = popHeap(open);
      if (closed.has(current.key)) continue;
      closed.add(current.key);
      expanded += 1;
      if (current.key === goalKey) {
        found = true;
        break;
      }
      for (const [dx, dz, cost] of dirs) {
        const nx = current.cx + dx;
        const nz = current.cz + dz;
        if (!free(nx, nz)) continue;
        if (dx !== 0 && dz !== 0) {
          if (!free(current.cx + dx, current.cz) || !free(current.cx, current.cz + dz)) continue;
        }
        const nkey = keyOf(nx, nz);
        if (closed.has(nkey)) continue;
        const tentative = current.g + cost;
        if (tentative >= (gScore.get(nkey) ?? Infinity)) continue;
        gScore.set(nkey, tentative);
        cameFrom.set(nkey, current.key);
        const next = { cx: nx, cz: nz };
        pushHeap(open, {
          ...next,
          key: nkey,
          g: tentative,
          f: tentative + heuristic(next, goalCell),
        });
      }
    }
    if (!found) return { ok: false, error: "no_path" };
    const reversed = [];
    let key = goalKey;
    while (key) {
      const [cx, cz] = key.split(",").map(Number);
      reversed.push({ cx, cz });
      key = cameFrom.get(key);
    }
    cells = reversed.reverse();
  }

  const points = [];
  const pushPoint = (point) => {
    const last = points[points.length - 1];
    if (!last || Math.hypot(last.x - point.x, last.z - point.z) > 0.05) points.push(point);
  };
  const startFree = walkableAt(physics, from.x, from.z, limits, region) !== null;
  pushPoint(startFree ? { x: from.x, z: from.z } : cellPoint(startCell, origin));
  for (const cell of cells) pushPoint(cellPoint(cell, origin));
  const goalFree = walkableAt(physics, to.x, to.z, limits, region) !== null;
  const last = points[points.length - 1];
  if (goalFree && last && segmentWalkable(physics, last, to, limits, region)) {
    pushPoint({ x: to.x, z: to.z });
  } else if (last && Math.hypot(last.x - to.x, last.z - to.z) <= 0.05) {
    // Already standing on the snapped target cell.
  } else if (goalFree && !last) {
    pushPoint({ x: to.x, z: to.z });
  }
  const smoothed = smoothPath(physics, points, limits, region);
  let length = 0;
  for (let i = 1; i < smoothed.length; i += 1) {
    length += Math.hypot(smoothed[i].x - smoothed[i - 1].x, smoothed[i].z - smoothed[i - 1].z);
  }
  return {
    ok: true,
    region,
    points: smoothed,
    length: round(length),
    expanded: cells.length,
  };
}

function heuristic(a, b) {
  const dx = Math.abs(a.cx - b.cx);
  const dz = Math.abs(a.cz - b.cz);
  return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
}

export class AgentController {
  constructor({
    name,
    agentId = null,
    ops,
    patrolEnabled = true,
    sayEnabled = false,
    patrol = AGENT_PATROL,
    landmarks = AGENT_LANDMARKS,
    limits = AGENT_LIMITS,
    capabilities = AGENT_ACTIONS,
  } = {}) {
    if (!ops?.player || !ops?.physics) throw new Error("agent ops need player and physics");
    this.name = String(name ?? "Agent");
    this.label = agentDisplayName(this.name);
    this.agentId = agentId ?? null;
    this.ops = ops;
    this.limits = { ...AGENT_LIMITS, ...limits };
    this.patrolRoute = Array.isArray(patrol) ? patrol.filter((id) => landmarks[id]) : [];
    this.landmarks = landmarks;
    const granted = Array.isArray(capabilities)
      ? capabilities.filter((cap) => AGENT_ACTIONS.includes(cap))
      : [...AGENT_ACTIONS];
    this.capabilities = new Set(granted);
    this.patrolEnabled = patrolEnabled === true && this.capabilities.has("walk_to");
    this.sayEnabled = sayEnabled === true;
    this.paused = false;
    this.path = null;
    this.pathIndex = 0;
    this.goal = null;
    this.patrolIndex = 0;
    this.emoteHold = 0;
    this.sayTimes = [];
    this.stuckAt = null;
    this.stuckTime = 0;
    this.stuckRepaths = 0;
    this.jumpUntil = 0;
    this.jumpUnseen = false; // asked for, but no frame has had a chance at it yet
    this.lastJumpAt = -Infinity;
    this.lastInteract = null;
    this.blockedAt = null;
    this.current = "idle";
    this.lastError = null;
  }

  hasCapability(action) {
    return this.capabilities.has(action);
  }

  #now() {
    return typeof this.ops.now === "function" ? this.ops.now() : Date.now();
  }

  #position() {
    const pos = this.ops.player.pos;
    return { x: pos.x, y: pos.y, z: pos.z };
  }

  /** The floor this resident is actually on, judged from its measured height. */
  #region() {
    const pos = this.#position();
    return regionOf(this.ops.physics.ground(pos.x, pos.z, pos.y + 0.2));
  }

  /**
   * Plan a fresh path. `keepProgress` is for replans: a failed search must not
   * wipe the goal or the stall budget, or the resident would silently forget
   * what it was asked to do and start the count again.
   */
  #startPath(goal, target, keepProgress = false) {
    const region = this.#region();
    const planner = this.ops.findPath ?? findPath;
    const result = planner(this.ops.physics, this.#position(), target, { ...this.limits, region });
    if (!result.ok) {
      this.lastError = result.error;
      if (keepProgress) {
        this.path = null;
        this.pathIndex = 0;
      }
      return false;
    }
    this.path = result.points;
    this.pathIndex = 0;
    this.goal = goal;
    this.target = target ? { x: target.x, z: target.z } : null;
    this.current = goal?.type === "patrol" ? "patrol" : "walk_to";
    this.stuckAt = null;
    this.stuckTime = 0;
    if (!keepProgress) this.stuckRepaths = 0;
    this.lastError = null;
    return true;
  }

  #nextPatrol() {
    if (!this.patrolEnabled || !this.capabilities.has("walk_to") || this.patrolRoute.length === 0) {
      return false;
    }
    // Patrol is a surface route; underground the resident needs walk_to or interact.
    if (this.#region() !== "surface") return false;
    const total = this.patrolRoute.length;
    for (let offset = 0; offset < total; offset += 1) {
      const index = (this.patrolIndex + offset) % total;
      const id = this.patrolRoute[index];
      const landmark = this.landmarks[id];
      if (!landmark) continue;
      if (this.#startPath({ type: "patrol", landmark: id }, landmark)) {
        this.patrolIndex = index;
        return true;
      }
    }
    this.patrolEnabled = false;
    this.current = "stuck";
    return false;
  }

  #arrive() {
    const goal = this.goal;
    this.lastInteract = null;
    this.path = null;
    this.pathIndex = 0;
    this.goal = null;
    this.target = null;
    this.stuckAt = null;
    this.stuckTime = 0;
    this.stuckRepaths = 0;
    if (goal?.type === "patrol") {
      this.patrolIndex = (this.patrolIndex + 1) % this.patrolRoute.length;
      this.current = this.patrolEnabled ? "patrol" : "idle";
    } else {
      this.current = "idle";
    }
  }

  #holdMovement() {
    this.path = null;
    this.pathIndex = 0;
    this.goal = null;
    this.target = null;
    this.stuckAt = null;
    this.stuckTime = 0;
    this.stuckRepaths = 0;
  }

  #jumpReady() {
    return this.capabilities.has("jump") && this.ops.player.grounded !== false;
  }

  /** The jump input this frame, if a jump is queued, provisioned and grounded. */
  #jumpInput() {
    if (this.jumpUntil <= 0) return false;
    // A headless browser can take longer than the window to draw one frame, so
    // every request is good for at least one.
    const unseen = this.jumpUnseen;
    this.jumpUnseen = false;
    if (!unseen && this.#now() > this.jumpUntil) {
      this.jumpUntil = 0;
      return false;
    }
    if (!this.#jumpReady()) return false;
    // Consume on the frame it is actually applied, so one request is one jump.
    this.jumpUntil = 0;
    this.lastJumpAt = this.#now();
    return true;
  }

  /** One bounded jump request; same grounded/cooldown rules as the keyboard. */
  #jump() {
    if (!this.capabilities.has("jump")) return this.#fail("capability_denied");
    if (this.paused) return this.#fail("agent_paused");
    if (this.ops.player.grounded === false) return this.#fail("not_grounded");
    // A wave holds him still and would swallow the jump, so say so instead of "ok".
    if (this.emoteHold > 0) return this.#fail("waving", { retryAfterMs: Math.ceil(this.emoteHold * 1000) });
    const now = this.#now();
    // A jump already queued but not yet applied still counts as pending.
    if (this.jumpUnseen || this.jumpUntil > now) return this.#fail("jump_cooldown", { retryAfterMs: 250 });
    if (now - this.lastJumpAt < this.limits.jumpCooldownMs) {
      return this.#fail("jump_cooldown", {
        retryAfterMs: Math.ceil(this.limits.jumpCooldownMs - (now - this.lastJumpAt)),
      });
    }
    this.jumpUntil = now + 250;
    this.jumpUnseen = true;
    return { ok: true, action: "jump", region: this.#region() };
  }

  /** The hatch at world coordinates: scenario override if present, else the plot hatch. */
  #hatch() {
    const scenario = this.ops.getScenario?.() ?? null;
    const spot = scenario?.hatch ?? CAVERN_HATCH;
    return { x: spot.x, z: spot.z };
  }

  #ladder() {
    return toWorld(LADDER, 0.05);
  }

  /** What, if anything, the resident can actually interact with from where it is. */
  #interactionTarget() {
    const pos = this.#position();
    const region = this.#region();
    if (region === "surface") {
      if (this.ops.hatchAvailable?.() !== false && pos.y <= 3) {
        const hatch = this.#hatch();
        const r = this.ops.getDiscoveryRadius?.() ?? this.limits.interactRadius;
        if (Math.hypot(hatch.x - pos.x, hatch.z - pos.z) <= r) {
          return { kind: "hatch", action: "enter", label: "climb down the strange hatch" };
        }
      }
      const interior = this.ops.interiorTarget?.(pos);
      if (interior) {
        return {
          ...interior,
          kind: interior.kind,
          action: interior.action,
          label: interior.label ?? interior.prompt ?? "use interior",
        };
      }
      return null;
    }
    const ladder = this.#ladder();
    if (Math.hypot(ladder.x - pos.x, ladder.z - pos.z) <= this.limits.interactRadius) {
      return { kind: "ladder", action: "leave", label: "climb back up" };
    }
    return null;
  }

  #interact(input) {
    if (!this.capabilities.has("interact")) return this.#fail("capability_denied");
    if (this.paused) return this.#fail("agent_paused");
    const wanted = input.target ?? "auto";
    const interiorKinds = ["door", "browse", "listen", "seat", "stand", "director", "converse", "arcade"];
    if (wanted !== "auto" && wanted !== "hatch" && wanted !== "ladder" && !interiorKinds.includes(wanted)) {
      return this.#fail("unknown_target");
    }
    const target = this.#interactionTarget();
    if (!target || (wanted !== "auto" && target.kind !== wanted)) {
      this.lastInteract = null;
      return this.#fail("no_target", { region: this.#region() });
    }
    this.emoteHold = 0;
    if (interiorKinds.includes(target.kind)) {
      const result = this.ops.interactInterior?.(target);
      if (result && result.ok === false) return this.#fail(result.error ?? "interact_failed", { target: target.kind });
    } else if (target.kind === "hatch") {
      const result = this.ops.enterCavern?.();
      if (result && result.ok === false) return this.#fail(result.error ?? "interact_failed", { target: "hatch" });
    } else if (target.kind === "ladder") {
      const result = this.ops.leaveCavern?.();
      if (result && result.ok === false) return this.#fail(result.error ?? "interact_failed", { target: "ladder" });
    } else {
      return this.#fail("unknown_target", { target: target.kind });
    }
    this.#holdMovement();
    const post = this.#position();
    this.lastInteract = { kind: target.kind, action: target.action, at: this.#now() };
    return {
      ok: true,
      target: target.kind,
      action: target.action,
      region: this.#region(),
      position: { x: round(post.x), y: round(post.y), z: round(post.z) },
    };
  }

  /** One frame's movement input for the real Player.update. */
  #move(dt) {
    if (this.emoteHold > 0) {
      // A wave holds the body still; a queued jump simply expires.
      this.jumpUntil = 0;
      this.jumpUnseen = false;
      this.emoteHold = Math.max(0, this.emoteHold - dt);
      return ZERO_INPUT;
    }
    if (this.paused) return ZERO_INPUT;
    if (!this.path && this.patrolEnabled) this.#nextPatrol();
    // No path: the body stays put, but a queued jump still goes through once.
    if (!this.path) return { ...ZERO_INPUT, jump: this.#jumpInput() };

    const pos = this.ops.player.pos;
    while (this.path && this.pathIndex < this.path.length) {
      const point = this.path[this.pathIndex];
      const dx = point.x - pos.x;
      const dz = point.z - pos.z;
      const distance = Math.hypot(dx, dz);
      const final = this.pathIndex === this.path.length - 1;
      const reach = final ? this.limits.reach : this.limits.waypointReach;
      if (distance <= reach) {
        this.pathIndex += 1;
        continue;
      }
      if (this.stuckAt && Math.hypot(pos.x - this.stuckAt.x, pos.z - this.stuckAt.z) > 0.25) {
        // Real progress: forget the stall and allow fresh replans next time.
        this.stuckAt = { x: pos.x, z: pos.z };
        this.stuckTime = 0;
        this.stuckRepaths = 0;
      } else if (!this.stuckAt) {
        this.stuckAt = { x: pos.x, z: pos.z };
      } else {
        this.stuckTime += dt;
      }
      if (this.stuckTime >= this.limits.stuckSeconds) {
        this.stuckTime = 0;
        const goal = this.goal;
        // Replan to the original goal, never to the waypoint we are stuck on.
        const target = this.target ?? { x: this.path[this.path.length - 1].x, z: this.path[this.path.length - 1].z };
        if (goal && this.stuckRepaths < 2) {
          this.stuckRepaths += 1;
          // A blocked waypoint gets a fresh grid search from where we actually
          // are, and one grounded jump if that capability is provisioned.
          if (this.#jumpReady() && this.stuckRepaths === 1) {
            this.jumpUntil = this.#now() + 250;
            this.jumpUnseen = true;
          }
          const replanned = this.#startPath(goal, target, true);
          if (replanned) return { ...ZERO_INPUT, jump: this.#jumpInput() };
          // No fresh route exists: stop here rather than pushing into the same wall.
        }
        this.#holdMovement();
        this.patrolEnabled = false;
        this.current = "blocked";
        this.lastError = "blocked";
        this.lastInteract = null;
        this.blockedAt = { x: round(pos.x), z: round(pos.z) };
        return ZERO_INPUT;
      }
      this.ops.player.cam.yaw = Math.atan2(dx, dz);
      this.current = this.goal?.type === "patrol" ? "patrol" : "walk_to";
      return { x: 0, y: 1, run: false, jump: this.#jumpInput() };
    }
    if (this.path) this.#arrive();
    return { ...ZERO_INPUT, jump: this.#jumpInput() };
  }

  /** Called once per animation frame before Player.update; returns move input. */
  tick(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return ZERO_INPUT;
    return this.#move(dt);
  }

  setPaused(paused) {
    this.paused = paused === true;
    return this.paused;
  }

  setSayEnabled(enabled) {
    this.sayEnabled = enabled === true;
    return this.sayEnabled;
  }

  setPatrol(enabled) {
    this.patrolEnabled = enabled === true && this.capabilities.has("walk_to");
    if (!this.patrolEnabled && this.goal?.type === "patrol") {
      this.#holdMovement();
      this.current = "idle";
    }
    return this.patrolEnabled;
  }

  status() {
    const pos = this.#position();
    const player = this.ops.player;
    return {
      agentId: this.agentId,
      name: this.name,
      label: this.label,
      kind: "agent",
      position: { x: round(pos.x), y: round(pos.y), z: round(pos.z) },
      region: this.#region(),
      yaw: round(Number.isFinite(player.yaw) ? player.yaw : 0, 3),
      speed: round(Number.isFinite(player.speed) ? player.speed : 0),
      grounded: player.grounded !== false,
      moving: Boolean(this.path) && !this.paused,
      paused: this.paused,
      state: this.current,
      lastError: this.lastError,
      blockedAt: this.blockedAt ? { ...this.blockedAt } : null,
      lastInteract: this.lastInteract ? { ...this.lastInteract } : null,
      sayEnabled: this.sayEnabled && this.capabilities.has("say"),
      capabilities: [...this.capabilities],
      patrol: {
        enabled: this.patrolEnabled && this.capabilities.has("walk_to"),
        index: this.patrolIndex,
        route: [...this.patrolRoute],
      },
      goal: this.goal ? { ...this.goal } : null,
      connectedPeers: this.ops.getOthers?.().length ?? 0,
    };
  }

  #fail(error, extra = {}) {
    return { ok: false, error, ...extra };
  }

  #observe() {
    const self = this.status();
    const pos = this.#position();
    const others = (this.ops.getOthers?.() ?? [])
      .filter(
        (other) =>
          other &&
          Number.isFinite(other.x) &&
          Number.isFinite(other.z) &&
          Math.hypot(other.x - pos.x, other.z - pos.z) <= this.limits.lookRadius,
      )
      .map((other) => {
        const dx = other.x - pos.x;
        const dz = other.z - pos.z;
        const kind = other.kind === "agent" ? "agent" : "human";
        return {
          name: String(other.name ?? "Resident"),
          label: kind === "agent" ? agentDisplayName(other.name) : String(other.name ?? "Resident"),
          kind,
          distance: round(Math.hypot(dx, dz)),
          bearingDegrees: round((Math.atan2(dx, dz) * 180) / Math.PI, 1),
        };
      })
      .sort((a, b) => a.distance - b.distance)
      .slice(0, this.limits.lookMaxPlayers);
    const landmarks = Object.values(this.landmarks)
      .map((landmark) => ({
        id: landmark.id,
        name: landmark.name,
        distance: round(Math.hypot(landmark.x - pos.x, landmark.z - pos.z)),
        bearingDegrees: round((Math.atan2(landmark.x - pos.x, landmark.z - pos.z) * 180) / Math.PI, 1),
      }))
      .filter((landmark) => landmark.distance <= this.limits.landmarkRadius)
      .sort((a, b) => a.distance - b.distance);
    return {
      self,
      nearbyPlayers: others,
      nearbyLandmarks: landmarks,
      weather: this.ops.getWeather?.() ?? null,
    };
  }

  #map() {
    const attractions = this.ops.attractions ?? ATTRACTIONS;
    const region = this.#region();
    const bounds = regionLimits(region, this.limits);
    return {
      region,
      bounds: { radius: bounds.radius, minY: bounds.minY, maxY: bounds.maxY },
      current: this.status().position,
      interactions:
        region === "surface"
          ? [{ target: "hatch", action: "enter", x: round(this.#hatch().x), z: round(this.#hatch().z) }]
          : [
              {
                target: "ladder",
                action: "leave",
                x: round(this.#ladder().x),
                z: round(this.#ladder().z),
              },
            ],
      landmarks: Object.values(this.landmarks).map((landmark) => ({
        id: landmark.id,
        name: landmark.name,
        x: landmark.x,
        z: landmark.z,
      })),
      attractions: attractions.map((attraction) => ({
        id: attraction.id,
        name: attraction.name,
        purpose: attraction.purpose,
        entrance: { x: attraction.entrance.x, z: attraction.entrance.z },
      })),
      patrolRoute: [...this.patrolRoute],
    };
  }

  #walkTo(input) {
    let target = null;
    let goal = null;
    const region = this.#region();
    if (typeof input.landmark === "string") {
      if (region !== "surface") return this.#fail("wrong_region", { region });
      const landmark = this.landmarks[input.landmark];
      if (!landmark) return this.#fail("unknown_landmark");
      target = { x: landmark.x, z: landmark.z };
      goal = { type: "landmark", landmark: landmark.id };
    } else if (Number.isFinite(input.x) && Number.isFinite(input.z)) {
      const bounds = regionLimits(region, this.limits);
      if (Math.hypot(input.x - bounds.origin.x, input.z - bounds.origin.z) > bounds.radius) {
        return this.#fail("out_of_bounds");
      }
      target = { x: input.x, z: input.z };
      goal = { type: "point", x: input.x, z: input.z };
    } else {
      return this.#fail("invalid_target");
    }
    if (this.paused) return this.#fail("agent_paused");
    this.emoteHold = 0;
    if (!this.#startPath(goal, target)) return this.#fail(this.lastError || "no_path");
    return {
      ok: true,
      target: {
        ...(goal.landmark ? { landmark: goal.landmark } : {}),
        x: target.x,
        z: target.z,
      },
      points: this.path.length,
      distance: round(
        this.path.slice(1).reduce(
          (total, point, index) =>
            total +
            Math.hypot(point.x - this.path[index].x, point.z - this.path[index].z),
          0,
        ),
      ),
    };
  }

  #say(input) {
    if (!this.sayEnabled) return this.#fail("say_disabled");
    if (typeof input.text !== "string") return this.#fail("invalid_text");
    const text = input.text
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return this.#fail("invalid_text");
    if (text.length > this.limits.sayMaxChars) return this.#fail("text_too_long");
    const now = this.#now();
    this.sayTimes = this.sayTimes.filter((at) => now - at < 60_000);
    const last = this.sayTimes[this.sayTimes.length - 1];
    if (last !== undefined && now - last < this.limits.sayMinIntervalMs) {
      return this.#fail("rate_limited", {
        retryAfterMs: Math.ceil(this.limits.sayMinIntervalMs - (now - last)),
      });
    }
    if (this.sayTimes.length >= this.limits.sayPerMinute) {
      return this.#fail("rate_limited", {
        retryAfterMs: Math.ceil(60_000 - (now - this.sayTimes[0])),
      });
    }
    this.ops.say?.(text);
    this.sayTimes.push(now);
    return { ok: true, said: text, public: true };
  }

  /** Execute one scoped action from the operator/OpenClaw/MCP interface. */
  execute(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return this.#fail("invalid_request");
    }
    const action = input.action;
    if (typeof action !== "string" || !AGENT_ACTIONS.includes(action)) {
      return this.#fail("unknown_action");
    }
    if (!this.capabilities.has(action)) return this.#fail("capability_denied");
    if (this.paused && action !== "self" && action !== "stop") {
      return this.#fail("agent_paused");
    }
    switch (action) {
      case "self":
        return { ok: true, self: this.status() };
      case "look":
        return { ok: true, observation: this.#observe() };
      case "map":
        return { ok: true, map: this.#map() };
      case "walk_to":
        return this.#walkTo(input);
      case "stop":
        this.emoteHold = 0;
        this.#holdMovement();
        this.patrolEnabled = false;
        this.current = "idle";
        this.lastError = null;
        return { ok: true, stopped: true };
      case "wave":
        this.emoteHold = this.limits.emoteHoldMs / 1000;
        this.ops.wave?.();
        return { ok: true, emote: "wave" };
      case "say":
        return this.#say(input);
      case "jump":
        return this.#jump();
      case "interact":
        return this.#interact(input);
      default:
        return this.#fail("unknown_action");
    }
  }
}

export function createAgentController(options) {
  return new AgentController(options);
}
