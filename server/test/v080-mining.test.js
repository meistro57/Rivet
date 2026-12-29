// filename: server/test/v080-mining.test.js
// The Diggings (issue #49): who gets what, and that nobody gets it twice.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { completeLogin, createTestContext, makeClientKey } from "./helpers.js";
import { idKey, worldCall } from "./mission05-helpers.js";
import { MINE_DEFAULTS, MINE_GUARD_RETENTION_MS, MINE_MATERIALS, MINE_OFFERS, MINE_SEALS, MINE_VEINS, applyMineAction, createMineState, forgetMiner, publicMineState, validateMineAction } from "../src/mine.js";
import { WorldStore } from "../src/world-store.js";
import { loadConfig } from "../src/config.js";
import {
  CAVERN_WITH_MINE, MATERIALS, MINE_SHAPES, OFFERS, SEALS, STALL, VEINS,
  dropPlace, fuseText, mineInteraction, minePrompt, sealBarriers, sealStatus, veinStatus,
} from "../../js/mine-core.js";
import { ARRIVAL, CAVERN_ORIGIN, CAVERN_SHAPES, CHIMES, GATE_Z, HEART, LADDER, LEDGER, MURALS, cavernDistance, cavernHeadroom, cavernInteraction, cavernPhysics, isUnderground, toWorld } from "../../js/cavern-core.js";
import { mineDecor } from "../../js/mine.js";
import { Physics } from "../../js/physics.js";
import { Player } from "../../js/player.js";
import { WorldClient } from "../../js/world-client.js";
import { featureEnabled } from "../../js/environment.js";
import { RELEASES } from "../../js/releases.js";
import testConfig from "../../config.test.example.js";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const COOL = MINE_DEFAULTS.strikeCooldownMs;

async function town(t, { env = {}, dir = null } = {}) {
  const home = dir ?? mkdtempSync(join(tmpdir(), "rivet-mine-"));
  if (!dir) t.after(() => rmSync(home, { recursive: true, force: true }));
  const time = { now: NOW };
  const file = join(home, "world.json");
  const ctx = await createTestContext(
    { DEPLOYMENT_PROFILE: "test", WORLD_STATE_ENABLED: "true", WORLD_STATE_FILE: file, WORLD_MINING_ENABLED: "true", WORLD_MUTATION_RATE_PER_MINUTE: "10000", RATE_LIMIT_MAX: "10000", ...env },
    { clock: () => time.now },
  );
  t.after(() => ctx.close());
  return { ctx, time, file, home };
}

let keys = 0;
/** A signed-in resident who talks to the real HTTP service. */
async function resident(ctx, code) {
  const key = makeClientKey();
  const now = () => world(ctx).clock();
  const account = ctx.mock.state.codes.get(code);
  const login = await completeLogin(ctx, key, { code });
  let signedInAt = now();
  /** Credentials last minutes and these tests skip hours, so sign in again when needed. */
  const call = async (request) => {
    if (now() - signedInAt > 2 * MIN) {
      ctx.mock.registerUser({ code, ...account });
      login.data = (await completeLogin(ctx, key, { code })).data;
      signedInAt = now();
    }
    return worldCall(ctx, key, login.data, { issuedAt: now(), ...request });
  };
  const post = (payload) => call({ action: "mine-act", path: "/world/mine/act", payload });
  const state = async () => (await call({ action: "state" })).data;
  const act = async (action) => {
    const { you } = (await state()).mine;
    return post({ idempotencyKey: idKey(`m${++keys}k`), seq: you.seq, ...action });
  };
  return { key, login, post, state, act };
}
const world = (ctx) => ctx.service.world;
const store = (ctx) => world(ctx).store;
const cycleOf = async (who, id) => (await who.state()).mine.veins.find((v) => v.id === id).cycle;

/** Hands out ore and sticks directly, to set a scene. */
function give(ctx, residentId, { bag = {}, tokens } = {}) {
  store(ctx).update((draft) => {
    const m = draft.mine.miners[residentId];
    Object.assign(m.bag, bag);
    if (tokens !== undefined) m.tokens = tokens;
  });
}
const idOf = (who) => who.login.data.resident.id;
async function meet(who) {
  // One swing, so the service knows them.
  const r = await who.act({ act: "strike", veinId: "iron-1", cycle: await cycleOf(who, "iron-1") });
  assert.equal(r.res.status, 200, JSON.stringify(r.data));
}

// ---------- Rules ----------

test("the client's map and the service's rules list the same veins, seals and trades", () => {
  assert.deepEqual(VEINS.map(({ id, material, hits, seal }) => ({ id, material, hits, seal })), MINE_VEINS.map((v) => ({ ...v })));
  assert.deepEqual(SEALS.map((s) => s.id), MINE_SEALS.map((s) => s.id));
  assert.deepEqual(OFFERS, MINE_OFFERS);
  assert.deepEqual(Object.keys(MATERIALS), [...MINE_MATERIALS]);
});

test("a vein cracks, breaks, drops a pile, rests and grows back", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  for (let hit = 1; hit <= 3; hit++) {
    const r = await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 });
    assert.equal(r.res.status, 200);
    assert.deepEqual([r.data.outcome.hits, r.data.outcome.broke], [hit, hit === 3]);
    time.now += COOL;
  }
  let { mine } = await alice.state();
  assert.equal(mine.you.drops.length, 1);
  assert.equal(mine.you.drops[0].amount, 3);
  assert.equal((await alice.act({ act: "strike", veinId: "coal-1", cycle: 2 })).data.error, "vein_resting");
  assert.equal((await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 })).data.error, "vein_changed");
  const got = await alice.act({ act: "collect", dropId: mine.you.drops[0].id });
  assert.equal(got.data.mine.you.bag.coal, 3);
  time.now += 15 * MIN;
  ({ mine } = await alice.state());
  assert.deepEqual(mine.veins.find((v) => v.id === "coal-1"), { id: "coal-1", cycle: 2, hits: 0, readyAt: 0 });
  assert.equal((await alice.act({ act: "strike", veinId: "coal-1", cycle: 2 })).data.outcome.hits, 1);
});

test("working together: everyone who swung gets their own pile, and only their own", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  const bob = await resident(ctx, "bob-code");
  for (const who of [alice, bob, alice, bob]) {
    assert.equal((await who.act({ act: "strike", veinId: "copper-1", cycle: 1 })).res.status, 200);
    time.now += COOL;
  }
  const [a, b] = [(await alice.state()).mine.you.drops, (await bob.state()).mine.you.drops];
  assert.deepEqual([a[0].amount, b[0].amount], [3, 3], "two swings each, plus one for teamwork");
  await alice.act({ act: "collect", dropId: a[0].id });
  assert.equal((await alice.act({ act: "collect", dropId: a[0].id })).data.error, "drop_gone", "a pile is taken once");
  assert.equal((await bob.state()).mine.you.drops.length, 1, "Bob's is still there");
  assert.equal((await bob.state()).mine.you.bag.copper, 0);
  assert.ok(!JSON.stringify((await alice.state()).mine).includes(idOf(bob)), "nobody else's identity is shown");
});

test("simultaneous last swings: one breaks the vein, the other is told, no extra loot", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  const bob = await resident(ctx, "bob-code");
  await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 });
  time.now += COOL;
  await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 });
  time.now += COOL;
  const seqs = [(await alice.state()).mine.you.seq, (await bob.state()).mine.you.seq];
  const results = await Promise.all([alice, bob].map((who, i) => who.post({ idempotencyKey: idKey(`race${i}race`), seq: seqs[i], act: "strike", veinId: "coal-1", cycle: 1 })));
  assert.deepEqual(results.map((r) => r.res.status).sort(), [200, 409]);
  assert.equal(results.find((r) => r.res.status === 409).data.error, "vein_changed");
  const piles = [...(await alice.state()).mine.you.drops, ...(await bob.state()).mine.you.drops];
  assert.ok(piles.reduce((n, d) => n + d.amount, 0) <= 4);
});

test("two players light the same seal: one stick is used, the other player keeps theirs", async (t) => {
  const { ctx } = await town(t);
  const people = [await resident(ctx, "allowed-code"), await resident(ctx, "bob-code")];
  for (const p of people) {
    await meet(p);
    give(ctx, idOf(p), { tokens: 1 });
  }
  const results = await Promise.all(people.map((p, i) => p.post({ idempotencyKey: idKey(`blast${i}bl`), seq: 1, act: "blast", sealId: "crosscut", cycle: 1 })));
  assert.deepEqual(results.map((r) => r.res.status).sort(), [200, 409]);
  assert.equal(results.find((r) => r.res.status === 409).data.error, "seal_busy");
  const tokens = await Promise.all(people.map(async (p) => (await p.state()).mine.you.tokens));
  assert.deepEqual([...tokens].sort(), [0, 1]);
});

test("a repeated request answers the same and changes nothing; an altered one is refused", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  await meet(alice);
  give(ctx, idOf(alice), { bag: { copper: 8, iron: 4 } });
  const buy = { idempotencyKey: idKey("buyone"), seq: 1, act: "trade", offerId: "metal" };
  const first = await alice.post(buy);
  const again = await alice.post(buy);
  assert.equal(first.data.duplicate, false);
  assert.equal(again.data.duplicate, true);
  assert.deepEqual(again.data.outcome, first.data.outcome);
  assert.deepEqual([again.data.mine.you.tokens, again.data.mine.you.bag.copper], [1, 4]);
  assert.equal((await alice.post({ ...buy, offerId: "coal" })).data.error, "idempotency_conflict");
  // Once the receipt has scrolled away the sequence number still stops it.
  for (let i = 0; i < 12; i++) {
    time.now += COOL;
    const id = ["coal-1", "coal-2", "copper-1", "copper-2"][i % 4];
    assert.equal((await alice.act({ act: "strike", veinId: id, cycle: await cycleOf(alice, id) })).res.status, 200);
  }
  const late = await alice.post(buy);
  assert.deepEqual([late.res.status, late.data.error], [409, "stale_action"]);
  assert.equal((await alice.state()).mine.you.tokens, 1);
});

test("two tabs racing with the same sequence number: only one spends", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  await meet(alice);
  give(ctx, idOf(alice), { bag: { gold: 4 } });
  const r = await Promise.all([1, 2].map((n) => alice.post({ idempotencyKey: idKey(`tab${n}tab`), seq: 1, act: "trade", offerId: "gold" })));
  assert.deepEqual(r.map((x) => x.data.error ?? "ok").sort(), ["ok", "stale_action"]);
  assert.equal((await alice.state()).mine.you.bag.gold, 2);
});

test("seals: a countdown, then a way through, then closed again; rich veins only while open", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  assert.equal((await alice.act({ act: "strike", veinId: "gold-1", cycle: 1 })).data.error, "seal_closed");
  assert.equal((await alice.act({ act: "blast", sealId: "crosscut", cycle: 1 })).data.error, "no_dynamite");
  await meet(alice);
  give(ctx, idOf(alice), { tokens: 2 });
  time.now += COOL;
  const lit = await alice.act({ act: "blast", sealId: "crosscut", cycle: 1 });
  assert.equal(lit.data.mine.seals[0].status, "lit");
  assert.equal((await alice.act({ act: "strike", veinId: "gold-1", cycle: 1 })).data.error, "seal_closed", "not before it goes off");
  assert.equal((await alice.act({ act: "collect", dropId: "crosscut-1" })).data.error, "drop_not_ready");
  time.now += 6000;
  const late = await resident(ctx, "bob-code"); // arrives after the fact
  assert.equal((await late.state()).mine.seals[0].status, "open");
  assert.equal((await alice.act({ act: "collect", dropId: "crosscut-1" })).data.mine.you.bag.gold, 2);
  assert.equal((await alice.act({ act: "strike", veinId: "gold-1", cycle: 1 })).data.outcome.hits, 1);
  time.now += 12 * 60 * MIN;
  const shut = (await alice.state()).mine.seals[0];
  assert.deepEqual([shut.status, shut.cycle], ["closed", 2]);
  assert.equal((await alice.act({ act: "blast", sealId: "crosscut", cycle: 1 })).data.error, "seal_changed");
  assert.equal((await alice.state()).mine.you.tokens, 1, "a refused fuse costs nothing");
});

test("limits: cooldown, swings per day, bag size and sticks carried", async (t) => {
  const { ctx, time } = await town(t, { env: { WORLD_MINING_DAILY_STRIKES: "4", WORLD_MINING_BAG_LIMIT: "20" } });
  const alice = await resident(ctx, "allowed-code");
  const swing = async (id) => alice.act({ act: "strike", veinId: id, cycle: await cycleOf(alice, id) });
  await swing("coal-1");
  assert.equal((await swing("coal-1")).data.error, "mine_cooldown");
  for (let i = 0; i < 2; i++) {
    time.now += COOL;
    await swing("coal-1");
  }
  give(ctx, idOf(alice), { bag: { iron: 18 } });
  const full = await alice.act({ act: "collect", dropId: "coal-1-1" });
  assert.equal(full.data.error, "bag_full");
  assert.equal((await alice.state()).mine.you.drops.length, 1, "the pile waits");
  time.now += COOL;
  await swing("coal-2");
  time.now += COOL;
  assert.equal((await swing("coal-2")).data.error, "mine_day_done");
  time.now = Date.parse(new Date(time.now).toISOString().slice(0, 10)) + 864e5;
  assert.equal((await alice.state()).mine.you.strikesLeft, 4);
  give(ctx, idOf(alice), { tokens: 3, bag: { iron: 0, gold: 2 } });
  assert.equal((await alice.act({ act: "trade", offerId: "gold" })).data.error, "token_limit");
  assert.equal((await alice.act({ act: "trade", offerId: "metal" })).data.error, "token_limit");
  give(ctx, idOf(alice), { tokens: 0 });
  assert.equal((await alice.act({ act: "trade", offerId: "metal" })).data.error, "cannot_afford");
});

test("malformed, forged and unauthenticated actions are refused and change nothing", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  const before = store(ctx).snapshot().mine;
  const base = { idempotencyKey: idKey("bad"), seq: 0 };
  for (const [payload, error] of [
    [{ ...base, act: "strike", veinId: "coal-9", cycle: 1 }, "invalid_vein"],
    [{ ...base, act: "strike", veinId: "__proto__", cycle: 1 }, "invalid_vein"],
    [{ ...base, act: "strike", veinId: "coal-1", cycle: "1" }, "invalid_cycle"],
    [{ ...base, act: "strike", veinId: "coal-1", cycle: 1, hits: 99 }, "invalid_payload"],
    [{ ...base, act: "constructor" }, "invalid_action"],
    [{ ...base, act: "blast", sealId: "town-hall", cycle: 1 }, "invalid_seal"],
    [{ ...base, act: "trade", offerId: "free" }, "invalid_offer"],
    [{ ...base, act: "collect", dropId: "../x" }, "invalid_drop"],
    [{ ...base, seq: -1, act: "trade", offerId: "gold" }, "invalid_sequence"],
    [{ seq: 0, act: "trade", offerId: "gold" }, "invalid_idempotency_key"],
  ]) {
    const r = await alice.post(payload);
    assert.deepEqual([r.res.status, r.data.error], [400, error]);
  }
  const good = { ...base, act: "strike", veinId: "coal-1", cycle: 1 };
  const forged = await worldCall(ctx, makeClientKey(), alice.login.data, { action: "mine-act", path: "/world/mine/act", payload: good });
  assert.equal(forged.res.status, 401);
  const swapped = await worldCall(ctx, alice.key, alice.login.data, { action: "state", path: "/world/mine/act", payload: good });
  assert.equal(swapped.res.status, 400);
  assert.deepEqual(store(ctx).snapshot().mine, before);
});

// ---------- Switches ----------

test("mining is off unless asked for, and live needs its own separate mining switch", async (t) => {
  for (const [env, reason, status] of [
    [{ WORLD_MINING_ENABLED: "false" }, "mining_disabled", 503],
    [{ DEPLOYMENT_PROFILE: "live" }, "live_mining_disabled", 403],
    [{ DEPLOYMENT_PROFILE: "live", WORLD_ALLOW_LIVE_MUTATIONS: "true" }, "live_mining_disabled", 403],
  ]) {
    const { ctx } = await town(t, { env });
    const alice = await resident(ctx, "allowed-code");
    const { mine } = await alice.state();
    assert.deepEqual([mine.available, mine.reason, mine.you], [false, reason, undefined]);
    const r = await alice.post({ idempotencyKey: idKey("shut"), seq: 0, act: "strike", veinId: "coal-1", cycle: 1 });
    assert.deepEqual([r.res.status, r.data.error], [status, reason]);
  }
  // The live mining switch opens mining only; construction and scenarios stay shut.
  const { ctx: live } = await town(t, {
    env: { DEPLOYMENT_PROFILE: "live", WORLD_ALLOW_LIVE_MINING: "true", WORLD_ALLOW_LIVE_MUTATIONS: "false" },
  });
  const alice = await resident(live, "allowed-code");
  assert.equal((await alice.state()).mine.available, true);
  const swing = await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 });
  assert.equal(swing.res.status, 200, JSON.stringify(swing.data));
  const place = await worldCall(live, alice.key, alice.login.data, {
    action: "construction-place",
    path: "/world/construction/place",
    payload: { idempotencyKey: idKey("liveplace"), plotId: "test-plot", primitive: "wall", cellX: 0, cellZ: 0, rotation: 0 },
    issuedAt: world(live).clock(),
  });
  assert.deepEqual([place.res.status, place.data.error], [403, "live_world_mutations_disabled"]);
  const { ctx } = await town(t);
  assert.throws(() => loadConfig({ ...ctx.env, WORLD_STATE_ENABLED: "false" }), /WORLD_MINING_ENABLED requires WORLD_STATE_ENABLED/);
  assert.equal(loadConfig(ctx.env).world.allowLiveMining, false, "independent live mining switch is off by default");
  // Live client opt-ins are operator settings, not invariants. The independent
  // server switch above must remain closed even when the browser offers mining.
  assert.equal(featureEnabled({}, "MINING"), false);
  assert.equal(featureEnabled({ FEATURES: { MINING: true } }, "MINING"), true);
  assert.equal(featureEnabled({ FEATURES: { MINING: false } }, "MINING"), false);
  assert.equal(featureEnabled(testConfig, "MINING"), true);
});

test("a guard keeps replay protection, cooldown and daily limits after profile deletion", async (t) => {
  const { ctx, time } = await town(t, { env: { WORLD_MINING_DAILY_STRIKES: "1", WORLD_MINING_STRIKE_COOLDOWN_MS: "5000" } });
  const alice = await resident(ctx, "allowed-code");
  const target = { idempotencyKey: idKey("delreplay"), seq: 0, act: "strike", veinId: "coal-1", cycle: 1 };
  const issuedAt = world(ctx).clock();
  const first = await worldCall(ctx, alice.key, alice.login.data, {
    action: "mine-act",
    path: "/world/mine/act",
    payload: target,
    issuedAt,
  });
  assert.equal(first.res.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.outcome.hits, 1);
  give(ctx, idOf(alice), { bag: { coal: 3 } });
  assert.ok(JSON.stringify(store(ctx).snapshot().mine).includes(idOf(alice)));
  const del = await worldCall(ctx, alice.key, alice.login.data, {
    action: "profile-delete",
    path: "/world/profile/delete",
    payload: { idempotencyKey: idKey("delguard") },
    issuedAt,
  });
  assert.equal(del.res.status, 200, JSON.stringify(del.data));
  assert.equal(del.data.minerDeleted, true);

  const after = store(ctx).snapshot().mine;
  assert.equal(after.miners[idOf(alice)], undefined);
  assert.ok(!JSON.stringify(after).includes(idOf(alice)), "raw resident id and private traces are gone");
  const guards = Object.values(after.guards);
  assert.equal(guards.length, 1);
  assert.deepEqual(
    Object.keys(guards[0]).sort(),
    ["day", "expiresAt", "lastAt", "nextStrikeAt", "seq", "strikes", "updatedAt"],
  );
  assert.ok(!("bag" in guards[0]) && !("drops" in guards[0]) && !("tokens" in guards[0]) && !("receipts" in guards[0]));

  // Replaying the exact accepted request in the same proof window changes nothing.
  const replay = await worldCall(ctx, alice.key, alice.login.data, {
    action: "mine-act",
    path: "/world/mine/act",
    payload: target,
    issuedAt,
  });
  assert.deepEqual([replay.res.status, replay.data.error], [409, "stale_action"]);
  assert.equal(store(ctx).snapshot().mine.veins["coal-1"].hits, 1);
  const state = await alice.state();
  assert.deepEqual(
    [state.mine.you.seq, state.mine.you.strikesLeft, state.mine.you.bag.coal, state.mine.you.drops.length],
    [1, 0, 0, 0],
    "the deleted bag does not resurrect and limits are retained",
  );
  const oldSeq = await alice.post({ idempotencyKey: idKey("oldseqa"), seq: 0, act: "strike", veinId: "coal-1", cycle: 1 });
  assert.deepEqual([oldSeq.res.status, oldSeq.data.error], [409, "stale_action"]);
  const cool = await alice.post({ idempotencyKey: idKey("coolguard"), seq: 1, act: "strike", veinId: "coal-1", cycle: 1 });
  assert.deepEqual([cool.res.status, cool.data.error], [409, "mine_cooldown"]);
  time.now += 6000;
  const done = await alice.post({ idempotencyKey: idKey("dayguard"), seq: 1, act: "strike", veinId: "coal-1", cycle: 1 });
  assert.deepEqual([done.res.status, done.data.error], [409, "mine_day_done"]);
});

test("capacity eviction keeps the evicted miner's guard and limits", async (t) => {
  const { ctx, time } = await town(t, { env: { WORLD_MINING_DAILY_STRIKES: "2", WORLD_MINING_STRIKE_COOLDOWN_MS: "5000" } });
  const alice = await resident(ctx, "allowed-code");
  const bob = await resident(ctx, "bob-code");
  const first = await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 });
  assert.equal(first.res.status, 200, JSON.stringify(first.data));
  const victim = idOf(alice);
  const bobId = idOf(bob);
  store(ctx).update((draft) => {
    draft.mine.miners[victim].lastAt = NOW - 1000;
    for (let i = 0; i < 999; i++) {
      draft.mine.miners[`evict-dummy-${i}`] = {
        seq: 1,
        bag: {},
        tokens: 0,
        day: new Date(NOW).toISOString().slice(0, 10),
        strikes: 0,
        nextStrikeAt: 0,
        lastAt: NOW + 100,
        drops: [],
        receipts: [],
      };
    }
    return true;
  });
  const bobSwing = await bob.act({ act: "strike", veinId: "coal-2", cycle: 1 });
  assert.equal(bobSwing.res.status, 200, JSON.stringify(bobSwing.data));
  const mine = store(ctx).snapshot().mine;
  assert.equal(mine.miners[victim], undefined);
  assert.equal(mine.miners[bobId]?.seq, 1);
  assert.ok(!JSON.stringify(mine).includes(victim));
  assert.equal(Object.keys(mine.guards).length, 1);
  const aliceState = await alice.state();
  assert.deepEqual(
    [aliceState.mine.you.seq, aliceState.mine.you.strikesLeft, aliceState.mine.you.bag.coal],
    [1, 1, 0],
  );
  const replay = await alice.post({ idempotencyKey: idKey("evictreplay"), seq: 0, act: "strike", veinId: "coal-1", cycle: 1 });
  assert.deepEqual([replay.res.status, replay.data.error], [409, "stale_action"]);
  const cool = await alice.post({ idempotencyKey: idKey("evictcool"), seq: 1, act: "strike", veinId: "coal-1", cycle: 1 });
  assert.deepEqual([cool.res.status, cool.data.error], [409, "mine_cooldown"]);
  time.now += 6000;
  const second = await alice.post({ idempotencyKey: idKey("evictsecond"), seq: 1, act: "strike", veinId: "coal-1", cycle: 1 });
  assert.equal(second.res.status, 200, JSON.stringify(second.data));
  time.now += 6000;
  const done = await alice.post({ idempotencyKey: idKey("evictdone"), seq: 2, act: "strike", veinId: "coal-1", cycle: 1 });
  assert.deepEqual([done.res.status, done.data.error], [409, "mine_day_done"]);
});

test("reconnect and rollback cannot resurrect a deleted bag or reset replay/limits", async (t) => {
  const { ctx } = await town(t, { env: { WORLD_MINING_DAILY_STRIKES: "3", WORLD_MINING_STRIKE_COOLDOWN_MS: "5000" } });
  const account = ctx.mock.state.codes.get("allowed-code");
  const alice = await resident(ctx, "allowed-code");
  const first = await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 });
  assert.equal(first.res.status, 200, JSON.stringify(first.data));
  give(ctx, idOf(alice), { bag: { coal: 7 }, tokens: 2 });
  // Stage the old bag in rollback history, then delete the profile.
  world(ctx).adminMineReset({ wipeBags: true });
  assert.ok(JSON.stringify(store(ctx).snapshot().mine.history).includes(idOf(alice)));
  const del = await worldCall(ctx, alice.key, alice.login.data, {
    action: "profile-delete",
    path: "/world/profile/delete",
    payload: { idempotencyKey: idKey("delroll") },
  });
  assert.equal(del.res.status, 200, JSON.stringify(del.data));
  assert.ok(!JSON.stringify(store(ctx).snapshot().mine.history).includes(idOf(alice)), "history snapshots are scrubbed");
  world(ctx).adminMineRollback();
  assert.equal(store(ctx).snapshot().mine.miners[idOf(alice)], undefined);
  assert.equal(store(ctx).snapshot().mine.history.length, 0);

  // Reconnect as the same resident with a fresh player key and session.
  ctx.mock.registerUser({ code: "allowed-code", ...account });
  const alice2 = await resident(ctx, "allowed-code");
  assert.equal(idOf(alice2), idOf(alice));
  const re = await alice2.state();
  assert.deepEqual([re.mine.you.bag.coal, re.mine.you.tokens, re.mine.you.drops.length], [0, 0, 0]);
  assert.ok(re.mine.you.seq >= 2, "sequence advanced through the reset and delete guard");
  const replayOld = await worldCall(ctx, alice.key, alice.login.data, {
    action: "mine-act",
    path: "/world/mine/act",
    payload: { idempotencyKey: idKey("reconnectre"), seq: 0, act: "strike", veinId: "coal-1", cycle: 1 },
    issuedAt: world(ctx).clock(),
  });
  assert.deepEqual([replayOld.res.status, replayOld.data.error], [409, "stale_action"]);
  const staleNew = await alice2.post({ idempotencyKey: idKey("reconnectnew"), seq: 0, act: "strike", veinId: "coal-1", cycle: 1 });
  assert.deepEqual([staleNew.res.status, staleNew.data.error], [409, "stale_action"]);
  const cycle = re.mine.veins.find((v) => v.id === "coal-1").cycle;
  const cool = await alice2.post({ idempotencyKey: idKey("reconnectcool"), seq: re.mine.you.seq, act: "strike", veinId: "coal-1", cycle });
  assert.deepEqual([cool.res.status, cool.data.error], [409, "mine_cooldown"]);
});

test("mining guards are pseudonymous, bounded and expire after their retention period", () => {
  const mine = createMineState();
  const residentId = "resident-private-123";
  const rules = { ...MINE_DEFAULTS, dailyStrikes: 5, strikeCooldownMs: 5000 };
  const action = validateMineAction({ idempotencyKey: idKey("guardunit"), seq: 0, act: "strike", veinId: "coal-1", cycle: 1 });
  applyMineAction(mine, residentId, action, "fp", NOW, rules);
  forgetMiner(mine, residentId, { now: NOW });
  assert.equal(Object.keys(mine.guards).length, 1);
  const guard = Object.values(mine.guards)[0];
  assert.equal(JSON.stringify(guard).includes(residentId), false);
  assert.equal(guard.expiresAt, NOW + MINE_GUARD_RETENTION_MS);
  const later = NOW + MINE_GUARD_RETENTION_MS + 1;
  const view = publicMineState(mine, residentId, later, rules);
  assert.deepEqual([view.you.seq, view.you.strikesLeft, view.you.bag.coal], [0, 5, 0]);
  const other = validateMineAction({ idempotencyKey: idKey("guardprune"), seq: 0, act: "strike", veinId: "coal-2", cycle: 1 });
  applyMineAction(mine, "someone-else", other, "fp2", later, rules);
  assert.equal(Object.keys(mine.guards).length, 0, "expired guard is pruned on the next action");
});

test("the client and the service carry the same version", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(RELEASES[0].version, pkg.version);
});

// ---------- Keeping it ----------

test("bags, cracks and open seals survive a restart, and a v0.7.0 store loads as it is", async (t) => {
  const { ctx, time, file, home } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 });
  give(ctx, idOf(alice), { tokens: 2, bag: { gold: 7 } });
  time.now += COOL;
  await alice.act({ act: "blast", sealId: "gallery", cycle: 1 });
  const open = () => new WorldStore({ filePath: file, townId: ctx.config.audience, deploymentProfile: "test", clock: () => time.now });
  const again = publicMineState(open().snapshot().mine, idOf(alice), time.now + 6000, MINE_DEFAULTS);
  assert.deepEqual([again.you.tokens, again.you.bag.gold, again.veins[0].hits, again.seals[1].status], [1, 7, 1, "open"]);

  const old = JSON.parse(readFileSync(file, "utf8"));
  delete old.mine;
  old.profiles.someone = { residentId: "someone" };
  const oldFile = join(home, "old.json");
  writeFileSync(oldFile, JSON.stringify(old));
  const loaded = new WorldStore({ filePath: oldFile, townId: ctx.config.audience, deploymentProfile: "test" }).snapshot();
  assert.deepEqual(loaded.mine, createMineState());
  assert.ok(loaded.profiles.someone);
  assert.equal(loaded.schemaVersion, 1, "no migration, so v0.7.0 can still read the file");
  assert.ok(existsSync(oldFile));
});

test("reset and rollback: bags are kept unless wiped, and old requests stay dead", async (t) => {
  const { ctx, time } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 });
  give(ctx, idOf(alice), { tokens: 2, bag: { gold: 4 } });
  time.now += COOL;
  await alice.act({ act: "blast", sealId: "crosscut", cycle: 1 });
  time.now += 6000;

  world(ctx).adminMineReset();
  let { mine } = await alice.state();
  assert.deepEqual([mine.seals[0].status, mine.veins[0].hits, mine.you.bag.gold, mine.you.tokens], ["closed", 0, 4, 1]);
  world(ctx).adminMineRollback();
  ({ mine } = await alice.state());
  assert.deepEqual([mine.seals[0].status, mine.veins[0].hits], ["open", 1]);

  const { seq } = mine.you;
  world(ctx).adminMineReset({ wipeBags: true });
  ({ mine } = await alice.state());
  assert.deepEqual([mine.you.bag.gold, mine.you.tokens, mine.you.drops.length], [0, 0, 0]);
  world(ctx).adminMineRollback();
  ({ mine } = await alice.state());
  assert.deepEqual([mine.you.bag.gold, mine.you.tokens], [4, 1]);
  assert.ok(mine.you.seq > seq);
  assert.equal((await alice.post({ idempotencyKey: idKey("stale"), seq, act: "trade", offerId: "gold" })).data.error, "stale_action");
  assert.throws(() => { for (let i = 0; i < 9; i++) world(ctx).adminMineRollback(); }, /nothing_to_rollback/);
  assert.ok(store(ctx).snapshot().audit.some((a) => a.action === "mine_reset_with_bags"));
});

test("deleting a profile takes the bag and every trace of the swings with it", async (t) => {
  const { ctx } = await town(t);
  const alice = await resident(ctx, "allowed-code");
  await alice.act({ act: "strike", veinId: "coal-1", cycle: 1 });
  world(ctx).adminMineReset({ wipeBags: true });
  world(ctx).adminMineRollback();
  world(ctx).adminMineReset({ wipeBags: true });
  assert.ok(JSON.stringify(store(ctx).snapshot().mine).includes(idOf(alice)));
  const gone = await worldCall(ctx, alice.key, alice.login.data, { action: "profile-delete", path: "/world/profile/delete", payload: { idempotencyKey: idKey("bye") } });
  assert.equal(gone.data.minerDeleted, true);
  assert.ok(!JSON.stringify(store(ctx).snapshot().mine).includes(idOf(alice)));
});

test("a day's digging by a full town can't crowd out anyone's other records", () => {
  const mine = createMineState();
  let now = NOW;
  for (let i = 0; i < 4000; i++) {
    now += 200;
    const who = `r${i % 16}`;
    const view = publicMineState(mine, who, now, MINE_DEFAULTS);
    const v = view.veins.find((x) => !x.readyAt && !MINE_VEINS.find((d) => d.id === x.id).seal);
    if (!v) continue;
    const action = validateMineAction({ idempotencyKey: `load-test-key-${i}`.padEnd(20, "x"), seq: view.you.seq, act: "strike", veinId: v.id, cycle: v.cycle });
    applyMineAction(mine, who, action, `f${i}`, now, MINE_DEFAULTS);
  }
  const size = JSON.stringify(mine).length;
  assert.ok(size < 60_000, `${size} bytes`);
  for (const m of Object.values(mine.miners)) assert.ok(m.receipts.length <= 8 && m.drops.length <= MINE_VEINS.length + MINE_SEALS.length);
});

// ---------- The place itself ----------

const DT = 1 / 60;
const noTrain = { cars: [], carAt: () => -1, toLocal: () => ({ x: 0, z: 0 }), toWorld: () => ({ x: 0, z: 0 }) };
const at = (x, z) => ({ x: x + CAVERN_ORIGIN.x, z: z + CAVERN_ORIGIN.z });
const local = (p) => ({ x: p.pos.x - CAVERN_ORIGIN.x, z: p.pos.z - CAVERN_ORIGIN.z });
function miner(isOpen = () => true) {
  const physics = new Physics(() => 0);
  physics.under = cavernPhysics(() => false, { shapes: CAVERN_WITH_MINE, barriers: sealBarriers(isOpen) });
  const o = CAVERN_ORIGIN;
  mineDecor({ add: (g) => g.dispose(), box() {}, solid: (x, z, w, d, h) => physics.box(o.x + x - w / 2, o.x + x + w / 2, o.y - 1, o.y + h, o.z + z - d / 2, o.z + z + d / 2) });
  const player = new Player(physics, noTrain);
  const p = toWorld(ARRIVAL);
  player.teleport(p.x, p.y, p.z, ARRIVAL.yaw);
  return player;
}
function walk(player, to, { reach = 0.8, limit = 25, each = () => {} } = {}) {
  for (let t = 0; t < limit; t += DT) {
    const dx = to.x - player.pos.x;
    const dz = to.z - player.pos.z;
    if (Math.hypot(dx, dz) < reach) return true;
    player.cam.yaw = Math.atan2(dx, dz);
    player.update(DT, { x: 0, y: 1, run: true, jump: false });
    each(player);
  }
  return false;
}
const allOpen = { available: true, at: NOW, veins: MINE_VEINS.map((v) => ({ id: v.id, cycle: 1, hits: 0, readyAt: 0 })), seals: MINE_SEALS.map((s) => ({ id: s.id, cycle: 2, status: "open", opensAt: NOW - 1, closesAt: NOW + MIN })), you: { seq: 0, bag: {}, tokens: 1, drops: [], strikesLeft: 9 } };

test("every vein, pile, seal and the stall can be walked to and used, and the way out works", () => {
  const player = miner();
  const inside = (p) => assert.ok(isUnderground(p.pos.y) && cavernDistance(local(p).x, local(p).z, CAVERN_WITH_MINE) < -0.5);
  const go = (x, z, reach) => assert.ok(walk(player, at(x, z), { reach, each: inside }), `stuck at ${JSON.stringify(local(player))} going to ${x}, ${z}`);
  go(12, 1.5);
  go(20, 4);
  const hub = { diggings: () => go(20, 4), pocket: () => { go(20, 4); go(25.5, 2.6); go(39, -1); }, gallery: () => { go(20, 4); go(22, 9.6); go(25, 19.5); go(27, 25); } };
  for (const v of VEINS) {
    const home = v.seal === "crosscut" ? "pocket" : v.seal ?? "diggings";
    hub[home]();
    go(v.drop.x, v.drop.z, 0.5);
    assert.equal(mineInteraction(player.pos, allOpen, NOW)?.vein?.id, v.id);
    const drop = { id: "d", from: v.id, material: v.material, amount: 2, readyAt: NOW, expiresAt: NOW + 1 };
    assert.equal(mineInteraction(player.pos, { ...allOpen, you: { ...allOpen.you, drops: [drop] } }, NOW).kind, "drop", "loot comes before the next swing");
    if (home === "pocket") { go(39, -1); go(25.5, 2.6); }
    if (home === "gallery") { go(27, 25); go(25, 19.5); go(22, 9.6); }
  }
  go(20, 4);
  go(22.2, 5.6, 0.4);
  assert.equal(mineInteraction(player.pos, allOpen, NOW).kind, "stall");
  go(12, 1.5);
  go(LADDER.x, LADDER.z - 1);
  assert.equal(cavernInteraction(player.pos).kind, "ladder");
});

test("a closed seal holds from outside, can be lit there, and never traps anyone behind it", () => {
  for (const s of SEALS) {
    let open = false;
    const player = miner(() => open);
    const outside = [s.x - s.dx * 2.4, s.z - s.dz * 2.4];
    const behind = [s.x + s.dx * 3, s.z + s.dz * 3];
    player.teleport(...Object.values(toWorld({ x: outside[0], z: outside[1] })), 0);
    assert.equal(walk(player, at(...behind), { limit: 4 }), false, "held");
    const shut = { ...allOpen, seals: MINE_SEALS.map(({ id }) => ({ id, cycle: 1, status: "closed", opensAt: 0, closesAt: 0 })) };
    const spot = mineInteraction(player.pos, shut, NOW);
    assert.deepEqual([spot.kind, spot.seal.id, spot.status], ["seal", s.id, "closed"]);
    open = true;
    assert.ok(walk(player, at(...behind)), "through once it opens");
    open = false; // it closes with us inside
    assert.ok(walk(player, at(...outside), { reach: 0.9 }), "and we can still leave");
  }
});

test("shoving at the walls from anywhere never escapes, seals open or shut", () => {
  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const open of [true, false]) {
    for (const s of MINE_SHAPES) {
      const player = miner(() => open);
      const mid = s.x0 === undefined ? s : { x: (s.x0 + s.x1) / 2, z: (s.z0 + s.z1) / 2 };
      player.teleport(...Object.values(toWorld({ x: mid.x, z: mid.z })), 0);
      for (let i = 0; i < 12; i++) {
        player.cam.yaw = rand() * Math.PI * 2;
        for (let f = 0; f < 90; f++) player.update(DT, { x: 0, y: 1, run: true, jump: rand() < 0.05 });
        const p = local(player);
        assert.ok(cavernDistance(p.x, p.z, CAVERN_WITH_MINE) < -0.5 && player.pos.y > -42.5 && player.pos.y < -30, `escaped from ${s.id}`);
      }
    }
  }
});

test("the mine keeps clear of the puzzle, the vault, the ladder and the town above", () => {
  for (const p of [...CHIMES, ...MURALS, HEART, LADDER, LEDGER, ARRIVAL, { x: 0, z: GATE_Z }]) {
    assert.ok(cavernDistance(p.x, p.z, MINE_SHAPES) > 0.9, "mine rock stays away");
    assert.equal(mineInteraction(at(p.x, p.z), allOpen, NOW), null);
  }
  for (const v of [...VEINS, STALL, ...SEALS]) {
    assert.equal(cavernInteraction(at(v.x, v.z), { open: true, ledger: true }), null);
    assert.ok(cavernDistance(v.x, v.z, MINE_SHAPES) < -0.8 && cavernHeadroom(v.x, v.z, MINE_SHAPES) > 2);
    assert.ok(Math.hypot(...Object.values(at(v.x, v.z))) < 120, "inside the walkable world");
  }
  // With the switch off, the cavern is exactly v0.7.0's.
  assert.ok(cavernPhysics().solid(at(20, 4).x, CAVERN_ORIGIN.y + 1, at(20, 4).z));
  assert.equal(cavernDistance(20, 4), cavernDistance(20, 4, CAVERN_SHAPES));
});

test("without the service the mine says so, and its seals stay shut", () => {
  for (const view of [null, { available: false, at: NOW, reason: "mining_disabled" }]) {
    assert.equal(sealStatus(view, "crosscut", NOW), "closed");
    const spot = mineInteraction(at(VEINS[0].drop.x, VEINS[0].drop.z), view, NOW);
    assert.equal(minePrompt(spot, view, NOW), "see why the mine is shut");
  }
  assert.equal(veinStatus(allOpen, "coal-1", NOW).resting, false);
  assert.ok(dropPlace({ from: "crosscut" }) && dropPlace({ from: "nowhere" }) === null);
  assert.deepEqual([6, 1].map((s) => fuseText(NOW + s * 1000, NOW).left), [6, 1]);
  assert.equal(fuseText(NOW, NOW), null);
});

// ---------- The client's side of the conversation ----------

test("a lost answer is asked for again with the same request, and a slow poll can't rewind the bag", async () => {
  const calls = [];
  const client = new WorldClient({ config: { WORLD: { ENABLED: true }, DISCORD_AUTH: {} }, getSession: () => ({ credential: "c", secret: "s", payload: { jti: "j" } }) });
  const mineAt = (at, seq) => ({ available: true, at, revision: seq, you: { seq } });
  client.state = { ok: true, mine: mineAt(10, 4) };
  let slowPoll;
  client.request = async (r) => {
    calls.push(r);
    if (r.action === "state") return new Promise((resolve) => (slowPoll = resolve));
    if (calls.filter((c) => c.action === "mine-act").length === 1) throw Object.assign(new Error("x"), { code: "service_offline" });
    return { ok: true, outcome: { act: "trade" }, mine: mineAt(20, 5) };
  };
  const poll = client.refreshState();
  await client.mineAct({ act: "trade", offerId: "gold" });
  const [one, two] = calls.filter((c) => c.action === "mine-act");
  assert.deepEqual(one.payload, two.payload);
  assert.equal(one.payload.seq, 4);
  slowPoll({ ok: true, mine: mineAt(15, 4) });
  await poll;
  assert.equal(client.state.mine.you.seq, 5);
});
