// filename: lab/lab.js
// The Graphics Lab (issue #70): the same town, camera, light and people drawn by
// Classic and Cinematic, side by side. No sign-in, no network and no game: it
// can't reach the live town, and nothing here changes anyone's settings.
//
// For scripts: ?shot=storm&view=classic|cinematic|split&tier=high&t=21&still=1
// draws one repeatable frame and sets window.__LAB.ready.

import * as T from "../vendor/three.js";
import { World } from "../js/world.js";
import { Train } from "../js/train.js";
import { Avatar } from "../js/avatar.js";
import { WeatherView } from "../js/weather.js";
import { LAB_LIMITS, LAB_SHOTS, STORM, boundedNumber, getShot, labOptions, mixMood, moodFor, percentiles, safePixelRatio, shotCamera, fallbackText } from "../js/cinematic-core.js";
import { CinematicRenderer, detectSupport } from "../js/cinematic.js";
import { ResonanceStorm } from "../js/resonance-storm.js";

const $ = (id) => document.getElementById(id);
const touch = matchMedia("(pointer: coarse)").matches;
const options = labOptions(location.search, { touch, devicePixelRatio });
const { still } = options;
const canvas = $("view");

let renderer;
try {
  renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: still });
} catch {
  $("status").textContent = "This browser can't show 3D graphics. Try turning on hardware acceleration, or another browser.";
  throw new Error("WebGL is not available");
}
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
let pixelRatio = options.ratio;
const camera = new T.PerspectiveCamera(58, 1, 0.1, 600);

await Promise.race([
  Promise.all([document.fonts.load('700 60px "Barlow Condensed"'), document.fonts.load("600 40px Barlow")]),
  new Promise((r) => setTimeout(r, 2500)),
]).catch(() => {});

const support = detectSupport(renderer);
let { view, tier } = options;
if (!support.ok) view = "classic";
let split = 0.5;
let calm = options.calm || matchMedia("(prefers-reduced-motion: reduce)").matches;
let shot = getShot(options.shot);
let turn = 0;
let tilt = 0;

// ---------- Sets: one town per month, built when first needed ----------

const PEOPLE = {
  day: [[11.4, -26.4, -1.3, 0], [7.2, -24.6, 2.4, 2], [9.6, -34.6, 0.6, 1]],
  golden: [[13.2, -2.6, 1.3, 1], [11.8, -0.8, 1.7, 2]],
  snow: [[-17.6, -32.6, 0.3, 1], [-15.9, -31.9, -0.7, 0]],
  storm: [[-3.4, 21.5, Math.PI, 2], [3.2, 22.4, Math.PI - 0.3, 0], [4.6, 21.8, Math.PI, 3]],
};
const sets = new Map();
function stage(month) {
  if (sets.has(month)) return sets.get(month);
  const scene = new T.Scene();
  const world = new World(scene, { touch, month });
  world.setQuality({ shadowMapSize: touch ? 1024 : 2048, snowScale: 1 });
  world.setHatchVisible(false);
  const train = new Train(scene);
  const people = new T.Group();
  scene.add(people);
  const set = { scene, world, train, people, folk: [], cine: null, storm: null };
  sets.set(month, set);
  return set;
}
function cinematic(set) {
  if (set.cine || !support.ok) return set.cine;
  try {
    set.cine = new CinematicRenderer({ renderer, scene: set.scene, world: set.world, touch, tier });
  } catch (error) {
    dropCinematic(error);
  }
  return set.cine;
}
/** Something in Cinematic failed: put every set back as Classic has it, and say so. */
function dropCinematic(error) {
  console.error(error);
  support.ok = false;
  view = "classic";
  for (const s of sets.values()) {
    try {
      s.cine?.dispose();
    } catch {
      /* it may not have been finished */
    }
    s.cine = null;
  }
  renderer.setRenderTarget(null);
  buttons();
  $("status").textContent = fallbackText(error?.reason);
}
/** Runs one step of Cinematic. Returns false, on Classic, if it throws. */
function tryCinematic(step) {
  try {
    step();
    return true;
  } catch (error) {
    dropCinematic(error);
    return false;
  }
}

const weatherView = new WeatherView({ canvas: $("weather"), flash: $("flash"), getReducedFlash: () => calm, getQuality: () => "high", getTouch: () => touch, isMuted: () => true });

let set = null;
let started = 0;
function show(id) {
  shot = getShot(id);
  if (set) for (const a of set.folk) a.dispose();
  set = stage(shot.month);
  set.folk = PEOPLE[shot.id].map(([x, z, yaw, look], i) => {
    const a = new Avatar(["Mags", "Otis", "June"][i], { coat: (look * 3 + 1) % 8, skin: look + i, hat: look });
    a.root.position.set(x, set.world.physics.ground(x, z, 1), z);
    a.root.rotation.y = yaw;
    set.people.add(a.root);
    return a;
  });
  if (shot.storm && !set.storm) set.storm = new ResonanceStorm(set.scene);
  if (set.storm) set.storm.group.visible = Boolean(shot.storm);
  turn = tilt = 0;
  started = performance.now();
  if (set.cine && set.cine.budget.tier !== tier) tryCinematic(() => set.cine.setTier(tier));
  weatherView.setWeather(shot.storm ? { type: "thunder", intensity: 0.9, wind: { speed: 5 } } : shot.weather);
  buttons();
}

// ---------- Drawing ----------

const focus = new T.Vector3();
function resize() {
  // Worked out from the real window every time, so no address or window can ask for a giant canvas.
  pixelRatio = safePixelRatio(innerWidth, innerHeight, options.ratio, { maxAxis: renderer.capabilities.maxTextureSize });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 0.8 ? 72 : 58;
  camera.updateProjectionMatrix();
  tryCinematic(() => sets.forEach((s) => s.cine?.resize()));
  placeSplit();
}

/** Draws both sides (or one) at `t` seconds into the shot. */
function draw(t, dt, which = view) {
  const { scene, world, train, folk, storm } = set;
  const p = shotCamera(shot, t);
  camera.position.set(...p);
  camera.lookAt(...shot.look);
  camera.rotateY(turn);
  camera.rotateX(tilt);
  camera.updateMatrixWorld();
  focus.set(...shot.focus);
  const now = shot.clock + t * 0.2;
  train.update(22 + t);
  for (const a of folk) a.animate(dt, 0, false);
  const { night } = world.update(now, camera.position, focus);
  world.setHatchVisible(false);
  let mood = moodFor(shot.weather, { winter: world.winter });
  const px = (2 * Math.tan((camera.fov * Math.PI) / 360)) / (innerHeight * pixelRatio);
  if (shot.storm) {
    storm.update(t % (STORM.calm + 4), { calm, pixel: px });
    mood = mixMood(mood, moodFor({ type: "thunder", intensity: 1, wind: { speed: 6, direction: 25 } }), storm.level);
  }
  weatherView.weather && weatherView.update(performance.now(), dt);
  if (!shot.storm || !storm.level) $("flash").style.opacity = "0";
  const both = which === "split";
  $("weather").style.visibility = which === "cinematic" ? "hidden" : "";
  $("weather").style.clipPath = both ? `inset(0 ${(1 - split) * 100}% 0 0)` : "";
  const x = Math.round(innerWidth * split);
  if (which !== "cinematic") {
    set.cine?.detach();
    renderer.setRenderTarget(null);
    renderer.setScissorTest(both);
    if (both) renderer.setScissor(0, 0, x, innerHeight);
    renderer.render(scene, camera);
  }
  if (which !== "classic") {
    const cine = cinematic(set);
    if (cine) tryCinematic(() => {
      cine.attach();
      cine.mood = mood;
      cine.flash.level = shot.storm ? storm.flash : 0;
      cine.extraLamps = shot.storm ? storm.lamps : [];
      if (shot.storm && storm.strikeAt) cine.flash.dir.set(storm.strikeAt[0], 40, storm.strikeAt[2] - 40).normalize();
      renderer.setScissorTest(both);
      if (both) renderer.setScissor(x, 0, innerWidth - x, innerHeight);
      // The storm brings its own dark, so the clock's daylight fades with it.
      cine.render(camera, { dt, now: now + t, night: Math.max(night, shot.storm ? storm.level * 0.85 : 0) });
      if (both) cine.detach();
    });
  }
  renderer.setScissorTest(false);
}

// ---------- Benchmark ----------

let busy = false;
let report = null;

/** One at a time. Whatever happens, the lab is left ready to carry on. */
async function benchmark(frames = 60) {
  if (busy) throw new Error("A benchmark is already running");
  busy = true;
  $("bench").disabled = true;
  try {
    return await measure(boundedNumber(frames, { min: 1, max: LAB_LIMITS.frames, fallback: 60, whole: true }));
  } finally {
    set.cine?.detach();
    renderer.info.autoReset = true;
    busy = false;
    $("bench").disabled = false;
  }
}

async function measure(frames) {
  const gl = renderer.getContext();
  const out = [];
  const at = shot.storm ? 24 : 4;
  for (const which of support.ok ? ["classic", "cinematic"] : ["classic"]) {
    const began = performance.now();
    draw(at, 0.016, which);
    gl.finish();
    const first = performance.now() - began;
    for (let i = 0; i < 4; i++) draw(at + i / 60, 0.016, which);
    const times = [];
    renderer.info.autoReset = false;
    for (let i = 0; i < frames; i++) {
      renderer.info.reset();
      const t0 = performance.now();
      draw(at + i / 60, 1 / 60, which);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // really wait for the GPU
      times.push(performance.now() - t0);
      if (i % 6 === 5) await new Promise((r) => setTimeout(r));
    }
    if (which === "cinematic" && !set.cine) throw new Error("Cinematic stopped during the benchmark");
    const { calls, triangles } = renderer.info.render;
    out.push({ renderer: which, firstFrameMs: Number(first.toFixed(1)), ...percentiles(times), calls, triangles, ...(which === "cinematic" ? set.cine.info() : {}) });
    set.cine?.detach();
    renderer.info.autoReset = true;
  }
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    shot: shot.id, tier, touch, at,
    canvas: { width: canvas.width, height: canvas.height, pixelRatio },
    gpu: String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
    results: out,
  };
}

$("bench").addEventListener("click", async () => {
  if (busy) return;
  $("status").textContent = "Measuring…";
  await new Promise((r) => setTimeout(r, 60));
  try {
    report = await benchmark();
  } catch (error) {
    console.error(error);
    $("status").textContent = "The benchmark didn't finish. Try it again.";
    return;
  }
  const rows = [["Frame time, median", (r) => `${r.median} ms`], ["Frame time, p95", (r) => `${r.p95} ms`], ["Draw calls", (r) => r.calls], ["Triangles", (r) => r.triangles.toLocaleString()], ["Particles", (r) => (r.particles ?? 0).toLocaleString()], ["Effect buffers", (r) => (r.bufferMB ? `${r.bufferMB} MB` : "none")]];
  const cell = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  const line = (tag, cells) => {
    const tr = document.createElement("tr");
    tr.append(...cells.map((c) => cell(tag, c)));
    return tr;
  };
  $("results").querySelector("thead").replaceChildren(line("th", [shot.name, ...report.results.map((r) => (r.renderer === "classic" ? "Classic" : `Cinematic, ${r.tier}`))]));
  $("results").querySelector("tbody").replaceChildren(...rows.map(([name, get]) => line("td", [name, ...report.results.map(get)])));
  $("bench-note").textContent = `${report.canvas.width} × ${report.canvas.height}, ${report.gpu}. Each frame waits for the graphics chip, so these are full costs, not smoothed frame rates.`;
  $("results").showModal();
});
$("shut").addEventListener("click", () => $("results").close());
$("copy").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  try {
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    button.textContent = "Copied";
  } catch {
    button.textContent = "Copy failed";
  }
  setTimeout(() => (button.textContent = "Copy JSON"), 1500);
});

// ---------- Controls ----------

function buttons() {
  const make = (box, list, on, pick) =>
    $(box).replaceChildren(...list.map(([id, name]) => {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: name });
      b.setAttribute("aria-pressed", String(id === on));
      b.disabled = id !== "classic" && box === "views" && !support.ok;
      b.addEventListener("click", () => {
        pick(id);
        buttons();
        $(box).children[list.findIndex(([x]) => x === id)]?.focus();
      });
      return b;
    }));
  make("shots", LAB_SHOTS.map((s) => [s.id, s.name]), shot.id, show);
  make("views", [["classic", "Classic"], ["split", "Side by side"], ["cinematic", "Cinematic"]], view, (id) => {
    view = id;
    if (id === "classic") set.cine?.detach();
  });
  make("tiers", [["low", "Low"], ["medium", "Medium"], ["high", "High"]], tier, (id) => {
    tier = id;
    if (set.cine) tryCinematic(() => set.cine.setTier(id));
  });
  $("calm").setAttribute("aria-pressed", String(calm));
  $("replay").hidden = !shot.storm;
  $("split").hidden = view !== "split";
  $("tag-classic").hidden = view === "cinematic";
  $("tag-cinematic").hidden = view === "classic";
}
$("calm").addEventListener("click", () => {
  calm = !calm;
  buttons();
});
$("replay").addEventListener("click", () => (started = performance.now()));

function placeSplit() {
  $("split").style.left = `${split * 100}%`;
  $("split").setAttribute("aria-valuenow", String(Math.round(split * 100)));
}
$("split").addEventListener("pointerdown", (e) => e.currentTarget.setPointerCapture(e.pointerId));
$("split").addEventListener("pointermove", (e) => {
  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
  split = Math.min(0.97, Math.max(0.03, e.clientX / innerWidth));
  placeSplit();
});
$("split").addEventListener("keydown", (e) => {
  const step = { ArrowLeft: -0.03, ArrowRight: 0.03 }[e.key];
  if (!step) return;
  e.preventDefault();
  split = Math.min(0.97, Math.max(0.03, split + step));
  placeSplit();
});
canvas.addEventListener("pointerdown", (e) => canvas.setPointerCapture(e.pointerId));
canvas.addEventListener("pointermove", (e) => {
  if (!canvas.hasPointerCapture(e.pointerId)) return;
  turn += e.movementX * 0.004;
  tilt = Math.min(0.6, Math.max(-0.5, tilt + e.movementY * 0.003));
});
canvas.addEventListener("webglcontextlost", () => {
  $("status").textContent = "The graphics chip reset itself. Reload to carry on.";
});

// ---------- Go ----------

show(shot.id);
addEventListener("resize", resize);
resize();
$("controls").hidden = still;
if (still) for (const id of ["split", "tag-classic", "tag-cinematic"]) $(id).hidden = view !== "split";
if (still) document.querySelector("header").hidden = true;

if (still) {
  const { t, warm } = options;
  // Let the particles spread out and the haze settle first.
  for (let i = 0; i < warm; i++) draw(Math.max(0, t - 0.4 + (i / 30)), 1 / 30);
  draw(t, 1 / 60);
  window.__LAB = { ready: true, info: set.cine?.info() ?? null, options, benchmark };
} else {
  let last = performance.now();
  let shown = 0;
  let count = 0;
  let since = last;
  const frame = (t) => {
    requestAnimationFrame(frame);
    if (busy) return;
    draw((t - started) / 1000 > 0 ? (t - started) / 1000 : 0, Math.min(0.05, (t - last) / 1000));
    last = t;
    count++;
    if (t - since > 500) {
      shown = (count * 1000) / (t - since);
      count = 0;
      since = t;
      const info = view === "classic" ? null : set.cine?.info();
      $("status").textContent = `${shown.toFixed(0)} fps${view === "split" ? " drawing both" : ""}${info ? ` · ${info.particles.toLocaleString()} particles` : ""}`;
    }
  };
  requestAnimationFrame(frame);
  window.__LAB = { ready: true, options, benchmark };
}
