// filename: server/test/v100-cinematic-recovery.test.js
// Review follow-up for PR #75: whatever fails, and whenever, Classic must get
// its town back exactly as it was. A stand-in renderer fails on demand at every
// single step, so this needs no graphics chip. Also covers the lab's web address.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "../../vendor/three.js";

class FakeGL {
  getExtension() {
    return {};
  }
  getParameter() {
    return 8192;
  }
}
globalThis.WebGL2RenderingContext = FakeGL;
globalThis.document ??= {
  createElement: () => {
    const context = new Proxy({}, { get: (_t, k) => (k === "measureText" ? (text) => ({ width: String(text).length * 10 }) : k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
    return { width: 0, height: 0, getContext: () => context };
  },
};
const { World } = await import("../../js/world.js");
const { CinematicRenderer } = await import("../../js/cinematic.js");
const { LAB_LIMITS, TIERS, boundedNumber, labOptions, moodFor, safePixelRatio } = await import("../../js/cinematic-core.js");

/** Counts every call that could fail on a real chip and throws on the chosen one. */
function fakeRenderer() {
  const gl = new FakeGL();
  const r = {
    failAt: Infinity, count: 0, target: null, toneMapping: T.ACESFilmicToneMapping, autoClear: true, capabilities: { maxTextureSize: 4096 }, shadowMap: { needsUpdate: false },
    info: { autoReset: true, reset() {}, render: { calls: 1, triangles: 1 } },
    size: new T.Vector2(640, 360),
    step(what) {
      if (++r.count === r.failAt) throw new Error(`injected at ${what}`);
    },
    getContext: () => gl,
    getDrawingBufferSize: (v) => {
      r.step("size");
      return v.copy(r.size);
    },
    setRenderTarget(t) {
      if (t) r.step("target"); // handing the canvas back is the recovery itself
      r.target = t;
    },
    getRenderTarget: () => r.target,
    render: () => r.step("draw"),
  };
  return r;
}
const makePmrem = (r) => ({
  fromScene() {
    // The real one changes these while it works, and doesn't put them back if it throws.
    const { toneMapping, autoClear } = r;
    r.toneMapping = T.NoToneMapping;
    r.autoClear = false;
    r.step("environment");
    Object.assign(r, { toneMapping, autoClear });
    return { texture: new T.Texture(), dispose() {} };
  },
  dispose() {},
});

/** Everything Classic draws with, as plain values. */
function look(world, scene, renderer) {
  const u = world.skyMat.uniforms;
  const parts = [];
  scene.traverse((o) => parts.push([o.uuid, o.visible, o.material?.uuid ?? null, o.material?.opacity ?? null]));
  return JSON.stringify({
    parts,
    sun: [world.sun.intensity, world.sun.color.toArray()],
    hemi: [world.hemi.intensity, world.hemi.color.toArray(), world.hemi.groundColor.toArray()],
    fog: [scene.fog.color.toArray(), scene.fog.near, scene.fog.far],
    sky: [u.top.value.toArray(), u.low.value.toArray(), u.glow.value.toArray(), u.sun.value.toArray(), u.night.value],
    environment: scene.environment?.uuid ?? null,
    environmentIntensity: scene.environmentIntensity,
    renderer: [renderer.toneMapping, renderer.autoClear, renderer.info.autoReset, renderer.target],
  });
}

const eye = new T.Vector3(0, 3, 24);
function town(month) {
  const scene = new T.Scene();
  const world = new World(scene, { touch: true, month });
  world.update(60, eye, eye); // night, so every glow in town is on
  const camera = new T.PerspectiveCamera(58, 16 / 9, 0.1, 600);
  camera.position.copy(eye);
  camera.updateMatrixWorld();
  return { scene, world, camera };
}
const storm = { ...moodFor({ type: "thunder", intensity: 1, wind: { speed: 5, direction: 30 } }) };

for (const month of [5, 11])
  test(`a failure at any step of a frame leaves Classic untouched (${month === 5 ? "summer" : "winter"})`, () => {
    const { scene, world, camera } = town(month);
    const renderer = fakeRenderer();
    const before = look(world, scene, renderer);
    const frame = { dt: 0.016, now: 60, night: 1 };

    // First, how many chances to fail are there?
    const make = () => {
      const cine = new CinematicRenderer({ renderer, scene, world, tier: "high", makePmrem });
      cine.mood = storm;
      cine.flash.level = 0.9;
      cine.attach();
      return cine;
    };
    let cine = make();
    const attached = look(world, scene, renderer);
    renderer.count = 0;
    cine.render(camera, frame);
    const steps = renderer.count;
    assert.ok(steps > 25, `only ${steps} steps`);
    cine.dispose();
    assert.equal(look(world, scene, renderer), before, "a clean run puts everything back");

    for (let k = 1; k <= steps; k++) {
      cine = make();
      renderer.count = 0;
      renderer.failAt = k;
      assert.throws(() => cine.render(camera, frame), /injected/, `step ${k} of ${steps}`);
      renderer.failAt = Infinity;
      const lights = (s) => JSON.stringify([JSON.parse(s).sun, JSON.parse(s).hemi, JSON.parse(s).fog, JSON.parse(s).sky, JSON.parse(s).renderer.slice(0, 2)]);
      assert.equal(lights(look(world, scene, renderer)), lights(attached), `step ${k}: borrowed values came back with the throw itself`);
      assert.ok(cine.shared.flash.value === 0.9 || k === 1 || cine.shared.flash.value === 0, "the flash override doesn't stick");
      cine.dispose();
      assert.equal(look(world, scene, renderer), before, `step ${k}: Classic is whole`);
    }
  });

test("a failure while changing tier or size leaves Classic untouched", () => {
  const { scene, world, camera } = town(11);
  const renderer = fakeRenderer();
  const before = look(world, scene, renderer);
  for (const change of [(c) => c.setTier("low"), (c) => c.resize()]) {
    const cine = new CinematicRenderer({ renderer, scene, world, tier: "high", makePmrem });
    cine.attach();
    cine.render(camera, { now: 60, night: 1 });
    renderer.count = 0;
    renderer.failAt = 1;
    assert.throws(() => change(cine), /injected/);
    renderer.failAt = Infinity;
    cine.dispose();
    assert.equal(look(world, scene, renderer), before);
  }
});

test("a failure while starting up leaves nothing behind", () => {
  const { scene, world } = town(5);
  const renderer = fakeRenderer();
  const before = look(world, scene, renderer);
  renderer.failAt = 1;
  assert.throws(() => new CinematicRenderer({ renderer, scene, world, makePmrem }), /injected/);
  renderer.failAt = Infinity;
  assert.throws(() => new CinematicRenderer({ renderer, scene, world, makePmrem: () => { throw new Error("no pmrem"); } }), /no pmrem/);
  assert.equal(look(world, scene, renderer), before);

  // Half-way through switching on, too.
  const cine = new CinematicRenderer({ renderer, scene, world, makePmrem });
  const { add } = scene;
  scene.add = () => { throw new Error("injected at attach"); };
  assert.throws(() => cine.attach(), /attach/);
  scene.add = add;
  assert.equal(cine.attached, false);
  assert.equal(look(world, scene, renderer), before);
  cine.dispose();
});

test("switching tiers over and over never leaks a swap", () => {
  const { scene, world, camera } = town(11);
  const renderer = fakeRenderer();
  const before = look(world, scene, renderer);
  const cine = new CinematicRenderer({ renderer, scene, world, makePmrem });
  cine.attach();
  for (let i = 0; i < 12; i++) {
    cine.setTier(TIERS[i % 3]);
    renderer.size.set(300 + i * 50, 200 + i * 20);
    cine.resize();
    cine.render(camera, { now: 60, night: 1, below: i % 4 === 3 });
  }
  cine.dispose();
  cine.dispose();
  assert.equal(look(world, scene, renderer), before);
});

test("effect buffers never go past the chip's own limit", () => {
  const { scene, world } = town(5);
  const renderer = fakeRenderer();
  renderer.size.set(30_000, 200);
  const cine = new CinematicRenderer({ renderer, scene, world, makePmrem });
  assert.ok(cine.width <= 4096 && cine.height <= 4096);
  cine.dispose();
});

test("the game sends every Cinematic step through the same way out", () => {
  const main = readFileSync(new URL("../../js/main.js", import.meta.url), "utf8");
  for (const call of ["setTier(", "resize()", "render(camera"]) {
    const uses = main.split("\n").filter((l) => new RegExp(`\\b(cine|c)\\.${call.replace(/[()]/g, "\\$&")}`).test(l));
    assert.ok(uses.length > 0, call);
    for (const line of uses) assert.match(line, /tryCinematic\(/, line.trim());
  }
});

// ---------- The lab's web address ----------

const parse = (search) => labOptions(search, { devicePixelRatio: 2 });

test("nothing in the address can hang the lab or ask for a giant canvas", () => {
  const evil = ["Infinity", "-Infinity", "NaN", "1e999", "1e308", "-1e308", "-1", "0", "", " ", "abc", "1,5", "0x7fffffff", "9999999999999999999", "[]", "null", "1e-320"];
  for (const v of evil) {
    const o = parse(`?still=1&ratio=${encodeURIComponent(v)}&warm=${encodeURIComponent(v)}&t=${encodeURIComponent(v)}`);
    assert.ok(Number.isInteger(o.warm) && o.warm >= 1 && o.warm <= LAB_LIMITS.warm, `warm=${v} gave ${o.warm}`);
    assert.ok(o.ratio >= 0.25 && o.ratio <= LAB_LIMITS.ratio, `ratio=${v} gave ${o.ratio}`);
    assert.ok(o.t >= 0 && o.t <= LAB_LIMITS.seconds, `t=${v} gave ${o.t}`);
    for (const [w, h] of [[390, 844], [1920, 1080], [7680, 4320], [100_000, 3], [1, 1], [0, 0]]) {
      const r = safePixelRatio(w, h, o.ratio);
      assert.ok(r > 0 && w * r <= LAB_LIMITS.axis + 1 && h * r <= LAB_LIMITS.axis + 1 && w * h * r * r <= LAB_LIMITS.pixels + 1, `${w}x${h} at ${v} gave ${r}`);
    }
  }
  for (const wanted of [Infinity, NaN, -4, undefined, "2"]) assert.ok(safePixelRatio(1280, 720, wanted) <= LAB_LIMITS.ratio);
  assert.ok(safePixelRatio(4000, 100, 3, { maxAxis: 2048 }) * 4000 <= 2048.01, "a smaller chip's limit wins");
});

test("ordinary addresses still mean what they did", () => {
  const plain = parse("?still=1");
  assert.deepEqual([plain.warm, plain.t, plain.ratio, plain.shot, plain.view, plain.tier, plain.still, plain.calm], [12, 0, 1.5, "storm", "split", "high", true, false]);
  const set = parse("?shot=snow&view=cinematic&tier=low&ratio=1&t=31.06&warm=5&calm=1");
  assert.deepEqual([set.warm, set.t, set.ratio, set.shot, set.view, set.tier, set.still, set.calm], [5, 31.06, 1, "snow", "cinematic", "low", false, true]);
  const odd = parse("?shot=__proto__&view=webgpu&tier=ultra");
  assert.deepEqual([odd.shot, odd.view, odd.tier], ["storm", "split", "high"]);
  assert.equal(safePixelRatio(1280, 720, 1), 1);
  assert.equal(boundedNumber("7.6", { min: 0, max: 10, fallback: 1, whole: true }), 8);
});

test("Public Works lights render in Cinematic before completion, after completion, and across tiers", async () => {
  const { PublicWorksView } = await import("../../js/public-works-view.js");
  const { PUBLIC_WORKS, publicWorksSnapshot, publicWorksMaterialTotals } = await import("../../js/public-works-core.js");
  const { scene, world, camera } = town(11);
  const works = new PublicWorksView(scene);
  const renderer = fakeRenderer();
  const cine = new CinematicRenderer({ renderer, scene, world, makePmrem });
  cine.attach();
  try {
    const now = Date.now();
    const project = publicWorksSnapshot(PUBLIC_WORKS, { delivered: publicWorksMaterialTotals(PUBLIC_WORKS.stages), completedAt: now });
    const state = { publicWorks: { available: true, projects: [project] } };
    assert.equal(project.completed, true);
    for (const tier of TIERS) {
      cine.setTier(tier);
      works.setQuality(tier);
      works.update(0.016, { now, night: 1, state: null });
      cine.extraLamps = works.lamps;
      assert.doesNotThrow(() => cine.render(camera, { now: 1, night: 1 }));
      assert.equal(works.lamps.length, 0, "unfinished site has no ceremony lights");
      works.update(0.016, { now, night: 1, state });
      cine.extraLamps = works.lamps;
      assert.equal(works.lamps.length, works.budget.lights);
      assert.ok(works.lamps.every((l) => [l.x, l.y, l.z, l.power, l.color.r, l.color.g, l.color.b].every(Number.isFinite) && l.power > 0));
      cine.render(camera, { now: 1, night: 1 });
      assert.ok(cine.shared.lampCount.value >= works.lamps.length);
      assert.deepEqual(cine.shared.lampAt.value[0].toArray(), [works.lamps[0].x, works.lamps[0].y, works.lamps[0].z, works.lamps[0].power]);
      // A malformed venue must not poison the uniforms or consume a lamp slot.
      cine.extraLamps = [[1, 2, 3], null, { x: 1, y: 2, z: NaN, power: 1, color: new T.Color() }, { x: 0, y: 0, z: 0, power: 0, color: new T.Color() }, ...works.lamps];
      assert.doesNotThrow(() => cine.render(camera, { now: 1, night: 1 }));
      assert.deepEqual(cine.shared.lampAt.value[0].toArray(), [works.lamps[0].x, works.lamps[0].y, works.lamps[0].z, works.lamps[0].power]);
    }
  } finally {
    cine.dispose();
    works.dispose();
  }
});

test("football starts with non-indexed face colours without a conversion warning", async () => {
  const { Ball } = await import("../../js/ball.js");
  const warn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const ball = new Ball(new T.Scene(), null, { x: 0, y: 0, z: 0 });
    const geometry = ball.mesh.geometry;
    assert.equal(geometry.index, null);
    assert.equal(geometry.attributes.color.count, geometry.attributes.position.count);
    assert.ok(!warnings.some((line) => line.includes("already non-indexed")));
  } finally {
    console.warn = warn;
  }
});
