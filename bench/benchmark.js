// filename: bench/benchmark.js
// Fixed-camera rendering benchmark. Serve the repository root and open
// /bench/index.html?scene=square&peers=16&ratio=1&shadow=2048&shadows=1
// Metrics are also printed as JSON in #result for scripts/benchmark.mjs.

import * as T from "../vendor/three.js";
import { World } from "../js/world.js";
import { Train } from "../js/train.js";
import { Avatar } from "../js/avatar.js";
import {
  BENCH_CONSTANTS,
  BENCH_SCENES,
  DEVICE_PROFILES,
  PEER_LOOKS,
  PEER_SPOTS,
} from "./scenes.js";

const params = new URLSearchParams(location.search);
const sceneId = params.get("scene") || "square";
const sceneDef = BENCH_SCENES.find((s) => s.id === sceneId) || BENCH_SCENES[0];
const peerCount = Number(params.get("peers") || 16);
const deviceId = params.get("device");
const device = deviceId ? DEVICE_PROFILES[deviceId] : null;
const ratio = Number(params.get("ratio") || device?.pixelRatio || 1);
const shadowSize = Number(params.get("shadow") || device?.shadowMapSize || 2048);
const shadows = params.get("shadows") !== "0";
const samples = Math.max(1, Number(params.get("samples") || 10));

const canvas = document.getElementById("view");
const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.shadowMap.enabled = shadows;
renderer.shadowMap.type = T.PCFShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.setPixelRatio(ratio);
renderer.setSize(BENCH_CONSTANTS.width, BENCH_CONSTANTS.height, false);

const scene = new T.Scene();
const camera = new T.PerspectiveCamera(
  BENCH_CONSTANTS.fov,
  BENCH_CONSTANTS.width / BENCH_CONSTANTS.height,
  0.1,
  600,
);
camera.position.set(...sceneDef.position);
camera.lookAt(...sceneDef.target);

await Promise.race([
  Promise.all([
    document.fonts.load('700 60px "Barlow Condensed"'),
    document.fonts.load("600 40px Barlow"),
  ]),
  new Promise((resolve) => setTimeout(resolve, 1500)),
]).catch(() => {});

const world = new World(scene, { touch: false, month: BENCH_CONSTANTS.month });
if (world.sun) world.sun.shadow.mapSize.setScalar(shadowSize);
if (world.setQuality) {
  world.setQuality({
    shadowMapSize: shadowSize,
    snowScale: device?.snowScale ?? 1,
  });
}
const train = new Train(scene);
train.update(BENCH_CONSTANTS.trainTime);

const avatars = [];
for (let i = 0; i < Math.min(peerCount, PEER_SPOTS.length); i++) {
  const look = PEER_LOOKS[i % PEER_LOOKS.length];
  const avatar = new Avatar(`Resident ${i + 1}`, look, i % 5 === 0);
  const [x, y, z] = PEER_SPOTS[i];
  avatar.root.position.set(x, y, z);
  avatar.root.rotation.y = (i / Math.max(1, peerCount)) * Math.PI * 2;
  scene.add(avatar.root);
  avatars.push(avatar);
}

function sceneTriangles(root) {
  let total = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    const count = g.index ? g.index.count : g.attributes.position?.count ?? 0;
    const tris = Math.floor(count / 3);
    const instances = o.isInstancedMesh ? o.count : 1;
    total += tris * instances;
  });
  return total;
}

function meshCounts(root) {
  let meshes = 0;
  let instanced = 0;
  let objects = 0;
  root.traverse((o) => {
    objects++;
    if (o.isMesh) meshes++;
    if (o.isInstancedMesh) instanced++;
  });
  return { objects, meshes, instanced };
}

const focus = new T.Vector3(...sceneDef.focus);
world.update(BENCH_CONSTANTS.worldTime, camera.position, focus);
scene.updateMatrixWorld(true);

const gl = renderer.getContext();
const warmup = 3;
for (let i = 0; i < warmup; i++) {
  renderer.render(scene, camera);
  gl.finish();
}

const times = [];
let calls = 0;
let triangles = 0;
let points = 0;
let lines = 0;
for (let i = 0; i < samples; i++) {
  renderer.info.reset();
  const t0 = performance.now();
  renderer.render(scene, camera);
  gl.finish();
  times.push(performance.now() - t0);
  calls = renderer.info.render.calls;
  triangles = renderer.info.render.triangles;
  points = renderer.info.render.points;
  lines = renderer.info.render.lines;
}
times.sort((a, b) => a - b);
const median = times[Math.floor(times.length / 2)];
const average = times.reduce((a, b) => a + b, 0) / times.length;
const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
const totalTriangles = sceneTriangles(scene);
const meshInfo = meshCounts(scene);

const result = {
  scene: sceneDef.id,
  description: sceneDef.description,
  peers: avatars.length,
  device: device?.id ?? params.get("device") ?? "custom",
  renderer: {
    pixelRatio: renderer.getPixelRatio(),
    width: renderer.domElement.width,
    height: renderer.domElement.height,
    shadows,
    shadowMapSize: shadowSize,
  },
  render: {
    calls,
    triangles,
    points,
    lines,
    sceneTriangles: totalTriangles,
    culledTriangles: Math.max(0, totalTriangles - triangles),
    ...meshInfo,
  },
  timingMs: {
    samples,
    average: Number(average.toFixed(3)),
    median: Number(median.toFixed(3)),
    p95: Number(p95.toFixed(3)),
    note: "software renderer in headless Chrome; not real GPU FPS",
  },
};

document.getElementById("result").textContent = JSON.stringify(result);
window.__BENCH_RESULT = result;
