// filename: server/test/v140-whispering-creek-trail.test.js
// Whispering Creek Trail (issue #73): optional place, reshaped ground, path
// connectivity and return, footbridge, shoreline, audio distance and budgets.
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../../vendor/three.js";
import { featureEnabled } from "../../js/environment.js";
import {
  TRAIL,
  TRAIL_AUDIO,
  TRAIL_DIG,
  TRAIL_GRID,
  TRAIL_PATHS,
  TRAIL_ROUTES,
  TrailField,
  constructedHeight,
  distanceGain,
  distanceToTrail,
  FALL_FACE_END_Z,
  outletX,
  poolRadius,
  sampleRoute,
  streamSurface,
  trailAudioLevels,
  trailBudget,
  trailClearAt,
  trailIndex,
} from "../../js/trail-core.js";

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
const { World, EDGE, terrain } = await import("../../js/world.js");
const { Player } = await import("../../js/player.js");
const { trailVenue, TrailView } = await import("../../js/whispering-trail.js");
const places = await import("../../js/attractions.js");
const map = await import("../../js/town-map.js");

const train = { cars: [], carAt: () => -1 };
const venue = trailVenue(terrain);
const world = new World(new T.Scene(), { touch: true, month: 5, venues: [venue] });

function walk(from, to, seconds = 12, run = false) {
  const p = new Player(world.physics, train);
  p.teleport(from.x, from.y ?? world.physics.ground(from.x, from.z, 2), from.z);
  for (let i = 0; i < seconds * 30; i++) {
    const dx = to.x - p.pos.x;
    const dz = to.z - p.pos.z;
    if (Math.hypot(dx, dz) < 0.4) break;
    p.cam.yaw = Math.atan2(dx, dz);
    p.update(1 / 30, { x: 0, y: 1, run, jump: false });
  }
  return { x: p.pos.x, y: p.pos.y, z: p.pos.z };
}
const walkRoute = (points, start = null) => {
  let at = start ?? { x: points[0][0], z: points[0][1] };
  for (const [x, z] of points) at = walk(at, { x, z });
  return at;
};

// ---------- The optional place ----------

test("the trail is off by default and opens only with its feature flag", () => {
  assert.equal(featureEnabled({ FEATURES: {} }, "TRAIL"), false);
  assert.equal(featureEnabled({ FEATURES: { TRAIL: true } }, "TRAIL"), true);
  places.openAttractions(() => false);
  assert.equal(places.getAttraction(TRAIL.id), null);
  assert.equal(places.OPEN_ATTRACTIONS_COUNT ?? 0, 0);
  const opened = places.openAttractions((f) => f === "TRAIL");
  assert.deepEqual(opened.map((a) => a.id), [TRAIL.id]);
  const found = places.getAttraction(TRAIL.id);
  assert.ok(found);
  assert.equal(found.kind, "trail");
  assert.equal(found.feature, "TRAIL");
  assert.ok(Math.hypot(found.entrance.x - TRAIL.trailhead.x, found.entrance.z - TRAIL.trailhead.z) < 0.01);
  assert.ok(found.mapPoints.some((p) => Math.hypot(p.x - TRAIL.overlook.x, p.z - TRAIL.overlook.z) < 0.01));
  assert.ok(found.mapPoints.some((p) => Math.hypot(p.x - TRAIL.waterfall.x, p.z - TRAIL.waterfall.z) < 0.01));
});

test("the town map widens to take in the whole trail and waypoint works", () => {
  const usual = { ...map.TOWN_MAP_BOUNDS };
  places.openAttractions((f) => f === "TRAIL");
  const opened = [places.getAttraction(TRAIL.id)];
  map.includeOnMap(opened.flatMap((a) => [a.entrance, ...(a.mapPoints ?? [])]));
  assert.ok(map.TOWN_MAP_BOUNDS.minZ < TRAIL.waterfall.z - 5, "the falls are on the map");
  assert.ok(map.TOWN_MAP_BOUNDS.maxX >= TRAIL.trailhead.x, "the trailhead is on the map");
  assert.ok(map.TOWN_MAP_BOUNDS.minX === usual.minX && map.TOWN_MAP_BOUNDS.maxZ === usual.maxZ);
  const nav = places.createNavigationState();
  assert.equal(places.setWaypoint(nav, TRAIL.id), true);
  const near = places.updateWaypoint(nav, { x: TRAIL.trailhead.x + 1, z: TRAIL.trailhead.z });
  assert.equal(near.arrived.id, TRAIL.id);
  assert.equal(nav.waypointId, null);
  const far = places.updateWaypoint(places.setWaypoint(nav, TRAIL.id) && nav, { x: 0, z: 0 });
  assert.ok(far.distance > 50);
});

// ---------- The ground ----------

test("the reshaped square is whole town ground squares and meets the old ground exactly", () => {
  const base = -210;
  for (const v of [TRAIL_DIG.x0, TRAIL_DIG.x1, TRAIL_DIG.z0, TRAIL_DIG.z1]) assert.ok(Math.abs((v - base) / 2.8 - Math.round((v - base) / 2.8)) < 1e-9, `${v}`);
  const f = venue.field;
  const gridBase = 2.8;
  const edgeHeight = (x, z) => {
    if (z === TRAIL_DIG.z0 || z === TRAIL_DIG.z1) {
      const xa = TRAIL_DIG.x0 + Math.min(TRAIL_DIG.x1 - TRAIL_DIG.x0 - gridBase, Math.floor((x - TRAIL_DIG.x0) / gridBase) * gridBase);
      const t = (x - xa) / gridBase;
      return terrain(xa, z) * (1 - t) + terrain(xa + gridBase, z) * t;
    }
    const za = TRAIL_DIG.z0 + Math.min(TRAIL_DIG.z1 - TRAIL_DIG.z0 - gridBase, Math.floor((z - TRAIL_DIG.z0) / gridBase) * gridBase);
    const t = (z - za) / gridBase;
    return terrain(x, za) * (1 - t) + terrain(x, za + gridBase) * t;
  };
  for (let t = 0; t <= 1.0001; t += 0.05) {
    for (const [x, z] of [
      [TRAIL_DIG.x0, TRAIL_DIG.z0 + (TRAIL_DIG.z1 - TRAIL_DIG.z0) * t],
      [TRAIL_DIG.x1, TRAIL_DIG.z0 + (TRAIL_DIG.z1 - TRAIL_DIG.z0) * t],
      [TRAIL_DIG.x0 + (TRAIL_DIG.x1 - TRAIL_DIG.x0) * t, TRAIL_DIG.z0],
      [TRAIL_DIG.x0 + (TRAIL_DIG.x1 - TRAIL_DIG.x0) * t, TRAIL_DIG.z1],
    ]) {
      assert.ok(Math.abs(f.height(x, z) - edgeHeight(x, z)) < 0.01, `edge at ${x.toFixed(1)},${z.toFixed(1)}`);
    }
  }
  for (const [x, z] of [[93.5, -79.5], [94, -95], [89, -80], [104, -79]]) {
    assert.ok(Math.abs(world.physics.terrain(x, z) - f.height(x, z)) < 1e-9);
  }
});

test("the plunge pool holds water, the shore is dry, and the falls drop from a high shelf", () => {
  const f = venue.field;
  const center = f.height(TRAIL.pool.x, TRAIL.pool.z);
  assert.ok(center < TRAIL.pool.level - 0.6, `pool depth ${center}`);
  assert.ok(f.height(TRAIL.pool.x + TRAIL.pool.rx * 1.45, TRAIL.pool.z) > TRAIL.pool.level + 0.1);
  assert.ok(f.height(TRAIL.pool.x - TRAIL.pool.rx * 1.45, TRAIL.pool.z) > TRAIL.pool.level + 0.1);
  const lip = f.height(TRAIL.waterfallLip.x, TRAIL.waterfallLip.z + 0.1);
  const upper = f.height(TRAIL.waterfallLip.x, -96);
  assert.ok(upper > TRAIL.waterfallLip.y - 0.4, `upstream ground ${upper}`);
  assert.ok(lip > TRAIL.pool.level + 1.5, `lip at ${lip}`);
  assert.ok(f.height(TRAIL.waterfall.x, FALL_FACE_END_Z + 0.15) < TRAIL.pool.level + 0.15, "the fall meets the pool");
  // The outlet stream is below its own water and joins the town creek.
  for (const z of [-61, -59, -57, -55, -54]) {
    const x = outletX(z);
    assert.ok(f.height(x, z) < streamSurface(z) + 0.02, `channel at ${z}: ${f.height(x, z)} vs ${streamSurface(z)}`);
  }
  // Nothing in the reshaped ground jumps like a wall, and all heights are finite.
  for (let j = 0; j < TRAIL_GRID.nz; j++)
    for (let i = 0; i < TRAIL_GRID.nx; i++) {
      const q = i + j * TRAIL_GRID.row;
      const h = f.h[q];
      assert.ok(Number.isFinite(h));
      assert.ok(Math.abs(h - f.h[q + 1]) < 1.7 && Math.abs(h - f.h[q + TRAIL_GRID.row]) < 1.7);
    }
});

test("drawn ground, walked ground and every triangle agree", () => {
  const scene = new T.Scene();
  const view = new TrailView(scene, { touch: true, field: venue.field, material: world.mats.matte, ground: world.physics.terrain });
  const p = view.earth.geometry.attributes.position;
  assert.equal(p.count, TRAIL_GRID.row * (TRAIL_GRID.nz + 1));
  for (let i = 0; i < p.count; i++) {
    assert.ok(Math.abs(venue.field.height(p.getX(i), p.getZ(i)) - p.getY(i)) < 0.002);
  }
  assert.equal(view.earth.geometry.index.count, trailIndex().length);
  const mesh = world.scene.children.find(
    (o) => o.isMesh && o.geometry.index && o.geometry.attributes.position.count === 151 * 151,
  );
  assert.ok(mesh, "the town ground is still there");
  const g = mesh.geometry;
  for (let i = 0; i < g.index.count; i += 3) {
    const q = [0, 1, 2].map((k) => g.index.getX(i + k));
    const [x, z] = ["getX", "getZ"].map((f) => q.reduce((s, k) => s + g.attributes.position[f](k), 0) / 3);
    const inside = x > TRAIL_DIG.x0 && x < TRAIL_DIG.x1 && z > TRAIL_DIG.z0 && z < TRAIL_DIG.z1;
    assert.equal(inside, false, "no old ground triangle is left over the reshaped square");
  }
  // The room around the new square still meets it with no step.
  for (let t = -4; t <= 4; t += 0.7) {
    for (const [x, z, dx, dz] of [
      [TRAIL_DIG.x0 + t, TRAIL_DIG.z0, 0, 1],
      [TRAIL_DIG.x1 + t, TRAIL_DIG.z1, 0, -1],
      [TRAIL_DIG.x0, TRAIL_DIG.z0 + t, 1, 0],
      [TRAIL_DIG.x1, TRAIL_DIG.z1 + t, -1, 0],
    ]) {
      const [a, b] = [0.01, -0.01].map((k) => world.physics.terrain(x + dx * k, z + dz * k));
      assert.ok(Math.abs(a - b) < 0.12, `seam at ${x.toFixed(1)},${z.toFixed(1)}`);
    }
  }
});

const constructed = (x, z) => constructedHeight(x, z, terrain(x, z));

test("the trail field is deterministic and the path stays out of the water", () => {
  const a = new TrailField(terrain);
  const b = new TrailField(terrain);
  assert.deepEqual(Array.from(a.h), Array.from(b.h));
  for (const line of Object.values(TRAIL_ROUTES)) {
    for (const [x, z] of sampleRoute(line, 1.0)) {
      assert.ok(Math.hypot(x, z) < EDGE - 2, `inside town bounds: ${x},${z}`);
      assert.ok(poolRadius(x, z) > 1.05, `path stays on the shore: ${x},${z}`);
      assert.equal(trailClearAt(x, z), true);
    }
  }
  for (const [x, z] of TRAIL_PATHS) assert.ok(Math.hypot(x, z) < EDGE);
  assert.ok(Math.abs(constructed(0, 0) - terrain(0, 0)) < 1e-9);
  assert.ok(distanceToTrail(TRAIL.trailhead.x, TRAIL.trailhead.z) < 0.01);
  assert.ok(distanceToTrail(TRAIL.overlook.x, TRAIL.overlook.z) < 0.01);
});

// ---------- Walking there and back ----------

test("two residents walk from town to the falls and back, using the bridges", () => {
  // Start at the town-side end of the existing bridge, then follow the trailhead path.
  let at = { x: 102.0, z: 0 };
  const toHead = walkRoute(TRAIL_ROUTES.trailhead, { x: 102.6, y: 0.2, z: -3.8 });
  assert.ok(Math.hypot(toHead.x - TRAIL.trailhead.x, toHead.z - TRAIL.trailhead.z) < 1.0, JSON.stringify(toHead));
  at = walkRoute(TRAIL_ROUTES.east, toHead);
  assert.ok(Math.hypot(at.x - TRAIL.overlook.x, at.z - TRAIL.overlook.z) < 1.1, `overlook: ${JSON.stringify(at)}`);
  assert.ok(Math.abs(at.y - world.physics.ground(at.x, at.z, at.y)) < 0.3);
  // Down to the new footbridge, across it, up the west bank and over the old bridge.
  const spur = TRAIL_ROUTES.bridgeSpur.slice(1);
  at = walkRoute(spur, at);
  const eastEnd = { x: TRAIL.bridge.x1 - 0.3, z: TRAIL.bridge.z };
  at = walk(at, eastEnd);
  const midBridge = walk(at, { x: (TRAIL.bridge.x0 + TRAIL.bridge.x1) / 2, z: TRAIL.bridge.z }, 14);
  assert.ok(Math.abs(midBridge.y - TRAIL.bridge.deck) < 0.12, `on the footbridge: ${JSON.stringify(midBridge)}`);
  const westEnd = walk(midBridge, { x: TRAIL.bridge.x0 - 1.0, z: TRAIL.bridge.z }, 10);
  assert.ok(Math.hypot(westEnd.x - (TRAIL.bridge.x0 - 1.0), westEnd.z - TRAIL.bridge.z) < 0.7, JSON.stringify(westEnd));
  at = walkRoute(TRAIL_ROUTES.west, westEnd);
  assert.ok(Math.hypot(at.x - 76.8, at.z + 2.4) < 1.3, `west trail end: ${JSON.stringify(at)}`);
  // Round the west end of the old bridge, cross it back east, then along the road to the trailhead.
  for (const [x, z] of [[76.4, -0.8], [79, 0], [90, 0], [102, 0], [108.2, -7.2]]) {
    at = walk(at, { x, z }, 12);
    assert.ok(Math.hypot(at.x - x, at.z - z) < 1.2, `back via ${x},${z}: ${JSON.stringify(at)}`);
  }
  assert.ok(Math.hypot(at.x - TRAIL.trailhead.x, at.z - TRAIL.trailhead.z) < 1.2);
});

test("the footbridge railings keep you on the deck, and the falls foot stays safe", () => {
  const deck = { x: (TRAIL.bridge.x0 + TRAIL.bridge.x1) / 2, z: TRAIL.bridge.z, y: TRAIL.bridge.deck };
  const p = new Player(world.physics, train);
  p.teleport(deck.x, deck.y, deck.z);
  p.cam.yaw = 0; // walk towards +z, into the south railing
  for (let i = 0; i < 90; i++) p.update(1 / 30, { x: 0, y: 1, run: false, jump: false });
  assert.ok(p.pos.z < deck.z + TRAIL.bridge.halfWidth - 0.1, `held by rail: ${p.pos.z}`);
  assert.ok(Math.abs(p.pos.y - deck.y) < 0.12);
  // South of the boulders the pool is shallow enough to wade, and never a trap.
  const water = walk({ x: TRAIL.overlook.x - 4, z: TRAIL.overlook.z }, { x: TRAIL.pool.x + 2, z: TRAIL.pool.z }, 14);
  assert.ok(poolRadius(water.x, water.z) < 1.2);
  assert.ok(water.y > TRAIL.pool.bottom - 0.35 && water.y < TRAIL.pool.level + 0.8);
  // Walking straight at the waterfall stops at the rocks rather than climbing to the shelf.
  const lips = walk({ x: TRAIL.overlook.x, z: TRAIL.overlook.z }, { x: TRAIL.waterfall.x, z: TRAIL.waterfall.z - 2 }, 16);
  assert.ok(lips.y < 1.5, `did not climb the falls: ${JSON.stringify(lips)}`);
  assert.ok(Math.hypot(lips.x, lips.z) < EDGE);
});

test("path furniture and boulders are visible colliders, and town trees still stand clear", () => {
  for (const line of Object.values(TRAIL_ROUTES)) {
    for (const [x, z] of sampleRoute(line, 0.8)) {
      const y = world.physics.ground(x, z, 2);
      assert.equal(world.physics.solidAt(x, y + 1.0, z), false, `path clear at ${x.toFixed(1)},${z.toFixed(1)}`);
    }
  }
  // The trail clears only its own corridor: a tree far from it is still solid in the seeded town.
  assert.equal(trailClearAt(115.2, -30.0), false);
  // The footbridge deck is solid from underneath too, and has railings.
  assert.equal(world.physics.solidAt((TRAIL.bridge.x0 + TRAIL.bridge.x1) / 2, TRAIL.bridge.deck - 0.05, TRAIL.bridge.z), true);
  assert.equal(world.physics.solidAt((TRAIL.bridge.x0 + TRAIL.bridge.x1) / 2, TRAIL.bridge.deck + 0.8, TRAIL.bridge.z + TRAIL.bridge.halfWidth), true);
});

// ---------- Sound, quality and both renderers ----------

test("water sound is positional, bounded and quiet in town", () => {
  const atFalls = trailAudioLevels({ x: TRAIL.waterfall.x + 2, z: TRAIL.waterfall.z + 1 });
  const midPath = trailAudioLevels({ x: 104, z: -40 });
  const atCreek = trailAudioLevels({ x: 90, z: -10 });
  const town = trailAudioLevels({ x: 0, z: 0 });
  for (const l of [atFalls, midPath, atCreek, town]) {
    for (const k of ["creek", "fall", "forest", "birds"]) assert.ok(l[k] >= 0 && l[k] <= 1, `${k}: ${l[k]}`);
  }
  assert.ok(atFalls.fall > midPath.fall && midPath.fall > town.fall, "falls fade with distance");
  assert.ok(atCreek.creek > town.creek, "creek fades with distance");
  assert.ok(town.fall < 0.001 && town.creek < 0.001 && town.forest < 0.001, JSON.stringify(town));
  assert.ok(atFalls.fall > atFalls.creek);
  assert.ok(atFalls.birds < atFalls.forest, "birds give way to the falls");
  assert.equal(distanceGain(TRAIL_AUDIO.fallNear, TRAIL_AUDIO.fallNear, TRAIL_AUDIO.fallFar), 1);
  assert.equal(distanceGain(TRAIL_AUDIO.fallFar, TRAIL_AUDIO.fallNear, TRAIL_AUDIO.fallFar), 0);
  assert.deepEqual(trailAudioLevels(null), { creek: 0, fall: 0, forest: 0, birds: 0, dCreek: Infinity, dFall: Infinity, dTrail: Infinity });
});

test("trail ambience respects Sound Off and the effects mixer", async () => {
  const sound = await import("../../js/sound.js");
  const created = [];
  const param = (v = 0) => ({ value: v, target: v, setTargetAtTime(x) { this.target = x; this.value = x; } });
  const node = (kind, extra = {}) => ({
    kind,
    connections: [],
    connect(dest) { this.connections.push(dest); return dest; },
    disconnect() { this.disconnected = true; },
    ...extra,
  });
  const ctx = {
    currentTime: 10,
    state: "running",
    destination: node("destination"),
    nodes: [],
    async resume() { this.state = "running"; },
    createGain() { const n = node("gain", { gain: param(1) }); this.nodes.push(n); return n; },
    createDynamicsCompressor() { const n = node("compressor", { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }); this.nodes.push(n); return n; },
    createBuffer(channels, length) { return { length, getChannelData: () => new Float32Array(length) }; },
    createBufferSource() { const n = node("bufferSource", { buffer: null, loop: false, loopEnd: 0, started: [], stopped: [] }); n.start = () => n.started.push(true); n.stop = () => n.stopped.push(true); this.nodes.push(n); return n; },
    createBiquadFilter() { const n = node("filter", { type: "lowpass", frequency: param(1000), Q: param(1) }); this.nodes.push(n); return n; },
    createOscillator() { const n = node("oscillator", { frequency: param(440), type: "sine" }); n.start = () => {}; n.stop = () => {}; this.nodes.push(n); return n; },
  };
  globalThis.window = { AudioContext: class { constructor() { return ctx; } } };
  try {
    sound.configureAudio({ muted: false, masterVolume: 1, effectsVolume: 1 });
    sound.startSound(false);
    sound.trail({ creek: 0.5, fall: 0.8, forest: 0.4, birds: 0 });
    const voices = ctx.nodes.filter((n) => n.kind === "gain" && n.connections.some((d) => d === sound.effectsDestination(ctx)));
    assert.equal(voices.length, 4, "creek, falls, rumble and leaves voices");
    assert.ok(voices.every((v) => v.gain.target > 0));
    const before = ctx.nodes.filter((n) => n.kind === "bufferSource").length;
    sound.setMuted(true);
    sound.trail({ creek: 0.5, fall: 0.8, forest: 0.4, birds: 0.5 });
    assert.ok(voices.every((v) => v.gain.target === 0), "Sound Off silences the trail ambience");
    assert.equal(ctx.nodes.filter((n) => n.kind === "oscillator").length, 0, "no birdsong while muted");
    sound.setMuted(false);
    sound.trail({ creek: 0.2, fall: 0.1, forest: 0.2, birds: 0 });
    assert.ok(voices.every((v) => v.gain.target > 0));
    assert.equal(ctx.nodes.filter((n) => n.kind === "bufferSource").length, before, "voices are reused, not rebuilt every frame");
  } finally {
    delete globalThis.window;
  }
});

test("quality tiers scale the trail down cleanly, including reduced motion", () => {
  const low = trailBudget("low");
  const medium = trailBudget("medium");
  const high = trailBudget("high");
  const touch = trailBudget("high", { touch: true });
  assert.ok(low.mist < medium.mist && medium.mist < high.mist);
  assert.ok(low.ferns < medium.ferns && medium.ferns < high.ferns);
  assert.ok(low.fallLayers < high.fallLayers);
  assert.equal(low.shafts, false);
  assert.equal(high.shafts, true);
  assert.equal(touch.shafts, false);
  assert.ok(touch.mist < high.mist && touch.ferns < high.ferns);

  const scene = new T.Scene();
  const view = new TrailView(scene, { touch: false, field: venue.field, material: world.mats.matte, ground: world.physics.terrain });
  const frame = {
    camera: { position: new T.Vector3(TRAIL.overlook.x, 4, TRAIL.overlook.z) },
    now: 5,
    night: 0.2,
    sun: world.sun,
    hemi: world.hemi,
    sky: scene.fog?.color ?? new T.Color("#88aacc"),
    fog: { near: 60, far: 260 },
  };
  for (const tier of ["low", "medium", "high"]) {
    view.setQuality(tier, { cinematic: false });
    const b = trailBudget(tier);
    assert.equal(view.mist.geometry.drawRange.count, b.mist);
    assert.equal(view.ferns.count, Math.min(view.fernsTotal, b.ferns));
    assert.equal(view.fallSheets.filter((m) => m.visible).length, b.fallLayers);
    assert.equal(view.shafts.visible, false);
  }
  view.setQuality("high", { cinematic: true });
  view.update(0.05, { ...frame, calm: false });
  assert.equal(view.shafts.visible, true, "sunbeams are a Cinematic extra at high tier");
  const moving = view.t;
  view.setQuality("high", { cinematic: true });
  view.update(0.05, { ...frame, calm: true });
  assert.ok(view.t - moving < 0.03, "reduced motion slows the water");
  view.setQuality("low", { cinematic: true });
  view.update(0.05, { ...frame, calm: true });
  assert.equal(view.shafts.visible, false);
  assert.ok(view.dynamic.visible);
  view.update(0.05, { ...frame, camera: { position: new T.Vector3(-150, 10, 150) } });
  assert.equal(view.dynamic.visible, false, "far away the wet effects stop drawing");
  assert.equal(view.mist.visible, false);
});

test("the trail keeps both renderers and the town's shared geometry", () => {
  const scene = new T.Scene();
  const view = new TrailView(scene, { touch: true, field: venue.field, material: world.mats.matte, ground: world.physics.terrain });
  assert.equal(view.earth.material, world.mats.matte, "Classic and Cinematic enrich the same ground mesh");
  assert.ok(view.pool.material.transparent && view.pool.material.depthWrite === false);
  assert.ok(view.fallSheets.length >= 3);
  assert.ok(view.fallSheets.every((m) => m.material.blending === T.CustomBlending), "near blending keeps haze behind the water");
  assert.ok(view.group.children.includes(view.earth));
  assert.ok(world.rivets.length > 0 && world.pitches === undefined);
});

test("the real kiosk dispatcher opens a local trail guide and never loads GitHub issues for other places", async () => {
  // Exercise the actual main.js dispatcher with only its UI dependencies stubbed.
  // Importing the full game loop would require browser WebGL and networking.
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const main = readFileSync(new URL("../../js/main.js", import.meta.url), "utf8");
  const start = main.indexOf("function openKiosk(");
  const end = main.indexOf("\nfunction closeKiosk()", start);
  assert.ok(start >= 0 && end > start);
  let modal = null;
  let issues = 0;
  const input = { enabled: true };
  const ctx = {
    inTown: true, kioskModal: { isOpen: false, open: (data) => { modal = data; } },
    mapModal: { isOpen: false }, openPanel: null, document: {}, input,
    $: () => ({}), openKioskId: null, activeKioskKind: null, activeWorldView: null,
    el: (tag, attrs, ...children) => ({ tag, attrs, children }),
    closeKiosk: () => { input.enabled = true; modal = null; },
    updatePoiHud() {}, config: {}, myPass: null, APP_VERSION: "test",
    createWorksKioskView: () => ({ node: {}, loadIssues() { issues++; } }),
    arcadeCatalog: {}, ARCADE: { name: "Meistro’s Circus Arcade" },
    arcadePanelView: null, arcadePanelTimer: null, setInterval: () => 1, clearInterval() {},
    createArcadePanel: (options) => ({ node: { station: options.initialStation }, refresh() {} }),
  };
  const open = runInNewContext("(" + main.slice(start, end) + ")", ctx);
  places.openAttractions((f) => f === "TRAIL");
  open(places.getAttraction(TRAIL.id));
  assert.equal(modal.title, TRAIL.name);
  assert.match(JSON.stringify(modal.content), /waterfall/);
  assert.equal(issues, 0);
  modal.onClose();
  assert.equal(input.enabled, true);
  open({ id: "future-place", kind: "unknown", name: "Future place" });
  assert.equal(modal, null);
  assert.equal(input.enabled, true);
  assert.equal(issues, 0);
  open({ id: "circus-arcade", kind: "arcade", name: ctx.ARCADE.name }, { station: "pinball" });
  assert.equal(modal.title, ctx.ARCADE.name);
  assert.equal(modal.content.station, "pinball");
  assert.equal(issues, 0);
  modal.onClose();
  ctx.arcadeCatalog = null;
  open({ id: "circus-arcade", kind: "arcade", name: ctx.ARCADE.name });
  assert.equal(modal, null, "unconfigured arcade does not strand input or open Works");
  assert.equal(input.enabled, true);
  assert.equal(issues, 0);
  open(places.getAttraction("rivet-works"));
  assert.equal(issues, 1);
  assert.equal(modal.title, "Rivet Works");
});
