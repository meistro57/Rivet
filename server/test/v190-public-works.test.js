// filename: server/test/v190-public-works.test.js
// Cooperative Public Works (issue #59): declarative project engine, protected
// geometry and walkable construction site, server-authoritative atomic
// material deliveries from mined bags, shared persistent progress, optional
// acknowledgements, completion ceremony, operator reset/rollback, future AI
// contract boundary, client panel/view and restart recovery.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as T from "../../vendor/three.js";
import { completeLogin, createTestContext, makeClientKey } from "./helpers.js";
import { idKey, worldCall } from "./mission05-helpers.js";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/errors.js";
import { WorldStore } from "../src/world-store.js";
import { MINE_DEFAULTS, MINE_MATERIALS, minerSnapshot } from "../src/mine.js";
import {
  PUBLIC_WORKS_DEFAULTS,
  applyPublicWorksDelivery,
  createPublicWorksState,
  findPublicWorksReceipt,
  forgetPublicWorksContributor,
  publicPublicWorksState,
  publicWorksSummary,
  resetPublicWorks,
  rollbackPublicWorks,
  validatePublicWorksAction,
} from "../src/public-works.js";
import {
  PUBLIC_WORKS,
  PUBLIC_WORKS_AGENT_CONTRACT,
  PUBLIC_WORKS_CONTRACT,
  PUBLIC_WORKS_KINDS,
  PUBLIC_WORKS_LIMITS,
  PUBLIC_WORKS_MATERIALS,
  PUBLIC_WORKS_PROJECTS,
  PUBLIC_WORKS_PROJECT_IDS,
  describePublicWorksError,
  publicWorksAgentContractProblems,
  publicWorksAttraction,
  publicWorksBlocks,
  publicWorksBudget,
  publicWorksCapstone,
  publicWorksById,
  publicWorksColliderProblems,
  publicWorksInteraction,
  publicWorksMaterialTotals,
  publicWorksSnapshot,
  publicWorksTierColliders,
  resolvePublicWorksRequirements,
  validatePublicWorksManifest,
  validatePublicWorksPlacement,
  validatePublicWorksRequirements,
} from "../../js/public-works-core.js";
import { createPublicWorksPanel } from "../../js/public-works-panel.js";
import { WorldClient } from "../../js/world-client.js";
import { featureEnabled } from "../../js/environment.js";
import { Physics } from "../../js/physics.js";
import { MATERIALS as CLIENT_MATERIALS } from "../../js/mine-core.js";
import { RELEASES } from "../../js/releases.js";

class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attrs = {};
    this.dataset = {};
    this.listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.textContent = "";
    this.value = "";
    this.className = "";
    this.width = 0;
    this.height = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.scrollTop = 0;
    this.classList = { toggle: () => {}, add: () => {}, remove: () => {} };
    this.style = {};
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node === null || node === undefined) continue;
      this.children.push(typeof node === "object" ? node : { textContent: String(node), children: [] });
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  getAttribute(name) {
    return this.attrs[name] ?? null;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }
  focus() {
    this.focused = true;
  }
  getContext() {
    const node = this;
    const context = new Proxy(
      { canvas: node },
      {
        get: (target, key) => {
          if (key in target) return target[key];
          if (key === "measureText") return (text) => ({ width: String(text).length * 10 });
          if (key === "createRadialGradient" || key === "createLinearGradient") return () => ({ addColorStop() {} });
          return () => {};
        },
        set: (target, key, value) => {
          target[key] = value;
          return true;
        },
      },
    );
    return context;
  }
  get text() {
    return [this.textContent, ...this.children.map((child) => child.text ?? child.textContent ?? "")]
      .filter(Boolean)
      .join(" ");
  }
  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll?.(predicate, out);
    return out;
  }
}

const previousDocument = globalThis.document;
globalThis.document = { createElement: (tag) => new FakeNode(tag) };

const { World, EDGE, terrain } = await import("../../js/world.js");
const { Player } = await import("../../js/player.js");
const { trackDistance } = await import("../../js/train.js");
const { PublicWorksView, publicWorksVenue } = await import("../../js/public-works-view.js");
const places = await import("../../js/attractions.js");
const map = await import("../../js/town-map.js");

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const SERVER_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ZERO_BAG = Object.fromEntries(PUBLIC_WORKS_MATERIALS.map((m) => [m, 0]));
const TOTALS = publicWorksMaterialTotals(resolvePublicWorksRequirements(PUBLIC_WORKS));

async function town(t, { env = {}, dir = null, now = NOW } = {}) {
  const home = dir ?? mkdtempSync(join(tmpdir(), "rivet-public-works-"));
  if (!dir) t.after(() => rmSync(home, { recursive: true, force: true }));
  const time = { now };
  const file = join(home, "world.json");
  const ctx = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "test",
      WORLD_STATE_ENABLED: "true",
      WORLD_STATE_FILE: file,
      WORLD_PUBLIC_WORKS_ENABLED: "true",
      WORLD_MINING_ENABLED: "true",
      WORLD_MUTATION_RATE_PER_MINUTE: "10000",
      RATE_LIMIT_MAX: "10000",
      ...env,
    },
    { clock: () => time.now },
  );
  t.after(() => ctx.close());
  return { ctx, time, file, home };
}

const world = (ctx) => ctx.service.world;
const store = (ctx) => world(ctx).store;
const idOf = (who) => who.login.data.resident.id;

let keys = 0;
async function resident(ctx, code = "allowed-code") {
  const key = makeClientKey();
  const account = ctx.mock.state.codes.get(code);
  const login = await completeLogin(ctx, key, { code });
  let signedInAt = world(ctx).clock();
  const call = async (request) => {
    if (world(ctx).clock() - signedInAt > 2 * MIN) {
      ctx.mock.registerUser({ code, ...account });
      login.data = (await completeLogin(ctx, key, { code })).data;
      signedInAt = world(ctx).clock();
    }
    return worldCall(ctx, key, login.data, { issuedAt: world(ctx).clock(), ...request });
  };
  const post = (payload) => call({ action: "public-works-act", path: "/world/public-works/act", payload });
  const state = async () => (await call({ action: "state" })).data;
  const publicWorks = async () => (await state()).publicWorks;
  const deliver = async ({ material, amount, acknowledge = false, projectId = PUBLIC_WORKS.id, seq = null, key: fixedKey = null, ...extra }) => {
    const currentSeq = seq ?? (await publicWorks()).you?.seq ?? 0;
    return post({
      idempotencyKey: fixedKey ?? idKey(`pw${++keys}k`),
      seq: currentSeq,
      act: "deliver",
      projectId,
      material,
      amount,
      acknowledge,
      ...extra,
    });
  };
  return { key, login, call, state, post, publicWorks, deliver };
}

function give(ctx, residentId, bag = {}) {
  store(ctx).update((draft) => {
    const current = draft.mine.miners[residentId];
    if (current) {
      current.bag = { ...current.bag, ...bag };
      return;
    }
    draft.mine.miners[residentId] = {
      seq: 0,
      bag: { ...ZERO_BAG, ...bag },
      tokens: 0,
      day: new Date(world(ctx).clock()).toISOString().slice(0, 10),
      strikes: 0,
      nextStrikeAt: 0,
      lastAt: world(ctx).clock(),
      drops: [],
      receipts: [],
    };
  });
}

const projectOf = (view) => view.projects.find((p) => p.id === PUBLIC_WORKS.id);

// ---------- Registry, gating and reusable manifest engine ----------

test("PUBLIC_WORKS is opt-in, off by default in live config, and keeps existing feature flags intact", () => {
  assert.equal(featureEnabled({ FEATURES: {} }, "PUBLIC_WORKS"), false);
  assert.equal(featureEnabled({ FEATURES: { PUBLIC_WORKS: true } }, "PUBLIC_WORKS"), true);
  assert.equal(featureEnabled({ FEATURES: { PUBLIC_WORKS: false } }, "PUBLIC_WORKS"), false);
  assert.equal(RELEASES[0].version, "0.19.0");
  assert.equal(RELEASES[0].title, "Cooperative Public Works");
  const required = { CAVERN: true, RACES: true, VOICE: true, CINEMATIC: true, VORTEX_LAB: true, BLAST_PIT: true, TRAIL: true, ASSET_FOUNDRY: true, INTERIORS: true, THEATRE: true, HIVE_VENUES: true };
  for (const [feature, value] of Object.entries(required)) assert.equal(featureEnabled({ FEATURES: required }, feature), value);
  assert.equal(PUBLIC_WORKS.contract, PUBLIC_WORKS_CONTRACT);
  assert.equal(PUBLIC_WORKS_PROJECTS[PUBLIC_WORKS.id], PUBLIC_WORKS);
  assert.deepEqual(PUBLIC_WORKS_PROJECT_IDS, ["riveted-step-pyramid"]);
  assert.equal(publicWorksById("missing"), null);
  assert.deepEqual(PUBLIC_WORKS_MATERIALS, [...MINE_MATERIALS]);
  assert.deepEqual(PUBLIC_WORKS_MATERIALS, Object.keys(CLIENT_MATERIALS));
  assert.deepEqual(Object.keys(CLIENT_MATERIALS), [...PUBLIC_WORKS_MATERIALS]);
});

test("declarative manifests support monuments, bridges, towers and shops with validation", () => {
  assert.deepEqual([...PUBLIC_WORKS_KINDS], ["monument", "bridge", "tower", "shop"]);
  assert.equal(validatePublicWorksManifest(PUBLIC_WORKS).ok, true);
  for (const kind of PUBLIC_WORKS_KINDS) {
    const manifest = {
      ...PUBLIC_WORKS,
      id: `future-${kind}`,
      name: `Future ${kind}`,
      kind,
      stages: PUBLIC_WORKS.stages.map((stage) => ({ ...stage, materials: { ...stage.materials }, tier: { ...stage.tier } })),
    };
    assert.deepEqual(validatePublicWorksManifest(manifest).problems, [], kind);
    assert.equal(publicWorksSnapshot(manifest, null).stageCount, 4);
    assert.ok(publicWorksBlocks(manifest).length === 52);
  }
  const bad = {
    ...PUBLIC_WORKS,
    id: "Bad Id",
    kind: "castle",
    contract: "wrong/1",
    stages: [{ id: "x", name: "X", materials: { wood: 1, coal: 0 }, tier: { half: 99, height: 0, grid: 0 } }],
  };
  const result = validatePublicWorksManifest(bad);
  assert.equal(result.ok, false);
  assert.ok(result.problems.length >= 4);
  const noStage = validatePublicWorksManifest({ ...PUBLIC_WORKS, stages: [] });
  assert.equal(noStage.ok, false);
  assert.throws(() => publicWorksVenue({ ...PUBLIC_WORKS, id: "bad", stages: [] }), /invalid public works manifest/);
});

test("the site preserves terrain, roads, railway and existing places; protected geometry and collision are validated", () => {
  const plain = new World(new T.Scene(), { touch: true, month: 6 });
  const venue = publicWorksVenue(PUBLIC_WORKS);
  const site = new World(new T.Scene(), { touch: true, month: 6, venues: [venue] });
  assert.equal(site.rivets.length, plain.rivets.length);
  assert.equal(site.pitch.x, plain.pitch.x);
  assert.equal(site.pitch.z, plain.pitch.z);
  for (const [x, z] of [[0, 0], [45.5, 45.5], [-81.2, 81.2], [-78.6, -78.6], [108.2, -7.2], [77, 77], [73, -27.5], [PUBLIC_WORKS.clear.x + PUBLIC_WORKS.clear.half + 1, PUBLIC_WORKS.clear.z], [PUBLIC_WORKS.entrance.x, PUBLIC_WORKS.entrance.z]]) {
    assert.ok(Math.abs(site.physics.terrain(x, z) - terrain(x, z)) < 1e-9, `terrain unchanged at ${x},${z}`);
    assert.ok(Math.abs(site.physics.terrain(x, z) - plain.physics.terrain(x, z)) < 1e-9);
  }
  const roadAt = (x, z) => {
    // Town streets and cross streets (the venue must stay clear of these).
    if (Math.abs(z) < 5.5 && Math.abs(x) > 30 && Math.abs(x) < 120) return true;
    if (Math.abs(x) < 5.5 && Math.abs(z) > 30 && Math.abs(z) < 120) return true;
    if (Math.abs(Math.abs(x) - 62) < 5.5 && Math.abs(z) < 68) return true;
    if (Math.abs(Math.abs(z) - 62) < 5.5 && Math.abs(x) < 68) return true;
    return false;
  };
  const existing = [
    { id: "pit", name: "The Blast Pit", entrance: { x: -81.2, z: 81.2 }, arrivalRadius: 12 },
    { id: "trail", name: "Whispering Creek Trail", entrance: { x: 108.2, z: -7.2 }, arrivalRadius: 4 },
    { id: "vortex", name: "Ohm's Vortex Lab", entrance: { x: -78.6, z: -78.6 }, arrivalRadius: 8 },
    { id: "foundry", name: "Asset Foundry", entrance: { x: 77, z: 77 }, arrivalRadius: 10 },
    { id: "theatre", name: "The Mechanical Theatre", entrance: { x: 73, z: -24.7 }, arrivalRadius: 5 },
  ];
  const placement = validatePublicWorksPlacement(PUBLIC_WORKS, {
    terrain,
    trackDistance,
    roadAt,
    attractions: existing,
    edge: EDGE,
  });
  assert.deepEqual(placement.problems, [], JSON.stringify(placement.problems));
  assert.ok(Math.hypot(PUBLIC_WORKS.clear.x + PUBLIC_WORKS.clear.half, PUBLIC_WORKS.clear.z) <= EDGE);
  assert.ok(trackDistance(PUBLIC_WORKS.clear.x, PUBLIC_WORKS.clear.z) > 20);

  // Overlap with another project or a road is refused.
  const overlapping = validatePublicWorksPlacement(
    { ...PUBLIC_WORKS, id: "river-bridge", kind: "bridge" },
    { otherProjects: [PUBLIC_WORKS], roadAt: () => true, trackDistance: () => 1, railMargin: 5 },
  );
  assert.equal(overlapping.ok, false);
  assert.ok(overlapping.problems.some((problem) => /overlap/.test(problem)));
  assert.ok(overlapping.problems.some((problem) => /road/.test(problem)));
  assert.ok(overlapping.problems.some((problem) => /railway/.test(problem)));

  const colliders = publicWorksTierColliders(PUBLIC_WORKS);
  assert.equal(colliders.length, 4);
  assert.deepEqual(publicWorksColliderProblems(PUBLIC_WORKS), []);
  for (const collider of colliders) {
    assert.ok(collider.y0 >= PUBLIC_WORKS.pad.top);
    for (const spot of [PUBLIC_WORKS.delivery, PUBLIC_WORKS.noticeboard]) {
      const dx = Math.max(collider.x0 - spot.x, 0, spot.x - collider.x1);
      const dz = Math.max(collider.z0 - spot.z, 0, spot.z - collider.z1);
      assert.ok(Math.hypot(dx, dz) > 0.8);
    }
  }
});

test("the construction site is walkable: ramp, pad, delivery station and noticeboard are reachable", () => {
  const site = new World(new T.Scene(), { touch: true, month: 6, venues: [publicWorksVenue(PUBLIC_WORKS)] });
  const train = { cars: [], carAt: () => -1 };
  const walk = (from, to, seconds = 14) => {
    const player = new Player(site.physics, train);
    player.teleport(from.x, from.y ?? site.physics.ground(from.x, from.z, 2), from.z);
    let steps = 0;
    for (let i = 0; i < seconds * 30; i++) {
      const dx = to.x - player.pos.x;
      const dz = to.z - player.pos.z;
      if (Math.hypot(dx, dz) < 0.35) break;
      player.cam.yaw = Math.atan2(dx, dz);
      player.update(1 / 30, { x: 0, y: 1, run: false, jump: false });
      steps += 1;
    }
    return { ...player.pos, steps };
  };
  assert.ok(Math.abs(site.physics.ground(PUBLIC_WORKS.pad.x, PUBLIC_WORKS.pad.z, 3) - PUBLIC_WORKS.pad.top) < 1e-6);
  assert.ok(Math.abs(site.physics.ground(PUBLIC_WORKS.entrance.x, PUBLIC_WORKS.entrance.z, 2) - terrain(PUBLIC_WORKS.entrance.x, PUBLIC_WORKS.entrance.z)) < 0.2);
  const atDelivery = walk(PUBLIC_WORKS.entrance, PUBLIC_WORKS.delivery);
  assert.ok(Math.hypot(atDelivery.x - PUBLIC_WORKS.delivery.x, atDelivery.z - PUBLIC_WORKS.delivery.z) < 0.6, JSON.stringify(atDelivery));
  assert.ok(Math.abs(atDelivery.y - PUBLIC_WORKS.pad.top) < 0.05);
  const atNotice = walk(atDelivery, PUBLIC_WORKS.noticeboard);
  assert.ok(Math.hypot(atNotice.x - PUBLIC_WORKS.noticeboard.x, atNotice.z - PUBLIC_WORKS.noticeboard.z) < 0.6, JSON.stringify(atNotice));
  const backDown = walk(atNotice, { x: PUBLIC_WORKS.entrance.x, z: PUBLIC_WORKS.entrance.z });
  assert.ok(Math.hypot(backDown.x - PUBLIC_WORKS.entrance.x, backDown.z - PUBLIC_WORKS.entrance.z) < 0.6);
  assert.ok(backDown.y < 0.35, "walked back down the ramp");

  assert.equal(publicWorksInteraction(PUBLIC_WORKS.delivery, PUBLIC_WORKS)?.kind, "delivery");
  assert.equal(publicWorksInteraction(PUBLIC_WORKS.noticeboard, PUBLIC_WORKS)?.kind, "noticeboard");
  assert.equal(publicWorksInteraction({ x: PUBLIC_WORKS.build.x, y: PUBLIC_WORKS.pad.top, z: PUBLIC_WORKS.build.z }, PUBLIC_WORKS)?.kind, "site");
  assert.equal(publicWorksInteraction(PUBLIC_WORKS.entrance, PUBLIC_WORKS)?.kind, "entrance");
  assert.equal(publicWorksInteraction({ x: 0, y: 0, z: 0 }, PUBLIC_WORKS), null);
});

test("the pyramid has visible staged blocks, capacity budgets and a Places entry", () => {
  const blocks = publicWorksBlocks(PUBLIC_WORKS);
  assert.equal(blocks.length, 52);
  assert.deepEqual([...new Set(blocks.map((b) => b.stageId))], PUBLIC_WORKS.stages.map((s) => s.id));
  for (const stage of PUBLIC_WORKS.stages) {
    const list = blocks.filter((b) => b.stageId === stage.id);
    assert.equal(list.length, stage.tier.grid * stage.tier.grid);
    assert.deepEqual(list.map((b) => b.index), list.map((_, i) => i));
  }
  const cap = publicWorksCapstone(PUBLIC_WORKS);
  assert.ok(cap.y > PUBLIC_WORKS.pad.top + 4);
  assert.equal(cap.x, PUBLIC_WORKS.build.x);
  for (const material of PUBLIC_WORKS_MATERIALS) assert.ok(TOTALS[material] >= 1);
  const low = publicWorksBudget("low");
  const medium = publicWorksBudget("medium");
  const high = publicWorksBudget("high", { touch: false });
  const touch = publicWorksBudget("high", { touch: true });
  const calm = publicWorksBudget("high", { calm: true });
  assert.ok(low.confetti <= medium.confetti && medium.confetti <= high.confetti);
  assert.ok(touch.confetti < high.confetti);
  assert.ok(calm.confetti < high.confetti);
  assert.equal(low.capGlow, false);
  assert.equal(high.capGlow, true);
  assert.equal(touch.shadows, false);

  const attraction = publicWorksAttraction(PUBLIC_WORKS);
  assert.equal(attraction.id, PUBLIC_WORKS.id);
  assert.equal(attraction.feature, "PUBLIC_WORKS");
  assert.equal(attraction.kind, "public-works");
  assert.equal(attraction.entrance.x, PUBLIC_WORKS.entrance.x);
  assert.equal(attraction.mapPoints.length, 2);
  places.openAttractions((feature) => feature === "PUBLIC_WORKS");
  assert.ok(places.getAttraction(PUBLIC_WORKS.id));
  assert.ok(places.ATTRACTIONS.some((entry) => entry.id === PUBLIC_WORKS.id));
  places.openAttractions(() => false);
  assert.equal(places.getAttraction(PUBLIC_WORKS.id), null);
  map.includeOnMap([PUBLIC_WORKS.entrance, PUBLIC_WORKS.delivery]);
  assert.ok(map.TOWN_MAP_BOUNDS.minX <= PUBLIC_WORKS.entrance.x);
});

test("the future AI contribution contract is scoped, human-only and grants no mutation authority", () => {
  assert.deepEqual(publicWorksAgentContractProblems(PUBLIC_WORKS_AGENT_CONTRACT), []);
  assert.equal(PUBLIC_WORKS_AGENT_CONTRACT.version, "rivet-public-works-agent/1");
  assert.equal(PUBLIC_WORKS_AGENT_CONTRACT.issue, 63);
  assert.equal(PUBLIC_WORKS_AGENT_CONTRACT.humanOnly, true);
  assert.equal(PUBLIC_WORKS_AGENT_CONTRACT.status, "proposed-not-enabled");
  assert.equal(PUBLIC_WORKS_AGENT_CONTRACT.grants.worldMutationAuthority, false);
  assert.equal(PUBLIC_WORKS_AGENT_CONTRACT.grants.miningAuthority, false);
  assert.equal(PUBLIC_WORKS_AGENT_CONTRACT.requires.humanSupervision, true);
  assert.ok(PUBLIC_WORKS_AGENT_CONTRACT.allowedActions.every((action) => action === "deliver"));
  assert.ok(Object.isFrozen(PUBLIC_WORKS_AGENT_CONTRACT));
});

// ---------- Server-authoritative deliveries ----------

test("a resident delivers mined materials atomically and changes nothing when the bag is short", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx);
  let view = await alice.publicWorks();
  assert.equal(view.available, true);
  assert.equal(view.contract, PUBLIC_WORKS_CONTRACT);
  assert.deepEqual(view.you.bag, ZERO_BAG);
  assert.equal(projectOf(view).delivered.coal, 0);
  assert.equal(projectOf(view).stages[0].status, "active");
  assert.equal(projectOf(view).stages[1].status, "locked");

  give(ctx, idOf(alice), { coal: 10, copper: 4 });
  const first = await alice.deliver({ material: "coal", amount: 4 });
  assert.equal(first.res.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.duplicate, false);
  assert.deepEqual(first.data.mine.you.bag, { ...ZERO_BAG, coal: 6, copper: 4 });
  assert.equal(first.data.outcome.delivered.coal, 4);
  assert.equal(first.data.publicWorks.you.bag.coal, 6);
  assert.equal(projectOf(first.data.publicWorks).delivered.coal, 4);
  view = await alice.publicWorks();
  assert.equal(projectOf(view).delivered.coal, 4);
  assert.equal(view.you.seq, 1);

  const short = await alice.deliver({ material: "copper", amount: 8, seq: 1 });
  assert.deepEqual([short.res.status, short.data.error], [409, "insufficient_inventory"]);
  const after = await alice.publicWorks();
  assert.equal(projectOf(after).delivered.coal, 4);
  assert.equal(after.you.seq, 1, "a refused delivery does not advance the sequence");
  assert.equal(after.you.bag.coal, 6);

  const over = await alice.deliver({ material: "copper", amount: 17, seq: 1 });
  assert.deepEqual([over.res.status, over.data.error], [409, "over_delivery"]);
  const badMaterial = await alice.deliver({ material: "wood", amount: 1, seq: 1 });
  assert.deepEqual([badMaterial.res.status, badMaterial.data.error], [400, "invalid_material"]);
  const zero = await alice.deliver({ material: "coal", amount: 0, seq: 1 });
  assert.deepEqual([zero.res.status, zero.data.error], [400, "invalid_amount"]);
  const tooMany = await alice.deliver({ material: "coal", amount: PUBLIC_WORKS_LIMITS.maxDelivery + 1, seq: 1 });
  assert.deepEqual([tooMany.res.status, tooMany.data.error], [400, "invalid_amount"]);
  const extra = await alice.deliver({ material: "coal", amount: 1, seq: 1, extra: true });
  assert.deepEqual([extra.res.status, extra.data.error], [400, "invalid_payload"]);
  const unknown = await alice.deliver({ material: "coal", amount: 1, projectId: "nope", seq: 1 });
  assert.deepEqual([unknown.res.status, unknown.data.error], [404, "unknown_project"]);
  const stale = await alice.deliver({ material: "coal", amount: 1, seq: 0 });
  assert.deepEqual([stale.res.status, stale.data.error], [409, "stale_action"]);
  assert.equal(projectOf(await alice.publicWorks()).delivered.coal, 4);
});

test("stages complete in order, the final stage records a completion milestone and notice", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx);
  give(ctx, idOf(alice), { ...TOTALS });
  const staged = [
    { material: "coal", amount: 12 },
    { material: "copper", amount: 8 },
    { material: "iron", amount: 8 },
  ];
  let response;
  for (const [index, item] of staged.entries()) {
    response = await alice.deliver(item);
    assert.equal(response.res.status, 200, JSON.stringify(response.data));
    if (index < staged.length - 1) assert.equal(response.data.outcome.completed, false);
  }
  assert.deepEqual(response.data.outcome.stageCompleted, ["foundation"]);
  let project = projectOf(response.data.publicWorks);
  assert.equal(project.stages[0].status, "complete");
  assert.equal(project.stages[1].status, "active");
  assert.equal(project.completed, false);
  assert.equal(project.percent, Math.round((28 / 56) * 10000) / 10000);

  // Deliver early materials for later stages; stages still complete in order.
  await alice.deliver({ material: "gold", amount: 4 });
  await alice.deliver({ material: "crystal", amount: 2 });
  project = projectOf(await alice.publicWorks());
  assert.equal(project.completed, false, "later stages wait for earlier ones");

  const rest = [
    { material: "copper", amount: 8 },
    { material: "iron", amount: 14 },
  ];
  for (const item of rest) {
    response = await alice.deliver(item);
    assert.equal(response.res.status, 200, JSON.stringify(response.data));
  }
  assert.equal(response.data.outcome.completedNow, true);
  assert.equal(response.data.outcome.completed, true);
  assert.ok(response.data.outcome.stageCompleted.includes("capstone"));
  project = projectOf(response.data.publicWorks);
  assert.equal(project.completed, true);
  assert.ok(project.completedAt > 0);
  assert.equal(project.percent, 1);
  assert.ok(project.stages.every((stage) => stage.status === "complete"));
  const state = await alice.state();
  assert.ok(state.noticeboard.some((notice) => notice.kind === "public-works" && /complete/i.test(notice.text)));
  const full = await alice.deliver({ material: "coal", amount: 1 });
  assert.deepEqual([full.res.status, full.data.error], [409, "material_not_needed"]);
  assert.equal((await alice.publicWorks()).you.contributed, 56);
});

test("two residents build together; acknowledgements are optional and names come from signed credentials", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  const bob = await resident(ctx, "bob-code");
  give(ctx, idOf(alice), { coal: 8, copper: 4, iron: 8, gold: 2, crystal: 2 });
  give(ctx, idOf(bob), { coal: 4, copper: 12, iron: 14, gold: 2 });
  const a1 = await alice.deliver({ material: "coal", amount: 8, acknowledge: true });
  const b1 = await bob.deliver({ material: "coal", amount: 4, acknowledge: false });
  assert.equal(a1.res.status, 200, JSON.stringify(a1.data));
  assert.equal(b1.res.status, 200, JSON.stringify(b1.data));
  const view = await bob.publicWorks();
  const project = projectOf(view);
  assert.equal(project.delivered.coal, 12);
  assert.deepEqual(project.contributors.map((entry) => [entry.name, entry.amount]), [["Alice", 8], [null, 4]]);
  assert.deepEqual(project.recent.slice(0, 2).map((entry) => [entry.name, entry.material, entry.amount]), [[null, "coal", 4], ["Alice", "coal", 8]]);
  assert.ok(!JSON.stringify(view).includes(idOf(alice)), "public view never includes raw resident ids");
  assert.ok(!JSON.stringify(view).includes(idOf(bob)));
  // Verification: the same public construction progress is visible to everyone.
  const aliceView = await alice.publicWorks();
  assert.deepEqual(projectOf(aliceView).delivered, projectOf(view).delivered);
  assert.deepEqual(projectOf(aliceView).stages.map((s) => s.status), projectOf(view).stages.map((s) => s.status));

  // Bob can opt in later; his acknowledgement is updated, not duplicated.
  const b2 = await bob.deliver({ material: "copper", amount: 4, acknowledge: true });
  assert.equal(b2.res.status, 200);
  const noted = projectOf(await alice.publicWorks());
  assert.ok(noted.contributors.some((entry) => entry.name === "Bob" && entry.amount === 8));
  assert.ok(noted.contributors.some((entry) => entry.name === "Alice" && entry.amount === 8));

  // Profile deletion scrubs the acknowledgement and pseudonymous ref while keeping shared totals.
  const storedBefore = JSON.stringify(store(ctx).snapshot().publicWorks);
  assert.ok(!storedBefore.includes(idOf(alice)));
  const del = await alice.call({ action: "profile-delete", path: "/world/profile/delete", payload: { idempotencyKey: idKey("pwdelete") } });
  assert.equal(del.res.status, 200, JSON.stringify(del.data));
  const afterDelete = projectOf(await bob.publicWorks());
  assert.equal(afterDelete.delivered.coal, 12, "shared construction totals stay");
  assert.ok(!afterDelete.contributors.some((entry) => entry.name === "Alice"));
  assert.ok(!JSON.stringify(store(ctx).snapshot().publicWorks).includes(idOf(alice)));
});

test("withdrawing acknowledgement clears names from recent deliveries and archived snapshots", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx);
  give(ctx, idOf(alice), { coal: 8, copper: 8 });
  const first = await alice.deliver({ material: "coal", amount: 3, acknowledge: true });
  assert.equal(first.res.status, 200, JSON.stringify(first.data));
  let project = projectOf(first.data.publicWorks);
  assert.equal(project.contributors.find((entry) => entry.name === "Alice")?.amount, 3);
  assert.ok(project.recent.some((entry) => entry.name === "Alice" && entry.material === "coal"));

  // A later anonymous delivery withdraws the name everywhere in the live project.
  const withdrawn = await alice.deliver({ material: "copper", amount: 2, acknowledge: false });
  assert.equal(withdrawn.res.status, 200, JSON.stringify(withdrawn.data));
  project = projectOf(withdrawn.data.publicWorks);
  assert.ok(project.contributors.every((entry) => entry.name === null));
  assert.ok(project.recent.every((entry) => entry.name === null), "earlier acknowledged recent deliveries are anonymised");
  assert.deepEqual(project.recent.map((entry) => entry.amount), [2, 3]);
  assert.ok(!JSON.stringify(store(ctx).snapshot().publicWorks.projects).includes("Alice"));

  // Acknowledge again, archive via reset, then withdraw: archived snapshots are scrubbed too.
  const reack = await alice.deliver({ material: "coal", amount: 1, acknowledge: true });
  assert.equal(reack.res.status, 200, JSON.stringify(reack.data));
  assert.ok(projectOf(reack.data.publicWorks).contributors.some((entry) => entry.name === "Alice"));
  world(ctx).adminPublicWorksReset();
  let stored = store(ctx).snapshot().publicWorks;
  assert.ok(JSON.stringify(stored.history).includes("Alice"), "snapshot started with the acknowledgement");
  const finalWithdraw = await alice.deliver({ material: "copper", amount: 1, acknowledge: false });
  assert.equal(finalWithdraw.res.status, 200, JSON.stringify(finalWithdraw.data));
  stored = store(ctx).snapshot().publicWorks;
  assert.ok(!JSON.stringify(stored.history).includes("Alice"), "archived project snapshots lose withdrawn names");
  assert.ok(!JSON.stringify(stored.projects).includes("Alice"));
  assert.ok(!JSON.stringify(stored).includes(idOf(alice)), "raw resident ids are still never stored");
  const publicView = projectOf(finalWithdraw.data.publicWorks);
  assert.ok(publicView.contributors.every((entry) => entry.name === null));
  assert.ok(publicView.recent.every((entry) => entry.name === null));

  // Opting back in works after withdrawal.
  const optedIn = await alice.deliver({ material: "copper", amount: 1, acknowledge: true });
  assert.equal(optedIn.res.status, 200, JSON.stringify(optedIn.data));
  assert.ok(projectOf(optedIn.data.publicWorks).contributors.some((entry) => entry.name === "Alice" && entry.amount === 2));
});

test("concurrent donations and duplicate requests spend each mined unit exactly once", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  const bob = await resident(ctx, "bob-code");
  give(ctx, idOf(alice), { coal: 20, copper: 8, iron: 8 });
  give(ctx, idOf(bob), { coal: 20, copper: 8, iron: 8 });

  // Same key and same sequence sent twice at once: one applies, the other answers duplicate.
  const payload = { idempotencyKey: idKey("pwsamekey"), seq: 0, act: "deliver", projectId: PUBLIC_WORKS.id, material: "coal", amount: 5, acknowledge: false };
  const [a, b] = await Promise.all([alice.post(payload), alice.post(payload)]);
  assert.deepEqual([a.res.status, b.res.status], [200, 200]);
  assert.deepEqual([a.data.duplicate, b.data.duplicate].sort(), [false, true]);
  assert.deepEqual(a.data.outcome, b.data.outcome);
  assert.equal((await alice.publicWorks()).you.bag.coal, 15);
  assert.equal(projectOf(await alice.publicWorks()).delivered.coal, 5);

  // Two different keys with the same sequence: only one may spend.
  const race = await Promise.all([1, 2].map((n) => alice.post({
    idempotencyKey: idKey(`pwrace${n}xx`),
    seq: 1,
    act: "deliver",
    projectId: PUBLIC_WORKS.id,
    material: "coal",
    amount: 3,
    acknowledge: false,
  })));
  assert.deepEqual(race.map((r) => r.res.status).sort(), [200, 409]);
  assert.equal(race.find((r) => r.res.status === 409).data.error, "stale_action");
  assert.equal((await alice.publicWorks()).you.bag.coal, 12);
  assert.equal(projectOf(await alice.publicWorks()).delivered.coal, 8);

  // Two residents delivering at once add both contributions without losing a write.
  const [ca, cb] = await Promise.all([
    alice.deliver({ material: "coal", amount: 1 }),
    bob.deliver({ material: "coal", amount: 3 }),
  ]);
  assert.equal(ca.res.status, 200, JSON.stringify(ca.data));
  assert.equal(cb.res.status, 200, JSON.stringify(cb.data));
  assert.equal(projectOf(await alice.publicWorks()).delivered.coal, 12);
  assert.equal((await alice.publicWorks()).you.bag.coal, 11);
  assert.equal((await bob.publicWorks()).you.bag.coal, 17);

  // Replaying an old sequenced request with a fresh key is refused forever.
  time.now += 6000;
  const old = await alice.deliver({ material: "iron", amount: 1, seq: 0 });
  assert.deepEqual([old.res.status, old.data.error], [409, "stale_action"]);
  // Changing the payload under an existing key is an idempotency conflict.
  const conflict = await alice.post({ ...payload, amount: 6 });
  assert.deepEqual([conflict.res.status, conflict.data.error], [409, "idempotency_conflict"]);
});

test("off by default with a separate live switch, and configurable material requirements", async (t) => {
  const off = await town(t, { env: { WORLD_PUBLIC_WORKS_ENABLED: "false" } });
  const a = await resident(off.ctx);
  assert.deepEqual(await a.publicWorks(), { available: false, at: off.time.now, reason: "public_works_disabled" });
  const refused = await a.deliver({ material: "coal", amount: 1 });
  assert.deepEqual([refused.res.status, refused.data.error], [503, "public_works_disabled"]);

  const { env: baseEnv } = off.ctx;
  assert.throws(
    () => loadConfig({ ...baseEnv, WORLD_PUBLIC_WORKS_ENABLED: "true", WORLD_STATE_ENABLED: "false", WORLD_MINING_ENABLED: "false" }),
    (error) => error instanceof ConfigError && /WORLD_PUBLIC_WORKS_ENABLED requires WORLD_STATE_ENABLED/.test(error.message),
  );
  for (const bad of [
    "bad",
    "riveted-step-pyramid/foundation/coal",
    "missing/foundation/coal:2",
    "riveted-step-pyramid/missing-works/coal:2",
    "riveted-step-pyramid/foundation/wood:2",
    "riveted-step-pyramid/foundation/coal:0",
    "riveted-step-pyramid/foundation/coal:2,riveted-step-pyramid/foundation/coal:3",
  ]) {
    assert.throws(
      () => loadConfig({ ...baseEnv, WORLD_PUBLIC_WORKS_REQUIREMENTS: bad }),
      (error) => error instanceof ConfigError && /WORLD_PUBLIC_WORKS_REQUIREMENTS/.test(error.message),
      bad,
    );
  }
  const configured = loadConfig({
    ...baseEnv,
    WORLD_PUBLIC_WORKS_REQUIREMENTS: "riveted-step-pyramid/foundation/coal:3,riveted-step-pyramid/foundation/iron:1",
  });
  assert.deepEqual(configured.world.publicWorks.requirements, {
    "riveted-step-pyramid": { foundation: { coal: 3, iron: 1 } },
  });
  assert.deepEqual(validatePublicWorksRequirements(PUBLIC_WORKS, configured.world.publicWorks.requirements), []);

  const live = await town(t, { env: { DEPLOYMENT_PROFILE: "live", ENVIRONMENT: "live" } });
  const b = await resident(live.ctx);
  assert.equal((await b.publicWorks()).reason, "live_public_works_disabled");
  const liveRefused = await b.deliver({ material: "coal", amount: 1 });
  assert.deepEqual([liveRefused.res.status, liveRefused.data.error], [403, "live_public_works_disabled"]);
  assert.throws(() => live.ctx.service.world.adminPublicWorksReset(), { code: "live_world_mutations_disabled" });

  const opened = await town(t, {
    env: {
      DEPLOYMENT_PROFILE: "live",
      ENVIRONMENT: "live",
      WORLD_ALLOW_LIVE_PUBLIC_WORKS: "true",
      WORLD_PUBLIC_WORKS_REQUIREMENTS: "riveted-step-pyramid/foundation/coal:3,riveted-step-pyramid/foundation/iron:1",
    },
  });
  const c = await resident(opened.ctx);
  const view = await c.publicWorks();
  const project = projectOf(view);
  assert.equal(project.required.coal, 3);
  assert.equal(project.required.iron, 15);
  assert.equal(project.required.copper, 16);
  assert.equal(project.required.gold, 4);
  assert.equal(project.required.crystal, 2);
  give(opened.ctx, idOf(c), { coal: 4, copper: 8, iron: 1 });
  const over = await c.deliver({ material: "coal", amount: 4 });
  assert.deepEqual([over.res.status, over.data.error], [409, "over_delivery"]);
  for (const item of [{ material: "coal", amount: 3 }, { material: "copper", amount: 8 }, { material: "iron", amount: 1 }]) {
    const result = await c.deliver(item);
    assert.equal(result.res.status, 200, JSON.stringify(result.data));
  }
  assert.equal(projectOf(await c.publicWorks()).stages[0].status, "complete");
});

test("signed proof, replay receipts and agent refusal fail closed", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx);
  give(ctx, idOf(alice), { coal: 10 });
  const action = { idempotencyKey: idKey("pwsigned"), seq: 0, act: "deliver", projectId: PUBLIC_WORKS.id, material: "coal", amount: 2, acknowledge: false };
  const good = await alice.post(action);
  assert.equal(good.res.status, 200, JSON.stringify(good.data));
  const duplicate = await alice.post(action);
  assert.deepEqual([duplicate.data.duplicate, duplicate.data.outcome], [true, good.data.outcome]);
  const conflict = await alice.post({ ...action, amount: 3 });
  assert.deepEqual([conflict.res.status, conflict.data.error], [409, "idempotency_conflict"]);
  assert.equal(projectOf(await alice.publicWorks()).delivered.coal, 2);

  // Forged signature and swapped action are refused.
  const forged = await worldCall(ctx, makeClientKey(), alice.login.data, {
    action: "public-works-act",
    path: "/world/public-works/act",
    payload: { ...action, idempotencyKey: idKey("pwforged") },
  });
  assert.deepEqual([forged.res.status, forged.data.error], [401, "invalid_proof"]);
  const swapped = await worldCall(ctx, alice.key, alice.login.data, {
    action: "state",
    path: "/world/public-works/act",
    payload: { ...action, idempotencyKey: idKey("pwswapped") },
  });
  assert.deepEqual([swapped.res.status, swapped.data.error], [400, "invalid_action"]);
  const wrongMethod = await ctx.authFetch("/world/public-works/act", { method: "GET" });
  assert.equal(wrongMethod.status, 405);

  // Pure rules also reject unauthorised/extra/oversized fields.
  assert.throws(
    () => validatePublicWorksAction({ ...action, amount: 999 }, PUBLIC_WORKS_DEFAULTS),
    (error) => error.code === "invalid_amount" && error.status === 400,
  );
  assert.throws(
    () => validatePublicWorksAction({ ...action, projectId: "unknown" }, PUBLIC_WORKS_DEFAULTS),
    (error) => error.code === "unknown_project" && error.status === 404,
  );
  assert.throws(
    () => validatePublicWorksAction({ ...action, acknowledge: "yes" }, PUBLIC_WORKS_DEFAULTS),
    (error) => error.code === "invalid_payload",
  );
  assert.match(describePublicWorksError("insufficient_inventory"), /mined material/);
  assert.match(describePublicWorksError("agent_scope_denied"), /human-only/);

  // Pure receipt helper treats altered payloads as conflicts.
  const state = createPublicWorksState();
  const mine = {
    revision: 0,
    veins: {},
    seals: {},
    miners: {
      resident: {
        seq: 0,
        bag: { ...ZERO_BAG, coal: 5 },
        tokens: 0,
        day: "2027-01-15",
        strikes: 0,
        nextStrikeAt: 0,
        lastAt: NOW,
        drops: [],
        receipts: [],
      },
    },
    guards: {},
    history: [],
  };
  const validated = validatePublicWorksAction({ ...action, idempotencyKey: idKey("pwunit000") }, PUBLIC_WORKS_DEFAULTS);
  const outcome = applyPublicWorksDelivery(state, mine, "resident", validated, "fingerprint-one", NOW, PUBLIC_WORKS_DEFAULTS);
  assert.equal(outcome.amount, 2);
  assert.equal(mine.miners.resident.bag.coal, 3);
  assert.equal(mine.miners.resident.seq, 1);
  assert.ok(findPublicWorksReceipt(state, "resident", validated.key, "fingerprint-one"));
  assert.throws(() => findPublicWorksReceipt(state, "resident", validated.key, "other-fingerprint"), { code: "idempotency_conflict" });
  assert.equal(mine.currencies, undefined, "no real-money or extra currency fields appear");
  assert.equal(forgetPublicWorksContributor(state, "resident"), true);
  assert.equal(forgetPublicWorksContributor(state, "resident"), false);
});

// ---------- Persistence, restart, rollback ----------

test("progress, milestones and bags survive a restart; old stores load with empty public works", async (t) => {
  const { ctx, time, file, home } = await town(t);
  const alice = await resident(ctx);
  give(ctx, idOf(alice), { coal: 12, copper: 8, iron: 8, gold: 2 });
  await alice.deliver({ material: "coal", amount: 12, acknowledge: true });
  await alice.deliver({ material: "copper", amount: 8, acknowledge: true });
  await alice.deliver({ material: "iron", amount: 8, acknowledge: true });
  await alice.deliver({ material: "gold", amount: 2, acknowledge: true });
  const before = projectOf(await alice.publicWorks());
  assert.equal(before.stagesComplete, 1);
  assert.equal(before.delivered.coal, 12);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.publicWorks.projects[PUBLIC_WORKS.id].delivered.iron, 8);
  await ctx.close();

  const again = await town(t, { dir: home, now: time.now + MIN });
  const aliceAgain = await resident(again.ctx);
  const view = await aliceAgain.publicWorks();
  const project = projectOf(view);
  assert.equal(project.stagesComplete, 1);
  assert.equal(project.delivered.coal, 12);
  assert.equal(project.delivered.gold, 2);
  assert.ok(project.contributors.some((entry) => entry.name === "Alice" && entry.amount === 30));
  assert.equal(view.you.bag.iron, 0);
  assert.equal(view.you.seq, 4);
  // An old request cannot apply after restart, but an exact stored retry stays idempotent.
  const stale = await aliceAgain.deliver({ material: "copper", amount: 1, seq: 1 });
  assert.deepEqual([stale.res.status, stale.data.error], [409, "stale_action"]);
  await again.ctx.close();

  const old = JSON.parse(readFileSync(file, "utf8"));
  delete old.publicWorks;
  writeFileSync(file, JSON.stringify(old));
  const third = await town(t, { dir: home, now: time.now + 2 * MIN });
  const aliceThird = await resident(third.ctx);
  const fresh = await aliceThird.publicWorks();
  assert.equal(fresh.available, true);
  assert.equal(projectOf(fresh).delivered.coal, 0);
  assert.equal(projectOf(fresh).stagesComplete, 0);
  assert.ok(fresh.you.seq >= 4, "mining sequence survives the missing public works block");
});

test("operator reset and rollback are audited, bounded and restore milestones", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx);
  give(ctx, idOf(alice), { coal: 12, copper: 8, iron: 8, gold: 2, crystal: 2 });
  for (const item of [{ material: "coal", amount: 12 }, { material: "copper", amount: 8 }, { material: "iron", amount: 8 }]) {
    assert.equal((await alice.deliver(item)).res.status, 200);
  }
  const before = projectOf(await alice.publicWorks());
  assert.equal(before.stagesComplete, 1);
  const reset = world(ctx).adminPublicWorksReset();
  assert.equal(reset.ok, true);
  assert.equal(reset.project.delivered.coal, 0);
  assert.equal(reset.publicWorks.snapshots, 1);
  const afterReset = projectOf(await alice.publicWorks());
  assert.equal(afterReset.stagesComplete, 0);
  assert.equal(afterReset.delivered.iron, 0);
  assert.equal(afterReset.contributors.length, 0);
  assert.equal(store(ctx).snapshot().audit.at(-1).action, "public_works_reset");
  assert.ok(!JSON.stringify(store(ctx).snapshot().audit).includes(idOf(alice)));

  const rolled = world(ctx).adminPublicWorksRollback();
  assert.equal(rolled.ok, true);
  const restored = projectOf(await alice.publicWorks());
  assert.equal(restored.stagesComplete, 1);
  assert.equal(restored.delivered.coal, 12);
  assert.equal(restored.delivered.iron, 8);
  assert.equal(store(ctx).snapshot().audit.at(-1).action, "public_works_rollback");
  assert.throws(() => world(ctx).adminPublicWorksRollback(), { code: "nothing_to_rollback" });

  // Summary and status expose counts, never identities.
  const status = world(ctx).adminStatus();
  assert.equal(status.publicWorks.projects[PUBLIC_WORKS.id].stagesComplete, 1);
  assert.equal(status.publicWorks.projects[PUBLIC_WORKS.id].contributors, 1);
  assert.equal(publicWorksSummary(store(ctx).snapshot().publicWorks, NOW, world(ctx).publicWorksRules).projects[PUBLIC_WORKS.id].revision, restored.revision);

  // Reset/rollback pure helpers work on any manifest (reusable project engine).
  const works = createPublicWorksState();
  const first = resetPublicWorks(works, PUBLIC_WORKS, {}, NOW);
  assert.equal(first.completed, false);
  assert.equal(works.history.length, 1);
  const back = rollbackPublicWorks(works, PUBLIC_WORKS, {}, NOW);
  assert.equal(back.revision, 2);
  assert.equal(works.history.length, 0);
});

test("rollback refuses to overwrite materials donated after a reset", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx);
  give(ctx, idOf(alice), { coal: 12 });
  assert.equal((await alice.deliver({ material: "coal", amount: 5 })).res.status, 200);
  world(ctx).adminPublicWorksReset();
  assert.equal(projectOf(await alice.publicWorks()).delivered.coal, 0);
  const donated = await alice.deliver({ material: "coal", amount: 4 });
  assert.equal(donated.res.status, 200, JSON.stringify(donated.data));
  const before = store(ctx).snapshot().publicWorks;
  assert.equal(before.projects[PUBLIC_WORKS.id].delivered.coal, 4);
  assert.equal(before.history.length, 1);
  assert.throws(
    () => world(ctx).adminPublicWorksRollback(),
    (error) => error.code === "rollback_conflict" && error.status === 409,
  );
  const after = store(ctx).snapshot().publicWorks;
  assert.equal(after.projects[PUBLIC_WORKS.id].delivered.coal, 4, "post-reset donation survives");
  assert.equal(after.history.length, 1, "conflicting snapshot stays archived for review");
  const view = await alice.publicWorks();
  assert.equal(projectOf(view).delivered.coal, 4);
  assert.equal(view.you.bag.coal, 3, "delivered materials remain accounted once");
  assert.equal(after.history.at(-1).snapshot.delivered.coal, 5);

  // A reset with no deliveries after it can still be rolled back safely.
  world(ctx).adminPublicWorksReset();
  const rolled = world(ctx).adminPublicWorksRollback();
  assert.equal(rolled.ok, true);
  assert.equal(projectOf(await alice.publicWorks()).delivered.coal, 4);
  assert.equal(store(ctx).snapshot().publicWorks.history.length, 1);
});

test("world-admin public-works reset and rollback are confirmed operator commands", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx);
  give(ctx, idOf(alice), { coal: 8 });
  assert.equal((await alice.deliver({ material: "coal", amount: 5, acknowledge: true })).res.status, 200);
  const env = { ...process.env, ...ctx.env };
  const run = (...args) =>
    JSON.parse(execFileSync(process.execPath, ["scripts/world-admin.js", ...args], { cwd: SERVER_ROOT, env, encoding: "utf8" }));
  const status = run("status");
  assert.equal(status.publicWorks.projects[PUBLIC_WORKS.id].delivered.coal, 5);
  assert.equal(status.publicWorks.projects[PUBLIC_WORKS.id].contributors, 1);
  const reset = run("public-works", "reset", "--confirm");
  assert.equal(reset.ok, true);
  assert.equal(reset.project.delivered.coal, 0);
  assert.equal(reset.publicWorks.snapshots, 1);
  const rollback = run("public-works", "rollback", "--confirm");
  assert.equal(rollback.ok, true);
  assert.equal(rollback.project.delivered.coal, 5);
  assert.equal(rollback.publicWorks.snapshots, 0);
  assert.throws(
    () => run("public-works", "reset"),
    (error) => error.status !== 0 && /requires --confirm/.test(String(error.stderr)),
  );
});

// ---------- Client view, panel and client ----------

const completedProject = (now = NOW, delivered = { ...TOTALS }) =>
  publicWorksSnapshot(PUBLIC_WORKS, { delivered, completed: true, completedAt: now, updatedAt: now, revision: 3, contributors: {}, recent: [] }, { now });

test("the site view reveals blocks in stages, updates collision, animates arrival and runs the ceremony", () => {
  const scene = new T.Scene();
  const physics = new Physics(terrain);
  let ceremonies = 0;
  const view = new PublicWorksView(scene, { manifest: PUBLIC_WORKS, physics, touch: false, onCeremony: () => (ceremonies += 1) });
  assert.equal(view.group.name, "public-works");
  assert.equal(view.blockMeshes.length, 52);
  assert.equal(view.handles.length, 4);
  const baseState = (delivered, now = NOW) => ({
    publicWorks: { available: true, projects: [publicWorksSnapshot(PUBLIC_WORKS, { delivered }, { now })] },
  });
  view.update(0.016, { state: baseState(ZERO_BAG), now: NOW, night: 0.6, calm: false });
  assert.equal(view.blockMeshes.filter((mesh) => mesh.visible).length, 0);
  assert.equal(view.handles.filter((entry) => entry.handle.enabled).length, 0);
  assert.equal(view.capMesh.visible, false);

  const partial = baseState({ coal: 6, copper: 4, iron: 4 });
  view.update(0.016, { state: partial, now: NOW + 100, night: 0.6, calm: false });
  const early = view.blockMeshes.filter((mesh) => mesh.visible);
  assert.ok(early.length > 0 && early.length < 16, `some blocks appear while building: ${early.length}`);
  assert.ok(early.every((mesh) => mesh.scale.y < 1), "new blocks animate upward");
  assert.equal(view.handles[0].handle.enabled, true);
  assert.equal(view.handles[1].handle.enabled, false);
  const beforeCount = early.length;
  for (let frame = 0; frame < 12; frame++) {
    view.update(0.05, { state: partial, now: NOW + 200 + frame, night: 0.6, calm: false });
  }
  assert.ok(early.every((mesh) => Math.abs(mesh.scale.y - 1) < 0.1), "blocks settle in place");
  view.update(0.016, { state: baseState({ coal: 12, copper: 8, iron: 8 }, NOW + 300), now: NOW + 300, night: 0.6, calm: false });
  assert.equal(view.blockMeshes.filter((mesh) => mesh.visible).length, 16);
  assert.ok(beforeCount <= 16);

  const completeState = { publicWorks: { available: true, projects: [completedProject(NOW + 400)] } };
  view.update(0.016, { state: completeState, now: NOW + 400, night: 0.8, calm: false });
  assert.equal(view.capMesh.visible, true);
  assert.equal(ceremonies, 1);
  assert.equal(view.confetti.visible, true);
  assert.ok(view.lights.some((light) => light.visible && light.intensity > 0));
  assert.ok(view.capMaterial.emissiveIntensity > 0.1);
  assert.ok(view.handles.every((entry) => entry.handle.enabled));
  view.update(0.016, { state: completeState, now: NOW + 500, night: 0.8, calm: false });
  assert.equal(ceremonies, 1, "ceremony fires once");
  view.setQuality("low", { touch: true });
  view.update(0.016, { state: completeState, now: NOW + 600, night: 0.8, calm: true });
  assert.equal(view.confetti.visible, false, "reduced-motion calm mode skips confetti");
  assert.equal(view.blockMeshes[0].castShadow, false);

  // Rollback hides added blocks and disables their collision again.
  view.update(0.016, { state: baseState(ZERO_BAG, NOW + 700), now: NOW + 700, night: 0.8, calm: false });
  assert.equal(view.blockMeshes.filter((mesh) => mesh.visible).length, 0);
  assert.equal(view.capMesh.visible, false);
  assert.equal(view.handles.filter((entry) => entry.handle.enabled).length, 0);
  view.dispose();
  assert.equal(view.group.parent, null);
});

test("the delivery panel renders stages, bag counts, optional acknowledgement, errors and completion", async () => {
  const project = publicWorksSnapshot(PUBLIC_WORKS, { delivered: { coal: 6, copper: 2 }, contributors: {}, recent: [] }, { now: NOW });
  const state = {
    publicWorks: {
      available: true,
      at: NOW,
      revision: 1,
      contract: PUBLIC_WORKS_CONTRACT,
      activeProjectId: PUBLIC_WORKS.id,
      projects: [
        {
          ...project,
          contributors: [
            { name: "Alice", amount: 12, lastAt: NOW },
            { name: null, amount: 4, lastAt: NOW - 1000 },
          ],
          recent: [
            { material: "coal", amount: 6, name: "Alice", at: NOW },
            { material: "copper", amount: 2, name: null, at: NOW - 1000 },
          ],
        },
      ],
      you: { seq: 2, bag: { ...ZERO_BAG, coal: 5, copper: 3, iron: 8 }, contributed: 8 },
      rules: { maxDelivery: 20, materials: [...PUBLIC_WORKS_MATERIALS], contract: PUBLIC_WORKS_CONTRACT },
    },
  };
  const calls = [];
  const panel = createPublicWorksPanel({
    manifest: PUBLIC_WORKS,
    initialState: state,
    onDeliver: async (delivery) => {
      calls.push(delivery);
      return { outcome: { amount: delivery.amount, stageCompleted: [], completedNow: false } };
    },
  });
  assert.match(panel.node.text, /The Riveted Step Pyramid/);
  assert.match(panel.node.text, /Stage 1 of 4: Stone foundation/);
  assert.match(panel.node.text, /Need 6/);
  assert.match(panel.node.text, /Bag 5/);
  assert.match(panel.node.text, /Alice/);
  assert.match(panel.node.text, /A resident/);
  assert.match(panel.node.text, /no real-money value/);
  const buttons = panel.node.findAll((node) => node.tagName === "BUTTON");
  const coalButtons = panel.node.findAll((node) => node.className === "pw-material" && node.attrs["data-material"] === "coal")[0];
  assert.ok(coalButtons, "coal material row exists");
  const rowButtons = coalButtons.findAll((node) => node.tagName === "BUTTON");
  assert.equal(rowButtons[0].disabled, false);
  rowButtons[0].listeners.click[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
  assert.deepEqual(calls[0], { projectId: PUBLIC_WORKS.id, material: "coal", amount: 1, acknowledge: false });
  assert.match(panel.node.text, /Delivered 1 coal/);
  const checkboxes = panel.node.findAll((node) => node.tagName === "INPUT");
  assert.equal(checkboxes.length, 1);
  checkboxes[0].checked = true;
  checkboxes[0].listeners.change[0]();
  rowButtons[1].listeners.click[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
  assert.equal(calls.at(-1).acknowledge, true);

  const failing = createPublicWorksPanel({
    manifest: PUBLIC_WORKS,
    initialState: state,
    onDeliver: async () => {
      throw Object.assign(new Error("short"), { code: "insufficient_inventory" });
    },
  });
  const failRow = failing.node.findAll((node) => node.className === "pw-material" && node.attrs["data-material"] === "coal")[0];
  failRow.findAll((node) => node.tagName === "BUTTON")[0].listeners.click[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
  assert.ok(failing.node.findAll((node) => node.className.includes("pw-error")).some((node) => !node.hidden && /mined material/.test(node.textContent)));

  const completed = {
    ...state,
    publicWorks: { ...state.publicWorks, projects: [{ ...completedProject(NOW), contributors: [], recent: [] }], you: { ...state.publicWorks.you, bag: ZERO_BAG } },
  };
  panel.refresh(completed);
  assert.ok(panel.node.findAll((node) => node.className === "pw-complete").some((node) => !node.hidden));
  assert.match(panel.node.text, /All 4 stages complete/);
  const doneButtons = panel.node.findAll((node) => node.tagName === "BUTTON");
  assert.ok(doneButtons.every((button) => button.disabled), "no deliveries after completion");

  const offline = createPublicWorksPanel({
    manifest: PUBLIC_WORKS,
    initialState: { publicWorks: { available: false, at: NOW, reason: "public_works_disabled" } },
    onDeliver: async () => ({}),
  });
  assert.match(offline.node.text, /hasn't switched it on/);
  assert.ok(offline.node.findAll((node) => node.tagName === "BUTTON").every((button) => button.disabled));
});

test("the browser client sends a signed delivery, retries once with the same key and never rewinds progress", async () => {
  const sent = [];
  let fail = 1;
  const client = new WorldClient({ config: { WORLD: { ENABLED: true }, DISCORD_AUTH: {} }, getSession: () => null });
  Object.defineProperty(client, "enabled", { get: () => true });
  const view = (at, revision, delivered = 0, seq = 0) => ({
    available: true,
    at,
    revision,
    activeProjectId: PUBLIC_WORKS.id,
    projects: [{ ...publicWorksSnapshot(PUBLIC_WORKS, { delivered: { coal: delivered } }, { now: at }), revision }],
    you: { seq, bag: { ...ZERO_BAG, coal: 10 - delivered }, contributed: delivered },
    rules: { maxDelivery: 20, materials: [...PUBLIC_WORKS_MATERIALS] },
  });
  client.request = async (request) => {
    sent.push(request);
    if (request.action === "state") {
      return {
        publicWorks: view(50, 1, 0, 0),
        mine: { available: true, at: 50, revision: 1, you: { seq: 0, bag: { ...ZERO_BAG, coal: 10 } } },
      };
    }
    if (fail-- > 0) throw Object.assign(new Error(), { code: "service_offline" });
    return {
      ok: true,
      duplicate: false,
      outcome: { amount: 2, completedNow: false },
      mine: { available: true, at: 100, revision: 2, you: { seq: 1, bag: { ...ZERO_BAG, coal: 8 } } },
      publicWorks: view(100, 2, 2, 1),
    };
  };
  client.state = { publicWorks: view(10, 1, 0), mine: { available: true, at: 10, revision: 0, you: { seq: 0, bag: { ...ZERO_BAG, coal: 10 } } } };
  const result = await client.publicWorksAct({ projectId: PUBLIC_WORKS.id, material: "coal", amount: 2, acknowledge: true });
  assert.equal(result.outcome.amount, 2);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1], "same key and payload both times");
  assert.equal(sent[0].action, "public-works-act");
  assert.equal(sent[0].path, "/world/public-works/act");
  assert.equal(sent[0].payload.seq, 0);
  assert.equal(sent[0].payload.act, "deliver");
  assert.equal(sent[0].payload.acknowledge, true);
  assert.equal(sent[0].payload.material, "coal");
  assert.equal(client.state.publicWorks.projects[0].delivered.coal, 2);
  assert.equal(client.state.mine.you.seq, 1);
  await client.refreshState();
  assert.equal(client.state.publicWorks.at, 100, "a slow poll can't undo the delivery");
  assert.equal(client.state.publicWorks.projects[0].delivered.coal, 2);
  assert.equal(client.state.mine.you.seq, 1);
  client.dispose();
});

test("mining and Public Works views keep inventory and sequences synchronized in the client", async () => {
  const client = new WorldClient({ config: { WORLD: { ENABLED: true }, DISCORD_AUTH: {} }, getSession: () => null });
  Object.defineProperty(client, "enabled", { get: () => true });
  const mineView = (at, revision, seq, coal) => ({
    available: true,
    at,
    revision,
    you: { seq, bag: { ...ZERO_BAG, coal }, tokens: 0, drops: [], strikesLeft: 10 },
    rules: { strikeCooldownMs: 1500, bagLimit: 60, tokenLimit: 3 },
  });
  const worksView = (at, revision, seq, coal) => ({
    available: true,
    at,
    revision,
    activeProjectId: PUBLIC_WORKS.id,
    projects: [{ ...publicWorksSnapshot(PUBLIC_WORKS, { delivered: { coal: 10 - coal } }, { now: at }), revision }],
    you: { seq, bag: { ...ZERO_BAG, coal }, tokens: 0, contributed: 10 - coal },
    rules: { maxDelivery: 20, materials: [...PUBLIC_WORKS_MATERIALS] },
  });
  const requests = [];
  let stateCalls = 0;
  let transitions = 0;
  client.onState = () => {
    transitions += 1;
  };
  client.state = {
    mine: mineView(10, 1, 0, 10),
    publicWorks: worksView(10, 1, 0, 10),
  };
  client.request = async (request) => {
    requests.push(request);
    if (request.action === "mine-act") {
      return { outcome: { act: "collect", material: "coal", amount: 1 }, mine: mineView(100, 2, 1, 9) };
    }
    if (request.action === "public-works-act") {
      return {
        ok: true,
        duplicate: false,
        outcome: { amount: 2, completedNow: false },
        mine: mineView(200, 3, 2, 7),
        publicWorks: worksView(200, 2, 2, 7),
      };
    }
    stateCalls += 1;
    if (stateCalls === 1) {
      // Slow poll that started before both mutations.
      return { mine: mineView(50, 1, 0, 10), publicWorks: worksView(50, 1, 0, 10) };
    }
    if (stateCalls === 2) {
      // Views that disagree on sequence: the later sequence wins for both.
      return { mine: mineView(300, 4, 3, 6), publicWorks: worksView(100, 1, 1, 8) };
    }
    return { mine: mineView(300, 4, 3, 6), publicWorks: worksView(100, 1, 1, 8) };
  };

  await client.mineAct({ act: "collect", dropId: "coal-1-1" });
  assert.equal(requests[0].payload.seq, 0);
  assert.equal(client.state.mine.you.seq, 1);
  assert.equal(client.state.publicWorks.you.seq, 1, "Public Works follows the mining sequence");
  assert.equal(client.state.publicWorks.you.bag.coal, 9, "Public Works bag follows the mined bag");
  assert.equal(transitions, 1);

  await client.publicWorksAct({ projectId: PUBLIC_WORKS.id, material: "coal", amount: 2 });
  assert.equal(requests[1].payload.seq, 1, "delivery uses the refreshed mining sequence");
  assert.equal(client.state.mine.you.seq, 2);
  assert.equal(client.state.mine.you.bag.coal, 7, "mining view sees the delivered bag");
  assert.equal(client.state.publicWorks.you.seq, 2);
  assert.equal(client.state.publicWorks.you.bag.coal, 7);

  await client.refreshState();
  assert.equal(client.state.mine.you.seq, 2, "a stale poll cannot roll the mining sequence back");
  assert.equal(client.state.publicWorks.you.seq, 2);
  assert.equal(client.state.mine.you.bag.coal, 7);
  assert.equal(client.state.publicWorks.you.bag.coal, 7);

  // Even if an incoming poll has one stale view, both public snapshots converge.
  client.state = { mine: mineView(300, 4, 3, 6), publicWorks: worksView(100, 1, 1, 8) };
  await client.refreshState();
  assert.equal(client.state.mine.you.seq, 3);
  assert.equal(client.state.publicWorks.you.seq, 3);
  assert.equal(client.state.mine.you.bag.coal, 6);
  assert.equal(client.state.publicWorks.you.bag.coal, 6);
  client.dispose();
});

test("pure state helpers expose shared views and clamp malformed stored progress", () => {
  const works = createPublicWorksState();
  const mine = { revision: 0, veins: {}, seals: {}, miners: {}, guards: {}, history: [] };
  const view = publicPublicWorksState(works, mine, "nobody", NOW, PUBLIC_WORKS_DEFAULTS);
  assert.equal(view.available, true);
  assert.equal(view.projects.length, 1);
  assert.equal(view.you.contributed, 0);
  assert.deepEqual(view.you.bag, ZERO_BAG);
  const snapshot = publicWorksSnapshot(PUBLIC_WORKS, { delivered: { coal: 999, wood: 12 } }, { now: NOW });
  assert.equal(snapshot.delivered.coal, 999);
  assert.equal(snapshot.remaining.coal, 0);
  assert.equal(snapshot.delivered.wood, undefined);
  assert.equal(snapshot.completed, false);
  const stages = resolvePublicWorksRequirements(PUBLIC_WORKS, { "riveted-step-pyramid": { foundation: { coal: 2 } } });
  assert.equal(stages[0].materials.coal, 2);
  assert.equal(stages[0].materials.iron, 8);
  assert.deepEqual(minerSnapshot(mine, "nobody", NOW), { seq: 0, bag: ZERO_BAG, tokens: 0 });
  const mixed = { ...PUBLIC_WORKS_DEFAULTS, maxDelivery: 500 };
  assert.throws(
    () => validatePublicWorksAction({ idempotencyKey: idKey("pwclamp0"), seq: 0, act: "deliver", projectId: PUBLIC_WORKS.id, material: "coal", amount: 21 }, mixed),
    { code: "invalid_amount" },
  );
});
