// filename: server/test/v080-agent-actions.test.js
// Scoped AI resident actions, collision-aware pathfinding and deterministic
// patrol driven through the real Player and Physics code.

import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../../vendor/three.js";
import { World } from "../../js/world.js";
import { Player } from "../../js/player.js";
import {
  AGENT_ACTIONS,
  AGENT_LABEL_SUFFIX,
  AGENT_LANDMARKS,
  AGENT_PATROL,
  AgentController,
  agentDisplayName,
  findPath,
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

let physicsPromise = null;
function townPhysics() {
  if (!physicsPromise) {
    physicsPromise = Promise.resolve(new World(new T.Scene(), { touch: false, month: 6 }).physics);
  }
  return physicsPromise;
}

function makeAgent(physics, { landmark = "grommet-grooves", ops = {}, ...options } = {}) {
  const player = new Player(physics, noTrain);
  const spot = AGENT_LANDMARKS[landmark];
  player.teleport(spot.x, 0.2, spot.z, 0);
  let clock = 1_000_000;
  const calls = { say: [], wave: 0 };
  const controller = new AgentController({
    name: "Grommet",
    agentId: "grommet",
    ops: {
      player,
      physics,
      getOthers: () => [],
      now: () => clock,
      say: (text) => calls.say.push(text),
      wave: () => {
        calls.wave += 1;
      },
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
    setNow(value) {
      clock = value;
    },
  };
}

function pointWalkable(physics, point, radius = 0.32) {
  const y = physics.ground(point.x, point.z, 0.25);
  if (!Number.isFinite(y)) return false;
  const probe = { x: point.x, y, z: point.z };
  return !physics.collide(probe, radius, 1.7);
}

test("agent labels and protocol manifest stay scoped and visible", () => {
  assert.equal(agentDisplayName("Grommet"), `Grommet${AGENT_LABEL_SUFFIX}`);
  assert.equal(agentDisplayName("Grommet [AI]"), "Grommet [AI]");
  assert.equal(agentDisplayName(""), "AI resident");
  assert.deepEqual(
    AGENT_TOOL_MANIFEST.actions.map((entry) => entry.name),
    [...AGENT_ACTIONS],
  );
  assert.equal(manifestFor("say").inputSchema.properties.text.maxLength, 200);
  assert.equal(manifestFor("teleport"), null);
  assert.equal(AGENT_TOOL_MANIFEST.limits.sayMinIntervalMs, 2000);
  assert.equal(AGENT_TOOL_MANIFEST.patrol.includes("grommet-grooves"), true);
});

test("pathfinding reaches every landmark and detours around collision obstacles", async () => {
  const physics = await townPhysics();
  const from = AGENT_LANDMARKS["town-square"];
  for (const [id, landmark] of Object.entries(AGENT_LANDMARKS)) {
    const direct = findPath(physics, from, landmark);
    assert.equal(direct.ok, true, `no path to ${id}`);
    if (id !== "town-square") {
      assert.ok(direct.points.length >= 2);
      assert.ok(direct.length > 0);
    }
    for (const point of direct.points) {
      assert.equal(pointWalkable(physics, point), true, `blocked path point to ${id}`);
    }
    const again = findPath(physics, from, landmark);
    assert.deepEqual(again.points, direct.points, `path to ${id} is deterministic`);
  }

  const throughFountain = findPath(
    physics,
    AGENT_LANDMARKS["town-square"],
    AGENT_LANDMARKS["north-street"],
  );
  assert.equal(throughFountain.ok, true);
  assert.ok(throughFountain.length > 66, "detoured around the fountain instead of walking through it");
  assert.ok(
    throughFountain.points.some((point) => Math.abs(point.x) > 4.5),
    "path leaves the straight line through the fountain",
  );
  for (const point of throughFountain.points) {
    assert.equal(pointWalkable(physics, point), true);
  }
  assert.equal(findPath(physics, from, { x: 500, z: 0 }).error, "out_of_bounds");
});

test("deterministic patrol walks the real player between Grommet's Grooves, square and streets", async () => {
  const physics = await townPhysics();
  const { player, controller } = makeAgent(physics, { patrolEnabled: true });
  const visited = [];
  let lastIndex = controller.patrolIndex;
  let steps = 0;
  const dt = 1 / 60;
  while (visited.length < AGENT_PATROL.length * 2 && steps < 16_000) {
    if (controller.patrolIndex !== lastIndex) {
      visited.push(AGENT_PATROL[lastIndex]);
      lastIndex = controller.patrolIndex;
    }
    const input = controller.tick(dt);
    const before = { x: player.pos.x, z: player.pos.z };
    player.update(dt, input);
    const moved = Math.hypot(player.pos.x - before.x, player.pos.z - before.z);
    assert.ok(moved <= 0.3, "agent uses player movement and never teleports");
    steps += 1;
    if (steps % 120 === 0) {
      const probe = { x: player.pos.x, y: player.pos.y, z: player.pos.z };
      assert.equal(physics.collide(probe, 0.3, 1.7), false, "agent stays out of solid geometry");
    }
  }
  const expected = [...AGENT_PATROL, ...AGENT_PATROL].slice(0, visited.length);
  assert.deepEqual(visited, expected);
  assert.ok(visited.length >= AGENT_PATROL.length, `patrol visited ${visited.join(", ")}`);
  assert.notEqual(controller.status().state, "stuck");
  assert.equal(controller.lastError, null);
});

test("walk_to uses pathfinding and real movement to reach a landmark without teleporting", async () => {
  const physics = await townPhysics();
  const { player, controller } = makeAgent(physics, {
    landmark: "town-square",
    patrolEnabled: false,
  });
  const result = controller.execute({ action: "walk_to", landmark: "grommet-grooves" });
  assert.equal(result.ok, true);
  assert.equal(result.target.landmark, "grommet-grooves");
  assert.ok(result.points >= 2);
  const dt = 1 / 60;
  let last = { x: player.pos.x, z: player.pos.z };
  let reached = false;
  for (let step = 0; step < 2400 && !reached; step += 1) {
    const input = controller.tick(dt);
    player.update(dt, input);
    const moved = Math.hypot(player.pos.x - last.x, player.pos.z - last.z);
    assert.ok(moved <= 0.3, "no teleport during walk_to");
    last = { x: player.pos.x, z: player.pos.z };
    if (!controller.path && controller.goal === null) reached = true;
  }
  assert.equal(reached, true, "agent reached the shop landmark");
  const target = AGENT_LANDMARKS["grommet-grooves"];
  assert.ok(Math.hypot(player.pos.x - target.x, player.pos.z - target.z) <= 1.2);
  assert.equal(controller.status().state, "idle");
  assert.equal(controller.status().patrol.enabled, false);
});

test("action surface is allowlisted, paused-safe and reports only bounded public state", async () => {
  const physics = await townPhysics();
  const others = [];
  for (let i = 0; i < 20; i += 1) {
    others.push({
      name: `Near${i}`,
      kind: i % 2 ? "agent" : "human",
      x: -20.6 + (i % 5) * 0.4,
      z: -34 + Math.floor(i / 5) * 0.4,
    });
  }
  others.push({ name: "Grommet Too", kind: "agent", x: -19.6, z: -34 });
  others.push({ name: "Private Chat", kind: "human", x: 500, z: 500 });
  const { player, controller } = makeAgent(physics, {
    ops: { getOthers: () => others, getWeather: () => "fog" },
  });

  const self = controller.execute({ action: "self" });
  assert.equal(self.ok, true);
  assert.equal(self.self.name, "Grommet");
  assert.equal(self.self.label, "Grommet [AI]");
  assert.equal(self.self.kind, "agent");
  assert.equal(self.self.agentId, "grommet");
  assert.equal(self.self.position.x, player.pos.x);

  const look = controller.execute({ action: "look" });
  assert.equal(look.ok, true);
  assert.ok(look.observation.nearbyPlayers.length <= 10);
  assert.equal(look.observation.nearbyPlayers.some((p) => p.name === "Private Chat"), false);
  const agentRow = look.observation.nearbyPlayers.find((p) => p.kind === "agent");
  assert.ok(agentRow.label.endsWith(" [AI]"));
  assert.equal("messages" in look.observation, false);
  assert.equal("chat" in look.observation, false);
  assert.equal(JSON.stringify(look).includes("cave"), false);

  const map = controller.execute({ action: "map" });
  assert.equal(map.ok, true);
  assert.equal(map.map.landmarks.length, Object.keys(AGENT_LANDMARKS).length);
  assert.ok(map.map.attractions.some((entry) => entry.id === "grommet-grooves"));
  assert.deepEqual(map.map.patrolRoute, [...AGENT_PATROL]);

  assert.deepEqual(controller.execute(null), { ok: false, error: "invalid_request" });
  assert.deepEqual(controller.execute({ action: "teleport" }), { ok: false, error: "unknown_action" });
  assert.deepEqual(
    controller.execute({ action: "walk_to", landmark: "moon" }),
    { ok: false, error: "unknown_landmark" },
  );
  assert.deepEqual(
    controller.execute({ action: "walk_to", x: 500, z: 0 }),
    { ok: false, error: "out_of_bounds" },
  );

  assert.equal(controller.setPaused(true), true);
  assert.equal(controller.execute({ action: "walk_to", landmark: "town-square" }).error, "agent_paused");
  assert.equal(controller.execute({ action: "self" }).self.paused, true);
  assert.equal(controller.execute({ action: "stop" }).ok, true);
  const frozen = controller.tick(1 / 60);
  assert.equal(frozen.y, 0);
  controller.setPaused(false);
  assert.equal(controller.execute({ action: "stop" }).stopped, true);
  assert.equal(controller.status().patrol.enabled, false);
  assert.equal(controller.tick(1 / 60).y, 0);
});

test("wave plays the visible animation once and say is opt-in, public and rate-limited", async () => {
  const physics = await townPhysics();
  const { controller, calls, setNow } = makeAgent(physics);
  assert.equal(controller.execute({ action: "wave" }).ok, true);
  assert.equal(calls.wave, 1);
  assert.equal(controller.tick(1 / 60).y, 0, "emote holds movement briefly");

  assert.deepEqual(
    controller.execute({ action: "say", text: "Hello" }),
    { ok: false, error: "say_disabled" },
  );
  assert.equal(controller.setSayEnabled(true), true);
  assert.equal(controller.execute({ action: "say", text: 42 }).error, "invalid_text");
  assert.equal(controller.execute({ action: "say", text: "x".repeat(201) }).error, "text_too_long");
  const first = controller.execute({ action: "say", text: "  Hello\n\ttown  " });
  assert.deepEqual(first, { ok: true, said: "Hello town", public: true });
  assert.deepEqual(calls.say, ["Hello town"]);
  const limited = controller.execute({ action: "say", text: "Again" });
  assert.equal(limited.ok, false);
  assert.equal(limited.error, "rate_limited");
  assert.ok(limited.retryAfterMs > 0);

  let now = 1_000_000;
  setNow(now);
  const fresh = makeAgent(physics, {
    ops: { now: () => now, say: () => {} },
  });
  fresh.controller.setSayEnabled(true);
  for (let i = 0; i < 20; i += 1) {
    now += 2000;
    assert.equal(fresh.controller.execute({ action: "say", text: `line ${i}` }).ok, true);
  }
  const overMinute = fresh.controller.execute({ action: "say", text: "one too many" });
  assert.equal(overMinute.error, "rate_limited");
  now += 60_000;
  assert.equal(fresh.controller.execute({ action: "say", text: "later" }).ok, true);
});
test("controller enforces issuer-signed capabilities for actions, patrol and public say", async () => {
  const physics = await townPhysics();
  const restricted = makeAgent(physics, {
    capabilities: ["self"],
    patrolEnabled: true,
  });
  assert.deepEqual(restricted.controller.status().capabilities, ["self"]);
  assert.equal(restricted.controller.execute({ action: "self" }).ok, true);
  for (const action of ["look", "map", "stop", "wave"]) {
    assert.equal(
      restricted.controller.execute({ action }).error,
      "capability_denied",
      `${action} requires its capability`,
    );
  }
  assert.equal(
    restricted.controller.execute({ action: "walk_to", landmark: "town-square" }).error,
    "capability_denied",
  );
  assert.equal(
    restricted.controller.execute({ action: "say", text: "hello" }).error,
    "capability_denied",
  );
  assert.equal(restricted.controller.setPatrol(true), false);
  assert.equal(restricted.controller.status().patrol.enabled, false);
  assert.equal(restricted.controller.tick(1 / 60).y, 0);

  const mover = makeAgent(physics, {
    landmark: "town-square",
    capabilities: ["self", "look", "map", "walk_to", "stop", "wave"],
    patrolEnabled: true,
  });
  assert.equal(mover.controller.status().patrol.enabled, true);
  assert.equal(mover.controller.execute({ action: "look" }).ok, true);
  assert.equal(mover.controller.execute({ action: "map" }).ok, true);
  assert.equal(mover.controller.execute({ action: "wave" }).ok, true);
  assert.equal(mover.controller.execute({ action: "say", text: "no grant" }).error, "capability_denied");
  assert.equal(mover.controller.execute({ action: "walk_to", landmark: "town-square" }).ok, true);
  assert.equal(mover.controller.execute({ action: "stop" }).ok, true);
});
