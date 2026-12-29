// filename: server/test/v130-blast-pit.test.js
// The Blast Pit (issue #72): the hole stays inside its fence and is the same in
// every browser, everyone can always walk out, and the service decides who throws.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as T from "../../vendor/three.js";
import { seeded } from "../../js/cinematic-core.js";
import { completeLogin, createTestContext, makeClientKey } from "./helpers.js";
import { idKey, worldCall } from "./mission05-helpers.js";
import { loadConfig } from "../src/config.js";
import * as rules from "../src/pit.js";
import { WorldClient } from "../../js/world-client.js";
import {
  DEEPEST, FINDS, PIT, PIT_BLASTS_MAX, PIT_FRESH_MS, PIT_FUSE_MS, PIT_GATE, PIT_REACH, PIT_STAND, PLATFORM, PitField, PitTimeline, aimAlong, aimAt, aimSpot, cubicYards, feet, flight, nearPit, pitBudget, pitCamera, pitIndex, pitStatus, someoneThere,
} from "../../js/pit-core.js";

globalThis.document ??= {
  createElement: () => {
    const context = new Proxy({}, { get: (_t, k) => (k === "measureText" ? (text) => ({ width: String(text).length * 10 }) : k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
    return { width: 0, height: 0, getContext: () => context };
  },
};
const { World, EDGE, terrain } = await import("../../js/world.js");
const { Player } = await import("../../js/player.js");
const { trackDistance } = await import("../../js/train.js");
const { PitView, pitVenue } = await import("../../js/blast-pit.js");
const places = await import("../../js/attractions.js");
const map = await import("../../js/town-map.js");

const ROW = PIT.cells + 1;
const spots = (seed, n, reach = PIT_REACH) => {
  const rand = seeded(seed);
  return Array.from({ length: n }, () => {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand()) * reach;
    return [Math.trunc(Math.cos(a) * d), Math.trunc(Math.sin(a) * d)];
  });
};
const dugOut = (list) => {
  const f = new PitField(terrain);
  for (const [x, z] of list) f.dig(x, z);
  return f;
};
const rim = Array.from({ length: PIT_BLASTS_MAX }, (_, i) => [Math.trunc(Math.cos(i * 0.4) * 97), Math.trunc(Math.sin(i * 0.4) * 97)]);
const WORST = { "one spot": Array(PIT_BLASTS_MAX).fill([0, 0]), "one spot by the rail": Array(PIT_BLASTS_MAX).fill([69, -69]), "all round the edge": rim, scattered: spots(1, PIT_BLASTS_MAX), "far corner": Array(PIT_BLASTS_MAX).fill([-69, 69]) };

// ---------- The hole ----------

test("the page and the service agree on the numbers", () => {
  for (const k of ["PIT_REACH", "PIT_FUSE_MS", "PIT_BLASTS_MAX", "PIT_FRESH_MS"]) assert.equal({ PIT_REACH, PIT_FUSE_MS, PIT_BLASTS_MAX, PIT_FRESH_MS }[k], rules[k], k);
});

test("every browser digs exactly the same hole from the same list", () => {
  for (const seed of [2, 3, 4]) {
    const list = spots(seed, 90);
    const [a, b] = [dugOut(list), dugOut(list)];
    assert.deepEqual(a.h, b.h);
    assert.equal(a.fingerprint(), b.fingerprint());
    assert.notEqual(a.fingerprint(), dugOut(list.slice(0, 89)).fingerprint());
  }
  assert.ok(dugOut(spots(2, 20)).h.every(Number.isInteger));
});

test("each throw makes the hole bigger, until there's nothing left to dig", () => {
  const f = new PitField(terrain);
  let was = f.stats();
  for (let i = 0; i < 6; i++) {
    f.dig(0, 0);
    const now = f.stats();
    assert.ok(now.dug > was.dug + 5 && now.depth > was.depth + 0.3, `throw ${i}: ${JSON.stringify(now)}`);
    was = now;
  }
  assert.ok(was.depth > 4.5);
});

for (const [name, list] of Object.entries(WORST)) {
  test(`however it's dug, it stays in its fence, above its floor and walkable: ${name}`, () => {
    const f = new PitField(terrain);
    const wide = Math.floor(PIT.cell * 1000 * 1.2);
    for (const [n, [x, z]] of list.entries()) {
      f.dig(x, z);
      if (n % 40 !== 39) continue;
      for (let j = 0; j < ROW; j++)
        for (let i = 0; i < ROW; i++) {
          const q = i + j * ROW;
          const r = Math.hypot(i * PIT.cell - PIT.half, j * PIT.cell - PIT.half);
          if (r >= PIT.radius) assert.equal(f.h[q], f.base[q], "ground outside the pit never moves");
          assert.ok(f.base[q] - f.h[q] <= DEEPEST && f.h[q] - f.base[q] <= 420);
          if (i < PIT.cells) assert.ok(Math.abs(f.h[q] - f.h[q + 1]) <= wide + 1, "never a wall");
          if (j < PIT.cells) assert.ok(Math.abs(f.h[q] - f.h[q + ROW]) <= wide + 1, "never a wall");
        }
    }
  });
}

test("refilling puts every last bit back", () => {
  const f = new PitField(terrain);
  const before = f.fingerprint();
  for (const [x, z] of spots(9, 40)) f.dig(x, z);
  assert.notEqual(f.fingerprint(), before);
  f.reset();
  assert.equal(f.fingerprint(), before);
  assert.deepEqual(f.stats(), new PitField(terrain).stats());
});

test("buried things turn up only once the ground over them has gone", () => {
  assert.deepEqual(new PitField(terrain).found(), []);
  for (const find of FINDS) {
    const f = new PitField(terrain);
    let n = 0;
    while (!f.found().includes(find.id) && n++ < 40) f.dig(Math.round(find.x * 10), Math.round(find.z * 10));
    assert.ok(n > 0 && n < 40, `${find.id} after ${n}`);
    assert.ok(f.height(PIT.x + find.x, PIT.z + find.z) < terrain(PIT.x + find.x, PIT.z + find.z) - find.down);
  }
});

// ---------- Screens that hear at different times ----------

const viewOf = (pit, now) => JSON.parse(JSON.stringify(rules.publicPitState(pit, "someone", now, rules.PIT_DEFAULTS)));

test("screens that look at different moments all end up with the same hole", () => {
  const pit = rules.createPitState();
  const rand = seeded(44);
  const screens = Array.from({ length: 4 }, () => new PitTimeline(new PitField(terrain)));
  let now = 5_000_000;
  let throws = 0;
  for (let step = 0; step < 900; step++) {
    now += 200;
    const act = (who, action) => {
      try {
        rules.applyPitAction(pit, who, { ...action, turn: pit.turn, key: idKey(`t${step}${who}`) }, "f", now, rules.PIT_DEFAULTS);
        return true;
      } catch {
        return false;
      }
    };
    if (rand() < 0.3) throws += act(`r${Math.floor(rand() * 5)}`, { act: "throw", x: Math.trunc((rand() - 0.5) * 120), z: Math.trunc((rand() - 0.5) * 120) }) ? 1 : 0;
    if (rand() < 0.004) act("r1", { act: "refill" });
    if (step === 600) rules.rollbackPit(Object.assign(pit, { history: pit.history.length ? pit.history : [{ at: now, blasts: [[1, 2, now - 9e6]] }] }));
    screens.forEach((s, i) => {
      if (rand() < [0.2, 0.05, 0.02, 0.5][i]) s.sync(viewOf(pit, now));
      s.tick(now + [0, 60, -80, 25][i]);
    });
  }
  now += 60_000;
  for (const s of screens) {
    s.sync(viewOf(pit, now));
    s.tick(now);
  }
  assert.ok(throws > 60);
  const prints = screens.map((s) => s.field.fingerprint());
  assert.deepEqual(prints, Array(4).fill(dugOut(pit.blasts).fingerprint()));
});

test("a fresh stick bangs on every screen, an old one just leaves its hole", () => {
  const f = new PitField(terrain);
  const s = new PitTimeline(f);
  const view = { available: true, turn: 1, dug: [10, 10], fresh: [{ x: 0, z: 0, boomAt: 1000 }, { x: 5, z: 5, boomAt: 9000 }, { x: 9, z: 0, boomAt: 12_000 }] };
  assert.equal(s.sync(view), null);
  assert.deepEqual(s.tick(9400).map((b) => b.n), [2], "the first two were over before we arrived");
  assert.equal(f.count, 3);
  assert.deepEqual(s.live(9400).map((b) => [b.n, b.age]), [[3, PIT_FUSE_MS - 2600]]);
  assert.deepEqual(s.tick(12_050).map((b) => [b.n, b.x]), [[3, 9]]);
  assert.equal(s.sync({ available: false }), null, "a service that goes quiet changes nothing");
  assert.equal(f.count, 4);
  assert.equal(s.sync({ ...view, turn: 2, dug: [], fresh: [] }), "refilled");
  assert.equal(f.count, 0);
});

// ---------- The place ----------

const none = new World(new T.Scene(), { touch: true, month: 5 });
const fieldOf = (list = []) => dugOut(list);
const townWith = (field) => new World(new T.Scene(), { touch: true, month: 5, venues: [pitVenue(field)] });
const fresh = fieldOf();
const world = townWith(fresh);
const ruined = fieldOf(spots(5, PIT_BLASTS_MAX));
const ruinedWorld = townWith(ruined);
const train = { cars: [], carAt: () => -1 };

function walk(w, from, to, seconds = 14, run = false) {
  const p = new Player(w.physics, train);
  p.teleport(from.x, from.y ?? w.physics.ground(from.x, from.z, 2), from.z);
  for (let i = 0; i < seconds * 30; i++) {
    const dx = to.x - p.pos.x;
    const dz = to.z - p.pos.z;
    if (Math.hypot(dx, dz) < 0.35) break;
    p.cam.yaw = Math.atan2(dx, dz);
    p.update(1 / 30, { x: 0, y: 1, run, jump: false });
  }
  return p.pos;
}
const gate = (r) => ({ x: PIT.x + Math.cos(PIT_GATE.angle) * r, z: PIT.z + Math.sin(PIT_GATE.angle) * r });

test("both ramps lead from the street to where you throw", () => {
  for (const [start, ramp] of [[{ x: PLATFORM.x + 6.4, z: PLATFORM.z }, { x: PLATFORM.x + 1.6, z: PLATFORM.z }], [{ x: PLATFORM.x, z: PLATFORM.z - 6.4 }, { x: PLATFORM.x, z: PLATFORM.z - 1.6 }]]) {
    const top = walk(world, start, ramp);
    assert.ok(Math.abs(top.y - PLATFORM.floor) < 0.05, `on the platform: ${JSON.stringify(top)}`);
    assert.ok(nearPit(walk(world, { ...top }, PIT_STAND)));
    const down = walk(world, { ...ramp, y: PLATFORM.floor }, start);
    assert.ok(down.y < 0.3 && Math.hypot(down.x - start.x, down.z - start.z) < 0.6, "and back down");
  }
});

test("the gate leads to the bottom, and out again from anywhere, however deep it gets", () => {
  for (const [w, f] of [[world, fresh], [ruinedWorld, ruined]]) {
    const bottom = walk(w, gate(15), { x: PIT.x + 3, z: PIT.z + 3 }, 16);
    assert.ok(Math.hypot(bottom.x - PIT.x, bottom.z - PIT.z) < 6 && bottom.y < -0.8, JSON.stringify(bottom));
    assert.ok(Math.abs(bottom.y - f.height(bottom.x, bottom.z)) < 1.3, "standing on the ground, or on something dug up");
  }
  for (let i = 0; i < 40; i++) {
    const [x, z] = spots(i + 100, 1, 108)[0];
    const from = { x: PIT.x + x / 10, z: PIT.z + z / 10 };
    if (FINDS.some((o) => Math.hypot(PIT.x + o.x - from.x, PIT.z + o.z - from.z) < 2.4)) continue; // people walk round things; this one only goes straight
    const y = ruined.height(from.x, from.z);
    // Up the nearest side, round the edge, out of the gate.
    let at = { ...from, y };
    const a = Math.atan2(z, x);
    const turn = Math.atan2(Math.sin(PIT_GATE.angle - a), Math.cos(PIT_GATE.angle - a));
    const legs = Array.from({ length: 9 }, (_, k) => ({ x: PIT.x + Math.cos(a + (turn * k) / 8) * 11.4, z: PIT.z + Math.sin(a + (turn * k) / 8) * 11.4 }));
    for (const leg of [...legs, gate(15.5)]) at = walk(ruinedWorld, at, leg, 12);
    assert.ok(Math.hypot(at.x - PIT.x, at.z - PIT.z) > 14.8, `from ${JSON.stringify(from)} got to ${JSON.stringify(at)}`);
  }
});

test("the railing and the rock face keep you out everywhere but the gate", () => {
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    if (Math.abs(Math.atan2(Math.sin(a - PIT_GATE.angle), Math.cos(a - PIT_GATE.angle))) < PIT_GATE.half + 0.12) continue;
    const from = { x: PIT.x + Math.cos(a) * 19, z: PIT.z + Math.sin(a) * 19 };
    if (Math.hypot(from.x, from.z) > EDGE || world.physics.solidAt(from.x, 1.2, from.z)) continue;
    const p = walk(world, from, PIT, 5, true);
    assert.ok(Math.hypot(p.x - PIT.x, p.z - PIT.z) > PIT.radius - 0.05, `angle ${a.toFixed(2)}: ${JSON.stringify(p)}`);
  }
});

test("when the floor goes you drop to the new one, and a refill sets you back on top", () => {
  const field = fieldOf();
  const w = townWith(field);
  const p = new Player(w.physics, train);
  const [x, z] = [PIT.x - 2, PIT.z - 2];
  p.teleport(x, w.physics.ground(x, z, 2), z);
  const still = { x: 0, y: 0, run: false, jump: false };
  for (let i = 0; i < 30; i++) {
    field.dig(-20, -20);
    for (let k = 0; k < 40; k++) p.update(1 / 30, still);
    assert.ok(Math.abs(p.pos.y - w.physics.ground(p.pos.x, p.pos.z, p.pos.y)) < 0.02 && p.grounded, `blast ${i}: ${p.pos.y}`);
    assert.ok(p.pos.y > -DEEPEST / 1000 - 0.1);
  }
  assert.ok(p.pos.y < -5);
  field.reset();
  p.update(1 / 30, still);
  assert.ok(Math.abs(p.pos.y - field.height(p.pos.x, p.pos.z)) < 0.05, "never buried");
});

test("the drawn ground, the ground you walk on and the town around it all meet", () => {
  const view = new PitView(new T.Scene(), { field: ruined, material: ruinedWorld.mats.matte, ground: ruinedWorld.physics.terrain });
  const p = view.earth.geometry.attributes.position;
  assert.equal(p.count, pitIndex().length);
  for (let i = 0; i < p.count; i += 3) {
    const mid = [0, 1, 2].reduce((s, k) => [s[0] + p.getX(i + k) / 3, s[1] + p.getY(i + k) / 3, s[2] + p.getZ(i + k) / 3], [0, 0, 0]);
    assert.ok(Math.abs(ruined.height(mid[0], mid[2]) - mid[1]) < 0.002);
  }
  // The town's own mesh stops exactly at the square, and its edge is the square's edge.
  const mesh = ruinedWorld.scene.children.find((o) => o.isMesh && o.geometry.index && o.geometry.attributes.position.count === 151 * 151);
  const g = mesh.geometry;
  const edge = [];
  for (let i = 0; i < g.index.count; i += 3) {
    const q = [0, 1, 2].map((k) => g.index.getX(i + k));
    const [x, z] = ["getX", "getZ"].map((f) => q.reduce((s, k) => s + g.attributes.position[f](k), 0) / 3);
    assert.ok(Math.abs(x - PIT.x) > PIT.half || Math.abs(z - PIT.z) > PIT.half, "nothing of the old ground is left over the hole");
  }
  assert.equal(none.scene.children.find((o) => o.isMesh && o.geometry.index?.count === 150 * 150 * 6) !== undefined, true, "a town without the pit keeps all its ground");
  for (let i = 0; i < g.attributes.position.count; i++) {
    const [x, y, z] = ["getX", "getY", "getZ"].map((f) => g.attributes.position[f](i));
    const out = Math.max(Math.abs(x - PIT.x), Math.abs(z - PIT.z));
    if (Math.abs(out - PIT.half) < 1e-3) edge.push(Math.abs(ruined.height(x, z) - y));
  }
  assert.equal(edge.length, 40);
  assert.ok(Math.max(...edge) < 0.002, String(Math.max(...edge)));
  for (let u = -14; u <= 14; u += 0.37) for (const [x, z, dx, dz] of [[u, -14, 0, -1], [u, 14, 0, 1], [-14, u, -1, 0], [14, u, 1, 0]]) {
    const [a, b] = [0.01, -0.01].map((k) => ruinedWorld.physics.terrain(PIT.x + x + dx * k, PIT.z + z + dz * k));
    assert.ok(Math.abs(a - b) < 0.09, "no step to trip on");
  }
});

test("building the pit clears its own trees and moves nothing else in town", () => {
  const boxes = (w) => new Set([...new Set([...w.physics.grid.values()].flat())].map((b) => [b.x0, b.x1, b.y0, b.y1, b.z0, b.z1].map((v) => v?.toFixed(4)).join()));
  const [before, after] = [boxes(none), boxes(world)];
  const { clear } = pitVenue(fresh);
  for (const b of before) {
    const [x0, x1, , , z0, z1] = b.split(",").map(Number);
    const here = Math.abs((x0 + x1) / 2 - clear.x) < clear.half && Math.abs((z0 + z1) / 2 - clear.z) < clear.half;
    if (!after.has(b)) assert.ok(here && x1 - x0 < 0.6, `only trees on the site go: ${b}`);
    else assert.ok(!here, `nothing of the town's is left in the way: ${b}`);
  }
  assert.deepEqual(world.rivets.map((r) => [r.x, r.y, r.z]), none.rivets.map((r) => [r.x, r.y, r.z]));
  for (let a = 0; a < 6.3; a += 0.1) assert.ok(trackDistance(PIT.x + Math.cos(a) * PIT.radius, PIT.z + Math.sin(a) * PIT.radius) > 8, "nowhere near the railway");
  for (const [x, z] of [[0, 0], [-50, 50], [-66, 66], [40, 90]]) assert.equal(ruinedWorld.physics.terrain(x, z), none.physics.terrain(x, z));
});

test("it's off unless a town turns it on, and then it's on the map", () => {
  assert.equal(places.getAttraction("blast-pit"), null);
  const opened = places.openAttractions((f) => f === "BLAST_PIT");
  map.includeOnMap(opened.map((a) => a.entrance));
  assert.equal(places.promptAttraction({ ...PIT_STAND, y: PLATFORM.floor })?.id, "blast-pit");
  assert.ok(map.TOWN_MAP_BOUNDS.minX < PIT_STAND.x - 5 && map.TOWN_MAP_BOUNDS.maxZ > PIT_STAND.z + 5);
  places.openAttractions(() => false);
  assert.equal(places.ATTRACTIONS.length, 4);
});

// ---------- Aiming and the desk ----------

test("you can't aim outside the pit, and what you tap is what you hit", () => {
  for (const [x, z] of [[0, 0], [1e6, -1e6], [PIT.x + 13, PIT.z], [NaN, 3], [Infinity, 0]]) {
    const a = aimAt(x, z);
    assert.ok(Number.isInteger(a.x) && Number.isInteger(a.z) && Math.hypot(a.x, a.z) <= PIT_REACH);
    assert.doesNotThrow(() => rules.validatePitAction({ idempotencyKey: idKey("aim"), act: "throw", turn: 1, ...a }));
  }
  for (const aspect of [0.46, 1, 1.78, 2.4]) {
    const eye = pitCamera(aspect < 0.8 ? 70 : 58, aspect);
    for (const [x, z] of spots(8, 30)) {
      const goal = aimSpot({ x, z });
      const y = ruined.height(goal.x, goal.z);
      const l = Math.hypot(goal.x - eye.x, y - eye.y, goal.z - eye.z);
      const hit = aimAlong(ruined, eye, { x: (goal.x - eye.x) / l, y: (y - eye.y) / l, z: (goal.z - eye.z) / l });
      assert.ok(hit && ruined.height(hit.x, hit.z) >= y - 0.4, "lands there, or on a ridge in front of it");
    }
    assert.equal(aimAlong(ruined, eye, { x: 0, y: 1, z: 0 }), null);
  }
  const to = { x: PIT.x, y: -3, z: PIT.z };
  assert.deepEqual(Object.values(flight(1, to)).map((v) => +v.toFixed(6)), Object.values(to));
  assert.ok(someoneThere({ x: 0, z: 0 }, [null, { x: PIT.x + 2, z: PIT.z }]) && !someoneThere({ x: 0, z: 0 }, [{ x: PIT.x + 6, z: PIT.z }]));
});

test("the desk says what's going on, and its buttons agree", () => {
  const view = { available: true, dug: [], fresh: [], readyAt: 0, rules: { maxBlasts: 3 } };
  assert.deepEqual([pitStatus(null, 0, { reason: "Shut." }).text, pitStatus(null, 0).canThrow], ["Shut.", false]);
  assert.deepEqual([pitStatus(view, 0).canThrow, pitStatus(view, 0).canRefill], [true, false]);
  const lit = pitStatus({ ...view, fresh: [{ boomAt: 2500 }] }, 0);
  assert.ok(lit.text.endsWith("3") && lit.canThrow && !lit.canRefill);
  assert.equal(pitStatus({ ...view, dug: [1, 1, 2, 2, 3, 3] }, 0).canThrow, false);
  assert.equal(pitStatus({ ...view, readyAt: 50 }, 0).canThrow, false);
  assert.match(pitStatus(view, 0, { blocked: "Bob is standing there" }).text, /Bob is standing there/);
  assert.deepEqual([feet(0), feet(0.3048), feet(5.64), cubicYards(0.8), cubicYards(1000)], [`0' 0"`, `1' 0"`, `18' 6"`, "1 cubic yard", "1,308 cubic yards"]);
});

// ---------- The show ----------

test("what it draws is capped, however many sticks go off", () => {
  for (const touch of [false, true]) {
    const view = new PitView(new T.Scene(), { touch, field: fieldOf(), material: world.mats.matte, ground: world.physics.terrain });
    const size = [view.stones.count, view.cloud.geometry.instanceCount, view.group.children.length];
    const frame = { camera: { position: new T.Vector3(PIT.x, 12, PIT.z) }, sun: world.sun, hemi: world.hemi };
    for (let i = 0; i < 60; i++) {
      view.boom({ x: i, z: 0, y: 0 }, { calm: i % 2 === 1 });
      view.update(0.05, { ...frame, now: i });
      assert.ok(view.lamps.length <= 5);
    }
    assert.deepEqual([view.stones.count, view.cloud.geometry.instanceCount, view.group.children.length], size);
    for (let i = 0; i < 400; i++) view.update(0.05, { ...frame, now: i });
    assert.ok(!view.stones.visible && !view.cloud.visible && !view.flash.visible, "it all settles and stops costing anything");
    view.boom({ x: 0, z: 0, y: 0 }, { calm: true });
    view.update(0.05, { ...frame, calm: true });
    assert.equal(view.flash.visible, false, "no flash with reduced flashes on");
    assert.equal(view.lamps.length, 0);
  }
  for (const tier of ["low", "medium", "high", "silly"]) for (const o of [{}, { touch: true }, { calm: true }]) for (const [k, most] of [["rocks", 160], ["dust", 80], ["dirt", 1200]]) assert.ok(pitBudget(tier, o)[k] <= most);
});

// ---------- The service ----------

const NOW = 1_800_000_000_000;
const MIN = 60_000;
async function town(t, { env = {}, dir = null, now = NOW } = {}) {
  const home = dir ?? mkdtempSync(join(tmpdir(), "rivet-pit-"));
  if (!dir) t.after(() => rmSync(home, { recursive: true, force: true }));
  const time = { now };
  const file = join(home, "world.json");
  const ctx = await createTestContext(
    { DEPLOYMENT_PROFILE: "test", WORLD_STATE_ENABLED: "true", WORLD_STATE_FILE: file, WORLD_BLAST_PIT_ENABLED: "true", WORLD_MUTATION_RATE_PER_MINUTE: "10000", RATE_LIMIT_MAX: "10000", ...env },
    { clock: () => time.now },
  );
  t.after(() => ctx.close());
  return { ctx, time, file, home };
}
let keys = 0;
async function resident(ctx, time, code) {
  const key = makeClientKey();
  const account = ctx.mock.state.codes.get(code);
  const login = await completeLogin(ctx, key, { code });
  let since = time.now;
  const call = async (request) => {
    if (time.now - since > 2 * MIN) {
      ctx.mock.registerUser({ code, ...account });
      login.data = (await completeLogin(ctx, key, { code })).data;
      since = time.now;
    }
    return worldCall(ctx, key, login.data, { issuedAt: time.now, ...request });
  };
  const post = (payload) => call({ action: "pit-act", path: "/world/pit/act", payload });
  const pit = async () => (await call({ action: "state" })).data.pit;
  const act = async (action) => post({ idempotencyKey: idKey(`p${++keys}k`), turn: (await pit()).turn, ...action });
  return { login, call, post, pit, act, toss: (x = 0, z = 0) => act({ act: "throw", x, z }), refill: () => act({ act: "refill" }) };
}
const told = (r) => r.data.error ?? "ok";

test("a throw lands for everyone, at a time the service sets", async (t) => {
  const { ctx, time } = await town(t);
  const [alice, bob] = [await resident(ctx, time, "allowed-code"), await resident(ctx, time, "bob-code")];
  const r = await alice.toss(12, -30);
  assert.deepEqual(r.data.outcome, { act: "throw", n: 0, x: 12, z: -30, boomAt: NOW + PIT_FUSE_MS });
  assert.deepEqual((await bob.pit()).fresh, [{ x: 12, z: -30, boomAt: NOW + PIT_FUSE_MS }]);
  time.now += PIT_FUSE_MS + PIT_FRESH_MS;
  const later = await bob.pit();
  assert.deepEqual([later.dug, later.fresh], [[12, -30], []]);
});

test("thrown together: both go off, in one order, never on top of each other", async (t) => {
  const { ctx, time } = await town(t);
  const people = [await resident(ctx, time, "allowed-code"), await resident(ctx, time, "bob-code")];
  const both = await Promise.all(people.map((p, i) => p.post({ idempotencyKey: idKey(`same${i}`), turn: 1, act: "throw", x: i, z: 0 })));
  assert.deepEqual(both.map(told), ["ok", "ok"]);
  const [a, b] = both.map((r) => r.data.outcome).sort((p, q) => p.n - q.n);
  assert.deepEqual([a.n, b.n, b.boomAt - a.boomAt], [0, 1, rules.PIT_GAP_MS]);
  assert.equal(told(await people[0].toss()), "pit_cooldown");
  time.now += 3000;
  assert.equal(told(await people[0].toss()), "ok");
});

test("only so many fuses burn at once, and only so many blasts per pit", async (t) => {
  const { ctx, time } = await town(t, { env: { WORLD_BLAST_PIT_COOLDOWN_MS: "1000", WORLD_BLAST_PIT_MAX_BLASTS: "6" } });
  const [alice, bob] = [await resident(ctx, time, "allowed-code"), await resident(ctx, time, "bob-code")];
  for (const who of [alice, bob]) assert.equal(told(await who.toss()), "ok");
  time.now += 1000;
  for (const who of [alice, bob]) assert.equal(told(await who.toss()), "ok");
  time.now += 1000;
  assert.equal(told(await alice.toss()), "pit_crowded");
  time.now += 10_000;
  for (const who of [alice, bob]) assert.equal(told(await who.toss()), "ok");
  time.now += 10_000;
  assert.equal(told(await alice.toss()), "pit_worked_out");
  assert.equal((await alice.pit()).rules.maxBlasts, 6);
});

test("nonsense is refused whole, and nothing changes", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, time, "allowed-code");
  const good = { idempotencyKey: idKey("bad"), act: "throw", turn: 1, x: 0, z: 0 };
  const before = JSON.stringify(ctx.service.world.store.snapshot().pit);
  for (const bad of [
    {}, { ...good, x: 0.5 }, { ...good, x: "0" }, { ...good, x: null }, { ...good, x: 99, z: 0 }, { ...good, x: 80, z: 80 }, { ...good, x: 1e300 }, { ...good, z: [1] }, { ...good, act: "nuke" }, { ...good, act: "__proto__" }, { ...good, act: "refill" },
    { ...good, turn: 0 }, { ...good, turn: "1" }, { ...good, power: 99 }, { ...good, boomAt: 1 }, { ...good, idempotencyKey: "short" }, { act: "refill", turn: 1, idempotencyKey: idKey("r"), everyone: true },
  ]) assert.equal((await alice.post(bad)).res.status, 400, JSON.stringify(bad));
  assert.equal(told(await alice.post({ ...good, turn: 2 })), "pit_changed");
  assert.equal(JSON.stringify(ctx.service.world.store.snapshot().pit), before);
  // Signed for one spot, sent for another.
  const forged = await alice.call({ action: "pit-act", path: "/world/pit/act", payload: good, digest: "x".repeat(43) });
  assert.notEqual(forged.res.status, 200);
});

test("asking twice gets the same answer and one hole", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, time, "allowed-code");
  const bob = await resident(ctx, time, "bob-code");
  const once = { idempotencyKey: idKey("twice"), act: "throw", turn: 1, x: 3, z: 4 };
  const first = await alice.post(once);
  for (const wait of [0, 3000, 100_000]) {
    time.now += wait;
    const again = await alice.post(once);
    assert.deepEqual([again.data.duplicate, again.data.outcome], [true, first.data.outcome]);
  }
  assert.equal(told(await alice.post({ ...once, x: 5 })), "idempotency_conflict");
  assert.equal(told(await bob.post(once)), "ok", "someone else's key is their own");
  assert.equal(ctx.service.world.store.snapshot().pit.blasts.length, 2);
  // Even after a refill, the old request can't land in the new pit.
  time.now += 30_000;
  assert.equal(told(await bob.refill()), "ok");
  assert.equal((await bob.post(once)).data.duplicate, true);
  assert.equal(ctx.service.world.store.snapshot().pit.blasts.length, 0);
});

test("receipts outlast a signed request and never pile up", () => {
  const pit = rules.createPitState();
  let now = NOW;
  let most = 0;
  for (let i = 0; i < 4000; i++) {
    now += 250;
    if (pit.blasts.length >= PIT_BLASTS_MAX) rules.resetPit(pit, now);
    try {
      rules.applyPitAction(pit, `r${i % 60}`, { act: "throw", turn: pit.turn, key: `k${i}`, x: 0, z: 0 }, "f", now, rules.PIT_DEFAULTS);
    } catch (e) {
      assert.match(e.code, /pit_crowded|pit_cooldown/);
    }
    most = Math.max(most, pit.receipts.length);
    assert.ok(Object.keys(pit.next).length <= 60 && pit.history.length <= 5);
  }
  assert.ok(most > 100 && most < 700, `at its busiest, ${most} receipts`);
  assert.ok(rules.PIT_RECEIPT_MS > 2 * 120_000);
});

test("refilling waits for fuses and for whoever's still digging, and can be undone", async (t) => {
  const { ctx, time } = await town(t);
  const [alice, bob] = [await resident(ctx, time, "allowed-code"), await resident(ctx, time, "bob-code")];
  assert.equal(told(await alice.refill()), "pit_already_full");
  await alice.toss(1, 1);
  assert.equal(told(await alice.refill()), "pit_live");
  time.now += PIT_FUSE_MS + 1000;
  assert.equal(told(await bob.refill()), "pit_busy", "alice has only just stopped");
  time.now += rules.PIT_REFILL_WAIT_MS;
  const r = await bob.refill();
  assert.deepEqual([r.data.outcome, r.data.pit.turn, r.data.pit.dug, r.data.pit.fresh], [{ act: "refill", blasts: 1 }, 2, [], []]);
  const { audit } = ctx.service.world.store.snapshot();
  assert.deepEqual([audit.at(-1).action, audit.at(-1).blasts], ["pit_refill", 1]);
  assert.doesNotMatch(JSON.stringify(audit), new RegExp(bob.login.data.resident.id));
  ctx.service.world.adminPitRollback();
  assert.deepEqual([(await alice.pit()).dug, (await alice.pit()).turn], [[1, 1], 3]);
  ctx.service.world.adminPitReset();
  assert.deepEqual((await alice.pit()).dug, []);
  ctx.service.world.adminPitRollback();
  assert.throws(() => ctx.service.world.adminPitRollback(), { code: "nothing_to_rollback" });
});

test("the hole is still there after a restart, and older saves open fine", async (t) => {
  const { ctx, time, file, home } = await town(t);
  const alice = await resident(ctx, time, "allowed-code");
  await alice.toss(7, 7);
  await ctx.close();
  const again = await town(t, { dir: home, now: NOW + MIN });
  assert.deepEqual((await (await resident(again.ctx, again.time, "allowed-code")).pit()).dug, [7, 7]);
  await again.ctx.close();
  const old = JSON.parse(readFileSync(file, "utf8"));
  delete old.pit;
  writeFileSync(file, JSON.stringify(old));
  const third = await town(t, { dir: home, now: NOW + 2 * MIN });
  assert.deepEqual((await (await resident(third.ctx, third.time, "allowed-code")).pit()).dug, []);
});

test("the pit keeps no names, and deleting your profile clears even the hash", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, time, "allowed-code");
  await alice.toss();
  const saved = () => JSON.stringify(ctx.service.world.store.snapshot().pit);
  assert.doesNotMatch(saved(), new RegExp(alice.login.data.resident.id));
  assert.ok(ctx.service.world.store.snapshot().pit.lastBy);
  const gone = await alice.call({ action: "profile-delete", path: "/world/profile/delete", payload: { idempotencyKey: idKey("delete") } });
  assert.equal(gone.res.status, 200, JSON.stringify(gone.data));
  const { lastBy, next, blasts } = ctx.service.world.store.snapshot().pit;
  assert.deepEqual([lastBy, next, blasts.length], [null, {}, 1], "the hole belongs to everyone");
});

test("off by default, with its own live switch that opens nothing else", async (t) => {
  const off = await town(t, { env: { WORLD_BLAST_PIT_ENABLED: "false" } });
  const a = await resident(off.ctx, off.time, "allowed-code");
  const { env: usual } = off.ctx;
  assert.throws(() => loadConfig({ ...usual, WORLD_BLAST_PIT_ENABLED: "true", WORLD_STATE_ENABLED: "false" }), /WORLD_BLAST_PIT_ENABLED requires WORLD_STATE_ENABLED/);
  assert.throws(() => loadConfig({ ...usual, WORLD_BLAST_PIT_MAX_BLASTS: "161" }), /WORLD_BLAST_PIT_MAX_BLASTS/);
  assert.equal(loadConfig({ ...usual, WORLD_BLAST_PIT_ENABLED: "" }).world.blastPit.enabled, false);
  assert.deepEqual(await a.pit(), { available: false, at: NOW, reason: "pit_disabled" });
  assert.equal((await a.post({ idempotencyKey: idKey("off"), act: "throw", turn: 1, x: 0, z: 0 })).res.status, 503);
  const env = { DEPLOYMENT_PROFILE: "live", ENVIRONMENT: "live" };
  const live = await town(t, { env });
  const b = await resident(live.ctx, live.time, "allowed-code");
  assert.equal((await b.pit()).reason, "live_pit_disabled");
  assert.equal((await b.post({ idempotencyKey: idKey("live"), act: "throw", turn: 1, x: 0, z: 0 })).res.status, 403);
  const opened = await town(t, { env: { ...env, WORLD_ALLOW_LIVE_BLAST_PIT: "true" } });
  const c = await resident(opened.ctx, opened.time, "allowed-code");
  assert.equal(told(await c.toss()), "ok");
  assert.equal((await c.call({ action: "state" })).data.mine.available, false);
  assert.throws(() => opened.ctx.service.world.adminPitReset(), { code: "live_world_mutations_disabled" });
});

test("the page keeps the newer view and asks again only once", async () => {
  const pit = (at, revision) => ({ available: true, at, revision, turn: 4, dug: [], fresh: [] });
  const sent = [];
  let fail = 1;
  const client = new WorldClient({ config: { WORLD: { ENABLED: true }, DISCORD_AUTH: {} }, getSession: () => null });
  Object.defineProperty(client, "enabled", { get: () => true });
  client.request = async (r) => {
    sent.push(r);
    if (r.action === "state") return { pit: pit(50, 1) };
    if (fail-- > 0) throw Object.assign(new Error(), { code: "service_offline" });
    return { outcome: { n: 0 }, pit: pit(100, 2) };
  };
  client.state = { pit: pit(10, 1) };
  await client.pitAct({ act: "throw", x: 1, z: 2 });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1], "same key both times");
  assert.equal(sent[0].payload.turn, 4);
  await client.refreshState();
  assert.equal(client.state.pit.at, 100, "a slow poll can't un-dig the hole");
});
