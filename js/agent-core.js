// filename: js/agent-core.js
// Bounded action surface and deterministic navigation for verified AI
// residents. No DOM or rendering imports: the real Player and Physics code can
// be driven from tests, while movement and animation run locally each frame
// without waiting for an LLM.

import { ATTRACTIONS } from "./attractions.js";

export const AGENT_ACTIONS = Object.freeze(["look", "self", "map", "walk_to", "stop", "wave", "say"]);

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
  stuckSeconds: 2.5,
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

function walkableAt(physics, x, z, limits = AGENT_LIMITS) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  if (Math.hypot(x, z) > limits.walkRadius) return null;
  let y;
  try {
    y = physics.ground(x, z, 0.25);
  } catch {
    return null;
  }
  if (!Number.isFinite(y) || y < -0.5 || y > 2.5) return null;
  const probe = { x, y, z };
  let hit = true;
  try {
    hit = physics.collide(probe, limits.bodyRadius, limits.bodyHeight);
  } catch {
    return null;
  }
  return hit ? null : y;
}

function cellPoint(cell) {
  return { x: cell.cx * AGENT_LIMITS.gridCell, z: cell.cz * AGENT_LIMITS.gridCell };
}

function pointToCell(x, z) {
  const cell = AGENT_LIMITS.gridCell;
  return { cx: Math.round(x / cell), cz: Math.round(z / cell) };
}

function snapFreeCell(physics, start, limits, isFree) {
  const max = Math.ceil(limits.walkRadius / AGENT_LIMITS.gridCell) + limits.gridPaddingCells;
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
        const p = cellPoint({ cx, cz });
        const distance = Math.hypot(p.x - start.cx * limits.gridCell, p.z - start.cz * limits.gridCell);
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
  if (Math.hypot(to.x, to.z) > limits.walkRadius) return { ok: false, error: "out_of_bounds" };
  if (!Number.isFinite(from.x) || !Number.isFinite(from.z)) return { ok: false, error: "invalid_position" };

  const freeCache = new Map();
  const isFree = (cx, cz) => {
    const key = keyOf(cx, cz);
    if (freeCache.has(key)) return freeCache.get(key);
    const p = cellPoint({ cx, cz });
    const free = walkableAt(physics, p.x, p.z, limits) !== null;
    freeCache.set(key, free);
    return free;
  };
  const maxCell = Math.ceil(limits.walkRadius / limits.gridCell) + limits.gridPaddingCells;
  const inside = (cx, cz) => Math.abs(cx) <= maxCell && Math.abs(cz) <= maxCell;
  const free = (cx, cz) => inside(cx, cz) && isFree(cx, cz);

  const startCell = snapFreeCell(physics, pointToCell(from.x, from.z), limits, isFree);
  const goalCell = snapFreeCell(physics, pointToCell(to.x, to.z), limits, isFree);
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
  const startFree = walkableAt(physics, from.x, from.z, limits) !== null;
  pushPoint(startFree ? { x: from.x, z: from.z } : cellPoint(startCell));
  for (const cell of cells) pushPoint(cellPoint(cell));
  const goalFree = walkableAt(physics, to.x, to.z, limits) !== null;
  const last = points[points.length - 1];
  if (goalFree && last && segmentWalkable(physics, last, to, limits)) {
    pushPoint({ x: to.x, z: to.z });
  } else if (last && Math.hypot(last.x - to.x, last.z - to.z) <= 0.05) {
    // Already standing on the snapped target cell.
  } else if (goalFree && !last) {
    pushPoint({ x: to.x, z: to.z });
  }
  const smoothed = smoothPath(physics, points, limits);
  let length = 0;
  for (let i = 1; i < smoothed.length; i += 1) {
    length += Math.hypot(smoothed[i].x - smoothed[i - 1].x, smoothed[i].z - smoothed[i - 1].z);
  }
  return {
    ok: true,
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

  #startPath(goal, target) {
    const result = findPath(this.ops.physics, this.#position(), target, this.limits);
    if (!result.ok) {
      this.lastError = result.error;
      return false;
    }
    this.path = result.points;
    this.pathIndex = 0;
    this.goal = goal;
    this.current = goal?.type === "patrol" ? "patrol" : "walk_to";
    this.stuckAt = null;
    this.stuckTime = 0;
    this.stuckRepaths = 0;
    this.lastError = null;
    return true;
  }

  #nextPatrol() {
    if (!this.patrolEnabled || !this.capabilities.has("walk_to") || this.patrolRoute.length === 0) {
      return false;
    }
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
    this.path = null;
    this.pathIndex = 0;
    this.goal = null;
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
    this.stuckAt = null;
    this.stuckTime = 0;
    this.stuckRepaths = 0;
  }

  /** Called once per animation frame before Player.update; returns move input. */
  tick(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return ZERO_INPUT;
    if (this.emoteHold > 0) {
      this.emoteHold = Math.max(0, this.emoteHold - dt);
      return ZERO_INPUT;
    }
    if (this.paused) return ZERO_INPUT;
    if (!this.path && this.patrolEnabled) this.#nextPatrol();
    if (!this.path) return ZERO_INPUT;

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
      if (this.stuckAt && Math.hypot(pos.x - this.stuckAt.x, pos.z - this.stuckAt.z) > 0.35) {
        this.stuckAt = { x: pos.x, z: pos.z };
        this.stuckTime = 0;
      } else if (!this.stuckAt) {
        this.stuckAt = { x: pos.x, z: pos.z };
      } else {
        this.stuckTime += dt;
      }
      if (this.stuckTime >= this.limits.stuckSeconds) {
        this.stuckTime = 0;
        const goal = this.goal;
        const target = { x: this.path[this.path.length - 1].x, z: this.path[this.path.length - 1].z };
        if (goal && this.stuckRepaths < 2) {
          this.stuckRepaths += 1;
          this.#startPath(goal, target);
          return ZERO_INPUT;
        }
        this.#holdMovement();
        this.patrolEnabled = false;
        this.current = "stuck";
        this.lastError = "stuck";
        return ZERO_INPUT;
      }
      this.ops.player.cam.yaw = Math.atan2(dx, dz);
      this.current = this.goal?.type === "patrol" ? "patrol" : "walk_to";
      return { x: 0, y: 1, run: false, jump: false };
    }
    if (this.path) this.#arrive();
    return ZERO_INPUT;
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
      yaw: round(Number.isFinite(player.yaw) ? player.yaw : 0, 3),
      speed: round(Number.isFinite(player.speed) ? player.speed : 0),
      grounded: player.grounded !== false,
      moving: Boolean(this.path) && !this.paused,
      paused: this.paused,
      state: this.current,
      lastError: this.lastError,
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
    return {
      bounds: { radius: this.limits.walkRadius },
      current: this.status().position,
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
    if (typeof input.landmark === "string") {
      const landmark = this.landmarks[input.landmark];
      if (!landmark) return this.#fail("unknown_landmark");
      target = { x: landmark.x, z: landmark.z };
      goal = { type: "landmark", landmark: landmark.id };
    } else if (Number.isFinite(input.x) && Number.isFinite(input.z)) {
      if (Math.hypot(input.x, input.z) > this.limits.walkRadius) {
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
      default:
        return this.#fail("unknown_action");
    }
  }
}

export function createAgentController(options) {
  return new AgentController(options);
}
