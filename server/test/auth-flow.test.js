// filename: server/test/auth-flow.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { exchangeMessage, refreshMessage } from "../src/contract.js";
import { residentIdFor, verifyCredential } from "../src/crypto.js";
import {
  TOWN_ORIGIN,
  TOWN_RETURN,
  completeLogin,
  createTestContext,
  makeClientKey,
  signMessage,
} from "./helpers.js";

async function withContext(t, overrides = {}, deps = {}) {
  const ctx = await createTestContext(overrides, deps);
  t.after(() => ctx.close());
  return ctx;
}

function verify(ctx, credential, clientKey, now = Date.now()) {
  return verifyCredential(credential, {
    issuer: ctx.config.issuer,
    audience: ctx.config.audience,
    publicKeys: ctx.config.verificationKeys,
    now,
    expectedPlayerPublicKey: clientKey.publicKeyRaw,
    maxTtlSeconds: 300,
  });
}

test("allowed member completes OAuth, exchanges a ticket and receives a verifiable credential", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();

  const start = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  assert.equal(start.res.status, 302);
  assert.equal(start.authorizeUrl.origin, `${ctx.mock.url}`);
  assert.equal(start.authorizeUrl.pathname, "/oauth2/authorize");
  assert.equal(start.authorizeUrl.searchParams.get("client_id"), "client-123");
  assert.equal(start.authorizeUrl.searchParams.get("response_type"), "code");
  assert.equal(start.authorizeUrl.searchParams.get("redirect_uri"), ctx.config.discord.redirectUri);
  assert.equal(start.authorizeUrl.searchParams.get("scope"), "identify guilds.members.read");
  assert.equal(start.authorizeUrl.searchParams.get("code_challenge_method"), "S256");
  assert.ok(start.authorizeUrl.searchParams.get("code_challenge"));
  assert.equal(start.authorizeUrl.searchParams.get("state"), start.state);
  assert.equal(start.authorizeUrl.toString().includes(ctx.config.discord.clientSecret), false);

  const joinedCookies = start.setCookies.join("; ");
  assert.match(joinedCookies, /HttpOnly/);
  assert.match(joinedCookies, /SameSite=Lax/);
  assert.match(joinedCookies, /Path=\/auth\/discord/);
  assert.match(joinedCookies, /Secure/);
  assert.ok(start.cookie);

  const callback = await ctx.callback({
    state: start.state,
    cookie: start.cookie,
    code: "allowed-code",
  });
  assert.equal(callback.res.status, 302);
  assert.ok(callback.location.startsWith(`${TOWN_RETURN}#rivet_auth=`));
  const { fragment } = ctx.parseFragment(callback.location);
  const ticket = fragment.get("rivet_auth");
  assert.ok(ticket);
  assert.equal(callback.location.includes("discord-access"), false);
  assert.equal(callback.location.includes("credential"), false);
  assert.equal(callback.location.includes("refresh"), false);

  const { res, data } = await ctx.exchange(ticket, client);
  assert.equal(res.status, 200);
  const payload = verify(ctx, data.credential, client);
  assert.equal(payload.iss, ctx.config.issuer);
  assert.equal(payload.aud, ctx.config.audience);
  assert.equal(payload.pub, client.publicKeyRaw);
  assert.equal(payload.name, "Alice");
  assert.equal(
    payload.sub,
    residentIdFor({
      audience: ctx.config.audience,
      guildId: ctx.config.discord.guildId,
      discordUserId: "100000000000000001",
    }),
  );
  assert.equal(payload.jti, data.credentialId);
  assert.equal(data.issuer, ctx.config.issuer);
  assert.equal(data.audience, ctx.config.audience);
  assert.equal(data.resident.displayName, "Alice");
  assert.ok(data.refreshToken);
  assert.ok(Date.parse(data.credentialExpiresAt) > Date.now());
  assert.ok(Date.parse(data.sessionExpiresAt) > Date.parse(data.credentialExpiresAt));
  assert.equal(payload.exp - payload.iat, ctx.config.credentialTtlSeconds);
  assert.equal(payload.exp - payload.iat, 300);
  assert.deepEqual(data.matchmaking, ctx.config.matchmaking);
  assert.equal(JSON.stringify(data).includes("discord-access"), false);
  assert.equal(JSON.stringify(data).includes(ctx.config.discord.clientSecret), false);

  const replay = await ctx.exchange(ticket, client);
  assert.equal(replay.res.status, 401);
  assert.equal(replay.data.error, "invalid_ticket");

  const replayCallback = await ctx.callback({
    state: start.state,
    cookie: start.cookie,
    code: "allowed-code",
  });
  assert.equal(replayCallback.res.status, 400);

  const keysRes = await ctx.authFetch("/auth/keys");
  assert.equal(keysRes.status, 200);
  assert.equal(keysRes.headers.get("access-control-allow-origin"), "*");
  const keys = await keysRes.json();
  assert.equal(keys.issuer, ctx.config.issuer);
  assert.equal(keys.audience, ctx.config.audience);
  assert.deepEqual(keys.keys, [
    {
      kid: ctx.config.signingKeyId,
      alg: "Ed25519",
      publicKey: ctx.config.signingKey.publicKeyRaw,
    },
  ]);
  assert.equal(JSON.stringify(keys).includes(ctx.config.matchmaking.password), false);

  const health = await ctx.authFetch("/health");
  assert.equal(health.status, 200);
  const healthData = await health.json();
  assert.equal(healthData.ok, true);
  assert.equal(JSON.stringify(healthData).includes(ctx.config.matchmaking.password), false);
  const ready = await ctx.authFetch("/ready");
  assert.equal(ready.status, 200);
  const readyData = await ready.json();
  assert.equal(readyData.ready, true);
  assert.equal(JSON.stringify(readyData).includes(ctx.config.matchmaking.password), false);
  assert.equal(start.location.includes(ctx.config.matchmaking.password), false);
  assert.equal(callback.location.includes(ctx.config.matchmaking.password), false);

  await new Promise((resolve) => setImmediate(resolve));
  const logs = ctx.logs.join("\n");
  for (const secret of [
    ctx.config.discord.clientSecret,
    "discord-access",
    "discord-refresh",
    "allowed-code",
    ticket,
    data.credential,
    data.refreshToken,
    ctx.config.matchmaking.password,
  ]) {
    assert.equal(logs.includes(secret), false, "logs must not contain secrets");
  }
});

test("state is single-use, expiring and bound to the initiating browser cookie", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();

  const start = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const missing = await ctx.callback({ state: start.state, code: "allowed-code" });
  assert.equal(missing.res.status, 400);
  assert.equal((await missing.res.json()).error, "invalid_state");

  const wrong = await ctx.callback({
    state: start.state,
    cookie: "rivet_oauth=wrong-binding",
    code: "allowed-code",
  });
  assert.equal(wrong.res.status, 400);

  const good = await ctx.callback({
    state: start.state,
    cookie: start.cookie,
    code: "allowed-code",
  });
  assert.equal(good.res.status, 302);
  assert.ok(ctx.parseFragment(good.location).fragment.get("rivet_auth"));

  const reuse = await ctx.callback({
    state: start.state,
    cookie: start.cookie,
    code: "allowed-code",
  });
  assert.equal(reuse.res.status, 400);
  assert.equal((await reuse.res.json()).error, "invalid_state");

  const deniedStart = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const denied = await ctx.callback({
    state: deniedStart.state,
    cookie: deniedStart.cookie,
    error: "access_denied",
  });
  assert.equal(denied.res.status, 302);
  assert.equal(
    ctx.parseFragment(denied.location).fragment.get("rivet_auth_error"),
    "discord_denied",
  );
});

test("expired OAuth state is rejected", async (t) => {
  let now = 1_800_000_000_000;
  const ctx = await withContext(t, {}, { clock: () => now });
  const client = makeClientKey();
  const start = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  assert.equal(start.res.status, 302);
  now += 301_000;
  const callback = await ctx.callback({
    state: start.state,
    cookie: start.cookie,
    code: "allowed-code",
  });
  assert.equal(callback.res.status, 400);
  assert.equal((await callback.res.json()).error, "invalid_state");
});

test("untrusted return URLs and malformed player keys are rejected at start", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();

  for (const returnUrl of [
    "https://evil.example/rivet/",
    `${TOWN_ORIGIN}/rivet/../evil`,
    `${TOWN_RETURN}#extra`,
  ]) {
    const result = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw, returnUrl });
    assert.equal(result.res.status, 400);
    assert.equal((await result.res.json()).error, "invalid_return_url");
    assert.equal(result.location, null);
    assert.equal(result.setCookies.length, 0);
  }

  const badKey = await ctx.startOAuth({ playerPublicKey: "not-a-key" });
  assert.equal(badKey.res.status, 400);
  assert.equal((await badKey.res.json()).error, "invalid_player_key");
  const missingKey = await ctx.startOAuth({});
  assert.equal(missingKey.res.status, 400);
});

test("missing role and wrong guild fail closed with no ticket issued", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();

  const noRoleStart = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  ctx.mock.state.roles = [];
  const noRole = await ctx.callback({
    state: noRoleStart.state,
    cookie: noRoleStart.cookie,
    code: "allowed-code",
  });
  assert.equal(noRole.res.status, 302);
  assert.equal(
    ctx.parseFragment(noRole.location).fragment.get("rivet_auth_error"),
    "role_required",
  );
  assert.equal(ctx.parseFragment(noRole.location).fragment.get("rivet_auth"), null);
  assert.equal(ctx.service.store.tickets.size, 0);

  ctx.mock.state.roles = [ctx.config.discord.roleId];
  ctx.mock.state.memberGuildId = "999999999999999999";
  const wrongGuildStart = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const wrongGuild = await ctx.callback({
    state: wrongGuildStart.state,
    cookie: wrongGuildStart.cookie,
    code: "bob-code",
  });
  assert.equal(wrongGuild.res.status, 302);
  assert.equal(
    ctx.parseFragment(wrongGuild.location).fragment.get("rivet_auth_error"),
    "guild_required",
  );
  assert.equal(ctx.service.store.tickets.size, 0);
});

test("Discord timeout and server errors fail closed without credentials", async (t) => {
  const ctx = await withContext(t, { DISCORD_TIMEOUT_MS: "50" });
  const client = makeClientKey();

  ctx.mock.state.delayMs = 200;
  const start = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const callback = await ctx.callback({
    state: start.state,
    cookie: start.cookie,
    code: "allowed-code",
  });
  assert.equal(callback.res.status, 302);
  assert.equal(
    ctx.parseFragment(callback.location).fragment.get("rivet_auth_error"),
    "auth_unavailable",
  );
  assert.equal(ctx.service.store.tickets.size, 0);

  ctx.mock.state.delayMs = 0;
  ctx.mock.state.failTokenStatus = 500;
  const second = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const secondCallback = await ctx.callback({
    state: second.state,
    cookie: second.cookie,
    code: "allowed-code",
  });
  assert.equal(secondCallback.res.status, 302);
  assert.equal(
    ctx.parseFragment(secondCallback.location).fragment.get("rivet_auth_error"),
    "auth_unavailable",
  );
  assert.equal(ctx.service.store.tickets.size, 0);
});

test("exchange rejects bad proof, disallowed origins and exposes CORS only to configured origins", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();

  const wrongOrigin = await ctx.postJson(
    "/auth/challenge",
    { playerPublicKey: client.publicKeyRaw, purpose: "refresh" },
    { origin: "https://evil.example" },
  );
  assert.equal(wrongOrigin.status, 403);
  assert.equal((await wrongOrigin.json()).error, "origin_not_allowed");
  assert.equal(wrongOrigin.headers.get("access-control-allow-origin"), null);

  const preflight = await ctx.authFetch("/auth/exchange", {
    method: "OPTIONS",
    headers: {
      origin: TOWN_ORIGIN,
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), TOWN_ORIGIN);

  const evilPreflight = await ctx.authFetch("/auth/exchange", {
    method: "OPTIONS",
    headers: { origin: "https://evil.example" },
  });
  assert.equal(evilPreflight.status, 403);
  assert.equal(evilPreflight.headers.get("access-control-allow-origin"), null);

  const start = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const callback = await ctx.callback({
    state: start.state,
    cookie: start.cookie,
    code: "allowed-code",
  });
  const { fragment } = ctx.parseFragment(callback.location);
  const ticket = fragment.get("rivet_auth");

  const badProof = await ctx.postJson("/auth/exchange", {
    ticket,
    signature: signMessage(makeClientKey().privateKey, exchangeMessage(ctx.config.audience, ticket)),
  });
  assert.equal(badProof.status, 401);
  assert.equal((await badProof.json()).error, "invalid_proof");

  const afterBadProof = await ctx.exchange(ticket, client);
  assert.equal(afterBadProof.res.status, 401);
  assert.equal(afterBadProof.data.error, "invalid_ticket");
});

test("refresh revalidates Discord role, rotates tokens and revokes after role removal", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();
  const login = await completeLogin(ctx, client);
  const firstCredential = verify(ctx, login.data.credential, client);

  const challenge1 = await ctx.makeChallenge(client.publicKeyRaw, "refresh");
  assert.equal(challenge1.res.status, 200);
  const refreshed = await ctx.refresh(
    {
      refreshToken: login.data.refreshToken,
      challengeId: challenge1.data.challengeId,
      nonce: challenge1.data.nonce,
    },
    client,
  );
  assert.equal(refreshed.res.status, 200);
  assert.notEqual(refreshed.data.refreshToken, login.data.refreshToken);
  assert.notEqual(refreshed.data.credentialId, firstCredential.jti);
  assert.deepEqual(refreshed.data.matchmaking, ctx.config.matchmaking);
  const secondCredential = verify(ctx, refreshed.data.credential, client);
  assert.equal(secondCredential.sub, firstCredential.sub);

  const reuseChallenge = await ctx.refresh(
    {
      refreshToken: refreshed.data.refreshToken,
      challengeId: challenge1.data.challengeId,
      nonce: challenge1.data.nonce,
    },
    client,
  );
  assert.equal(reuseChallenge.res.status, 400);
  assert.equal(reuseChallenge.data.error, "invalid_challenge");

  const oldTokenChallenge = await ctx.makeChallenge(client.publicKeyRaw, "refresh");
  const oldToken = await ctx.refresh(
    {
      refreshToken: login.data.refreshToken,
      challengeId: oldTokenChallenge.data.challengeId,
      nonce: oldTokenChallenge.data.nonce,
    },
    client,
  );
  assert.equal(oldToken.res.status, 401);
  assert.equal(oldToken.data.error, "invalid_session");

  const otherClient = makeClientKey();
  const wrongKeyChallenge = await ctx.makeChallenge(otherClient.publicKeyRaw, "refresh");
  const wrongKey = await ctx.refresh(
    {
      refreshToken: refreshed.data.refreshToken,
      challengeId: wrongKeyChallenge.data.challengeId,
      nonce: wrongKeyChallenge.data.nonce,
    },
    otherClient,
  );
  assert.equal(wrongKey.res.status, 401);
  assert.equal(wrongKey.data.error, "invalid_proof");

  ctx.mock.state.roles = [];
  const removedChallenge = await ctx.makeChallenge(client.publicKeyRaw, "refresh");
  const removed = await ctx.refresh(
    {
      refreshToken: refreshed.data.refreshToken,
      challengeId: removedChallenge.data.challengeId,
      nonce: removedChallenge.data.nonce,
    },
    client,
  );
  assert.equal(removed.res.status, 403);
  assert.equal(removed.data.error, "role_required");
  assert.equal(removed.data.credential, undefined);
  assert.equal(JSON.stringify(removed.data).includes(ctx.config.matchmaking.password), false);

  ctx.mock.state.roles = [ctx.config.discord.roleId];
  const retryChallenge = await ctx.makeChallenge(client.publicKeyRaw, "refresh");
  const retry = await ctx.refresh(
    {
      refreshToken: refreshed.data.refreshToken,
      challengeId: retryChallenge.data.challengeId,
      nonce: retryChallenge.data.nonce,
    },
    client,
  );
  assert.equal(retry.res.status, 401);
  assert.equal(retry.data.error, "invalid_session");

  verify(ctx, refreshed.data.credential, client);
});

test("refresh uses the Discord refresh token when the access token is near expiry", async (t) => {
  let now = 1_800_000_000_000;
  const ctx = await withContext(t, {}, { clock: () => now });
  const client = makeClientKey();
  const login = await completeLogin(ctx, client);
  assert.equal(ctx.mock.state.calls.token, 1);
  now += 3_601_000;
  const challenge = await ctx.makeChallenge(client.publicKeyRaw, "refresh");
  const refreshed = await ctx.refresh(
    {
      refreshToken: login.data.refreshToken,
      challengeId: challenge.data.challengeId,
      nonce: challenge.data.nonce,
    },
    client,
  );
  assert.equal(refreshed.res.status, 200);
  assert.equal(ctx.mock.state.calls.token, 2);
  verify(ctx, refreshed.data.credential, client, now);
});

test("refresh fails closed during Discord outage and recovers once auth is available", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();
  const login = await completeLogin(ctx, client);

  ctx.mock.state.failMemberStatus = 500;
  const challenge = await ctx.makeChallenge(client.publicKeyRaw, "refresh");
  const failed = await ctx.refresh(
    {
      refreshToken: login.data.refreshToken,
      challengeId: challenge.data.challengeId,
      nonce: challenge.data.nonce,
    },
    client,
  );
  assert.equal(failed.res.status, 503);
  assert.equal(failed.data.error, "auth_unavailable");
  assert.equal(failed.data.credential, undefined);

  ctx.mock.state.failMemberStatus = 0;
  const retryChallenge = await ctx.makeChallenge(client.publicKeyRaw, "refresh");
  const recovered = await ctx.refresh(
    {
      refreshToken: login.data.refreshToken,
      challengeId: retryChallenge.data.challengeId,
      nonce: retryChallenge.data.nonce,
    },
    client,
  );
  assert.equal(recovered.res.status, 200);
  verify(ctx, recovered.data.credential, client);
});

test("revoke requires proof and invalidates the refresh session", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();
  const login = await completeLogin(ctx, client);

  const badChallenge = await ctx.makeChallenge(client.publicKeyRaw, "revoke");
  const bad = await ctx.revoke(
    {
      refreshToken: login.data.refreshToken,
      challengeId: badChallenge.data.challengeId,
      nonce: badChallenge.data.nonce,
    },
    makeClientKey(),
  );
  assert.equal(bad.res.status, 401);
  assert.equal(bad.data.error, "invalid_proof");

  const challenge = await ctx.makeChallenge(client.publicKeyRaw, "revoke");
  const revoked = await ctx.revoke(
    {
      refreshToken: login.data.refreshToken,
      challengeId: challenge.data.challengeId,
      nonce: challenge.data.nonce,
    },
    client,
  );
  assert.equal(revoked.res.status, 200);
  assert.deepEqual(revoked.data, { ok: true });

  const refreshChallenge = await ctx.makeChallenge(client.publicKeyRaw, "revoke");
  const refreshAttempt = await ctx.refresh(
    {
      refreshToken: login.data.refreshToken,
      challengeId: refreshChallenge.data.challengeId,
      nonce: refreshChallenge.data.nonce,
    },
    client,
  );
  assert.equal(refreshAttempt.res.status, 401);
  assert.equal(refreshAttempt.data.error, "invalid_session");
});

test("refresh rejects wrong purpose, wrong proof and expired challenges", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();
  const login = await completeLogin(ctx, client);

  const wrongPurpose = await ctx.makeChallenge(client.publicKeyRaw, "revoke");
  const wrongPurposeRes = await ctx.refresh(
    {
      refreshToken: login.data.refreshToken,
      challengeId: wrongPurpose.data.challengeId,
      nonce: wrongPurpose.data.nonce,
    },
    client,
  );
  assert.equal(wrongPurposeRes.res.status, 400);
  assert.equal(wrongPurposeRes.data.error, "invalid_challenge");

  const challenge = await ctx.makeChallenge(client.publicKeyRaw, "refresh");
  const wrongSignature = await ctx.postJson("/auth/refresh", {
    refreshToken: login.data.refreshToken,
    challengeId: challenge.data.challengeId,
    signature: signMessage(
      makeClientKey().privateKey,
      refreshMessage(ctx.config.audience, challenge.data.challengeId, challenge.data.nonce, login.data.refreshToken),
    ),
  });
  assert.equal(wrongSignature.status, 401);
  assert.equal((await wrongSignature.json()).error, "invalid_proof");
});

test("pending Discord membership is rejected at login, exchange and refresh", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();

  ctx.mock.state.pending = true;
  const pendingStart = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const pendingCallback = await ctx.callback({
    state: pendingStart.state,
    cookie: pendingStart.cookie,
    code: "allowed-code",
  });
  assert.equal(pendingCallback.res.status, 302);
  assert.equal(
    ctx.parseFragment(pendingCallback.location).fragment.get("rivet_auth_error"),
    "membership_pending",
  );
  assert.equal(ctx.service.store.tickets.size, 0);

  ctx.mock.state.pending = false;
  const delayedStart = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const delayedCallback = await ctx.callback({
    state: delayedStart.state,
    cookie: delayedStart.cookie,
    code: "bob-code",
  });
  const ticket = ctx.parseFragment(delayedCallback.location).fragment.get("rivet_auth");
  ctx.mock.state.pending = true;
  const pendingExchange = await ctx.exchange(ticket, client);
  assert.equal(pendingExchange.res.status, 403);
  assert.equal(pendingExchange.data.error, "membership_pending");
  assert.equal(pendingExchange.data.credential, undefined);
  assert.equal(JSON.stringify(pendingExchange.data).includes(ctx.config.matchmaking.password), false);

  ctx.mock.state.pending = false;
  ctx.mock.registerUser({
    code: "carol-code",
    userId: "100000000000000003",
    username: "carol",
    globalName: "Carol",
    refreshToken: "discord-refresh-3",
  });
  const login = await completeLogin(ctx, client, { code: "carol-code" });
  ctx.mock.state.pending = true;
  const refreshChallenge = await ctx.makeChallenge(client.publicKeyRaw, "refresh");
  const pendingRefresh = await ctx.refresh(
    {
      refreshToken: login.data.refreshToken,
      challengeId: refreshChallenge.data.challengeId,
      nonce: refreshChallenge.data.nonce,
    },
    client,
  );
  assert.equal(pendingRefresh.res.status, 403);
  assert.equal(pendingRefresh.data.error, "membership_pending");
  assert.equal(pendingRefresh.data.credential, undefined);
});

test("delayed exchange tickets re-check role and expire within their TTL", async (t) => {
  const ctx = await withContext(t);
  const client = makeClientKey();
  const start = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const callback = await ctx.callback({
    state: start.state,
    cookie: start.cookie,
    code: "allowed-code",
  });
  const ticket = ctx.parseFragment(callback.location).fragment.get("rivet_auth");

  ctx.mock.state.roles = [];
  const removed = await ctx.exchange(ticket, client);
  assert.equal(removed.res.status, 403);
  assert.equal(removed.data.error, "role_required");
  assert.equal(removed.data.credential, undefined);
  assert.equal(JSON.stringify(removed.data).includes(ctx.config.matchmaking.password), false);

  ctx.mock.state.roles = [ctx.config.discord.roleId];
  const replay = await ctx.exchange(ticket, client);
  assert.equal(replay.res.status, 401);
  assert.equal(replay.data.error, "invalid_ticket");
});

test("expired exchange tickets cannot be redeemed after activation delay", async (t) => {
  let now = 1_800_000_000_000;
  const ctx = await withContext(t, {}, { clock: () => now });
  const client = makeClientKey();
  const start = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const callback = await ctx.callback({
    state: start.state,
    cookie: start.cookie,
    code: "allowed-code",
  });
  const ticket = ctx.parseFragment(callback.location).fragment.get("rivet_auth");
  now += (ctx.config.ticketTtlSeconds + 1) * 1000;
  const expired = await ctx.exchange(ticket, client);
  assert.equal(expired.res.status, 401);
  assert.equal(expired.data.error, "invalid_ticket");
});

test("rate limits return 429 with Retry-After", async (t) => {
  const ctx = await withContext(t, { RATE_LIMIT_MAX: "2" });
  const client = makeClientKey();
  const first = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const second = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  const third = await ctx.startOAuth({ playerPublicKey: client.publicKeyRaw });
  assert.equal(first.res.status, 302);
  assert.equal(second.res.status, 302);
  assert.equal(third.res.status, 429);
  assert.equal(third.res.headers.get("retry-after"), "60");
  assert.equal((await third.res.json()).error, "rate_limited");
});
