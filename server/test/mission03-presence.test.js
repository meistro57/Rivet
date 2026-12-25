// filename: server/test/mission03-presence.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  generatePlayerKey,
  exchangeTicket,
  listPresence,
  presenceDisconnectMessage as browserDisconnectMessage,
  presenceHeartbeatMessage as browserHeartbeatMessage,
  presenceListMessage as browserListMessage,
  sendPresenceDisconnect,
  sendPresenceHeartbeat,
  startUrl,
} from "../../js/discord-auth.js";
import {
  presenceDisconnectMessage,
  presenceHeartbeatMessage,
  presenceListMessage,
} from "../src/contract.js";
import { PresenceRegistry } from "../src/presence.js";
import {
  TOWN_RETURN,
  completeLogin,
  createTestContext,
  makeClientKey,
  signMessage,
} from "./helpers.js";
import {
  disconnectPresence,
  heartbeatPresence,
  listPresenceDetail,
} from "./mission03-helpers.js";

async function withContext(env = {}, deps = {}) {
  const ctx = await createTestContext(env, deps);
  return ctx;
}

function browserAuth(ctx) {
  return {
    AUTH_BASE_URL: ctx.authServer.url,
    ISSUER: ctx.config.issuer,
    AUDIENCE: ctx.config.audience,
    ISSUER_KEY_ID: ctx.config.signingKeyId,
    ISSUER_PUBLIC_KEY: ctx.config.signingKey.publicKeyRaw,
    RETURN_URL: TOWN_RETURN,
  };
}

function setCookies(res) {
  return typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : [res.headers.get("set-cookie")].filter(Boolean);
}

async function browserLogin(ctx, auth, client, code = "allowed-code") {
  const startRes = await fetch(startUrl(auth, client.publicKey, auth.RETURN_URL), {
    redirect: "manual",
  });
  assert.equal(startRes.status, 302);
  const location = startRes.headers.get("location");
  const cookie = setCookies(startRes)
    .map((value) => value.split(";")[0])
    .find((value) => value.startsWith("rivet_oauth="));
  const cb = await ctx.callback({
    state: new URL(location).searchParams.get("state"),
    cookie,
    code,
  });
  assert.equal(cb.res.status, 302);
  const ticket = ctx.parseFragment(cb.location).fragment.get("rivet_auth");
  return exchangeTicket({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    ticket,
  });
}

test("browser presence contract messages match the server contract", () => {
  assert.equal(
    browserHeartbeatMessage("town", "jti", "presence-id-1", 12345),
    presenceHeartbeatMessage("town", "jti", "presence-id-1", 12345),
  );
  assert.equal(
    browserDisconnectMessage("town", "jti", "presence-id-1", 12345),
    presenceDisconnectMessage("town", "jti", "presence-id-1", 12345),
  );
  assert.equal(
    browserListMessage("town", "jti", 12345),
    presenceListMessage("town", "jti", 12345),
  );
});

test("presence registry tracks unique residents across tabs and refuses agent access", () => {
  let now = 1_800_000_000_000;
  const registry = new PresenceRegistry({ ttlMs: 45_000, clock: () => now });
  const base = {
    residentId: "resident-alice",
    displayName: "Alice",
    credentialId: "cred-1",
    credentialExpiresAt: now + 300_000,
    presenceId: "tab-1-abcdefgh",
    issuedAt: now,
  };
  registry.heartbeat(base);
  registry.heartbeat({ ...base, presenceId: "tab-2-abcdefgh", issuedAt: now + 1 });
  assert.equal(registry.list().length, 1);
  assert.equal(registry.list()[0].connections, 2);
  assert.equal(registry.summary().connections, 2);
  assert.throws(
    () => registry.heartbeat({ ...base, issuedAt: now }),
    (error) => error.code === "invalid_presence_proof",
  );
  assert.throws(
    () =>
      registry.heartbeat({
        ...base,
        residentId: "agent-choir",
        kind: "agent",
        source: "choir",
        capabilities: ["look", "walk"],
        issuedAt: now + 2,
      }),
    (error) => error.code === "agent_access_disabled",
  );
  assert.throws(
    () => registry.heartbeat({ ...base, source: "agent", issuedAt: now + 3 }),
    (error) => error.code === "invalid_presence_source",
  );

  now += 46_000;
  assert.deepEqual(registry.list(), []);
  assert.equal(registry.summary().count, 0);

  const agentRegistry = new PresenceRegistry({
    ttlMs: 45_000,
    clock: () => now,
    allowAgents: true,
  });
  const agent = agentRegistry.heartbeat({
    residentId: "agent-choir",
    displayName: "Choir One",
    credentialId: "agent-cred",
    credentialExpiresAt: now + 300_000,
    presenceId: "agent-tab-123456",
    issuedAt: now + 1000,
    kind: "agent",
    source: "choir",
    label: "AI resident",
    capabilities: ["look", "walk"],
  });
  assert.equal(agent.resident.kind, "agent");
  assert.equal(agent.resident.source, "choir");
  assert.equal(agent.resident.label, "AI resident");
  assert.deepEqual(agent.resident.capabilities, ["look", "walk"]);
  assert.equal(agentRegistry.disconnectResident("agent-choir"), true);
  assert.equal(agentRegistry.summary().count, 0);
});

test("presence lifecycle is authenticated, multi-tab aware, expiring and cleaned up", async (t) => {
  let now = 1_800_000_000_000;
  const ctx = await withContext(
    { PRESENCE_TTL_SECONDS: "30", RATE_LIMIT_MAX: "1000" },
    { clock: () => now },
  );
  t.after(() => ctx.close());

  const empty = await (await ctx.authFetch("/presence")).json();
  assert.equal(empty.ok, true);
  assert.equal(empty.count, 0);
  assert.equal("residents" in empty, false);
  assert.equal("connections" in empty, false);
  assert.equal("lastSeenAt" in empty, false);
  assert.equal("expiresAt" in empty, false);

  const aliceKey = makeClientKey();
  const bobKey = makeClientKey();
  const alice = await completeLogin(ctx, aliceKey, { code: "allowed-code" });
  const bob = await completeLogin(ctx, bobKey, { code: "bob-code" });

  const first = await heartbeatPresence(ctx, aliceKey, alice.data, "alice-tab-1-abcdef", now);
  assert.equal(first.res.status, 200);
  assert.equal(first.data.ok, true);
  assert.equal(first.data.resident.displayName, "Alice");
  assert.equal(first.data.expiresAt, new Date(now + 30_000).toISOString());

  const replay = await heartbeatPresence(ctx, aliceKey, alice.data, "alice-tab-1-abcdef", now);
  assert.equal(replay.res.status, 401);
  assert.equal(replay.data.error, "invalid_presence_proof");

  const secondTab = await heartbeatPresence(
    ctx,
    aliceKey,
    alice.data,
    "alice-tab-2-abcdef",
    now + 1,
  );
  assert.equal(secondTab.res.status, 200);
  const bobHeartbeat = await heartbeatPresence(
    ctx,
    bobKey,
    bob.data,
    "bob-tab-1-abcdef",
    now + 2,
  );
  assert.equal(bobHeartbeat.res.status, 200);

  const live = await (await ctx.authFetch("/presence")).json();
  assert.equal(live.count, 2);
  assert.equal("residents" in live, false);
  assert.equal("connections" in live, false);
  const publicSerialized = JSON.stringify(live);
  for (const privateValue of [
    "Alice",
    "Bob",
    alice.data.resident.id,
    bob.data.resident.id,
    "lastSeenAt",
    "expiresAt",
    "100000000000000001",
    alice.data.credential,
    ctx.config.matchmaking.password,
  ]) {
    assert.equal(publicSerialized.includes(privateValue), false);
  }

  const detail = await listPresenceDetail(ctx, aliceKey, alice.data, now + 3);
  assert.equal(detail.res.status, 200);
  assert.equal(detail.data.connections, 3);
  assert.deepEqual(
    detail.data.residents.map((resident) => resident.displayName),
    ["Alice", "Bob"],
  );
  assert.equal(
    detail.data.residents.find((resident) => resident.id === alice.data.resident.id).connections,
    2,
  );
  const detailedSerialized = JSON.stringify(detail.data);
  assert.equal(detailedSerialized.includes("100000000000000001"), false);
  assert.equal(detailedSerialized.includes(alice.data.credential), false);
  assert.equal(detailedSerialized.includes(ctx.config.matchmaking.password), false);

  const disconnected = await disconnectPresence(
    ctx,
    aliceKey,
    alice.data,
    "alice-tab-1-abcdef",
    now + 4,
  );
  assert.equal(disconnected.res.status, 200);
  assert.equal(disconnected.data.disconnected, true);
  const afterDisconnect = await listPresenceDetail(ctx, aliceKey, alice.data, now + 5);
  assert.equal(afterDisconnect.res.status, 200);
  assert.equal(afterDisconnect.data.count, 2);
  assert.equal(afterDisconnect.data.connections, 2);
  assert.equal(
    afterDisconnect.data.residents.find(
      (resident) => resident.id === alice.data.resident.id,
    ).connections,
    1,
  );

  now += 31_000;
  const expired = await (await ctx.authFetch("/presence")).json();
  assert.equal(expired.count, 0);
  assert.equal("residents" in expired, false);
  const expiredDetail = await listPresenceDetail(ctx, aliceKey, alice.data, now);
  assert.equal(expiredDetail.res.status, 200);
  assert.equal(expiredDetail.data.count, 0);
  assert.deepEqual(expiredDetail.data.residents, []);

  now += 301_000;
  const dead = await heartbeatPresence(
    ctx,
    aliceKey,
    alice.data,
    "alice-tab-3-abcdef",
    now,
  );
  assert.equal(dead.res.status, 401);
  assert.equal(dead.data.error, "credential_expired");
});

test("presence rejects spoofed identities, bad proofs and wrong disconnect purposes", async (t) => {
  let now = 1_800_000_000_000;
  const ctx = await withContext(
    { PRESENCE_TTL_SECONDS: "30", RATE_LIMIT_MAX: "1000" },
    { clock: () => now },
  );
  t.after(() => ctx.close());
  const aliceKey = makeClientKey();
  const otherKey = makeClientKey();
  const alice = await completeLogin(ctx, aliceKey, { code: "allowed-code" });

  const presenceId = "alice-tab-abcdef";
  const signature = signMessage(
    aliceKey.privateKey,
    presenceHeartbeatMessage(ctx.config.audience, alice.data.credentialId, presenceId, now),
  );
  const spoof = await ctx.postJson("/presence/heartbeat", {
    credential: alice.data.credential,
    presenceId,
    issuedAt: now,
    signature,
    residentId: "attacker-chosen",
    displayName: "Mallory",
    kind: "agent",
    discordUserId: "100000000000000001",
  });
  assert.equal(spoof.status, 200);
  const publicListed = await (await ctx.authFetch("/presence")).json();
  assert.equal(publicListed.count, 1);
  assert.equal(JSON.stringify(publicListed).includes("Mallory"), false);
  assert.equal(JSON.stringify(publicListed).includes("Alice"), false);
  const listed = await listPresenceDetail(ctx, aliceKey, alice.data, now + 1);
  assert.equal(listed.res.status, 200);
  assert.equal(listed.data.residents[0].id, alice.data.resident.id);
  assert.equal(listed.data.residents[0].displayName, "Alice");
  assert.equal(listed.data.residents[0].kind, "human");
  assert.equal(JSON.stringify(listed.data).includes("Mallory"), false);

  const badSignature = await ctx.postJson("/presence/heartbeat", {
    credential: alice.data.credential,
    presenceId: "alice-tab-2-abcdef",
    issuedAt: now + 1,
    signature: signMessage(
      otherKey.privateKey,
      presenceHeartbeatMessage(
        ctx.config.audience,
        alice.data.credentialId,
        "alice-tab-2-abcdef",
        now + 1,
      ),
    ),
  });
  assert.equal(badSignature.status, 401);
  assert.equal((await badSignature.json()).error, "invalid_proof");

  const stale = await ctx.postJson("/presence/heartbeat", {
    credential: alice.data.credential,
    presenceId: "alice-tab-3-abcdef",
    issuedAt: now - 121_000,
    signature: signMessage(
      aliceKey.privateKey,
      presenceHeartbeatMessage(
        ctx.config.audience,
        alice.data.credentialId,
        "alice-tab-3-abcdef",
        now - 121_000,
      ),
    ),
  });
  assert.equal(stale.status, 401);
  assert.equal((await stale.json()).error, "invalid_proof");

  const wrongPurpose = await ctx.postJson("/presence/heartbeat", {
    credential: alice.data.credential,
    presenceId: "alice-tab-4-abcdef",
    issuedAt: now + 2,
    signature: signMessage(
      aliceKey.privateKey,
      presenceDisconnectMessage(
        ctx.config.audience,
        alice.data.credentialId,
        "alice-tab-4-abcdef",
        now + 2,
      ),
    ),
  });
  assert.equal(wrongPurpose.status, 401);
  assert.equal((await wrongPurpose.json()).error, "invalid_proof");
});

test("browser presence helpers send signed heartbeats and disconnects through the auth service", async (t) => {
  const ctx = await withContext({ PRESENCE_TTL_SECONDS: "30", RATE_LIMIT_MAX: "1000" });
  t.after(() => ctx.close());
  const auth = browserAuth(ctx);
  const client = await generatePlayerKey();
  const session = await browserLogin(ctx, auth, client);
  const presenceId = "browser-tab-abcdef";

  const heartbeat = await sendPresenceHeartbeat({
    auth,
    secret: client.secret,
    credential: session.credential,
    credentialId: session.payload.jti,
    presenceId,
  });
  assert.equal(heartbeat.ok, true);
  assert.equal(heartbeat.resident.displayName, "Alice");

  const live = await (await ctx.authFetch("/presence")).json();
  assert.equal(live.count, 1);
  assert.equal("residents" in live, false);
  assert.equal(JSON.stringify(live).includes("Alice"), false);

  const detail = await listPresence({
    auth,
    secret: client.secret,
    credential: session.credential,
    credentialId: session.payload.jti,
  });
  assert.equal(detail.count, 1);
  assert.equal(detail.residents[0].displayName, "Alice");
  assert.equal(detail.residents[0].connections, 1);

  const disconnected = await sendPresenceDisconnect({
    auth,
    secret: client.secret,
    credential: session.credential,
    credentialId: session.payload.jti,
    presenceId,
  });
  assert.equal(disconnected.ok, true);
  assert.equal(disconnected.disconnected, true);
  const offline = await (await ctx.authFetch("/presence")).json();
  assert.equal(offline.count, 0);
  assert.equal("residents" in offline, false);
});

test("unauthorized and revoked clients cannot read detailed resident presence", async (t) => {
  let now = 1_800_000_000_000;
  const ctx = await withContext(
    { PRESENCE_TTL_SECONDS: "300", RATE_LIMIT_MAX: "1000" },
    { clock: () => now },
  );
  t.after(() => ctx.close());
  const aliceKey = makeClientKey();
  const bobKey = makeClientKey();
  const otherKey = makeClientKey();
  const alice = await completeLogin(ctx, aliceKey, { code: "allowed-code" });
  const bob = await completeLogin(ctx, bobKey, { code: "bob-code" });
  await heartbeatPresence(ctx, aliceKey, alice.data, "alice-tab-abcdef", now);

  const allowed = await listPresenceDetail(ctx, aliceKey, alice.data, now + 1);
  assert.equal(allowed.res.status, 200);
  assert.equal(allowed.data.residents[0].displayName, "Alice");

  const anonymous = await ctx.postJson("/presence/list", {});
  assert.equal(anonymous.status, 400);
  assert.equal((await anonymous.json()).error, "invalid_credential");

  const badSignature = await ctx.postJson("/presence/list", {
    credential: alice.data.credential,
    issuedAt: now + 2,
    signature: "not-a-signature",
  });
  assert.equal(badSignature.status, 401);
  const badSignatureBody = await badSignature.json();
  assert.equal(badSignatureBody.error, "invalid_proof");
  assert.equal(JSON.stringify(badSignatureBody).includes("Alice"), false);

  const wrongKey = await ctx.postJson("/presence/list", {
    credential: alice.data.credential,
    issuedAt: now + 2,
    signature: signMessage(
      otherKey.privateKey,
      presenceListMessage(ctx.config.audience, alice.data.credentialId, now + 2),
    ),
  });
  assert.equal(wrongKey.status, 401);
  assert.equal((await wrongKey.json()).error, "invalid_proof");

  const wrongPurpose = await ctx.postJson("/presence/list", {
    credential: alice.data.credential,
    issuedAt: now + 2,
    signature: signMessage(
      aliceKey.privateKey,
      presenceHeartbeatMessage(
        ctx.config.audience,
        alice.data.credentialId,
        "alice-tab-abcdef",
        now + 2,
      ),
    ),
  });
  assert.equal(wrongPurpose.status, 401);
  assert.equal((await wrongPurpose.json()).error, "invalid_proof");

  const refreshChallenge = await ctx.makeChallenge(bobKey.publicKeyRaw, "refresh");
  const refreshed = await ctx.refresh(
    {
      refreshToken: bob.data.refreshToken,
      challengeId: refreshChallenge.data.challengeId,
      nonce: refreshChallenge.data.nonce,
    },
    bobKey,
  );
  assert.equal(refreshed.res.status, 200);
  const staleCredential = await listPresenceDetail(ctx, bobKey, bob.data, now + 3);
  assert.equal(staleCredential.res.status, 401);
  assert.equal(staleCredential.data.error, "invalid_session");
  const currentCredential = await listPresenceDetail(
    ctx,
    bobKey,
    { credential: refreshed.data.credential, credentialId: refreshed.data.credentialId },
    now + 4,
  );
  assert.equal(currentCredential.res.status, 200);

  const revokeChallenge = await ctx.makeChallenge(aliceKey.publicKeyRaw, "revoke");
  const revoked = await ctx.revoke(
    {
      refreshToken: alice.data.refreshToken,
      challengeId: revokeChallenge.data.challengeId,
      nonce: revokeChallenge.data.nonce,
    },
    aliceKey,
  );
  assert.equal(revoked.res.status, 200);
  const afterRevoke = await listPresenceDetail(ctx, aliceKey, alice.data, now + 5);
  assert.equal(afterRevoke.res.status, 401);
  assert.equal(afterRevoke.data.error, "invalid_session");
  assert.equal(JSON.stringify(afterRevoke.data).includes("Alice"), false);

  const publicView = await (await ctx.authFetch("/presence")).json();
  assert.equal(publicView.ok, true);
  assert.equal("residents" in publicView, false);
  assert.equal(JSON.stringify(publicView).includes("Alice"), false);

  let expiredNow = 1_800_000_000_000;
  const expiredCtx = await withContext(
    { PRESENCE_TTL_SECONDS: "300", RATE_LIMIT_MAX: "1000" },
    { clock: () => expiredNow },
  );
  t.after(() => expiredCtx.close());
  const expiredKey = makeClientKey();
  const expired = await completeLogin(expiredCtx, expiredKey, { code: "allowed-code" });
  await heartbeatPresence(
    expiredCtx,
    expiredKey,
    expired.data,
    "expired-tab-abcdef",
    expiredNow,
  );
  expiredNow += 301_000;
  const expiredRead = await listPresenceDetail(
    expiredCtx,
    expiredKey,
    expired.data,
    expiredNow,
  );
  assert.equal(expiredRead.res.status, 401);
  assert.equal(expiredRead.data.error, "credential_expired");
  assert.equal(JSON.stringify(expiredRead.data).includes("Alice"), false);
});

test("replayed heartbeats after disconnect and stale disconnect proofs are rejected", async (t) => {
  let now = 1_800_000_000_000;
  const ctx = await withContext(
    { PRESENCE_TTL_SECONDS: "120", RATE_LIMIT_MAX: "1000" },
    { clock: () => now },
  );
  t.after(() => ctx.close());
  const key = makeClientKey();
  const login = await completeLogin(ctx, key);
  const presenceId = "replay-tab-abcdef";

  const first = await heartbeatPresence(ctx, key, login.data, presenceId, now);
  assert.equal(first.res.status, 200);
  const disconnect = await disconnectPresence(ctx, key, login.data, presenceId, now + 1);
  assert.equal(disconnect.res.status, 200);
  assert.equal(disconnect.data.disconnected, true);

  const replayedAfterDisconnect = await heartbeatPresence(
    ctx,
    key,
    login.data,
    presenceId,
    now,
  );
  assert.equal(replayedAfterDisconnect.res.status, 401);
  assert.equal(replayedAfterDisconnect.data.error, "invalid_presence_proof");
  assert.equal((await (await ctx.authFetch("/presence")).json()).count, 0);

  const reconnect = await heartbeatPresence(ctx, key, login.data, presenceId, now + 2);
  assert.equal(reconnect.res.status, 200);
  assert.equal((await (await ctx.authFetch("/presence")).json()).count, 1);

  const staleDisconnect = await disconnectPresence(
    ctx,
    key,
    login.data,
    presenceId,
    now + 1,
  );
  assert.equal(staleDisconnect.res.status, 401);
  assert.equal(staleDisconnect.data.error, "invalid_presence_proof");
  assert.equal((await (await ctx.authFetch("/presence")).json()).count, 1);

  const validDisconnect = await disconnectPresence(
    ctx,
    key,
    login.data,
    presenceId,
    now + 3,
  );
  assert.equal(validDisconnect.res.status, 200);
  assert.equal(validDisconnect.data.disconnected, true);

  const replayOldDisconnect = await disconnectPresence(
    ctx,
    key,
    login.data,
    presenceId,
    now + 1,
  );
  assert.equal(replayOldDisconnect.res.status, 401);
  assert.equal(replayOldDisconnect.data.error, "invalid_presence_proof");

  const replayNewerHeartbeat = await heartbeatPresence(
    ctx,
    key,
    login.data,
    presenceId,
    now + 2,
  );
  assert.equal(replayNewerHeartbeat.res.status, 401);
  assert.equal(replayNewerHeartbeat.data.error, "invalid_presence_proof");
  assert.equal((await (await ctx.authFetch("/presence")).json()).count, 0);
});
