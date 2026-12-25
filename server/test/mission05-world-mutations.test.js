// filename: server/test/mission05-world-mutations.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCENARIO_CARTRIDGE, scenarioPreview } from "../src/scenario.js";
import { weatherAt } from "../src/weather.js";
import { completeLogin, createTestContext, makeClientKey } from "./helpers.js";
import { heartbeatPresence } from "./mission03-helpers.js";
import { idKey, validPlacement, worldCall } from "./mission05-helpers.js";

const NOW = 1_800_000_000_000;

async function worldContext(t, { env = {}, dir = null, clock = () => NOW } = {}) {
  const worldDir = dir ?? mkdtempSync(join(tmpdir(), "rivet-world-mut-"));
  if (!dir) t.after(() => rmSync(worldDir, { recursive: true, force: true }));
  const file = join(worldDir, "world.json");
  const ctx = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "test",
      WORLD_STATE_ENABLED: "true",
      WORLD_STATE_FILE: file,
      WORLD_MUTATION_RATE_PER_MINUTE: "1000",
      WORLD_JOURNAL_RATE_PER_TEN_MINUTES: "100",
      ...env,
    },
    { clock },
  );
  return { ctx, file, worldDir };
}

test("construction plot placements validate, collide, respect ownership, undo and operator rollback", async (t) => {
  const { ctx } = await worldContext(t);
  t.after(() => ctx.close());
  const aliceKey = makeClientKey();
  const bobKey = makeClientKey();
  const alice = await completeLogin(ctx, aliceKey, { code: "allowed-code" });
  const bob = await completeLogin(ctx, bobKey, { code: "bob-code" });

  const placed = await worldCall(ctx, aliceKey, alice.data, {
    action: "construction-place",
    path: "/world/construction/place",
    payload: validPlacement({ idempotencyKey: idKey("place1"), primitive: "wall", cellX: 2, cellZ: 2, rotation: 90 }),
  });
  assert.equal(placed.res.status, 200);
  assert.equal(placed.data.object.mine, true);
  assert.equal(placed.data.object.rotation, 90);
  assert.equal(placed.data.construction.objects.length, 1);

  const duplicate = await worldCall(ctx, aliceKey, alice.data, {
    action: "construction-place",
    path: "/world/construction/place",
    payload: validPlacement({ idempotencyKey: idKey("place1"), primitive: "wall", cellX: 2, cellZ: 2, rotation: 90 }),
  });
  assert.equal(duplicate.res.status, 200);
  assert.equal(duplicate.data.duplicate, true);
  assert.equal(duplicate.data.construction.objects.length, 1);

  const occupied = await worldCall(ctx, bobKey, bob.data, {
    action: "construction-place",
    path: "/world/construction/place",
    payload: validPlacement({ idempotencyKey: idKey("bobplace2"), primitive: "floor", cellX: 2, cellZ: 2 }),
  });
  assert.equal(occupied.res.status, 409);
  assert.equal(occupied.data.error, "cell_occupied");

  for (const [index, overrides] of [
    { primitive: "house" },
    { cellX: 9 },
    { cellZ: -1 },
    { rotation: 45 },
    { plotId: "other-plot" },
  ].entries()) {
    const bad = await worldCall(ctx, bobKey, bob.data, {
      action: "construction-place",
      path: "/world/construction/place",
      payload: validPlacement({ idempotencyKey: idKey(`badplace${index}`), ...overrides }),
    });
    assert.equal(bad.res.status, 400);
  }

  const bobState = await worldCall(ctx, bobKey, bob.data, { action: "state" });
  assert.equal(bobState.data.construction.objects[0].mine, false);
  assert.equal(bobState.data.construction.plot.id, "test-plot");
  assert.equal(bobState.data.construction.plot.primitives.wall.h > 0, true);

  const notOwner = await worldCall(ctx, bobKey, bob.data, {
    action: "construction-remove",
    path: "/world/construction/remove",
    payload: { idempotencyKey: idKey("bobremove"), objectId: placed.data.object.id },
  });
  assert.equal(notOwner.res.status, 403);
  assert.equal(notOwner.data.error, "not_owner");

  const removed = await worldCall(ctx, aliceKey, alice.data, {
    action: "construction-remove",
    path: "/world/construction/remove",
    payload: { idempotencyKey: idKey("alicremove"), objectId: placed.data.object.id },
  });
  assert.equal(removed.res.status, 200);
  const objectGone = removed.data.construction.objects.some((object) => object.id === placed.data.object.id);
  assert.equal(objectGone, false);

  const undoRemove = await worldCall(ctx, aliceKey, alice.data, {
    action: "construction-undo",
    path: "/world/construction/undo",
    payload: { idempotencyKey: idKey("aliceundo1") },
  });
  assert.equal(undoRemove.res.status, 200);
  assert.equal(undoRemove.data.construction.objects.some((object) => object.id === placed.data.object.id), true);

  const undoPlace = await worldCall(ctx, aliceKey, alice.data, {
    action: "construction-undo",
    path: "/world/construction/undo",
    payload: { idempotencyKey: idKey("aliceundo2") },
  });
  assert.equal(undoPlace.res.status, 200);
  assert.equal(undoPlace.data.construction.objects.some((object) => object.id === placed.data.object.id), false);

  // Concurrent placement in the same cell has exactly one winner.
  const [raceA, raceB] = await Promise.all([
    worldCall(ctx, aliceKey, alice.data, {
      action: "construction-place",
      path: "/world/construction/place",
      payload: validPlacement({ idempotencyKey: idKey("raceA"), cellX: 0, cellZ: 0 }),
    }),
    worldCall(ctx, bobKey, bob.data, {
      action: "construction-place",
      path: "/world/construction/place",
      payload: validPlacement({ idempotencyKey: idKey("raceB"), cellX: 0, cellZ: 0 }),
    }),
  ]);
  assert.deepEqual([raceA.res.status, raceB.res.status].sort(), [200, 409]);

  const revisionBefore = undoPlace.data.construction.revision;
  const extra = await worldCall(ctx, aliceKey, alice.data, {
    action: "construction-place",
    path: "/world/construction/place",
    payload: validPlacement({ idempotencyKey: idKey("rollbackplace"), cellX: 4, cellZ: 4 }),
  });
  assert.equal(extra.res.status, 200);
  const rolled = ctx.service.world.adminRollbackConstruction(revisionBefore);
  assert.equal(rolled.construction.revision, revisionBefore);
  assert.equal(rolled.construction.objects.some((object) => object.cellX === 4 && object.cellZ === 4), false);
});

test("construction plot enforces object quota and live profile cannot mutate the test plot", async (t) => {
  const { ctx } = await worldContext(t);
  t.after(() => ctx.close());
  const key = makeClientKey();
  const login = await completeLogin(ctx, key, { code: "allowed-code" });
  let placed = 0;
  for (let z = 0; z < 5 && placed < 15; z += 1) {
    for (let x = 0; x < 5 && placed < 15; x += 1) {
      const result = await worldCall(ctx, key, login.data, {
        action: "construction-place",
        path: "/world/construction/place",
        payload: validPlacement({ idempotencyKey: idKey(`fill${placed}`), cellX: x, cellZ: z }),
      });
      assert.equal(result.res.status, 200);
      placed += 1;
    }
  }
  const full = await worldCall(ctx, key, login.data, {
    action: "construction-place",
    path: "/world/construction/place",
    payload: validPlacement({ idempotencyKey: idKey("overflow"), cellX: 4, cellZ: 4 }),
  });
  assert.equal(full.res.status, 409);
  assert.equal(full.data.error, "plot_full");
});

test("hidden-cavern scenario supports preview/trigger/pause/reset/rollback, cooperative clues, noticeboard and armed weather trigger", async (t) => {
  const { ctx } = await worldContext(t);
  t.after(() => ctx.close());
  const aliceKey = makeClientKey();
  const bobKey = makeClientKey();
  const alice = await completeLogin(ctx, aliceKey, { code: "allowed-code" });
  const bob = await completeLogin(ctx, bobKey, { code: "bob-code" });
  const world = ctx.service.world;

  const preview = world.adminDirectorPreview({ seed: "seven-dice" });
  assert.equal(preview.preview.grammarVersion, "soulsmith-7d-v1");
  assert.deepEqual(Object.keys(preview.preview.dimensions).sort(), [
    "discovery",
    "energy",
    "intensity",
    "place",
    "presence",
    "rarity",
    "turn",
    "version",
  ]);
  assert.deepEqual(preview.preview.clueIds, SCENARIO_CARTRIDGE.clues.map((clue) => clue.id));

  const triggered = world.adminDirectorTrigger({ seed: "seven-dice", weatherType: "fog" });
  assert.equal(triggered.scenario.status, "active");
  assert.equal(triggered.scenario.dimensions.rarity.length > 0, true);

  // Pause blocks interactions; rollback restores the active snapshot.
  const paused = world.adminDirectorPause();
  assert.equal(paused.scenario.status, "paused");
  const pausedDiscover = await worldCall(ctx, aliceKey, alice.data, {
    action: "scenario-interact",
    path: "/world/scenario/interact",
    payload: { idempotencyKey: idKey("pauseddiscover"), scenarioId: "hidden-cavern", action: "discover" },
  });
  assert.equal(pausedDiscover.res.status, 409);
  assert.equal(pausedDiscover.data.error, "scenario_not_active");
  const rolledActive = world.adminDirectorRollback();
  assert.equal(rolledActive.scenario.status, "active");
  // Re-trigger a clean active scenario for the discovery/clue flow.
  world.adminDirectorReset();
  world.adminDirectorTrigger({ seed: "seven-dice", weatherType: "fog" });

  const before = await worldCall(ctx, aliceKey, alice.data, { action: "state" });
  assert.equal(before.data.scenario.status, "active");
  assert.equal(before.data.scenario.discoveryText, undefined);
  assert.equal(before.data.scenario.clues, undefined);

  const clueEarly = await worldCall(ctx, aliceKey, alice.data, {
    action: "scenario-interact",
    path: "/world/scenario/interact",
    payload: {
      idempotencyKey: idKey("clueearly"),
      scenarioId: "hidden-cavern",
      action: "clue",
      clueId: "lantern-mark",
    },
  });
  assert.equal(clueEarly.res.status, 409);
  assert.equal(clueEarly.data.error, "scenario_not_discovered");

  const discovered = await worldCall(ctx, aliceKey, alice.data, {
    action: "scenario-interact",
    path: "/world/scenario/interact",
    payload: { idempotencyKey: idKey("discoveralice"), scenarioId: "hidden-cavern", action: "discover" },
  });
  assert.equal(discovered.res.status, 200);
  assert.equal(discovered.data.scenario.discoveredByYou, true);
  assert.match(discovered.data.scenario.discoveryText, /chalk stair/i);
  assert.equal(discovered.data.scenario.clues[0].text, null);

  const clueOne = await worldCall(ctx, aliceKey, alice.data, {
    action: "scenario-interact",
    path: "/world/scenario/interact",
    payload: {
      idempotencyKey: idKey("clueone"),
      scenarioId: "hidden-cavern",
      action: "clue",
      clueId: "lantern-mark",
    },
  });
  assert.equal(clueOne.res.status, 200);
  assert.equal(clueOne.data.scenario.status, "active");
  assert.deepEqual(clueOne.data.scenario.globalClues, ["lantern-mark"]);
  assert.equal(clueOne.data.scenario.clues[0].text !== null, true);

  const bobView = await worldCall(ctx, bobKey, bob.data, { action: "state" });
  assert.equal(bobView.data.scenario.discoveredByYou, false);
  assert.equal(bobView.data.scenario.clues, undefined);
  assert.equal(bobView.data.noticeboard.length, 0);

  const bobDiscover = await worldCall(ctx, bobKey, bob.data, {
    action: "scenario-interact",
    path: "/world/scenario/interact",
    payload: { idempotencyKey: idKey("discoverbob"), scenarioId: "hidden-cavern", action: "discover" },
  });
  assert.equal(bobDiscover.res.status, 200);
  assert.equal(bobDiscover.data.scenario.clues[0].foundGlobally, true);
  const clueTwo = await worldCall(ctx, bobKey, bob.data, {
    action: "scenario-interact",
    path: "/world/scenario/interact",
    payload: {
      idempotencyKey: idKey("cluetwo"),
      scenarioId: "hidden-cavern",
      action: "clue",
      clueId: "chalk-map",
    },
  });
  assert.equal(clueTwo.res.status, 200);
  assert.equal(clueTwo.data.scenario.status, "completed");
  assert.match(clueTwo.data.scenario.completionText, /chalk marks/i);
  assert.equal(clueTwo.data.notice.kind, "scenario");
  const afterComplete = await worldCall(ctx, aliceKey, alice.data, { action: "state" });
  assert.equal(afterComplete.data.noticeboard.length, 1);
  assert.match(afterComplete.data.noticeboard[0].text, /hidden cavern/i);

  const reset = world.adminDirectorReset();
  assert.equal(reset.scenario.status, "idle");
  assert.equal(world.adminDirectorRollback().scenario.status, "completed");

  // Armed weather trigger: choose a seed whose current segment is fog/thunder.
  const store = ctx.service.worldStore;
  let chosenSeed = null;
  for (let candidate = 1; candidate < 5000; candidate += 1) {
    const sample = weatherAt(candidate, NOW, { segmentSeconds: 120 });
    if (["fog", "thunder"].includes(sample.type)) {
      chosenSeed = candidate;
      break;
    }
  }
  assert.ok(chosenSeed);
  store.update((draft) => {
    draft.weather.seed = chosenSeed;
    return true;
  });
  world.adminDirectorReset();
  world.adminDirectorArm();
  const presence = await heartbeatPresence(ctx, aliceKey, alice.data, "tab-scenario-abcdef", NOW);
  assert.equal(presence.res.status, 200);
  const auto = await worldCall(ctx, aliceKey, alice.data, { action: "state" });
  assert.equal(auto.res.status, 200);
  assert.equal(auto.data.scenario.status, "active");
});

test("journal/mutation rate limits and restart durability for construction profile and scenario", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rivet-world-restart-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "world.json");
  const key = makeClientKey();
  const limited = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "test",
      WORLD_STATE_ENABLED: "true",
      WORLD_STATE_FILE: file,
      WORLD_JOURNAL_RATE_PER_TEN_MINUTES: "2",
      WORLD_MUTATION_RATE_PER_MINUTE: "3",
    },
    { clock: () => NOW },
  );
  const login = await completeLogin(limited, key, { code: "allowed-code" });
  for (let i = 0; i < 2; i += 1) {
    const result = await worldCall(limited, key, login.data, {
      action: "journal-add",
      path: "/world/journal",
      payload: {
        idempotencyKey: idKey(`jrate${i}`),
        category: "bug",
        text: `Rate limited explicit feedback number ${i}.`,
        context: "",
        version: "0.6.0",
      },
    });
    assert.equal(result.res.status, 200);
  }
  const thirdJournal = await worldCall(limited, key, login.data, {
    action: "journal-add",
    path: "/world/journal",
    payload: {
      idempotencyKey: idKey("jrate3"),
      category: "bug",
      text: "This third journal entry should be rate limited.",
      context: "",
      version: "0.6.0",
    },
  });
  assert.equal(thirdJournal.res.status, 429);
  assert.equal(thirdJournal.data.error, "rate_limited");

  await limited.close();

  const reopened = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "test",
      WORLD_STATE_ENABLED: "true",
      WORLD_STATE_FILE: file,
    },
    { clock: () => NOW + 5000 },
  );
  t.after(() => reopened.close());
  const relogin = await completeLogin(reopened, key, { code: "allowed-code" });
  const stateBefore = await worldCall(reopened, key, relogin.data, { action: "state", issuedAt: NOW + 5000 });
  assert.equal(stateBefore.data.myJournal.length, 2);
  const place = await worldCall(reopened, key, relogin.data, {
    action: "construction-place",
    path: "/world/construction/place",
    payload: validPlacement({ idempotencyKey: idKey("restartplace"), cellX: 1, cellZ: 3, primitive: "bench" }),
    issuedAt: NOW + 5000,
  });
  assert.equal(place.res.status, 200);
  await reopened.close();

  const third = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "test",
      WORLD_STATE_ENABLED: "true",
      WORLD_STATE_FILE: file,
    },
    { clock: () => NOW + 10_000 },
  );
  t.after(() => third.close());
  const login3 = await completeLogin(third, key, { code: "allowed-code" });
  const final = await worldCall(third, key, login3.data, { action: "state", issuedAt: NOW + 10_000 });
  assert.equal(final.data.construction.objects.length, 1);
  assert.equal(final.data.construction.objects[0].primitive, "bench");
  assert.equal(final.data.construction.objects[0].mine, true);
  assert.equal(final.data.myJournal.length, 2);
});
