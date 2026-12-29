#!/usr/bin/env node
// filename: scripts/validate-assets.mjs
// Offline manifest and GLB validator for the Asset Foundry. Checks schema,
// local-only URLs, SHA-256 hashes, byte sizes, tri counts and supported core
// glTF features without fetching anything or needing a browser.

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ASSET_LODS, resolveAssetUrl, validateManifest } from "../js/asset-core.js";
import { readGLB } from "../js/glb.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = resolve(ROOT, process.argv[2] ?? "assets/foundry/manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const result = validateManifest(manifest);
const errors = [...result.errors];
let totalBytes = 0;
let totalTriangles = 0;
for (const [id, asset] of Object.entries(manifest.assets ?? {})) {
  for (const lod of ASSET_LODS) {
    const entry = asset.lods?.[lod];
    if (!entry) continue;
    try {
      resolveAssetUrl(entry.url, manifestPath.replace(`${ROOT}/`, ""));
      const file = resolve(dirname(manifestPath), entry.url);
      if (!file.startsWith(dirname(manifestPath))) throw new Error("asset escapes manifest folder");
      const bytes = readFileSync(file);
      if (bytes.length !== statSync(file).size) throw new Error("byte size read mismatch");
      if (bytes.length !== entry.bytes) throw new Error(`bytes ${bytes.length} != manifest ${entry.bytes}`);
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (hash !== entry.hash) throw new Error(`hash ${hash} != manifest ${entry.hash}`);
      const book = readGLB(bytes);
      if (book.stats.triangles !== entry.triangles) throw new Error(`triangles ${book.stats.triangles} != manifest ${entry.triangles}`);
      if (book.stats.vertices !== entry.vertices) throw new Error(`vertices ${book.stats.vertices} != manifest ${entry.vertices}`);
      if (book.stats.materials !== entry.materials) throw new Error(`materials ${book.stats.materials} != manifest ${entry.materials}`);
      if (book.stats.textures !== entry.textures) throw new Error(`textures ${book.stats.textures} != manifest ${entry.textures}`);
      totalBytes += bytes.length;
      totalTriangles += book.stats.triangles;
    } catch (error) {
      errors.push(`${id}.${lod}: ${error.message}`);
    }
  }
}
if (errors.length) {
  for (const error of errors) console.error(`ERROR: ${error}`);
  process.exit(1);
}
console.log(`Asset Foundry OK: ${Object.keys(manifest.assets).length} assets, ${ASSET_LODS.length} LODs each, ${(totalBytes / 1024).toFixed(1)} KB, ${totalTriangles} triangles`);
