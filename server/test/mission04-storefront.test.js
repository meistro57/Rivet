// filename: server/test/mission04-storefront.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  ATTRACTIONS,
  ATTRACTION_IDS,
  bearingToAttraction,
  cancelWaypoint,
  createNavigationState,
  distanceToAttraction,
  getAttraction,
  nearestAttraction,
  parseDestinationHash,
  promptAttraction,
  selectAttraction,
  setWaypoint,
  updateWaypoint,
  waypointArrowDegrees,
} from "../../js/attractions.js";
import { RIVET_DESTINATIONS } from "../src/destinations.js";
import {
  SPATIAL_TUNING,
  SpatialStorefrontAudio,
  createSpatialTuning,
  distanceGain,
  targetGain,
} from "../../js/spatial-audio.js";
import { SharedPlayback, sanitizePlaybackMessage } from "../../js/shared-playback.js";
import { StorefrontMusic } from "../../js/storefront-music.js";
import { deploymentProfile, environmentTitle, testProfileConfigProblems } from "../../js/environment.js";

test("attraction registry matches server destinations and waypoints select, guide, arrive and cancel without teleporting", () => {
  assert.deepEqual(ATTRACTION_IDS, RIVET_DESTINATIONS.map((destination) => destination.id));
  assert.equal(new Set(ATTRACTION_IDS).size, ATTRACTION_IDS.length);
  for (const attraction of ATTRACTIONS) {
    assert.equal(Number.isFinite(attraction.entrance.x), true);
    assert.equal(Number.isFinite(attraction.entrance.z), true);
    assert.ok(attraction.promptRadius > attraction.arrivalRadius);
    assert.ok(attraction.name.length > 2);
    assert.ok(attraction.purpose.length > 10);
  }
  assert.equal(parseDestinationHash("#poi=grommet-grooves"), "grommet-grooves");
  assert.equal(parseDestinationHash("#poi=https://evil.example"), null);
  assert.equal(parseDestinationHash("#invite=abc"), null);

  const nav = createNavigationState();
  assert.equal(selectAttraction(nav, "unknown"), false);
  assert.equal(nav.selectedId, null);
  assert.equal(setWaypoint(nav, "rivet-works"), true);
  assert.equal(nav.selectedId, "rivet-works");
  assert.equal(nav.waypointId, "rivet-works");

  const target = getAttraction("rivet-works");
  const farPos = { x: target.entrance.x, z: target.entrance.z + 10 };
  const travel = updateWaypoint(nav, farPos);
  assert.equal(travel.arrived, undefined);
  assert.ok(travel.distance > target.arrivalRadius);
  assert.ok(Number.isFinite(bearingToAttraction("rivet-works", farPos)));
  assert.ok(Number.isFinite(waypointArrowDegrees("rivet-works", farPos, Math.PI)));

  const prompt = promptAttraction({ x: target.entrance.x + 1, z: target.entrance.z + 1 });
  assert.equal(prompt.id, "rivet-works");
  assert.equal(nearestAttraction({ x: 0, z: 0 }, { radius: 1 }), null);

  const arrived = updateWaypoint(nav, { x: target.entrance.x, z: target.entrance.z });
  assert.equal(arrived.arrived.id, "rivet-works");
  assert.ok(arrived.distance <= target.arrivalRadius);
  assert.equal(nav.waypointId, null);

  setWaypoint(nav, "grommet-grooves");
  assert.equal(cancelWaypoint(nav), true);
  assert.equal(nav.waypointId, null);
  assert.equal(cancelWaypoint(nav), false);
  // Selecting another place never teleports the player or changes world coordinates.
  const before = { ...target.entrance };
  selectAttraction(nav, "grommet-grooves");
  assert.deepEqual(getAttraction("rivet-works").entrance, before);
});

test("spatial gain is smooth, bounded and respects near/far tuning, mute, consent and volume", () => {
  assert.equal(distanceGain(0), 1);
  assert.equal(distanceGain(SPATIAL_TUNING.nearMetres), 1);
  assert.equal(distanceGain(SPATIAL_TUNING.farMetres), 0);
  assert.equal(distanceGain(100), 0);
  assert.equal(distanceGain(Infinity), 0);
  let previous = 1;
  for (let d = 0; d <= 40; d += 0.25) {
    const g = distanceGain(d);
    assert.ok(g >= 0 && g <= 1);
    assert.ok(g <= previous + 1e-9, `distance gain should not increase at ${d}`);
    previous = g;
  }
  assert.ok(Math.abs(distanceGain(3.001) - 0.99999) < 0.001);
  assert.ok(distanceGain(16) > 0 && distanceGain(16) < 0.6);
  assert.ok(distanceGain(29.9) < 0.001);

  const custom = createSpatialTuning({ nearMetres: 2, farMetres: 12, unloadMetres: 18 });
  assert.equal(distanceGain(2, custom), 1);
  assert.equal(distanceGain(12, custom), 0);
  assert.equal(createSpatialTuning({ nearMetres: -5, farMetres: 9999 }).up, undefined);
  assert.ok(createSpatialTuning({ nearMetres: 0 }).nearMetres >= 0.5);

  assert.equal(targetGain({ distance: 3, volume: 0.8, consent: true }), 0.8);
  assert.equal(targetGain({ distance: 3, volume: 0.8, consent: true, muted: true }), 0);
  assert.equal(targetGain({ distance: 3, volume: 0.8, consent: false }), 0);
  assert.equal(targetGain({ distance: 3, volume: 10, consent: true }), 1);
  assert.equal(targetGain({ distance: 3, volume: -5, consent: true }), 0);
  assert.equal(targetGain({ distance: 30, volume: 1, consent: true }), 0);
});

function fakeAudioEnvironment() {
  const calls = { play: 0, pause: 0, load: 0, target: [] };
  const param = (initial = 0) => ({
    value: initial,
    setTargetAtTime(value, time, constant) {
      this.value = value;
      calls.target.push({ value, time, constant });
    },
  });
  const ctx = {
    currentTime: 0,
    destination: {},
    state: "running",
    listener: {
      positionX: param(),
      positionY: param(),
      positionZ: param(),
      forwardX: param(),
      forwardY: param(),
      forwardZ: param(),
      upX: param(),
      upY: param(),
      upZ: param(),
    },
    createGain() {
      return { gain: param(0), connect() {}, disconnect() {} };
    },
    createPanner() {
      return {
        panningModel: "",
        distanceModel: "",
        refDistance: 0,
        maxDistance: 0,
        rolloffFactor: 0,
        positionX: param(),
        positionY: param(),
        positionZ: param(),
        connect() {},
        disconnect() {},
      };
    },
    createMediaElementSource(audio) {
      return { audio, connect() {}, disconnect() {} };
    },
  };
  class FakeAudio {
    constructor() {
      this.currentTime = 0;
      this.paused = true;
      this.attrs = {};
      this.crossOrigin = "";
      this.preload = "";
      this._src = "";
      calls.load += 1;
    }
    set src(value) {
      this._src = value;
      this.attrs.src = value;
    }
    get src() {
      return this._src;
    }
    addEventListener(name, callback) {
      if (name === "loadedmetadata") callback();
    }
    removeAttribute(name) {
      delete this.attrs[name];
    }
    load() {
      calls.load += 1;
    }
    async play() {
      calls.play += 1;
      this.paused = false;
    }
    pause() {
      calls.pause += 1;
      this.paused = true;
    }
  }
  return { ctx, FakeAudio, calls };
}

test("spatial storefront audio loads one stream, is gesture/consent gated, fades and cleans up", async () => {
  const { ctx, FakeAudio, calls } = fakeAudioEnvironment();
  const origins = new Set(["https://media.hive.example"]);
  const audio = new SpatialStorefrontAudio({
    position: { x: 5, y: 2, z: -10 },
    allowedOrigins: origins,
    contextFactory: () => ctx,
    unlock: async () => true,
    AudioCtor: FakeAudio,
    volume: 0.7,
    consent: false,
  });
  const track = {
    id: "track-1",
    title: "One",
    artist: "Grommet",
    streamUrl: "https://media.hive.example/stream/1",
  };

  const refused = await audio.load({
    track: { ...track, id: "evil", streamUrl: "https://evil.example/stream" },
    playing: true,
    consent: true,
  });
  assert.equal(refused, false);
  assert.equal(audio.lastError, "stream_not_allowed");
  assert.equal(calls.play, 0);

  const loadedNoConsent = await audio.load({ track, playing: true, consent: false });
  assert.equal(loadedNoConsent, true);
  assert.equal(calls.play, 0);
  assert.equal(audio.update({ distance: 2, consent: false, muted: false }), 0);

  await audio.setPlayback({ playing: true, consent: true, startAtSeconds: 12 });
  assert.ok(calls.play >= 1);
  assert.equal(audio.update({ distance: 2, consent: true, muted: false }), 0.7);
  assert.equal(audio.update({ distance: 30, consent: true, muted: false }), 0);
  assert.equal(audio.update({ distance: 2, consent: true, muted: true }), 0);
  assert.equal(audio.update({ distance: 2, consent: false, muted: false }), 0);

  const streamCount = calls.load;
  await audio.load({ track, playing: true, consent: true, startAtSeconds: 15 });
  assert.equal(calls.load, streamCount, "same track must reuse a single stream");

  const listener = {
    position: { x: 1, y: 2, z: 3 },
    forward: { x: 0, y: 0, z: -1 },
    up: { x: 0, y: 1, z: 0 },
  };
  assert.equal(audio.update({ listener, distance: 3, consent: true, muted: false }), 0.7);
  assert.ok(ctx.listener.positionX.value > 0 || calls.target.length > 0);

  const paused = audio.currentTimeSeconds();
  assert.ok(Number.isFinite(paused));
  audio.unload();
  assert.equal(audio.loaded, false);
  assert.equal(audio.track, null);
  assert.equal(ctx.createGain().gain.value, 0);
  audio.dispose();
});

test("shared playback syncs by metadata only with cooldowns, rate limits, conflict convergence and join-in-progress", () => {
  let now = 1000;
  const localUpdates = [];
  const remoteUpdates = [];
  const a = new SharedPlayback({
    shopId: "grommet-grooves",
    peerId: "peer-a",
    now: () => now,
    onLocalChange: (snapshot) => localUpdates.push(snapshot),
    onRemoteChange: (snapshot, info) => remoteUpdates.push({ snapshot, info }),
  });
  const b = new SharedPlayback({
    shopId: "grommet-grooves",
    peerId: "peer-b",
    now: () => now,
  });

  const played = a.localPlay("track-1", { now });
  assert.equal(played.applied, true);
  assert.deepEqual(Object.keys(played.snapshot).sort(), [
    "playing",
    "positionMs",
    "rev",
    "shopId",
    "trackId",
    "updatedBy",
  ]);
  assert.equal(JSON.stringify(played.snapshot).toLowerCase().includes("streamurl"), false);

  const cooldown = a.localPause({ now: now + 500 });
  assert.equal(cooldown.applied, false);
  assert.equal(cooldown.reason, "cooldown");
  now += 1500;
  assert.equal(a.localPause({ now }).applied, true);
  now += 1500;
  assert.equal(a.localResume({ now }).applied, true);
  now += 1500;
  assert.equal(a.localSeek(25_000, { now }).applied, true);
  now += 1500;
  assert.equal(a.localStop({ now }).applied, true);
  now += 1500;
  assert.equal(a.localPlay("track-1", { now }).applied, true);

  const snapshot = a.snapshot(now + 2000);
  assert.equal(snapshot.positionMs, 2000);
  const join = b.receive(snapshot, "peer-a", { now: now + 2100 });
  assert.equal(join.accepted, true);
  assert.equal(b.positionMsAt(now + 2100), 2000);
  assert.equal(b.state.trackId, "track-1");

  assert.equal(sanitizePlaybackMessage({ ...snapshot, streamUrl: "https://evil.example/x" }).streamUrl, undefined);
  assert.equal(sanitizePlaybackMessage({ ...snapshot, trackId: "https://evil.example/x" }), null);
  assert.equal(sanitizePlaybackMessage({ ...snapshot, rev: -1 }), null);
  assert.equal(sanitizePlaybackMessage({ ...snapshot, trackId: null, playing: true }), null);
  assert.equal(b.receive({ ...snapshot, rev: snapshot.rev - 1 }, "peer-a", { now }).reason, "stale");
  assert.equal(b.receive({ ...snapshot, shopId: "other-shop" }, "peer-a", { now }).reason, "wrong_shop");
  assert.equal(b.receive(snapshot, "peer-a", { now, isAllowedTrack: () => false }).reason, "unknown_track");

  // Inbound flood from a peer is rate limited.
  const c = new SharedPlayback({ shopId: "grommet-grooves", peerId: "peer-c", now: () => now });
  const floodResults = [];
  for (let i = 0; i < 6; i += 1) {
    floodResults.push(c.receive({ ...snapshot, rev: 100 + i }, "peer-a", { now }));
  }
  assert.ok(floodResults.some((result) => result.reason === "rate_limited"));

  // Simultaneous conflicting selections converge by revision + peer tie-break.
  const d = new SharedPlayback({ shopId: "grommet-grooves", peerId: "peer-a", now: () => 5000, cooldownMs: 0 });
  const e = new SharedPlayback({ shopId: "grommet-grooves", peerId: "peer-b", now: () => 5000, cooldownMs: 0 });
  const msgD = d.localPlay("track-2", { now: 5000 }).snapshot;
  const msgE = e.localPlay("track-3", { now: 5000 }).snapshot;
  assert.equal(msgD.rev, msgE.rev);
  assert.equal(d.receive(msgE, "peer-b", { now: 5000 }).accepted, true);
  assert.equal(e.receive(msgD, "peer-a", { now: 5000 }).accepted, false);
  assert.equal(d.state.trackId, e.state.trackId);
  assert.equal(d.state.updatedBy, "peer-b");

  assert.equal(d.syncDue(9100), false, "only the winning last editor owns periodic sync");
  assert.equal(e.syncDue(8900), false);
  assert.equal(e.syncDue(9100), true);
});

class FakeMusicAudio {
  constructor() {
    this.position = { x: 0, y: 4, z: 0 };
    this.loaded = false;
    this.lastError = null;
    this.lastTargetGain = 0;
    this.lastDistance = Infinity;
    this.loads = [];
    this.unloads = 0;
    this.consent = false;
  }
  async unlockContext() {
    return true;
  }
  setConsent(value) {
    this.consent = value;
  }
  setVolume() {}
  async load(options) {
    this.loads.push(options);
    this.loaded = true;
    return true;
  }
  unload() {
    this.unloads += 1;
    this.loaded = false;
  }
  update({ distance }) {
    this.lastDistance = distance;
    return this.lastTargetGain;
  }
  dispose() {
    this.unload();
  }
}

test("storefront music controller is opt-in, shares metadata, syncs join-in-progress and cleans up out of range", async () => {
  let now = 10_000;
  const broadcasts = [];
  const sent = [];
  const fakeAudio = new FakeMusicAudio();
  const releases = [
    {
      id: "track-1",
      title: "One",
      artist: "Grommet",
      durationSeconds: 60,
      streamUrl: "https://media.hive.example/1",
      playable: true,
      tags: [],
    },
  ];
  const fakeLibrary = {
    async list() {
      return {
        ok: true,
        active: true,
        source: "test",
        releases,
        total: 1,
        page: 1,
        pageSize: 12,
        totalPages: 1,
      };
    },
  };
  const music = new StorefrontMusic({
    config: { HIVE_LIBRARY: { ENABLED: true, MEDIA_ORIGINS: ["https://media.hive.example"], FAR_METRES: 30 } },
    speakerPosition: { x: 0, y: 4, z: 0 },
    getSession: () => ({
      credential: "credential",
      payload: { jti: "jti" },
      secret: "secret",
      auth: { AUDIENCE: "rivet-test" },
    }),
    initialSettings: { volume: 0.5, consent: false, shared: true },
    audio: fakeAudio,
    library: fakeLibrary,
    now: () => now,
  });
  music.setTransport({
    broadcast: (message) => broadcasts.push(message),
    sendTo: (message, id) => sent.push({ message, id }),
  });
  await music.prepare();
  assert.equal(music.view().consent, false);
  assert.equal(fakeAudio.loads.length, 0, "opening the shop never autoplays");

  // Remote shared playback does not play without hearing consent.
  const remote = {
    shopId: "grommet-grooves",
    rev: 1,
    trackId: "track-1",
    playing: true,
    positionMs: 4000,
    updatedBy: "peer-remote",
  };
  const received = music.receive(remote, "peer-remote");
  assert.equal(received.accepted, true);
  assert.equal(fakeAudio.loads.length, 0);
  assert.equal(fakeAudio.loaded, false);

  // Explicit gesture and consent unlock audio and load at the synced position.
  await music.enableAudio();
  assert.equal(music.view().consent, true);
  assert.equal(fakeAudio.loads.length, 1);
  assert.equal(fakeAudio.loads[0].startAtSeconds, 4);
  assert.equal(fakeAudio.loads[0].playing, true);

  // Leaving range unloads the stream; walking back reloads the shared state.
  music.tick({ position: { x: 0, z: 60 }, now });
  assert.equal(fakeAudio.loaded, false);
  assert.ok(fakeAudio.unloads >= 1);
  music.tick({ position: { x: 0, z: 2 }, now });
  assert.equal(fakeAudio.loaded, true);

  // Local selection broadcasts metadata only and obeys cooldown.
  now += 2000;
  const played = await music.playTrack("track-1");
  assert.equal(played, true);
  assert.ok(broadcasts.length >= 1);
  assert.equal(JSON.stringify(broadcasts.at(-1)).includes("stream"), false);
  now += 100;
  const tooSoon = await music.playTrack("track-1");
  assert.equal(tooSoon, false);
  assert.match(music.view().lastCommandNotice, /cooldown/);

  // Personal mode neither accepts nor broadcasts shared controls.
  music.setShared(false);
  const count = broadcasts.length;
  assert.equal(music.receive({ ...remote, rev: 99, trackId: "track-1" }, "peer-remote").reason, "personal_mode");
  now += 2000;
  music.stop();
  assert.equal(broadcasts.length, count);

  // Join-in-progress snapshot includes only metadata and can target a peer.
  music.setShared(true);
  now += 2000;
  await music.playTrack("track-1");
  music.sendSnapshotTo("peer-new");
  assert.equal(sent.at(-1).id, "peer-new");
  assert.equal(JSON.stringify(sent.at(-1).message).includes("stream"), false);
  music.forgetPeer("peer-new");

  music.dispose();
  assert.equal(fakeAudio.loaded, false);
});

test("deployment profile badge text is visible only for isolated test profiles", () => {
  const live = deploymentProfile({ TOWN_NAME: "Rivet" });
  assert.equal(live.isLive, true);
  assert.equal(live.isTest, false);
  assert.equal(environmentTitle({ TOWN_NAME: "Rivet" }), "Rivet");
  const testProfile = deploymentProfile({ ENVIRONMENT: "test", TOWN_NAME: "Rivet Lab" });
  assert.equal(testProfile.isTest, true);
  assert.match(testProfile.label, /Experimental Laboratory — TEST/);
  assert.match(environmentTitle({ ENVIRONMENT: "test", TOWN_NAME: "Rivet Lab" }), /\(TEST\)/);
  assert.deepEqual(testProfileConfigProblems({ ENVIRONMENT: "test", DISCORD_AUTH: { ENABLED: false } }), []);
});
