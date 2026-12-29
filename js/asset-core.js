// filename: js/asset-core.js
// Asset Foundry rules (issue #74): manifest validation, LOD and spatial chunk
// math, GPU/triangle budgets and sizing estimates. DOM-free so the offline
// validator, runtime loader and Node tests all read the same rules.

export const ASSET_LODS = Object.freeze(["low", "medium", "high"]);
export const ASSET_SCHEMA_VERSION = 1;
export const DEFAULT_ASSET_BUDGETS = Object.freeze({
  low: Object.freeze({ maxGpuMB: 24, maxTriangles: 12000, highMetres: 5, mediumMetres: 17 }),
  medium: Object.freeze({ maxGpuMB: 64, maxTriangles: 36000, highMetres: 9, mediumMetres: 26 }),
  high: Object.freeze({ maxGpuMB: 160, maxTriangles: 90000, highMetres: 14, mediumMetres: 38 }),
});
export const ASSET_BUDGETS = DEFAULT_ASSET_BUDGETS;

export function assetBudget(tier = "medium", { touch = false } = {}) {
  const id = Object.prototype.hasOwnProperty.call(DEFAULT_ASSET_BUDGETS, tier) ? tier : "medium";
  const base = DEFAULT_ASSET_BUDGETS[id];
  const scale = touch ? 0.65 : 1;
  return {
    tier: id,
    maxGpuMB: Math.round(base.maxGpuMB * scale * 10) / 10,
    maxTriangles: Math.round(base.maxTriangles * scale),
    highMetres: base.highMetres * (touch ? 0.8 : 1),
    mediumMetres: base.mediumMetres * (touch ? 0.8 : 1),
  };
}

export const SAFE_ASSET_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const SHA256_HEX = /^[0-9a-f]{64}$/;

export function safeRelativeAssetUrl(url) {
  if (typeof url !== "string" || !url || url.length > 512) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return false;
  if (url.startsWith("/") || url.includes("\\") || /[\u0000-\u001f]/.test(url)) return false;
  if (url.includes("?") || url.includes("#")) return false;
  const parts = url.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false;
  return true;
}

export function resolveAssetUrl(url, manifestUrl, origin = "http://localhost/") {
  if (!safeRelativeAssetUrl(url)) throw new Error(`Unsafe asset URL: ${url}`);
  if (!safeRelativeAssetUrl(manifestUrl) && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(manifestUrl)) {
    throw new Error(`Unsafe manifest URL: ${manifestUrl}`);
  }
  const base = new URL(manifestUrl, origin);
  const baseOrigin = base.origin;
  const resolved = new URL(url, base);
  if (resolved.origin !== baseOrigin) throw new Error(`Asset URL leaves the town origin: ${url}`);
  return resolved.href;
}

export function validateManifest(manifest) {
  const errors = [];
  const add = (message) => errors.push(message);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { ok: false, errors: ["Manifest must be an object"] };
  }
  if (manifest.schemaVersion !== ASSET_SCHEMA_VERSION) add(`schemaVersion must be ${ASSET_SCHEMA_VERSION}`);
  if (typeof manifest.version !== "string" || !manifest.version.trim()) add("version is required");
  if (typeof manifest.license !== "string" || !manifest.license.trim()) add("license is required");
  if (typeof manifest.source !== "string" || !manifest.source.trim()) add("source is required");
  const assets = manifest.assets;
  if (!assets || typeof assets !== "object" || Array.isArray(assets)) {
    add("assets must be an object keyed by asset id");
    return { ok: false, errors };
  }
  const ids = Object.keys(assets);
  if (!ids.length) add("assets must contain at least one asset");
  for (const id of ids) {
    const asset = assets[id];
    const at = `assets.${id}`;
    if (!SAFE_ASSET_ID.test(id)) add(`${at}: invalid asset id`);
    if (!asset || typeof asset !== "object" || Array.isArray(asset)) {
      add(`${at}: must be an object`);
      continue;
    }
    for (const key of ["name", "license", "author", "source", "retrievedAt", "version"]) {
      if (typeof asset[key] !== "string" || !asset[key].trim()) add(`${at}.${key} is required`);
    }
    if (asset.license && !/^(CC0|Public Domain|Original|CC-BY)/i.test(asset.license)) {
      add(`${at}.license must be original, CC0, public domain, or CC-BY redistributable`);
    }
    if (asset.license && /CC-BY/i.test(asset.license) && typeof asset.attribution !== "string") {
      add(`${at}.attribution is required for CC-BY`);
    }
    if (asset.collider !== undefined) {
      const c = asset.collider;
      if (!c || !["box", "cylinder"].includes(c.type)) add(`${at}.collider.type must be box or cylinder`);
      else if (!(Number(c.height) > 0)) add(`${at}.collider.height must be positive`);
      else if (c.type === "box" && !(Number(c.halfX) > 0 && Number(c.halfZ) > 0)) add(`${at}.collider box needs halfX and halfZ`);
      else if (c.type === "cylinder" && !(Number(c.radius) > 0)) add(`${at}.collider cylinder needs radius`);
    }
    const lods = asset.lods;
    if (!lods || typeof lods !== "object" || Array.isArray(lods)) {
      add(`${at}.lods must be an object`);
      continue;
    }
    for (const lod of ASSET_LODS) {
      const entry = lods[lod];
      const lat = `${at}.lods.${lod}`;
      if (!entry) {
        add(`${lat} is required`);
        continue;
      }
      if (!safeRelativeAssetUrl(entry.url)) add(`${lat}.url must be a local relative path`);
      if (typeof entry.hash !== "string" || !SHA256_HEX.test(entry.hash)) add(`${lat}.hash must be a lowercase SHA-256 hex string`);
      if (!Number.isInteger(entry.bytes) || entry.bytes <= 0) add(`${lat}.bytes must be positive`);
      if (!Number.isInteger(entry.triangles) || entry.triangles <= 0) add(`${lat}.triangles must be positive`);
      if (!Number.isInteger(entry.vertices) || entry.vertices <= 0) add(`${lat}.vertices must be positive`);
      if (entry.estimate !== undefined) {
        const e = entry.estimate;
        if (!e || typeof e !== "object") add(`${lat}.estimate must be an object`);
        else for (const key of ["gpuBytes", "geometryBytes", "textureBytes"]) {
          if (!Number.isFinite(e[key]) || e[key] < 0) add(`${lat}.estimate.${key} must be non-negative`);
        }
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

export function chooseLod(distance, thresholds = {}) {
  const high = Number.isFinite(thresholds.highMetres ?? thresholds.high) ? thresholds.highMetres ?? thresholds.high : 12;
  const medium = Number.isFinite(thresholds.mediumMetres ?? thresholds.medium) ? thresholds.mediumMetres ?? thresholds.medium : 28;
  if (!Number.isFinite(distance)) return "low";
  if (distance <= high) return "high";
  if (distance <= medium) return "medium";
  return "low";
}

export function cheaperLods(from = "high") {
  const i = ASSET_LODS.indexOf(from);
  if (i < 0) return ["medium", "low"];
  return ASSET_LODS.slice(0, i + 1).reverse();
}

export function estimateTextureBytes(width, height, { mipmaps = true, compression = 1 } = {}) {
  if (!(width > 0 && height > 0)) return 0;
  const base = width * height * 4 * compression;
  return Math.round(mipmaps ? base * 4 / 3 : base);
}

export function estimateGeometryBytes({ positions = 0, normals = 0, uvs = 0, colors = 0, indices = 0, colorSize = 3 } = {}) {
  return Math.max(0, Math.round(positions * 4 + normals * 4 + uvs * 4 + colors * colorSize * 4 + indices));
}

export function formatBytes(value) {
  const n = Number(value) || 0;
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatMs(value) {
  const n = Number(value) || 0;
  return n < 10 ? `${n.toFixed(1)} ms` : `${Math.round(n)} ms`;
}

export function createAssetBudget({ maxGpuMB = 64, maxTriangles = 36000 } = {}) {
  const entries = new Map();
  const limits = { maxGpuBytes: Math.max(0, maxGpuMB) * 1024 * 1024, maxTriangles: Math.max(0, maxTriangles) };
  const totals = () => {
    let gpuBytes = 0;
    let triangles = 0;
    for (const entry of entries.values()) {
      gpuBytes += entry.gpuBytes;
      triangles += entry.triangles;
    }
    return { gpuBytes, triangles };
  };
  return {
    limits,
    entries,
    canAdmit(key, estimate = {}) {
      if (entries.has(key)) return true;
      const used = totals();
      const gpuBytes = Math.max(0, Number(estimate.gpuBytes) || 0);
      const triangles = Math.max(0, Number(estimate.triangles) || 0);
      return used.gpuBytes + gpuBytes <= limits.maxGpuBytes && used.triangles + triangles <= limits.maxTriangles;
    },
    add(key, estimate = {}) {
      if (entries.has(key)) return false;
      entries.set(key, {
        gpuBytes: Math.max(0, Number(estimate.gpuBytes) || 0),
        triangles: Math.max(0, Number(estimate.triangles) || 0),
      });
      return true;
    },
    remove(key) {
      return entries.delete(key);
    },
    setLimits(next = {}) {
      if (Number.isFinite(next.maxGpuMB)) limits.maxGpuBytes = Math.max(0, next.maxGpuMB) * 1024 * 1024;
      if (Number.isFinite(next.maxTriangles)) limits.maxTriangles = Math.max(0, next.maxTriangles);
    },
    snapshot() {
      const used = totals();
      return {
        usedGpuBytes: used.gpuBytes,
        usedGpuMB: used.gpuBytes / (1024 * 1024),
        usedTriangles: used.triangles,
        maxGpuBytes: limits.maxGpuBytes,
        maxGpuMB: limits.maxGpuBytes / (1024 * 1024),
        maxTriangles: limits.maxTriangles,
        keys: [...entries.keys()],
      };
    },
  };
}

export const chunkCoord = (value, size) => Math.floor(value / size);
export const chunkKey = (cx, cz) => `${cx}:${cz}`;

export function chunkCenter(cx, cz, size) {
  return { x: (cx + 0.5) * size, z: (cz + 0.5) * size };
}

export function chunkDistance(camera, cx, cz, size) {
  const center = chunkCenter(cx, cz, size);
  return Math.hypot(camera.x - center.x, camera.z - center.z);
}

export function shouldLoadChunk(distance, active, { loadRadius, unloadRadius }) {
  if (!Number.isFinite(distance)) return false;
  if (active) return distance <= unloadRadius;
  return distance <= loadRadius;
}

export function groupPlacementsByChunk(placements, chunkSize) {
  const chunks = new Map();
  for (const placement of placements) {
    const cx = chunkCoord(placement.x, chunkSize);
    const cz = chunkCoord(placement.z, chunkSize);
    const key = chunkKey(cx, cz);
    if (!chunks.has(key)) chunks.set(key, { key, cx, cz, placements: [] });
    chunks.get(key).placements.push(placement);
  }
  return chunks;
}

export function diagnosticsSummary(snapshot) {
  const lines = [];
  if (!snapshot) return lines;
  lines.push(`${snapshot.loadedAssets?.length ?? 0} assets · ${snapshot.activeChunks ?? 0} chunks · ${snapshot.triangles ?? 0} tris`);
  return lines;
}

export async function sha256Hex(input) {
  const bytes = input instanceof Uint8Array
    ? input
    : input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : null;
  if (!bytes) throw new Error("sha256Hex needs bytes");
  const subtle = globalThis.crypto?.subtle;
  if (!subtle?.digest) return null;
  const exact = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer
    : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const digest = await subtle.digest("SHA-256", exact);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
