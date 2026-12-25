// filename: server/test/mission02-auth.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  AuthClientError,
  checkService,
  describeAuthError,
  exchangeTicket,
  exchangeMessage,
  generatePlayerKey,
  parseAuthHash,
  peerPopMessage,
  refreshMessage,
  refreshSession,
  revokeMessage,
  revokeSession,
  startUrl,
  validateDiscordConfig,
  verifyCredential,
} from "../../js/discord-auth.js";
import {
  exchangeMessage as serverExchangeMessage,
  peerPopMessage as serverPeerPopMessage,
  refreshMessage as serverRefreshMessage,
  revokeMessage as serverRevokeMessage,
} from "../src/contract.js";
import { issueCredential } from "../src/crypto.js";
import {
  TOWN_RETURN,
  completeLogin,
  createTestContext,
  makeClientKey,
} from "./helpers.js";

async function withContext(t) {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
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

async function browserStart(ctx, auth, client) {
  const url = startUrl(auth, client.publicKey, auth.RETURN_URL);
  const res = await fetch(url, { redirect: "manual" });
  assert.equal(res.status, 302);
  const location = res.headers.get("location");
  const cookie = setCookies(res)
    .map((value) => value.split(";")[0])
    .find((value) => value.startsWith("rivet_oauth="));
  return { url, res, location, state: new URL(location).searchParams.get("state"), cookie };
}

async function browserCallback(ctx, start, code) {
  const cb = await ctx.callback({ state: start.state, cookie: start.cookie, code });
  assert.equal(cb.res.status, 302);
  return { ...cb, fragment: ctx.parseFragment(cb.location).fragment };
}

test("browser contract messages match the Mission 01 server contract", () => {
  assert.equal(exchangeMessage("town", "ticket"), serverExchangeMessage("town", "ticket"));
  assert.equal(
    refreshMessage("town", "cid", "nonce", "refresh"),
    serverRefreshMessage("town", "cid", "nonce", "refresh"),
  );
  assert.equal(
    revokeMessage("town", "cid", "nonce", "refresh"),
    serverRevokeMessage("town", "cid", "nonce", "refresh"),
  );
  assert.equal(
    peerPopMessage("town", "jti", "verifier", "prover", "nonce"),
    serverPeerPopMessage("town", "jti", "verifier", "prover", "nonce"),
  );
});

test("Discord config validation and fragment parsing fail closed", () => {
  const valid = {
    AUTH_BASE_URL: "https://auth.example",
    ISSUER: "https://auth.example",
    AUDIENCE: "town",
    ISSUER_KEY_ID: "key-1",
    ISSUER_PUBLIC_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  };
  assert.equal(validateDiscordConfig(valid), null);
  assert.match(validateDiscordConfig({ ...valid, AUTH_BASE_URL: "http://auth.example" }), /must use https/);
  assert.equal(validateDiscordConfig({ ...valid, AUTH_BASE_URL: "http://127.0.0.1:8787" }), null);
  assert.match(validateDiscordConfig({ ...valid, ISSUER_PUBLIC_KEY: "short" }), /issuer key is not valid/);
  assert.ok(validateDiscordConfig({ ...valid, ISSUER_PUBLIC_KEY: "" }));

  assert.deepEqual(parseAuthHash("#rivet_auth=ticket123"), { ticket: "ticket123" });
  assert.deepEqual(parseAuthHash("#rivet_auth_error=role_required"), { error: "role_required" });
  assert.equal(parseAuthHash("#invite=legacy"), null);
  assert.equal(parseAuthHash("#pass=legacy"), null);
  assert.equal(parseAuthHash(""), null);
  assert.match(describeAuthError("role_required"), /Rivet role/);
  assert.match(describeAuthError("membership_pending"), /pending/);
  assert.match(describeAuthError("service_offline"), /Can't reach/);
  assert.match(describeAuthError("invite_disabled"), /Discord sign-in/);
});

test("browser login exchanges a ticket, verifies the credential and receives room material", async (t) => {
  const ctx = await withContext(t);
  const auth = browserAuth(ctx);
  const client = await generatePlayerKey();
  const start = await browserStart(ctx, auth, client);
  assert.equal(new URL(start.url).searchParams.get("player_pub"), client.publicKey);
  assert.equal(new URL(start.url).searchParams.get("return"), TOWN_RETURN);
  const cb = await browserCallback(ctx, start, "allowed-code");
  const ticket = cb.fragment.get("rivet_auth");
  assert.ok(ticket);

  const session = await exchangeTicket({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    ticket,
  });
  const payload = await verifyCredential(session.credential, {
    issuer: auth.ISSUER,
    audience: auth.AUDIENCE,
    keyId: auth.ISSUER_KEY_ID,
    publicKey: auth.ISSUER_PUBLIC_KEY,
    expectedPlayerPublicKey: client.publicKey,
  });
  assert.deepEqual(payload, session.payload);
  assert.equal(session.resident.displayName, "Alice");
  assert.equal(session.resident.id, payload.sub);
  assert.equal(payload.pub, client.publicKey);
  assert.equal(session.matchmaking.appId, ctx.config.matchmaking.appId);
  assert.equal(session.matchmaking.roomId, ctx.config.matchmaking.roomId);
  assert.equal(session.matchmaking.password, ctx.config.matchmaking.password);
  assert.ok(session.refreshToken);
  assert.equal(JSON.stringify(payload).includes("100000000000000001"), false);
  assert.equal(JSON.stringify(payload).includes("discord-access"), false);
  assert.equal(JSON.stringify(session).includes("discord-access"), false);

  const replay = await exchangeTicket({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    ticket,
  }).catch((error) => error);
  assert.ok(replay instanceof AuthClientError);
  assert.equal(replay.code, "invalid_ticket");
});

test("browser refresh rotates tokens, rejects replay and handles role removal", async (t) => {
  const ctx = await withContext(t);
  const auth = browserAuth(ctx);
  const client = await generatePlayerKey();
  const start = await browserStart(ctx, auth, client);
  const first = await exchangeTicket({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    ticket: (await browserCallback(ctx, start, "allowed-code")).fragment.get("rivet_auth"),
  });
  const refreshed = await refreshSession({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    refreshToken: first.refreshToken,
  });
  assert.notEqual(refreshed.refreshToken, first.refreshToken);
  assert.notEqual(refreshed.payload.jti, first.payload.jti);
  assert.equal(refreshed.matchmaking.password, ctx.config.matchmaking.password);

  const oldReplay = await refreshSession({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    refreshToken: first.refreshToken,
  }).catch((error) => error);
  assert.ok(oldReplay instanceof AuthClientError);
  assert.equal(oldReplay.code, "invalid_session");

  ctx.mock.state.roles = [];
  const removed = await refreshSession({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    refreshToken: refreshed.refreshToken,
  }).catch((error) => error);
  assert.ok(removed instanceof AuthClientError);
  assert.equal(removed.code, "role_required");

  ctx.mock.state.roles = [ctx.config.discord.roleId];
  const afterRemoval = await refreshSession({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    refreshToken: refreshed.refreshToken,
  }).catch((error) => error);
  assert.ok(afterRemoval instanceof AuthClientError);
  assert.equal(afterRemoval.code, "invalid_session");
});

test("browser auth rejects forged, wrong-town, expired and key-mismatched credentials", async (t) => {
  const ctx = await withContext(t);
  const auth = browserAuth(ctx);
  const client = await generatePlayerKey();
  const other = await generatePlayerKey();
  const now = Date.now();
  const base = {
    issuer: auth.ISSUER,
    audience: auth.AUDIENCE,
    keyId: auth.ISSUER_KEY_ID,
    publicKey: auth.ISSUER_PUBLIC_KEY,
    expectedPlayerPublicKey: client.publicKey,
    now,
  };
  const issuedFor = (overrides = {}) =>
    issueCredential({
      signingKey: ctx.config.signingKey,
      signingKeyId: auth.ISSUER_KEY_ID,
      issuer: auth.ISSUER,
      audience: auth.AUDIENCE,
      subject: "resident-x",
      displayName: "Alice",
      playerPublicKey: client.publicKey,
      ttlSeconds: 300,
      now,
      ...overrides,
    });
  const good = issuedFor();
  await verifyCredential(good.credential, base);

  const [prefix, payloadPart, sigPart] = good.credential.split(".");
  const tamperedPayload = JSON.parse(Buffer.from(payloadPart, "base64url").toString());
  tamperedPayload.name = "Mallory";
  const tampered = `${prefix}.${Buffer.from(JSON.stringify(tamperedPayload)).toString("base64url")}.${sigPart}`;
  const badSig = `${prefix}.${payloadPart}.${Buffer.alloc(64, 1).toString("base64url")}`;

  const cases = [
    [tampered, base, "bad_signature"],
    [badSig, base, "bad_signature"],
    [good.credential, { ...base, audience: "other-town" }, "wrong_audience"],
    [good.credential, { ...base, issuer: "https://other.example" }, "wrong_issuer"],
    [good.credential, { ...base, keyId: "other-key" }, "unknown_key"],
    [good.credential, { ...base, expectedPlayerPublicKey: other.publicKey }, "player_key_mismatch"],
    [good.credential, { ...base, now: now + 300_000 }, "credential_expired"],
    [good.credential, { ...base, publicKey: ctx.config.verificationKeys.get("other"), keyId: auth.ISSUER_KEY_ID }, "bad_signature"],
    [issuedFor({ audience: "other-town" }).credential, base, "wrong_audience"],
    [issuedFor({ ttlSeconds: 301 }).credential, base, "credential_too_long_lived"],
  ];
  for (const [credential, options, code] of cases) {
    const error = await verifyCredential(credential, options).catch((x) => x);
    assert.ok(error instanceof AuthClientError, `${code} should fail`);
    assert.equal(error.code, code);
  }

  // Wrong browser key cannot complete the exchange proof.
  const start = await browserStart(ctx, auth, client);
  const ticket = (await browserCallback(ctx, start, "allowed-code")).fragment.get("rivet_auth");
  const wrongKey = await exchangeTicket({
    auth,
    secret: other.secret,
    publicKey: other.publicKey,
    ticket,
  }).catch((error) => error);
  assert.ok(wrongKey instanceof AuthClientError);
  assert.equal(wrongKey.code, "invalid_proof");
});

test("browser auth reports pending membership, offline service and revoked sessions", async (t) => {
  const ctx = await withContext(t);
  const auth = browserAuth(ctx);
  const client = await generatePlayerKey();

  ctx.mock.state.pending = true;
  const pendingStart = await browserStart(ctx, auth, client);
  const pendingCb = await browserCallback(ctx, pendingStart, "allowed-code");
  assert.equal(pendingCb.fragment.get("rivet_auth_error"), "membership_pending");
  ctx.mock.state.pending = false;

  const unreachable = { ...auth, AUTH_BASE_URL: "http://127.0.0.1:1" };
  const offline = await checkService({ auth: unreachable, timeoutMs: 150 }).catch((error) => error);
  assert.ok(offline instanceof AuthClientError);
  assert.equal(offline.code, "service_offline");
  const exchangeOffline = await exchangeTicket({
    auth: unreachable,
    secret: client.secret,
    publicKey: client.publicKey,
    ticket: "ticket",
    timeoutMs: 150,
  }).catch((error) => error);
  assert.equal(exchangeOffline.code, "service_offline");

  const liveStart = await browserStart(ctx, auth, client);
  const login = await exchangeTicket({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    ticket: (await browserCallback(ctx, liveStart, "bob-code")).fragment.get("rivet_auth"),
  });
  ctx.mock.state.failMemberStatus = 500;
  const outage = await refreshSession({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    refreshToken: login.refreshToken,
  }).catch((error) => error);
  assert.ok(outage instanceof AuthClientError);
  assert.equal(outage.code, "auth_unavailable");
  ctx.mock.state.failMemberStatus = 0;

  await revokeSession({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    refreshToken: login.refreshToken,
  });
  const revoked = await refreshSession({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    refreshToken: login.refreshToken,
  }).catch((error) => error);
  assert.ok(revoked instanceof AuthClientError);
  assert.equal(revoked.code, "invalid_session");
});

test("browser auth rejects tampered exchange responses before accepting a session", async (t) => {
  const ctx = await withContext(t);
  const auth = browserAuth(ctx);
  const client = await generatePlayerKey();
  const wrongTown = issueCredential({
    signingKey: ctx.config.signingKey,
    signingKeyId: auth.ISSUER_KEY_ID,
    issuer: auth.ISSUER,
    audience: "wrong-town",
    subject: "resident-x",
    displayName: "Alice",
    playerPublicKey: client.publicKey,
    ttlSeconds: 300,
    now: Date.now(),
  });
  const fakeFetch = async () =>
    new Response(
      JSON.stringify({
        credential: wrongTown.credential,
        credentialId: wrongTown.credentialId,
        refreshToken: "refresh-token-with-enough-entropy-123456",
        resident: { id: "resident-x", displayName: "Alice" },
        matchmaking: { appId: "a", roomId: "r", password: "p" },
        issuer: auth.ISSUER,
        audience: auth.AUDIENCE,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  const error = await exchangeTicket({
    auth,
    secret: client.secret,
    publicKey: client.publicKey,
    ticket: "ticket",
    fetchImpl: fakeFetch,
  }).catch((x) => x);
  assert.ok(error instanceof AuthClientError);
  assert.equal(error.code, "bad_response");

  // Existing helper keeps login working for the server-side integration suite.
  const serverClient = makeClientKey();
  const login = await completeLogin(ctx, serverClient);
  assert.ok(login.data.credential);
});
