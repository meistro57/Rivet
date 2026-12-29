// filename: server/test/v110-vortex-lab.test.js
// Ohm's Vortex Lab (issue #71): bounded controls, who holds them, what happens
// when people vanish or misbehave, and that the building is solid and walkable.
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../../vendor/three.js";
import { seeded } from "../../js/cinematic-core.js";
import {
  CONSOLE, DIALS, IDLE, LAB, LEASE_MS, LOCKOUT_MS, RENEW_MS, RUN_ON_MS, STAND, TINTS, VortexControl, cleanControls, createFlow, nearConsole, plausibleOperator, stepFlow, vortexBudget,
} from "../../js/vortex-core.js";

globalThis.document ??= {
  createElement: () => {
    const context = new Proxy({}, { get: (_t, k) => (k === "measureText" ? (text) => ({ width: String(text).length * 10 }) : k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
    return { width: 0, height: 0, getContext: () => context };
  },
};
const { World } = await import("../../js/world.js");
const { Player } = await import("../../js/player.js");
const { VORTEX_VENUE } = await import("../../js/vortex-lab.js");
const places = await import("../../js/attractions.js");
const map = await import("../../js/town-map.js");
const { featureEnabled } = await import("../../js/environment.js");

/** A clock everyone in a test shares, and some people standing at the console. */
function lab(...ids) {
  const clock = { t: 1_000_000 };
  const people = ids.map((id) => new VortexControl({ self: id, now: () => clock.t }));
  const tell = (from, message) => people.forEach((p) => p.self !== from && message && p.receive(structuredClone(message), from, { near: true }));
  return { clock, people, tell };
}
const same = (people) => people.every((p) => JSON.stringify([p.holder, p.controls]) === JSON.stringify([people[0].holder, people[0].controls]));

// ---------- Controls ----------

test("odd controls are refused whole, never patched up", () => {
  assert.deepEqual(cleanControls(IDLE), { ...IDLE });
  for (const bad of [null, [], "on", {}, { ...IDLE, on: 1 }, { ...IDLE, dir: 0 }, { ...IDLE, dir: "1" }, { ...IDLE, tint: TINTS.length }, { ...IDLE, tint: -1 }, { ...IDLE, tint: 0.5 }]) assert.equal(cleanControls(bad), null, JSON.stringify(bad));
  for (const { id } of DIALS) for (const v of [-1, 11, 5.5, NaN, Infinity, "5", null, undefined, [5], 1e9]) assert.equal(cleanControls({ ...IDLE, [id]: v }), null, `${id}=${v}`);
  assert.deepEqual(Object.keys(cleanControls({ ...IDLE, script: "alert(1)", __proto__: { evil: 1 } })).sort(), Object.keys(IDLE).sort());
});

test("no flame without a running vortex and something to burn", () => {
  const lit = { ...IDLE, on: true, fuel: 5, lit: true };
  assert.equal(cleanControls(lit).lit, true);
  assert.equal(cleanControls({ ...lit, on: false }).lit, false);
  assert.equal(cleanControls({ ...lit, fuel: 0 }).lit, false);
});

// ---------- Sharing ----------

test("one person holds the levers at a time, and everyone agrees who", () => {
  const { people: [a, b, c], tell, clock } = lab("alice", "bob", "cy");
  tell("alice", a.claim());
  assert.ok(a.mine && !b.mine && b.holder === "alice" && c.holder === "alice");
  assert.equal(b.claim(), null);
  assert.equal(b.set({ on: true }), null);
  tell("alice", a.set({ on: true, swirl: 9 }));
  assert.ok(same([a, b, c]) && b.controls.on && b.controls.swirl === 9);
  tell("alice", a.release());
  assert.ok(b.free && b.controls.on, "it runs on");
  tell("bob", b.claim());
  assert.ok(b.mine && a.holder === "bob" && a.controls.on, "and the next person picks it up running");
  clock.t += RENEW_MS;
  tell("bob", b.renew());
  assert.ok(same([a, b, c]));
});

test("you can only speak for yourself, only from the console, and only when it's your turn", () => {
  const { people: [a, b, m], tell } = lab("alice", "bob", "mallory");
  tell("alice", a.claim());
  tell("alice", a.set({ on: true }));
  const now = JSON.stringify(b.message("set"));
  const forged = { k: "set", rev: b.rev + 1, held: "mallory", left: LEASE_MS, controls: { ...IDLE, on: true, fuel: 10, lit: true } };
  assert.equal(b.receive(forged, "mallory", { near: false }), false, "from across town");
  b.heldSince = -1e9; // well past any photo finish
  assert.equal(b.receive(forged, "mallory", { near: true }), false, "while someone else has them");
  assert.equal(b.receive({ ...forged, held: "alice" }, "mallory", { near: true }), false, "pretending to be the holder");
  assert.equal(b.receive({ ...forged, k: "free", held: null }, "mallory", { near: true }), false, "letting go for someone else");
  assert.equal(b.receive({ ...forged, held: "alice", rev: 1e9 }, "alice", { near: true }), false, "a huge revision to freeze everyone out");
  assert.equal(JSON.stringify(b.message("set")), now);
  void m;
});

test("two people grabbing the levers at once settle on the same person", () => {
  for (const order of [["alice", "bob"], ["bob", "alice"]]) {
    const { people, tell } = lab("alice", "bob", "cy", "dee");
    const by = Object.fromEntries(people.map((p) => [p.self, p]));
    const first = order.map((id) => [id, by[id].claim(), by[id].set({ on: true, swirl: id === "alice" ? 2 : 8 })]);
    for (const [id, claim, set] of first) {
      tell(id, claim);
      tell(id, set);
    }
    tell("alice", by.alice.renew());
    assert.ok(people.every((p) => p.holder === "alice" && p.controls.swirl === 2), order.join());
    assert.equal(by.bob.mine, false);
  }
});

test("the red button works for anyone at the console, and holds for a moment", () => {
  const { people: [a, b], tell, clock } = lab("alice", "bob");
  tell("alice", a.claim());
  tell("alice", a.set({ on: true, fuel: 8 }));
  tell("alice", a.set({ lit: true }));
  assert.equal(a.receive({ ...b.message("stop"), rev: b.rev + 1 }, "bob", { near: false }), false, "not from a distance");
  tell("bob", b.stop());
  for (const p of [a, b]) assert.ok(!p.controls.on && !p.controls.lit && p.free && p.locked);
  tell("alice", a.claim());
  assert.equal(a.set({ on: true }), null, "locked out");
  assert.equal(b.receive({ k: "set", rev: b.rev + 1, held: "alice", left: 0, controls: { ...IDLE, on: true } }, "alice", { near: true }), false, "on every screen");
  clock.t += LOCKOUT_MS;
  tell("alice", a.set({ on: true }));
  assert.ok(b.controls.on);
});

test("vanishing shuts it down; stepping away lets it run on, then shuts it down", () => {
  const start = () => {
    const l = lab("alice", "bob");
    l.tell("alice", l.people[0].claim());
    l.tell("alice", l.people[0].set({ on: true, fuel: 5 }));
    l.tell("alice", l.people[0].set({ lit: true }));
    return l;
  };
  let { people: [, b], clock } = start();
  clock.t += LEASE_MS - 1;
  assert.equal(b.tick(), null);
  clock.t += 5000;
  assert.equal(b.tick(), "lost", "a closed laptop");
  assert.deepEqual(b.controls, { ...IDLE });

  ({ people: [, b] } = start());
  assert.equal(b.forget("alice"), true, "left town");
  assert.deepEqual(b.controls, { ...IDLE });
  assert.equal(b.forget("alice"), false);

  const l = start();
  [, b] = l.people;
  l.tell("alice", l.people[0].release());
  l.clock.t += RUN_ON_MS - 1;
  assert.equal(b.tick(), null);
  assert.ok(b.controls.lit);
  l.clock.t += 1;
  for (const p of l.people) assert.equal(p.tick(), "timeout");
  assert.ok(same(l.people));
});

test("someone arriving late sees it as it is, once per person who tells them", () => {
  const { people: [a, b], tell, clock } = lab("alice", "bob");
  tell("alice", a.claim());
  tell("alice", a.set({ on: true, tint: 3 }));
  const late = new VortexControl({ self: "zed", now: () => clock.t });
  assert.equal(late.receive(b.message("sync"), "bob"), true);
  assert.ok(late.holder === "alice" && late.controls.tint === 3 && !late.free);
  assert.equal(late.receive({ ...b.message("sync"), rev: 999, controls: { ...IDLE } }, "bob"), false, "one look each");
  assert.ok(late.leaseUntil <= clock.t + LEASE_MS);
  const greedy = new VortexControl({ self: "yan", now: () => clock.t });
  greedy.receive({ ...a.message("sync"), left: 1e15 }, "alice");
  assert.ok(greedy.leaseUntil <= clock.t + LEASE_MS, "nobody can sync an endless hold");
});

test("garbage never throws and never changes anything", () => {
  const { people: [a] } = lab("alice");
  a.claim();
  const before = JSON.stringify(a.message("set"));
  const good = { k: "set", rev: 5, held: "bob", left: 100, controls: { ...IDLE } };
  for (const bad of [null, undefined, 0, "set", [], {}, { k: "set" }, { ...good, k: "boom" }, { ...good, rev: 1.5 }, { ...good, rev: "6" }, { ...good, rev: -1 }, { ...good, rev: Infinity }, { ...good, held: "" }, { ...good, held: {} }, { ...good, held: "x".repeat(65) }, { ...good, left: NaN }, { ...good, left: -1 }, { ...good, left: "9" }, { ...good, controls: null }, { ...good, controls: { on: true } }]) {
    assert.equal(a.receive(bad, "bob", { near: true }), false, JSON.stringify(bad));
  }
  assert.equal(JSON.stringify(a.message("set")), before);
});

test("with messages lost, late and repeated, everyone still ends up in the same place", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const rand = seeded(seed);
    const { people, clock } = lab("a", "b", "c", "d");
    const post = [];
    const send = (from, m) => m && people.forEach((p) => p.self !== from.self && rand() > 0.25 && [0, rand() < 0.15 ? 1 : 0].forEach((again, i) => (i === 0 || again) && post.push({ to: p, from: from.self, m: structuredClone(m), at: clock.t + rand() * 400 })));
    const deliver = () => {
      for (const e of post.splice(0)) e.at <= clock.t ? e.to.receive(e.m, e.from, { near: true }) : post.push(e);
      for (const p of people) p.tick();
    };
    for (let i = 0; i < 400; i++) {
      clock.t += 50;
      deliver();
      const who = people[Math.floor(rand() * 4)];
      const dice = rand();
      if (dice < 0.05) send(who, who.claim());
      else if (dice < 0.15) send(who, who.set({ on: rand() < 0.8, swirl: Math.floor(rand() * 11), fuel: Math.floor(rand() * 11), lit: rand() < 0.5 }));
      else if (dice < 0.17) send(who, who.release());
      else if (dice < 0.175) send(who, who.stop());
      assert.ok(people.every((p) => cleanControls(p.controls) && (!p.controls.lit || p.controls.on)));
    }
    // Whoever is left holding it keeps renewing, as the game does; then everyone goes home.
    for (let i = 0; i < 40; i++) {
      clock.t += 1000;
      deliver();
      if (i < 12 && i % 3 === 0) for (const p of people) send(p, p.renew());
    }
    clock.t += RUN_ON_MS + LEASE_MS;
    deliver();
    assert.ok(people.every((p) => p.free && !p.controls.on), `seed ${seed}: it always winds down for everyone`);
  }
});

// ---------- The look of it ----------

test("nothing snaps: levers ease in, and reduced flashes is gentler still", () => {
  const wild = [{ ...IDLE, on: true, swirl: 10, lift: 10, wobble: 10, fuel: 10, lit: true }, { ...IDLE, on: true, dir: -1, swirl: 10 }, { ...IDLE }];
  const jump = { true: 0, false: 0 };
  for (const calm of [false, true]) {
    const f = createFlow();
    for (let i = 0; i < 1800; i++) {
      const was = { ...f };
      stepFlow(f, wild[Math.floor(i / 300) % 3], 1 / 60, { calm });
      for (const k of ["spin", "swirl", "lift", "wobble", "heat"]) assert.ok(Math.abs(f[k] - was[k]) < 0.08 && f[k] >= 0 && f[k] <= 1.001, `${k} ${was[k]} to ${f[k]}`);
      assert.ok(f.climb >= was.climb, "bits never fall back up the funnel");
      jump[calm] = Math.max(jump[calm], f.heat - was.heat);
    }
  }
  assert.ok(jump.true < jump.false / 2);
});

test("what it draws is capped by quality, not by the levers", () => {
  for (const touch of [false, true]) for (const tier of ["low", "medium", "high", "silly"]) {
    const b = vortexBudget(tier, { touch });
    assert.ok(b.particles <= 14_000 && b.steps <= 42);
  }
  assert.ok(vortexBudget("high", { touch: true }).particles < vortexBudget("high").particles);
});

// ---------- The place ----------

const none = new World(new T.Scene(), { touch: true, month: 5 });
const world = new World(new T.Scene(), { touch: true, month: 5, venues: [VORTEX_VENUE] });
const train = { cars: [], carAt: () => -1 };

function walk(from, to, seconds = 12, run = false) {
  const p = new Player(world.physics, train);
  p.teleport(from.x, world.physics.ground(from.x, from.z, from.y ?? 2), from.z);
  for (let i = 0; i < seconds * 30; i++) {
    const dx = to.x - p.pos.x;
    const dz = to.z - p.pos.z;
    if (Math.hypot(dx, dz) < 0.35) break;
    p.cam.yaw = Math.atan2(dx, dz);
    p.update(1 / 30, { x: 0, y: 1, run, jump: false });
  }
  return p.pos;
}

test("both ramps lead up to the console from the street", () => {
  for (const [start, ramp] of [[{ x: LAB.x + 14.5, z: LAB.z }, { x: LAB.x + 8.4, z: LAB.z }], [{ x: LAB.x, z: LAB.z + 14.5 }, { x: LAB.x, z: LAB.z + 8.4 }]]) {
    const top = walk(start, ramp);
    assert.ok(Math.abs(top.y - LAB.floor) < 0.05, `on the platform: ${top.y}`);
    const at = walk({ ...top }, STAND);
    assert.ok(nearConsole(at), `at the console: ${JSON.stringify(at)}`);
    const down = walk(ramp, start);
    assert.ok(down.y < 0.6 && Math.hypot(down.x - start.x, down.z - start.z) < 0.6, "and back down");
  }
});

test("nobody can get into the chamber, from anywhere, walking or running", () => {
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const from = { x: LAB.x + Math.cos(a) * 7.2, z: LAB.z + Math.sin(a) * 7.2, y: 2 };
    if (world.physics.solidAt(from.x, LAB.floor + 1, from.z)) continue; // a tank or the desk
    const p = walk(from, { x: LAB.x, z: LAB.z }, 4, true);
    assert.ok(Math.hypot(p.x - LAB.x, p.z - LAB.z) > LAB.radius, `angle ${i}: ${Math.hypot(p.x - LAB.x, p.z - LAB.z)}`);
  }
});

test("the railings keep you on the platform", () => {
  const p = walk({ x: LAB.x + 7, z: LAB.z + 7, y: 2 }, { x: LAB.x + 14, z: LAB.z + 14 }, 4, true);
  assert.ok(p.y > LAB.floor - 0.05 && p.x < LAB.x + LAB.half);
});

test("building the lab clears its own trees and moves nothing else in town", () => {
  const boxes = (w) => new Set([...new Set([...w.physics.grid.values()].flat())].map((b) => [b.x0, b.x1, b.y0, b.y1, b.z0, b.z1].map((v) => v?.toFixed(4)).join()));
  const [before, after] = [boxes(none), boxes(world)];
  const { clear } = VORTEX_VENUE;
  for (const b of before) {
    if (after.has(b)) continue;
    const [x0, x1, , , z0, z1] = b.split(",").map(Number);
    assert.ok(Math.abs((x0 + x1) / 2 - clear.x) < clear.half && Math.abs((z0 + z1) / 2 - clear.z) < clear.half && x1 - x0 < 0.6, `only trees on the site go: ${b}`);
  }
  assert.deepEqual(world.rivets.map((r) => [r.x, r.y, r.z]), none.rivets.map((r) => [r.x, r.y, r.z]));
  assert.ok(Math.max(Math.abs(LAB.x), Math.abs(LAB.z)) - LAB.half > 67, "clear of the street and the railway");
});

test("it's off unless a town turns it on, and then it's on the map", () => {
  assert.equal(featureEnabled({ FEATURES: {} }, "VORTEX_LAB"), false);
  assert.equal(places.getAttraction("vortex-lab"), null);
  assert.equal(places.parseDestinationHash("#poi=vortex-lab"), null);
  const usual = { ...map.TOWN_MAP_BOUNDS };
  const opened = places.openAttractions((f) => f === "VORTEX_LAB");
  map.includeOnMap(opened.map((a) => a.entrance));
  assert.equal(places.promptAttraction({ x: STAND.x, y: LAB.floor, z: STAND.z })?.id, "vortex-lab");
  assert.ok(map.TOWN_MAP_BOUNDS.minX < STAND.x - 5 && map.TOWN_MAP_BOUNDS.maxX === usual.maxX);
  places.openAttractions(() => false);
  assert.equal(places.ATTRACTIONS.length, 4);
});

test("operators are judged by where they really are", () => {
  assert.ok(nearConsole({ x: STAND.x, y: LAB.floor, z: STAND.z }));
  assert.ok(plausibleOperator({ x: STAND.x + 4, y: LAB.floor, z: STAND.z }));
  for (const p of [null, undefined, {}, { x: NaN, z: NaN }, { x: 0, y: 0, z: 0 }, { x: STAND.x, y: -39, z: STAND.z }]) assert.equal(plausibleOperator(p), false);
  assert.ok(Math.hypot(CONSOLE.x - LAB.x, CONSOLE.z - LAB.z) > LAB.radius + 1);
});
