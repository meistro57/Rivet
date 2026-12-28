// filename: server/test/mission02-net.test.js
import test from "node:test";
import assert from "node:assert/strict";
import config from "../../config.js";
import { Net } from "../../js/net.js";
import {
  generatePlayerKey,
  peerPopMessage,
  signPeerPop,
  verifyPlayerProof,
} from "../../js/discord-auth.js";
import {
  generateSigningKey,
  issueCredential,
  loadSigningKeyFromPem,
  residentIdFor,
} from "../src/crypto.js";
import {
  checkPass,
  claimInvite,
  foundTown,
  Ledger,
  makeInvite,
  parsePass,
  readInvite,
} from "../../js/invite.js";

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
  password: "test-matchmaking-room-password-0123456789abcdef",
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
    const targets =
      typeof target === "string" ? [target] : Array.isArray(target) ? target : [];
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

function makeCredential({ key, name, userId, now, ttl = 300, audience = AUTH.AUDIENCE }) {
  return issueCredential({
    signingKey,
    signingKeyId: AUTH.ISSUER_KEY_ID,
    issuer: AUTH.ISSUER,
    audience,
    subject: residentIdFor({
      audience,
      guildId: GUILD,
      discordUserId: userId,
    }),
    displayName: name,
    playerPublicKey: key.publicKey,
    ttlSeconds: ttl,
    now,
  });
}

function makeAgentCredential({
  key,
  agentId = "grommet",
  name = "Grommet",
  now,
  ttl = 300,
  capabilities = ["look", "self", "map", "walk_to", "stop", "wave"],
}) {
  return issueCredential({
    signingKey,
    signingKeyId: AUTH.ISSUER_KEY_ID,
    issuer: AUTH.ISSUER,
    audience: AUTH.AUDIENCE,
    subject: `agent:${agentId}`,
    displayName: name,
    playerPublicKey: key.publicKey,
    ttlSeconds: ttl,
    now,
    kind: "agent",
    agentId,
    capabilities,
  });
}

async function makeResident(
  network,
  peerId,
  { key, credential, profile, clock, handlers = {}, onJoin = null },
) {
  const events = {
    join: [],
    leave: [],
    state: [],
    say: [],
    ball: [],
    score: [],
    look: [],
    refused: [],
    error: [],
    expired: 0,
  };
  let net;
  net = new Net(
    null,
    null,
    null,
    {
      join(id, p) {
        events.join.push({ id, p });
        onJoin?.(net, id, p);
      },
      leave(id, p, removed, reason) {
        events.leave.push({ id, p, removed, reason });
      },
      state: (id, data) => events.state.push({ id, data }),
      say: (id, text) => events.say.push({ id, text }),
      ball: (id, data) => events.ball.push({ id, data }),
      score: (id, data) => events.score.push({ id, data }),
      look: (id, p) => events.look.push({ id, p }),
      refused: (reason) => events.refused.push(reason),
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
  await net.start(profile);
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
    deliverJoinToVictim() {
      for (const cb of victimRoom.joinCb) cb({ peerId: attackerId });
    },
  };
}

test("two independent valid residents connect, prove possession and exchange gated traffic", async (t) => {
  let now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const keyA = await generatePlayerKey();
  const keyB = await generatePlayerKey();
  const credA = makeCredential({ key: keyA, name: "Alice", userId: "100000000000000001", now });
  const credB = makeCredential({ key: keyB, name: "Bob", userId: "100000000000000002", now });
  const a = await makeResident(network, "peer-a", {
    key: keyA,
    credential: credA,
    profile: { look: { coat: 1, skin: 2, hat: 0 }, rivets: 4 },
    clock,
    onJoin(net, id) {
      net.send(net.state, [9, 8, 7], id);
    },
  });
  const b = await makeResident(network, "peer-b", {
    key: keyB,
    credential: credB,
    profile: { look: { coat: 2, skin: 1, hat: 1 }, rivets: 7 },
    clock,
    onJoin(net, id) {
      net.send(net.state, [7, 8, 9], id);
    },
  });
  t.after(() => {
    a.net.leave();
    b.net.leave();
  });

  network.connect("peer-a", "peer-b");
  await waitFor(
    () => a.events.join.length === 1 && b.events.join.length === 1,
    "mutual authenticated joins",
  );
  await waitFor(
    () => a.events.state.length === 1 && b.events.state.length === 1,
    "queued initial state after auth",
  );

  const onA = a.net.players.get("peer-b");
  const onB = b.net.players.get("peer-a");
  assert.equal(onA.pass.name, "Bob");
  assert.equal(onB.pass.name, "Alice");
  assert.equal(onA.residentId, credB.payload.sub);
  assert.equal(onB.residentId, credA.payload.sub);
  assert.equal(onA.rivets, 7);
  assert.equal(onB.rivets, 4);

  const authLogs = network.log;
  const hellos = authLogs.filter((m) => m.action === "hello");
  assert.ok(hellos.length >= 2);
  for (const hello of hellos) {
    assert.deepEqual(Object.keys(hello.data), ["credential"]);
    assert.equal(JSON.stringify(hello.data).includes("look"), false);
    assert.equal(JSON.stringify(hello.data).includes("rivets"), false);
  }
  assert.ok(hellos.every((m) => typeof m.data.credential === "string"));
  assert.ok(authLogs.some((m) => m.action === "challenge"));
  assert.ok(authLogs.some((m) => m.action === "proof"));
  assert.ok(authLogs.some((m) => m.action === "ready"));
  authLogs.forEach((message, index) => {
    if (!["state", "say", "ball", "score", "look"].includes(message.action)) return;
    const readyIndex = authLogs.findIndex(
      (m) => m.from === message.from && m.action === "ready",
    );
    assert.ok(readyIndex >= 0 && readyIndex < index, "gameplay traffic follows authentication");
  });

  a.net.send(a.net.state, [1, 2, 3], "peer-b");
  a.net.broadcast(a.net.say, "hello town");
  a.net.send(a.net.score, { rev: 1 }, "peer-b");
  await waitFor(
    () => b.events.state.length === 2 && b.events.say.length === 1 && b.events.score.length === 1,
    "gated traffic",
  );
  assert.deepEqual(b.events.state[1].data, [1, 2, 3]);
  assert.equal(b.events.say[0].text, "hello town");
  assert.deepEqual(b.events.score[0].data, { rev: 1 });
  a.net.updateProfile({ look: { coat: 3, skin: 0, hat: 2 }, rivets: 9 });
  await waitFor(() => b.events.look.some((e) => e.p.rivets === 9), "profile update");
});

test("three residents all authenticate with each other and broadcast safely", async (t) => {
  const now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const residents = [];
  for (const [peerId, name, userId] of [
    ["peer-a", "Alice", "100000000000000001"],
    ["peer-b", "Bob", "100000000000000002"],
    ["peer-c", "Carol", "100000000000000003"],
  ]) {
    const key = await generatePlayerKey();
    const credential = makeCredential({ key, name, userId, now });
    const resident = await makeResident(network, peerId, {
      key,
      credential,
      profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 1 },
      clock,
    });
    residents.push({ peerId, ...resident });
    t.after(() => resident.net.leave());
  }
  network.connect("peer-a", "peer-b");
  network.connect("peer-b", "peer-c");
  network.connect("peer-a", "peer-c");
  await waitFor(() => residents.every((r) => r.net.players.size === 2), "three-way mesh");
  assert.deepEqual(
    [...residents[0].net.players.values()].map((p) => p.pass.name).sort(),
    ["Bob", "Carol"],
  );
  residents[2].net.broadcast(residents[2].net.say, "from Carol");
  await waitFor(
    () =>
      residents[0].events.say.some((e) => e.text === "from Carol") &&
      residents[1].events.say.some((e) => e.text === "from Carol"),
    "broadcast delivery",
  );
});

test("no gameplay data is handled or sent before authentication completes", async (t) => {
  const now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const key = await generatePlayerKey();
  const credential = makeCredential({ key, name: "Alice", userId: "100000000000000001", now });
  const victim = await makeResident(network, "victim", {
    key,
    credential,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 5 },
    clock,
  });
  t.after(() => victim.net.leave());
  const rogue = await attachRogue(network, "victim", "rogue");
  rogue.action("state").send([1, 2, 3], { target: "victim" });
  rogue.action("say").send("pre-auth chat", { target: "victim" });
  rogue.action("ball").send([1, 2, 3, 4, 5, 6, 7], { target: "victim" });
  rogue.action("score").send({ rev: 1 }, { target: "victim" });
  rogue.action("look").send({ look: { coat: 1, skin: 1, hat: 1 }, rivets: 28 }, { target: "victim" });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(victim.net.players.size, 0);
  assert.equal(victim.events.join.length, 0);
  assert.equal(victim.events.state.length, 0);
  assert.equal(victim.events.say.length, 0);
  assert.equal(victim.events.ball.length, 0);
  assert.equal(victim.events.score.length, 0);
  assert.equal(victim.events.look.length, 0);

  // A valid credential without its proof gets a challenge only; no profile/state is sent.
  victim.net.send(victim.net.hello, { credential: credential.credential }, "rogue");
  rogue.action("hello").send({ credential: credential.credential }, { target: "victim" });
  await waitFor(
    () => network.log.some((m) => m.to === "rogue" && m.action === "challenge"),
    "challenge sent",
  );
  const toRogue = network.log.filter((m) => m.to === "rogue");
  assert.equal(
    toRogue.some((m) => ["ready", "state", "say", "ball", "score", "look"].includes(m.action)),
    false,
  );
  assert.equal(
    network.log.some(
      (m) => m.to === "rogue" && m.data && typeof m.data === "object" && "profile" in m.data,
    ),
    false,
  );
  assert.equal(victim.net.players.size, 0);
  assert.equal(victim.net.pending.has("rogue"), true);
});

test("forged, expired, wrong-town and key-mismatched credentials are rejected", async (t) => {
  const now = 1_800_000_000_000;
  const clock = () => now;
  const key = await generatePlayerKey();
  const otherKey = await generatePlayerKey();
  const good = makeCredential({ key, name: "Alice", userId: "100000000000000001", now });

  const newVictim = async (peerId = "victim") => {
    const network = new FakeNetwork();
    const victim = await makeResident(network, peerId, {
      key,
      credential: good,
      profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 },
      clock,
    });
    t.after(() => victim.net.leave());
    return { network, victim };
  };

  {
    const { network, victim } = await newVictim();
    const rogue = await attachRogue(network, "victim", "rogue");
    rogue.action("hello").send({ credential: `${good.credential.slice(0, -4)}AAAA` }, { target: "victim" });
    await waitFor(
      () => network.log.some((m) => m.from === "victim" && m.action === "refuse" && m.data === "invalid"),
      "forged refusal",
    );
    assert.equal(victim.net.players.size, 0);
  }

  {
    const { network, victim } = await newVictim();
    const expired = makeCredential({ key, name: "Alice", userId: "100000000000000001", now: now - 400_000 });
    const rogue = await attachRogue(network, "victim", "rogue");
    rogue.action("hello").send({ credential: expired.credential }, { target: "victim" });
    await waitFor(
      () => network.log.some((m) => m.from === "victim" && m.action === "refuse" && m.data === "expired"),
      "expired refusal",
    );
    assert.equal(victim.net.players.size, 0);
  }

  {
    const network = new FakeNetwork();
    const victim = await makeResident(network, "victim", {
      key,
      credential: good,
      profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 },
      clock,
    });
    const wrongTownKey = await generatePlayerKey();
    const wrongTown = makeCredential({
      key: wrongTownKey,
      name: "Eve",
      userId: "100000000000000009",
      now,
      audience: "other-town",
    });
    const rogueKey = wrongTownKey;
    const rogueNet = new Net(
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
      },
      {
        mode: "discord",
        discord: {
          credential: wrongTown.credential,
          secret: rogueKey.secret,
          publicKey: rogueKey.publicKey,
          payload: wrongTown.payload,
          matchmaking: MATCHMAKING,
          auth: { ...AUTH, AUDIENCE: "other-town" },
        },
        roomFactory: network.factory("rogue-net"),
        clock,
      },
    );
    await rogueNet.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 });
    t.after(() => {
      victim.net.leave();
      rogueNet.leave();
    });
    network.connect("victim", "rogue-net");
    await waitFor(
      () => network.log.some((m) => m.from === "victim" && m.action === "refuse"),
      "wrong-town refusal",
    );
    const refusal = network.log.find((m) => m.from === "victim" && m.action === "refuse");
    assert.equal(refusal.data, "wrong-town");
    assert.equal(victim.net.players.size, 0);
  }

  {
    const { network, victim } = await newVictim();
    const rogue = await attachRogue(network, "victim", "rogue");
    rogue.action("hello").send({ credential: good.credential }, { target: "victim" });
    await waitFor(
      () => network.log.some((m) => m.from === "victim" && m.action === "challenge"),
      "challenge for key mismatch",
    );
    const challenge = network.log.find((m) => m.from === "victim" && m.action === "challenge");
    const wrongProof = await signPeerPop(
      otherKey.secret,
      AUTH.AUDIENCE,
      good.payload.jti,
      "victim",
      "rogue",
      challenge.data.nonce,
    );
    rogue.action("proof").send({ signature: wrongProof }, { target: "victim" });
    await waitFor(
      () => network.log.some((m) => m.from === "victim" && m.action === "refuse" && m.data === "invalid"),
      "key mismatch refusal",
    );
    assert.equal(victim.net.players.size, 0);
  }
});

test("replayed proofs and legacy invitation greetings cannot bypass Discord admission", async (t) => {
  const now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const key = await generatePlayerKey();
  const credential = makeCredential({ key, name: "Alice", userId: "100000000000000001", now });
  const victim = await makeResident(network, "victim", {
    key,
    credential,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 },
    clock,
  });
  t.after(() => victim.net.leave());

  // A proof that was valid for a different challenge nonce cannot be replayed.
  const rogue = await attachRogue(network, "victim", "rogue");
  const oldProof = await signPeerPop(
    key.secret,
    AUTH.AUDIENCE,
    credential.payload.jti,
    "victim",
    "rogue",
    "old-nonce-0123456789abcdef0123456789abcdef",
  );
  assert.equal(
    await verifyPlayerProof(
      credential.payload.pub,
      peerPopMessage(
        AUTH.AUDIENCE,
        credential.payload.jti,
        "victim",
        "rogue",
        "old-nonce-0123456789abcdef0123456789abcdef",
      ),
      oldProof,
    ),
    true,
  );
  rogue.action("hello").send({ credential: credential.credential }, { target: "victim" });
  await waitFor(
    () => network.log.some((m) => m.from === "victim" && m.action === "challenge"),
    "fresh challenge",
  );
  const challenge = network.log.find((m) => m.from === "victim" && m.action === "challenge");
  assert.notEqual(challenge.data.nonce, "old-nonce-0123456789abcdef0123456789abcdef");
  rogue.action("proof").send({ signature: oldProof }, { target: "victim" });
  await waitFor(
    () => network.log.some((m) => m.from === "victim" && m.action === "refuse" && m.data === "invalid"),
    "replay refusal",
  );
  assert.equal(victim.net.players.size, 0);

  // Legacy signed invites/passes are not accepted by the Discord handshake.
  const network2 = new FakeNetwork();
  const victim2 = await makeResident(network2, "victim2", {
    key,
    credential,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 },
    clock,
  });
  t.after(() => victim2.net.leave());
  const found = await foundTown("Founder");
  const pass = await checkPass(found.pass, "");
  const legacyHello = {
    pass: found.pass,
    sig: "legacy-signature",
    look: { coat: 1, skin: 1, hat: 1 },
    rivets: 28,
  };
  const rogue2 = await attachRogue(network2, "victim2", "legacy");
  rogue2.action("hello").send(legacyHello, { target: "victim2" });
  await waitFor(
    () => network2.log.some((m) => m.from === "victim2" && m.action === "refuse"),
    "legacy invite refusal",
  );
  const legacyRefusal = network2.log.find((m) => m.from === "victim2" && m.action === "refuse");
  assert.equal(legacyRefusal.data, "invalid");
  assert.equal(victim2.net.players.size, 0);
  assert.equal(network2.log.some((m) => m.action === "challenge"), false);
  assert.ok(pass.founder);
});

test("standalone legacy invite mode still connects normally", async (t) => {
  const network = new FakeNetwork();
  const found = await foundTown("Founder");
  const founderPass = await checkPass(found.pass, "");
  const invite = await makeInvite(found);
  const inviteRead = await readInvite(invite.code);
  const guest = await claimInvite(inviteRead, "Guest");
  const guestPass = await checkPass(guest.pass, "");
  const eventsA = { join: [], say: [] };
  const eventsB = { join: [], say: [] };
  const handlersA = {
    join: (id, p) => eventsA.join.push({ id, p }),
    leave() {},
    state() {},
    say: (id, text) => eventsA.say.push({ id, text }),
    ball() {},
    look() {},
    refused() {},
    error() {},
  };
  const handlersB = {
    join: (id, p) => eventsB.join.push({ id, p }),
    leave() {},
    state() {},
    say: (id, text) => eventsB.say.push({ id, text }),
    ball() {},
    look() {},
    refused() {},
    error() {},
  };
  const a = new Net(found, founderPass, new Ledger(founderPass.founder), handlersA, {
    roomFactory: network.factory("legacy-a"),
  });
  const b = new Net(guest, guestPass, new Ledger(guestPass.founder), handlersB, {
    roomFactory: network.factory("legacy-b"),
  });
  t.after(() => {
    a.leave();
    b.leave();
  });
  await a.start({ look: { coat: 0, skin: 0, hat: 0 }, rivets: 1 });
  await b.start({ look: { coat: 1, skin: 1, hat: 1 }, rivets: 2 });
  network.connect("legacy-a", "legacy-b");
  await waitFor(() => a.players.size === 1 && b.players.size === 1, "legacy join");
  assert.equal(eventsA.join[0].p.pass.name, "Guest");
  assert.equal(eventsB.join[0].p.pass.name, "Founder");
  b.broadcast(b.say, "legacy works");
  await waitFor(() => eventsA.say.some((e) => e.text === "legacy works"), "legacy chat");
});

test("Discord and legacy invite matchmaking rooms are isolated", async (t) => {
  const network = new FakeNetwork();
  const key = await generatePlayerKey();
  const now = 1_800_000_000_000;
  const credential = makeCredential({ key, name: "Alice", userId: "100000000000000001", now });
  const discord = await makeResident(network, "discord-peer", {
    key,
    credential,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 },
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

  const legacyRoom = network.joined.find((r) => r.peerId === "legacy-peer");
  const discordRoom = network.joined.find((r) => r.peerId === "discord-peer");
  assert.equal(legacyRoom.roomConfig.appId, config.APP_ID);
  assert.equal(legacyRoom.roomConfig.password, found.room);
  assert.equal(legacyRoom.roomId, "town-" + pass.founder.slice(0, 20));

  assert.equal(discordRoom.roomConfig.appId, MATCHMAKING.appId);
  assert.equal(discordRoom.roomConfig.password, MATCHMAKING.password);
  assert.equal(discordRoom.roomId, MATCHMAKING.roomId);
  assert.notEqual(discordRoom.roomConfig.appId, legacyRoom.roomConfig.appId);
  assert.notEqual(discordRoom.roomConfig.password, legacyRoom.roomConfig.password);
  assert.notEqual(discordRoom.roomId, legacyRoom.roomId);
});

test("credential renewal updates peers and expired peers are disconnected", async (t) => {
  let now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const keyA = await generatePlayerKey();
  const keyB = await generatePlayerKey();
  const credA = makeCredential({ key: keyA, name: "Alice", userId: "100000000000000001", now });
  const credB = makeCredential({ key: keyB, name: "Bob", userId: "100000000000000002", now });
  const a = await makeResident(network, "peer-a", {
    key: keyA,
    credential: credA,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 1 },
    clock,
  });
  const b = await makeResident(network, "peer-b", {
    key: keyB,
    credential: credB,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 2 },
    clock,
  });
  t.after(() => {
    a.net.leave();
    b.net.leave();
  });
  network.connect("peer-a", "peer-b");
  await waitFor(
    () => a.net.players.size === 1 && b.net.players.size === 1,
    "initial authenticated peers",
  );

  now += 120_000;
  const renewed = makeCredential({
    key: keyA,
    name: "Alice",
    userId: "100000000000000001",
    now,
  });
  await a.net.updateCredential(renewed.credential);
  await waitFor(
    () => b.net.players.get("peer-a")?.credentialPayload.jti === renewed.credentialId,
    "peer credential renewal",
  );
  assert.equal(b.events.leave.length, 0);
  assert.ok(network.log.some((m) => m.action === "renew"));
  assert.ok(network.log.some((m) => m.action === "proof" && m.data.kind === "renew"));

  // Forged renewals are rejected locally and by peers.
  const forged = `${renewed.credential.slice(0, -4)}AAAA`;
  await assert.rejects(() => a.net.updateCredential(forged));

  // At credential expiry peers revalidate and disconnect within the bounded time.
  const expiry = Math.max(credA.payload.exp, credB.payload.exp, renewed.payload.exp) * 1000;
  now = expiry;
  b.net.revalidatePeers(now);
  assert.equal(b.net.players.size, 0);
  assert.ok(b.events.leave.some((e) => e.reason === "expired"));
  a.net.revalidatePeers(now);
  assert.ok(a.events.expired >= 1);
  await waitFor(() => a.events.refused.includes("expired"), "expired refusal received");
});

test("signed AI resident capabilities gate peer actions, early packets and duplicates", async (t) => {
  const now = 1_800_000_000_000;
  const clock = () => now;
  const network = new FakeNetwork();
  const humanKey = await generatePlayerKey();
  const humanCred = makeCredential({ key: humanKey, name: "Alice", userId: "100000000000000001", now });
  const agentKey = await generatePlayerKey();
  const agentCred = makeAgentCredential({
    key: agentKey,
    agentId: "grommet",
    now,
    capabilities: ["self"],
  });
  const extra = { cave: [], race: [], shop: [], voice: [], stream: [] };
  const human = await makeResident(network, "peer-human", {
    key: humanKey,
    credential: humanCred,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 },
    clock,
    handlers: {
      cave: (id, d) => extra.cave.push({ id, d }),
      race: (id, d) => extra.race.push({ id, d }),
      shop: (id, d) => extra.shop.push({ id, d }),
      voice: (id, d) => extra.voice.push({ id, d }),
      stream: (id, stream) => extra.stream.push({ id, stream }),
    },
  });
  const agent = await makeResident(network, "peer-agent", {
    key: agentKey,
    credential: agentCred,
    profile: { look: { coat: 4, skin: 2, hat: 1 }, rivets: 0 },
    clock,
  });
  t.after(() => {
    human.net.leave();
    agent.net.leave();
  });
  network.connect("peer-human", "peer-agent");
  await waitFor(
    () => human.net.players.size === 1 && agent.net.players.size === 1,
    "human and restricted agent authenticate",
  );
  const peer = human.net.players.get("peer-agent");
  assert.equal(peer.kind, "agent");
  assert.deepEqual(peer.capabilities, ["self"]);

  // A malicious/compromised agent can bypass its local send gate and write raw
  // room actions; the receiving peer must still enforce signed capabilities.
  const rawRoom = network.rooms.get("peer-agent");
  const rawSend = (name, data) => rawRoom.makeAction(name).send(data, { target: "peer-human" });
  rawSend("say", "not granted");
  rawSend("ball", [1, 2, 3, 4, 5, 6, 7, 0]);
  rawSend("score", { rev: 1 });
  rawSend("cave", { k: "heart", day: "2026-12-28" });
  rawSend("race", { k: "go", course: "square-dash" });
  rawSend("shop", { type: "play" });
  rawSend("voice", { k: "on" });
  rawSend("look", { look: { coat: 1, skin: 1, hat: 1 }, rivets: 28 });
  const statePacket = [0, 0.2, 0, 0, 0, 0, 0, -1];
  rawSend("state", statePacket);
  await waitFor(() => human.events.state.length === 1, "agent state accepted");
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(human.events.say.length, 0);
  assert.equal(human.events.ball.length, 0);
  assert.equal(human.events.score.length, 0);
  assert.equal(human.events.look.length, 0);
  assert.deepEqual(extra, { cave: [], race: [], shop: [], voice: [], stream: [] });

  // The honest agent Net also refuses to send ungranted or gameplay actions.
  const logStart = network.log.length;
  agent.net.broadcast(agent.net.say, "blocked outgoing");
  agent.net.broadcast(agent.net.ball, [1, 2, 3, 4, 5, 6, 7, 0]);
  agent.net.broadcast(agent.net.score, { rev: 1 });
  agent.net.broadcast(agent.net.voice, { k: "on" });
  agent.net.updateProfile({ look: { coat: 1, skin: 1, hat: 1 }, rivets: 28 });
  agent.net.broadcast(agent.net.state, statePacket);
  await waitFor(() => human.events.state.length === 2, "allowed state sent");
  const fromAgent = network.log
    .slice(logStart)
    .filter((entry) => entry.from === "peer-agent")
    .map((entry) => entry.action);
  assert.equal(fromAgent.includes("say"), false);
  assert.equal(fromAgent.includes("ball"), false);
  assert.equal(fromAgent.includes("score"), false);
  assert.equal(fromAgent.includes("voice"), false);
  assert.equal(fromAgent.includes("look"), false);
  assert.ok(fromAgent.includes("state"));

  // Early gated packets are buffered only after authentication starts, and the
  // signed capability check is applied again when they are flushed.
  const earlyKey = await generatePlayerKey();
  const earlyCred = makeAgentCredential({
    key: earlyKey,
    agentId: "early",
    now,
    capabilities: ["self"],
  });
  const early = await attachRogue(network, "peer-human", "early-agent");
  human.net.pending.set("early-agent", {
    credential: earlyCred.credential,
    payload: earlyCred.payload,
    challengeNonce: "n".repeat(24),
    proofSentNonce: null,
    proofVerified: true,
    readySent: true,
    readyReceived: true,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 },
    createdAt: clock(),
  });
  early.action("say").send("early chat", { target: "peer-human" });
  early.action("ball").send([1, 2, 3, 4, 5, 6, 7, 0], { target: "peer-human" });
  early.action("state").send(statePacket, { target: "peer-human" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(human.events.say.length, 0);
  assert.equal(human.net.earlyGated.get("early-agent")?.length, 3);
  human.net.maybeActivate("early-agent");
  await waitFor(() => human.events.state.length === 3, "early agent state accepted");
  assert.equal(human.net.players.get("early-agent")?.kind, "agent");
  assert.deepEqual(human.net.players.get("early-agent")?.capabilities, ["self"]);
  assert.equal(human.events.say.length, 0);
  assert.equal(human.events.ball.length, 0);

  // A separately granted say capability is still allowed and receiver-limited.
  const speakerKey = await generatePlayerKey();
  const speakerCred = makeAgentCredential({
    key: speakerKey,
    agentId: "speaker",
    now,
    capabilities: ["self", "say"],
  });
  const speaker = await makeResident(network, "peer-speaker", {
    key: speakerKey,
    credential: speakerCred,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 },
    clock,
  });
  t.after(() => speaker.net.leave());
  network.connect("peer-human", "peer-speaker");
  await waitFor(
    () => human.net.players.has("peer-speaker") && speaker.net.players.has("peer-human"),
    "granted speaker authenticates",
  );
  assert.deepEqual(human.net.players.get("peer-speaker").capabilities, ["self", "say"]);
  speaker.net.broadcast(speaker.net.say, "hello from a granted agent");
  await waitFor(() => human.events.say.some((entry) => entry.text === "hello from a granted agent"), "granted say");
  speaker.net.broadcast(speaker.net.say, "too fast");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(human.events.say.some((entry) => entry.text === "too fast"), false);

  // Humans still exchange normal gameplay traffic with each other.
  const bobKey = await generatePlayerKey();
  const bobCred = makeCredential({ key: bobKey, name: "Bob", userId: "100000000000000002", now });
  const bob = await makeResident(network, "peer-bob", {
    key: bobKey,
    credential: bobCred,
    profile: { look: { coat: 0, skin: 0, hat: 0 }, rivets: 0 },
    clock,
  });
  t.after(() => bob.net.leave());
  network.connect("peer-human", "peer-bob");
  await waitFor(
    () => human.net.players.has("peer-bob") && bob.net.players.has("peer-human"),
    "two humans authenticate",
  );
  bob.net.broadcast(bob.net.ball, [1, 2, 3, 4, 5, 6, 7, 0]);
  bob.net.broadcast(bob.net.say, "humans still talk");
  await waitFor(
    () => human.events.ball.length === 1 && human.events.say.some((entry) => entry.text === "humans still talk"),
    "human gameplay traffic",
  );

  // Duplicate signed agent identities are collapsed to one visible avatar.
  const secondKey = await generatePlayerKey();
  const secondCred = makeAgentCredential({
    key: secondKey,
    agentId: "grommet",
    now,
    capabilities: ["self"],
  });
  const second = await makeResident(network, "peer-grommet-2", {
    key: secondKey,
    credential: secondCred,
    profile: { look: { coat: 4, skin: 2, hat: 1 }, rivets: 0 },
    clock,
  });
  t.after(() => second.net.leave());
  network.connect("peer-human", "peer-grommet-2");
  await waitFor(
    () => human.net.players.has("peer-grommet-2") && human.net.players.has("peer-bob"),
    "replacement agent activates",
  );
  const grommets = [...human.net.players.values()].filter(
    (player) => player.kind === "agent" && player.agentId === "grommet",
  );
  assert.equal(grommets.length, 1);
  assert.equal(human.net.players.has("peer-agent"), false);
  assert.ok(human.events.leave.some((entry) => entry.id === "peer-agent" && entry.reason === "replaced"));
});
