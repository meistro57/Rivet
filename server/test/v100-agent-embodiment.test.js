// filename: server/test/v100-agent-embodiment.test.js
// Mission 07 (#55): embodied agent interaction — grounded jump, cavern entry
// and exit through real interaction targets, region-aware navigation, and
// collision recovery that stops honestly instead of grinding into a railing.

import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../../vendor/three.js";
import { World } from "../../js/world.js";
import { Player } from "../../js/player.js";
import { cavernPhysics, toWorld, ARRIVAL, LADDER } from "../../js/cavern-core.js";
import { CAVERN_HATCH } from "../../js/plot.js";
import {
  AGENT_ACTIONS,
  AGENT_DEFAULT_CAPABILITIES,
  AGENT_OPT_IN_ACTIONS,
  AgentController,
  findPath,
  regionLimits,
  regionOf,
} from "../../js/agent-core.js";
import { AGENT_TOOL_MANIFEST, manifestFor } from "../../js/agent-protocol.js";

const noTrain = {
  cars: [],
  carAt: () => -1,
  toLocal: () => ({ x: 0, z: 0 }),
  toWorld: () => ({ x: 0, z: 0 }),
};

const realDocument = globalThis.document;
const canvasContext = new Proxy(
  {},
  {
    get: (target, key) => {
      if (key in target) return target[key];
      if (key === "measureText") return () => ({ width: 100 });
      if (key === "createRadialGradient") return () => ({ addColorStop() {} });
      return () => {};
    },
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  },
);
globalThis.document = {
  createElement: () => ({ getContext: () => canvasContext, width: 0, height: 0 }),
};

test.after(() => {
  if (realDocument === undefined) delete globalThis.document;
  else globalThis.document = realDocument;
});

let townPromise = null;
function townPhysics() {
  if (!townPromise) {
    townPromise = Promise.resolve(new World(new T.Scene(), { touch: false, month: 6 }).physics);
  }
  return townPromise;
}

/** The same underground space main.js binds, so the cavern is walkable here too. */
async function undergroundPhysics() {
  const physics = await townPhysics();
  physics.under = cavernPhysics(() => true);
  return physics;
}

function makeAgent(physics, { capabilities = [...AGENT_ACTIONS], ops = {}, ...options } = {}) {
  const player = new Player(physics, noTrain);
  let clock = 1_000_000;
  const calls = { entered: 0, left: 0, jumps: 0 };
  const controller = new AgentController({
    name: "Grommet",
    agentId: "grommet",
    capabilities,
    patrolEnabled: false,
    ops: {
      player,
      physics,
      getOthers: () => [],
      now: () => clock,
      ...ops,
    },
    ...options,
  });
  return {
    player,
    controller,
    calls,
    get now() {
      return clock;
    },
    tick(dt, input) {
      clock += dt * 1000;
      return controller.tick(dt, input);
    },
  };
}

function walkUntilArrived(agent, dt = 1 / 60, limit = 20_000) {
  let steps = 0;
  let jumps = 0;
  while (steps < limit) {
    const input = agent.tick(dt);
    if (input.jump) jumps += 1;
    agent.player.update(dt, input);
    steps += 1;
    if (!agent.controller.path && !agent.controller.goal) break;
  }
  return { steps, jumps };
}

test("jump and interact are opt-in capabilities and appear in the protocol manifest", () => {
  assert.deepEqual(AGENT_ACTIONS.slice(-2), ["jump", "interact"]);
  assert.deepEqual([...AGENT_OPT_IN_ACTIONS], ["say", "jump", "interact"]);
  assert.equal(AGENT_DEFAULT_CAPABILITIES.includes("jump"), false);
  assert.equal(AGENT_DEFAULT_CAPABILITIES.includes("interact"), false);
  assert.equal(AGENT_DEFAULT_CAPABILITIES.includes("walk_to"), true);
  assert.deepEqual([...AGENT_TOOL_MANIFEST.optInActions], ["say", "jump", "interact"]);
  assert.ok(AGENT_TOOL_MANIFEST.limits.jumpCooldownMs > 0);
  assert.ok(AGENT_TOOL_MANIFEST.limits.cavernRadius > AGENT_TOOL_MANIFEST.limits.walkRadius / 2);
  assert.equal(manifestFor("jump").inputSchema.properties.action.const, "jump");
  assert.deepEqual(manifestFor("interact").inputSchema.properties.target.enum, ["auto", "hatch", "ladder"]);
  assert.equal(manifestFor("teleport"), null);
});

test("a denied jump capability never queues a jump", async () => {
  const physics = await townPhysics();
  const agent = makeAgent(physics, { capabilities: ["self", "map", "walk_to", "stop"] });
  agent.player.teleport(0, 0.2, 20, 0);
  assert.equal(agent.controller.execute({ action: "jump" }).error, "capability_denied");
  const input = agent.tick(1 / 60);
  assert.equal(input.jump, false);
  assert.equal(agent.player.grounded, true);
  assert.equal(agent.controller.execute({ action: "interact" }).error, "capability_denied");
});

test("jump uses the real player physics: one bounded hop, cooldown, no second jump in the air", async () => {
  const physics = await townPhysics();
  const agent = makeAgent(physics, { ops: { now: () => agent.now } });
  agent.player.teleport(0.0, 0.2, 20, 0);
  const dt = 1 / 60;

  const first = agent.controller.execute({ action: "jump" });
  assert.deepEqual(first, { ok: true, action: "jump", region: "surface" });
  assert.equal(agent.controller.execute({ action: "jump" }).error, "jump_cooldown");

  const queued = agent.tick(dt);
  assert.equal(queued.jump, true, "the queued jump reaches Player.update");
  agent.player.update(dt, queued);
  assert.equal(agent.player.grounded, false);
  assert.ok(agent.player.vel.y > 0, "jumped, did not teleport");
  const launched = agent.player.pos.y;
  assert.ok(launched > 0.2 && launched < 0.4);

  // One request is one jump: nothing is re-fired while airborne.
  const next = agent.tick(dt);
  assert.equal(next.jump, false);
  agent.player.update(dt, next);
  assert.equal(agent.controller.execute({ action: "jump" }).error, "not_grounded");

  // Land again on real ground.
  let steps = 0;
  while (!agent.player.grounded && steps < 200) {
    agent.player.update(dt, { x: 0, y: 0, run: false, jump: false });
    steps += 1;
  }
  assert.equal(agent.player.grounded, true);
  assert.ok(agent.player.pos.y < launched + 0.05);

});

test("jump is refused mid-air and the cooldown expires on the injected clock", async () => {
  const physics = await townPhysics();
  let clock = 5_000_000;
  const agent = makeAgent(physics, { ops: { now: () => clock } });
  agent.player.teleport(0, 0.2, 20, 0);
  assert.equal(agent.controller.execute({ action: "jump" }).ok, true);
  agent.tick(1 / 60);
  agent.player.update(1 / 60, { x: 0, y: 0, run: false, jump: true });
  assert.equal(agent.player.grounded, false);
  assert.equal(agent.controller.execute({ action: "jump" }).error, "not_grounded");

  for (let i = 0; i < 120; i += 1) agent.player.update(1 / 60, { x: 0, y: 0, run: false, jump: false });
  assert.equal(agent.player.grounded, true);
  clock += 1000;
  assert.equal(agent.controller.execute({ action: "jump" }).error, "jump_cooldown");
  clock += 500;
  assert.equal(agent.controller.execute({ action: "jump" }).ok, true);
});

test("a wave holds movement and cancels a queued jump instead of firing it later", async () => {
  const physics = await townPhysics();
  const agent = makeAgent(physics);
  agent.player.teleport(0, 0.2, 20, 0);
  assert.equal(agent.controller.execute({ action: "jump" }).ok, true);
  assert.equal(agent.controller.execute({ action: "wave" }).ok, true);
  const input = agent.tick(1 / 60);
  assert.equal(input.jump, false);
  assert.equal(input.y, 0);
});

test("the region is measured from height and each floor has its own bounds", () => {
  assert.equal(regionOf(0.2), "surface");
  assert.equal(regionOf(-39.9), "cavern");
  const surface = regionLimits("surface");
  const cavern = regionLimits("cavern");
  assert.equal(surface.radius, 110);
  assert.deepEqual(surface.origin, { x: 0, z: 0 });
  assert.equal(cavern.radius, 80);
  assert.equal(cavern.origin.x, 3.4);
  assert.ok(cavern.minY < -39 && cavern.maxY < 0, "cavern feet band sits 40 m down");
});

test("a walk to the hatch descends into the cavern and cannot be done from inside", async () => {
  const physics = await undergroundPhysics();
  const agent = makeAgent(physics, {
    ops: {
      hatchAvailable: () => true,
      getScenario: () => null,
      enterCavern: () => {
        const a = toWorld(ARRIVAL, 0.05);
        agent.player.teleport(a.x, a.y, a.z, ARRIVAL.yaw);
        agent.calls.entered += 1;
        return { ok: true };
      },
      leaveCavern: () => ({ ok: false, error: "not_underground" }),
    },
  });
  agent.player.teleport(CAVERN_HATCH.x + 6, 0.2, CAVERN_HATCH.z + 4, 0);

  // Too far away: an honest no_target, not a magical latch.
  const far = agent.controller.execute({ action: "interact" });
  assert.equal(far.ok, false);
  assert.equal(far.error, "no_target");
  assert.equal(far.region, "surface");

  const map = agent.controller.execute({ action: "map" }).map;
  assert.equal(map.region, "surface");
  assert.deepEqual(map.interactions, [
    { target: "hatch", action: "enter", x: CAVERN_HATCH.x, z: CAVERN_HATCH.z },
  ]);

  const walk = agent.controller.execute({ action: "walk_to", x: CAVERN_HATCH.x, z: CAVERN_HATCH.z });
  assert.equal(walk.ok, true);
  const { steps } = walkUntilArrived(agent);
  assert.ok(steps < 6000);
  assert.ok(Math.hypot(agent.player.pos.x - CAVERN_HATCH.x, agent.player.pos.z - CAVERN_HATCH.z) <= 1.2);

  const inside = agent.controller.execute({ action: "interact" });
  assert.equal(inside.ok, true);
  assert.equal(inside.target, "hatch");
  assert.equal(inside.action, "enter");
  assert.equal(inside.region, "cavern");
  assert.equal(agent.calls.entered, 1);
  assert.ok(inside.position.y < -20, "reported position is after the interaction");

  // Underground the surface landmark list is no longer a valid target.
  assert.deepEqual(agent.controller.execute({ action: "walk_to", landmark: "town-square" }), {
    ok: false,
    error: "wrong_region",
    region: "cavern",
  });
  assert.equal(agent.controller.status().region, "cavern");
});

test("the ladder is the only way back up, and it needs the ladder's reach", async () => {
  const physics = await undergroundPhysics();
  const agent = makeAgent(physics, {
    ops: {
      hatchAvailable: () => true,
      leaveCavern: () => {
        agent.player.teleport(CAVERN_HATCH.x, 0.2, CAVERN_HATCH.z, 0);
        agent.calls.left += 1;
        return { ok: true };
      },
      enterCavern: () => ({ ok: false, error: "not_on_surface" }),
    },
  });
  const arrival = toWorld(ARRIVAL, 0.05);
  agent.player.teleport(arrival.x, arrival.y, arrival.z, ARRIVAL.yaw);
  assert.equal(agent.controller.status().region, "cavern");

  // Out along the adit, away from the ladder.
  const away = toWorld({ x: 0, z: -14 }, 0.05);
  agent.player.teleport(away.x, away.y, away.z, 0);
  const far = agent.controller.execute({ action: "interact" });
  assert.equal(far.ok, false);
  assert.equal(far.error, "no_target");
  assert.equal(far.region, "cavern");
  assert.equal(agent.controller.execute({ action: "interact", target: "hatch" }).ok, false);

  const map = agent.controller.execute({ action: "map" }).map;
  assert.equal(map.region, "cavern");
  assert.deepEqual(map.interactions, [
    { target: "ladder", action: "leave", x: toWorld(LADDER, 0.05).x, z: toWorld(LADDER, 0.05).z },
  ]);

  const walk = agent.controller.execute({ action: "walk_to", x: toWorld(LADDER, 0.05).x, z: toWorld(LADDER, 0.05).z });
  assert.equal(walk.ok, true);
  walkUntilArrived(agent);
  const back = agent.controller.execute({ action: "interact" });
  assert.equal(back.ok, true);
  assert.equal(back.target, "ladder");
  assert.equal(back.action, "leave");
  assert.equal(back.region, "surface");
  assert.equal(agent.calls.left, 1);
});

test("cavern pathfinding stays in the cavern's own air and refuses unknown targets", async () => {
  const physics = await undergroundPhysics();
  const arrival = toWorld(ARRIVAL, 0.05);
  const ladder = toWorld(LADDER, 0.05);
  const path = findPath(physics, arrival, ladder, { region: "cavern" });
  assert.equal(path.ok, true);
  assert.equal(path.region, "cavern");
  assert.ok(path.length > 0);
  for (const point of path.points) {
    assert.ok(point.z < -20 || point.z > 0, "stays in the underground grid");
  }
  const nowhere = findPath(physics, arrival, { x: 500, z: 500 }, { region: "cavern" });
  assert.equal(nowhere.ok, false);
  assert.equal(nowhere.error, "out_of_bounds");
  // A surface point is not reachable from the cavern in one search.
  const crossing = findPath(physics, arrival, { x: 0, z: 20 }, { region: "cavern" });
  assert.equal(crossing.ok, false);
  assert.equal(crossing.error, "no_path");
});

test("the old railing stall now yields to one grounded jump and reaches the goal", async () => {
  const physics = await townPhysics();
  const agent = makeAgent(physics);
  agent.player.teleport(8.8, 0.2, 35.2, 0);
  const target = { x: 0.62, z: -33.4 };

  const walk = agent.controller.execute({ action: "walk_to", x: target.x, z: target.z });
  assert.equal(walk.ok, true);
  // Player.update applies what it is given, so the jump flag has to be passed through.
  let steps = 0;
  let jumps = 0;
  while (steps < 20_000) {
    const input = agent.tick(1 / 60);
    if (input.jump) jumps += 1;
    agent.player.update(1 / 60, input);
    steps += 1;
    if (!agent.controller.path && !agent.controller.goal) break;
  }
  assert.ok(steps < 4000, `reached in ${steps} steps`);
  assert.equal(jumps, 1, "exactly one grounded jump to clear the railing");
  assert.ok(Math.hypot(agent.player.pos.x - target.x, agent.player.pos.z - target.z) <= 1.2);
  assert.equal(agent.controller.status().state, "idle");
  assert.equal(agent.controller.lastError, null);
  assert.equal(agent.controller.status().blockedAt, null);
});

test("a goal that cannot be reached stops honestly instead of grinding at the wall", async () => {
  const physics = await townPhysics();
  // Refuse the player's footsteps: the body stays put even though the
  // controller asks for a step, which is exactly what a collider does.
  const agent = makeAgent(physics);
  agent.player.update = () => false;
  agent.player.teleport(0, 0.2, 18, 0);
  const walk = agent.controller.execute({ action: "walk_to", landmark: "town-square" });
  assert.equal(walk.ok, true);

  let steps = 0;
  for (; steps < 6000; steps += 1) {
    agent.tick(1 / 60);
    if (agent.controller.status().state === "blocked") break;
  }
  const status = agent.controller.status();
  assert.equal(status.state, "blocked", `stopped after ${steps} steps`);
  assert.equal(agent.controller.lastError, "blocked");
  assert.ok(status.blockedAt, "reports where it was blocked");
  assert.equal(status.patrol.enabled, false, "does not resume patrol into the same wall");
  assert.equal(agent.controller.path, null, "released the path instead of hammering");
  const after = agent.tick(1 / 60);
  assert.equal(after.y, 0, "no further driving into the collider");
  assert.equal(agent.tick(1 / 60).y, 0);
});

test("walk_to into a blocked point from the cavern reports a bounded error, not a crash", async () => {
  const physics = await undergroundPhysics();
  const agent = makeAgent(physics);
  const arrival = toWorld(ARRIVAL, 0.05);
  agent.player.teleport(arrival.x, arrival.y, arrival.z, ARRIVAL.yaw);
  const result = agent.controller.execute({ action: "walk_to", x: arrival.x + 500, z: arrival.z });
  assert.equal(result.ok, false);
  assert.equal(result.error, "out_of_bounds");
  assert.equal(agent.controller.tick(1 / 60).y, 0);
});

test("server capability allowlist grants jump and interact only when provisioned", async () => {
  const { AGENT_ACTIONS: SERVER_ACTIONS, AGENT_DEFAULT_CAPABILITIES: SERVER_DEFAULTS } = await import(
    "../src/agents.js"
  );
  assert.deepEqual([...SERVER_ACTIONS], [...AGENT_ACTIONS]);
  assert.deepEqual([...SERVER_DEFAULTS], [...AGENT_DEFAULT_CAPABILITIES]);
  assert.equal(SERVER_DEFAULTS.includes("jump"), false);
  assert.equal(SERVER_DEFAULTS.includes("interact"), false);
  assert.equal(SERVER_DEFAULTS.includes("walk_to"), true);
});

test("a jump survives frames slower than its window, as on a headless runner", async () => {
  const physics = await townPhysics();
  let now = 10_000;
  const agent = makeAgent(physics, { ops: { now: () => now } });
  assert.equal(agent.controller.execute({ action: "jump" }).ok, true);
  now += 480; // one software-rendered frame
  assert.equal(agent.controller.tick(0.05).jump, true, "the first frame after asking always gets it");
  now += 480;
  assert.equal(agent.controller.tick(0.05).jump, false, "once");
});

test("a jump asked for in the middle of a wave is refused, not promised and dropped", async () => {
  const physics = await townPhysics();
  let now = 10_000;
  const agent = makeAgent(physics, { ops: { now: () => now } });
  assert.equal(agent.controller.execute({ action: "wave" }).ok, true);
  const got = agent.controller.execute({ action: "jump" });
  assert.equal(got.ok, false);
  assert.equal(got.error, "waving");
  assert.ok(got.retryAfterMs > 0);
  for (let i = 0; i < 60; i += 1) agent.controller.tick(0.05);
  assert.equal(agent.controller.execute({ action: "jump" }).ok, true);
});
