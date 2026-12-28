// filename: server/test/mission05-world-foundation.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/errors.js";
import { refreshMessage } from "../src/contract.js";
import { worldDigest } from "../src/world-format.js";
import { WorldStore } from "../src/world-store.js";
import { STATIC_WEB_ROOT } from "../src/paths.js";
import { weatherAt, weatherSeedForTown } from "../src/weather.js";
import { completeLogin, createTestContext, makeClientKey, signMessage } from "./helpers.js";
import { idKey, validJournal, validWorldProfile, worldCall } from "./mission05-helpers.js";

const NOW = 1_800_000_000_000;

async function makeWorldDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "rivet-world-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function worldContext(t, { env = {}, deps = {}, dir = null } = {}) {
  const worldDir = dir ?? (await makeWorldDir(t));
  const file = join(worldDir, "world.json");
  const clock = deps.clock ?? (() => NOW);
  const ctx = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "test",
      WORLD_STATE_ENABLED: "true",
      WORLD_STATE_FILE: file,
      WORLD_FEEDBACK_RETENTION_DAYS: "180",
      WORLD_JOURNAL_RATE_PER_TEN_MINUTES: "20",
      ...env,
    },
    { ...deps, clock },
  );
  t.after(() => ctx.close());
  return { ctx, file, worldDir };
}

test("periodic auth cleanup survives disabled world storage and prunes enabled worlds", async (t) => {
  // Capture the real 30-second maintenance callback rather than finishing
  // before it fires. Keep actual timers so the service can stop them normally.
  const originalSetInterval = globalThis.setInterval;
  const callbacks = [];
  t.mock.method(globalThis, "setInterval", (callback, delay, ...args) => {
    if (delay === 30_000) callbacks.push(() => callback(...args));
    return originalSetInterval(callback, delay, ...args);
  });

  const dir = await makeWorldDir(t);
  for (const enabled of [false, true]) {
    const ctx = await createTestContext({
      AGENTS_ENABLED: "true",
      AGENTS_FILE: join(dir, `agents-${enabled}.json`),
      WORLD_STATE_ENABLED: String(enabled),
      ...(enabled ? { WORLD_STATE_FILE: join(dir, "world.json") } : {}),
    }, { clock: () => NOW });
    try {
      assert.equal(ctx.config.agents.enabled, true);
      assert.equal(ctx.config.world.enabled, enabled);
      assert.equal(callbacks.length, 1, "one auth maintenance callback registered");
      const runCleanup = callbacks.shift();
      const cleanupSpies = [ctx.service.store, ctx.service.limiter, ctx.service.presence, ctx.service.works]
        .map((component) => t.mock.method(component, "cleanup"));
      const prune = t.mock.method(ctx.service.world, "prune");

      // Run well beyond two maintenance cycles; startup and subsequent ticks both stay alive.
      for (let tick = 0; tick < 4; tick += 1) {
        assert.doesNotThrow(runCleanup);
        assert.equal((await ctx.authFetch("/ready")).status, 200);
      }
      for (const cleanup of cleanupSpies) assert.equal(cleanup.mock.callCount(), 4);
      assert.equal(prune.mock.callCount(), enabled ? 4 : 0);
      if (!enabled) {
        assert.throws(() => ctx.service.world.prune(), { code: "world_disabled" });
      }
      const key = makeClientKey();
      const login = await completeLogin(ctx, key, { code: "allowed-code" });
      assert.ok(login.data.credential, "Discord sign-in still works after maintenance cycles");
    } finally {
      await ctx.close();
    }
  }
});

test("world API is disabled by default, rejects unauthenticated/tampered/rotated credentials, and is town isolated", async (t) => {
  const disabled = await createTestContext({}, { clock: () => NOW });
  t.after(() => disabled.close());
  const key = makeClientKey();
  const login = await completeLogin(disabled, key, { code: "allowed-code" });
  const disabledState = await worldCall(disabled, key, login.data, { action: "state" });
  assert.equal(disabledState.res.status, 503);
  assert.equal(disabledState.data.error, "world_disabled");

  const dir = await makeWorldDir(t);
  const { ctx } = await worldContext(t, { dir });
  const ctxLogin = await completeLogin(ctx, key, { code: "allowed-code" });
  const state = await worldCall(ctx, key, ctxLogin.data, { action: "state" });
  assert.equal(state.res.status, 200);
  assert.equal(state.data.ok, true);
  assert.equal(state.data.weather.type.length > 0, true);
  assert.equal(state.data.noticeboard.length, 0);
  assert.equal(state.data.construction.objects.length, 0);
  assert.equal(state.data.scenario.status, "idle");
  assert.equal(state.data.myProfile, null);

  const missing = await ctx.postJson("/world/state", {
    credential: ctxLogin.data.credential,
    issuedAt: NOW,
    action: "state",
    payload: {},
  });
  assert.ok([400, 401].includes(missing.status));

  const tampered = await worldCall(ctx, key, ctxLogin.data, {
    action: "state",
    payload: { ignored: true },
    digest: "a".repeat(43),
  });
  assert.equal(tampered.res.status, 401);
  assert.equal(tampered.data.error, "invalid_proof");

  const wrongAction = await worldCall(ctx, key, ctxLogin.data, {
    action: "profile-update",
    path: "/world/state",
    payload: {},
  });
  assert.ok([400, 401].includes(wrongAction.res.status));

  const stale = await worldCall(ctx, key, ctxLogin.data, { action: "state", issuedAt: NOW - 121_000 });
  assert.equal(stale.res.status, 401);

  // Refresh rotates the active credential; the old credential can no longer read world state.
  const challenge = await ctx.makeChallenge(key.publicKeyRaw, "refresh");
  const refreshSignature = signMessage(
    key.privateKey,
    refreshMessage(ctx.config.audience, challenge.data.challengeId, challenge.data.nonce, ctxLogin.data.refreshToken),
  );
  const refreshed = await ctx.postJson("/auth/refresh", {
    refreshToken: ctxLogin.data.refreshToken,
    challengeId: challenge.data.challengeId,
    signature: refreshSignature,
  });
  assert.equal(refreshed.status, 200);
  const rotated = await worldCall(ctx, key, ctxLogin.data, { action: "state", issuedAt: NOW + 10 });
  assert.equal(rotated.res.status, 401);
  assert.equal(rotated.data.error, "invalid_session");
});

test("test/live profile isolation, live mutation guard and safe config validation", async (t) => {
  const dir = await makeWorldDir(t);
  const liveFile = join(dir, "live-world.json");
  const live = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "live",
      TOWN_AUDIENCE: "rivet-town-meistro57",
      ISSUER: "https://auth.live.rivet.test",
      PUBLIC_BASE_URL: "https://auth.live.rivet.test",
      ALLOWED_RETURN_URLS: "https://meistro57.github.io/Rivet/,https://town.rivet.test/rivet/",
      TOWN_URL: "https://meistro57.github.io/Rivet/",
      WORLD_STATE_ENABLED: "true",
      WORLD_STATE_FILE: liveFile,
    },
    { clock: () => NOW },
  );
  t.after(() => live.close());
  const key = makeClientKey();
  const login = await completeLogin(live, key, { code: "allowed-code" });
  const liveState = await worldCall(live, key, login.data, { action: "state" });
  assert.equal(liveState.res.status, 200);
  const livePlace = await worldCall(live, key, login.data, {
    action: "construction-place",
    path: "/world/construction/place",
    payload: {
      idempotencyKey: idKey("liveplace"),
      plotId: "test-plot",
      primitive: "wall",
      cellX: 0,
      cellZ: 0,
      rotation: 0,
    },
  });
  assert.equal(livePlace.res.status, 403);
  assert.equal(livePlace.data.error, "live_world_mutations_disabled");

  // A store file belongs to exactly one town/profile.
  const testFile = join(dir, "test-world.json");
  const testStore = new WorldStore({
    filePath: testFile,
    townId: "rivet-town-test",
    deploymentProfile: "test",
    clock: () => NOW,
  });
  assert.ok(testStore.snapshot().weather.seed);
  assert.throws(
    () => new WorldStore({ filePath: testFile, townId: "other-town", deploymentProfile: "test", clock: () => NOW }),
    /wrong_town_store/,
  );
  assert.throws(
    () => new WorldStore({ filePath: testFile, townId: "rivet-town-test", deploymentProfile: "live", clock: () => NOW }),
    /wrong_profile_store/,
  );
  const future = JSON.parse(readFileSync(testFile, "utf8"));
  future.schemaVersion = 99;
  writeFileSync(testFile, JSON.stringify(future));
  assert.throws(
    () => new WorldStore({ filePath: testFile, townId: "rivet-town-test", deploymentProfile: "test", clock: () => NOW }),
    /unsupported_schema_version/,
  );

  const keyDir = mkdtempSync(join(tmpdir(), "rivet-world-config-"));
  t.after(() => rmSync(keyDir, { recursive: true, force: true }));
  const { privateKey } = generateKeyPairSync("ed25519");
  const keyFile = join(keyDir, "key.pem");
  writeFileSync(keyFile, privateKey.export({ format: "pem", type: "pkcs8" }).toString(), { mode: 0o600 });
  const base = {
    PUBLIC_BASE_URL: "https://auth.test.example",
    TOWN_AUDIENCE: "rivet-test-audience",
    SIGNING_KEY_FILE: keyFile,
    SIGNING_KEY_ID: "kid",
    ALLOWED_RETURN_URLS: "https://test.example/",
    DISCORD_CLIENT_ID: "client",
    DISCORD_CLIENT_SECRET: "secret",
    DISCORD_GUILD_ID: "123",
    DISCORD_ROLE_ID: "456",
    DISCORD_REDIRECT_URI: "https://auth.test.example/auth/discord/callback",
    MATCHMAKING_ROOM_PASSWORD: "x".repeat(40),
  };
  assert.throws(
    () => loadConfig({ ...base, WORLD_STATE_FILE: join(STATIC_WEB_ROOT, "world.json") }),
    ConfigError,
  );
  assert.throws(
    () => loadConfig({ ...base, WORLD_STATE_ENABLED: "true" }),
    /WORLD_STATE_FILE/,
  );
});

test("resident profile and explicit feedback persist across restart, stay private, redact secrets, and can be exported/deleted", async (t) => {
  const dir = await makeWorldDir(t);
  const file = join(dir, "world.json");
  const key = makeClientKey();
  const bobKey = makeClientKey();
  const first = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "test",
      WORLD_STATE_ENABLED: "true",
      WORLD_STATE_FILE: file,
      WORLD_JOURNAL_RATE_PER_TEN_MINUTES: "20",
      WORLD_FEEDBACK_RETENTION_DAYS: "1",
    },
    { clock: () => NOW },
  );
  const aliceLogin = await completeLogin(first, key, { code: "allowed-code" });
  const bobLogin = await completeLogin(first, bobKey, { code: "bob-code" });

  const profilePayload = validWorldProfile({ shareDisplayName: false, shareStats: false });
  const saved = await worldCall(first, key, aliceLogin.data, {
    action: "profile-update",
    path: "/world/profile",
    payload: profilePayload,
  });
  assert.equal(saved.res.status, 200);
  assert.equal(saved.data.profile.look.coat, 2);
  assert.deepEqual(saved.data.profile.rivets, [0, 3, 7, 12]);
  assert.equal(saved.data.profile.shareDisplayName, false);
  assert.equal(saved.data.profile.achievements.length, 0);

  const duplicate = await worldCall(first, key, aliceLogin.data, {
    action: "profile-update",
    path: "/world/profile",
    payload: profilePayload,
  });
  assert.equal(duplicate.res.status, 200);
  assert.equal(duplicate.data.duplicate, true);
  const conflict = await worldCall(first, key, aliceLogin.data, {
    action: "profile-update",
    path: "/world/profile",
    payload: validWorldProfile({ look: { coat: 1, skin: 1, hat: 1 }, idempotencyKey: profilePayload.idempotencyKey }),
  });
  assert.equal(conflict.res.status, 409);
  assert.equal(conflict.data.error, "idempotency_conflict");

  const golden = await worldCall(first, key, aliceLogin.data, {
    action: "profile-update",
    path: "/world/profile",
    payload: validWorldProfile({
      idempotencyKey: idKey("profilegold"),
      rivets: Array.from({ length: 28 }, (_, index) => index),
    }),
  });
  assert.equal(golden.res.status, 200);
  assert.equal(golden.data.profile.achievements[0].id, "golden-hard-hat");
  assert.equal(golden.data.profile.achievements[0].source, "client-reported");
  assert.equal(golden.data.profile.achievements[0].verified, false);

  for (const [label, bad] of [
    ["look", validWorldProfile({ idempotencyKey: idKey("badlook"), look: { coat: 99, skin: 0, hat: 0 } })],
    ["rivets", validWorldProfile({ idempotencyKey: idKey("badrivet"), rivets: [1, 1, 99] })],
  ]) {
    const result = await worldCall(first, key, aliceLogin.data, {
      action: "profile-update",
      path: "/world/profile",
      payload: bad,
    });
    assert.equal(result.res.status, 400, label);
  }

  const journalText =
    "Idea: add a lantern by the plot. My pass was #pass=ABCDEF123 and credential rivet1.abc.def and Bearer secrete-token-1234";
  const added = await worldCall(first, key, aliceLogin.data, {
    action: "journal-add",
    path: "/world/journal",
    payload: validJournal({ text: journalText }),
  });
  assert.equal(added.res.status, 200);
  assert.equal(added.data.entry.text.includes("#pass="), false);
  assert.equal(added.data.entry.text.includes("rivet1.abc.def"), false);
  assert.equal(added.data.entry.text.includes("secrete-token-1234"), false);
  assert.match(added.data.entry.text, /\[redacted\]/);
  assert.ok(added.data.entry.retainedUntil > added.data.entry.createdAt);

  const bobAdd = await worldCall(first, bobKey, bobLogin.data, {
    action: "journal-add",
    path: "/world/journal",
    payload: validJournal({
      idempotencyKey: idKey("bobjournal"),
      category: "question",
      text: "Question about the train timetable.",
    }),
  });
  assert.equal(bobAdd.res.status, 200);

  const aliceState = await worldCall(first, key, aliceLogin.data, { action: "state" });
  assert.equal(aliceState.data.myProfile.look.coat, 2);
  assert.equal(aliceState.data.myJournal.length, 1);
  assert.equal(JSON.stringify(aliceState.data).includes(bobLogin.data.resident.displayName + "'s"), false);
  const bobState = await worldCall(first, bobKey, bobLogin.data, { action: "state" });
  assert.equal(bobState.data.myJournal.length, 1);
  assert.equal(bobState.data.myJournal[0].text.includes("timetable"), true);
  assert.equal(JSON.stringify(bobState.data.myJournal).includes("lantern"), false);
  assert.equal(bobState.data.myProfile, null);

  // Bob cannot delete Alice's entry.
  const star = await worldCall(first, bobKey, bobLogin.data, {
    action: "journal-delete",
    path: "/world/journal/delete",
    payload: { idempotencyKey: idKey("bobdel"), entryId: added.data.entry.id },
  });
  assert.equal(star.res.status, 404);
  assert.equal(star.data.error, "journal_not_found");

  const summary = first.service.world.adminSummary({ category: "idea" });
  assert.equal(summary.count, 1);
  assert.equal(summary.entries[0].requiresOwnerReview, true);
  assert.equal(JSON.stringify(summary).includes(aliceLogin.data.resident.id), false);

  await first.close();

  // Restart with the same durable file: profile, journal and privacy remain.
  const second = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "test",
      WORLD_STATE_ENABLED: "true",
      WORLD_STATE_FILE: file,
      WORLD_FEEDBACK_RETENTION_DAYS: "1",
    },
    { clock: () => NOW + 2 * 24 * 60 * 60 * 1000 },
  );
  t.after(() => second.close());
  const relogin = await completeLogin(second, key, { code: "allowed-code" });
  await second.service.world.prune(NOW + 2 * 24 * 60 * 60 * 1000);
  const afterPrune = await worldCall(second, key, relogin.data, {
    action: "state",
    issuedAt: NOW + 2 * 24 * 60 * 60 * 1000,
  });
  assert.equal(afterPrune.res.status, 200);
  assert.equal(afterPrune.data.myProfile.look.skin, 1);
  assert.equal(afterPrune.data.myJournal.length, 0, "expired feedback was pruned");

  // Re-add feedback then delete profile and private entries.
  const now2 = NOW + 2 * 24 * 60 * 60 * 1000;
  const readd = await worldCall(second, key, relogin.data, {
    action: "journal-add",
    path: "/world/journal",
    payload: validJournal({ idempotencyKey: idKey("journal2"), text: "Second private note for deletion test." }),
    issuedAt: now2,
  });
  assert.equal(readd.res.status, 200);
  const deleted = await worldCall(second, key, relogin.data, {
    action: "profile-delete",
    path: "/world/profile/delete",
    payload: { idempotencyKey: idKey("deleteprofile") },
    issuedAt: now2,
  });
  assert.equal(deleted.res.status, 200);
  assert.equal(deleted.data.deleted, true);
  const cleared = await worldCall(second, key, relogin.data, { action: "state", issuedAt: now2 });
  assert.equal(cleared.data.myProfile, null);
  assert.equal(cleared.data.myJournal.length, 0);
});

test("backup/restore round trip and deterministic seeded weather survive restart/late join", async (t) => {
  const dir = await makeWorldDir(t);
  const file = join(dir, "world.json");
  const backup = join(dir, "backup.json");
  const store = new WorldStore({
    filePath: file,
    townId: "rivet-town-test",
    deploymentProfile: "test",
    clock: () => NOW,
  });
  store.update((draft) => {
    draft.notices.push({ id: "n1", kind: "system", text: "Approved test notice", createdAt: NOW });
    return true;
  });
  store.createBackup(backup);
  store.update((draft) => {
    draft.notices.push({ id: "n2", kind: "system", text: "Later notice", createdAt: NOW + 1 });
    return true;
  });
  assert.equal(store.snapshot().notices.length, 2);
  store.restoreFrom(backup);
  assert.equal(store.snapshot().notices.length, 1);
  assert.equal(store.snapshot().notices[0].id, "n1");
  const wrongBackup = join(dir, "wrong-town.json");
  const rawBackup = JSON.parse(readFileSync(backup, "utf8"));
  rawBackup.townId = "other-town";
  writeFileSync(wrongBackup, JSON.stringify(rawBackup));
  assert.throws(() => store.restoreFrom(wrongBackup), /wrong_town_store/);

  const seed = weatherSeedForTown("rivet-town-test");
  const at = NOW + 45_000;
  const a = weatherAt(seed, at, { segmentSeconds: 120, month: 11 });
  const b = weatherAt(seed, at, { segmentSeconds: 120, month: 11 });
  assert.deepEqual(a, b);
  assert.equal(weatherAt(seed, at + 120_000, { segmentSeconds: 120, month: 11 }).segment, a.segment + 1);
  assert.equal(typeof a.type, "string");
  assert.ok(a.intensity >= 0 && a.intensity <= 1);
  assert.ok(a.wind.speed >= 0);
  let thunder = null;
  for (let offset = 0; offset < 40; offset += 1) {
    const sample = weatherAt(seed, NOW + offset * 120_000, { segmentSeconds: 120, month: 6 });
    if (sample.type === "thunder") {
      thunder = sample;
      break;
    }
  }
  assert.ok(thunder);
  assert.ok(thunder.lightning.length >= 2 && thunder.lightning.length <= 4);
  for (let i = 1; i < thunder.lightning.length; i += 1) {
    assert.ok(thunder.lightning[i] - thunder.lightning[i - 1] >= 5000);
  }
  // Same seed after a restart produces the same snapshot.
  const reopened = new WorldStore({
    filePath: file,
    townId: "rivet-town-test",
    deploymentProfile: "test",
    clock: () => NOW,
  });
  assert.equal(reopened.snapshot().weather.seed, seed);
  assert.equal(worldDigest({ a: 1, b: [2, { c: 3, d: undefined }] }), worldDigest({ b: [2, { c: 3 }], a: 1 }));
});
