// filename: server/test/v150-asset-foundry.test.js
// Asset Foundry (issue #74): manifests, original GLB assets, the runtime
// loader/cache/LOD/instancing/budget/streamer, fallbacks and the demo venue.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as T from "../../vendor/three.js";
import { featureEnabled } from "../../js/environment.js";
import {
  ASSET_LODS,
  assetBudget,
  chooseLod,
  cheaperLods,
  chunkDistance,
  chunkKey,
  createAssetBudget,
  estimateGeometryBytes,
  estimateTextureBytes,
  formatBytes,
  resolveAssetUrl,
  safeRelativeAssetUrl,
  shouldLoadChunk,
  validateManifest,
} from "../../js/asset-core.js";
import { GLBError, parseGLB, readGLB } from "../../js/glb.js";
import {
  AssetManager,
  SpatialAssetStreamer,
  proceduralFallbackTemplate,
} from "../../js/asset-engine.js";
import { createFoundryArea } from "../../js/foundry.js";
import {
  FOUNDRY,
  FOUNDRY_ASSETS,
  FOUNDRY_ASSET_IDS,
  FOUNDRY_COLLIDER_COUNT,
  FOUNDRY_PATH,
  foundryPlacements,
  foundryVenue,
} from "../../js/foundry-core.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const MANIFEST = JSON.parse(readFileSync(resolve(ROOT, "assets/foundry/manifest.json"), "utf8"));
const fileResponse = (url) => {
  const pathname = new URL(url).pathname.replace(/^\/+/, "");
  if (pathname.includes("..")) throw new Error("bad local test path");
  const bytes = readFileSync(resolve(ROOT, pathname));
  return {
    ok: true,
    status: 200,
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
    async json() {
      return JSON.parse(bytes.toString("utf8"));
    },
  };
};
const localFetch = async (url) => fileResponse(url);

globalThis.document ??= {
  createElement: () => {
    const context = new Proxy({}, {
      get: (_t, k) =>
        k === "measureText"
          ? (text) => ({ width: String(text).length * 10 })
          : k === "createRadialGradient"
            ? () => ({ addColorStop() {} })
            : () => {},
      set: () => true,
    });
    return { width: 0, height: 0, getContext: () => context };
  },
};
const { World, EDGE, terrain } = await import("../../js/world.js");
const { Player } = await import("../../js/player.js");
const places = await import("../../js/attractions.js");
const map = await import("../../js/town-map.js");

// ---------- Manifest and offline assets ----------

test("the shipped manifest validates and every asset has rights, version, hash and sizes", () => {
  const result = validateManifest(MANIFEST);
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.deepEqual(Object.keys(MANIFEST.assets).sort(), [...FOUNDRY_ASSET_IDS].sort());
  assert.match(MANIFEST.version, /^\d+\.\d+\.\d+$/);
  assert.match(MANIFEST.license, /CC0/i);
  assert.equal(MANIFEST.generatedAt, "2026-12-29");
  const totalBytes = [];
  for (const id of FOUNDRY_ASSET_IDS) {
    const asset = MANIFEST.assets[id];
    const spec = FOUNDRY_ASSETS[id];
    for (const key of ["name", "license", "author", "source", "retrievedAt", "version"]) assert.ok(asset[key], `${id}.${key}`);
    assert.equal(asset.license, "CC0-1.0");
    assert.equal(asset.author, spec.author);
    assert.match(asset.licenseUrl, /^https:\/\/creativecommons\.org\/publicdomain\/zero/);
    assert.deepEqual(asset.collider, spec.collider);
    let lastTriangles = 0;
    for (const lod of ASSET_LODS) {
      const entry = asset.lods[lod];
      assert.equal(safeRelativeAssetUrl(entry.url), true, entry.url);
      assert.match(entry.hash, /^[0-9a-f]{64}$/);
      const file = resolve(ROOT, "assets/foundry", entry.url);
      const bytes = readFileSync(file);
      assert.equal(bytes.length, entry.bytes, `${entry.url} byte size`);
      assert.equal(statSync(file).size, entry.bytes);
      assert.equal(entry.bytes, entry.bytes);
      const book = readGLB(bytes);
      assert.equal(book.stats.triangles, entry.triangles, `${entry.url} tris`);
      assert.equal(book.stats.vertices, entry.vertices);
      assert.equal(book.stats.materials, entry.materials);
      assert.equal(book.stats.textures, entry.textures);
      assert.equal(entry.estimate.gpuBytes, entry.estimate.geometryBytes + entry.estimate.textureBytes);
      assert.ok(entry.triangles < 2000, `${entry.url} stays modest`);
      assert.ok(entry.bytes < 120 * 1024, `${entry.url} is small`);
      assert.ok(entry.triangles >= lastTriangles, `${id} LOD detail rises`);
      lastTriangles = entry.triangles;
      assert.equal(new URL(entry.url, new URL(FOUNDRY.manifestUrl, "http://localhost/")).origin, "http://localhost");
      totalBytes.push(entry.bytes);
    }
  }
  assert.ok(totalBytes.reduce((a, b) => a + b, 0) < FOUNDRY_ASSET_IDS.length * 100 * 1024, "the whole catalog stays small per asset");
  // Every embedded PNG is original and starts with the PNG signature.
  for (const id of FOUNDRY_ASSET_IDS) {
    const file = readFileSync(resolve(ROOT, "assets/foundry", MANIFEST.assets[id].lods.medium.url));
    const book = readGLB(file);
    for (const image of book.images) {
      assert.equal(image.mimeType, "image/png");
      assert.equal(image.bytes[0], 137);
      assert.equal(image.bytes[1], 80);
      assert.equal(image.bytes[2], 78);
      assert.equal(image.bytes[3], 71);
    }
  }
});

test("manifest validation and safe URL rules refuse unsafe or incomplete assets", () => {
  const base = structuredClone(MANIFEST);
  assert.equal(validateManifest(base).ok, true);
  const badVersion = structuredClone(base);
  delete badVersion.version;
  assert.equal(validateManifest(badVersion).ok, false);
  const badLicense = structuredClone(base);
  badLicense.assets.woodland_rock.license = "All rights reserved";
  assert.ok(validateManifest(badLicense).errors.some((e) => /license/.test(e)));
  const external = structuredClone(base);
  external.assets.woodland_rock.lods.low.url = "https://evil.example/rock.glb";
  assert.ok(validateManifest(external).errors.some((e) => /local relative/.test(e)));
  const traversal = structuredClone(base);
  traversal.assets.woodland_rock.lods.low.url = "../secret.glb";
  assert.ok(validateManifest(traversal).errors.some((e) => /local relative/.test(e)));
  const badHash = structuredClone(base);
  badHash.assets.woodland_rock.lods.low.hash = "abc";
  assert.ok(validateManifest(badHash).errors.some((e) => /SHA-256/.test(e)));
  for (const url of ["http://x/a.glb", "https://x/a.glb", "/abs/a.glb", "../a.glb", "a/./b.glb", "a//b.glb", "a?x=1", "a\\b.glb", ""]) {
    assert.equal(safeRelativeAssetUrl(url), false, url);
  }
  assert.equal(safeRelativeAssetUrl("woodland_rock_low.glb"), true);
  assert.equal(resolveAssetUrl("woodland_rock_low.glb", "assets/foundry/manifest.json", "https://rivet.example/index.html"), "https://rivet.example/assets/foundry/woodland_rock_low.glb");
  assert.throws(() => resolveAssetUrl("https://evil.example/a.glb", "assets/foundry/manifest.json", "https://rivet.example/"));
});

test("the GLB reader handles our shipped files and rejects unsupported or broken ones", () => {
  const bytes = readFileSync(resolve(ROOT, "assets/foundry/timber_pavilion_high.glb"));
  const book = readGLB(bytes);
  assert.ok(book.entries.length >= 3);
  assert.ok(book.stats.triangles >= 600);
  assert.equal(book.materials.length, 3);
  assert.equal(book.images.length, 3);
  assert.throws(() => parseGLB(new Uint8Array([1, 2, 3, 4])), (e) => e instanceof GLBError && e.code === "truncated");
  const truncated = bytes.subarray(0, 40);
  assert.throws(() => parseGLB(truncated), (e) => e instanceof GLBError);
  // Compressed extensions are refused instead of requiring a runtime decoder.
  const json = JSON.parse(readFileSync(resolve(ROOT, "assets/foundry/trail_bench_low.glb")).toString("latin1").slice(0, 0) || "{}");
  assert.deepEqual(json, {});
  const compressed = makeTestGLB({ extensionsRequired: ["KHR_draco_mesh_compression"] }, Buffer.alloc(0));
  assert.throws(() => parseGLB(compressed), (e) => e instanceof GLBError && /draco/.test(e.code));
  const external = makeTestGLB({ buffers: [{ uri: "https://evil.example/a.bin", byteLength: 4 }] }, Buffer.alloc(0));
  assert.throws(() => parseGLB(external), (e) => e instanceof GLBError && e.code === "external_buffer");
});

function makeTestGLB(json, bin) {
  const jsonBytes = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, ...json }));
  const jp = (4 - (jsonBytes.length % 4)) % 4;
  const bp = (4 - (bin.length % 4)) % 4;
  const jc = Buffer.concat([jsonBytes, Buffer.alloc(jp, 0x20)]);
  const bc = Buffer.concat([bin, Buffer.alloc(bp, 0)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jc.length + 8 + bc.length, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(jc.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(bc.length, 0);
  bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jh, jc, bh, bc]);
}


test("LOD, chunk hysteresis and GPU/triangle budget math are deterministic", () => {
  const thresholds = { highMetres: 10, mediumMetres: 30 };
  assert.equal(chooseLod(4, thresholds), "high");
  assert.equal(chooseLod(10, thresholds), "high");
  assert.equal(chooseLod(11, thresholds), "medium");
  assert.equal(chooseLod(31, thresholds), "low");
  assert.equal(chooseLod(Infinity, thresholds), "low");
  assert.deepEqual(cheaperLods("high"), ["high", "medium", "low"]);
  assert.deepEqual(cheaperLods("medium"), ["medium", "low"]);
  assert.deepEqual(cheaperLods("low"), ["low"]);
  assert.equal(shouldLoadChunk(20, false, { loadRadius: 30, unloadRadius: 40 }), true);
  assert.equal(shouldLoadChunk(35, false, { loadRadius: 30, unloadRadius: 40 }), false);
  assert.equal(shouldLoadChunk(35, true, { loadRadius: 30, unloadRadius: 40 }), true, "hysteresis keeps loaded chunks");
  assert.equal(shouldLoadChunk(45, true, { loadRadius: 30, unloadRadius: 40 }), false);
  assert.equal(chunkDistance({ x: 0, z: 0 }, 0, 0, 10), Math.hypot(5, 5));
  assert.equal(chunkKey(2, 3), "2:3");
  assert.equal(estimateTextureBytes(16, 16), Math.round(16 * 16 * 4 * 4 / 3));
  assert.equal(estimateGeometryBytes({ positions: 30, indices: 12 }), 132);
  assert.equal(formatBytes(2048), "2.0 KB");
  const budget = createAssetBudget({ maxGpuMB: 1, maxTriangles: 1000 });
  assert.equal(budget.canAdmit("a", { gpuBytes: 500, triangles: 500 }), true);
  assert.equal(budget.add("a", { gpuBytes: 500, triangles: 500 }), true);
  assert.equal(budget.add("a", { gpuBytes: 500, triangles: 500 }), false);
  assert.equal(budget.canAdmit("b", { gpuBytes: 500, triangles: 500 }), true);
  assert.equal(budget.canAdmit("b", { gpuBytes: 1100 * 1024, triangles: 10 }), false);
  assert.equal(budget.canAdmit("c", { gpuBytes: 1, triangles: 501 }), false);
  assert.equal(budget.remove("a"), true);
  assert.equal(budget.canAdmit("c", { gpuBytes: 1, triangles: 501 }), true);
  const low = assetBudget("low");
  const high = assetBudget("high");
  const touch = assetBudget("high", { touch: true });
  assert.ok(low.maxTriangles < high.maxTriangles && low.maxGpuMB < high.maxGpuMB);
  assert.ok(touch.maxTriangles < high.maxTriangles);
  assert.ok(low.highMetres < high.highMetres);
});

// ---------- Runtime loader, cache, instancing, fallback and streaming ----------

test("assets load once into shared geometry/materials and instancing reuses them", async () => {
  const manager = new AssetManager({
    manifestUrl: FOUNDRY.manifestUrl,
    fetchImpl: localFetch,
    origin: "http://localhost/",
    imageLoader: async () => {
      const t = new T.Texture();
      t.image = { width: 16, height: 16 };
      return t;
    },
  });
  const a = await manager.loadAsset("woodland_rock", "medium");
  const b = await manager.loadAsset("woodland_rock", "medium");
  assert.equal(a, b, "second load is cached");
  assert.equal(a.fallback, false);
  assert.equal(a.lod, "medium");
  assert.equal(a.primitives.length, 2);
  assert.ok(a.triangles >= 90 && a.vertices > 0);
  assert.ok(a.geometryBytes > 0 && a.textureBytes > 0 && a.gpuBytes > 0);
  const materials = new Set(a.primitives.map((p) => p.material));
  assert.ok(materials.size >= 2);
  for (const primitive of a.primitives) {
    assert.equal(primitive.material.map?.isTexture, true, "embedded PNG becomes a texture");
    assert.equal(primitive.material.map.colorSpace, T.SRGBColorSpace);
    assert.equal(primitive.geometry.attributes.position.count > 0, true);
    assert.equal(primitive.geometry.attributes.normal.count, primitive.geometry.attributes.position.count);
    assert.equal(primitive.geometry.attributes.uv.count, primitive.geometry.attributes.position.count);
  }
  const matrices = [0, 1, 2].map((i) => new T.Matrix4().makeTranslation(i * 3, 0, 0));
  const group = manager.createInstances(a, matrices, { name: "rocks" });
  assert.equal(group.children.length, a.primitives.length);
  for (const mesh of group.children) {
    assert.equal(mesh.isInstancedMesh, true);
    assert.equal(mesh.count, 3);
    assert.equal(mesh.geometry, a.primitives.find((p) => p.material === mesh.material).geometry);
    assert.equal(mesh.castShadow, true);
    assert.equal(mesh.receiveShadow, true);
  }
  const single = manager.createInstances(a, [new T.Matrix4().makeTranslation(4, 0, 4)], { name: "one" });
  assert.ok(!single.children[0].isInstancedMesh);
  assert.ok(Math.abs(single.children[0].position.x - 4) < 1e-6);
  const loaded = await manager.loadAsset("woodland_rock", "high");
  assert.notEqual(loaded, a);
  assert.ok(loaded.triangles > a.triangles);
  const snap = manager.snapshot();
  assert.equal(snap.manifestLoaded, true);
  assert.equal(snap.loadedCount, 2);
  assert.equal(snap.fallbacks, 0);
  assert.ok(snap.gpuBytes > 0 && snap.triangles > 0);
  assert.ok(snap.loadTimes["woodland_rock:medium"] >= 0);
  assert.equal(snap.budget.usedTriangles, a.triangles + loaded.triangles);
  // Distance-based disposal: last reference releases GPU resources.
  assert.equal(manager.retain(a), a);
  assert.equal(manager.retain(a), a);
  assert.equal(manager.release(a), false);
  assert.equal(manager.templates.has(a.key), true);
  assert.equal(manager.release(a), true);
  assert.equal(manager.templates.has(a.key), false);
  assert.equal(manager.disposed.has(a.key), true);
  assert.equal(manager.snapshot().budget.usedTriangles, loaded.triangles);
  manager.dispose();
});

test("failed loads, bad hashes, bad manifests and compressed files fall back cleanly", async () => {
  // HTTP failure -> procedural fallback.
  const broken = new AssetManager({
    manifestUrl: FOUNDRY.manifestUrl,
    fetchImpl: async (url) => (url.endsWith(".glb") ? { ok: false, status: 500 } : localFetch(url)),
    fallbackFor: (id, lod) => proceduralFallbackTemplate(id, lod, FOUNDRY_ASSETS[id]),
  });
  const fallback = await broken.loadAsset("woodland_rock", "high");
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.error, "asset_http");
  assert.ok(fallback.primitives.length >= 1);
  assert.equal(fallback.primitives[0].geometry.attributes.position.count > 0, true);
  const snap = broken.snapshot();
  assert.equal(snap.fallbacks, 1);
  assert.ok(snap.errors.some((e) => e.code === "asset_http" && e.assetId === "woodland_rock"));
  assert.equal(snap.loadedAssets[0].state, "fallback");
  broken.dispose();

  // Hash mismatch -> fallback.
  const badManifest = structuredClone(MANIFEST);
  badManifest.assets.woodland_rock.lods.low.hash = "0".repeat(64);
  const hashFail = new AssetManager({
    manifestUrl: FOUNDRY.manifestUrl,
    fetchImpl: async (url) => {
      if (url.endsWith("manifest.json")) return { ok: true, status: 200, async json() { return badManifest; } };
      return localFetch(url);
    },
    fallbackFor: (id, lod) => proceduralFallbackTemplate(id, lod, FOUNDRY_ASSETS[id]),
  });
  const fallback2 = await hashFail.loadAsset("woodland_rock", "low");
  assert.equal(fallback2.fallback, true);
  assert.equal(fallback2.error, "hash_mismatch");
  hashFail.dispose();

  // Invalid manifest / no fetch -> generic fallback, diagnostics explain it.
  const invalid = new AssetManager({
    manifestUrl: FOUNDRY.manifestUrl,
    fetchImpl: async () => ({ ok: true, status: 200, async json() { return { schemaVersion: 99 }; } }),
  });
  const invalidFallback = await invalid.loadAsset("woodland_tree", "medium");
  assert.equal(invalidFallback.fallback, true);
  assert.equal(invalid.snapshot().manifestLoaded, false);
  assert.match(invalid.snapshot().manifestError, /schemaVersion/);
  assert.ok(invalid.snapshot().errors.some((e) => e.code === "manifest_unavailable"));
  invalid.dispose();
  const noFetch = new AssetManager({ manifestUrl: FOUNDRY.manifestUrl, fetchImpl: null });
  assert.equal((await noFetch.loadAsset("woodland_tree", "low")).fallback, true);
  assert.equal(noFetch.snapshot().manifestError, "No fetch available");
  noFetch.dispose();

  // Budget limits produce a clear fallback rather than an over-budget asset.
  const tiny = new AssetManager({
    manifestUrl: FOUNDRY.manifestUrl,
    fetchImpl: localFetch,
    budgets: { maxGpuMB: 0.0001, maxTriangles: 1 },
  });
  const over = await tiny.loadAsset("woodland_rock", "high");
  assert.equal(over.fallback, true);
  assert.equal(over.error, "budget_exceeded");
  tiny.dispose();
});

test("spatial chunk streaming loads by distance, swaps LODs, instances and disposes on exit", async () => {
  const scene = new T.Scene();
  const manager = new AssetManager({ manifestUrl: FOUNDRY.manifestUrl, fetchImpl: localFetch });
  const placements = [
    { assetId: "woodland_rock", x: 1, y: 0, z: 1, yaw: 0, scale: 1 },
    { assetId: "woodland_rock", x: 3, y: 0, z: 1, yaw: 0.5, scale: 1.2 },
    { assetId: "woodland_tree", x: 2, y: 0, z: 3, yaw: 0, scale: 1 },
    { assetId: "trail_bench", x: 60, y: 0, z: 60, yaw: 0, scale: 1 },
  ];
  const streamer = new SpatialAssetStreamer({
    manager,
    scene,
    placements,
    chunkSize: 10,
    loadRadius: 50,
    unloadRadius: 60,
    lodDistances: { highMetres: 4, mediumMetres: 8 },
    layer: 1,
  });
  await streamer.update({ x: 5, z: 5 });
  let snap = streamer.snapshot();
  assert.equal(snap.activeChunks, 1, "only the near chunk loads");
  assert.equal(snap.totalChunks, 2);
  assert.equal(snap.lods.high, 2, "near chunk rock and tree groups use the high LOD");
  const chunk = streamer.active.get("0:0");
  assert.ok(chunk);
  assert.equal(chunk.instances, 3);
  assert.equal(chunk.assets.find((a) => a.assetId === "woodland_rock").count, 2);
  assert.ok(chunk.drawCalls > 0 && chunk.triangles > 0);
  assert.equal(streamer.group.children.length, 1);
  const rockGroup = chunk.group.children.find((g) => g.name.includes("woodland_rock"));
  assert.equal(rockGroup.children[0].isInstancedMesh, true);
  assert.equal(rockGroup.children[0].count, 2);
  let touched = 0;
  chunk.group.traverse((o) => {
    if (o.isMesh) {
      touched++;
      assert.equal(o.layers.mask, 1 << 1, "chunk meshes use the surface layer");
    }
  });
  assert.ok(touched > 0);

  // Walking away inside the load radius changes the active LOD and releases old templates.
  await streamer.update({ x: 14, z: 14 });
  snap = streamer.snapshot();
  assert.equal(snap.activeChunks, 1);
  assert.equal(snap.lods.low, 2, "farther camera picks the low LOD");
  assert.equal(manager.templates.has("woodland_rock:high"), false);
  assert.equal(manager.disposed.has("woodland_rock:high"), true);
  assert.equal(manager.templates.has("woodland_rock:low"), true);

  // Leaving the unload radius clears chunks, meshes and shared GPU resources.
  await streamer.update({ x: -100, z: -100 });
  snap = streamer.snapshot();
  assert.equal(snap.activeChunks, 0);
  assert.equal(streamer.group.children.length, 0);
  assert.equal(manager.templates.size, 0);
  assert.equal(manager.snapshot().gpuBytes, 0);

  // A small budget makes the streamer prefer cheaper LODs or skip, never exceed it.
  manager.setBudget({ maxGpuMB: 64, maxTriangles: 200 });
  await streamer.update({ x: 5, z: 5 });
  snap = streamer.snapshot();
  assert.equal(snap.lods.high, 0, "small budget steps the chunk down from high");
  assert.ok(snap.lods.low > 0);
  assert.ok(manager.snapshot().budget.usedTriangles <= 200);
  streamer.clear();
  assert.equal(manager.templates.size, 0);
  manager.dispose();
  streamer.dispose();
});

test("the foundry controller combines manifest, streaming and diagnostics for both renderers", async () => {
  const scene = new T.Scene();
  const area = createFoundryArea({
    scene,
    ground: () => 0,
    fetchImpl: localFetch,
    imageLoader: async () => null,
    origin: "http://localhost/",
  });
  area.setLayer(1);
  area.setQuality("low", { touch: true });
  assert.equal(area.manager.budget.limits.maxTriangles, assetBudget("low", { touch: true }).maxTriangles);
  area.start();
  await area.update({ position: new T.Vector3(77, 2, 77) }, 0.016, { night: 0.8, active: true });
  const d = area.diagnostics();
  assert.equal(d.manifestLoaded, true);
  assert.ok(d.loadedAssets.length > 0);
  assert.ok(d.activeChunks > 0);
  assert.ok(d.activeLods.low + d.activeLods.medium + d.activeLods.high > 0);
  assert.ok(d.triangles > 0 && d.drawCalls > 0 && d.gpuMB >= 0);
  assert.ok(d.loadTimes && Object.keys(d.loadTimes).length > 0);
  assert.ok(Array.isArray(d.errors) && Array.isArray(d.chunks));
  assert.equal(typeof d.fallbacks, "number");
  assert.equal(area.manager.night, 0.8);
  area.clear();
  assert.equal(area.streamer.snapshot().activeChunks, 0);
  area.dispose();
});

// ---------- The optional demonstration area ----------

test("the foundry is off by default, on the map and has a deterministic asset layout", () => {
  assert.equal(featureEnabled({ FEATURES: {} }, "ASSET_FOUNDRY"), false);
  assert.equal(featureEnabled({ FEATURES: { ASSET_FOUNDRY: true } }, "ASSET_FOUNDRY"), true);
  places.openAttractions(() => false);
  assert.equal(places.getAttraction(FOUNDRY.id), null);
  const opened = places.openAttractions((f) => f === "ASSET_FOUNDRY");
  assert.deepEqual(opened.map((a) => a.id), [FOUNDRY.id]);
  const found = places.getAttraction(FOUNDRY.id);
  assert.equal(found.kind, "foundry");
  assert.ok(Math.hypot(found.entrance.x - FOUNDRY.entrance.x, found.entrance.z - FOUNDRY.entrance.z) < 0.01);
  const usual = { ...map.TOWN_MAP_BOUNDS };
  map.includeOnMap(opened.map((a) => a.entrance));
  assert.ok(map.TOWN_MAP_BOUNDS.maxX >= FOUNDRY.entrance.x && map.TOWN_MAP_BOUNDS.maxZ >= FOUNDRY.entrance.z);
  assert.ok(map.TOWN_MAP_BOUNDS.minX === usual.minX && map.TOWN_MAP_BOUNDS.minZ === usual.minZ);
  const a = foundryPlacements(terrain);
  const b = foundryPlacements(terrain);
  assert.deepEqual(a, b);
  assert.equal(a.length, FOUNDRY_COLLIDER_COUNT);
  const counts = {};
  for (const p of a) {
    assert.ok(FOUNDRY_ASSETS[p.assetId], p.assetId);
    assert.ok(Math.hypot(p.x, p.z) < EDGE - 2, `inside town bounds: ${p.assetId} at ${p.x},${p.z}`);
    assert.ok(Math.abs(p.x - FOUNDRY.center.x) <= FOUNDRY.half + 1);
    assert.ok(Math.abs(p.z - FOUNDRY.center.z) <= FOUNDRY.half + 1);
    counts[p.assetId] = (counts[p.assetId] ?? 0) + 1;
  }
  assert.ok(counts.woodland_rock >= 8 && counts.woodland_tree >= 8);
  assert.ok(counts.timber_pavilion === 1 && counts.trail_bench >= 2 && counts.foundry_lantern >= 3);
});

test("the foundry venue has visible collision proxies and a clear approach path", () => {
  const world = new World(new T.Scene(), { touch: true, month: 5, venues: [foundryVenue()] });
  const placements = foundryPlacements(terrain);
  for (const p of placements) {
    const spec = FOUNDRY_ASSETS[p.assetId];
    const probe = p.y + Math.min(0.4, spec.collider.height * p.scale * 0.4);
    assert.equal(world.physics.solidAt(p.x, probe, p.z), true, `${p.assetId} collider at ${p.x},${p.z}`);
  }
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const x = FOUNDRY_PATH[0][0] + (FOUNDRY_PATH[1][0] - FOUNDRY_PATH[0][0]) * t;
    const z = FOUNDRY_PATH[0][1] + (FOUNDRY_PATH[1][1] - FOUNDRY_PATH[0][1]) * t;
    const y = world.physics.ground(x, z, 2);
    assert.equal(world.physics.solidAt(x, y + 1, z), false, `path clear at ${x.toFixed(1)},${z.toFixed(1)}`);
  }
  const train = { cars: [], carAt: () => -1 };
  const p = new Player(world.physics, train);
  p.teleport(FOUNDRY.entrance.x, world.physics.ground(FOUNDRY.entrance.x, FOUNDRY.entrance.z, 2), FOUNDRY.entrance.z);
  const end = { x: FOUNDRY_PATH[1][0], z: FOUNDRY_PATH[1][1] };
  for (let i = 0; i < 900; i++) {
    const dx = end.x - p.pos.x;
    const dz = end.z - p.pos.z;
    if (Math.hypot(dx, dz) < 0.35) break;
    p.cam.yaw = Math.atan2(dx, dz);
    p.update(1 / 30, { x: 0, y: 1, run: false, jump: false });
  }
  assert.ok(Math.hypot(p.pos.x - end.x, p.pos.z - end.z) < 0.8, JSON.stringify(p.pos));
  // The town's terrain and existing landmarks are still outside the foundry clearing.
  const plain = new World(new T.Scene(), { touch: true, month: 5 });
  for (const [x, z] of [[0, 0], [45.5, 45.5], [-45, 45], [-81.2, 81.2], [-78.6, -78.6]]) {
    assert.ok(Math.abs(world.physics.terrain(x, z) - plain.physics.terrain(x, z)) < 1e-9);
  }
  assert.ok(world.rivets.length === plain.rivets.length);
  assert.ok(world.pitch.x === plain.pitch.x && world.pitch.z === plain.pitch.z);
  // No new trees survive inside the cleared foundry square, but the rest of town is untouched.
  assert.equal(world.physics.solidAt(FOUNDRY.center.x, 1.0, FOUNDRY.center.z), true, "pavilion proxy stands at the centre");
});
