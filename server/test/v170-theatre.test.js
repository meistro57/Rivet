// filename: server/test/v170-theatre.test.js
// The Mechanical Theatre (issue #68): feature gating, walkable auditorium room,
// five-performer mock ChatBridge adapter and synchronized show controller,
// director controls, Foundry seating/culling, quality budgets, spatial audio,
// real Player collision/seating and both-renderer-friendly stage view state.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as T from "../../vendor/three.js";
import { Physics } from "../../js/physics.js";
import { featureEnabled } from "../../js/environment.js";
import { Player } from "../../js/player.js";
import {
  OPTIONAL_ATTRACTIONS,
  getAttraction,
  openAttractions,
} from "../../js/attractions.js";
import {
  ALL_INTERIOR_ROOMS,
  InteriorState,
  interiorInteraction,
  interiorRoomsFor,
  localToWorld,
  planInteriorPath,
  recoverInteriorSpawn,
  roomAt,
  roomById,
  roomContains,
  seatPose,
  worldToLocal,
} from "../../js/interior-core.js";
import { findPath } from "../../js/agent-core.js";
import {
  THEATRE,
  THEATRE_AUDIO,
  THEATRE_CAST,
  THEATRE_CAST_IDS,
  THEATRE_CUES,
  THEATRE_CUE_IDS,
  THEATRE_INTERIOR as ROOM,
  THEATRE_SEATS,
  theatreAudioLevels,
  theatreBudget,
  theatreCaptionLine,
  theatreContains,
  theatreCurtainStep,
  theatreLocal,
  theatreLocalToWorld,
} from "../../js/theatre-core.js";
import {
  MAX_LINE_LENGTH,
  THEATRE_ADAPTER_VERSION,
  TheatreShow,
  buildMockShow,
  createMockChatBridgeAdapter,
  createTheatreStream,
  normalizeTheatreEvent,
  validateTheatreAdapter,
} from "../../js/theatre-adapter.js";
import { createInteriorSystem } from "../../js/interior-view.js";
import { createTheatrePanel } from "../../js/theatre-panel.js";
import { TheatreView, theatreVenue } from "../../js/theatre-view.js";
import { FOUNDRY, FOUNDRY_ASSETS } from "../../js/foundry-core.js";
import { validateManifest } from "../../js/asset-core.js";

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
const { trailVenue } = await import("../../js/whispering-trail.js");
const { foundryVenue } = await import("../../js/foundry-core.js");
const MANIFEST = JSON.parse(readFileSync(resolve(ROOT, "assets/foundry/manifest.json"), "utf8"));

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
const theatreWorld = (extra = {}) => new World(new T.Scene(), {
  touch: true,
  month: 6,
  interiors: true,
  theatre: true,
  venues: [theatreVenue()],
  ...extra,
});
const walkable = (physics, point, radius = 0.34) => {
  const y = physics.ground(point.x, point.z, 0.5);
  if (!Number.isFinite(y)) return false;
  const probe = { x: point.x, y, z: point.z };
  return !physics.collide(probe, radius, 1.75, { ignoreDynamic: true });
};

function walkRoute(player, physics, route, state, room, handle, limit = 3200) {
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
      const l = worldToLocal(room, player.pos);
      assert.ok(l.z > -3 && Math.abs(l.x - room.door.x) < 2.2, `left the theatre through a wall at ${player.pos.x},${player.pos.z}`);
    }
  }
  assert.ok(index >= route.length, `stuck near ${JSON.stringify(player.pos)} heading for ${JSON.stringify(route[index])}`);
}

// ---------- Gating, room contract and budgets ----------

test("the theatre is opt-in, needs INTERIORS, and does not change the rest of town", () => {
  assert.equal(featureEnabled({ FEATURES: {} }, "THEATRE"), false);
  assert.equal(featureEnabled({ FEATURES: { THEATRE: true } }, "THEATRE"), true);
  const optional = OPTIONAL_ATTRACTIONS.find((a) => a.id === THEATRE.id);
  assert.ok(optional);
  assert.equal(optional.feature, "THEATRE");
  assert.equal(optional.kind, "theatre");
  assert.equal(optional.entrance.x, THEATRE.entrance.x);
  assert.equal(optional.entrance.z, THEATRE.entrance.z);

  assert.deepEqual(interiorRoomsFor().map((r) => r.id), []);
  assert.deepEqual(interiorRoomsFor({ interiors: true }).map((r) => r.id), ["grommet-grooves"]);
  assert.deepEqual(interiorRoomsFor({ theatre: true }).map((r) => r.id), []);
  assert.deepEqual(interiorRoomsFor({ interiors: true, theatre: true }).map((r) => r.id), ["grommet-grooves", THEATRE.id]);
  assert.equal(roomById(THEATRE.id), ROOM);
  assert.equal(ALL_INTERIOR_ROOMS[THEATRE.id], ROOM);

  const plain = new World(new T.Scene(), { touch: true, month: 6 });
  const off = new World(new T.Scene(), { touch: true, month: 6, interiors: true, theatre: false });
  const on = theatreWorld();
  assert.equal(plain.interiorPhysics.size, 0);
  assert.equal(off.interiorPhysics.has(ROOM.id), false);
  assert.ok(on.interiorPhysics.get(ROOM.id), "theatre room collision is installed only when both flags are on");
  assert.equal(recoverInteriorSpawn(on.physics, { roomId: THEATRE.id }, interiorRoomsFor({ interiors: true })), null, "disabled theatre saves do not recover");
  assert.equal(on.rivets.length, plain.rivets.length);
  assert.equal(on.pitch.x, plain.pitch.x);
  assert.equal(on.pitch.z, plain.pitch.z);
  for (const [x, z] of [[0, 0], [45.5, 45.5], [-81.2, 81.2], [-78.6, -78.6], [108.2, -7.2], [77, 77], [73, -40]]) {
    assert.ok(Math.abs(on.physics.terrain(x, z) - plain.physics.terrain(x, z)) < 1e-9, `terrain unchanged at ${x},${z}`);
  }
  assert.equal(roomContains(ROOM, localToWorld(ROOM, ROOM.exteriorSpawn)), false);
  assert.equal(roomContains(ROOM, localToWorld(ROOM, ROOM.interiorSpawn)), true);
  assert.equal(theatreContains(localToWorld(ROOM, { x: 0, z: -10 })), true);
  assert.equal(theatreContains(localToWorld(ROOM, { x: 0, z: 3 })), false);
  openAttractions((f) => f === "THEATRE");
  assert.ok(getAttraction(THEATRE.id));
  openAttractions(() => false);
  assert.equal(getAttraction(THEATRE.id), null);
});

test("the auditorium defines five Choir performers, eight seats, cues and mobile-scaled budgets", () => {
  assert.equal(THEATRE_CAST.length, 5);
  assert.equal(new Set(THEATRE_CAST_IDS).size, 5);
  for (const member of THEATRE_CAST) {
    assert.ok(member.name && member.role);
    const p = localToWorld(ROOM, { x: member.stage.x, z: member.stage.z });
    assert.ok(roomContains(ROOM, { x: p.x, y: ROOM.origin.y + ROOM.floorY, z: p.z }), `${member.id} stands inside the room bounds`);
  }
  assert.equal(ROOM.seats.length, 8);
  assert.equal(THEATRE_SEATS.length, 8);
  assert.equal(ROOM.anchors.filter((a) => a.kind === "director").length, 1);
  for (const seat of THEATRE_SEATS) {
    assert.ok(seat.label && seat.stand && seat.seat);
    assert.ok(seat.seat.z < 0 && seat.seat.z > THEATRE.stageFrontZ);
  }
  for (const id of ["house", "warm", "amber", "crimson", "teal", "spotlight", "blackout"]) {
    assert.ok(THEATRE_CUES[id], id);
    assert.ok(THEATRE_CUE_IDS.includes(id));
    assert.ok(THEATRE_CUES[id].stage >= 0);
  }
  assert.equal(ROOM.lights.length, 4);
  assert.ok(ROOM.foundry.some((f) => f.assetId === "theatre_seat"));
  assert.ok(ROOM.foundry.some((f) => f.assetId === "foundry_lantern"));
  const low = theatreBudget("low");
  const medium = theatreBudget("medium");
  const high = theatreBudget("high");
  const touch = theatreBudget("high", { touch: true });
  assert.ok(low.lights <= medium.lights && medium.lights <= high.lights);
  assert.ok(low.spots <= medium.spots && medium.spots <= high.spots);
  assert.ok(low.curtainFolds <= medium.curtainFolds && medium.curtainFolds <= high.curtainFolds);
  assert.ok(low.particles <= medium.particles && medium.particles <= high.particles);
  assert.equal(low.performerDetails, false);
  assert.equal(medium.performerDetails, true);
  assert.equal(high.performerDetails, true);
  assert.equal(touch.performerDetails, false);
  assert.equal(touch.spots, 0);
  assert.ok(touch.lights <= high.lights);
  assert.ok(touch.gearTeeth <= high.gearTeeth);
  assert.equal(low.shadows, false);
});

test("the theatre Foundry seat asset is original, in the manifest and has a procedural fallback", () => {
  assert.ok(FOUNDRY_ASSETS.theatre_seat);
  assert.equal(FOUNDRY_ASSETS.theatre_seat.license, "CC0-1.0");
  assert.match(MANIFEST.assets.theatre_seat.lods.high.hash, /^[0-9a-f]{64}$/);
  assert.equal(validateManifest(MANIFEST).ok, true);
  assert.ok(MANIFEST.assets.theatre_seat.lods.low.triangles > 0);
  assert.equal(FOUNDRY.manifestUrl, "assets/foundry/manifest.json");
});

// ---------- Versioned adapter and synchronized show ----------

test("the versioned theatre adapter contract validates mock identity and normalizes events", () => {
  const adapter = createMockChatBridgeAdapter();
  assert.equal(adapter.version, THEATRE_ADAPTER_VERSION);
  assert.equal(adapter.kind, "mock-chatbridge");
  assert.equal(adapter.live, false);
  assert.match(adapter.label, /Mock ChatBridge/);
  assert.equal(adapter.capabilities.live, false);
  assert.equal(adapter.capabilities.recording, false);
  assert.equal(adapter.capabilities.privateAccess, false);
  assert.equal(validateTheatreAdapter(adapter).ok, true);
  assert.equal(Object.isFrozen(adapter), true);
  assert.equal("fetch" in adapter, false, "the mock adapter has no network path");

  assert.equal(validateTheatreAdapter({ ...adapter, version: "wrong/1" }).ok, false);
  assert.equal(validateTheatreAdapter({ ...adapter, live: "no" }).ok, false);
  assert.equal(validateTheatreAdapter({ ...adapter, createStream: null }).ok, false);
  assert.equal(validateTheatreAdapter(null).ok, false);

  const stream = createTheatreStream(adapter);
  assert.equal(stream.ok, true);
  assert.equal(stream.errors.length, 0);
  assert.equal(stream.live, false);
  assert.ok(stream.events.length > 10);
  for (let i = 1; i < stream.events.length; i++) assert.ok(stream.events[i].at >= stream.events[i - 1].at, "events are time sorted");
  const types = new Set(stream.events.map((e) => e.type));
  for (const type of ["show_start", "lighting", "line", "show_end"]) assert.ok(types.has(type), type);
  const speakers = new Set(stream.events.filter((e) => e.type === "line").map((e) => e.speakerId));
  for (const id of THEATRE_CAST_IDS) assert.ok(speakers.has(id), `${id} has a mock line`);
  for (const line of stream.events.filter((e) => e.type === "line")) {
    assert.ok(line.text.length > 0 && line.text.length <= MAX_LINE_LENGTH);
    assert.ok(line.duration >= 0.4 && line.duration <= 20);
    assert.ok(THEATRE_CUES[line.expression] === undefined);
    assert.match(line.expression, /^(pleased|curious|concerned|surprised|bowing|listening|neutral|speaking)$/);
  }
  const only = createTheatreStream(adapter, { castIds: ["bram", "fable"] });
  assert.equal(only.ok, true);
  const onlySpeakers = new Set(only.events.filter((e) => e.type === "line").map((e) => e.speakerId));
  assert.deepEqual([...onlySpeakers].sort(), ["bram", "fable"]);
  const built = buildMockShow({ castIds: ["bram"] });
  assert.ok(built.events.filter((e) => e.type === "line").every((e) => e.speakerId === "bram"));

  assert.equal(normalizeTheatreEvent({ type: "telepathy", at: 1 }), null);
  assert.equal(normalizeTheatreEvent({ type: "line", at: 1, speakerId: "cog", text: "hi", duration: 2 }, { castIds: ["bram"] }), null, "speaker must be selected");
  assert.equal(normalizeTheatreEvent({ type: "line", at: 1, speakerId: "bram", text: "hi", duration: 2 }, { castIds: ["bram"] }) !== null, true);
  assert.equal(normalizeTheatreEvent({ type: "lighting", at: 1, cue: "lava" }), null);
  assert.equal(normalizeTheatreEvent({ type: "expression", at: 1, speakerId: "bram", expression: "angry" }), null);
  const long = normalizeTheatreEvent({ type: "line", at: 0, speakerId: "bram", text: "x".repeat(900), duration: 100, expression: "pleased", reactions: { cog: "curious", ghost: "pleased" } });
  assert.equal(long.text.length, MAX_LINE_LENGTH);
  assert.equal(long.duration, 20);
  assert.deepEqual(long.reactions, { cog: "curious" });

  const mixed = {
    ...adapter,
    createStream: () => ({ title: "Mixed", events: [
      { at: 0, type: "show_start", title: "Mixed" },
      { at: 0, type: "mystery", text: "drop me" },
      { at: 1, type: "line", speakerId: "bram", text: "Kept line", duration: 2 },
      { at: 2, type: "lighting", cue: "not-a-cue" },
    ] }),
  };
  const checked = createTheatreStream(mixed);
  assert.equal(checked.ok, true);
  assert.equal(checked.errors.length, 2);
  assert.ok(checked.events.some((e) => e.type === "line"));
  assert.equal(createTheatreStream({ ...adapter, version: "old" }).ok, false);
});

test("the show controller synchronizes dialogue, expressions, lighting, captions and director controls", () => {
  const show = new TheatreShow({ adapter: createMockChatBridgeAdapter() });
  let snap = show.snapshot();
  assert.equal(snap.status, "idle");
  assert.equal(snap.mock, true);
  assert.match(snap.adapter.label, /Mock ChatBridge/);
  assert.equal(snap.adapter.version, THEATRE_ADAPTER_VERSION);
  assert.deepEqual(snap.castIds, [...THEATRE_CAST_IDS]);
  assert.equal(snap.cue, "house");
  assert.equal(snap.caption, null);
  assert.equal(snap.cast.length, 5);
  assert.ok(snap.cast.every((c) => c.active));
  show.update(2);
  assert.equal(show.snapshot().time, 0, "idle show does not advance");

  assert.equal(show.start(), true);
  assert.equal(show.start(), false);
  assert.equal(show.snapshot().status, "playing");
  show.update(0.85);
  snap = show.snapshot();
  assert.ok(snap.caption, "caption appears when the first line starts");
  assert.equal(snap.caption.speakerId, "bram");
  assert.equal(snap.caption.speaker, "Bram");
  assert.equal(snap.caption.mode, "mock");
  assert.equal(snap.speakingId, "bram");
  assert.equal(snap.expressions.bram, "pleased");
  assert.equal(snap.expressions.lyra, "curious");
  assert.equal(snap.cue, "warm");
  const line = theatreCaptionLine(snap);
  assert.equal(line.tag, "MOCK CHATBRIDGE");
  assert.equal(line.speaker, "Bram");
  assert.match(line.text, /lamps are warm/);
  assert.equal(theatreCaptionLine({ status: "idle", caption: null }).tag, "MOCK CHATBRIDGE");

  assert.equal(show.pause(), true);
  const pausedAt = show.snapshot().time;
  show.update(5);
  assert.equal(show.snapshot().time, pausedAt, "paused show does not advance");
  assert.equal(show.snapshot().status, "paused");
  assert.equal(show.resume(), true);
  show.update(1.5);
  assert.ok(show.snapshot().time > pausedAt);
  assert.equal(show.pause(), true);
  assert.equal(show.stop(), true);
  assert.equal(show.stop(), false);
  snap = show.snapshot();
  assert.equal(snap.status, "idle");
  assert.equal(snap.time, 0);
  assert.equal(snap.caption, null);
  assert.equal(snap.speakingId, null);
  assert.equal(snap.cue, "house");

  // Every line's caption, cue, expression and speaking state share one timeline.
  assert.equal(show.start(), true);
  const stream = createTheatreStream(show.adapter);
  let previousTime = 0;
  for (const event of stream.events.filter((e) => e.type === "line")) {
    show.update(Math.max(0.01, event.at - previousTime));
    previousTime = event.at;
    snap = show.snapshot();
    assert.equal(snap.caption?.text, event.text, `caption at ${event.at}`);
    assert.equal(snap.speakingId, event.speakerId);
    assert.equal(snap.expressions[event.speakerId], event.expression);
    for (const [id, expression] of Object.entries(event.reactions)) assert.equal(snap.expressions[id], expression);
    assert.ok(snap.cue, "a cue is always active");
  }
  // Caption expiry is synchronized to the line duration.
  const lastLine = stream.events.filter((e) => e.type === "line").at(-1);
  show.update(lastLine.duration + 0.1);
  assert.equal(show.snapshot().caption, null);

  // Run to the end, then restart.
  show.update(show.snapshot().duration + 2);
  assert.equal(show.snapshot().status, "ended");
  assert.equal(show.snapshot().caption, null);
  assert.equal(show.start(), true);
  assert.equal(show.snapshot().status, "playing");

  // Director cast selection and lighting override.
  assert.equal(show.setCast([]), false);
  assert.equal(show.setCast(["nobody"]), false);
  assert.equal(show.setCast(["bram"]), true);
  snap = show.snapshot();
  assert.deepEqual(snap.castIds, ["bram"]);
  assert.equal(snap.status, "playing", "cast change restarts a running mock show");
  assert.equal(snap.cast.find((c) => c.id === "bram").active, true);
  assert.equal(snap.cast.find((c) => c.id === "cog").active, false);
  show.update(1.0);
  assert.equal(show.snapshot().caption.speakerId, "bram");
  assert.equal(show.setCast(THEATRE_CAST_IDS), true);
  assert.equal(show.snapshot().castIds.length, 5);

  assert.equal(show.setCue("lava"), false);
  assert.equal(show.setCue("crimson"), true);
  snap = show.snapshot();
  assert.equal(snap.cue, "crimson");
  assert.equal(snap.cueOverride, "crimson");
  show.update(2.0);
  assert.equal(show.snapshot().cue, "crimson", "manual cue holds across stream lighting events");
  assert.equal(show.setCue("auto"), true);
  assert.equal(show.snapshot().cueOverride, null);
  assert.equal(show.snapshot().cue, show.snapshot().eventCue);

  snap.castIds.push("tampered");
  snap.caption && (snap.caption.text = "tampered");
  snap.recentLines.length = 0;
  const fresh = show.snapshot();
  assert.ok(!fresh.castIds.includes("tampered"));
  assert.equal(fresh.castIds.length, 5);

  const bad = new TheatreShow({ adapter: { ...show.adapter, version: "broken" } });
  assert.equal(bad.start(), false);
  assert.match(bad.snapshot().error ?? "", /version/);
});

// ---------- Walkable theatre and real collision ----------

test("a human walks through the real theatre door, visits every seat and the director desk, and walks out", () => {
  const world = theatreWorld();
  const rooms = interiorRoomsFor({ interiors: true, theatre: true });
  const state = new InteriorState(rooms);
  const handles = world.interiorPhysics.get(ROOM.id);
  assert.ok(handles);
  const door = handles.get("door");
  assert.equal(door.enabled, true);
  assert.equal(handles.size, 1 + ROOM.seats.length, "the door and eight dynamic seat handles");
  assert.equal(handles.get(ROOM.seats[0].collider).enabled, true);
  const player = new Player(world.physics, NO_TRAIN);
  const ext = localToWorld(ROOM, ROOM.exteriorSpawn);
  player.teleport(ext.x, world.physics.ground(ext.x, ext.z, 0.4), ext.z, ROOM.exteriorSpawn.yaw);
  const router = (to) => {
    const route = planInteriorPath(world.physics, player.pos, to, [ROOM], (p, f, t) => findPath(p, f, t), {});
    assert.equal(route.ok, true, `no route to ${JSON.stringify(to)}`);
    return route.points;
  };

  // Director's desk anchor.
  const desk = localToWorld(ROOM, ROOM.anchors[0]);
  walkRoute(player, world.physics, router(desk), state, ROOM, door);
  assert.equal(roomContains(ROOM, player.pos), true);
  const action = interiorInteraction(player.pos, { rooms: ROOM, doorFor: (id) => state.door(id) });
  assert.equal(action.kind, "director");
  assert.equal(action.roomId, ROOM.id);
  assert.match(action.prompt, /stage manager/);

  // Every auditorium seat: reach the clear stand spot, sit and stand.
  for (const seat of ROOM.seats) {
    const stand = localToWorld(ROOM, seat.stand);
    walkRoute(player, world.physics, router(stand), state, ROOM, door);
    const pose = seatPose(ROOM, seat.id);
    assert.equal(walkable(world.physics, pose.standWorld), true, `${seat.id} stand spot is clear`);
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

  // Stage and walls are real: the stage island cannot be walked onto or jumped through.
  assert.equal(walkable(world.physics, localToWorld(ROOM, { x: 0, z: -20 }), 0.34), false);
  assert.equal(walkable(world.physics, localToWorld(ROOM, { x: 5.5, z: -5 }), 0.34), true);
  assert.equal(walkable(world.physics, localToWorld(ROOM, { x: 8.2, z: -5 }), 0.34), false);

  // Leave through the doorway, close the door and verify it becomes solid again.
  const back = localToWorld(ROOM, ROOM.exteriorSpawn);
  walkRoute(player, world.physics, router(back), state, ROOM, door);
  assert.equal(roomContains(ROOM, player.pos), false);
  assert.equal(roomAt(player.pos, rooms), null);
  for (let i = 0; i < 160; i++) {
    state.update(1 / 60, []);
    door.enabled = !state.door(ROOM.id).passable;
  }
  assert.equal(state.door(ROOM.id).open, false);
  assert.equal(door.enabled, true);

  // Safe reconnect recovery returns the theatre spawn for the saved room.
  const recovered = recoverInteriorSpawn(world.physics, { roomId: ROOM.id }, rooms);
  assert.equal(recovered.roomId, ROOM.id);
  assert.equal(recovered.safe, "interior");
  assert.equal(theatreContains({ x: recovered.x, y: recovered.y, z: recovered.z }), true);
});

// ---------- Foundry props, culling, lights and view ----------

test("the theatre reuses lazy Foundry seats and lanterns with distance culling and warm lights", async () => {
  const scene = new T.Scene();
  const world = theatreWorld();
  const rooms = interiorRoomsFor({ interiors: true, theatre: true });
  const system = createInteriorSystem({
    scene,
    world,
    rooms,
    fetchImpl: localFetch,
    origin: "http://localhost/",
    imageLoader: null,
    tier: "high",
  });
  system.setLayer(1);
  const far = { x: 0, y: 3, z: 25 };
  const farResult = system.update(1 / 60, {
    positions: [],
    camera: { position: new T.Vector3(far.x, far.y, far.z) },
    player: { x: 0, y: 0.15, z: 25 },
    night: 0.4,
    active: true,
  });
  assert.equal(farResult.inside, false);
  let diag = system.diagnostics();
  const theatreDiag = () => system.diagnostics().rooms.find((r) => r.id === ROOM.id);
  assert.equal(theatreDiag().loaded, false, "nothing fetched while far away");
  assert.equal(theatreDiag().culled, true);
  assert.equal(theatreDiag().visible, false);
  assert.equal(system.manager.snapshot().loadedCount, 0);
  assert.equal(system.lamps.length, 0);

  const spawn = localToWorld(ROOM, ROOM.interiorSpawn);
  const p = { x: spawn.x, y: ROOM.origin.y + ROOM.floorY, z: spawn.z };
  const insideVec = new T.Vector3(spawn.x, 1.7, spawn.z);
  const result = system.update(1 / 60, { positions: [p], camera: { position: insideVec }, player: p, night: 0.7, active: true });
  assert.equal(result.inside, true);
  assert.equal(result.room.id, ROOM.id);
  assert.equal(result.acoustic.inside, true);
  await system.whenAssetsReady();
  diag = system.diagnostics();
  const td = diag.rooms.find((r) => r.id === ROOM.id);
  assert.equal(td.loaded, true);
  assert.equal(td.visible, true);
  assert.equal(td.inside, true);
  assert.equal(td.fallback, false);
  for (const asset of ["theatre_seat", "foundry_lantern"]) assert.ok(td.lods.some((lod) => lod.startsWith(asset)), asset);
  const view = system.views.get(ROOM.id);
  const seatGroup = view.propsGroup.children.find((g) => g.name.includes("theatre_seat"));
  assert.ok(seatGroup);
  for (const mesh of seatGroup.children) {
    assert.equal(mesh.isInstancedMesh, true);
    assert.equal(mesh.count, 8);
    assert.equal(mesh.material.isMeshStandardMaterial, true);
    assert.equal(mesh.castShadow, true);
    assert.equal(mesh.layers.mask, 1 << 1);
  }
  const lanternGroup = view.propsGroup.children.find((g) => g.name.includes("foundry_lantern"));
  assert.ok(lanternGroup);
  for (const mesh of lanternGroup.children) assert.equal(mesh.count, 4);
  assert.equal(view.lights.length, 4);
  assert.ok(view.lights.every((l) => l.isPointLight && l.intensity > 0));
  assert.ok(view.lights.every((l) => l.layers.mask === 1 << 1));
  assert.ok(system.lamps.length >= 4);
  // The door leaf uses the ornate theatre style.
  assert.equal(view.doorPivot.children.length > 10, true);

  // Walk away past unloadDistance: props release and everything hides again.
  system.update(1 / 60, { positions: [], camera: { position: new T.Vector3(far.x, far.y, far.z) }, player: { x: 0, y: 0.15, z: 25 }, night: 0.7, active: true });
  diag = system.diagnostics();
  const gone = diag.rooms.find((r) => r.id === ROOM.id);
  assert.equal(gone.culled, true);
  assert.equal(gone.visible, false);
  assert.equal(gone.loaded, false);
  assert.equal(system.manager.snapshot().loadedCount, 0);
});

test("the stage view builds five performers, moving gears, curtains, cues, culling and quality tiers", () => {
  const scene = new T.Scene();
  const world = theatreWorld();
  const view = new TheatreView({ scene, world, touch: false, tier: "high" });
  view.setLayer(1);
  assert.equal(view.performers.size, 5);
  assert.equal(view.gears.length, 5);
  assert.equal(view.washLights.length, 3);
  assert.equal(view.spotLights.length, 2);
  assert.equal(view.diagnostics().budget.lights, 3);
  assert.equal(view.diagnostics().budget.spots, 2);
  assert.equal(view.group.parent, scene);

  // Far away: the entire dynamic stage is culled and costs nothing.
  const farCam = { position: new T.Vector3(0, 3, 25) };
  let diag = view.update(1 / 60, { camera: farCam, now: 1, night: 0.3, active: true, show: { status: "idle", cue: "house", speakingId: null, expressions: {}, cast: [] } });
  assert.equal(diag.visible, false);
  assert.equal(diag.culled, true);
  assert.equal(view.group.visible, false);
  assert.equal(view.lamps.length, 0);

  // Inside, with a running mock show: cues, captions, speech and curtains animate together.
  const show = new TheatreShow({ adapter: createMockChatBridgeAdapter() });
  show.start();
  show.update(0.9);
  const insideCam = { position: new T.Vector3(73, 2.0, -29.7) };
  const beforeGear = view.gears[0].mesh.rotation.z;
  const snap1 = show.snapshot();
  diag = view.update(0.2, { camera: insideCam, now: 2, night: 0.5, active: true, calm: false, show: snap1 });
  assert.equal(diag.visible, true);
  assert.equal(diag.inside, true);
  assert.equal(view.group.visible, true);
  assert.equal(diag.cue, snap1.cue);
  assert.equal(diag.performers.length, 5);
  const bram = diag.performers.find((p) => p.id === "bram");
  assert.equal(bram.speaking, true);
  assert.equal(bram.expression, "speaking");
  assert.equal(view.performers.get("bram").mouthMat.emissiveIntensity > 0.5, true);
  assert.ok(view.gears[0].mesh.rotation.z !== beforeGear, "stage gears turn");
  assert.ok(view.curtainOpen > 0, "curtains open for a running show");
  assert.equal(view.spotLights.length, 2);
  assert.ok(view.washLights.filter((l) => l.visible).every((l) => l.intensity > 0));
  assert.ok(view.lamps.length >= 2);
  for (const lamp of view.lamps) {
    assert.equal(lamp.color.isColor, true);
    assert.ok(lamp.power > 0);
  }
  assert.equal([...view.performers.values()].every((p) => p.root.layers.mask === 1 << 1), true);

  // A director cue override changes the lighting target and can go to blackout.
  const blackout = { ...snap1, cue: "blackout", cueOverride: "blackout" };
  for (let i = 0; i < 30; i++) view.update(0.05, { camera: insideCam, now: 3 + i * 0.05, night: 0.5, active: true, show: blackout });
  const darkWash = view.washLights.filter((l) => l.visible)[0].intensity;
  const spotlight = { ...snap1, cue: "spotlight", cueOverride: "spotlight" };
  for (let i = 0; i < 30; i++) view.update(0.05, { camera: insideCam, now: 5 + i * 0.05, night: 0.5, active: true, show: spotlight });
  const brightWash = view.washLights.filter((l) => l.visible)[0].intensity;
  assert.ok(brightWash > darkWash * 2, "cue changes stage light intensity");
  assert.ok(view.spotLights.filter((s) => s.visible).some((s) => s.intensity > 0), "spotlight cue lights the stage spots");
  assert.equal(view.diagnostics().cue, "spotlight");

  // Stopping the show closes the curtains; paused keeps them open.
  const paused = { ...snap1, status: "paused" };
  for (let i = 0; i < 20; i++) view.update(0.05, { camera: insideCam, now: 7 + i * 0.05, night: 0.5, active: true, show: paused });
  assert.ok(view.curtainOpen > 0.8);
  const stopped = { ...snap1, status: "idle", caption: null, speakingId: null };
  for (let i = 0; i < 80; i++) view.update(0.05, { camera: insideCam, now: 9 + i * 0.05, night: 0.5, active: true, show: stopped });
  assert.ok(view.curtainOpen < 0.15, "stopped show lowers the curtain");

  // Quality tiers scale lights, spots, curtain detail, particles and performer detail.
  view.setQuality("low", { touch: false });
  diag = view.diagnostics();
  assert.equal(diag.budget.tier, "low");
  assert.equal(diag.washLights, 1);
  assert.equal(diag.spotLights, 0);
  assert.equal(diag.budget.performerDetails, false);
  assert.equal(view.motes.visible, false);
  assert.equal(view.detailGroups.every((g) => g.visible === false), true);
  assert.equal(view.curtainPanels.length, 2);
  assert.ok(view.curtainPanels.every(({ mesh }) => mesh.geometry.userData.folds === diag.budget.curtainFolds));
  view.setQuality("high", { touch: true });
  diag = view.diagnostics();
  assert.equal(diag.touch, true);
  assert.equal(diag.budget.performerDetails, false);
  assert.equal(diag.budget.spots, 0);
  assert.ok(diag.budget.lights >= 1);
  view.setQuality("high", { touch: false });
  assert.equal(view.diagnostics().budget.spots, 2);

  view.dispose();
  assert.equal(view.group.parent, null);
});

// ---------- Spatial audio ----------

test("theatre ambience is positional, respects Sound Off and reuses its WebAudio voices", async () => {
  const inside = theatreAudioLevels({ x: 73, y: 1.6, z: -38 }, { inside: true, playing: true, cue: "spotlight" });
  const door = theatreAudioLevels({ x: 73, y: 1.6, z: -24.7 }, { inside: false, playing: true, cue: "spotlight" });
  const town = theatreAudioLevels({ x: 0, y: 1.6, z: 0 }, { inside: false, playing: true, cue: "spotlight" });
  for (const level of [inside, door, town]) {
    for (const key of ["ambience", "machinery", "music"]) assert.ok(level[key] >= 0 && level[key] <= 1, `${key}: ${level[key]}`);
  }
  assert.ok(inside.music > door.music && door.music > town.music, "show audio fades with distance");
  assert.ok(town.music < 0.001);
  assert.ok(inside.machinery > theatreAudioLevels({ x: 73, y: 1.6, z: -38 }, { inside: true, playing: true, cue: "house" }).machinery);
  assert.equal(theatreAudioLevels({ x: 73, z: -38 }, { inside: true, playing: true, muted: true }).music, 0);
  assert.equal(theatreAudioLevels(null, { inside: false, playing: true }).music, 0);
  assert.equal(theatreAudioLevels(null).distance, Infinity);
  assert.equal(THEATRE_AUDIO.farMetres > THEATRE_AUDIO.nearMetres, true);

  const sound = await import("../../js/sound.js");
  const param = (v = 0) => ({ value: v, target: v, setTargetAtTime(x) { this.target = x; this.value = x; } });
  const node = (kind, extra = {}) => ({
    kind,
    connections: [],
    connect(dest) { this.connections.push(dest); return dest; },
    disconnect() { this.disconnected = true; },
    ...extra,
  });
  const ctx = {
    currentTime: 12,
    state: "running",
    destination: node("destination"),
    nodes: [],
    async resume() { this.state = "running"; },
    createGain() { const n = node("gain", { gain: param(1) }); this.nodes.push(n); return n; },
    createDynamicsCompressor() { const n = node("compressor", { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }); this.nodes.push(n); return n; },
    createBuffer(channels, length) { return { length, getChannelData: () => new Float32Array(length) }; },
    createBufferSource() { const n = node("bufferSource", { buffer: null, loop: false, loopEnd: 0 }); n.start = () => {}; n.stop = () => {}; this.nodes.push(n); return n; },
    createBiquadFilter() { const n = node("filter", { type: "lowpass", frequency: param(1000), Q: param(1) }); this.nodes.push(n); return n; },
    createOscillator() { const n = node("oscillator", { frequency: param(196), type: "sine" }); n.start = () => {}; n.stop = () => {}; this.nodes.push(n); return n; },
  };
  globalThis.window = { AudioContext: class { constructor() { return ctx; } } };
  try {
    sound.configureAudio({ muted: false, masterVolume: 1, musicVolume: 1, effectsVolume: 1 });
    sound.startSound(false);
    const effectsBus = sound.effectsDestination(ctx);
    const musicBus = sound.musicDestination(ctx);
    sound.theatre({ ambience: 0.5, machinery: 0.6, music: 0.7 });
    const effectVoices = ctx.nodes.filter((n) => n.kind === "gain" && n.connections.includes(effectsBus));
    const organ = ctx.nodes.find((n) => n.kind === "oscillator");
    assert.ok(organ);
    const organGain = ctx.nodes.find((n) => n.kind === "gain" && n.connections.includes(musicBus));
    assert.ok(organGain);
    assert.ok(effectVoices.some((v) => v.gain.target > 0));
    assert.ok(organGain.gain.target > 0);
    sound.setMuted(true);
    sound.theatre({ ambience: 0.5, machinery: 0.6, music: 0.7 });
    assert.ok(effectVoices.every((v) => v.gain.target === 0), "Sound Off silences the theatre");
    assert.equal(organGain.gain.target, 0);
    const sources = ctx.nodes.filter((n) => n.kind === "bufferSource").length;
    sound.setMuted(false);
    sound.theatre({ ambience: 0.2, machinery: 0.1, music: 0.3 });
    assert.ok(effectVoices.every((v) => v.gain.target > 0));
    assert.ok(organGain.gain.target > 0);
    assert.equal(ctx.nodes.filter((n) => n.kind === "bufferSource").length, sources, "voices are reused");
  } finally {
    delete globalThis.window;
  }
});

// ---------- Coexistence ----------

test("the theatre coexists with Grommet's Grooves, the trail and Asset Foundry without overlap", () => {
  const world = new World(new T.Scene(), {
    touch: true,
    month: 6,
    interiors: true,
    theatre: true,
    venues: [theatreVenue(), foundryVenue(), trailVenue(terrain)],
  });
  assert.ok(world.interiorPhysics.get("grommet-grooves"), "Grommet's Grooves still installed");
  assert.ok(world.interiorPhysics.get(ROOM.id), "theatre installed alongside it");
  assert.ok(Math.abs(world.physics.terrain(93.5, -70.5) - -0.95) < 0.05, "trail pool intact");
  assert.ok(world.physics.solidAt(77, 0.6, 77), "foundry pavilion proxy intact");
  assert.equal(world.physics.solidAt(-20.6, 1.2, -40), false, "record shop floor walkable");
  assert.equal(world.physics.solidAt(73, 1.0, -38), false, "theatre auditorium floor walkable");
  assert.equal(world.physics.solidAt(73, 1.0, -47.5), true, "theatre stage/backstage is not a hole");
  const theatreRoom = roomAt(localToWorld(ROOM, { x: 0, z: -10 }), interiorRoomsFor({ interiors: true, theatre: true }));
  assert.equal(theatreRoom.id, ROOM.id);
  assert.equal(theatreLocal(localToWorld(ROOM, { x: 1.5, z: -2.5 })).x, 1.5);
  assert.equal(theatreLocalToWorld({ x: 1.5, z: -2.5 }).x, ROOM.origin.x + 1.5);
});

test("continuous velvet curtains occlude the full stage and retract at every quality tier", () => {
  const world = theatreWorld();
  const view = new TheatreView({ scene: world.scene, world, tier: "high" });
  const show = new TheatreShow({ adapter: createMockChatBridgeAdapter() });
  const camera = { position: new T.Vector3(73, 2, -29.7) };
  const update = () => {
    view.update(0.1, { active: true, camera, now: 1, night: 0.5, calm: true, show: show.snapshot() });
    view.group.updateMatrixWorld(true);
  };
  const hit = (x, y) => {
    const start = theatreLocalToWorld({ x, y, z: THEATRE.stageFrontZ + 2 });
    return new T.Raycaster(new T.Vector3(start.x, start.y, start.z), new T.Vector3(0, 0, -1))
      .intersectObjects(view.curtainPanels.map((p) => p.mesh)).length > 0;
  };
  let disposed = false;
  view.curtainPanels[0].mesh.geometry.addEventListener("dispose", () => { disposed = true; });
  for (const touch of [false, true]) for (const tier of ["low", "medium", "high"]) {
    view.setQuality(tier, { touch });
    show.setCurtain(0);
    update();
    assert.equal(view.curtainOpen, 0);
    for (let x = -7; x <= 7; x += 0.2) for (const y of [THEATRE.stageY + 0.1, 2, 4, 6.5]) {
      assert.ok(hit(x, y), `gap at ${x},${y} (${tier}, touch=${touch})`);
    }
    assert.ok(hit(0, 3), "center seam overlaps");
    show.setCurtain(0.5);
    update();
    assert.equal(view.curtainOpen, 0.5);
    assert.equal(hit(0, 3), false);
    assert.ok(hit(-6.7, 3) && hit(6.7, 3), "edges remain at the wings");
    show.setCurtain(1);
    update();
    for (const x of [-5, -2, 0, 2, 5]) assert.equal(hit(x, 3), false);
    assert.ok(view.curtainTieBacks.every((tie) => tie.visible));
  }
  assert.ok(disposed, "old LOD geometry is disposed");
  show.setCue("spotlight");
  show.setStageLevel(0);
  update();
  assert.ok([...view.washLights, ...view.spotLights].filter((l) => l.visible).every((l) => l.intensity === 0));
  assert.equal(view.lamps.length, 1, "house light stays on");
  show.setStageLevel(0.6);
  update();
  assert.ok(view.washLights.some((l) => l.visible && l.intensity > 0));
  assert.ok(view.lamps.length > 1);
  view.dispose();
});

test("manual curtain and dimmer controls are independent of the show and bounded", () => {
  const show = new TheatreShow({ adapter: createMockChatBridgeAdapter() });
  assert.equal(show.snapshot().curtainTarget, 0);
  for (const bad of [-1, 1.1, NaN, Infinity, "0.5", {}]) {
    assert.equal(show.setCurtain(bad), false);
    assert.equal(show.setStageLevel(bad), false);
  }
  for (const bad of [-1, 0.49, 2.01, NaN, Infinity, "1"]) assert.equal(show.setCurtainSpeed(bad), false);
  assert.ok(show.setCurtain(0.42));
  assert.ok(show.setCurtainSpeed(1.8));
  assert.ok(show.setStageLevel(0.3));
  show.start(); show.pause(); show.resume(); show.stop();
  assert.equal(show.snapshot().curtainTarget, 0.42);
  assert.equal(show.snapshot().curtainSpeed, 1.8);
  assert.equal(show.snapshot().stageLevel, 0.3);
  show.setCue("blackout");
  show.resetStageControls();
  assert.equal(show.snapshot().curtainOverride, null);
  assert.equal(show.snapshot().curtainSpeed, 1);
  assert.equal(show.snapshot().stageLevel, 1);
  assert.equal(show.snapshot().cueOverride, null);
  show.start();
  assert.equal(show.snapshot().curtainTarget, 1);
  show.stop();
  assert.equal(show.snapshot().curtainTarget, 0);
  assert.ok(theatreCurtainStep(0, 1, 0.1, 2) > theatreCurtainStep(0, 1, 0.1, 0.5));
  assert.equal(theatreCurtainStep(0, 1, 0, 1, true), 1);
  let x = 0;
  for (let i = 0; i < 200; i++) x = theatreCurtainStep(x, 1, 0.016);
  assert.equal(x, 1);
});

test("stage desk exposes working preset, position, speed, dimmer and reset controls", () => {
  class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.attrs = {}; this.value = ""; this.checked = false; this.textContent = ""; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    addEventListener(type, cb) { this.events[type] = cb; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    querySelector(tag) { return this.find((n) => n.tag === tag); }
    find(predicate) {
      if (predicate(this)) return this;
      for (const c of this.children) if (c instanceof Node) { const n = c.find(predicate); if (n) return n; }
      return null;
    }
  }
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Node(tag) };
  try {
    const show = new TheatreShow({ adapter: createMockChatBridgeAdapter() });
    const panel = createTheatrePanel({
      onCurtain: (v) => show.setCurtain(v),
      onCurtainSpeed: (v) => show.setCurtainSpeed(v),
      onStageLevel: (v) => show.setStageLevel(v),
      onReset: () => show.resetStageControls(),
    });
    panel.refresh(show.snapshot(), 0);
    const button = (label) => panel.node.find((n) => n.tag === "button" && n.children.includes(label));
    const slider = (label) => panel.node.find((n) => n.tag === "label" && n.children.some((c) => c instanceof Node && c.children.includes(label))).querySelector("input");
    button("Open").events.click();
    panel.refresh(show.snapshot(), 0.25);
    assert.equal(button("Open").attrs["aria-pressed"], "true");
    assert.equal(slider("Curtain position").value, "100");
    const pos = slider("Curtain position"); pos.value = "37"; pos.events.input();
    const speed = slider("Travel speed"); speed.value = "1.5"; speed.events.input();
    const light = slider("Stage lights"); light.value = "25"; light.events.input();
    assert.equal(show.snapshot().curtainTarget, 0.37);
    assert.equal(show.snapshot().curtainSpeed, 1.5);
    assert.equal(show.snapshot().stageLevel, 0.25);
    button("Reset stage controls").events.click();
    panel.refresh(show.snapshot(), 0.37);
    assert.equal(button("Auto").attrs["aria-pressed"], "true");
    assert.equal(light.value, "100");
  } finally { globalThis.document = previous; }
});

test("winter snow excludes the theatre interior only when enabled", () => {
  const world = theatreWorld({ month: 11 });
  const center = theatreLocalToWorld({ x: 0, y: 3, z: -12 });
  assert.ok(world.dryTheatre.containsPoint(new T.Vector3(center.x, center.y, center.z)));
  assert.equal(world.dryTheatre.containsPoint(new T.Vector3(0, 3, 0)), false);
  assert.equal(world.dryTheatre.containsPoint(new T.Vector3(center.x, 20, center.z)), false);
  assert.equal(world.snowMat.uniforms.dryTheatreMin.value, world.dryTheatre.min);
  assert.equal(world.snowMat.uniforms.dryTheatreMax.value, world.dryTheatre.max);
  assert.match(world.snowMat.vertexShader, /greaterThan\(p, dryTheatreMin\)/);
  const off = new World(new T.Scene(), { touch: true, month: 11, interiors: true, theatre: false });
  assert.equal(off.dryTheatre, null);
  assert.equal(off.snowMat.uniforms.dryTheatreMin.value, off.snowMat.uniforms.dryTheatreMax.value);
});
