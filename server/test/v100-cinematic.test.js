// filename: server/test/v100-cinematic.test.js
// Rules for the Cinematic renderer (issue #70): budgets, support, stepping
// down, weather moods and the Resonance Storm. The drawing itself is checked in
// real browsers by scripts/two-browser.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CALM_MOOD, GUARD, LAB_SHOTS, LIMITS, STORM, TIERS, boltSegments, budgetFor, bufferMegabytes, cinematicSupport, cleanRenderer, createGuard,
  easeMood, fallbackText, mixMood, moodFor, percentiles, shotCamera, startTier, stepGuard, stormFlash, stormLevel, stormStrikes,
} from "../../js/cinematic-core.js";
import { featureEnabled } from "../../js/environment.js";
import { WeatherView } from "../../js/weather.js";

test("Classic is the default, whatever was saved", () => {
  for (const bad of [undefined, null, "", "CINEMATIC", 1, {}, "webgpu"]) assert.equal(cleanRenderer(bad), "classic");
  assert.equal(cleanRenderer("cinematic"), "cinematic");
  assert.equal(featureEnabled({}, "CINEMATIC"), false, "the toggle is hidden until a town turns it on");
});

test("every budget stays under the hard limits and phones cost less than desktops", () => {
  for (const tier of TIERS) {
    const desktop = budgetFor(tier);
    const phone = budgetFor(tier, { touch: true });
    for (const b of [desktop, phone]) {
      assert.equal(b.particles, b.field * b.field);
      assert.ok(b.particles <= LIMITS.particles && b.lamps <= LIMITS.lamps && b.shaftSteps <= LIMITS.shaftSteps && b.mirrorSteps <= LIMITS.mirrorSteps && b.bloomLevels <= LIMITS.bloomLevels);
    }
    assert.ok(phone.particles < desktop.particles);
    assert.ok(bufferMegabytes(1170, 2532, phone) < bufferMegabytes(1170, 2532, desktop) || phone.samples === desktop.samples);
  }
  for (let i = 1; i < TIERS.length; i++) assert.ok(budgetFor(TIERS[i]).particles > budgetFor(TIERS[i - 1]).particles);
  assert.equal(budgetFor("nonsense").tier, "medium");
  assert.equal(startTier("auto"), "medium");
  assert.equal(startTier("high"), "high");
});

test("only missing GPU features say no; a phone is never a reason", () => {
  const good = { webgl2: true, colorBufferFloat: true, vertexTextures: 16, maxTextureSize: 4096 };
  assert.deepEqual(cinematicSupport(good), { ok: true, reason: null, fullFloat: true });
  assert.deepEqual(cinematicSupport({ ...good, touch: true, width: 320, userAgent: "iPhone" }), { ok: true, reason: null, fullFloat: true });
  assert.equal(cinematicSupport({ ...good, colorBufferFloat: false, colorBufferHalfFloat: true }).fullFloat, false);
  for (const [patch, reason] of [[{ webgl2: false }, "webgl2"], [{ colorBufferFloat: false }, "hdr"], [{ vertexTextures: 0 }, "vertex-textures"], [{ maxTextureSize: 1024 }, "texture-size"]]) {
    const got = cinematicSupport({ ...good, ...patch });
    assert.equal(got.ok, false);
    assert.equal(got.reason, reason);
    assert.match(fallbackText(reason), /You're on Classic now/);
  }
  assert.equal(cinematicSupport().ok, false);
});

const run = (guard, dtMs, seconds, more = {}) => {
  const said = [];
  for (let t = 0; t < seconds * 1000; t += dtMs) {
    const got = stepGuard(guard, { dtMs, ...more });
    if (got) said.push(got);
  }
  return said;
};

test("a slow device steps down one tier at a time, then goes back to Classic once", () => {
  const guard = createGuard("high");
  assert.deepEqual(run(guard, 60, 60), ["step", "step", "giveup"]);
  assert.equal(guard.tier, "low");
  assert.deepEqual(run(guard, 60, 60), [], "it doesn't nag");
});

test("smooth, capped, hidden and stuttering frames never step down", () => {
  for (const [ms, more] of [[16.7, {}], [33.4, {}], [60, { hidden: true }], [400, {}], [60, { atFloor: false }]]) {
    const guard = createGuard("high");
    assert.deepEqual(run(guard, ms, 60, more), [], `${ms} ms ${JSON.stringify(more)}`);
  }
  const guard = createGuard("medium");
  run(guard, 60, (GUARD.settleMs + GUARD.windowMs - 500) / 1000);
  run(guard, 10, 5);
  assert.deepEqual(run(guard, 60, 1), [], "a short bad patch is forgiven");
  assert.equal(stepGuard(guard, { dtMs: NaN }), null);
});

test("weather sets the mood without inventing any", () => {
  assert.equal(moodFor(null).falling, "dust");
  assert.equal(moodFor(null, { winter: true }).falling, "snow");
  assert.equal(moodFor({ type: "rain", intensity: 1 }).falling, "rain");
  assert.equal(moodFor({ type: "rain", intensity: 1 }).wet, 1);
  assert.equal(moodFor({ type: "rain", intensity: 1 }, { winter: true }).wet, 0, "winter rain falls as snow, and streets stay dry");
  assert.ok(moodFor({ type: "thunder", intensity: 1 }).storm > moodFor({ type: "rain", intensity: 1 }).storm);
  const below = moodFor({ type: "thunder", intensity: 1 }, { below: true });
  assert.equal(below.falling, "dust");
  assert.equal(below.storm + below.wet, 0, "no storm underground");
  for (const type of ["clear", "clouds", "rain", "snow", "fog", "wind", "thunder", "frogs", undefined])
    for (const intensity of [undefined, -5, 0, 0.5, 1, 99, NaN]) {
      const m = moodFor({ type, intensity, wind: { speed: 1e9, direction: NaN } });
      for (const k of ["amount", "cover", "storm", "wet"]) assert.ok(m[k] >= 0 && m[k] <= 1, `${type} ${intensity} ${k}`);
      assert.ok(Math.hypot(m.wind.x, m.wind.z) < 16);
    }
});

test("weather rolls in: rain thins out before snow starts", () => {
  let m = moodFor({ type: "rain", intensity: 1 });
  const snow = moodFor({ type: "snow", intensity: 1 });
  let least = 1;
  for (let i = 0; i < 1200; i++) {
    const next = easeMood(m, snow, 1 / 60);
    if (next.falling !== m.falling) least = m.amount;
    m = next;
  }
  assert.ok(least < 0.05, "never swapped mid-downpour");
  assert.equal(m.falling, "snow");
  assert.ok(Math.abs(m.amount - snow.amount) < 0.01);
  assert.equal(easeMood(CALM_MOOD, snow, 0.016, 0).cover, snow.cover, "and at once when asked");
  assert.deepEqual(mixMood(snow, snow, 0.5).cover, snow.cover);
});

test("the Resonance Storm is the same storm every time, and ends", () => {
  assert.deepEqual(stormStrikes(70), stormStrikes(70));
  assert.notDeepEqual(stormStrikes(70), stormStrikes(71));
  assert.equal(stormLevel(0), 0);
  assert.equal(stormLevel(STORM.calm), 0);
  assert.equal(stormLevel((STORM.gather + STORM.peak) / 2), 1);
  for (const s of stormStrikes(70)) assert.ok(s.at >= STORM.gather && s.at < STORM.calm && s.from !== s.to && s.power <= 1);
});

test("flashes never come faster than three a second, for any seed", () => {
  for (let seed = 0; seed < 400; seed++) {
    const strikes = stormStrikes(seed);
    for (let i = 3; i < strikes.length; i++) assert.ok(strikes[i].at - strikes[i - 3].at >= 1, `seed ${seed}`);
  }
});

test("reduced flashes means one steady glow", () => {
  const strikes = stormStrikes(70);
  let biggest = 0;
  let before = stormFlash(strikes, 0, { calm: true });
  for (let t = 0; t < STORM.calm; t += 1 / 60) {
    const now = stormFlash(strikes, t, { calm: true });
    assert.ok(now <= 0.1);
    biggest = Math.max(biggest, Math.abs(now - before));
    before = now;
  }
  assert.ok(biggest < 0.001, "it never jumps");
  assert.ok(stormFlash(strikes, strikes[0].at + 0.01) > 0.3, "without it, there are strikes");
});

test("bolts are finite, bounded, repeatable and join their ends", () => {
  const a = [-15, 15.6, -15];
  const b = [15, 15.6, 15];
  const bolt = boltSegments(a, b, 9);
  assert.deepEqual(bolt, boltSegments(a, b, 9));
  assert.equal(bolt.length % 7, 0);
  assert.ok(bolt.length / 7 <= LIMITS.boltPoints + 64);
  assert.ok(bolt.every(Number.isFinite));
  assert.deepEqual(bolt.slice(0, 3), a);
  assert.deepEqual(bolt.slice(63 * 7 + 3, 63 * 7 + 6), b);
});

test("the lab's cameras repeat exactly", () => {
  assert.equal(new Set(LAB_SHOTS.map((s) => s.id)).size, 4);
  for (const s of LAB_SHOTS) {
    assert.deepEqual(shotCamera(s, 0), [...s.from]);
    assert.deepEqual(shotCamera(s, 3.3), shotCamera(s, 3.3));
  }
  assert.deepEqual(percentiles([]), { samples: 0, median: 0, p95: 0, p99: 0, fps: 0 });
  assert.equal(percentiles([10, 10, 10, 50]).median, 10);
});

test("with the overlay off, weather draws nothing on it but still keeps time for thunder", () => {
  globalThis.addEventListener ??= () => {};
  globalThis.window ??= { innerWidth: 100, innerHeight: 100, devicePixelRatio: 1 };
  globalThis.document ??= { hidden: false };
  let strokes = 0;
  let thunder = 0;
  const ctx = new Proxy({}, { get: (_t, k) => () => { if (k === "stroke") strokes++; }, set: () => true });
  const canvas = { style: {}, classList: { remove() {}, toggle() {} }, getContext: () => ctx };
  const flash = { style: {} };
  let now = 1000;
  const view = new WeatherView({ canvas, flash, now: () => now, onThunder: () => thunder++ });
  view.setWeather({ type: "thunder", intensity: 1, lightning: [1500] });
  view.update(now);
  assert.ok(strokes > 0, "Classic draws rain on the overlay");
  strokes = 0;
  view.setOverlay(false);
  assert.equal(canvas.hidden, true);
  now = 1600;
  view.update(now);
  assert.equal(strokes, 0);
  assert.equal(thunder, 1);
  assert.equal(flash.style.opacity, "0", "the renderer lights the sky instead");
  assert.ok(view.flashNow > 0.3);
});

test("theatre shelter suppresses Classic overlay without breaking Cinematic or thunder", () => {
  let strokes = 0, thunder = 0;
  const ctx = new Proxy({}, { get: (_t, k) => () => { if (k === "stroke") strokes++; }, set: () => true });
  const canvas = { style: {}, classList: { remove() {}, toggle() {} }, getContext: () => ctx };
  const flash = { style: {} };
  const view = new WeatherView({ canvas, flash, now: () => 1000, onThunder: () => thunder++ });
  view.setWeather({ type: "thunder", intensity: 1, lightning: [1500] });
  view.setSheltered(true);
  view.setOverlay(true);
  assert.equal(canvas.hidden, true);
  view.update(1600);
  assert.equal(strokes, 0);
  assert.equal(thunder, 1);
  assert.equal(flash.style.opacity, "0");
  view.setOverlay(false);
  view.setSheltered(false);
  assert.equal(canvas.hidden, true, "Cinematic still owns the weather");
  view.setOverlay(true);
  assert.equal(canvas.hidden, false);
  view.update(2000);
  assert.ok(strokes > 0);
});
