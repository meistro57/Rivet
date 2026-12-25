// filename: server/test/pocket005-world-collision.test.js
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../../vendor/three.js";
import { World } from "../../js/world.js";
import { Player } from "../../js/player.js";
import { Train, turn, DECK } from "../../js/train.js";
import { CONSTRUCTION_PLOT, CAVERN_HATCH } from "../../js/plot.js";
import { ATTRACTIONS } from "../../js/attractions.js";

const realDocument = globalThis.document;
if (!realDocument) {
  globalThis.document = {
    createElement: () => {
      const gradient = { addColorStop: () => {} };
      const context = new Proxy(
        {},
        {
          get: (_target, prop) => {
            if (prop === "measureText") return (text) => ({ width: String(text).length * 10 });
            if (prop === "createRadialGradient") return () => gradient;
            return () => {};
          },
          set: () => true,
        },
      );
      return { width: 0, height: 0, getContext: () => context };
    },
  };
}

const world = new World(new T.Scene(), { touch: true, month: 5 });
const NO_TRAIN = {
  carAt: () => -1,
  cars: [],
  toLocal: (_car, x, z) => ({ x, z }),
  toWorld: (_car, x, z) => ({ x, z }),
};
const RADIUS = 0.34;
const STEP_HEIGHT = 1.75;

function walk(start, direction, options = {}) {
  const player = new Player(world.physics, NO_TRAIN);
  player.pos.x = start.x;
  player.pos.y = start.y;
  player.pos.z = start.z;
  player.vel.x = 0;
  player.vel.y = 0;
  player.vel.z = 0;
  player.grounded = start.grounded !== false;
  player.car = -1;
  const len = Math.hypot(direction.x, direction.z);
  if (len > 0) player.cam.yaw = Math.atan2(direction.x / len, direction.z / len);
  const dt = options.dt ?? 1 / 60;
  const seconds = options.seconds ?? 2;
  let maxY = start.y;
  let tick = 0;
  for (let elapsed = 0; elapsed < seconds - 1e-9; elapsed += dt, tick++) {
    player.update(dt, {
      x: 0,
      y: options.forward ?? 1,
      run: options.run === true,
      jump: options.jump === true && tick === 0,
    });
    maxY = Math.max(maxY, player.pos.y);
  }
  return { x: player.pos.x, y: player.pos.y, z: player.pos.z, maxY, grounded: player.grounded };
}

function projection(point, origin, direction) {
  const len = Math.hypot(direction.x, direction.z);
  const ux = direction.x / len;
  const uz = direction.z / len;
  return (point.x - origin.x) * ux + (point.z - origin.z) * uz;
}

test("station deck railings block residents for transformed stations while preserving roof-jump openings", () => {
  for (const k of [0, 2]) {
    const deck = turn(k, 0, 58.35);
    const rail = turn(k, 0, 56.4);
    const towardRail = { x: rail.x - deck.x, z: rail.z - deck.z };
    const blocked = walk({ x: deck.x, y: DECK, z: deck.z }, towardRail, { seconds: 1.5, run: true });
    assert.ok(projection(blocked, rail, towardRail) <= -0.3, `station ${k} railing failed to block`);
    assert.ok(Math.abs(blocked.y - DECK) < 0.05, `station ${k} resident fell from deck`);

    const gapStart = turn(k, 17.45, 57.5);
    const gapTarget = turn(k, 17.45, 56);
    const gapDir = { x: gapTarget.x - gapStart.x, z: gapTarget.z - gapStart.z };
    const gapRail = turn(k, 17.45, 56.4);
    const opening = walk({ x: gapStart.x, y: DECK, z: gapStart.z }, gapDir, { seconds: 1.5 });
    assert.ok(projection(opening, gapRail, gapDir) > 0.5, `station ${k} roof-jump opening was blocked`);
  }
});

test("station railing corner sliding, fast low-frame movement and jumping still behave", () => {
  const rail = turn(0, 0, 56.4);
  const slide = walk({ x: 0, y: DECK, z: -57.2 }, { x: 1, z: 1 }, { seconds: 1 });
  assert.ok(slide.x > 0.8, "resident did not slide along station railing");
  assert.ok(slide.z <= -56.75, "resident slipped through station railing diagonally");
  assert.ok(Math.abs(slide.y - DECK) < 0.05);

  const deck = turn(0, 0, 58.35);
  const fast = walk({ x: deck.x, y: DECK, z: deck.z }, { x: rail.x - deck.x, z: rail.z - deck.z }, { seconds: 1.5, run: true, dt: 0.2 });
  assert.ok(projection(fast, rail, { x: rail.x - deck.x, z: rail.z - deck.z }) <= -0.3, "rail allowed tunneling on a slow frame");
  assert.ok(Math.abs(fast.y - DECK) < 0.05);

  const jump = walk({ x: 0, y: 0, z: 100 }, { x: 0, z: 0 }, { seconds: 1, jump: true, forward: 0 });
  assert.ok(jump.maxY > 1, "jumping height regressed");
  assert.equal(jump.grounded, true, "resident did not land after jumping");
});

test("station stairs remain climbable while both handrails block side exits", () => {
  const climb = walk({ x: 34.5, y: 0.05, z: -58 }, { x: -1, z: 0 }, { seconds: 4.5 });
  assert.ok(climb.y >= DECK - 0.05, `station stairs did not reach deck: y=${climb.y}`);
  assert.ok(climb.x < 21, `station stairs did not reach platform: x=${climb.x}`);

  for (const side of [1, -1]) {
    const result = walk({ x: 27, y: 3.4, z: -58 }, { x: 0, z: side }, { seconds: 1.5 });
    assert.ok(result.y > 3, `resident fell through station stair handrail on side ${side}`);
    const offset = Math.abs(result.z + 58);
    assert.ok(offset > 0.7 && offset < 1.15, `station stair handrail side ${side} offset ${offset}`);
  }
});

test("elevated water tower stair handrails block both sides on rotated flights", () => {
  for (const side of [1, -1]) {
    const alongX = walk({ x: 46, y: 2.6, z: -52.4 }, { x: 0, z: side }, { seconds: 1.5 });
    assert.ok(alongX.y > 2.5, `water tower stair handrail side ${side} dropped resident`);
    const xOffset = Math.abs(alongX.z + 52.4);
    assert.ok(xOffset > 0.4 && xOffset < 0.7, `water tower stair side ${side} offset ${xOffset}`);
  }
  for (const side of [1, -1]) {
    const alongZ = walk({ x: 37.6, y: 17.5, z: -45.4 }, { x: side, z: 0 }, { seconds: 1.5 });
    assert.ok(alongZ.y > 17, `elevated high stair handrail side ${side} dropped resident`);
    const zOffset = Math.abs(alongZ.x - 37.6);
    assert.ok(zOffset > 0.4 && zOffset < 0.7, `elevated high stair side ${side} offset ${zOffset}`);
  }
});

test("water tower catwalk rails block elevated sides while arrival side and gate remain open", () => {
  for (const f of [0, 1, 2]) {
    const inner = turn(f, 0, 6);
    const outer = turn(f, 0, 7.15);
    const dir = { x: outer.x - inner.x, z: outer.z - inner.z };
    const start = { x: 45 + inner.x, z: -45 + inner.z };
    const result = walk({ ...start, y: 20 }, dir, { seconds: 1.5 });
    assert.ok(projection(result, start, dir) <= 0.85, `catwalk side ${f} allowed walking through rail`);
    assert.ok(Math.abs(result.y - 20) < 0.05, `catwalk side ${f} rail dropped resident to ${result.y}`);
  }

  const innerOpen = turn(3, 0, 6);
  const outerOpen = turn(3, 0, 7.15);
  const openDir = { x: outerOpen.x - innerOpen.x, z: outerOpen.z - innerOpen.z };
  const openStart = { x: 45 + innerOpen.x, z: -45 + innerOpen.z };
  const open = walk({ ...openStart, y: 20 }, openDir, { seconds: 1 });
  assert.ok(projection(open, openStart, openDir) > 1.4, "catwalk arrival opening was blocked");
  assert.ok(open.y < 20, "catwalk arrival opening unexpectedly retained ground");

  const gateStart = turn(0, -6.5, 6.8);
  const gateEnd = turn(0, -6.5, 7.15);
  const gateDir = { x: gateEnd.x - gateStart.x, z: gateEnd.z - gateStart.z };
  const gateOrigin = { x: 45 + gateStart.x, z: -45 + gateStart.z };
  const gate = walk({ ...gateOrigin, y: 20 }, gateDir, { seconds: 0.5 });
  assert.ok(projection(gate, gateOrigin, gateDir) > 1.1, "catwalk stair gate was blocked");
  assert.ok(Math.abs(gate.y - 20) < 0.05, "catwalk stair gate dropped resident");
});

test("bridge railings block both sides, slide diagonally and leave bridge ends open", () => {
  for (const side of [1, -1]) {
    const result = walk({ x: 90, y: 0.35, z: 0 }, { x: 0, z: side }, { seconds: 2 });
    assert.ok(Math.abs(result.z) >= 3 && Math.abs(result.z) <= 3.2, `bridge rail side ${side} position ${result.z}`);
    assert.ok(Math.abs(result.y - 0.35) < 0.05, `bridge rail side ${side} dropped resident`);
  }
  const diagonal = walk({ x: 85, y: 0.35, z: 2 }, { x: 1, z: 1 }, { seconds: 1.5 });
  assert.ok(diagonal.x > 87, "bridge rail did not slide diagonally");
  assert.ok(diagonal.z >= 3 && diagonal.z <= 3.2, "bridge rail diagonal movement tunneled");
  assert.ok(Math.abs(diagonal.y - 0.35) < 0.05);

  const exit = walk({ x: 79, y: 0.35, z: 0 }, { x: -1, z: 0 }, { seconds: 1.5 });
  assert.ok(exit.x < 77.5, "bridge end was blocked");
});

test("test plot fence blocks all railed sides with a south gate that keeps the hatch reachable", () => {
  const center = CONSTRUCTION_PLOT.center;
  const span = CONSTRUCTION_PLOT.cellsX * CONSTRUCTION_PLOT.cellSize + 0.6;
  const half = span / 2 - 0.25;

  const south = walk({ x: center.x + 3, y: 0.15, z: center.z + 5.2 }, { x: 0, z: -1 }, { seconds: 1.5, run: true, dt: 0.2 });
  assert.ok(south.z >= center.z + half + 0.3, `plot south fence passed through to z=${south.z}`);
  const north = walk({ x: center.x, y: 0.15, z: center.z - 5.2 }, { x: 0, z: 1 }, { seconds: 2 });
  assert.ok(north.z <= center.z - half - 0.3, `plot north fence passed through to z=${north.z}`);
  const east = walk({ x: center.x + 5.2, y: 0.15, z: center.z }, { x: -1, z: 0 }, { seconds: 2 });
  assert.ok(east.x >= center.x + half + 0.3, `plot east fence passed through to x=${east.x}`);
  const west = walk({ x: center.x - 5.2, y: 0.15, z: center.z }, { x: 1, z: 0 }, { seconds: 2 });
  assert.ok(west.x <= center.x - half - 0.3, `plot west fence passed through to x=${west.x}`);

  const entry = walk({ x: center.x, y: 0.15, z: center.z + 5.2 }, { x: 0, z: -1 }, { seconds: 1.2 });
  assert.ok(entry.z < center.z + half - 0.5, `plot gate blocked entry at z=${entry.z}`);
  assert.ok(entry.y > 0.2, `plot gate did not reach plot floor: y=${entry.y}`);

  const target = CAVERN_HATCH;
  const pathStart = { x: center.x, y: 0.27, z: center.z + 3 };
  const toHatch = walk(pathStart, { x: target.x - pathStart.x, z: target.z - pathStart.z }, { seconds: 2 });
  assert.ok(Math.hypot(toHatch.x - target.x, toHatch.z - target.z) < 1, "plot layout blocked path from gate to hatch");
  assert.ok(Math.abs(world.physics.ground(target.x, target.z, 0.27) - 0.27) < 0.02);
  assert.equal(world.physics.collide({ x: target.x, y: 0.27, z: target.z }, RADIUS, STEP_HEIGHT), false);
});

test("solid attraction stands register collision bounds", () => {
  for (const attraction of ATTRACTIONS.filter((item) => item.kind !== "plot")) {
    const standX = attraction.front.x + 3.35;
    const standZ = attraction.entrance.z;
    const result = walk({ x: standX + 1.2, y: 0.15, z: standZ }, { x: -1, z: 0 }, { seconds: 1.2 });
    const stop = result.x - standX;
    assert.ok(stop >= 0.7 && stop <= 0.85, `${attraction.id} stand stop ${stop}`);
    assert.ok(Math.abs(result.y - 0.15) < 0.05, `${attraction.id} stand dropped resident`);
  }
  const center = CONSTRUCTION_PLOT.center;
  const plotStand = walk({ x: center.x + 4.6 + 1.2, y: 0.15, z: center.z + 3.4 }, { x: -1, z: 0 }, { seconds: 1.2 });
  const stop = plotStand.x - (center.x + 4.6);
  assert.ok(stop >= 0.7 && stop <= 0.85, `plot stand stop ${stop}`);
});

test("stopped train remains boardable from the station platform", () => {
  const train = new Train(new T.Scene());
  train.update(0);
  const player = new Player(world.physics, train);
  player.pos.x = 0;
  player.pos.y = DECK;
  player.pos.z = -59.5;
  player.vel.x = 0;
  player.vel.y = 0;
  player.vel.z = 0;
  player.grounded = true;
  player.car = -1;
  player.cam.yaw = Math.PI;
  const dt = 1 / 60;
  for (let elapsed = 0; elapsed < 1.2; elapsed += dt) {
    player.boardCheck();
    train.update(0);
    if (player.car >= 0) player.ride();
    player.update(dt, { x: 0, y: 1, run: false, jump: false });
  }
  assert.ok(player.car >= 0, "resident could not board stopped train");
  assert.ok(Math.abs(player.pos.y - DECK) < 0.1, "resident lost train deck support");
  const before = { x: player.pos.x, z: player.pos.z };
  player.boardCheck();
  train.update(20);
  player.ride();
  assert.ok(Math.hypot(player.pos.x - before.x, player.pos.z - before.z) > 0.2, "resident did not ride moving train");
});

test.after(() => {
  if (!realDocument) delete globalThis.document;
});
