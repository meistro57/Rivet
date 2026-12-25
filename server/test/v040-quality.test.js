// filename: server/test/v040-quality.test.js
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../../vendor/three.js";
import {
  DEFAULT_QUALITY,
  QUALITY_MODES,
  classifyFrame,
  cleanQuality,
  createGovernor,
  presetFor,
  stepGovernor,
} from "../../js/quality.js";
import { Avatar } from "../../js/avatar.js";
import { Train } from "../../js/train.js";

test("graphics presets are bounded, persisted values are validated, and Low lowers shadow cost first", () => {
  assert.equal(DEFAULT_QUALITY, "auto");
  assert.equal(cleanQuality("high"), "high");
  assert.equal(cleanQuality("nonsense"), "auto");
  assert.deepEqual(QUALITY_MODES, ["auto", "low", "medium", "high"]);

  const desktop = Object.fromEntries(
    QUALITY_MODES.map((mode) => [mode, presetFor(mode, { devicePixelRatio: 2, touch: false })]),
  );
  assert.equal(desktop.high.adaptive, false);
  assert.equal(desktop.high.maxPixelRatio, 2);
  assert.equal(desktop.high.minPixelRatio, 2);
  assert.equal(desktop.high.shadowMapSize, 2048);
  assert.equal(desktop.high.snowScale, 1);
  assert.ok(desktop.low.shadowMapSize < desktop.medium.shadowMapSize);
  assert.ok(desktop.medium.shadowMapSize < desktop.high.shadowMapSize);
  assert.ok(desktop.low.maxPixelRatio <= desktop.medium.maxPixelRatio);
  assert.ok(desktop.medium.maxPixelRatio <= desktop.high.maxPixelRatio);
  assert.equal(desktop.auto.adaptive, true);
  assert.ok(desktop.auto.minPixelRatio <= desktop.auto.maxPixelRatio);

  const touch = presetFor("low", { devicePixelRatio: 3, touch: true });
  assert.ok(touch.maxPixelRatio <= 1);
  assert.ok(touch.minPixelRatio <= touch.maxPixelRatio);
  for (const mode of QUALITY_MODES) {
    const mobile = presetFor(mode, { devicePixelRatio: 3, touch: true });
    const desktop = presetFor(mode, { devicePixelRatio: 3, touch: false });
    assert.ok(mobile.maxPixelRatio <= desktop.maxPixelRatio);
    assert.ok(mobile.shadowMapSize <= desktop.shadowMapSize);
    assert.ok(mobile.minPixelRatio <= mobile.maxPixelRatio);
  }
  const small = presetFor("medium", { devicePixelRatio: 0.5, touch: false });
  assert.ok(small.minPixelRatio <= small.maxPixelRatio);
});

test("frame classification ignores hidden tabs, pauses and stable 30fps caps", () => {
  assert.equal(classifyFrame(16.7), "fast");
  assert.equal(classifyFrame(33.3), "capped");
  assert.equal(classifyFrame(50), "slow");
  assert.equal(classifyFrame(500), "throttled");
  assert.equal(classifyFrame(16.7, { hidden: true }), "hidden");
  assert.equal(classifyFrame(0), "ignore");
});

test("adaptive governor degrades with hysteresis, recovers, and never leaves its bounds", () => {
  const capped = createGovernor({ minPixelRatio: 0.65, maxPixelRatio: 2, initial: 1 });
  for (let i = 0; i < 600; i++) stepGovernor(capped, { dtMs: 33.3 });
  assert.equal(capped.pixelRatio, 1, "stable 30fps must not degrade");
  assert.equal(capped.changed, false);

  const slow = createGovernor({ minPixelRatio: 0.65, maxPixelRatio: 2, initial: 1 });
  let degraded = 0;
  for (let i = 0; i < 200; i++) {
    stepGovernor(slow, { dtMs: 50 });
    if (slow.changed) degraded += 1;
  }
  assert.ok(degraded > 0, "sustained overload lowers resolution");
  assert.ok(slow.pixelRatio >= 0.65 - 1e-9);
  assert.ok(slow.pixelRatio < 1);

  // Capped 30fps neither recovers nor keeps degrading.
  const stable = slow.pixelRatio;
  for (let i = 0; i < 300; i++) stepGovernor(slow, { dtMs: 33.3 });
  assert.equal(slow.pixelRatio, stable);

  // Smooth frames recover upward after the recovery window, bounded by max.
  let recovered = 0;
  for (let i = 0; i < 500; i++) {
    stepGovernor(slow, { dtMs: 16.7 });
    if (slow.changed) recovered += 1;
  }
  assert.ok(recovered > 0, "headroom raises resolution back");
  assert.ok(slow.pixelRatio <= 2 + 1e-9);
  assert.ok(slow.pixelRatio > stable);
});

test("background throttling and hidden tabs never trigger a resolution drop", () => {
  const governor = createGovernor({ minPixelRatio: 0.65, maxPixelRatio: 2, initial: 1 });
  for (let i = 0; i < 50; i++) stepGovernor(governor, { dtMs: 1000 });
  assert.equal(governor.pixelRatio, 1);
  for (let i = 0; i < 50; i++) stepGovernor(governor, { dtMs: 16.7, hidden: true });
  assert.equal(governor.pixelRatio, 1);
});

test("avatar parts are batched per animated joint without losing looks or disposal", () => {
  for (const hat of [0, 1, 2, 3]) {
    const avatar = new Avatar("", { coat: hat, skin: hat % 5, hat }, false);
    let meshes = 0;
    avatar.root.traverse((o) => {
      if (o.isMesh) meshes += 1;
    });
    assert.ok(meshes <= 7, `hat ${hat} uses ${meshes} meshes`);
    assert.equal(avatar.arms.length, 2);
    assert.equal(avatar.legs.length, 2);
    assert.ok(avatar.head?.isGroup);
    assert.ok(avatar.body?.isGroup);
    avatar.animate(0.016, 2, false);
    assert.ok(avatar.arms[0].rotation.x !== 0 || avatar.arms[1].rotation.x !== 0);
  }
  const gilded = new Avatar("", { coat: 0, skin: 0, hat: 2 }, true);
  let gildedMeshes = 0;
  gilded.root.traverse((o) => {
    if (o.isMesh) gildedMeshes += 1;
  });
  assert.ok(gildedMeshes <= 7);
  gilded.setLook({ coat: 1, skin: 1, hat: 1 }, false);
  gilded.dispose();
  assert.equal(gilded.geometries.length, 0);
});

test("train cars are batched by compatible material while staying dynamic", () => {
  const scene = new T.Scene();
  const train = new Train(scene);
  assert.equal(train.cars.length, 3);
  for (const car of train.cars) {
    const meshes = car.group.children.filter((o) => o.isMesh);
    assert.ok(meshes.length <= 5, `car uses ${meshes.length} meshes`);
    assert.ok(meshes.every((m) => m.castShadow && m.receiveShadow));
    assert.ok(meshes.every((m) => m.material && m.geometry));
    const materials = new Set(meshes.map((m) => m.material.uuid));
    assert.ok(materials.size <= 5);
  }
  train.update(22);
  assert.equal(train.carAt(train.cars[0].x, train.cars[0].z), 0);
  assert.ok(train.cars.every((c) => Number.isFinite(c.x) && Number.isFinite(c.z)));
});
