// filename: server/test/v031-hotfix.test.js
import test from "node:test";
import assert from "node:assert/strict";
import config from "../../config.js";
import { Net } from "../../js/net.js";
import { generatePlayerKey, signPeerPop } from "../../js/discord-auth.js";
import {
  TOKEN_CLEAR_CODES,
  classifyRefusal,
  credentialExpired,
  residenceFailureReason,
} from "../../js/resident-session.js";
import {
  generateSigningKey,
  issueCredential,
  loadSigningKeyFromPem,
  residentIdFor,
} from "../src/crypto.js";
import { checkPass, claimInvite, foundTown, Ledger, makeInvite, parsePass, readInvite } from "../../js/invite.js";

const generated = generateSigningKey();
const signingKey = loadSigningKeyFromPem(generated.privateKeyPem);
const AUTH = {
  ISSUER: "https://auth.test",
  AUDIENCE: "rivet-town-test",
  ISSUER_KEY_ID: "test-key",
  ISSUER_PUBLIC_KEY: signingKey.publicKeyRaw,
};
const MATCHMAKING = {
  appId: "rivet-town-test-discord",
  roomId: "rivet-discord-town",
  password: "room-password-fixture",
};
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
          if (this.left) return data;
          this.network.deliver(this.peerId, name, data, options.target);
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
    this.log = [];
    this.joined = [];
  }

  factory(peerId) {
    return (roomConfig, roomId) => {
      const room = new FakeRoom(this, peerId, roomConfig, roomId);
      room.roomConfig = roomConfig;
      room.roomId = roomId;
      this.rooms.set(peerId, room);
      this.joined.push({ peerId, roomConfig, roomId });
      return room;
    };
  }

  deliver(from, action, data, target) {
    const targets = typeof target === "string" ? [target] : Array.isArray(target) ? target : [];
    for (const to of targets) {
      this.log.push({ from, to, action, data });
      const room = this.rooms.get(to);
      if (!room || room.left) continue;
      const entry = room.actions.get(action);
      if (!entry) continue;
      for (const handler of [...entry.handlers]) handler(data, { peerId: from });
    }
  }

  connect(a, b) {
    const roomA = this.rooms.get(a);
    const roomB = this.rooms.get(b);
    assert.ok(roomA && roomB);
    roomA.peers.add(b);
    roomB.peers.add(a);
    for (const cb of roomA.joinCb) cb({ peerId: b });
    for (const cb of roomB.joinCb) cb({ peerId: a });
  }
}

async function waitFor(check, message = "condition", timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${message}`);
}

function makeCredential({ key, name, userId, now, ttl = 300 }) {
  return issueCredential({
    signingKey,
    signingKeyId: AUTH.ISSUER_KEY_ID,
    issuer: AUTH.ISSUER,
    audience: AUTH.AUDIENCE,
    subject: residentIdFor({ audience: AUTH.AUDIENCE, guildId: GUILD, discordUserId: userId }),
    displayName: name,
    playerPublicKey: key.publicKey,
    ttlSeconds: ttl,
    now,
  });
}

async function makeResident(network, peerId, { key, credential, clock, handlers = {} }) {
  const events = { join: [], leave: [], refused: [], expired: 0, error: [] };
  const net = new Net(
    null,
    null,
    null,
    {
      join: (id, p) => events.join.push({ id, p }),
      leave: (id, p, removed, reason) => events.leave.push({ id, p, removed, reason }),
      state() {},
      say() {},
      ball() {},
      look() {},
      refused: (reason, id) => events.refused.push({ reason, id }),
      error: (error) => events.error.push(error),
      expired: () => {
        events.expired += 1;
      },
      ...handlers,
    },
    {
      mode: "discord",
      discord: {
        credential: credential.credential,
        secret: key.secret,
        publicKey: key.publicKey,
        payload: credential.payload,
        matchmaking: MATCHMAKING,
        auth: AUTH,
      },
      roomFactory: network.factory(peerId),
      clock,
    },
  );
  await net.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 });
  return { net, events };
}

async function attachRogue(network, victimId, attackerId) {
  const attackerRoom = network.factory(attackerId)(
    { appId: MATCHMAKING.appId, password: MATCHMAKING.password },
    MATCHMAKING.roomId,
  );
  const victimRoom = network.rooms.get(victimId);
  attackerRoom.peers.add(victimId);
  victimRoom.peers.add(attackerId);
  return {
    room: attackerRoom,
    action: (name) => attackerRoom.makeAction(name),
  };
}

test("session lifecycle policy separates trusted auth outcomes from peer refusals", () => {
  const payload = { exp: 1_800_000_300 };
  const now = 1_800_000_000_000;

  assert.equal(credentialExpired(payload, now), false);
  assert.equal(credentialExpired(payload, payload.exp * 1000), true);
  assert.equal(credentialExpired(null, now), true);

  assert.equal(residenceFailureReason({ code: "role_required", payload, now }), "role_required");
  assert.equal(residenceFailureReason({ code: "invalid_session", payload, now }), "invalid_session");
  assert.equal(residenceFailureReason({ code: "reauth_required", payload, now }), "reauth_required");
  assert.ok(TOKEN_CLEAR_CODES.has("role_required"));
  assert.ok(TOKEN_CLEAR_CODES.has("invalid_session"));

  // Service outages keep a still-valid residence alive; expiry still ends it.
  assert.equal(residenceFailureReason({ code: "service_offline", payload, now }), null);
  assert.equal(residenceFailureReason({ code: "auth_unavailable", payload, now }), null);
  assert.equal(
    residenceFailureReason({ code: "service_offline", payload, now: payload.exp * 1000 }),
    "credential_expired",
  );

  for (const reason of ["expired", "invalid", "wrong-town", "void", "used"]) {
    const discord = classifyRefusal(reason, "discord");
    assert.equal(discord.peerLocal, true);
    assert.equal(discord.localSession, false);
    assert.equal(discord.clearCredentials, false);
    assert.equal(discord.reason, reason);
  }
  const legacy = classifyRefusal("void", "invite");
  assert.equal(legacy.peerLocal, false);
  assert.equal(legacy.localSession, false);
  assert.match(legacy.notice, /cancelled/);
});

test("unauthenticated peer refusal is connection-local and rate-limited", async (t) => {
  const now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const key = await generatePlayerKey();
  const credential = makeCredential({ key, name: "Alice", userId: "100000000000000001", now });
  const victim = await makeResident(network, "victim", { key, credential, clock });
  t.after(() => victim.net.leave());

  const rogue = await attachRogue(network, "victim", "rogue");
  for (const reason of ["expired", "expired", "invalid", "wrong-town"]) {
    rogue.action("refuse").send(reason, { target: "victim" });
  }
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Only one rate-limited notification, no local expiry or credential change.
  assert.equal(victim.events.refused.length, 1);
  assert.equal(victim.events.refused[0].reason, "expired");
  assert.equal(victim.events.refused[0].id, "rogue");
  assert.equal(victim.events.expired, 0);
  assert.equal(victim.net.refusedBy.has("rogue"), true);
  assert.equal(victim.net.credential, undefined);
  assert.equal(victim.net.discord.credential, credential.credential);
  assert.equal(victim.net.players.size, 0);
  assert.equal(victim.net.room.left, false);
});

test("authenticated peer refusal drops only that peer and keeps valid residents", async (t) => {
  const now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const keyV = await generatePlayerKey();
  const keyG = await generatePlayerKey();
  const keyR = await generatePlayerKey();
  const credV = makeCredential({ key: keyV, name: "Alice", userId: "100000000000000001", now });
  const credG = makeCredential({ key: keyG, name: "Bob", userId: "100000000000000002", now });
  const credR = makeCredential({ key: keyR, name: "Mallory", userId: "100000000000000003", now });
  const victim = await makeResident(network, "victim", { key: keyV, credential: credV, clock });
  const good = await makeResident(network, "good", { key: keyG, credential: credG, clock });
  const rogue = await makeResident(network, "rogue", { key: keyR, credential: credR, clock });
  t.after(() => {
    victim.net.leave();
    good.net.leave();
    rogue.net.leave();
  });
  network.connect("victim", "good");
  network.connect("victim", "rogue");
  await waitFor(
    () => victim.net.players.size === 2 && good.net.players.size === 1 && rogue.net.players.size === 1,
    "three valid residents joined",
  );

  // An authenticated resident sends a forged refusal to the victim.
  rogue.net.send(rogue.net.refuse, "expired", "victim");
  rogue.net.send(rogue.net.refuse, "invalid", "victim");
  await waitFor(() => !victim.net.players.has("rogue"), "rogue dropped");
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(victim.net.players.has("good"), true);
  assert.equal(victim.net.players.size, 1);
  assert.equal(victim.net.refusedBy.has("rogue"), true);
  assert.equal(victim.events.expired, 0);
  assert.equal(victim.events.refused.length, 1);
  assert.equal(victim.events.refused[0].reason, "expired");
  assert.equal(good.events.leave.length, 0);
  assert.equal(victim.events.leave.length, 1);
  assert.equal(victim.events.leave[0].id, "rogue");
  assert.equal(victim.events.leave[0].removed, null);
  assert.equal(victim.net.discord.credential, credV.credential);

  // The good peer still talks to the victim after the malicious refusal.
  good.net.broadcast(good.net.state, [1, 2, 3]);
  await waitFor(() => victim.net.players.get("good")?.pass.name === "Bob", "good peer intact");
});

test("delayed handshake timeout refuses only that connection, not either residence", async (t) => {
  let now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const keyA = await generatePlayerKey();
  const keyB = await generatePlayerKey();
  const keyC = await generatePlayerKey();
  const credA = makeCredential({ key: keyA, name: "Alice", userId: "100000000000000001", now });
  const credB = makeCredential({ key: keyB, name: "Bob", userId: "100000000000000002", now });
  const credC = makeCredential({ key: keyC, name: "Carol", userId: "100000000000000003", now });
  const a = await makeResident(network, "peer-a", { key: keyA, credential: credA, clock });
  const b = await makeResident(network, "peer-b", { key: keyB, credential: credB, clock });
  const c = await makeResident(network, "peer-c", { key: keyC, credential: credC, clock });
  t.after(() => {
    a.net.leave();
    b.net.leave();
    c.net.leave();
  });
  network.connect("peer-a", "peer-b");
  network.connect("peer-b", "peer-c");
  await waitFor(
    () =>
      a.net.players.has("peer-b") &&
      b.net.players.has("peer-a") &&
      b.net.players.has("peer-c") &&
      c.net.players.has("peer-b"),
    "base mesh joined",
  );

  // Delay Carol's proof by dropping the challenge handler during the A-C handshake.
  const challengeHandler = c.net.room.actions.get("challenge").handlers;
  const savedHandlers = challengeHandler.splice(0);
  network.connect("peer-a", "peer-c");
  await waitFor(() => a.net.pending.has("peer-c"), "delayed handshake pending");
  now += 16_000;
  a.net.revalidatePeers(now);
  await waitFor(() => !a.net.pending.has("peer-c"), "pending timeout");
  const refusal = network.log.find(
    (m) => m.from === "peer-a" && m.to === "peer-c" && m.action === "refuse",
  );
  assert.equal(refusal?.data, "invalid");
  challengeHandler.push(...savedHandlers);

  // Carol's connection to Alice is refusal-local; neither residence expires.
  await waitFor(() => c.net.refusedBy.has("peer-a"), "Carol saw refusal");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(a.net.players.has("peer-b"), true);
  assert.equal(a.net.players.has("peer-c"), false);
  assert.equal(c.net.players.has("peer-b"), true);
  assert.equal(c.net.players.has("peer-a"), false);
  assert.equal(a.events.expired, 0);
  assert.equal(c.events.expired, 0);
  assert.equal(a.events.leave.some((e) => e.id === "peer-b"), false);
  assert.equal(c.events.leave.some((e) => e.id === "peer-b"), false);

  // A late proof after timeout cannot resurrect the timed-out handshake.
  const challenge = network.log.find(
    (m) => m.from === "peer-a" && m.to === "peer-c" && m.action === "challenge",
  );
  if (challenge) {
    const lateProof = await signPeerPop(
      keyC.secret,
      AUTH.AUDIENCE,
      credC.payload.jti,
      "peer-a",
      "peer-c",
      challenge.data.nonce,
    );
    c.net.send(c.net.proof, { signature: lateProof }, "peer-a");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(a.net.players.has("peer-c"), false);
  }
});

test("own credential expiry triggers the local expired lifecycle once", async (t) => {
  let now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const keyA = await generatePlayerKey();
  const keyB = await generatePlayerKey();
  const credA = makeCredential({
    key: keyA,
    name: "Alice",
    userId: "100000000000000001",
    now,
    ttl: 120,
  });
  const credB = makeCredential({ key: keyB, name: "Bob", userId: "100000000000000002", now });
  const a = await makeResident(network, "peer-a", { key: keyA, credential: credA, clock });
  const b = await makeResident(network, "peer-b", { key: keyB, credential: credB, clock });
  t.after(() => {
    a.net.leave();
    b.net.leave();
  });
  network.connect("peer-a", "peer-b");
  await waitFor(() => a.net.players.size === 1 && b.net.players.size === 1, "joined");

  a.net.revalidatePeers(now + 119_000);
  assert.equal(a.events.expired, 0);

  now += 120_000;
  a.net.revalidatePeers(now);
  assert.equal(a.events.expired, 1);
  a.net.revalidatePeers(now);
  assert.equal(a.events.expired, 1);
  assert.equal(b.events.expired, 0);

  // A refusal from the peer after its own expiry still cannot cause a second local expiry.
  now += 200_000;
  b.net.revalidatePeers(now);
  await waitFor(() => a.events.refused.length >= 1, "expiry refusal received");
  assert.equal(a.events.expired, 1);
});

test("legacy invite mode preserves signed-ledger refusal notifications", async (t) => {
  const network = new FakeNetwork();
  const found = await foundTown("Founder");
  const founderPass = await checkPass(found.pass, "");
  const invite = await makeInvite(found);
  const guest = await claimInvite(await readInvite(invite.code), "Guest");
  const guestPass = await checkPass(guest.pass, "");
  const eventsA = { join: [], leave: [], refused: [], expired: 0 };
  const eventsB = { join: [], leave: [], refused: [], expired: 0 };
  const handlers = (events) => ({
    join: (id, p) => events.join.push({ id, p }),
    leave: (id, p, removed, reason) => events.leave.push({ id, p, removed, reason }),
    state() {},
    say() {},
    ball() {},
    look() {},
    refused: (reason) => events.refused.push(reason),
    expired: () => {
      events.expired += 1;
    },
    error() {},
  });
  const a = new Net(found, founderPass, new Ledger(founderPass.founder), handlers(eventsA), {
    roomFactory: network.factory("legacy-a"),
  });
  const b = new Net(guest, guestPass, new Ledger(guestPass.founder), handlers(eventsB), {
    roomFactory: network.factory("legacy-b"),
  });
  t.after(() => {
    a.leave();
    b.leave();
  });
  await a.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 1 });
  await b.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 2 });
  network.connect("legacy-a", "legacy-b");
  await waitFor(() => a.players.size === 1 && b.players.size === 1, "legacy joined");

  const rogue = await attachRogue(network, "legacy-a", "rogue");
  rogue.action("refuse").send("void", { target: "legacy-a" });
  await waitFor(() => eventsA.refused.length === 1, "legacy refusal notice");
  assert.deepEqual(eventsA.refused, ["void"]);
  assert.equal(a.players.has("legacy-b"), true);
  assert.equal(eventsA.expired, 0);
  assert.equal(founderPass.founder, a.players.get("legacy-b").pass.founder);
});

test("both modes are exercised from explicit fixtures while live config stays untouched", async (t) => {
  const liveBefore = JSON.stringify(config.DISCORD_AUTH);
  const network = new FakeNetwork();
  const now = 1_800_000_000_000;
  const key = await generatePlayerKey();
  const credential = makeCredential({ key, name: "Alice", userId: "100000000000000001", now });
  const discord = await makeResident(network, "discord-peer", {
    key,
    credential,
    clock: () => now,
  });
  t.after(() => discord.net.leave());

  const found = await foundTown("Founder");
  const pass = parsePass(found.pass);
  const legacy = new Net(
    found,
    pass,
    new Ledger(pass.founder),
    {
      join() {},
      leave() {},
      state() {},
      say() {},
      ball() {},
      look() {},
      refused() {},
      error() {},
    },
    { roomFactory: network.factory("legacy-peer") },
  );
  await legacy.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 });
  t.after(() => legacy.leave());

  const discordRoom = network.joined.find((r) => r.peerId === "discord-peer");
  const legacyRoom = network.joined.find((r) => r.peerId === "legacy-peer");
  assert.equal(discordRoom.roomId, MATCHMAKING.roomId);
  assert.equal(legacyRoom.roomId, "town-" + pass.founder.slice(0, 20));
  assert.equal(JSON.stringify(config.DISCORD_AUTH), liveBefore);
});
