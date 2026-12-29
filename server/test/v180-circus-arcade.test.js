// filename: server/test/v180-circus-arcade.test.js
// Meistro's Circus Arcade (issue #62): feature gating, original Foundry GLBs,
// configurable catalog & strict HTTPS allowlist, Project963 partner contract,
// meetup lobby & friendly challenges, real Player/Physics walkthrough & seating,
// lazy Foundry loading/culling, ArcadeView quality/reduced-motion/Cinematic lamps,
// positional WebAudio ambience, and coexistence with all other town venues.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as T from "../../vendor/three.js";
import { featureEnabled } from "../../js/environment.js";
import { Player } from "../../js/player.js";
import { OPTIONAL_ATTRACTIONS, getAttraction, openAttractions } from "../../js/attractions.js";
import { includeOnMap, TOWN_MAP_BOUNDS } from "../../js/town-map.js";
import {
  ALL_INTERIOR_ROOMS,
  InteriorState,
  interiorInteraction,
  interiorRoomsFor,
  localToWorld,
  planInteriorPath,
  recoverInteriorSpawn,
  roomById,
  roomContains,
  seatPose,
  worldToLocal,
} from "../../js/interior-core.js";
import { AgentController, findPath } from "../../js/agent-core.js";
import { createArcadePanel } from "../../js/arcade-panel.js";
import {
  ARCADE,
  ARCADE_AUDIO,
  ARCADE_CABINETS,
  ARCADE_CATALOG_VERSION,
  ARCADE_FLOOR_ZONES,
  ARCADE_INTERIOR as ROOM,
  ARCADE_PINBALLS,
  ARCADE_SEATS,
  NEON_PADS,
  arcadeAudioLevels,
  arcadeBudget,
  arcadeContains,
  arcadeLocal,
  arcadeLocalToWorld,
  arcadeMeetupSummary,
  arcadeZoneAt,
  buildArcadeCatalog,
  buildMeetHereMessage,
  createNeonChallenge,
  normalizeAllowlistOrigins,
  normalizeArcadeGame,
  prepareExternalLaunch,
  requestExternalArcadeTab,
  validateArcadeCatalogProvider,
  validateExternalGameUrl,
} from "../../js/arcade-core.js";
import { createInteriorSystem } from "../../js/interior-view.js";
import { ArcadeView, arcadeVenue } from "../../js/arcade-view.js";
import { FOUNDRY_ASSETS } from "../../js/foundry-core.js";
import { proceduralFallbackTemplate } from "../../js/asset-engine.js";
import { THEATRE, THEATRE_INTERIOR } from "../../js/theatre-core.js";
import { theatreVenue } from "../../js/theatre-view.js";
import { foundryVenue } from "../../js/foundry-core.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
globalThis.document ??= {
  createElement: () => {
    const canvas = { width: 128, height: 96 };
    const context = new Proxy({}, {
      get: (_t, k) =>
        k === "canvas"
          ? canvas
          : k === "measureText"
            ? (text) => ({ width: String(text).length * 10 })
            : k === "createRadialGradient"
              ? () => ({ addColorStop() {} })
              : () => {},
      set: () => true,
    });
    canvas.getContext = () => context;
    return canvas;
  },
};

const { World, terrain } = await import("../../js/world.js");
const { trailVenue } = await import("../../js/whispering-trail.js");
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

const arcadeWorld = (extra = {}) => new World(new T.Scene(), {
  touch: true,
  month: 6,
  arcade: true,
  venues: [arcadeVenue()],
  ...extra,
});

function walkRoute(player, physics, route, state, room, handle, limit = 3400) {
  let index = 0;
  for (let step = 0; step < limit && index < route.length; step++) {
    const target = route[index];
    const dx = target.x - player.pos.x;
    const dz = target.z - player.pos.z;
    if (Math.hypot(dx, dz) < 0.22) {
      index += 1;
      continue;
    }
    player.cam.yaw = Math.atan2(dx, dz);
    state.update(1 / 60, [player.pos]);
    handle.enabled = !state.door(room.id).passable;
    player.update(1 / 60, { x: 0, y: 1, run: false, jump: false });
    if (!roomContains(room, player.pos)) {
      const l = worldToLocal(room, player.pos);
      assert.ok(l.z > -3 && Math.abs(l.x - room.door.x) < 2.2, `left arcade through a wall at ${player.pos.x.toFixed(2)},${player.pos.z.toFixed(2)} (local ${l.x.toFixed(2)},${l.z.toFixed(2)})`);
    }
  }
  assert.ok(index >= route.length, `stuck near ${JSON.stringify(player.pos)} heading for ${JSON.stringify(route[index])}`);
}

// ---------- Feature gating, waypoint and town preservation ----------

test("the arcade is strictly opt-in, disabled in live config, and registers its map waypoint", () => {
  assert.equal(featureEnabled({}, "ARCADE"), false);
  assert.equal(featureEnabled({ FEATURES: {} }, "ARCADE"), false);
  assert.equal(featureEnabled({ FEATURES: { ARCADE: true } }, "ARCADE"), true);

  const optional = OPTIONAL_ATTRACTIONS.find((a) => a.id === ARCADE.id);
  assert.ok(optional);
  assert.equal(optional.feature, "ARCADE");
  assert.equal(optional.kind, "arcade");
  assert.equal(optional.entrance.x, ARCADE.entrance.x);
  assert.equal(optional.entrance.z, ARCADE.entrance.z);

  openAttractions(() => false);
  assert.equal(getAttraction(ARCADE.id), null);
  const opened = openAttractions((f) => f === "ARCADE");
  assert.deepEqual(opened.map((a) => a.id), [ARCADE.id]);
  assert.equal(getAttraction(ARCADE.id)?.name, ARCADE.name);
  includeOnMap(opened.map((a) => a.entrance));
  assert.ok(TOWN_MAP_BOUNDS.maxX >= ARCADE.entrance.x && TOWN_MAP_BOUNDS.maxZ >= ARCADE.entrance.z);

  assert.deepEqual(interiorRoomsFor().map((r) => r.id), []);
  assert.deepEqual(interiorRoomsFor({ arcade: true }).map((r) => r.id), [ARCADE.id]);
  assert.deepEqual(interiorRoomsFor({ interiors: true, theatre: true, arcade: true }).map((r) => r.id), [
    "grommet-grooves",
    THEATRE.id,
    ARCADE.id,
  ]);
  const combined = interiorRoomsFor({ interiors: true, theatre: true, hiveVenues: true, arcade: true });
  assert.deepEqual(combined.map((r) => r.id), ["grommet-grooves", THEATRE.id, ARCADE.id]);
  assert.ok(combined[0].anchors.some((a) => a.kind === "converse"));
  const allPlaces = openAttractions(() => true);
  assert.ok(allPlaces.some((a) => a.id === "grommet-counter"));
  assert.ok(allPlaces.some((a) => a.id === "riveted-step-pyramid"));
  assert.ok(allPlaces.some((a) => a.id === ARCADE.id));
  assert.equal(roomById(ARCADE.id), ROOM);
  assert.equal(ALL_INTERIOR_ROOMS[ARCADE.id], ROOM);

  const plain = new World(new T.Scene(), { touch: true, month: 6 });
  const on = arcadeWorld();
  assert.equal(plain.interiorPhysics.size, 0);
  assert.ok(on.interiorPhysics.get(ROOM.id), "arcade room physics installed only when enabled");
  assert.equal(plain.rivets.length, on.rivets.length);
  for (const [x, z] of [[0, 0], [45.5, 45.5], [73, 27.5], [73, 47], [-20.6, -38.5]]) {
    assert.equal(plain.physics.terrain(x, z), on.physics.terrain(x, z));
  }
  assert.equal(
    recoverInteriorSpawn(on.physics, { roomId: ARCADE.id }, interiorRoomsFor({ interiors: true })),
    null,
    "disabled arcade save does not recover",
  );
});

// ---------- Original Asset Foundry GLBs ----------

test("original arcade cabinet, pinball table and stool GLBs are CC0, hashed and have fallbacks", () => {
  for (const id of ["arcade_cabinet", "pinball_table", "arcade_stool"]) {
    const spec = FOUNDRY_ASSETS[id];
    assert.ok(spec, `${id} exists in FOUNDRY_ASSETS`);
    assert.equal(spec.license, "CC0-1.0");
    const entry = MANIFEST.assets[id];
    assert.ok(entry, `${id} exists in manifest`);
    assert.match(entry.lods.low.hash, /^[0-9a-f]{64}$/);
    assert.match(entry.lods.medium.hash, /^[0-9a-f]{64}$/);
    assert.match(entry.lods.high.hash, /^[0-9a-f]{64}$/);
    assert.ok(entry.lods.low.triangles < entry.lods.medium.triangles);
    assert.ok(entry.lods.medium.triangles < entry.lods.high.triangles);
    const fb = proceduralFallbackTemplate(id, "low", spec);
    assert.equal(fb.fallback, true);
    assert.ok(fb.primitives.length >= 3);
    assert.ok(fb.triangles > 0);
    assert.ok(ROOM.foundry.some((f) => f.assetId === id), `${id} placed in arcade room`);
  }
});

// ---------- Configurable catalog, safe URLs & Project963 contract ----------

test("strict HTTPS allowlist rejects unsafe URLs and enforces approval plus creator permission", () => {
  const allowlist = ["https://arcade.example.org", "http://insecure.example.org", "javascript:alert(1)"];
  assert.deepEqual(normalizeAllowlistOrigins(allowlist), ["https://arcade.example.org"]);

  assert.equal(validateExternalGameUrl("https://arcade.example.org/play", []).reason, "allowlist_empty");
  assert.equal(validateExternalGameUrl("http://arcade.example.org/play", allowlist).reason, "https_required");
  assert.equal(validateExternalGameUrl("javascript:alert(1)", allowlist).reason, "https_required");
  assert.equal(validateExternalGameUrl("data:text/html,hi", allowlist).reason, "https_required");
  assert.equal(validateExternalGameUrl("https://user:pass@arcade.example.org/play", allowlist).reason, "credentials_forbidden");
  assert.equal(validateExternalGameUrl("https://evil.example.net/play", allowlist).reason, "origin_not_allowed");
  assert.equal(validateExternalGameUrl("https://arcade.example.org/play?x=1\n", allowlist).ok, true);
  assert.equal(validateExternalGameUrl("https://arcade.example.org/bad url", allowlist).reason, "invalid_url");

  const valid = validateExternalGameUrl("https://arcade.example.org/starlight", allowlist);
  assert.equal(valid.ok, true);
  assert.equal(valid.host, "arcade.example.org");
  assert.equal(valid.href, "https://arcade.example.org/starlight");

  // Default catalog ships only local placeholders & inactive partner slot.
  const def = buildArcadeCatalog();
  assert.equal(def.launchableCount, 0);
  assert.ok(def.placeholderCount >= 3);
  assert.ok(def.games.every((g) => g.launchable === false && g.url === null));
  const partnerPlaceholder = def.games.find((g) => g.provider === "project963");
  assert.ok(partnerPlaceholder);
  assert.equal(partnerPlaceholder.status, "partner_disabled");

  // Unapproved or unpermitted entries stay non-launchable.
  const pending = normalizeArcadeGame(
    { id: "g1", title: "Test", url: "https://arcade.example.org/g1", approved: false, creatorPermission: true },
    { allowlistOrigins: allowlist },
  );
  assert.equal(pending.launchable, false);
  assert.equal(pending.status, "pending_approval");
  assert.equal(pending.url, null);

  const noPerm = normalizeArcadeGame(
    { id: "g2", title: "Test", url: "https://arcade.example.org/g2", approved: true, creatorPermission: false },
    { allowlistOrigins: allowlist },
  );
  assert.equal(noPerm.launchable, false);
  assert.equal(noPerm.status, "permission_required");

  // Approved + permitted + allowlisted entry becomes safely launchable in a separate tab.
  const approved = normalizeArcadeGame(
    {
      id: "starlight-web",
      title: "Starlight Web",
      station: "starlight",
      url: "https://arcade.example.org/starlight",
      approved: true,
      creatorPermission: true,
      modes: ["Solo", "Co-op"],
    },
    { allowlistOrigins: allowlist },
  );
  assert.equal(approved.launchable, true);
  assert.equal(approved.host, "arcade.example.org");
  const plan = prepareExternalLaunch(approved, allowlist);
  assert.equal(plan.ok, true);
  assert.equal(plan.target, "_blank");
  assert.equal(plan.features, "noopener,noreferrer");
  assert.match(plan.notice, /separate browser tab/i);
  assert.match(plan.notice, /Rivet session stays preserved/i);
  // Revoking allowlist blocks launch even on a previously normalized game.
  assert.equal(prepareExternalLaunch(approved, []).ok, false);
  // noopener/noreferrer may return null even for a successfully opened tab.
  const calls = [];
  assert.deepEqual(requestExternalArcadeTab(plan, (...args) => { calls.push(args); return null; }), { ok: true, requested: true });
  assert.deepEqual(calls, [[plan.url, "_blank", "noopener,noreferrer"]]);
  assert.equal(requestExternalArcadeTab(plan, () => { throw new Error("unavailable"); }).ok, false);
  assert.equal(requestExternalArcadeTab({ ok: false }, () => assert.fail("must not open")).ok, false);
});

test("future Project963 provider contract validates version, approval and permission gates", () => {
  assert.equal(validateArcadeCatalogProvider(null).ok, false);
  assert.equal(validateArcadeCatalogProvider({ version: "wrong/1" }).ok, false);
  assert.equal(
    validateArcadeCatalogProvider({
      version: ARCADE_CATALOG_VERSION,
      id: "project963",
      label: "Project963 Arcade",
      creatorPermission: false,
      operatorApproved: true,
      games: [],
    }).ok,
    false,
  );
  const provider = {
    version: ARCADE_CATALOG_VERSION,
    id: "project963",
    label: "Project963 Public Arcade",
    creatorPermission: true,
    operatorApproved: true,
    games: [
      { id: "p963-demo", title: "963 Neon Drift", url: "https://963.example.org/drift", modes: ["Solo"] },
    ],
  };
  assert.equal(validateArcadeCatalogProvider(provider).ok, true);

  // Disabled when PROJECT963_ENABLED is false.
  const offCatalog = buildArcadeCatalog({
    ALLOWLIST_ORIGINS: ["https://963.example.org"],
    PROJECT963_ENABLED: false,
    PROJECT963: provider,
  });
  assert.equal(offCatalog.launchableCount, 0);

  // Enabled only when flag, provider contract, permission, approval & HTTPS allowlist all pass.
  const onCatalog = buildArcadeCatalog({
    ALLOWLIST_ORIGINS: ["https://963.example.org"],
    PROJECT963_ENABLED: true,
    PROJECT963: provider,
  });
  assert.equal(onCatalog.launchableCount, 1);
  const game = onCatalog.games.find((g) => g.id === "p963-demo");
  assert.ok(game);
  assert.equal(game.launchable, true);
  assert.equal(game.station, "project963");
  assert.equal(game.host, "963.example.org");
});

// ---------- Meetup lobby & optional friendly challenges ----------

test("meetup summary filters to verified arcade occupants and friendly challenges work deterministically", () => {
  const insidePos = arcadeLocalToWorld({ x: 0, y: 0.02, z: -9.6 });
  const outsidePos = arcadeLocalToWorld({ x: 0, y: 0, z: 5.5 });
  const meetup = arcadeMeetupSummary({
    players: [
      { name: "Alice", pos: insidePos },
      { name: "Bob", pos: outsidePos },
      { name: "Grommet [AI]", pos: arcadeLocalToWorld({ x: -2, y: 0.02, z: -7 }) },
    ],
    notice: "Friday Pinball Night at 8pm",
  });
  assert.equal(meetup.count, 2);
  assert.deepEqual(meetup.names, ["Alice", "Grommet [AI]"]);
  assert.equal(meetup.notice, "Friday Pinball Night at 8pm");

  const msg = buildMeetHereMessage("Come play @everyone @here!");
  assert.equal(msg.includes("@everyone"), false);
  assert.equal(msg.includes("@here"), false);
  assert.match(msg, /#poi=circus-arcade/);

  // Floor tour zones.
  for (const zone of ARCADE_FLOOR_ZONES) {
    const wp = arcadeLocalToWorld({ x: zone.x, y: 0.02, z: zone.z });
    assert.equal(arcadeZoneAt(wp)?.id, zone.id, `zone ${zone.id} detected`);
  }
  assert.equal(arcadeZoneAt(outsidePos), null);

  // Neon Sequence Sprint challenge.
  const challenge = createNeonChallenge(6201);
  const s0 = challenge.start(2);
  assert.equal(s0.status, "ready");
  assert.equal(s0.best, 2);
  assert.equal(s0.sequence.length, 3);
  for (let i = 0; i < s0.sequence.length; i++) {
    const res = challenge.press(s0.sequence[i]);
    assert.equal(res.ok, true);
    assert.equal(res.outcome, i === s0.sequence.length - 1 ? "round_clear" : "step");
  }
  assert.equal(challenge.snapshot().score, 1);
  assert.equal(challenge.snapshot().sequence.length, 4);
  const wrongPad = (challenge.snapshot().sequence[0] + 1) % NEON_PADS.length;
  const miss = challenge.press(wrongPad);
  assert.equal(miss.ok, false);
  assert.equal(miss.outcome, "miss");
  assert.equal(challenge.snapshot().status, "failed");
});

// ---------- Walkable interior, collision, seating & spawn recovery ----------

test("a player walks through the real arcade door to every cabinet bank, pinball alley, lounge stool and back out", () => {
  const world = arcadeWorld();
  const physics = world.physics;
  const handles = world.interiorPhysics.get(ROOM.id);
  const doorHandle = handles.get("door");
  const state = new InteriorState([ROOM]);

  // Verify solid walls, cabinets, pinball tables and holo-table.
  for (const cab of ARCADE_CABINETS) {
    const p = arcadeLocalToWorld({ x: cab.x, y: 0.8, z: cab.z });
    assert.equal(physics.solidAt(p.x, p.y, p.z), true, `cabinet collider ${cab.id}`);
  }
  for (const pin of ARCADE_PINBALLS) {
    const p = arcadeLocalToWorld({ x: pin.x, y: 0.8, z: pin.z });
    assert.equal(physics.solidAt(p.x, p.y, p.z), true, `pinball collider ${pin.id}`);
  }
  const tableCenter = arcadeLocalToWorld({ x: 0, y: 0.5, z: -9.6 });
  assert.equal(physics.solidAt(tableCenter.x, tableCenter.y, tableCenter.z), true, "holo-table is solid");

  // Ceiling clamps head height.
  const spawn = localToWorld(ROOM, ROOM.exteriorSpawn);
  const player = new Player(physics, NO_TRAIN);
  player.teleport(spawn.x, physics.ground(spawn.x, spawn.z, 0.5), spawn.z, ROOM.origin.yaw + ROOM.exteriorSpawn.yaw);

  // Route through the doorway to every anchor and lounge stand spot, then back outside.
  const stops = [
    ...ROOM.anchors.map((a) => ({ label: a.id, local: { x: a.x, z: a.z } })),
    ...ARCADE_SEATS.map((s) => ({ label: s.id, local: { x: s.stand.x, z: s.stand.z } })),
  ];
  for (const stop of stops) {
    const target = arcadeLocalToWorld(stop.local);
    const plan = planInteriorPath(physics, player.pos, target, [ROOM], findPath);
    assert.equal(plan?.ok, true, `path to ${stop.label}`);
    walkRoute(player, physics, plan.points, state, ROOM, doorHandle);
    assert.equal(arcadeContains(player.pos), true, `inside at ${stop.label}`);
  }

  // Test interaction detection at anchors & sitting/standing on all 4 stools.
  for (const anchor of ROOM.anchors) {
    const wp = arcadeLocalToWorld({ x: anchor.x, y: ROOM.floorY, z: anchor.z });
    const hit = interiorInteraction(wp, { rooms: [ROOM], doorFor: (id) => state.door(id) });
    assert.equal(hit?.kind, "arcade", `anchor ${anchor.id} returns arcade action`);
    assert.equal(hit?.anchorId, anchor.id);
  }
  for (const seat of ARCADE_SEATS) {
    const pose = seatPose(ROOM, seat.id);
    assert.ok(pose);
    const seatHandle = handles.get(seat.collider);
    assert.equal(seatHandle.enabled, true);
    const hit = interiorInteraction(pose.standWorld, { rooms: [ROOM], doorFor: (id) => state.door(id) });
    assert.equal(hit?.kind, "seat", `seat ${seat.id} promptable`);
    seatHandle.enabled = false;
    player.sitAt(pose.seatWorld.x, pose.seatWorld.y, pose.seatWorld.z, pose.yaw);
    const standHit = interiorInteraction(player.pos, { rooms: [ROOM], seated: { roomId: ROOM.id, seatId: seat.id } });
    assert.equal(standHit?.kind, "stand");
    seatHandle.enabled = true;
    player.standAt(pose.standWorld.x, pose.standWorld.y, pose.standWorld.z, pose.standYaw);
  }

  // Walk back out through the doorway.
  const exitPlan = planInteriorPath(physics, player.pos, spawn, [ROOM], findPath);
  assert.equal(exitPlan?.ok, true, "path back outside");
  walkRoute(player, physics, exitPlan.points, state, ROOM, doorHandle);
  assert.equal(arcadeContains(player.pos), false, "walked outside through the real door");

  // Reconnect/refresh spawn recovery restores safely inside the arcade.
  const recovered = recoverInteriorSpawn(physics, { roomId: ROOM.id }, [ROOM]);
  assert.equal(recovered?.safe, "interior");
  assert.equal(recovered?.roomId, ROOM.id);
  assert.equal(arcadeContains(recovered), true);
});

// ---------- Lazy Foundry loading, ArcadeView budgets, culling & Cinematic lamps ----------

test("arcade reuses lazy Foundry assets, scales for mobile/reduced-motion, culls far away and feeds Cinematic lamps", async () => {
  const scene = new T.Scene();
  const world = arcadeWorld();
  const sys = createInteriorSystem({
    scene,
    world,
    touch: false,
    tier: "medium",
    fetchImpl: localFetch,
    imageLoader: null,
    rooms: [ROOM],
  });

  // Far away: nothing loaded yet.
  sys.update(0.016, { camera: { position: { x: 0, y: 2, z: 0 } }, player: { x: 0, y: 0, z: 0 }, active: true });
  assert.equal(sys.diagnostics().rooms[0].loaded, false);
  assert.equal(sys.diagnostics().rooms[0].culled, true);

  // Inside: lazily loads all 3 arcade Foundry assets and instances them.
  const insidePt = arcadeLocalToWorld({ x: 0, y: 0.02, z: -8 });
  sys.update(0.016, { camera: { position: insidePt }, player: insidePt, night: 0.7, active: true });
  await sys.whenAssetsReady();
  sys.update(0.016, { camera: { position: insidePt }, player: insidePt, night: 0.7, active: true });
  const diag = sys.diagnostics().rooms[0];
  assert.equal(diag.loaded, true);
  assert.equal(diag.inside, true);
  assert.equal(diag.fallback, false);
  for (const id of ["arcade_cabinet", "pinball_table", "arcade_stool"]) {
    assert.ok(diag.lods.some((l) => l.startsWith(id)), `loaded ${id}`);
  }
  assert.ok(sys.lamps.length >= 4, "interior lights exposed to Cinematic");

  // Walk far away: props unload and GPU memory is released.
  sys.update(0.016, { camera: { position: { x: -60, y: 2, z: -60 } }, player: { x: -60, y: 0, z: -60 }, active: true });
  assert.equal(sys.diagnostics().rooms[0].loaded, false);
  sys.dispose();

  // ArcadeView: quality tiers, touch scaling, reduced motion, culling, lamps & disposal.
  const lowTouch = arcadeBudget("low", { touch: true });
  const highDesk = arcadeBudget("high", { touch: false });
  assert.ok(lowTouch.lights <= highDesk.lights);
  assert.ok(lowTouch.screenFps < highDesk.screenFps);
  assert.equal(lowTouch.particles, 0);
  assert.ok(highDesk.particles > 0);
  assert.equal(lowTouch.shadows, false);

  const view = new ArcadeView({ scene: new T.Scene(), world, touch: false, tier: "high" });
  const farDiag = view.update(0.016, { camera: { position: { x: -50, y: 2, z: -50 } }, active: true });
  assert.equal(farDiag.culled, true);
  assert.equal(view.lamps.length, 0);

  const nearDiag = view.update(0.05, { camera: { position: insidePt }, night: 0.8, active: true, calm: false });
  assert.equal(nearDiag.visible, true);
  assert.equal(nearDiag.screens, ARCADE_CABINETS.length);
  assert.ok(nearDiag.lights >= 3);
  assert.ok(view.lamps.length >= 3, "ArcadeView exposes neon accent lamps to Cinematic");

  // Reduced motion keeps crown & holo-prism calm.
  const crownRotBefore = view.neonCrown.rotation.y;
  view.update(0.05, { camera: { position: insidePt }, night: 0.8, active: true, calm: true });
  assert.equal(view.neonCrown.rotation.y, crownRotBefore, "reduced motion pauses crown spin");
  assert.equal(view.holoPrism.position.y, 1.52, "reduced motion pauses holo-prism bob");

  view.setQuality("low", { touch: true });
  const mobileDiag = view.diagnostics();
  assert.equal(mobileDiag.particles, 0);
  assert.ok(mobileDiag.marqueeBulbs < 20);
  view.dispose();
});

// ---------- Positional electronic audio ----------

test("arcade ambience is positional, calms under reduced motion and respects Sound Off", async () => {
  const insidePt = arcadeLocalToWorld({ x: 0, y: 1.5, z: -9.6 });
  const nearOut = arcadeLocalToWorld({ x: 0, y: 1.5, z: 12 });
  const farOut = { x: -60, y: 1.5, z: -60 };

  const inside = arcadeAudioLevels(insidePt, { inside: true });
  const outside = arcadeAudioLevels(nearOut, { inside: false });
  const far = arcadeAudioLevels(farOut, { inside: false });
  const muted = arcadeAudioLevels(insidePt, { inside: true, muted: true });
  const calm = arcadeAudioLevels(insidePt, { inside: true, calm: true });

  assert.ok(inside.ambience > outside.ambience && outside.ambience > 0);
  assert.ok(inside.synth > calm.synth);
  assert.equal(far.ambience, 0);
  assert.equal(far.synth, 0);
  assert.equal(muted.ambience, 0);
  assert.equal(muted.synth, 0);
  assert.equal(ARCADE_AUDIO.nearMetres < ARCADE_AUDIO.farMetres, true);

  // Test real sound.arcade() voice creation, mute and cleanup with a fake WebAudio context.
  const sound = await import("../../js/sound.js");
  let time = 1;
  let oscillators = 0;
  let stopped = 0;
  const param = (v = 0) => ({ value: v, setValueAtTime(x) { this.value = x; }, setTargetAtTime(x) { this.value = x; }, exponentialRampToValueAtTime(x) { this.value = x; } });
  const fakeNode = () => ({ gain: param(0), frequency: param(440), Q: param(1), connect(d) { return d; }, disconnect() {}, start() {}, stop() { stopped += 1; } });
  globalThis.window = {
    AudioContext: class {
      get currentTime() { return time; }
      get sampleRate() { return 8000; }
      get state() { return "running"; }
      get destination() { return {}; }
      createGain() { return fakeNode(); }
      createBiquadFilter() { return fakeNode(); }
      createBuffer(_c, len) { return { duration: len / 8000, getChannelData: () => new Float32Array(len) }; }
      createBufferSource() { return fakeNode(); }
      createOscillator() { oscillators += 1; return fakeNode(); }
      createDynamicsCompressor() { return { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect(d) { return d; }, disconnect() {} }; }
    },
  };
  sound.startSound(false);
  sound.arcade(inside);
  const created = oscillators;
  assert.equal(created, 2, "pad and arpeggio voices created once");
  time += 1;
  sound.arcade(inside);
  assert.equal(oscillators, created, "voices reused across frames");
  sound.setMuted(true);
  sound.arcade(inside);
  time += 5;
  sound.arcade(inside);
  assert.ok(stopped >= 2, "muted ambience stops and releases voices");
  sound.setMuted(false);
});

// ---------- Coexistence with all other optional venues ----------

test("the arcade coexists cleanly with Grommet's Grooves, The Mechanical Theatre, Trail and Asset Foundry", () => {
  const world = new World(new T.Scene(), {
    touch: true,
    month: 6,
    interiors: true,
    theatre: true,
    arcade: true,
    venues: [theatreVenue(), arcadeVenue(), trailVenue(terrain), foundryVenue()],
  });
  assert.ok(world.interiorPhysics.has("grommet-grooves"));
  assert.ok(world.interiorPhysics.has(THEATRE_INTERIOR.id));
  assert.ok(world.interiorPhysics.has(ROOM.id));
  // Verify clear separation between Arcade, Theatre and Asset Foundry.
  const arcadeCenter = arcadeLocalToWorld(ROOM.centerLocal);
  const theatreCenter = localToWorld(THEATRE_INTERIOR, THEATRE_INTERIOR.centerLocal);
  assert.ok(Math.hypot(arcadeCenter.x - theatreCenter.x, arcadeCenter.z - theatreCenter.z) > 65);
  assert.ok(Math.hypot(arcadeCenter.x - 77, arcadeCenter.z - 77) > 35);
  // Entrances are clear of solid obstacles.
  for (const pt of [ARCADE.entrance, THEATRE.entrance]) {
    const y = world.physics.ground(pt.x, pt.z, 1);
    assert.equal(world.physics.collide({ x: pt.x, y, z: pt.z }, 0.34, 1.75), false, `entrance clear at ${pt.x},${pt.z}`);
  }
});

// ---------- Panel refresh focus safety & AI resident human_only enforcement ----------

test("arcade panel refresh preserves catalog DOM nodes and updates the return banner on launch", () => {
  const prevDoc = globalThis.document;
  const makeNode = (tag) => {
    const node = {
      tagName: tag.toUpperCase(),
      className: "",
      _text: "",
      textWrites: 0,
      get textContent() { return this._text; },
      set textContent(value) { this._text = value; this.textWrites++; },
      hidden: false,
      disabled: false,
      value: "",
      attrs: {},
      listeners: {},
      children: [],
      classList: { toggle() {} },
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = [...items]; },
      findAll(pred, out = []) {
        if (pred(this)) out.push(this);
        for (const c of this.children) if (c && typeof c === "object" && c.findAll) c.findAll(pred, out);
        return out;
      },
    };
    return node;
  };
  globalThis.document = {
    createElement: (tag) => makeNode(tag),
    createTextNode: (text) => String(text),
  };
  try {
    const catalog = buildArcadeCatalog({
      ALLOWLIST_ORIGINS: ["https://arcade.example.org"],
      CATALOG: [
        {
          id: "starlight-web",
          title: "Starlight Web",
          station: "starlight",
          url: "https://arcade.example.org/starlight",
          approved: true,
          creatorPermission: true,
        },
      ],
    });
    let returnStatus = null;
    let bestSequence = 0;
    const panel = createArcadePanel({
      catalog,
      getReturnStatus: () => returnStatus,
      getProgress: () => ({ bestSequence, visitedZones: [], loungeWaved: false }),
      onMeetHere: () => ({ ok: true }),
      onLaunch: (plan, game) => {
        returnStatus = { title: game.title, host: plan.host, launchedAt: Date.now(), returned: false };
        return { ok: true, requested: true };
      },
    });
    const cardsBefore = panel.node.findAll((n) => n.className.includes("arcade-card"));
    const launchBefore = panel.node.findAll((n) => n.className.includes("arcade-launch-btn"))[0];
    assert.ok(cardsBefore.length >= 1 && launchBefore);

    // Periodic timer refresh must not tear down catalog cards or launch button.
    panel.refresh();
    const cardsAfter = panel.node.findAll((n) => n.className.includes("arcade-card"));
    const launchAfter = panel.node.findAll((n) => n.className.includes("arcade-launch-btn"))[0];
    assert.strictEqual(cardsAfter[0], cardsBefore[0], "catalog card DOM node preserved across refresh");
    assert.strictEqual(launchAfter, launchBefore, "launch button DOM node preserved across refresh");

    // Launching immediately reveals the return banner without waiting for a timer tick.
    const banner = panel.node.findAll((n) => n.className === "arcade-return")[0];
    assert.equal(banner.hidden, true);
    launchAfter.listeners.click[0]();
    assert.equal(banner.hidden, false);
    assert.match(banner.textContent, /arcade\.example\.org/);

    // Returning updates the banner while keeping the catalog buttons intact.
    const launchPostClick = panel.node.findAll((n) => n.className.includes("arcade-launch-btn"))[0];
    returnStatus.returned = true;
    panel.refresh();
    assert.match(banner.textContent, /Back in Meistro’s Circus Arcade/);
    assert.strictEqual(
      panel.node.findAll((n) => n.className.includes("arcade-launch-btn"))[0],
      launchPostClick,
      "launch button preserved when return banner updates",
    );
    // Repeated timer ticks must not re-announce identical live status text.
    const count = (n) => n.textWrites;
    const bannerWrites = count(banner);
    panel.refresh(); panel.refresh();
    assert.equal(count(banner), bannerWrites);
    const button = (label) => panel.node.findAll((n) => n.tagName === "BUTTON" && n.children.includes(label))[0];
    button("Meetup Lounge").listeners.click[0]();
    button('Post "Meet Here" in Town Chat').listeners.click[0]();
    const feedback = panel.node.findAll((n) => n.className === "arcade-feedback ok" && n.textContent.includes("Posted"))[0];
    assert.match(feedback.textContent, /Posted/);
    const feedbackWrites = count(feedback);
    panel.refresh(); panel.refresh();
    assert.equal(count(feedback), feedbackWrites);
    button("Challenges").listeners.click[0]();
    const status = panel.node.findAll((n) => n.className === "arcade-status")[0];
    const cue = panel.node.findAll((n) => n.className === "arcade-pattern-cue")[0];
    const statusWrites = count(status), cueWrites = count(cue);
    panel.refresh(); panel.refresh();
    assert.equal(count(status), statusWrites);
    assert.equal(count(cue), cueWrites);
    bestSequence = 4;
    panel.refresh();
    assert.match(status.textContent, /4/);
    assert.equal(count(status), statusWrites + 1);
    panel.refresh();
    assert.equal(count(status), statusWrites + 1);
    panel.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test("AI resident interact on arcade and converse anchors routes to interactInterior and fails closed with human_only", () => {
  const world = arcadeWorld();
  const player = new Player(world.physics, NO_TRAIN);
  const pos = arcadeLocalToWorld({ x: -1.55, y: ROOM.floorY, z: -17.6 });
  player.teleport(pos.x, pos.y, pos.z, 0);

  let currentTarget = { kind: "arcade", roomId: ROOM.id, anchorId: "pinball-alley", action: "arcade" };
  const seen = [];
  const controller = new AgentController({
    name: "Grommet",
    capabilities: ["interact"],
    patrolEnabled: false,
    ops: {
      player,
      physics: world.physics,
      region: () => "surface",
      hatchAvailable: () => false,
      interiorTarget: () => currentTarget,
      interactInterior: (target) => {
        seen.push(target.kind);
        if (target.kind === "arcade" || target.kind === "converse") return { ok: false, error: "human_only" };
        return { ok: true };
      },
      leaveCavern: () => assert.fail("must not fall through to leaveCavern"),
    },
  });

  const autoArcade = controller.execute({ action: "interact", target: "auto" });
  assert.equal(autoArcade.ok, false);
  assert.equal(autoArcade.error, "human_only");
  assert.equal(autoArcade.target, "arcade");

  const explicitArcade = controller.execute({ action: "interact", target: "arcade" });
  assert.equal(explicitArcade.ok, false);
  assert.equal(explicitArcade.error, "human_only");
  assert.equal(explicitArcade.target, "arcade");

  currentTarget = { kind: "converse", roomId: "grommet-grooves", anchorId: "counter", action: "converse" };
  const autoConverse = controller.execute({ action: "interact", target: "auto" });
  assert.equal(autoConverse.ok, false);
  assert.equal(autoConverse.error, "human_only");
  assert.equal(autoConverse.target, "converse");

  assert.deepEqual(seen, ["arcade", "arcade", "converse"]);
});
