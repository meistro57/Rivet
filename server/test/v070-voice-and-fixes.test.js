// filename: server/test/v070-voice-and-fixes.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProximityVoice, VOICE_FAR, VOICE_NEAR, voiceGain, voicePan } from "../../js/voice.js";
import { Net } from "../../js/net.js";
import { generatePlayerKey } from "../../js/discord-auth.js";
import { WorldStore } from "../src/world-store.js";
import { generateSigningKey, issueCredential, loadSigningKeyFromPem } from "../src/crypto.js";
import { createTestContext } from "./helpers.js";

const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));

// ---------- Voice ----------

function voiceRig() {
  const track = { enabled: true, stopped: false, stop() { this.stopped = true; } };
  const mic = { getTracks: () => [track], getAudioTracks: () => [track] };
  const sent = [];
  const linked = [];
  const net = {
    voice: "voice",
    broadcast: (_, d) => sent.push(d),
    send: (_, d, id) => sent.push({ ...d, to: id }),
    addStream: (_, ids) => linked.push(...ids),
    removeStream: (_, ids) => ids && ids.forEach((id) => linked.splice(linked.indexOf(id), 1)),
  };
  let t = 0;
  const voice = new ProximityVoice({ getContext: () => ({ currentTime: 0 }), getDestination: () => null, getMicrophone: async () => mic, now: () => t });
  return { voice, net, track, sent, linked, advance: (ms) => (t += ms) };
}

test("voice fades with distance and pans to the correct side", () => {
  assert.equal(voiceGain(0), 1);
  assert.equal(voiceGain(VOICE_NEAR), 1);
  assert.ok(voiceGain(10) > voiceGain(15));
  assert.equal(voiceGain(VOICE_FAR), 0);
  assert.equal(voiceGain(NaN), 0);
  const me = { x: 0, z: 0 };
  // Facing -z (yaw PI), +x is on your right.
  assert.ok(voicePan(me, { x: 5, z: 0 }, Math.PI) > 0.6);
  assert.ok(voicePan(me, { x: -5, z: 0 }, Math.PI) < -0.6);
  assert.ok(Math.abs(voicePan(me, { x: 0, z: -5 }, Math.PI)) < 0.01);
});

test("the mic is live only while talking, and reaches only people in voice", async () => {
  const { voice, net, track, linked, advance } = voiceRig();
  voice.greet("quiet", net);
  voice.setTalking(true);
  assert.equal(voice.talking, false, "can't talk before joining");
  voice.receive("friend", { on: true });
  assert.equal(await voice.join(net), null);
  assert.equal(track.enabled, false);
  assert.deepEqual(linked, ["friend"]);
  voice.setTalking(true);
  assert.equal(track.enabled, true);
  voice.setTalking(false);
  assert.equal(track.enabled, false);
  voice.setTalking(true);
  advance(61_000);
  voice.update({ x: 0, y: 0, z: 0 }, 0, () => null);
  assert.equal(track.enabled, false, "a stuck key times out");
  voice.receive("friend", { on: false });
  assert.deepEqual(linked, []);
  voice.leave();
  assert.equal(track.stopped, true);
});

test("a refused or missing microphone explains itself, and leaving mid-prompt stops it", async () => {
  const { net } = voiceRig();
  for (const [name, text] of [["NotAllowedError", /blocked/], ["NotFoundError", /No microphone/], ["Other", /couldn't be opened/]]) {
    const v = new ProximityVoice({ getContext: () => ({}), getDestination: () => null, getMicrophone: async () => { throw Object.assign(new Error(), { name }); } });
    assert.match(await v.join(net), text);
    assert.equal(v.on, false);
  }
  const rig = voiceRig();
  const joining = rig.voice.join(rig.net);
  rig.voice.leave();
  await joining;
  assert.equal(rig.voice.on, false);
  assert.equal(rig.track.stopped, true);
});

// ---------- Second chances ----------

const key = loadSigningKeyFromPem(generateSigningKey().privateKeyPem);
const AUTH = { ISSUER: "https://auth.test", AUDIENCE: "t", ISSUER_KEY_ID: "k", ISSUER_PUBLIC_KEY: key.publicKeyRaw };

async function pair() {
  const world = { now: 1_800_000_000_000, block: null, rooms: new Map() };
  const make = async (id, name) => {
    const player = await generatePlayerKey();
    const cred = issueCredential({ signingKey: key, signingKeyId: "k", issuer: AUTH.ISSUER, audience: "t", subject: `res-${name}`, displayName: name, playerPublicKey: player.publicKey, ttlSeconds: 300, now: world.now });
    const actions = new Map();
    const joins = [];
    const room = {
      getSelf: async () => ({ peerId: id }),
      getPeers: () => Object.fromEntries([...world.rooms.keys()].filter((k) => k !== id).map((k) => [k, {}])),
      makeAction: (action) => ({
        send: async (d, { target }) => {
          for (const to of [target].flat()) if (action !== world.block) queueMicrotask(() => world.rooms.get(to)?.actions.get(action)?.(d, { peerId: id }));
        },
        onMessage: (fn) => actions.set(action, fn),
      }),
      onPeerJoin: (fn) => joins.push(fn), onPeerLeave() {}, onError() {}, leave: async () => {},
    };
    world.rooms.set(id, { actions, joins });
    const nop = () => {};
    const net = new Net(null, null, null, { join: nop, leave: nop, state: nop, say: nop, ball: nop, look: nop, refused: nop, error: nop }, {
      mode: "discord", clock: () => world.now, roomFactory: () => room,
      discord: { credential: cred.credential, secret: player.secret, publicKey: player.publicKey, auth: AUTH, matchmaking: { appId: "a", roomId: "r", password: "p" } },
    });
    await net.start({ look: {}, rivets: 0 });
    clearInterval(net.revalTimer);
    return net;
  };
  const [a, b] = [await make("a", "Ann"), await make("b", "Bob")];
  world.meet = () => { for (const [id, r] of world.rooms) for (const fn of r.joins) fn({ peerId: id === "a" ? "b" : "a" }); };
  world.tick = async (ms) => { world.now += ms; a.revalidatePeers(); b.revalidatePeers(); await settle(); };
  return { a, b, world };
}

test("two players who stall while connecting find each other again without a reload", async () => {
  const { a, b, world } = await pair();
  world.block = "proof";
  world.meet();
  await settle();
  await world.tick(16_000);
  assert.equal(a.players.size + b.players.size, 0);
  world.block = null;
  for (let i = 0; i < 4 && a.players.size + b.players.size < 2; i++) await world.tick(9_000);
  assert.deepEqual([a.players.size, b.players.size], [1, 1]);
});

test("if only one side loses the other, they still get back together", async () => {
  const { a, b, world } = await pair();
  world.meet();
  await settle();
  assert.deepEqual([a.players.size, b.players.size], [1, 1]);
  a.drop("b", null);
  for (let i = 0; i < 4 && a.players.size < 1; i++) await world.tick(11_000);
  assert.deepEqual([a.players.size, b.players.size], [1, 1]);
});

// ---------- Server ----------

test("TRUST_PROXY=cloudflare gives each visitor their own limit and can't be spoofed", async () => {
  const count = async (mode, header) => {
    const ctx = await createTestContext({ RATE_LIMIT_MAX: "5", TRUST_PROXY: mode });
    let limited = 0;
    for (let i = 0; i < 8; i++) if ((await ctx.postJson("/auth/refresh", {}, { headers: { [header]: `10.0.0.${i}` } })).status === 429) limited++;
    await ctx.close();
    return limited;
  };
  assert.equal(await count("cloudflare", "cf-connecting-ip"), 0);
  assert.equal(await count("cloudflare", "x-forwarded-for"), 3);
  assert.equal(await count("false", "cf-connecting-ip"), 3);
});

test("pruning an up-to-date journal doesn't touch the file", () => {
  const dir = mkdtempSync(join(tmpdir(), "rivet-prune-"));
  const store = new WorldStore({ filePath: join(dir, "w.json"), townId: "t", clock: () => 1000 });
  const before = [store.state.revision, statSync(store.filePath).mtimeMs];
  assert.equal(store.pruneJournal(5000), 0);
  assert.deepEqual([store.state.revision, statSync(store.filePath).mtimeMs], before);
  store.update((d) => void d.journal.push({ id: "x", retainedUntil: 500, createdAt: 1 }));
  assert.equal(store.pruneJournal(5000), 1);
  assert.equal(store.state.journal.length, 0);
  rmSync(dir, { recursive: true, force: true });
});
