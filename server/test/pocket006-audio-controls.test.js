// filename: server/test/pocket006-audio-controls.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  AUDIO_DEFAULTS,
  AUDIO_LIMITER,
  FALLBACK_MASTER_HEADROOM,
  LEGACY_EFFECTS_GAIN,
  cleanAudioSettings,
  createAudioMixer,
  effectiveMixGains,
  mergeAudioSettings,
} from "../../js/audio-mixer.js";
import * as sound from "../../js/sound.js";
import { SpatialStorefrontAudio } from "../../js/spatial-audio.js";
import { StorefrontMusic } from "../../js/storefront-music.js";

function makeParam(initial = 0) {
  return {
    value: initial,
    calls: [],
    setValueAtTime(value, time) {
      this.calls.push({ type: "set", value, time });
    },
    exponentialRampToValueAtTime(value, time) {
      this.calls.push({ type: "ramp", value, time });
      this.peak = Math.max(this.peak ?? 0, value);
    },
    setTargetAtTime(value, time, constant) {
      this.calls.push({ type: "target", value, time, constant });
      this.value = value;
    },
  };
}

function makeNode(kind, extra = {}) {
  return {
    kind,
    connections: [],
    connect(dest) {
      this.connections.push(dest);
      return dest;
    },
    disconnect() {
      this.disconnected = true;
    },
    ...extra,
  };
}

function fakeContext({ limiter = true, state = "running" } = {}) {
  const ctx = {
    currentTime: 3,
    state,
    destination: makeNode("destination"),
    nodes: [],
    oscillators: [],
    async resume() {
      this.state = "running";
    },
    createGain() {
      const node = makeNode("gain", { gain: makeParam(1) });
      this.nodes.push(node);
      return node;
    },
    createOscillator() {
      const node = makeNode("oscillator", {
        frequency: makeParam(440),
        type: "sine",
        started: [],
        stopped: [],
      });
      node.start = (time) => node.started.push(time);
      node.stop = (time) => node.stopped.push(time);
      this.oscillators.push(node);
      this.nodes.push(node);
      return node;
    },
    createPanner() {
      const node = makeNode("panner", {
        positionX: makeParam(),
        positionY: makeParam(),
        positionZ: makeParam(),
      });
      this.nodes.push(node);
      return node;
    },
    createMediaElementSource(audio) {
      const node = makeNode("source", { audio });
      this.nodes.push(node);
      return node;
    },
    listener: {
      positionX: makeParam(),
      positionY: makeParam(),
      positionZ: makeParam(),
      forwardX: makeParam(),
      forwardY: makeParam(),
      forwardZ: makeParam(),
      upX: makeParam(),
      upY: makeParam(),
      upZ: makeParam(),
    },
  };
  if (limiter) {
    ctx.createDynamicsCompressor = function createDynamicsCompressor() {
      const node = makeNode("compressor", {
        threshold: makeParam(),
        knee: makeParam(),
        ratio: makeParam(),
        attack: makeParam(),
        release: makeParam(),
      });
      this.nodes.push(node);
      return node;
    };
  }
  return ctx;
}

class FakeMediaAudio {
  constructor() {
    this.currentTime = 0;
    this.paused = true;
    this.attrs = {};
    this._src = "";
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
  load() {}
  async play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
}

test("audio settings clamp, migrate legacy listen volume and persist cleanly", () => {
  assert.deepEqual(cleanAudioSettings({}), AUDIO_DEFAULTS);
  assert.deepEqual(cleanAudioSettings({ masterVolume: 2, musicVolume: -3, effectsVolume: "0.4" }), {
    muted: false,
    masterVolume: 1,
    musicVolume: 0,
    effectsVolume: 0.4,
  });
  assert.deepEqual(cleanAudioSettings({ muted: true, listenVolume: 0.7 }), {
    muted: true,
    masterVolume: AUDIO_DEFAULTS.masterVolume,
    musicVolume: 0.7,
    effectsVolume: AUDIO_DEFAULTS.effectsVolume,
  });
  assert.equal(cleanAudioSettings({ musicVolume: "bad", listenVolume: 0.6 }).musicVolume, 0.6);
  assert.equal(cleanAudioSettings({ masterVolume: "", effectsVolume: null }).masterVolume, 1);
  assert.equal(cleanAudioSettings({ masterVolume: NaN, effectsVolume: undefined }).effectsVolume, AUDIO_DEFAULTS.effectsVolume);

  const merged = mergeAudioSettings({ muted: true, masterVolume: 0.5, musicVolume: 0.4, effectsVolume: 0.3 }, { listenVolume: 0.8 });
  assert.equal(merged.muted, true);
  assert.equal(merged.masterVolume, 0.5);
  assert.equal(merged.musicVolume, 0.8);
  assert.equal(merged.effectsVolume, 0.3);
  const persisted = cleanAudioSettings(JSON.parse(JSON.stringify(merged)));
  assert.deepEqual(persisted, merged);
  assert.equal(mergeAudioSettings(merged, { masterVolume: "bad" }).masterVolume, 0.5);
});

test("default gain staging is louder than legacy effects with bounded headroom and a limiter", () => {
  const gains = effectiveMixGains(AUDIO_DEFAULTS);
  assert.equal(gains.master, 1);
  assert.equal(gains.music, AUDIO_DEFAULTS.musicVolume);
  assert.equal(gains.effects, AUDIO_DEFAULTS.effectsVolume);
  assert.ok(gains.effects > LEGACY_EFFECTS_GAIN * 2, "default effects bus should be meaningfully louder than 0.35");
  assert.ok(gains.effects <= 1);
  assert.ok(gains.music > 0.7 && gains.music <= 1, "default music bus should be louder than the old 0.7 ceiling");
  assert.deepEqual(effectiveMixGains({ ...AUDIO_DEFAULTS, muted: true }), { master: 0, music: 0, effects: 0 });
  assert.deepEqual(effectiveMixGains({ masterVolume: 5, musicVolume: 5, effectsVolume: 5 }), { master: 1, music: 1, effects: 1 });
  assert.ok(AUDIO_LIMITER.threshold < 0 && AUDIO_LIMITER.ratio >= 12, "limiter must catch peaks below full scale");
});

test("audio mixer wires master, music and effects buses through one limiter", () => {
  const ctx = fakeContext();
  const mixer = createAudioMixer(ctx, { masterVolume: 0.8, musicVolume: 0.5, effectsVolume: 0.4 }, { smoothSeconds: 0.05 });
  assert.equal(mixer.limited, true);
  assert.equal(mixer.fallbackHeadroom, 1);
  assert.equal(mixer.master.gain.value, 0.8);
  assert.equal(mixer.music.gain.value, 0.5);
  assert.equal(mixer.effects.gain.value, 0.4);
  assert.deepEqual(mixer.music.connections, [mixer.master]);
  assert.deepEqual(mixer.effects.connections, [mixer.master]);
  assert.deepEqual(mixer.master.connections, [mixer.limiter]);
  assert.deepEqual(mixer.limiter.connections, [ctx.destination]);
  assert.equal(mixer.limiter.threshold.value, AUDIO_LIMITER.threshold);
  assert.equal(mixer.limiter.knee.value, AUDIO_LIMITER.knee);
  assert.equal(mixer.limiter.ratio.value, AUDIO_LIMITER.ratio);
  assert.equal(mixer.limiter.attack.value, AUDIO_LIMITER.attack);
  assert.equal(mixer.limiter.release.value, AUDIO_LIMITER.release);

  mixer.update({ masterVolume: 2, musicVolume: -1, effectsVolume: 0.25 });
  assert.equal(mixer.master.gain.value, 1);
  assert.equal(mixer.music.gain.value, 0);
  assert.equal(mixer.effects.gain.value, 0.25);
  assert.ok(mixer.master.gain.calls.some((call) => call.type === "target" && call.constant === 0.05));
  mixer.update({ muted: true }, { immediate: true });
  assert.equal(mixer.master.gain.value, 0);
  assert.equal(mixer.settings.muted, true);
  mixer.dispose();
  for (const node of [mixer.master, mixer.music, mixer.effects, mixer.limiter]) assert.equal(node.disconnected, true);
  assert.equal(createAudioMixer(null), null);
  assert.equal(createAudioMixer({}), null);
});

test("audio mixer falls back safely when a compressor is unavailable", () => {
  const ctx = fakeContext({ limiter: false });
  const mixer = createAudioMixer(ctx, { masterVolume: 0.8, musicVolume: 0.5, effectsVolume: 0.4 });
  assert.equal(mixer.limited, false);
  assert.equal(mixer.limiter, null);
  assert.equal(mixer.fallbackHeadroom, FALLBACK_MASTER_HEADROOM);
  assert.equal(mixer.master.gain.value, 0.8 * FALLBACK_MASTER_HEADROOM);
  assert.deepEqual(mixer.master.connections, [ctx.destination]);
  mixer.update({ masterVolume: 1 });
  assert.equal(mixer.master.gain.value, FALLBACK_MASTER_HEADROOM);
  mixer.dispose();
});

test("sound effects and preview cue route through persistent mixer buses and mute cleanly", async () => {
  assert.equal(typeof globalThis.window, "undefined");
  sound.configureAudio({});
  const unavailable = await sound.playPreviewCue();
  assert.deepEqual(unavailable, { ok: false, reason: "audio_unavailable" });

  const created = [];
  class FakeAudioContext {
    constructor() {
      const ctx = fakeContext();
      created.push(ctx);
      return ctx;
    }
  }
  globalThis.window = { AudioContext: FakeAudioContext };
  try {
    sound.startSound(false);
    const ctx = sound.audioContext();
    assert.equal(created.length, 1);
    assert.equal(ctx, created[0]);
    assert.deepEqual(sound.getAudioSettings(), AUDIO_DEFAULTS);
    assert.equal(sound.audioMixerState().limited, true);
    const limiter = ctx.nodes.find((node) => node.kind === "compressor");
    const master = ctx.nodes.find((node) => node.kind === "gain" && node.connections.includes(limiter));
    const musicBus = sound.musicDestination(ctx);
    const effectsBus = sound.effectsDestination(ctx);
    assert.ok(master && musicBus && effectsBus);
    assert.deepEqual(musicBus.connections, [master]);
    assert.deepEqual(effectsBus.connections, [master]);
    assert.equal(master.gain.value, AUDIO_DEFAULTS.masterVolume);
    assert.equal(musicBus.gain.value, AUDIO_DEFAULTS.musicVolume);
    assert.equal(effectsBus.gain.value, AUDIO_DEFAULTS.effectsVolume);
    assert.equal(sound.musicDestination({}), null);

    sound.setMuted(true);
    assert.equal(sound.muted, true);
    assert.equal(master.gain.value, 0);
    assert.deepEqual(await sound.playPreviewCue(), { ok: false, reason: "muted" });
    const mutedOscillators = ctx.oscillators.length;
    sound.play("say");
    assert.equal(ctx.oscillators.length, mutedOscillators, "muted effects must not schedule audio");

    sound.setMuted(false);
    assert.equal(master.gain.value, AUDIO_DEFAULTS.masterVolume);
    sound.applyAudioSettings({ masterVolume: 2, musicVolume: -1, effectsVolume: 0.5 });
    assert.deepEqual(sound.getAudioSettings(), {
      muted: false,
      masterVolume: 1,
      musicVolume: 0,
      effectsVolume: 0.5,
    });
    assert.equal(master.gain.value, 1);
    assert.equal(musicBus.gain.value, 0);
    assert.equal(effectsBus.gain.value, 0.5);

    sound.configureAudio({});
    const beforeEffects = ctx.oscillators.length;
    sound.play("rivet");
    assert.equal(ctx.oscillators.length, beforeEffects + 3);
    const effectGains = ctx.nodes.filter(
      (node) => node.kind === "gain" && node !== master && node !== musicBus && node !== effectsBus,
    );
    assert.ok(effectGains.slice(-3).every((node) => node.connections[0] === effectsBus));

    const beforePreview = ctx.oscillators.length;
    const preview = await sound.playPreviewCue();
    assert.deepEqual(preview, { ok: true });
    assert.equal(ctx.oscillators.length, beforePreview + 4);
    const previewGains = ctx.nodes
      .filter((node) => node.kind === "gain" && node !== master && node !== musicBus && node !== effectsBus)
      .slice(-4);
    assert.ok(previewGains.some((node) => node.connections[0] === effectsBus));
    assert.ok(previewGains.some((node) => node.connections[0] === musicBus));
    const sourcePeak = previewGains.reduce((sum, node) => sum + (node.gain.peak ?? 0), 0);
    assert.ok(sourcePeak <= 1, `preview source peak ${sourcePeak} exceeds headroom`);

    const spatial = new SpatialStorefrontAudio({
      position: { x: 5, y: 2, z: -10 },
      allowedOrigins: new Set(["https://media.hive.example"]),
      contextFactory: () => ctx,
      unlock: async () => true,
      AudioCtor: FakeMediaAudio,
      volume: 0.7,
      consent: false,
    });
    const loaded = await spatial.load({
      track: { id: "track-1", title: "One", artist: "Grommet", streamUrl: "https://media.hive.example/1" },
      playing: true,
      consent: true,
    });
    assert.equal(loaded, true);
    assert.equal(spatial.gainNode.connections[0], musicBus);
    assert.equal(spatial.update({ distance: 3, consent: true, muted: false, volume: 0.7 }), 0.7);
    spatial.dispose();

    ctx.state = "suspended";
    const unlocked = await sound.playPreviewCue();
    assert.deepEqual(unlocked, { ok: true });
    assert.equal(ctx.state, "running");
  } finally {
    delete globalThis.window;
  }
});

test("spatial storefront audio keeps distance fade and falls back when no shared mixer exists", async () => {
  const ctx = fakeContext();
  const audio = new SpatialStorefrontAudio({
    position: { x: 5, y: 2, z: -10 },
    allowedOrigins: new Set(["https://media.hive.example"]),
    contextFactory: () => ctx,
    unlock: async () => true,
    AudioCtor: FakeMediaAudio,
    volume: 0.7,
    consent: false,
  });
  const loaded = await audio.load({
    track: { id: "track-1", title: "One", artist: "Grommet", streamUrl: "https://media.hive.example/1" },
    playing: true,
    consent: true,
  });
  assert.equal(loaded, true);
  assert.equal(audio.gainNode.connections[0], ctx.destination);
  assert.equal(audio.update({ distance: 3, consent: true, muted: false, volume: 0.7 }), 0.7);
  assert.equal(audio.update({ distance: 30, consent: true, muted: false, volume: 0.7 }), 0);
  const mid = audio.update({ distance: 16, consent: true, muted: false, volume: 0.7 });
  assert.ok(mid > 0 && mid < 0.7, `distance fade regressed at 16m: ${mid}`);
  assert.equal(audio.update({ distance: 3, consent: false, muted: false, volume: 0.7 }), 0);
  assert.equal(audio.update({ distance: 3, consent: true, muted: true, volume: 0.7 }), 0);
  audio.dispose();
});

test("storefront music delegates global volume to the mixer while preserving its own setting", () => {
  const updates = [];
  class RecordingAudio {
    constructor() {
      this.volume = 1;
      this.setVolumes = [];
      this.loaded = false;
      this.lastError = null;
      this.lastTargetGain = 0;
      this.lastDistance = Infinity;
      this.position = { x: 0, y: 4, z: 0 };
    }
    setVolume(value) {
      this.volume = value;
      this.setVolumes.push(value);
    }
    async unlockContext() {
      return true;
    }
    setConsent() {}
    async load() {
      this.loaded = true;
      return true;
    }
    unload() {
      this.loaded = false;
    }
    update({ distance, volume }) {
      updates.push({ distance, volume });
      this.lastDistance = distance;
      return this.lastTargetGain;
    }
    dispose() {}
  }
  const changes = [];
  const audio = new RecordingAudio();
  const music = new StorefrontMusic({
    config: { HIVE_LIBRARY: { ENABLED: true, MEDIA_ORIGINS: [] } },
    speakerPosition: { x: 0, y: 4, z: 0 },
    getSession: () => null,
    initialSettings: { volume: 0.6, consent: false, shared: true },
    audio,
    externalVolume: true,
    library: { async list() { return { ok: true, active: true, releases: [], total: 0, page: 1, pageSize: 12, totalPages: 1 }; } },
    onSettingsChange: (settings) => changes.push(settings),
    now: () => 1000,
  });
  music.tick({ position: { x: 0, z: 2 }, now: 1000 });
  assert.equal(updates.at(-1).volume, 1);
  assert.equal(music.view().volume, 0.6);
  music.setVolume(0.4);
  assert.equal(audio.volume, 1);
  assert.equal(music.view().volume, 0.4);
  assert.equal(changes.at(-1).volume, 0.4);
  music.tick({ position: { x: 0, z: 2 }, now: 1000 });
  assert.equal(updates.at(-1).volume, 1);
  music.dispose();
});
