// filename: server/test/v041-presence-integration.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { Net } from "../../js/net.js";
import { PresenceController } from "../../js/presence.js";
import { attachResidentKey } from "../../js/resident-session.js";
import {
  listPresence,
  sendPresenceDisconnect,
  sendPresenceHeartbeat,
} from "../../js/discord-auth.js";
import { createTestContext, completeLogin, makeClientKey } from "./helpers.js";
import {
  commandInteraction,
  interactionContent,
  listPresenceDetail,
  heartbeatPresence,
} from "./mission03-helpers.js";

const GUILD = "111111111111111111";

class FakeRoom {
  constructor(network, peerId, roomConfig, roomId) {
    this.network = network;
    this.peerId = peerId;
    this.roomConfig = roomConfig;
    this.roomId = roomId;
    this.actions = new Map();
    this.peers = new Set();
    this.joinCb = [];
    this.leaveCb = [];
    this.errorCb = [];
    this.left = false;
  }
  getSelf() {
    return Promise.resolve({ peerId: this.peerId });
  }
  makeAction(name) {
    let entry = this.actions.get(name);
    if (!entry) {
      entry = {
        name,
        handlers: [],
        send: async (data, options = {}) => {
          if (!this.left) this.network.deliver(this.peerId, name, data, options.target);
          return data;
        },
        onMessage: (handler) => entry.handlers.push(handler),
      };
      this.actions.set(name, entry);
    }
    return entry;
  }
  onPeerJoin(cb) {
    this.joinCb.push(cb);
  }
  onPeerLeave(cb) {
    this.leaveCb.push(cb);
  }
  onError(cb) {
    this.errorCb.push(cb);
  }
  getPeers() {
    return Object.fromEntries([...this.peers].map((id) => [id, { peerId: id }]));
  }
  leave() {
    if (this.left) return Promise.resolve();
    this.left = true;
    for (const other of [...this.peers]) {
      const room = this.network.rooms.get(other);
      if (!room) continue;
      room.peers.delete(this.peerId);
      for (const cb of room.leaveCb) cb({ peerId: this.peerId });
    }
    this.peers.clear();
    return Promise.resolve();
  }
}

class FakeNetwork {
  constructor() {
    this.rooms = new Map();
  }
  factory(peerId) {
    return (roomConfig, roomId) => {
      const room = new FakeRoom(this, peerId, roomConfig, roomId);
      this.rooms.set(peerId, room);
      return room;
    };
  }
  deliver(from, action, data, target) {
    const targets = typeof target === "string" ? [target] : Array.isArray(target) ? target : [];
    for (const to of targets) {
      const room = this.rooms.get(to);
      if (!room || room.left) continue;
      const entry = room.actions.get(action);
      if (!entry) continue;
      for (const handler of [...entry.handlers]) handler(data, { peerId: from });
    }
  }
  connect(a, b) {
    const ra = this.rooms.get(a);
    const rb = this.rooms.get(b);
    assert.ok(ra && rb);
    ra.peers.add(b);
    rb.peers.add(a);
    for (const cb of ra.joinCb) cb({ peerId: b });
    for (const cb of rb.joinCb) cb({ peerId: a });
  }
}

async function waitFor(check, message = "condition", timeoutMs = 2000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${message}`);
}

function browserAuth(ctx) {
  return {
    AUTH_BASE_URL: ctx.authServer.url,
    ISSUER: ctx.config.issuer,
    AUDIENCE: ctx.config.audience,
    ISSUER_KEY_ID: ctx.config.signingKeyId,
    ISSUER_PUBLIC_KEY: ctx.config.signingKey.publicKeyRaw,
    RETURN_URL: "https://town.rivet.test/rivet/",
  };
}

function browserKeys(key) {
  const jwk = key.privateKey.export({ format: "jwk" });
  return { secret: jwk.d, publicKey: key.publicKeyRaw };
}

function payloadFor(data, key) {
  return {
    jti: data.credentialId,
    exp: Math.floor(Date.parse(data.credentialExpiresAt) / 1000),
    iat: Math.floor((Date.parse(data.credentialExpiresAt) - 300_000) / 1000),
    sub: data.resident.id,
    name: data.resident.displayName,
    pub: key.publicKeyRaw,
  };
}

function browserSession(data, key, { keys = true } = {}) {
  const session = {
    credential: data.credential,
    payload: payloadFor(data, key),
    refreshToken: data.refreshToken,
    resident: data.resident,
    matchmaking: data.matchmaking,
    expiresAt: Date.parse(data.credentialExpiresAt),
  };
  return keys ? attachResidentKey(session, browserKeys(key)) : session;
}

async function makeContext(t, { ttl = "30", now = 1_800_000_000_000 } = {}) {
  const clock = { now };
  const ctx = await createTestContext(
    {
      PRESENCE_TTL_SECONDS: ttl,
      RATE_LIMIT_MAX: "1000",
      DISCORD_PUBLIC_KEY: "ab".repeat(32),
    },
    { clock: () => clock.now },
  );
  t.after(() => ctx.close());
  return { ctx, clock };
}

async function whoText(ctx) {
  const result = await ctx.service.bot.handleInteraction(
    commandInteraction({
      guildId: ctx.config.discord.guildId,
      roleId: ctx.config.discord.roleId,
      userId: "400000000000000004",
      username: "staff",
      globalName: "Staff",
      subcommand: "who",
    }),
  );
  return interactionContent(result);
}

function netFor(ctx, network, peerId, name, key, session, clock) {
  return new Net(
    null,
    null,
    null,
    {
      join() {},
      leave() {},
      state() {},
      say() {},
      ball() {},
      look() {},
      refused() {},
      error() {},
      expired() {},
    },
    {
      mode: "discord",
      discord: {
        credential: session.credential,
        secret: session.secret,
        publicKey: session.publicKey,
        payload: session.payload,
        matchmaking: session.matchmaking,
        auth: browserAuth(ctx),
      },
      roomFactory: network.factory(peerId),
      clock: () => clock.now,
    },
  );
}

function controllerFor(ctx, presenceId, getSession, clock, overrides = {}) {
  return new PresenceController({
    presenceId,
    getSession,
    getAuth: () => browserAuth(ctx),
    now: () => clock.now,
    ...overrides,
  });
}

test("two authenticated residents reproduce refreshed-session presence loss and recover with remembered keys", async (t) => {
  const { ctx, clock } = await makeContext(t);
  const aliceKey = makeClientKey();
  const bobKey = makeClientKey();
  const alice = await completeLogin(ctx, aliceKey, { code: "allowed-code" });
  const bob = await completeLogin(ctx, bobKey, { code: "bob-code" });
  assert.equal(alice.res.status, 200);

  const aliceSession = { current: browserSession(alice.data, aliceKey) };
  const bobSession = { current: browserSession(bob.data, bobKey) };
  const alicePresence = controllerFor(ctx, "alice-tab-abcdef", () => aliceSession.current, clock);
  const bobPresence = controllerFor(ctx, "bob-tab-abcdef", () => bobSession.current, clock);
  t.after(async () => {
    await alicePresence.stop();
    await bobPresence.stop();
  });

  // Independently authenticated peers connect in the game mesh.
  const network = new FakeNetwork();
  const aliceNet = netFor(ctx, network, "peer-alice", "Alice", aliceKey, aliceSession.current, clock);
  const bobNet = netFor(ctx, network, "peer-bob", "Bob", bobKey, bobSession.current, clock);
  t.after(() => {
    aliceNet.leave();
    bobNet.leave();
  });
  await Promise.all([
    aliceNet.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 }),
    bobNet.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 }),
  ]);
  network.connect("peer-alice", "peer-bob");
  await waitFor(() => aliceNet.players.size === 1 && bobNet.players.size === 1, "peer mesh");

  await Promise.all([alicePresence.start(), bobPresence.start()]);
  await waitFor(
    () =>
      alicePresence.snapshot().status === "confirmed" &&
      bobPresence.snapshot().status === "confirmed",
    "both presence confirmed",
  );
  assert.equal(ctx.service.presence.summary().count, 2);
  assert.match(await whoText(ctx), /In town now \(2 residents\)/);
  assert.match(await whoText(ctx), /Alice/);
  assert.match(await whoText(ctx), /Bob/);

  // Server refresh responses intentionally do not contain the browser's private key.
  const challenge = await ctx.makeChallenge(aliceKey.publicKeyRaw, "refresh");
  const refreshed = await ctx.refresh(
    {
      refreshToken: alice.data.refreshToken,
      challengeId: challenge.data.challengeId,
      nonce: challenge.data.nonce,
    },
    aliceKey,
  );
  assert.equal(refreshed.res.status, 200);
  assert.equal("secret" in refreshed.data, false);

  // Reproduce the v0.4.0 bug: startDiscordRenewal replaced discordSession with
  // the refresh response (or a session without the browser key material).
  const brokenOld = browserSession(refreshed.data, aliceKey, { keys: false });
  assert.equal(brokenOld.secret, undefined);
  const refreshedWithKeys = attachResidentKey(brokenOld, browserKeys(aliceKey));
  assert.equal(refreshedWithKeys.secret, browserKeys(aliceKey).secret);

  aliceSession.current = brokenOld;
  await alicePresence.wake();
  await waitFor(() => alicePresence.snapshot().status === "retrying", "broken heartbeat");
  assert.equal(alicePresence.snapshot().errorCategory, "key");

  // The dead session cannot refresh presence; TTL drops Alice while peers remain.
  clock.now += 31_000;
  await bobPresence.wake();
  await waitFor(() => bobPresence.snapshot().status === "confirmed", "bob kept alive");
  await alicePresence.wake();
  assert.equal(ctx.service.presence.summary().count, 1);
  assert.equal(aliceNet.players.has("peer-bob"), true);
  assert.equal(bobNet.players.has("peer-alice"), true);
  const missingWho = await whoText(ctx);
  assert.match(missingWho, /In town now \(1 resident\)/);
  assert.match(missingWho, /Bob/);
  assert.equal(missingWho.includes("Alice"), false);

  // Restoring the key material on the refreshed session recovers presence and /rivet who.
  aliceSession.current = refreshedWithKeys;
  await alicePresence.wake();
  await waitFor(() => alicePresence.snapshot().status === "confirmed", "alice recovered");
  assert.equal(ctx.service.presence.summary().count, 2);
  const recoveredWho = await whoText(ctx);
  assert.match(recoveredWho, /In town now \(2 residents\)/);
  assert.match(recoveredWho, /Alice/);
  assert.match(recoveredWho, /Bob/);

  const detail = await listPresenceDetail(
    ctx,
    aliceKey,
    { credential: refreshed.data.credential, credentialId: refreshed.data.credentialId },
    clock.now + 1,
  );
  assert.equal(detail.res.status, 200);
  assert.deepEqual(detail.data.residents.map((resident) => resident.displayName).sort(), [
    "Alice",
    "Bob",
  ]);
});

test("an outdated client can be peer-connected without being registered in presence or /rivet who", async (t) => {
  const { ctx, clock } = await makeContext(t);
  const aliceKey = makeClientKey();
  const bobKey = makeClientKey();
  const alice = await completeLogin(ctx, aliceKey, { code: "allowed-code" });
  const bob = await completeLogin(ctx, bobKey, { code: "bob-code" });
  const aliceSession = { current: browserSession(alice.data, aliceKey) };
  const bobSession = { current: browserSession(bob.data, bobKey) };

  const network = new FakeNetwork();
  const aliceNet = netFor(ctx, network, "peer-alice", "Alice", aliceKey, aliceSession.current, clock);
  const bobNet = netFor(ctx, network, "peer-bob", "Bob", bobKey, bobSession.current, clock);
  const alicePresence = controllerFor(ctx, "alice-tab-abcdef", () => aliceSession.current, clock);
  t.after(async () => {
    await alicePresence.stop();
    aliceNet.leave();
    bobNet.leave();
  });
  await Promise.all([
    aliceNet.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 }),
    bobNet.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 }),
  ]);
  network.connect("peer-alice", "peer-bob");
  await waitFor(() => aliceNet.players.size === 1 && bobNet.players.size === 1, "peer mesh");

  // Only Alice runs the current heartbeat implementation; Bob represents an
  // older cached client (or any client whose heartbeats are absent).
  await alicePresence.start();
  await waitFor(() => alicePresence.snapshot().status === "confirmed", "alice confirmed");
  assert.equal(aliceNet.players.size, 1);
  assert.equal(bobNet.players.size, 1);
  assert.equal(ctx.service.presence.summary().count, 1);
  assert.deepEqual(ctx.service.presence.list().map((resident) => resident.displayName), ["Alice"]);

  const publicView = await (await ctx.authFetch("/presence")).json();
  assert.equal(publicView.count, 1);
  assert.equal(JSON.stringify(publicView).includes("Alice"), false);
  assert.equal(JSON.stringify(publicView).includes("Bob"), false);
  const who = await whoText(ctx);
  assert.match(who, /In town now \(1 resident\)/);
  assert.match(who, /Alice/);
  assert.equal(who.includes("Bob"), false);

  const detail = await listPresenceDetail(ctx, aliceKey, alice.data, clock.now + 1);
  assert.equal(detail.data.count, 1);
  assert.equal(detail.data.residents[0].displayName, "Alice");
});

test("multi-tab presence, background throttling recovery and stale tab disconnect stay consistent", async (t) => {
  const { ctx, clock } = await makeContext(t);
  const key = makeClientKey();
  const login = await completeLogin(ctx, key);
  const session = { current: browserSession(login.data, key) };
  const timers = [];
  const scheduler = {
    setTimer(fn, ms) {
      const entry = { fn, ms, cleared: false, at: clock.now + ms };
      timers.push(entry);
      return entry;
    },
    clearTimer(entry) {
      entry.cleared = true;
    },
  };
  const tab1 = controllerFor(ctx, "alice-tab-111111", () => session.current, clock, scheduler);
  const tab2 = controllerFor(ctx, "alice-tab-222222", () => session.current, clock, scheduler);
  t.after(async () => {
    await tab1.stop();
    await tab2.stop();
  });

  await Promise.all([tab1.start(), tab2.start()]);
  await waitFor(
    () => tab1.snapshot().status === "confirmed" && tab2.snapshot().status === "confirmed",
    "two tabs confirmed",
  );
  assert.equal(ctx.service.presence.summary().count, 1);
  assert.equal(ctx.service.presence.summary().connections, 2);
  const multiTabWho = await whoText(ctx);
  assert.match(multiTabWho, /Alice — 2 tabs/);

  await tab1.stop();
  assert.equal(ctx.service.presence.summary().connections, 1);
  assert.equal(tab2.snapshot().status, "confirmed");

  // Simulate a throttled background tab: no timer callback runs and TTL lapses.
  clock.now += 31_000;
  assert.equal(ctx.service.presence.summary().count, 0);
  assert.equal(tab2.snapshot().status, "confirmed"); // not yet visibile to the background tab
  await tab2.wake(); // visibilitychange/online recovery
  await waitFor(() => tab2.snapshot().status === "confirmed", "background recovery");
  assert.equal(ctx.service.presence.summary().count, 1);
  assert.equal(ctx.service.presence.summary().connections, 1);
  assert.match(await whoText(ctx), /Alice/);

  // A stale disconnect proof from an old issuedAt cannot remove the recovered connection.
  const oldIssuedAt = clock.now - 10_000;
  const stale = await sendPresenceDisconnect({
    auth: browserAuth(ctx),
    secret: session.current.secret,
    credential: session.current.credential,
    credentialId: session.current.payload.jti,
    presenceId: "alice-tab-222222",
    now: oldIssuedAt,
  }).catch((error) => error);
  assert.equal(stale.code, "invalid_presence_proof");
  assert.equal(ctx.service.presence.summary().count, 1);
});

test("rotated or revoked credentials cannot re-register presence and TTL clears old records", async (t) => {
  const { ctx, clock } = await makeContext(t, { ttl: "30" });
  const key = makeClientKey();
  const login = await completeLogin(ctx, key);
  const oldPresenceId = "alice-old-tab-abcdef";
  const first = await heartbeatPresence(ctx, key, login.data, oldPresenceId, clock.now);
  assert.equal(first.res.status, 200);
  assert.equal(ctx.service.presence.summary().connections, 1);

  const challenge = await ctx.makeChallenge(key.publicKeyRaw, "refresh");
  const refreshed = await ctx.refresh(
    {
      refreshToken: login.data.refreshToken,
      challengeId: challenge.data.challengeId,
      nonce: challenge.data.nonce,
    },
    key,
  );
  assert.equal(refreshed.res.status, 200);

  const newLogin = { credential: refreshed.data.credential, credentialId: refreshed.data.credentialId };
  const rotatedOut = await heartbeatPresence(
    ctx,
    key,
    login.data,
    "alice-new-tab-abcdef",
    clock.now + 1,
  );
  assert.equal(rotatedOut.res.status, 401);
  assert.equal(rotatedOut.data.error, "invalid_session");
  assert.equal(ctx.service.presence.summary().connections, 1, "old credential did not add a connection");

  const rotatedSame = await heartbeatPresence(
    ctx,
    key,
    login.data,
    oldPresenceId,
    clock.now + 2,
  );
  assert.equal(rotatedSame.res.status, 401);
  assert.equal(rotatedSame.data.error, "invalid_session");

  clock.now += 31_000;
  assert.equal(ctx.service.presence.summary().count, 0);

  const renewed = await heartbeatPresence(ctx, key, newLogin, oldPresenceId, clock.now + 1);
  assert.equal(renewed.res.status, 200);
  assert.equal(ctx.service.presence.summary().connections, 1);

  const revokeChallenge = await ctx.makeChallenge(key.publicKeyRaw, "revoke");
  const revoked = await ctx.revoke(
    {
      refreshToken: refreshed.data.refreshToken,
      challengeId: revokeChallenge.data.challengeId,
      nonce: revokeChallenge.data.nonce,
    },
    key,
  );
  assert.equal(revoked.res.status, 200);

  const afterRevoke = await heartbeatPresence(
    ctx,
    key,
    newLogin,
    "alice-revoked-tab-abcdef",
    clock.now + 2,
  );
  assert.equal(afterRevoke.res.status, 401);
  assert.equal(afterRevoke.data.error, "invalid_session");
  assert.equal(ctx.service.presence.summary().connections, 1);

  clock.now += 31_000;
  assert.equal(ctx.service.presence.summary().count, 0);
  const stillRevoked = await heartbeatPresence(
    ctx,
    key,
    newLogin,
    "alice-revoked-tab-abcdef",
    clock.now + 1,
  );
  assert.equal(stillRevoked.res.status, 401);
  assert.equal(stillRevoked.data.error, "invalid_session");
  assert.equal(ctx.service.presence.summary().count, 0);
});

test("browser presence helpers can list authenticated details while public presence stays count-only", async (t) => {
  const { ctx, clock } = await makeContext(t);
  const key = makeClientKey();
  const login = await completeLogin(ctx, key);
  const session = browserSession(login.data, key);
  const auth = browserAuth(ctx);
  const heartbeat = await sendPresenceHeartbeat({
    auth,
    secret: session.secret,
    credential: session.credential,
    credentialId: session.payload.jti,
    presenceId: "detail-tab-abcdef",
    now: clock.now,
  });
  assert.equal(heartbeat.ok, true);
  assert.equal(heartbeat.ttlSeconds, 30);
  const detail = await listPresence({
    auth,
    secret: session.secret,
    credential: session.credential,
    credentialId: session.payload.jti,
    now: clock.now + 1,
  });
  assert.equal(detail.count, 1);
  assert.equal(detail.residents[0].displayName, "Alice");
  const publicView = await (await ctx.authFetch("/presence")).json();
  assert.equal(publicView.count, 1);
  assert.equal("residents" in publicView, false);
  assert.equal(JSON.stringify(publicView).includes("Alice"), false);
});
