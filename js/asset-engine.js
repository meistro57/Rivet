// filename: js/asset-engine.js
// Runtime half of the Asset Foundry (issue #74): asynchronous GLB loading,
// shared geometry/material/texture caches, automatic LODs, instancing, spatial
// chunk streaming, GPU/triangle budgets, procedural fallbacks and diagnostics.
// Keeps Three.js as the only renderer dependency.

import * as T from "../vendor/three.js";
import { readGLB } from "./glb.js";
import {
  ASSET_LODS,
  assetBudget,
  cheaperLods,
  chooseLod,
  chunkDistance,
  chunkKey,
  createAssetBudget,
  estimateGeometryBytes,
  estimateTextureBytes,
  groupPlacementsByChunk,
  resolveAssetUrl,
  sha256Hex,
  shouldLoadChunk,
  validateManifest,
} from "./asset-core.js";

const now = () => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now());

/** Default browser image decoder for embedded PNG textures. */
export async function browserImageLoader(bytes, mimeType = "image/png") {
  const copy = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof createImageBitmap === "function" && typeof Blob === "function") {
    return createImageBitmap(new Blob([copy], { type: mimeType }));
  }
  if (typeof Image === "function" && typeof URL?.createObjectURL === "function") {
    const url = URL.createObjectURL(new Blob([copy], { type: mimeType }));
    try {
      return await new Promise((resolveImage, reject) => {
        const image = new Image();
        image.onload = () => resolveImage(image);
        image.onerror = () => reject(new Error("Image decode failed"));
        image.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return null;
}

function sequential(indices, vertices) {
  if (indices.length !== vertices) return false;
  for (let i = 0; i < vertices; i++) if (indices[i] !== i) return false;
  return true;
}

function geometryFromEntry(entry) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(entry.positions, 3));
  if (entry.normals) geometry.setAttribute("normal", new T.BufferAttribute(entry.normals, 3));
  if (entry.uvs) geometry.setAttribute("uv", new T.BufferAttribute(entry.uvs, 2));
  if (entry.colors) geometry.setAttribute("color", new T.BufferAttribute(entry.colors, entry.colorSize || 3));
  if (!sequential(entry.indices, entry.vertices)) geometry.setIndex(new T.BufferAttribute(entry.indices, 1));
  if (!entry.normals) geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function textureFromImage(image, mimeBytes = 0) {
  if (!image) return null;
  const texture = image.isTexture ? image : new T.Texture(image);
  const width = texture.image?.width ?? 16;
  const height = texture.image?.height ?? 16;
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = T.RepeatWrapping;
  texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return { texture, bytes: Math.max(estimateTextureBytes(width, height), mimeBytes + 256), width, height };
}

function primitiveStats(geometry) {
  const tri = geometry.index ? geometry.index.count / 3 : geometry.attributes.position.count / 3;
  const vertices = geometry.attributes.position.count;
  const bytes = estimateGeometryBytes({
    positions: geometry.attributes.position.count * 3 * 4,
    normals: geometry.attributes.normal ? geometry.attributes.normal.count * 3 * 4 : 0,
    uvs: geometry.attributes.uv ? geometry.attributes.uv.count * 2 * 4 : 0,
    colors: geometry.attributes.color ? geometry.attributes.color.count * geometry.attributes.color.itemSize * 4 : 0,
    indices: geometry.index ? geometry.index.count * (geometry.index.array instanceof Uint32Array ? 4 : 2) : 0,
  });
  return { triangles: Math.round(tri), vertices, bytes };
}

function materialFromDef(def, map) {
  const color = def.baseColorFactor ?? [1, 1, 1, 1];
  const material = new T.MeshStandardMaterial({
    color: new T.Color(color[0], color[1], color[2]),
    metalness: def.metallicFactor ?? 1,
    roughness: def.roughnessFactor ?? 1,
    emissive: new T.Color(...(def.emissiveFactor ?? [0, 0, 0])),
    side: def.doubleSided ? T.DoubleSide : T.FrontSide,
    transparent: def.alphaMode === "BLEND",
    opacity: color[3] ?? 1,
  });
  if (map) {
    material.map = map;
  }
  if (def.alphaMode === "BLEND") material.depthWrite = false;
  return material;
}

function makeTemplate({ assetId, lod, primitives, textures = [], geometryBytes = 0, textureBytes = 0, loadMs = 0, fallback = false, error = null, manifestEntry = null }) {
  const materials = new Set();
  let triangles = 0;
  let vertices = 0;
  for (const primitive of primitives) {
    materials.add(primitive.material);
    const s = primitiveStats(primitive.geometry);
    triangles += s.triangles;
    vertices += s.vertices;
    geometryBytes += s.bytes;
  }
  const gpuBytes = geometryBytes + textureBytes;
  return {
    key: `${assetId}:${lod}`,
    assetId,
    lod,
    primitives,
    materials,
    textures: new Set(textures.filter(Boolean)),
    triangles,
    vertices,
    geometryBytes,
    textureBytes,
    gpuBytes,
    loadMs,
    fallback,
    error,
    manifestEntry,
    refs: 0,
  };
}

// ---------- Procedural fallbacks (used when a manifest entry or GLB fails) ----------

function fallbackMaterial(color, options = {}) {
  return new T.MeshStandardMaterial({
    color: new T.Color(color),
    roughness: options.roughness ?? 0.84,
    metalness: options.metalness ?? 0.02,
    emissive: options.emissive ? new T.Color(options.emissive) : new T.Color(0, 0, 0),
    side: options.doubleSided ? T.DoubleSide : T.FrontSide,
  });
}

function fallbackPrimitives(spec) {
  const colors = spec?.colors ?? {};
  const builder = spec?.builder ?? "box";
  if (builder === "rock") {
    const g = new T.IcosahedronGeometry(0.86, 0);
    g.scale(1, 0.72, 1).translate(0, 0.52, 0);
    return [{ geometry: g, material: fallbackMaterial(colors.stone ?? 0x7c8578, { roughness: 0.92 }) }];
  }
  if (builder === "tree") {
    const trunk = new T.CylinderGeometry(0.2, 0.3, 2.7, 6).translate(0, 1.35, 0);
    const top = new T.IcosahedronGeometry(1.15, 0).scale(1, 0.85, 1).translate(0, 3.35, 0);
    const low = new T.ConeGeometry(0.7, 1.1, 7).translate(0, 4.2, 0);
    return [
      { geometry: trunk, material: fallbackMaterial(colors.bark ?? 0x6a4b33) },
      { geometry: top, material: fallbackMaterial(colors.leaf ?? 0x4e7b44, { doubleSided: true }) },
      { geometry: low, material: fallbackMaterial(colors.leaf ?? 0x4e7b44, { doubleSided: true }) },
    ];
  }
  if (builder === "pavilion") {
    const timber = [
      new T.BoxGeometry(5.4, 0.22, 4.0).translate(0, 0.24, 0),
      ...[-2.3, 2.3].flatMap((x) => [-1.55, 1.55].map((z) => new T.CylinderGeometry(0.17, 0.2, 3.0, 6).translate(x, 1.75, z))),
      new T.BoxGeometry(5.2, 0.2, 0.2).translate(0, 3.25, -1.55),
      new T.BoxGeometry(5.2, 0.2, 0.2).translate(0, 3.25, 1.55),
    ];
    const roof = [
      new T.BoxGeometry(6.0, 0.16, 2.8).rotateX(0.62).translate(0, 4.02, 1.24),
      new T.BoxGeometry(6.0, 0.16, 2.8).rotateX(-0.62).translate(0, 4.02, -1.24),
    ];
    const stone = [new T.BoxGeometry(5.9, 0.2, 4.3).translate(0, 0.1, 0)];
    return [
      { geometry: mergeOrFirst(timber), material: fallbackMaterial(colors.timber ?? 0x8b6846) },
      { geometry: mergeOrFirst(roof), material: fallbackMaterial(colors.roof ?? 0x3f5a4e) },
      { geometry: mergeOrFirst(stone), material: fallbackMaterial(colors.stone ?? 0x7e827a) },
    ];
  }
  if (builder === "bench") {
    const timber = [
      new T.BoxGeometry(2.0, 0.12, 0.55).translate(0, 0.52, 0),
      new T.BoxGeometry(2.0, 0.5, 0.1).translate(0, 0.82, -0.28),
    ];
    const iron = [-0.8, 0.8].map((x) => new T.BoxGeometry(0.12, 0.52, 0.5).translate(x, 0.26, 0));
    return [
      { geometry: mergeOrFirst(timber), material: fallbackMaterial(colors.timber ?? 0x8b6846) },
      { geometry: mergeOrFirst(iron), material: fallbackMaterial(colors.iron ?? 0x374144, { metalness: 0.55, roughness: 0.45 }) },
    ];
  }
  if (builder === "lantern") {
    const post = new T.CylinderGeometry(0.1, 0.15, 2.0, 6).translate(0, 1.0, 0);
    const iron = [new T.BoxGeometry(0.44, 0.08, 0.44).translate(0, 2.12, 0), new T.ConeGeometry(0.36, 0.26, 6).translate(0, 2.72, 0)];
    const glow = [new T.BoxGeometry(0.3, 0.36, 0.3).translate(0, 2.38, 0)];
    return [
      { geometry: post, material: fallbackMaterial(colors.timber ?? 0x4f3a28) },
      { geometry: mergeOrFirst(iron), material: fallbackMaterial(colors.iron ?? 0x2f383b, { metalness: 0.55, roughness: 0.45 }) },
      { geometry: mergeOrFirst(glow), material: fallbackMaterial(colors.glow ?? 0xffcf7a, { emissive: colors.glow ?? 0xffb347, roughness: 0.35 }) },
    ];
  }
  if (builder === "chair") {
    const timber = [
      new T.BoxGeometry(0.58, 0.1, 0.54).translate(0, 0.47, 0),
      ...[-0.25, 0.25].flatMap((x) => [-0.22, 0.22].map((z) => new T.BoxGeometry(0.07, 0.43, 0.07).translate(x, 0.215, z))),
      new T.BoxGeometry(0.58, 0.5, 0.08).translate(0, 0.76, -0.27),
    ];
    const fabric = [new T.BoxGeometry(0.5, 0.1, 0.46).translate(0, 0.57, 0)];
    return [
      { geometry: mergeOrFirst(timber), material: fallbackMaterial(colors.timber ?? 0x6b4a30) },
      { geometry: mergeOrFirst(fabric), material: fallbackMaterial(colors.fabric ?? 0x7a332d) },
    ];
  }
  if (builder === "crate") {
    const timber = [
      new T.BoxGeometry(0.94, 0.08, 0.62).translate(0, 0.04, 0),
      ...[-0.3, 0.3].map((z) => new T.BoxGeometry(0.94, 0.48, 0.06).translate(0, 0.32, z)),
      ...[-0.45, 0.45].map((x) => new T.BoxGeometry(0.06, 0.48, 0.62).translate(x, 0.32, 0)),
    ];
    const sleeves = [new T.BoxGeometry(0.42, 0.46, 0.035).rotateZ(-0.12).translate(-0.12, 0.42, 0), new T.BoxGeometry(0.42, 0.46, 0.035).rotateZ(0.12).translate(0.12, 0.42, 0)];
    return [
      { geometry: mergeOrFirst(timber), material: fallbackMaterial(colors.timber ?? 0x8b6846) },
      { geometry: mergeOrFirst(sleeves), material: fallbackMaterial(colors.sleeves ?? 0xd9c8a4) },
    ];
  }
  if (builder === "theatre_seat") {
    const timber = [
      new T.BoxGeometry(0.78, 0.12, 0.72).translate(0, 0.22, 0),
      ...[-0.32, 0.32].flatMap((x) => [-0.28, 0.28].map((z) => new T.BoxGeometry(0.09, 0.24, 0.09).translate(x, 0.12, z))),
      new T.BoxGeometry(0.84, 0.68, 0.12).translate(0, 0.72, -0.34),
    ];
    const velvet = [
      new T.BoxGeometry(0.7, 0.12, 0.64).translate(0, 0.53, 0.02),
      new T.BoxGeometry(0.66, 0.46, 0.08).translate(0, 0.74, -0.27),
    ];
    const brass = [
      ...[-0.4, 0.4].map((x) => new T.BoxGeometry(0.08, 0.08, 0.7).translate(x, 0.64, 0.02)),
      new T.BoxGeometry(0.86, 0.07, 0.15).translate(0, 1.09, -0.34),
    ];
    return [
      { geometry: mergeOrFirst(timber), material: fallbackMaterial(colors.timber ?? 0x4a2d23) },
      { geometry: mergeOrFirst(velvet), material: fallbackMaterial(colors.velvet ?? 0x8f2f2e, { roughness: 0.94 }) },
      { geometry: mergeOrFirst(brass), material: fallbackMaterial(colors.brass ?? 0xc08a35, { metalness: 0.6, roughness: 0.35 }) },
    ];
  }
  if (builder === "arcade_cabinet") {
    const cabinet = [
      new T.BoxGeometry(0.76, 0.88, 0.68).translate(0, 0.44, -0.02),
      new T.BoxGeometry(0.74, 0.98, 0.52).translate(0, 1.36, -0.1),
      new T.BoxGeometry(0.76, 0.12, 0.36).translate(0, 0.93, 0.25),
    ];
    const screen = [new T.BoxGeometry(0.62, 0.5, 0.05).translate(0, 1.34, 0.18)];
    const marquee = [new T.BoxGeometry(0.68, 0.19, 0.05).translate(0, 1.77, 0.31)];
    return [
      { geometry: mergeOrFirst(cabinet), material: fallbackMaterial(colors.cabinet ?? 0x1b2242, { metalness: 0.15, roughness: 0.45 }) },
      { geometry: mergeOrFirst(screen), material: fallbackMaterial(colors.screen ?? 0x38e8ff, { emissive: 0x1ac8e8, roughness: 0.22 }) },
      { geometry: mergeOrFirst(marquee), material: fallbackMaterial(colors.marquee ?? 0xffc766, { emissive: 0xff9a3c, roughness: 0.28 }) },
    ];
  }
  if (builder === "pinball_table") {
    const body = [
      new T.BoxGeometry(0.76, 0.32, 1.32).translate(0, 0.94, 0.02),
      new T.BoxGeometry(0.82, 0.76, 0.26).translate(0, 1.44, -0.58),
    ];
    const chrome = [
      ...[-0.35, 0.35].flatMap((x) => [-0.54, 0.56].map((z) => new T.CylinderGeometry(0.03, 0.022, 0.82, 6).translate(x, 0.41, z))),
    ];
    const playfield = [new T.BoxGeometry(0.68, 0.05, 1.2).translate(0, 1.11, 0.02)];
    const backglass = [new T.BoxGeometry(0.72, 0.62, 0.04).translate(0, 1.46, -0.44)];
    return [
      { geometry: mergeOrFirst(body), material: fallbackMaterial(colors.body ?? 0x241d4a, { metalness: 0.18, roughness: 0.42 }) },
      { geometry: mergeOrFirst(chrome), material: fallbackMaterial(colors.chrome ?? 0xcbd6e2, { metalness: 0.8, roughness: 0.24 }) },
      { geometry: mergeOrFirst(playfield), material: fallbackMaterial(colors.playfield ?? 0x2ee6d6, { emissive: 0x18b4c8, roughness: 0.22 }) },
      { geometry: mergeOrFirst(backglass), material: fallbackMaterial(colors.backglass ?? 0xff5cb8, { emissive: 0xe03a96, roughness: 0.26 }) },
    ];
  }
  if (builder === "arcade_stool") {
    const chrome = [
      new T.CylinderGeometry(0.22, 0.26, 0.05, 6).translate(0, 0.025, 0),
      new T.CylinderGeometry(0.042, 0.055, 0.54, 6).translate(0, 0.3, 0),
    ];
    const cushion = [
      new T.CylinderGeometry(0.23, 0.24, 0.11, 6).translate(0, 0.63, 0),
      new T.BoxGeometry(0.34, 0.16, 0.07).translate(0, 0.8, -0.22),
    ];
    const neon = [new T.CylinderGeometry(0.245, 0.245, 0.036, 6).translate(0, 0.56, 0)];
    return [
      { geometry: mergeOrFirst(chrome), material: fallbackMaterial(colors.chrome ?? 0xc8d4e0, { metalness: 0.8, roughness: 0.24 }) },
      { geometry: mergeOrFirst(cushion), material: fallbackMaterial(colors.cushion ?? 0xb83878, { roughness: 0.55 }) },
      { geometry: mergeOrFirst(neon), material: fallbackMaterial(colors.neon ?? 0x38e8ff, { emissive: 0x1ac8e8, roughness: 0.25 }) },
    ];
  }
  const box = new T.BoxGeometry(1.2, 1.0, 1.2).translate(0, 0.5, 0);
  return [{ geometry: box, material: fallbackMaterial(0x8d8a7c) }];
}

function mergeOrFirst(list) {
  if (list.length === 1) return list[0];
  const merged = T.mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)), false);
  list.forEach((g) => g.dispose());
  return merged;
}

export function proceduralFallbackTemplate(assetId, lod = "low", spec = null) {
  const primitives = fallbackPrimitives(spec);
  return makeTemplate({
    assetId,
    lod,
    primitives,
    textures: [],
    loadMs: 0,
    fallback: true,
    error: "procedural_fallback",
    manifestEntry: null,
  });
}

// ---------- Asset manager ----------

export class AssetManager {
  constructor({
    manifestUrl = "assets/foundry/manifest.json",
    fetchImpl = typeof fetch === "function" ? fetch.bind(globalThis) : null,
    imageLoader = null,
    origin = globalThis.location?.href ?? "http://localhost/",
    fallbackFor = null,
    budgets = assetBudget("high"),
    maxGpuMB = null,
    maxTriangles = null,
    disposeUnused = true,
  } = {}) {
    this.manifestUrl = manifestUrl;
    this.manifestHref = new URL(manifestUrl, origin).href;
    this.origin = origin;
    this.fetchImpl = fetchImpl;
    this.imageLoader = imageLoader;
    this.fallbackFor = fallbackFor;
    this.disposeUnused = disposeUnused !== false;
    this.budget = createAssetBudget({
      maxGpuMB: maxGpuMB ?? budgets.maxGpuMB,
      maxTriangles: maxTriangles ?? budgets.maxTriangles,
    });
    this.manifest = null;
    this.manifestPromise = null;
    this.manifestErrors = [];
    this.manifestError = null;
    this.manifestLoadMs = 0;
    this.manifestLoaded = false;
    this.templates = new Map();
    this.inflight = new Map();
    this.refs = new Map();
    this.loadTimes = new Map();
    this.errors = [];
    this.fallbackCount = 0;
    this.loadCount = 0;
    this.disposed = new Set();
    this.emissive = new Set();
    this.night = 0;
  }

  async loadManifest() {
    if (this.manifestPromise) return this.manifestPromise;
    this.manifestPromise = (async () => {
      const started = now();
      try {
        if (!this.fetchImpl) throw Object.assign(new Error("No fetch available"), { code: "no_fetch" });
        const response = await this.fetchImpl(this.manifestHref);
        if (!response?.ok) throw Object.assign(new Error(`Manifest HTTP ${response?.status ?? "error"}`), { code: "manifest_http" });
        const manifest = await response.json();
        const result = validateManifest(manifest);
        this.manifest = manifest;
        this.manifestErrors = result.errors;
        if (!result.ok) {
          this.manifestError = result.errors[0] ?? "Invalid manifest";
          this.errors.push({ assetId: null, lod: null, code: "invalid_manifest", message: this.manifestError, at: Date.now() });
        } else {
          this.manifestLoaded = true;
        }
      } catch (error) {
        this.manifestError = error?.message ?? "Manifest failed";
        this.manifestErrors = [this.manifestError];
        this.errors.push({ assetId: null, lod: null, code: error?.code ?? "manifest_error", message: this.manifestError, at: Date.now() });
      } finally {
        this.manifestLoadMs = now() - started;
      }
      return this.manifest;
    })();
    return this.manifestPromise;
  }

  entry(assetId) {
    return this.manifest?.assets?.[assetId] ?? null;
  }

  estimate(assetId, lod) {
    const key = `${assetId}:${lod}`;
    const template = this.templates.get(key);
    if (template) return { gpuBytes: template.gpuBytes, triangles: template.triangles };
    const entry = this.entry(assetId)?.lods?.[lod];
    if (entry?.estimate) return { gpuBytes: entry.estimate.gpuBytes ?? 0, triangles: entry.triangles ?? 0 };
    if (entry) return { gpuBytes: (entry.bytes ?? 0) * 2, triangles: entry.triangles ?? 0 };
    return { gpuBytes: 4096, triangles: 40 };
  }

  canLoad(assetId, lod) {
    return this.budget.canAdmit(`${assetId}:${lod}`, this.estimate(assetId, lod));
  }

  pickAffordableLod(assetId, preferred) {
    for (const lod of cheaperLods(preferred)) if (this.canLoad(assetId, lod)) return lod;
    return null;
  }

  async loadAsset(assetId, lod = "high", { ignoreBudget = false } = {}) {
    if (!ASSET_LODS.includes(lod)) throw new Error(`Unknown LOD: ${lod}`);
    const key = `${assetId}:${lod}`;
    if (this.templates.has(key)) return this.templates.get(key);
    if (this.inflight.has(key)) return this.inflight.get(key);
    const task = this.#loadAsset(assetId, lod, key, ignoreBudget);
    this.inflight.set(key, task);
    try {
      return await task;
    } finally {
      this.inflight.delete(key);
    }
  }

  async #loadAsset(assetId, lod, key, ignoreBudget) {
    const started = now();
    let lastError = null;
    if (!this.manifestPromise) await this.loadManifest();
    else await this.manifestPromise;
    const spec = this.entry(assetId);
    try {
      if (!this.manifestLoaded) throw Object.assign(new Error(this.manifestError ?? "Manifest unavailable"), { code: "manifest_unavailable" });
      const lodDef = spec?.lods?.[lod];
      if (!lodDef) throw Object.assign(new Error(`Missing ${lod} for ${assetId}`), { code: "missing_lod" });
      const estimate = this.estimate(assetId, lod);
      if (!ignoreBudget && !this.budget.canAdmit(key, estimate)) {
        throw Object.assign(new Error(`Budget is full for ${assetId}:${lod}`), { code: "budget_exceeded" });
      }
      if (!this.fetchImpl) throw Object.assign(new Error("No fetch available"), { code: "no_fetch" });
      const url = resolveAssetUrl(lodDef.url, this.manifestHref, this.origin);
      const response = await this.fetchImpl(url);
      if (!response?.ok) throw Object.assign(new Error(`Asset HTTP ${response?.status ?? "error"}`), { code: "asset_http" });
      const buffer = await response.arrayBuffer();
      if ((lodDef.bytes ?? 0) > 0 && buffer.byteLength !== lodDef.bytes) {
        throw Object.assign(new Error(`Asset size mismatch: ${buffer.byteLength} vs ${lodDef.bytes}`), { code: "size_mismatch" });
      }
      const hash = await sha256Hex(buffer);
      if (hash && lodDef.hash && hash !== lodDef.hash) {
        throw Object.assign(new Error(`Asset hash mismatch for ${assetId}:${lod}`), { code: "hash_mismatch" });
      }
      const book = readGLB(buffer);
      const textures = await this.#buildTextures(book, assetId, lod);
      const materials = book.materials.map((def, i) => {
        const texIndex = def.baseColorTexture;
        const map = textures[texIndex]?.texture ?? null;
        const material = materialFromDef(def, map);
        material.name = `${assetId}:${def.name}`;
        if (material.emissive && (material.emissive.r > 0 || material.emissive.g > 0 || material.emissive.b > 0)) this.emissive.add(material);
        return material;
      });
      const primitives = book.entries.map((entry, i) => ({
        geometry: geometryFromEntry(entry),
        material: materials[entry.material] ?? materials[0] ?? materialFromDef({ ...(book.materials[0] ?? {}), name: "fallback" }, null),
        name: entry.name ?? `${assetId}:${i}`,
      }));
      const textureBytes = textures.reduce((sum, t) => sum + (t?.bytes ?? 0), 0);
      const template = makeTemplate({
        assetId,
        lod,
        primitives,
        textures: textures.map((t) => t?.texture).filter(Boolean),
        textureBytes,
        loadMs: now() - started,
        fallback: false,
        manifestEntry: lodDef,
      });
      if (!ignoreBudget && !this.budget.add(key, { gpuBytes: template.gpuBytes, triangles: template.triangles })) {
        // Race with another load: clean up and fall back rather than exceed a budget.
        this.#disposeTemplate(template);
        throw Object.assign(new Error(`Budget is full for ${assetId}:${lod}`), { code: "budget_exceeded" });
      }
      if (ignoreBudget) this.budget.add(key, { gpuBytes: template.gpuBytes, triangles: template.triangles });
      template.refs = 0;
      this.templates.set(key, template);
      this.loadTimes.set(key, template.loadMs);
      this.loadCount += 1;
      this.#applyNightToMaterials(template);
      return template;
    } catch (error) {
      lastError = error;
      this.errors.push({ assetId, lod, code: error?.code ?? "load_error", message: error?.message ?? String(error), at: Date.now() });
      if (this.errors.length > 80) this.errors.splice(0, this.errors.length - 80);
      const fallback = this.#fallback(assetId, lod, spec, error);
      this.templates.set(key, fallback);
      this.loadTimes.set(key, now() - started);
      return fallback;
    }
  }

  async #buildTextures(book, assetId, lod) {
    const result = [];
    const sourceCache = new Map();
    for (let i = 0; i < book.textures.length; i++) {
      const textureDef = book.textures[i];
      const imageIndex = textureDef.source;
      const image = book.images[imageIndex];
      if (!image) {
        result.push(null);
        continue;
      }
      let entry = sourceCache.get(imageIndex);
      if (!entry) {
        entry = (async () => {
          if (!this.imageLoader) return null;
          try {
            const decoded = await this.imageLoader(image.bytes, image.mimeType);
            return textureFromImage(decoded, image.bytes.byteLength);
          } catch (error) {
            this.errors.push({ assetId, lod, code: "image_failed", message: error?.message ?? "Image decode failed", at: Date.now() });
            return null;
          }
        })();
        sourceCache.set(imageIndex, entry);
      }
      result.push(await entry);
    }
    return result;
  }

  #fallback(assetId, lod, spec, error) {
    this.fallbackCount += 1;
    const template = this.fallbackFor
      ? this.fallbackFor(assetId, lod, spec, error)
      : proceduralFallbackTemplate(assetId, lod, null);
    template.fallback = true;
    template.error = error?.code ?? "procedural_fallback";
    template.loadMs = 0;
    if (!this.budget.entries.has(template.key)) this.budget.add(template.key, { gpuBytes: template.gpuBytes, triangles: template.triangles });
    this.#applyNightToMaterials(template);
    return template;
  }

  retain(template) {
    if (!template) return template;
    template.refs += 1;
    this.refs.set(template.key, template.refs);
    return template;
  }

  release(template) {
    if (!template) return false;
    template.refs = Math.max(0, template.refs - 1);
    this.refs.set(template.key, template.refs);
    if (template.refs > 0) return false;
    if (!this.disposeUnused) return false;
    const cached = this.templates.get(template.key);
    if (cached !== template) return false;
    this.templates.delete(template.key);
    this.budget.remove(template.key);
    this.#disposeTemplate(template);
    return true;
  }

  #disposeTemplate(template) {
    for (const primitive of template.primitives) {
      primitive.geometry?.dispose?.();
      primitive.material?.dispose?.();
      this.emissive.delete(primitive.material);
    }
    for (const texture of template.textures) texture?.dispose?.();
    this.disposed.add(template.key);
  }

  #applyNightToMaterials(template) {
    for (const material of template.materials) {
      if (!this.emissive.has(material)) continue;
      material.emissiveIntensity = 0.45 + 1.35 * this.night;
    }
  }

  setNight(night) {
    this.night = Math.min(1, Math.max(0, Number(night) || 0));
    for (const material of this.emissive) {
      if (!material.userData?.disposed) material.emissiveIntensity = 0.45 + 1.35 * this.night;
    }
  }

  /** Build one group of shared geometry/material meshes, instanced for repeated placements. */
  createInstances(template, matrices = [], { name = "" } = {}) {
    const group = new T.Group();
    group.name = name || template.assetId;
    const list = matrices.length ? matrices : [new T.Matrix4()];
    const instanced = list.length > 1;
    for (const primitive of template.primitives) {
      let mesh;
      if (instanced) {
        mesh = new T.InstancedMesh(primitive.geometry, primitive.material, list.length);
        for (let i = 0; i < list.length; i++) mesh.setMatrixAt(i, list[i]);
        mesh.instanceMatrix.needsUpdate = true;
        if (typeof mesh.computeBoundingSphere === "function") mesh.computeBoundingSphere();
        else mesh.frustumCulled = false;
      } else {
        mesh = new T.Mesh(primitive.geometry, primitive.material);
        list[0].decompose(mesh.position, mesh.quaternion, mesh.scale);
      }
      mesh.name = primitive.name ?? template.assetId;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.assetId = template.assetId;
      mesh.userData.lod = template.lod;
      group.add(mesh);
    }
    group.userData = { assetId: template.assetId, lod: template.lod, instances: list.length, fallback: template.fallback, triangles: template.triangles * list.length };
    return group;
  }

  snapshot() {
    const budget = this.budget.snapshot();
    const loaded = [...this.templates.values()].map((t) => ({
      key: t.key,
      assetId: t.assetId,
      lod: t.lod,
      state: t.fallback ? "fallback" : "loaded",
      fallback: t.fallback,
      error: t.error,
      triangles: t.triangles,
      vertices: t.vertices,
      gpuBytes: t.gpuBytes,
      materials: t.materials.size,
      textures: t.textures.size,
      primitives: t.primitives.length,
      loadMs: this.loadTimes.get(t.key) ?? t.loadMs,
      refs: t.refs,
    }));
    return {
      manifestUrl: this.manifestUrl,
      manifestVersion: this.manifest?.version ?? null,
      manifestLoaded: this.manifestLoaded,
      manifestError: this.manifestError,
      manifestErrors: [...this.manifestErrors],
      manifestLoadMs: this.manifestLoadMs,
      assetsCount: Object.keys(this.manifest?.assets ?? {}).length,
      loadedAssets: loaded,
      loadedCount: loaded.length,
      loadCount: this.loadCount,
      fallbacks: this.fallbackCount,
      errors: [...this.errors],
      loadTimes: Object.fromEntries(this.loadTimes),
      budget,
      gpuBytes: budget.usedGpuBytes,
      gpuMB: budget.usedGpuMB,
      triangles: budget.usedTriangles,
      drawCalls: [...this.templates.values()].reduce((sum, t) => sum + t.primitives.length, 0),
    };
  }

  setBudget(config = {}) {
    this.budget.setLimits(config);
  }

  dispose() {
    for (const template of this.templates.values()) this.#disposeTemplate(template);
    this.templates.clear();
    this.inflight.clear();
    for (const key of this.budget.snapshot().keys) this.budget.remove(key);
  }
}

// ---------- Spatial chunk streaming ----------

export class SpatialAssetStreamer {
  constructor({
    manager,
    scene,
    placements = [],
    chunkSize = 10,
    loadRadius = 38,
    unloadRadius = 50,
    lodDistances = { highMetres: 14, mediumMetres: 38 },
    layer = null,
    name = "asset-foundry-chunks",
  } = {}) {
    this.manager = manager;
    this.scene = scene;
    this.chunkSize = chunkSize;
    this.loadRadius = loadRadius;
    this.unloadRadius = unloadRadius;
    this.lodDistances = { ...lodDistances };
    this.chunks = groupPlacementsByChunk(placements, chunkSize);
    this.active = new Map();
    this.pending = new Set();
    this.group = new T.Group();
    this.group.name = name;
    this.layer = layer;
    this.budgetSkipped = 0;
    this.chunkLoads = 0;
    this.camera = { x: 0, z: 0 };
    this.updatePromise = null;
    if (scene) scene.add(this.group);
    this.setLayer(layer);
  }

  setLayer(layer) {
    this.layer = Number.isInteger(layer) ? layer : null;
    const apply = (root) => root.traverse((o) => this.layer !== null && o.layers.set(this.layer));
    apply(this.group);
    for (const entry of this.active.values()) apply(entry.group);
  }

  setLodDistances(next = {}) {
    this.lodDistances = { ...this.lodDistances, ...next };
  }

  setRadii({ loadRadius, unloadRadius } = {}) {
    if (Number.isFinite(loadRadius)) this.loadRadius = loadRadius;
    if (Number.isFinite(unloadRadius)) this.unloadRadius = Math.max(this.loadRadius + 1, unloadRadius);
  }

  update(camera) {
    if (camera?.position) this.camera = { x: camera.position.x, z: camera.position.z };
    else if (camera) this.camera = { x: camera.x ?? 0, z: camera.z ?? 0 };
    if (this.updatePromise) return this.updatePromise;
    this.updatePromise = this.#tick().finally(() => {
      this.updatePromise = null;
    });
    return this.updatePromise;
  }

  async #tick() {
    await this.manager.loadManifest().catch(() => {});
    const camera = { ...this.camera };
    const tasks = [];
    for (const [key, chunk] of this.chunks) {
      const dist = chunkDistance(camera, chunk.cx, chunk.cz, this.chunkSize);
      const active = this.active.has(key);
      if (active) {
        if (!shouldLoadChunk(dist, true, { loadRadius: this.loadRadius, unloadRadius: this.unloadRadius })) {
          this.#unload(key);
          continue;
        }
        const desired = chooseLod(dist, this.lodDistances);
        const entry = this.active.get(key);
        if (desired !== entry.desiredLod && !this.pending.has(key)) tasks.push(this.#rebuild(key, chunk, desired));
      } else if (!this.pending.has(key) && shouldLoadChunk(dist, false, { loadRadius: this.loadRadius, unloadRadius: this.unloadRadius })) {
        const desired = chooseLod(dist, this.lodDistances);
        tasks.push(this.#build(key, chunk, desired));
      }
    }
    if (tasks.length) await Promise.all(tasks);
  }

  async #build(key, chunk, desiredLod) {
    if (this.pending.has(key)) return;
    this.pending.add(key);
    const started = now();
    const templates = [];
    try {
      const byAsset = new Map();
      for (const placement of chunk.placements) {
        if (!byAsset.has(placement.assetId)) byAsset.set(placement.assetId, []);
        byAsset.get(placement.assetId).push(placement);
      }
      const built = { group: new T.Group(), assets: [], drawCalls: 0, triangles: 0, desiredLod, lods: { low: 0, medium: 0, high: 0 }, instances: 0 };
      built.group.name = `foundry-chunk-${key}`;
      for (const [assetId, list] of byAsset) {
        const lod = this.manager.pickAffordableLod(assetId, desiredLod);
        if (!lod) {
          this.budgetSkipped += 1;
          continue;
        }
        const template = await this.manager.loadAsset(assetId, lod);
        this.manager.retain(template);
        templates.push(template);
        const matrices = list.map((p) => new T.Matrix4().compose(
          new T.Vector3(p.x, p.y, p.z),
          new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), p.yaw ?? 0),
          new T.Vector3(p.scale ?? 1, p.scale ?? 1, p.scale ?? 1),
        ));
        const group = this.manager.createInstances(template, matrices, { name: `${key}:${assetId}:${lod}` });
        built.group.add(group);
        built.assets.push({ assetId, lod, count: list.length, fallback: template.fallback, template });
        built.lods[lod] += 1;
        built.drawCalls += template.primitives.length;
        built.triangles += template.triangles * list.length;
        built.instances += list.length;
      }
      const used = Object.entries(built.lods).filter(([, count]) => count > 0);
      built.lod = used.length === 1 ? used[0][0] : used.length > 1 ? "mixed" : "none";
      built.loadMs = now() - started;
      if (this.layer !== null) built.group.traverse((o) => o.layers.set(this.layer));
      const previous = this.active.get(key);
      if (previous) {
        this.group.remove(previous.group);
        this.#releaseEntry(previous);
      }
      this.group.add(built.group);
      this.active.set(key, { key, cx: chunk.cx, cz: chunk.cz, ...built });
      this.chunkLoads += 1;
    } catch (error) {
      for (const template of templates) this.manager.release(template);
      this.manager.errors.push({ assetId: null, lod: null, code: "chunk_error", message: error?.message ?? String(error), at: Date.now() });
    } finally {
      this.pending.delete(key);
    }
  }

  async #rebuild(key, chunk, lod) {
    await this.#build(key, chunk, lod);
  }

  #releaseEntry(entry) {
    if (!entry) return;
    entry.group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose?.();
    });
    for (const asset of entry.assets) this.manager.release(asset.template);
  }

  #unload(key) {
    const entry = this.active.get(key);
    if (!entry) return;
    this.active.delete(key);
    this.group.remove(entry.group);
    this.#releaseEntry(entry);
  }

  clear() {
    for (const key of [...this.active.keys()]) this.#unload(key);
  }

  snapshot() {
    const lods = { low: 0, medium: 0, high: 0 };
    let drawCalls = 0;
    let triangles = 0;
    let instances = 0;
    const chunks = [];
    for (const entry of this.active.values()) {
      for (const lod of Object.keys(lods)) lods[lod] += entry.lods[lod] ?? 0;
      drawCalls += entry.drawCalls;
      triangles += entry.triangles;
      instances += entry.instances;
      chunks.push({
        key: entry.key,
        cx: entry.cx,
        cz: entry.cz,
        lod: entry.lod,
        triangles: entry.triangles,
        drawCalls: entry.drawCalls,
        instances: entry.instances,
        loadMs: entry.loadMs,
        assets: entry.assets.map((a) => ({ assetId: a.assetId, lod: a.lod, count: a.count, fallback: a.fallback })),
      });
    }
    return {
      activeChunks: this.active.size,
      totalChunks: this.chunks.size,
      pending: this.pending.size,
      lods,
      drawCalls,
      triangles,
      instances,
      budgetSkipped: this.budgetSkipped,
      chunkLoads: this.chunkLoads,
      chunks,
    };
  }

  dispose() {
    this.clear();
    if (this.group.parent) this.group.parent.remove(this.group);
  }
}
