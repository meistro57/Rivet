// filename: js/interior-core.js
// Reusable bounded interior rules (issue #57): room definitions, transforms,
// collision boxes, doors, interaction anchors, safe spawn recovery, inside/
// outside acoustic state and service-aware pathfinding. DOM-free so World,
// the renderer view, AI residents and Node tests share one description.

import { RECORD_SHOP } from "./record-shop.js";
import { INTERIOR_ACOUSTICS, interiorAcousticLevel } from "./spatial-audio.js";
import { THEATRE_INTERIOR } from "./theatre-core.js";
import { hiveVenueAnchorsForRoom } from "./hive-venues-core.js";
import { ARCADE_INTERIOR } from "./arcade-core.js";

const DOOR_X0 = 0.36;
const DOOR_X1 = 1.54;
const DOOR_X = (DOOR_X0 + DOOR_X1) / 2;
const DOOR_W = DOOR_X1 - DOOR_X0;
const HALF = RECORD_SHOP.width / 2;
const INNER = HALF - 0.2;
const ROOM_DEPTH = RECORD_SHOP.room.depth;
const CEILING = RECORD_SHOP.room.ceiling;
const LOFT_FLOOR = RECORD_SHOP.loft.floor;
const HEIGHT = RECORD_SHOP.height;

const box = (id, x0, x1, y0, y1, z0, z1, extra = {}) => Object.freeze({
  id,
  x0: Math.min(x0, x1), x1: Math.max(x0, x1),
  y0: Math.min(y0, y1), y1: Math.max(y0, y1),
  z0: Math.min(z0, z1), z1: Math.max(z0, z1),
  ...extra,
});

/** Grommet's Grooves: the existing shop shell, now walkable behind the front door. */
export const GROMMET_GROOVES_INTERIOR = Object.freeze({
  id: RECORD_SHOP.id,
  attractionId: RECORD_SHOP.id,
  name: "Grommet's Grooves",
  feature: "INTERIORS",
  kind: "shop",
  origin: Object.freeze({ x: -20.6, y: 0.15, z: -38.5, yaw: 0 }),
  floorY: 0.01,
  ceilingY: CEILING,
  halfWidth: HALF,
  roomDepth: ROOM_DEPTH,
  interiorBounds: Object.freeze({ x0: -4.2, x1: 4.2, z0: -6.4, z1: -0.15 }),
  walkBounds: Object.freeze({ x0: -4.05, x1: 4.05, z0: -6.45, z1: -0.18 }),
  centerLocal: Object.freeze({ x: 0, z: -3.1 }),
  exteriorSpawn: Object.freeze({ x: DOOR_X, z: 2.6, yaw: Math.PI }),
  interiorSpawn: Object.freeze({ x: DOOR_X, z: -1.75, yaw: Math.PI }),
  approach: Object.freeze({ x: DOOR_X, z: 1.45 }),
  insideNode: Object.freeze({ x: DOOR_X, z: -1.25 }),
  cullDistance: 30,
  warmDistance: 25,
  unloadDistance: 48,
  hours: Object.freeze({ openMinute: 8 * 60, closeMinute: 22 * 60, label: "Open daily 08:00–22:00" }),
  door: Object.freeze({
    x: DOOR_X,
    x0: DOOR_X0,
    x1: DOOR_X1,
    hingeX: DOOR_X0,
    width: DOOR_W,
    height: 2.38,
    openRadius: 2.2,
    interactRadius: 3.15,
    insideInteractRadius: 1.55,
    closeDelay: 0.9,
    openSeconds: 0.42,
    closeSeconds: 0.55,
    collider: box("door", DOOR_X0, DOOR_X1, 0.02, 2.4, -0.07, 0.07, { dynamic: "door" }),
  }),
  lights: Object.freeze([
    Object.freeze({ x: -1.75, y: 2.95, z: -2.2, color: 0xffb56b, intensity: 9, distance: 7.5 }),
    Object.freeze({ x: 1.8, y: 2.95, z: -4.7, color: 0xffc47c, intensity: 8, distance: 7 }),
  ]),
  colliders: Object.freeze([
    // Outer shell and the upper floor, in shop-local metres from the pavement.
    box("front-left", -HALF, DOOR_X0, 0, HEIGHT, -0.26, 0.02),
    box("front-right", DOOR_X1, HALF, 0, HEIGHT, -0.26, 0.02),
    box("front-lintel", DOOR_X0, DOOR_X1, 2.42, HEIGHT, -0.26, 0.02),
    box("side-left", -HALF, -INNER, 0, HEIGHT, -RECORD_SHOP.depth, 0),
    box("side-right", INNER, HALF, 0, HEIGHT, -RECORD_SHOP.depth, 0),
    box("back-solid", -INNER, INNER, 0, HEIGHT, -RECORD_SHOP.depth, -ROOM_DEPTH),
    box("upper-solid", -INNER, INNER, CEILING, HEIGHT, -ROOM_DEPTH - 0.1, 0, { ceiling: true }),
    box("floor", -INNER, INNER, -0.2, 0.01, -ROOM_DEPTH, 0),
    // Existing shop furniture (bins, counter, shelves, hi-fi, plant, window displays).
    box("bins-left-front", -3.85, -1.65, 0, 1.15, -3.15, -1.55),
    box("bins-left-back", -3.85, -1.65, 0, 1.15, -5.2, -3.6),
    box("bins-center", 0.04, 1.08, 0, 1.15, -4.86, -3.34),
    box("counter", 2.08, 4.12, 0, 1.2, -3.9, -3.1),
    box("shelves-left", -4.25, -0.55, 0, 2.45, -6.6, -6.2),
    box("shelves-right", 2.45, 4.25, 0, 2.45, -6.6, -6.2),
    box("hifi-left", -0.52, 0.02, 0, 1.35, -6.5, -6.0),
    box("hifi-right", 1.88, 2.42, 0, 1.35, -6.5, -6.0),
    box("plant", 1.55, 2.35, 0, 1.9, -5.8, -5.0),
    box("display-left", -4.2, 0.22, 0, 1.25, -1.0, -0.1),
    box("display-right", 1.68, 4.2, 0, 1.25, -1.0, -0.1),
    // Asset Foundry furniture and props placed inside the room.
    box("chair-a", 3.66, 4.34, 0, 0.95, -1.79, -1.11, { dynamic: "seat", seat: "window-chair" }),
    box("chair-b", 3.66, 4.34, 0, 0.95, -5.69, -5.01, { dynamic: "seat", seat: "counter-chair" }),
    box("crate", 0.37, 1.33, 0, 0.65, -6.17, -5.53),
    box("lantern-a", -0.95, -0.55, 0, 2.1, -1.45, -1.05),
    box("lantern-b", -4.15, -3.75, 0, 2.1, -5.9, -5.5),
  ]),
  seats: Object.freeze([
    Object.freeze({
      id: "window-chair", collider: "chair-a", label: "window chair",
      seat: Object.freeze({ x: 4.0, z: -1.45 }), stand: Object.freeze({ x: 3.12, z: -1.48 }),
      yaw: Math.atan2(1.5 - 4.0, -3.2 - -1.45), standYaw: Math.atan2(1.5 - 3.12, -3.2 - -1.48),
    }),
    Object.freeze({
      id: "counter-chair", collider: "chair-b", label: "counter chair",
      seat: Object.freeze({ x: 4.0, z: -5.35 }), stand: Object.freeze({ x: 3.2, z: -5.15 }),
      yaw: Math.atan2(1.5 - 4.0, -3.5 - -5.35), standYaw: Math.atan2(1.5 - 3.2, -3.5 - -5.15),
    }),
  ]),
  anchors: Object.freeze([
    Object.freeze({ id: "record-bins", kind: "browse", x: -1.2, z: -2.35, radius: 1.15, label: "browse the record bins", action: "browse" }),
    Object.freeze({ id: "front-bins", kind: "browse", x: 0.55, z: -2.85, radius: 1.1, label: "browse the new arrivals", action: "browse" }),
    Object.freeze({ id: "listening-counter", kind: "listen", x: 3.15, z: -2.65, radius: 1.15, label: "browse at the listening counter", action: "listen" }),
  ]),
  foundry: Object.freeze([
    Object.freeze({ assetId: "listening_chair", x: 4.0, z: -1.45, yaw: Math.atan2(1.5 - 4.0, -3.2 - -1.45), scale: 1 }),
    Object.freeze({ assetId: "listening_chair", x: 4.0, z: -5.35, yaw: Math.atan2(1.5 - 4.0, -3.5 - -5.35), scale: 1 }),
    Object.freeze({ assetId: "record_crate", x: 0.85, z: -5.85, yaw: 0.08, scale: 1 }),
    Object.freeze({ assetId: "foundry_lantern", x: -0.75, z: -1.25, yaw: 0, scale: 0.85 }),
    Object.freeze({ assetId: "foundry_lantern", x: -3.95, z: -5.7, yaw: 0, scale: 0.85 }),
  ]),
  agentLandmarks: Object.freeze([
    Object.freeze({ id: "grommet-grooves-listening-counter", name: "Grommet's Grooves listening counter", kind: "listen", x: 3.15, z: -2.65 }),
    Object.freeze({ id: "grommet-grooves-record-bins", name: "Grommet's Grooves record bins", kind: "browse", x: -1.2, z: -2.35 }),
    Object.freeze({ id: "grommet-grooves-window-chair", name: "Grommet's Grooves window chair", kind: "seat", x: 3.12, z: -1.48 }),
  ]),
});

export const INTERIOR_ROOMS = Object.freeze({
  [GROMMET_GROOVES_INTERIOR.id]: GROMMET_GROOVES_INTERIOR,
});

export const INTERIOR_ROOM_LIST = Object.freeze(Object.values(INTERIOR_ROOMS));

/** Extra venue-owned interaction anchors, added only when HIVE_VENUES is on. */
function withVenueAnchors(room) {
  const extra = hiveVenueAnchorsForRoom(room.id);
  if (!extra.length) return room;
  const anchors = Object.freeze([...room.anchors, ...extra]);
  return Object.freeze({ ...room, anchors });
}

/** Feature-gated room selection for the runtime. The Theatre and Hive venues need INTERIORS. */
export function interiorRoomsFor({ interiors = false, theatre = false, hiveVenues = false, arcade = false } = {}) {
  const rooms = [];
  if (interiors === true) rooms.push(hiveVenues === true ? withVenueAnchors(GROMMET_GROOVES_INTERIOR) : GROMMET_GROOVES_INTERIOR);
  if (interiors === true && theatre === true) rooms.push(THEATRE_INTERIOR);
  if (arcade === true) rooms.push(ARCADE_INTERIOR);
  return Object.freeze(rooms);
}

/** Known room definitions, including opt-in ones not installed by default. */
export const ALL_INTERIOR_ROOMS = Object.freeze({
  ...INTERIOR_ROOMS,
  [THEATRE_INTERIOR.id]: THEATRE_INTERIOR,
  [ARCADE_INTERIOR.id]: ARCADE_INTERIOR,
});

export { THEATRE_INTERIOR, ARCADE_INTERIOR };

export function localToWorld(room, local) {
  const { x: ox, y: oy, z: oz, yaw } = room.origin;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    x: ox + local.x * c + local.z * s,
    y: oy + (local.y ?? 0),
    z: oz - local.x * s + local.z * c,
  };
}

export function worldToLocal(room, point) {
  const { x: ox, y: oy, z: oz, yaw } = room.origin;
  const dx = point.x - ox;
  const dz = point.z - oz;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    x: c * dx - s * dz,
    y: (point.y ?? oy) - oy,
    z: s * dx + c * dz,
  };
}

export function roomWorldBox(room, b) {
  const oy = room.origin.y;
  if (!room.origin.yaw) {
    const p = localToWorld(room, { x: 0, z: 0 });
    return { x0: p.x + b.x0, x1: p.x + b.x1, y0: oy + b.y0, y1: oy + b.y1, z0: p.z + b.z0, z1: p.z + b.z1 };
  }
  const pts = [
    localToWorld(room, { x: b.x0, z: b.z0 }),
    localToWorld(room, { x: b.x1, z: b.z0 }),
    localToWorld(room, { x: b.x0, z: b.z1 }),
    localToWorld(room, { x: b.x1, z: b.z1 }),
  ];
  return {
    x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)),
    y0: oy + b.y0, y1: oy + b.y1,
    z0: Math.min(...pts.map((p) => p.z)), z1: Math.max(...pts.map((p) => p.z)),
  };
}

export function roomsList(rooms = INTERIOR_ROOMS) {
  if (Array.isArray(rooms)) return rooms;
  if (rooms?.id && rooms.origin) return [rooms];
  return Object.values(rooms ?? INTERIOR_ROOMS);
}

export function roomById(roomOrId) {
  return typeof roomOrId === "string" ? ALL_INTERIOR_ROOMS[roomOrId] ?? null : roomOrId ?? null;
}

/** Is this world-space point standing inside the room's playable floor volume? */
export function roomContains(room, point) {
  const local = worldToLocal(room, point);
  const b = room.interiorBounds;
  return local.x >= b.x0 && local.x <= b.x1 && local.z >= b.z0 && local.z <= b.z1 && local.y >= room.floorY - 0.6 && local.y <= room.ceilingY + 0.2;
}

export function roomAt(point, rooms = INTERIOR_ROOMS) {
  if (!point) return null;
  for (const room of roomsList(rooms)) if (roomContains(room, point)) return room;
  return null;
}

export function roomDistance(room, point) {
  if (!point) return Infinity;
  const center = localToWorld(room, room.centerLocal);
  return Math.hypot((point.x ?? 0) - center.x, (point.z ?? 0) - center.z);
}

export function doorWorld(room) {
  return localToWorld(room, { x: room.door.x, z: 0 });
}

export function isNearDoor(room, point) {
  if (!point) return false;
  const d = doorWorld(room);
  const py = Number.isFinite(point.y) ? point.y : d.y;
  return Math.abs(py - d.y) < 3.2 && Math.hypot(point.x - d.x, point.z - d.z) <= room.door.openRadius;
}

/** Room hours are public information; doors stay usable at all hours. */
export function roomHoursStatus(room, date = new Date()) {
  const minutes = date.getHours() * 60 + date.getMinutes();
  const open = minutes >= room.hours.openMinute && minutes < room.hours.closeMinute;
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return {
    open,
    hours: room.hours.label,
    text: open ? `Open now · ${room.hours.label}` : `Closed now · ${room.hours.label} (window displays and doorway status remain visible)`,
  };
}

/** Install a room's simplified collision proxies into Physics. Returns dynamic handles by collider id. */
export function installRoomPhysics(physics, room) {
  const handles = new Map();
  for (const b of room.colliders) {
    const w = roomWorldBox(room, b);
    if (b.dynamic) {
      const handle = physics.door(w.x0, w.x1, w.y0, w.y1, w.z0, w.z1, b.dynamic !== "door");
      handle.kind = b.dynamic;
      handles.set(b.id, handle);
    } else if (b.ceiling) physics.ceilingBox(w.x0, w.x1, w.y0, w.y1, w.z0, w.z1);
    else physics.box(w.x0, w.x1, w.y0, w.y1, w.z0, w.z1);
  }
  const dw = roomWorldBox(room, room.door.collider);
  const doorHandle = physics.door(dw.x0, dw.x1, dw.y0, dw.y1, dw.z0, dw.z1, true);
  doorHandle.kind = "door";
  handles.set("door", doorHandle);
  return handles;
}

// ---------- Doors and acoustic state ----------

export const DOOR_PASSABLE = 0.35;
const DOOR_DYNAMIC_KINDS = new Set(["door"]);
export { INTERIOR_ACOUSTICS, interiorAcousticLevel };

/** Is a listener's music inside the same room, or outside hearing it through the frontage? */
export function acousticForRoom(room, point) {
  return roomContains(room, point)
    ? { inside: true, roomId: room.id, label: "inside" }
    : { inside: false, roomId: room.id, label: "outside" };
}

export class InteriorState {
  constructor(rooms = INTERIOR_ROOMS) {
    this.rooms = roomsList(rooms);
    this.doors = new Map();
    for (const room of this.rooms) {
      this.doors.set(room.id, {
        roomId: room.id,
        open: false,
        progress: 0,
        passable: false,
        closeDelay: 0,
        hold: 0,
        occupants: 0,
      });
    }
  }

  door(roomId) {
    return this.doors.get(roomId) ?? null;
  }

  /** Occupancy is derived from shared player positions, so agents need no extra channel or authority. */
  update(dt, positions = []) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const list = Array.isArray(positions) ? positions.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.z)) : [];
    const changed = [];
    for (const room of this.rooms) {
      const door = this.doors.get(room.id);
      let occupants = 0;
      for (const pos of list) if (isNearDoor(room, pos)) occupants += 1;
      door.occupants = occupants;
      if (door.hold > 0) door.hold = Math.max(0, door.hold - step);
      if (occupants > 0 || door.hold > 0) {
        if (!door.open) {
          door.open = true;
          changed.push({ roomId: room.id, open: true });
        }
        door.closeDelay = 0;
      } else if (door.open) {
        door.closeDelay += step;
        if (door.closeDelay >= (room.door.closeDelay ?? 0.9)) {
          door.open = false;
          changed.push({ roomId: room.id, open: false });
          door.closeDelay = 0;
        }
      }
      const target = door.open ? 1 : 0;
      const rate = step / Math.max(0.05, door.open ? room.door.openSeconds : room.door.closeSeconds);
      door.progress = target > door.progress ? Math.min(1, door.progress + rate) : Math.max(0, door.progress - rate);
      door.passable = door.progress >= DOOR_PASSABLE;
    }
    return changed;
  }

  /** An explicit E/tap press holds the door open, for visitors who prefer not to rely on proximity. */
  pressDoor(roomId, seconds = 2.6) {
    const door = this.doors.get(roomId);
    if (!door) return false;
    door.hold = Math.max(door.hold, seconds);
    door.open = true;
    door.closeDelay = 0;
    return true;
  }

  roomAt(point) {
    return roomAt(point, this.rooms);
  }

  acoustic(point) {
    for (const room of this.rooms) if (roomContains(room, point)) return acousticForRoom(room, point);
    return { inside: false, roomId: null, label: "outside" };
  }
}

/** What E/tap or an authorized AI interaction would do from this world position. */
export function interiorInteraction(point, { rooms = INTERIOR_ROOMS, door = null, doorFor = null, seated = null } = {}) {
  if (!point) return null;
  if (seated) {
    const room = roomById(seated.roomId);
    if (room && roomContains(room, point)) {
      return { kind: "stand", roomId: room.id, seatId: seated.seatId, action: "stand", label: "stand up", prompt: "stand up", accessible: true };
    }
  }
  for (const room of roomsList(rooms)) {
    const local = worldToLocal(room, point);
    const inside = roomContains(room, point);
    const nearDoor = Math.abs(local.x - room.door.x) <= 1.7;
    const outsideApproach = local.z > -0.1 && local.z <= 3.4 && nearDoor;
    const insideDoor = inside && Math.hypot(local.x - room.door.x, local.z) <= (room.door.insideInteractRadius ?? 1.55);
    const doorState = doorFor ? doorFor(room.id) : door && door.roomId === room.id ? door : door ?? null;
    if (outsideApproach || insideDoor) {
      const open = doorState?.open === true;
      const noun = room.door?.noun ?? (room.kind === "theatre" ? "theatre" : "shop");
      return {
        kind: "door",
        roomId: room.id,
        action: "open",
        label: open ? `keep the ${noun} door open` : `open the ${noun} door`,
        prompt: open ? `step through the ${room.name} door` : `open the ${room.name} door`,
        accessible: true,
      };
    }
    if (!inside) continue;
    let best = null;
    let bestDistance = Infinity;
    for (const anchor of room.anchors) {
      const distance = Math.hypot(local.x - anchor.x, local.z - anchor.z);
      if (distance <= anchor.radius && distance < bestDistance) {
        best = {
          kind: anchor.kind,
          roomId: room.id,
          anchorId: anchor.id,
          station: anchor.station ?? null,
          tab: anchor.tab ?? null,
          venueId: anchor.venueId ?? null,
          operation: anchor.operation ?? null,
          action: anchor.action,
          label: anchor.label,
          prompt: anchor.prompt ?? anchor.label,
          accessible: true,
        };
        bestDistance = distance;
      }
    }
    for (const seat of room.seats) {
      const dSeat = Math.hypot(local.x - seat.seat.x, local.z - seat.seat.z);
      const dStand = Math.hypot(local.x - seat.stand.x, local.z - seat.stand.z);
      const distance = Math.min(dSeat, dStand);
      if (distance <= 0.85 && distance < bestDistance) {
        best = { kind: "seat", roomId: room.id, anchorId: seat.id, seatId: seat.id, action: "sit", label: `sit in the ${seat.label}`, prompt: `sit in the ${seat.label}`, accessible: true };
        bestDistance = distance;
      }
    }
    if (best) return best;
  }
  return null;
}

export function seatPose(room, seatId) {
  const seat = roomById(room)?.seats.find((s) => s.id === seatId);
  if (!seat) return null;
  const roomDef = roomById(room);
  const seatWorld = localToWorld(roomDef, { x: seat.seat.x, z: seat.seat.z });
  const standWorld = localToWorld(roomDef, { x: seat.stand.x, z: seat.stand.z });
  return {
    roomId: roomDef.id,
    seatId: seat.id,
    yaw: roomDef.origin.yaw + seat.yaw,
    standYaw: roomDef.origin.yaw + seat.standYaw,
    seatWorld: { x: seatWorld.x, y: roomDef.origin.y + roomDef.floorY, z: seatWorld.z },
    standWorld: { x: standWorld.x, y: roomDef.origin.y + roomDef.floorY, z: standWorld.z },
  };
}

// ---------- Safe spawn recovery ----------

export function isSpawnSafe(physics, x, y, z, room = null) {
  if (!physics || !Number.isFinite(x) || !Number.isFinite(z)) return false;
  const ground = physics.ground(x, z, y + 0.3);
  if (!Number.isFinite(ground) || Math.abs(ground - y) > 0.35) return false;
  const probe = { x, y: ground, z };
  if (physics.collide(probe, 0.34, 1.75, { ignoreDynamic: true })) return false;
  if (room && !roomContains(room, { x, y: ground, z })) return false;
  return true;
}

/**
 * Reconnect/refresh recovery: if the local save remembers being inside a
 * known room, return a collision-free interior spawn; if that is somehow
 * blocked, fall back to the room's pavement spawn, then let town spawn run.
 */
export function recoverInteriorSpawn(physics, saved, rooms = INTERIOR_ROOMS) {
  const available = roomsList(rooms);
  const room = saved?.roomId ? available.find((r) => r.id === saved.roomId) ?? null : null;
  if (!room) return null;
  const interior = localToWorld(room, room.interiorSpawn);
  const y = room.origin.y + room.floorY;
  if (isSpawnSafe(physics, interior.x, y, interior.z, room)) {
    return { x: interior.x, y, z: interior.z, yaw: room.origin.yaw + room.interiorSpawn.yaw, roomId: room.id, safe: "interior" };
  }
  const exterior = localToWorld(room, room.exteriorSpawn);
  const ey = physics.ground(exterior.x, exterior.z, room.origin.y + 0.4);
  if (Number.isFinite(ey) && isSpawnSafe(physics, exterior.x, ey, exterior.z)) {
    return { x: exterior.x, y: ey, z: exterior.z, yaw: room.origin.yaw + room.exteriorSpawn.yaw, roomId: null, safe: "exterior" };
  }
  return { x: null, y: null, z: null, yaw: 0, roomId: null, safe: "town" };
}

// ---------- Interior-aware pathfinding ----------

function localPointWalkable(physics, room, lx, lz, radius) {
  const b = room.walkBounds;
  if (lx < b.x0 || lx > b.x1 || lz < b.z0 || lz > b.z1) return null;
  const p = localToWorld(room, { x: lx, z: lz });
  const floorY = room.origin.y + room.floorY;
  let y;
  try {
    y = physics.ground(p.x, p.z, floorY + 0.25);
  } catch {
    return null;
  }
  if (!Number.isFinite(y) || Math.abs(y - floorY) > 0.35) return null;
  const probe = { x: p.x, y, z: p.z };
  if (physics.collide(probe, radius, 1.75, { ignoreDynamicKinds: DOOR_DYNAMIC_KINDS })) return null;
  return y;
}

/** Dense local A* inside one room, ignoring the dynamic door leaf (doors open on approach). */
export function localRoomPath(room, physics, fromLocal, toLocal, { radius = 0.42, step = 0.3 } = {}) {
  const bounds = room.walkBounds;
  const nx = Math.ceil((bounds.x1 - bounds.x0) / step) + 1;
  const nz = Math.ceil((bounds.z1 - bounds.z0) / step) + 1;
  const sample = (ix, iz) => ({ x: bounds.x0 + ix * step, z: bounds.z0 + iz * step });
  const toCell = (p) => ({
    ix: Math.max(0, Math.min(nx - 1, Math.round((p.x - bounds.x0) / step))),
    iz: Math.max(0, Math.min(nz - 1, Math.round((p.z - bounds.z0) / step))),
  });
  const free = new Map();
  const isFree = (ix, iz) => {
    const key = ix * 1000 + iz;
    if (free.has(key)) return free.get(key);
    const s = sample(ix, iz);
    const ok = localPointWalkable(physics, room, s.x, s.z, radius) !== null;
    free.set(key, ok);
    return ok;
  };
  const goal = toCell(toLocal);
  const start = toCell(fromLocal);
  // If the endpoint sits on furniture, slide the goal to the nearest free nearby cell.
  const nearestFree = (cell) => {
    for (let r = 0; r <= 6; r += 1) {
      for (let dz = -r; dz <= r; dz += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const ix = cell.ix + dx, iz = cell.iz + dz;
          if (ix >= 0 && ix < nx && iz >= 0 && iz < nz && isFree(ix, iz)) return { ix, iz };
        }
      }
    }
    return null;
  };
  const sCell = nearestFree(start);
  const gCell = nearestFree(goal);
  if (!sCell || !gCell) return null;
  const key = (c) => c.ix * 1000 + c.iz;
  const h = (c) => Math.hypot(c.ix - gCell.ix, c.iz - gCell.iz);
  const open = [{ ...sCell, g: 0, f: h(sCell) }];
  const gScore = new Map([[key(sCell), 0]]);
  const came = new Map();
  const closed = new Set();
  const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  let found = false;
  while (open.length) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[best].f) best = i;
    const cur = open.splice(best, 1)[0];
    const ck = key(cur);
    if (closed.has(ck)) continue;
    closed.add(ck);
    if (cur.ix === gCell.ix && cur.iz === gCell.iz) {
      found = true;
      break;
    }
    for (const [dx, dz, cost] of dirs) {
      const nx2 = cur.ix + dx, nz2 = cur.iz + dz;
      if (nx2 < 0 || nx2 >= nx || nz2 < 0 || nz2 >= nz || !isFree(nx2, nz2)) continue;
      const nk = nx2 * 1000 + nz2;
      if (closed.has(nk)) continue;
      const tentative = cur.g + cost;
      if (tentative < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, tentative);
        came.set(nk, ck);
        open.push({ ix: nx2, iz: nz2, g: tentative, f: tentative + h({ ix: nx2, iz: nz2 }) });
      }
    }
  }
  if (!found) return null;
  const cells = [];
  let k = key(gCell);
  const startKey = key(sCell);
  while (true) {
    const ix = Math.floor(k / 1000);
    const iz = k % 1000;
    cells.push(sample(ix, iz));
    if (k === startKey) break;
    k = came.get(k);
    if (k === undefined) return null;
  }
  cells.reverse();
  const local = [];
  const push = (p) => {
    const last = local[local.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.08) local.push(p);
  };
  push(fromLocal);
  for (const c of cells) push(c);
  push(toLocal);
  return local.map((p) => {
    const w = localToWorld(room, p);
    return { x: w.x, z: w.z };
  });
}

function doorInsideWorld(room) {
  return localToWorld(room, room.insideNode);
}
function approachWorld(room) {
  return localToWorld(room, room.approach);
}
function thresholdWorld(room) {
  return doorWorld(room);
}

function appendPoints(target, points) {
  for (const p of points) {
    const last = target[target.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.04) target.push({ x: p.x, z: p.z });
  }
}

function pathResult(points, extra = {}) {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  return { ok: true, region: "surface", points, length: Math.round(length * 100) / 100, ...extra };
}

/**
 * Plan a surface route that may enter or leave a bounded interior through its
 * real doorway. Outside legs use the caller's normal collision-aware planner.
 */
export function planInteriorPath(physics, from, to, rooms, baseFindPath, options = {}) {
  const list = roomsList(rooms);
  const fromRoom = roomAt(from, list);
  const toRoom = roomAt(to, list);
  if (!fromRoom && !toRoom) return null;
  const base = (a, b) => baseFindPath(physics, a, b, options);

  const insideLeg = (room, fromPoint, toPoint, fromLocal, toLocal) => {
    const points = [];
    if (fromLocal) appendPoints(points, [fromPoint]);
    else {
      appendPoints(points, [thresholdWorld(room), doorInsideWorld(room)]);
    }
    const local = localRoomPath(room, physics, fromLocal ?? { x: room.insideNode.x, z: room.insideNode.z }, toLocal, { radius: 0.42 });
    if (!local) return null;
    appendPoints(points, local);
    return points;
  };
  const exitLeg = (room, fromLocal) => {
    const local = localRoomPath(room, physics, fromLocal, { x: room.insideNode.x, z: room.insideNode.z }, { radius: 0.42 });
    if (!local) return null;
    const points = [];
    appendPoints(points, local);
    appendPoints(points, [thresholdWorld(room), approachWorld(room)]);
    return points;
  };
  const enterLeg = (room, toLocal) => {
    const local = localRoomPath(room, physics, { x: room.insideNode.x, z: room.insideNode.z }, toLocal, { radius: 0.42 });
    if (!local) return null;
    const points = [];
    appendPoints(points, [approachWorld(room), thresholdWorld(room), doorInsideWorld(room)]);
    appendPoints(points, local);
    return points;
  };

  if (fromRoom && toRoom && fromRoom.id === toRoom.id) {
    const local = localRoomPath(fromRoom, physics, worldToLocal(fromRoom, from), worldToLocal(fromRoom, to), { radius: 0.42 });
    if (!local) return { ok: false, error: "no_path" };
    return { ...pathResult(local), roomId: fromRoom.id };
  }

  const points = [];
  let cursor = { x: from.x, z: from.z };
  if (fromRoom) {
    const exit = exitLeg(fromRoom, worldToLocal(fromRoom, from));
    if (!exit) return { ok: false, error: "no_path" };
    appendPoints(points, exit);
    cursor = exit[exit.length - 1];
  }
  if (toRoom) {
    const approach = approachWorld(toRoom);
    const leg = base(cursor, approach);
    if (!leg.ok) return leg;
    appendPoints(points, leg.points ?? []);
    const enter = enterLeg(toRoom, worldToLocal(toRoom, to));
    if (!enter) return { ok: false, error: "no_path" };
    appendPoints(points, enter);
    return { ...pathResult(points), roomId: toRoom.id };
  }
  const leg = base(cursor, to);
  if (!leg.ok) return leg;
  appendPoints(points, leg.points ?? []);
  return { ...pathResult(points), roomId: fromRoom?.id ?? null };
}

/** Landmarks that live inside rooms, for authorized AI residents using the normal walk_to action. */
export function interiorAgentLandmarks(rooms = INTERIOR_ROOMS) {
  const out = {};
  for (const room of roomsList(rooms)) {
    for (const lm of room.agentLandmarks ?? []) {
      const p = localToWorld(room, { x: lm.x, z: lm.z });
      out[lm.id] = Object.freeze({
        id: lm.id,
        name: lm.name,
        x: Math.round(p.x * 100) / 100,
        z: Math.round(p.z * 100) / 100,
        y: Math.round((room.origin.y + room.floorY) * 100) / 100,
        roomId: room.id,
        kind: lm.kind,
      });
    }
  }
  return out;
}

/** Interior interaction target for an AI resident, expressed with the same scoped shape as the hatch/ladder. */
export function agentInteriorTarget(point, rooms = INTERIOR_ROOMS, { door = null, doorFor = null, seated = null } = {}) {
  const action = interiorInteraction(point, { rooms, door, doorFor, seated });
  if (!action) return null;
  return { ...action, target: action.kind };
}
