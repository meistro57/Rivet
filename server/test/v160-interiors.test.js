// filename: server/test/v160-interiors.test.js
// Walkable interiors (issue #57): reusable room definitions, real collision,
// synchronized doors, Grommet's Grooves browsing/listening/seating, inside vs
// outside audio, lazy Foundry props, culling, spawn recovery and AI access.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as T from "../../vendor/three.js";
import { Physics } from "../../js/physics.js";
import { featureEnabled } from "../../js/environment.js";
import { getAttraction } from "../../js/attractions.js";
import { RECORD_SHOP } from "../../js/record-shop.js";
import {
  GROMMET_GROOVES_INTERIOR as ROOM,
  INTERIOR_ACOUSTICS,
  INTERIOR_ROOMS,
  InteriorState,
  acousticForRoom,
  agentInteriorTarget,
  doorWorld,
  installRoomPhysics,
  interiorAcousticLevel,
  interiorAgentLandmarks,
  interiorInteraction,
  isSpawnSafe,
  localToWorld,
  planInteriorPath,
  recoverInteriorSpawn,
  roomAt,
  roomContains,
  roomHoursStatus,
  seatPose,
  worldToLocal,
} from "../../js/interior-core.js";
import { createInteriorSystem } from "../../js/interior-view.js";
import {
  INTERIOR_ACOUSTICS as AUDIO_ACOUSTICS,
  SpatialStorefrontAudio,
  distanceGain,
  interiorAcousticLevel as audioAcousticLevel,
  targetGain,
} from "../../js/spatial-audio.js";
import { StorefrontMusic, fixtureCatalog } from "../../js/storefront-music.js";
import { AgentController, AGENT_LANDMARKS, findPath } from "../../js/agent-core.js";
import { Player } from "../../js/player.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
globalThis.document ??= {
  createElement: () => {
    const context = new Proxy({}, {
      get: (_t, k) =>
        k === "measureText"
          ? (text) => ({ width: String(text).length * 10 })
          : k === "createRadialGradient"
            ? () => ({ addColorStop() {} })
            : () => {},
      set: () => true,
    });
    return { width: 0, height: 0, getContext: () => context };
  },
};
const { World, terrain } = await import("../../js/world.js");
const { foundryVenue } = await import("../../js/foundry-core.js");
const { trailVenue } = await import("../../js/whispering-trail.js");

const NO_TRAIN = { cars: [], carAt: () => -1, toLocal: () => ({ x: 0, z: 0 }), toWorld: () => ({ x: 0, z: 0 }) };
const localFetch = async (url) => {
  const pathname = new URL(url).pathname.replace(/^\/+/, "");
  if (pathname.includes("..")) throw new Error("bad path");
  const bytes = readFileSync(resolve(ROOT, pathname));
  return {
    ok: true,
    status: 200,
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    async json() { return JSON.parse(bytes.toString("utf8")); },
  };
};
const interiorWorld = (extra = {}) => new World(new T.Scene(), { touch: true, month: 6, interiors: true, ...extra });
const walkable = (physics, point, radius = 0.34) => {
  const y = physics.ground(point.x, point.z, 0.5);
  if (!Number.isFinite(y)) return false;
  const probe = { x: point.x, y, z: point.z };
  return !physics.collide(probe, radius, 1.75, { ignoreDynamic: true });
};

/** Walk a real Player along a route, driving the automatic door from occupancy. */
function walkRoute(player, physics, route, state, room, handle, limit = 2400) {
  let index = 0;
  for (let step = 0; step < limit && index < route.length; step++) {
    const target = route[index];
    const dx = target.x - player.pos.x;
    const dz = target.z - player.pos.z;
    if (Math.hypot(dx, dz) < 0.2) {
      index += 1;
      continue;
    }
    player.cam.yaw = Math.atan2(dx, dz);
    state.update(1 / 60, [player.pos]);
    handle.enabled = !state.door(room.id).passable;
    player.update(1 / 60, { x: 0, y: 1, run: false, jump: false });
    if (!roomContains(room, player.pos)) {
      // Only the doorway is allowed to lead outside.
      const l = worldToLocal(room, player.pos);
      assert.ok(l.z > -3 && Math.abs(l.x - room.door.x) < 2.2, `left the room through a wall at ${player.pos.x},${player.pos.z}`);
    }
  }
  assert.ok(index >= route.length, `stuck near ${JSON.stringify(player.pos)} heading for ${JSON.stringify(route[index])}`);
}

// ---------- Room definitions, gating and generic reuse ----------

test("interiors are opt-in and reuse a bounded room definition without changing the town", () => {
  assert.equal(featureEnabled({ FEATURES: {} }, "INTERIORS"), false);
  assert.equal(featureEnabled({ FEATURES: { INTERIORS: true } }, "INTERIORS"), true);
  const plain = new World(new T.Scene(), { touch: true, month: 6 });
  const a = interiorWorld();
  const b = interiorWorld();
  const attraction = getAttraction("grommet-grooves");
  assert.equal(attraction.entrance.x, -20.6);
  assert.ok(Math.abs(ROOM.origin.z - -38.5) < 1e-9);
  assert.equal(ROOM.feature, "INTERIORS");
  for (const [x, z] of [[0, 0], [45.5, 45.5], [-45, 45], [-81.2, 81.2], [-78.6, -78.6], [108.2, -7.2], [77, 77]]) {
    assert.ok(Math.abs(a.physics.terrain(x, z) - plain.physics.terrain(x, z)) < 1e-9);
  }
  assert.equal(a.rivets.length, plain.rivets.length);
  assert.equal(a.pitch.x, plain.pitch.x);
  assert.equal(a.pitch.z, plain.pitch.z);
  assert.ok(a.dry.containsPoint(new T.Vector3(-20.6, 1.5, -42)));
  assert.equal(a.dry.containsPoint(new T.Vector3(-20.6, 1.5, -38)), false);
  const shape = (w) => w.scene.children.filter((o) => o.isMesh).map((o) => [o.geometry.attributes.position.count, [...o.geometry.attributes.position.array.slice(0, 45)]]);
  assert.deepEqual(shape(a), shape(b), "the interior town is deterministic");
  assert.equal(plain.physics.solidAt(-19.65, 1.2, -40), true, "feature off keeps the old solid box");
  assert.equal(a.physics.solidAt(-19.65, 1.2, -40), false, "feature on makes the shop floor walkable");
  assert.equal(a.physics.solidAt(-19.65, 1.2, -38.5), true, "the closed front door is solid");
});

test("the room system is reusable for another bounded interior with its own door and anchor", () => {
  const custom = {
    id: "test-kiosk",
    name: "Test Kiosk",
    origin: { x: 60, y: 0.1, z: 60, yaw: 0 },
    floorY: 0,
    ceilingY: 3,
    interiorBounds: { x0: -2, x1: 2, z0: -3, z1: -0.2 },
    door: { x: 0, x0: -0.6, x1: 0.6, hingeX: -0.6, width: 1.2, height: 2.2, openRadius: 2, closeDelay: 0.5, openSeconds: 0.2, closeSeconds: 0.2, collider: { id: "door", x0: -0.6, x1: 0.6, y0: 0, y1: 2.2, z0: -0.05, z1: 0.05, dynamic: "door" } },
    colliders: [
      { id: "floor", x0: -2, x1: 2, y0: -0.2, y1: 0, z0: -3, z1: 0 },
      { id: "front-l", x0: -2, x1: -0.6, y0: 0, y1: 3, z0: -0.1, z1: 0.1 },
      { id: "front-r", x0: 0.6, x1: 2, y0: 0, y1: 3, z0: -0.1, z1: 0.1 },
      { id: "side-l", x0: -2.1, x1: -2, y0: 0, y1: 3, z0: -3, z1: 0 },
      { id: "side-r", x0: 2, x1: 2.1, y0: 0, y1: 3, z0: -3, z1: 0 },
      { id: "back", x0: -2, x1: 2, y0: 0, y1: 3, z0: -3.1, z1: -3 },
    ],
    seats: [],
    anchors: [{ id: "window", kind: "browse", x: 0, z: -2, radius: 1, label: "read the kiosk", action: "browse" }],
  };
  const physics = new Physics(() => 0);
  const handles = installRoomPhysics(physics, custom);
  assert.ok(handles.get("door").enabled);
  const state = new InteriorState([custom]);
  assert.equal(state.update(0.1, [{ x: 60, z: 61 }])[0].open, true);
  for (let i = 0; i < 20; i++) state.update(0.1, [{ x: 60, z: 61 }]);
  assert.equal(state.door(custom.id).passable, true);
  handles.get("door").enabled = !state.door(custom.id).passable;
  assert.equal(physics.solidAt(60, 1.2, 60), false);
  const action = interiorInteraction({ x: 60, y: 0.1, z: 58 }, { rooms: [custom], doorFor: (id) => state.door(id) });
  assert.equal(action.kind, "browse");
  assert.equal(action.roomId, custom.id);
  assert.equal(roomAt({ x: 60, y: 0.1, z: 58 }, [custom]).id, custom.id);
  for (let i = 0; i < 40; i++) state.update(0.1, []);
  assert.equal(state.door(custom.id).open, false);
});

test("interaction anchors cover the door, record browsing, listening counter, seating and hours", () => {
  const closed = { open: false, progress: 0 };
  const outside = localToWorld(ROOM, { x: ROOM.door.x, z: 2.2 });
  const door = interiorInteraction(outside, { rooms: ROOM, doorFor: () => closed });
  assert.equal(door.kind, "door");
  assert.equal(door.action, "open");
  assert.equal(door.accessible, true);
  assert.match(door.prompt, /door/);
  const open = { open: true, progress: 1 };
  assert.match(interiorInteraction(outside, { rooms: ROOM, doorFor: () => open }).prompt, /step through/);
  for (const anchor of ROOM.anchors) {
    const p = localToWorld(ROOM, anchor);
    const found = interiorInteraction(p, { rooms: ROOM, doorFor: () => open });
    assert.equal(found.kind, anchor.kind, anchor.id);
    assert.equal(found.anchorId, anchor.id);
    assert.equal(found.accessible, true);
    assert.match(found.prompt, /browse/);
  }
  for (const seat of ROOM.seats) {
    const p = localToWorld(ROOM, seat.stand);
    const found = interiorInteraction(p, { rooms: ROOM, doorFor: () => open });
    assert.equal(found.kind, "seat");
    assert.equal(found.seatId, seat.id);
    assert.match(found.prompt, /sit in the/);
    const sitting = interiorInteraction(localToWorld(ROOM, seat.seat), { rooms: ROOM, doorFor: () => open, seated: { roomId: ROOM.id, seatId: seat.id } });
    assert.equal(sitting.kind, "stand");
    assert.equal(sitting.action, "stand");
  }
  const noon = roomHoursStatus(ROOM, new Date(2026, 0, 1, 12, 0));
  assert.equal(noon.open, true);
  assert.match(noon.text, /Open now/);
  assert.match(noon.text, /08:00–22:00/);
  const night = roomHoursStatus(ROOM, new Date(2026, 0, 1, 23, 30));
  assert.equal(night.open, false);
  assert.match(night.text, /Closed now/);
});

// ---------- Real collision and walking ----------

test("the shell has real floor, walls, ceiling, furniture and roof collision without leaks", () => {
  const world = interiorWorld();
  const p = world.physics;
  const spawn = localToWorld(ROOM, ROOM.interiorSpawn);
  assert.ok(Math.abs(p.ground(spawn.x, spawn.z, 0.5) - (ROOM.origin.y + ROOM.floorY)) < 1e-9);
  assert.ok(Math.abs(p.ceiling(spawn.x, spawn.z, 0.16 + 1.75) - (ROOM.origin.y + ROOM.ceilingY)) < 0.05);
  const at = (x, z, y = 1.2) => { const w = localToWorld(ROOM, { x, z }); return p.solidAt(w.x, ROOM.origin.y + y, w.z); };
  for (const [x, z] of [[-4.5, -2], [4.5, -2], [0, -6.7], [-2, -0.1], [2.8, -0.1]]) assert.equal(at(x, z), true, `shell solid at ${x},${z}`);
  for (const [x, z] of [[-2.75, -2.35], [-2.75, -4.4], [0.55, -4.1], [3.1, -3.5], [1.95, -5.4], [-1.2, -6.4], [4.0, -5.35], [0.85, -5.85]]) {
    assert.equal(at(x, z, 0.5), true, `furniture solid at ${x},${z}`);
  }
  assert.equal(p.solidAt(doorWorld(ROOM).x, 1.3, doorWorld(ROOM).z), true, "closed door blocks");
  assert.ok(Math.abs(p.ground(getAttraction("grommet-grooves").front.x, -44, 30) - 7.29) < 1e-9, "roof height preserved");
  // Push at the walls from inside with the door left closed.
  const player = new Player(p, NO_TRAIN);
  player.teleport(spawn.x, ROOM.origin.y + ROOM.floorY, spawn.z);
  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 80; i++) {
    player.cam.yaw = rand() * Math.PI * 2;
    for (let f = 0; f < 40; f++) {
      player.update(1 / 60, { x: 0, y: 1, run: true, jump: rand() < 0.08 });
      assert.ok(roomContains(ROOM, player.pos), `escaped interior at ${player.pos.x},${player.pos.z}`);
      assert.ok(player.pos.y < ROOM.origin.y + ROOM.ceilingY, "never leaves through the ceiling");
    }
  }
});

test("a human walks through the real door to every anchor, sits and stands, then walks out", () => {
  const world = interiorWorld();
  const state = new InteriorState();
  const handles = world.interiorPhysics.get(ROOM.id);
  const door = handles.get("door");
  const player = new Player(world.physics, NO_TRAIN);
  const ext = localToWorld(ROOM, ROOM.exteriorSpawn);
  player.teleport(ext.x, world.physics.ground(ext.x, ext.z, 0.4), ext.z, ROOM.exteriorSpawn.yaw);
  const router = (to) => {
    const route = planInteriorPath(world.physics, player.pos, to, [ROOM], (p, f, t) => findPath(p, f, t), {});
    assert.equal(route.ok, true, `no route to ${JSON.stringify(to)}`);
    return route.points;
  };
  // Enter and visit every browsing/listening anchor.
  for (const anchor of ROOM.anchors) {
    const target = localToWorld(ROOM, anchor);
    walkRoute(player, world.physics, router(target), state, ROOM, door);
    assert.equal(roomContains(ROOM, player.pos), true, `inside at ${anchor.id}`);
    const action = interiorInteraction(player.pos, { rooms: ROOM, doorFor: (id) => state.door(id) });
    assert.equal(action.kind, anchor.kind);
  }
  // Sit on each chair using its real pose, then stand at its clear spot.
  for (const seat of ROOM.seats) {
    const stand = localToWorld(ROOM, seat.stand);
    walkRoute(player, world.physics, router(stand), state, ROOM, door);
    const pose = seatPose(ROOM, seat.id);
    assert.equal(walkable(world.physics, pose.standWorld), true);
    const chairHandle = handles.get(seat.collider);
    assert.equal(chairHandle.enabled, true);
    chairHandle.enabled = false;
    player.sitAt(pose.seatWorld.x, pose.seatWorld.y, pose.seatWorld.z, pose.yaw);
    assert.equal(player.seated, true);
    const before = { ...player.pos };
    player.update(1 / 60, { x: 0, y: 1, run: true, jump: true });
    assert.ok(Math.hypot(player.pos.x - before.x, player.pos.z - before.z) < 0.08, "seated player stays put");
    player.standAt(pose.standWorld.x, pose.standWorld.y, pose.standWorld.z, pose.standYaw);
    chairHandle.enabled = true;
    assert.equal(player.seated, false);
    assert.equal(walkable(world.physics, player.pos), true);
  }
  // Walk back out through the doorway.
  const back = localToWorld(ROOM, ROOM.exteriorSpawn);
  walkRoute(player, world.physics, router(back), state, ROOM, door);
  assert.equal(roomContains(ROOM, player.pos), false);
  assert.equal(roomAt(player.pos), null);
  for (let i = 0; i < 120; i++) {
    state.update(1 / 60, []);
    door.enabled = !state.door(ROOM.id).passable;
  }
  assert.equal(state.door(ROOM.id).open, false);
  assert.equal(door.enabled, true, "closed door is solid again");
});

// ---------- Door sync and audio ----------

test("door occupancy synchronizes between clients and AI residents without a new channel or authority", () => {
  const a = new InteriorState();
  const b = new InteriorState();
  const doorSpot = doorWorld(ROOM);
  const human = { x: doorSpot.x + 1.2, y: 0.15, z: doorSpot.z + 1.1 };
  for (let i = 0; i < 10; i++) {
    // Both clients see the same shared position list (local + remote state).
    const positions = [human];
    a.update(1 / 60, positions);
    b.update(1 / 60, positions);
  }
  assert.equal(a.door(ROOM.id).open, true);
  assert.equal(b.door(ROOM.id).open, true);
  assert.equal(a.door(ROOM.id).passable, true);
  assert.equal(b.door(ROOM.id).passable, true);
  let closedAt = -1;
  for (let i = 0; i < 180; i++) {
    a.update(1 / 60, []);
    b.update(1 / 60, []);
    if (closedAt < 0 && !a.door(ROOM.id).open) closedAt = i;
  }
  assert.ok(closedAt >= 0 && closedAt < 120, "closes shortly after everyone leaves");
  assert.equal(a.door(ROOM.id).open, false);
  assert.equal(b.door(ROOM.id).open, false);
  // Explicit E/tap press holds it open even without someone standing close.
  assert.equal(a.pressDoor(ROOM.id, 1.5), true);
  for (let i = 0; i < 30; i++) a.update(1 / 60, []);
  assert.equal(a.door(ROOM.id).open, true);
  // An agent position is just another verified state position, not extra authority.
  const agentState = new InteriorState();
  agentState.update(1 / 60, [human]);
  assert.equal(agentState.door(ROOM.id).open, true);
});

function fakeAudioEnvironment() {
  const param = (initial = 0) => ({
    value: initial,
    setTargetAtTime(value) { this.value = value; },
  });
  const ctx = {
    currentTime: 0,
    destination: {},
    state: "running",
    listener: {
      positionX: param(), positionY: param(), positionZ: param(),
      forwardX: param(), forwardY: param(), forwardZ: param(),
      upX: param(), upY: param(), upZ: param(),
    },
    createGain() { return { gain: param(0), connect() {}, disconnect() {} }; },
    createPanner() {
      return { panningModel: "", distanceModel: "", refDistance: 0, maxDistance: 0, rolloffFactor: 0, positionX: param(), positionY: param(), positionZ: param(), connect() {}, disconnect() {} };
    },
    createBiquadFilter() {
      return { type: "", frequency: param(1000), Q: param(0), connect() {}, disconnect() {} };
    },
    createMediaElementSource(audio) { return { audio, connect() {}, disconnect() {} }; },
  };
  return { ctx };
}

test("spatial storefront audio opens up inside the shop and fades/muffles outside, with consent respected", async () => {
  assert.equal(INTERIOR_ACOUSTICS, AUDIO_ACOUSTICS);
  const inside = interiorAcousticLevel({ distance: 60, volume: 0.6, consent: true, inside: true });
  assert.equal(inside.gain, 0.6);
  assert.equal(inside.lowpassHz, AUDIO_ACOUSTICS.insideLowpassHz);
  assert.equal(inside.inside, true);
  const outside = interiorAcousticLevel({ distance: 40, volume: 0.6, consent: true, inside: false });
  assert.equal(outside.gain, 0);
  assert.equal(outside.lowpassHz, AUDIO_ACOUSTICS.outsideLowpassHz);
  assert.ok(AUDIO_ACOUSTICS.insideLowpassHz > AUDIO_ACOUSTICS.outsideLowpassHz);
  assert.equal(interiorAcousticLevel({ volume: 0.6, consent: false, inside: true }).gain, 0);
  assert.equal(interiorAcousticLevel({ volume: 0.6, consent: true, muted: true, inside: true }).gain, 0);
  const nearOutside = interiorAcousticLevel({ distance: 2, volume: 0.6, consent: true, inside: false });
  assert.equal(nearOutside.gain, targetGain({ distance: 2, volume: 0.6, consent: true }));
  assert.equal(acousticForRoom(ROOM, localToWorld(ROOM, ROOM.interiorSpawn)).inside, true);
  assert.equal(acousticForRoom(ROOM, localToWorld(ROOM, ROOM.exteriorSpawn)).inside, false);

  const { ctx } = fakeAudioEnvironment();
  const audio = new SpatialStorefrontAudio({
    position: doorWorld(ROOM),
    allowedOrigins: new Set(),
    contextFactory: () => ctx,
    unlock: async () => true,
    volume: 0.5,
    consent: true,
  });
  assert.equal(await audio.unlockContext(), true);
  await audio.load({ track: { id: "fixture-silent", title: "Fixture", artist: "Rivet", silent: true }, playing: true, consent: true });
  assert.equal(audio.update({ distance: 18, volume: 0.5, consent: true, muted: false, inside: false }), 0.5 * distanceGain(18));
  assert.equal(audio.lastInside, false);
  assert.equal(audio.lastLowpassHz, AUDIO_ACOUSTICS.outsideLowpassHz);
  assert.equal(audio.update({ distance: 18, volume: 0.5, consent: true, muted: false, inside: true }), 0.5);
  assert.equal(audio.lastInside, true);
  assert.equal(audio.lastLowpassHz, AUDIO_ACOUSTICS.insideLowpassHz);
  assert.equal(audio.filter.frequency.value, AUDIO_ACOUSTICS.insideLowpassHz);
  assert.equal(audio.update({ distance: 18, volume: 0.5, consent: true, muted: true, inside: true }), 0);
  audio.dispose();

  // StorefrontMusic forwards the inside flag from the player's room.
  const calls = [];
  const fakeAudio = {
    position: { x: 0, y: 0, z: 0 },
    loaded: false,
    lastDistance: Infinity,
    lastTargetGain: 0,
    unload() {},
    setConsent() {},
    setVolume() {},
    dispose() {},
    update(options) { calls.push(options); },
  };
  const music = new StorefrontMusic({ config: {}, speakerPosition: { x: 0, y: 0, z: 0 }, audio: fakeAudio, library: { list: async () => fixtureCatalog } });
  music.tick({ position: { x: 0, z: 2 }, inside: true, muted: false, now: 1000 });
  music.tick({ position: { x: 0, z: 2 }, inside: false, muted: false, now: 1000 });
  assert.equal(calls.at(-2).inside, true);
  assert.equal(calls.at(-1).inside, false);
  music.dispose();
});

// ---------- Foundry props, culling, lighting, recovery ----------

test("interior Foundry props load lazily, cull with distance and light both renderers warmly", async () => {
  const scene = new T.Scene();
  const world = new World(scene, { touch: true, month: 6, interiors: true });
  const system = createInteriorSystem({ scene, world, fetchImpl: localFetch, origin: "http://localhost/", imageLoader: null, tier: "high" });
  system.setLayer(1);
  const far = { x: 0, y: 3, z: 25 };
  const spawn = localToWorld(ROOM, ROOM.interiorSpawn);
  const inside = { x: spawn.x, y: 1.7, z: spawn.z };
  let result = system.update(1 / 60, { positions: [], camera: { position: new T.Vector3(far.x, far.y, far.z) }, player: { x: 0, y: 0.15, z: 25 }, night: 0.4, active: true });
  assert.equal(result.inside, false);
  let diag = system.diagnostics();
  assert.equal(diag.rooms[0].loaded, false, "nothing has been fetched from far away");
  assert.equal(diag.rooms[0].culled, true);
  assert.equal(diag.rooms[0].visible, false);
  assert.equal(system.manager.snapshot().loadedCount, 0);
  assert.equal(system.lamps.length, 0);

  const p = { x: spawn.x, y: ROOM.origin.y + ROOM.floorY, z: spawn.z };
  const insideVec = new T.Vector3(inside.x, inside.y, inside.z);
  result = system.update(1 / 60, { positions: [p], camera: { position: insideVec }, player: p, night: 0.7, active: true });
  assert.equal(result.inside, true);
  assert.equal(result.acoustic.inside, true);
  pending: {
    await system.whenAssetsReady();
  }
  diag = system.diagnostics();
  assert.equal(diag.rooms[0].loaded, true);
  assert.equal(diag.rooms[0].visible, true);
  assert.equal(diag.rooms[0].inside, true);
  assert.equal(diag.rooms[0].fallback, false);
  assert.equal(diag.rooms[0].props >= 3, true);
  for (const asset of ["listening_chair", "record_crate", "foundry_lantern"]) assert.ok(diag.rooms[0].lods.some((lod) => lod.startsWith(asset)), asset);
  assert.ok(diag.assets.loadedCount >= 3);
  assert.ok(diag.assets.gpuMB > 0);
  const view = system.views.get(ROOM.id);
  const props = [];
  view.propsGroup.traverse((o) => o.isMesh && props.push(o));
  assert.ok(props.length >= 3);
  for (const mesh of props) {
    assert.ok(mesh.material.isMeshStandardMaterial, "PBR materials render in Classic and Cinematic");
    assert.equal(mesh.castShadow, true);
    assert.equal(mesh.layers.mask, 1 << 1, "surface layer");
  }
  // Instanced chairs share geometry/material.
  const chairGroup = view.propsGroup.children.find((g) => g.name.includes("listening_chair"));
  assert.ok(chairGroup);
  for (const mesh of chairGroup.children) {
    assert.equal(mesh.isInstancedMesh, true);
    assert.equal(mesh.count, 2);
  }
  assert.equal(view.lights.length, 2);
  for (const light of view.lights) {
    assert.equal(light.isPointLight, true);
    assert.ok(light.intensity > 0);
    assert.ok(light.color.r > light.color.b, "warm light");
  }
  assert.equal(view.lightsGroup.visible, true);
  assert.ok(system.lamps.length >= 2);
  for (const lamp of system.lamps) {
    assert.ok(lamp.power > 0);
    assert.ok(lamp.color.isColor);
  }
  // The door leaf swings with the door state and the physics collider opens with it.
  const closedRot = view.doorPivot.rotation.y;
  for (let i = 0; i < 40; i++) system.update(1 / 60, { positions: [p], camera: { position: insideVec }, player: p, night: 0.7, active: true });
  assert.ok(Math.abs(view.doorPivot.rotation.y - closedRot) > 0.9);
  assert.equal(system.door(ROOM.id).passable, true);
  assert.equal(world.interiorPhysics.get(ROOM.id).get("door").enabled, false);
  assert.equal(system.pressDoor(ROOM.id, 0.1), true);
  // Seating disables only the occupied chair's collider.
  system.setSeated({ roomId: ROOM.id, seatId: "window-chair" });
  assert.equal(world.interiorPhysics.get(ROOM.id).get("chair-a").enabled, false);
  assert.equal(world.interiorPhysics.get(ROOM.id).get("chair-b").enabled, true);
  system.setSeated(null);
  assert.equal(world.interiorPhysics.get(ROOM.id).get("chair-a").enabled, true);
  // Walking far away culls and unloads the lazy props.
  system.update(1 / 60, { positions: [], camera: { position: new T.Vector3(far.x, far.y, far.z) }, player: { x: 0, y: 0.15, z: 25 }, night: 0.7, active: true });
  diag = system.diagnostics();
  assert.equal(diag.rooms[0].culled, true);
  assert.equal(diag.rooms[0].visible, false);
  assert.equal(diag.rooms[0].loaded, false);
  assert.equal(system.manager.snapshot().loadedCount, 0);
  system.setQuality("low", { touch: true });
  assert.ok(system.manager.budget.limits.maxTriangles <= 12000);
  system.dispose();
});

test("a failed interior asset load falls back to original procedural furniture", async () => {
  const scene = new T.Scene();
  const world = new World(scene, { touch: true, month: 6, interiors: true });
  const system = createInteriorSystem({
    scene,
    world,
    fetchImpl: async (url) => (url.endsWith(".glb") ? { ok: false, status: 503 } : localFetch(url)),
    origin: "http://localhost/",
    imageLoader: null,
  });
  const spawn = localToWorld(ROOM, ROOM.interiorSpawn);
  const p = { x: spawn.x, y: 0.16, z: spawn.z };
  system.update(1 / 60, { positions: [p], camera: { position: new T.Vector3(p.x, 1.7, p.z) }, player: p, night: 0, active: true });
  await system.whenAssetsReady();
  const diag = system.diagnostics();
  assert.equal(diag.rooms[0].loaded, true);
  assert.equal(diag.rooms[0].fallback, true);
  assert.ok(diag.assets.fallbacks >= 3);
  assert.ok(diag.rooms[0].props >= 3);
  assert.ok(diag.assets.errors.some((e) => e.code === "asset_http"));
  system.dispose();
});

test("safe spawn recovery puts reconnecting residents inside safely or back on the pavement", () => {
  const world = interiorWorld();
  const recovered = recoverInteriorSpawn(world.physics, { roomId: ROOM.id });
  assert.equal(recovered.safe, "interior");
  assert.equal(recovered.roomId, ROOM.id);
  assert.equal(roomContains(ROOM, { x: recovered.x, y: recovered.y, z: recovered.z }), true);
  assert.equal(isSpawnSafe(world.physics, recovered.x, recovered.y, recovered.z, ROOM), true);
  assert.equal(recoverInteriorSpawn(world.physics, { roomId: "missing-room" }), null);
  assert.equal(recoverInteriorSpawn(world.physics, null), null);
  const blocked = interiorWorld();
  const spawn = localToWorld(ROOM, ROOM.interiorSpawn);
  blocked.physics.box(spawn.x - 0.8, spawn.x + 0.8, 0.15, 2.2, spawn.z - 0.8, spawn.z + 0.8);
  assert.equal(isSpawnSafe(blocked.physics, spawn.x, ROOM.origin.y + ROOM.floorY, spawn.z, ROOM), false);
  const fallback = recoverInteriorSpawn(blocked.physics, { roomId: ROOM.id });
  assert.equal(fallback.safe, "exterior");
  assert.equal(fallback.roomId, null);
  assert.equal(roomAt({ x: fallback.x, y: fallback.y, z: fallback.z }), null);
  assert.equal(isSpawnSafe(blocked.physics, fallback.x, fallback.y, fallback.z), true);
});

// ---------- Authorized AI residents ----------

test("an authorized AI resident walks in, uses a scoped listening interaction and walks out", () => {
  const world = interiorWorld();
  const state = new InteriorState();
  const handle = world.interiorPhysics.get(ROOM.id).get("door");
  const player = new Player(world.physics, NO_TRAIN);
  const ext = localToWorld(ROOM, ROOM.exteriorSpawn);
  player.teleport(ext.x, world.physics.ground(ext.x, ext.z, 0.4), ext.z, ROOM.exteriorSpawn.yaw);
  const landmarks = { ...AGENT_LANDMARKS, ...interiorAgentLandmarks() };
  assert.ok(landmarks["grommet-grooves-listening-counter"]);
  assert.equal(landmarks["grommet-grooves-listening-counter"].name, "Grommet's Grooves listening counter");
  const interactions = [];
  const ops = {
    player,
    physics: world.physics,
    attractions: [],
    findPath: (physics, from, to, options) => planInteriorPath(physics, from, to, [ROOM], (p, f, t) => findPath(p, f, t), options) ?? findPath(physics, from, to, options),
    interiorTarget: (pos) => agentInteriorTarget(pos, [ROOM], { doorFor: (id) => state.door(id), seated: null }),
    interactInterior: (target) => {
      interactions.push(target.kind);
      if (target.kind === "door") state.pressDoor(target.roomId);
      return { ok: true };
    },
  };
  const controller = new AgentController({
    name: "Grommet",
    capabilities: ["walk_to", "interact", "look", "self", "map", "stop"],
    patrolEnabled: false,
    landmarks,
    ops,
  });
  const map = controller.execute({ action: "map" }).map;
  assert.ok(map.landmarks.some((l) => l.id === "grommet-grooves-listening-counter"));
  const planned = controller.execute({ action: "walk_to", landmark: "grommet-grooves-listening-counter" });
  assert.equal(planned.ok, true);
  assert.ok(planned.points >= 4);
  let last = { x: player.pos.x, z: player.pos.z };
  let arrived = false;
  for (let step = 0; step < 1800 && !arrived; step++) {
    const input = controller.tick(1 / 60);
    state.update(1 / 60, [player.pos]);
    handle.enabled = !state.door(ROOM.id).passable;
    player.update(1 / 60, input);
    const moved = Math.hypot(player.pos.x - last.x, player.pos.z - last.z);
    assert.ok(moved <= 0.2, "normal movement, no teleport");
    last = { x: player.pos.x, z: player.pos.z };
    if (!controller.path && controller.goal === null) arrived = true;
  }
  assert.equal(arrived, true);
  assert.equal(roomContains(ROOM, player.pos), true, "agent walked through the real doorway");
  const used = controller.execute({ action: "interact" });
  assert.equal(used.ok, true);
  assert.equal(used.target, "listen");
  assert.deepEqual(interactions, ["listen"]);
  assert.equal(controller.lastInteract.kind, "listen");
  // Walk back out via the exterior landmark.
  assert.equal(controller.execute({ action: "walk_to", landmark: "grommet-grooves" }).ok, true);
  arrived = false;
  for (let step = 0; step < 1800 && !arrived; step++) {
    const input = controller.tick(1 / 60);
    state.update(1 / 60, [player.pos]);
    handle.enabled = !state.door(ROOM.id).passable;
    player.update(1 / 60, input);
    if (!controller.path && controller.goal === null) arrived = true;
  }
  assert.equal(arrived, true);
  assert.equal(roomAt(player.pos), null, "agent exits to the street");
  // Without the opt-in interact capability, the same target is denied.
  const locked = new AgentController({ name: "Grommet", capabilities: ["walk_to"], patrolEnabled: false, landmarks, ops });
  assert.equal(locked.execute({ action: "interact" }).error, "capability_denied");
});

test("interiors coexist with the forest trail and Asset Foundry venues without moving their layouts", () => {
  const world = interiorWorld({ venues: [foundryVenue(), trailVenue(terrain)] });
  const player = new Player(world.physics, NO_TRAIN);
  const spawn = localToWorld(ROOM, ROOM.interiorSpawn);
  player.teleport(spawn.x, ROOM.origin.y + ROOM.floorY, spawn.z);
  assert.equal(roomContains(ROOM, player.pos), true);
  assert.ok(Math.abs(world.physics.terrain(93.5, -70.5) - -0.95) < 0.05, "trail pool terrain intact");
  assert.ok(world.physics.terrain(77, 77) > 0.2, "foundry clearing still there");
  assert.ok(world.physics.solidAt(77, 0.6, 77), "foundry pavilion proxy still there");
  assert.equal(world.physics.solidAt(-20.6, 1.2, -40), false);
  assert.equal(INTERIOR_ROOMS[ROOM.id].id, "grommet-grooves");
  assert.equal(RECORD_SHOP.id, "grommet-grooves");
});
