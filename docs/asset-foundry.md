# Asset Foundry (v0.15.0 proposed, issue #74)

The Asset Foundry turns Rivet from a purely procedural low-poly town into a
hybrid procedural + authored-asset engine. It adds a reusable same-origin
glTF/GLB runtime, an offline authoring/validation pipeline, original CC0
demonstration assets and an opt-in south-east glade where the system is visible.

**Proposed version:** v0.15.0 for review. PR #79 (Whispering Creek Trail) is
proposed as v0.14.0; this branch starts from `origin/main` and is independent of
it, so the release notes and roadmap should be reconciled by the integrator.

## Turn it on

Add `FEATURES: { ASSET_FOUNDRY: true }` to a **test** site's `config.js` (or the
Experimental Laboratory example). No server change, auth change, credential,
network service or paid dependency is involved. With `ASSET_FOUNDRY` off,
nothing is cleared, placed or fetched. The live `config.js` is intentionally
unchanged.

The glade is centred around `(77, 77)` beyond the south-east houses, reachable
from town on foot; its entry sign is at `(68, 68)`. Walk to the entry and press
**E** / tap the prompt to open the live **Asset Foundry diagnostics** panel, or
select the map pin / waypoint.

## Rights and original assets

Every shipped asset in `assets/foundry/` is an original procedural work created
by `scripts/build-foundry-assets.mjs` and released under **CC0-1.0**. No
BlenderKit add-on, paid asset, downloaded library, recognizable protected work
or external catalog is bundled or contacted. The manifest records, per asset:
name, license and license URL, author, source, retrieval date, version, collision
proxy, and per-LOD URL, SHA-256 hash, byte size, triangle/vertex counts,
material/texture counts and GPU estimate.

The offline builder is deterministic; running it again produces the same hashes.
Assets are small self-contained GLBs with embedded 16×16 PNG textures (PBR
base-color factor + texture variation, metallic/roughness factors, emissive for
lantern glass), plus `listening_chair` and `record_crate` added for the walkable
Grommet's Grooves interior in v0.16.0 and `theatre_seat` added for The Mechanical
Theatre in v0.17.0. Total download is about 591 KB for 8 assets × 3 LODs.

### Blender-to-Rivet offline pipeline

Blender is an **offline authoring tool**, never a browser/server dependency.
Use either an original Blender model or a verified CC0/public-domain asset
cleared for public redistribution, record its provenance in the manifest, then:

1. **Scale/orientation/origin:** metres, Y-up for glTF export, +Z forward, origin
   at ground contact centre, apply object transforms (`Ctrl+A`) and triangulate
   (`bpy.ops.object.modifier_add(type='TRIANGULATE')` or apply a triangulate
   modifier). Keep one root node per asset.
2. **Materials/textures:** use glTF-compatible Principled BSDF PBR materials
   (base colour, metallic, roughness, optional emissive). Bake or resize
   textures to a bounded size (16–256 px for props; never ship 4K scans), pack
   images inside the `.glb` (`File → Export → glTF 2.0 → Format: glTF Binary
   (.glb)`, `Images: Automatic`). Keep one material per logical part (bark,
   leaf, timber, iron, stone, glow).
3. **LODs:** author/decimate three LODs (`low`, `medium`, `high`) with the same
   origin and approximate bounds. Target low ≈ 10–20% and medium ≈ 40–60% of
   high triangles. Rivet's demonstration assets range from 20–192 low to
   180–726 high triangles; keep individual props well under 2,000 triangles.
4. **Collision proxies:** add a separate simple box or cylinder in the manifest
   (`collider`), not a high-poly mesh collider. The demo uses cylinders for
   rocks/trees/lanterns/chairs/crates and boxes for the pavilion/bench; `foundry-core.js`
   turns them into existing `Physics` boxes. Gameplay never depends on cosmetic
   mesh detail.
5. **Export and manifest:** export each LOD as `<id>_<lod>.glb`. Build/update
   the manifest entry with version, SHA-256, byte size, triangles, vertices,
   materials/textures and estimates. The local generator
   `scripts/build-foundry-assets.mjs` is the reference for packing all of these
   with no npm packages.
6. **Validate:** `node scripts/validate-assets.mjs` checks schema, safe relative
   same-origin URLs, hashes, sizes, LOD stats and supported GLB features. Run
   the full suite too (`cd server && npm test`).

### Manifest shape

```json
{
  "schemaVersion": 1,
  "version": "1.0.0",
  "license": "CC0-1.0",
  "source": "scripts/build-foundry-assets.mjs",
  "assets": {
    "woodland_rock": {
      "name": "Woodland Rock",
      "license": "CC0-1.0",
      "author": "Rivet original",
      "source": "scripts/build-foundry-assets.mjs",
      "retrievedAt": "2026-12-29",
      "version": "1.0.0",
      "collider": { "type": "cylinder", "radius": 0.82, "height": 1.15 },
      "lods": {
        "low": { "url": "woodland_rock_low.glb", "hash": "…64 hex…", "bytes": 3708, "triangles": 20, "vertices": 60 },
        "medium": { "…": "…" },
        "high": { "…": "…" }
      }
    }
  }
}
```

`validateManifest()` in `js/asset-core.js` enforces required rights/version
fields, redistributable license text, attribution for CC-BY, safe relative
paths (no `http(s)://`, `/absolute`, `../`, queries or backslashes), SHA-256
hashes and positive sizes/stats.

## Loader and compression evaluation

Three.js stays the only renderer and runtime dependency (`vendor/three.js`).
The runtime loader is `js/glb.js` + `js/asset-engine.js`, not a large external
loader suite.

| Option | What it would give us | Cost/risk for Rivet | Decision |
| --- | --- | --- | --- |
| **loaders.gl** (`@loaders.gl/gltf`) | Broad glTF parsing, streaming helpers | Extra npm/runtime bundle and dependency chain; current site has no build step or root package; we only need a small core subset | **Rejected** for now; custom reader covers core GLB, PBR factors and embedded PNG. Revisit only if authoring needs features that justify the measured bytes. |
| **Core glTF 2.0 `.glb`** | Self-contained binary, JSON + BIN, no external requests | Our parser supports positions/normals/UV/colors, indices, node transforms, factors, embedded PNG | **Chosen**. Uncompressed core files are already tiny (591 KB for all 24 LODs). |
| **Draco** (`KHR_draco_mesh_compression`) | Big geometry compression | Requires a WASM decoder, async initialization, extra package/files and CPU decode; not worth it for our <1 KB–72 KB files | **Not shipped**. The reader rejects `extensionsRequired` containing Draco and falls back to procedural originals. Evaluate later if world districts carry high-poly hero meshes. |
| **Meshopt** (`EXT_meshopt_compression`) | Fast buffer compression, good for dense worlds | Needs decoder/WASM and specific export pipeline; little benefit at current asset sizes | **Not shipped**. Rejected extension falls back cleanly; revisit when mesh volume grows. |
| **KTX2 / Basis** (`KHR_texture_basisu`) | GPU-compressed textures, less VRAM | Transcoder/WASM dependency, extra build step; 16×16 PNGs are trivial and our manifest estimates texture bytes | **Not shipped**. Plain embedded PNG is supported; compressed textures would be a later measured optimization. |
| **Other encoder/decoders** | — | Unnecessary packages/network callbacks | **None**; no CDNs or remote runtime URLs. |

Failed compressed/unknown files, HTTP errors, bad hashes, invalid manifests and
image decode failures all resolve to an original procedural fallback rather
than a blank object or crashed scene.

## Runtime architecture

- **Async loading and caching:** `AssetManager` fetches the manifest once,
  deduplicates in-flight loads by `asset:lod`, verifies byte size and SHA-256
  when SubtleCrypto is available, parses the GLB, creates shared
  `BufferGeometry` / `MeshStandardMaterial` / `Texture` objects, and caches
  templates by `asset:lod`. Repeated requests return the same template.
- **Shared resources:** materials, geometry and embedded textures are reused
  across all instances of a template. `createInstances()` uses one
  `InstancedMesh` per primitive when a chunk has multiple placements and a
  regular `Mesh` for a single placement.
- **Automatic LOD:** each chunk picks `high` / `medium` / `low` from camera
  distance using tier/touch thresholds from `assetBudget(tier,{touch})`
  (low 5/17 m, medium 9/26 m, high 14/38 m; touch scales 0.8×). Moving far
  enough rebuilds the chunk at the cheaper LOD and releases the old template.
- **Spatial chunk streaming:** `SpatialAssetStreamer` groups placements into
  `chunkSize` (10 m) chunks, loads chunks within `loadRadius` and unloads them
  beyond `unloadRadius` (hysteresis), so future districts/forests/interiors can
  grow without keeping the whole world resident. Chunk groups use the town's
  surface layer for the existing underground layer switch.
- **Distance-based disposal:** the last `release()` of a template disposes its
  geometry, materials and textures and removes it from the budget/cache.
- **Budgets:** `assetBudget()` sets per-tier GPU MB and triangle ceilings
  (low 24 MB / 12k tris, medium 64 MB / 36k, high 160 MB / 90k; touch 0.65×).
  `createAssetBudget()` tracks loaded templates; the streamer checks the
  manifest estimate before loading and steps down LODs (or skips with a
  diagnostic) rather than exceeding a cap. The existing performance governor
  still owns pixel ratio.
- **Procedural fallback:** if the manifest, a LOD file, hash, texture or budget
  fails, `proceduralFallbackTemplate()` builds a simple original Three.js shape
  for that asset kind (rock, tree, pavilion, bench, lantern, chair, crate, generic box),
  marked `state: fallback` with its error in diagnostics. Collision is
  unaffected because it comes from the simple manifest proxies in
  `foundry-core.js`.
- **Classic and Cinematic:** both render the same scene, shared geometries,
  PBR materials, shadows and emissive lanterns. The Cinematic renderer swaps
  town `matte/facet/steel` materials but leaves the asset PBR materials intact;
  lights/shadows are the town's existing set. Lantern emissive intensity
  responds to the shared day/night value.

## Diagnostics panel

Opened from the Asset Foundry attraction prompt/map pin (kiosk panel, updates
about every 350 ms). It shows:

- manifest version/status and errors,
- loaded assets with LOD, loaded/fallback state, triangles, GPU memory estimate
  and load time,
- active chunks with LOD, instance count, triangles, draw calls and build time,
- total scene triangles, draw calls, GPU memory vs budget and budget skips,
- fallback count and recent errors.

## Demo layout and performance

`foundryPlacements()` deterministically places 1 timber pavilion, 3 benches,
4 lanterns, 14 woodland trees and 18 woodland rocks inside the cleared square,
spanning several 10 m chunks. The static venue adds flagstones, entry sign,
two lamps, a pavilion footing and the collision proxies (merged into the town's
existing chunk meshes). Original town terrain, houses, rail, bridge, pitch,
Vortex Lab, Blast Pit, auth/agents/multiplayer are untouched; only trees inside
the opt-in clearing step aside and other trees still consume the same seeded
random sequence.

Measured in Node (`docs/evidence/v0.17.0/test-summary.txt`; the older
`v0.16.0`/`v0.15.0` runs are kept as history): all 24 GLBs total 591.0 KB and 5,470 triangles; the foundry glade at high/desktop streams 8
chunks with 7 loaded asset-LOD templates, 18,036 scene triangles and 40 draw
calls, estimated under 1 MB GPU memory. On a full demo load, only the assets
needed for the nearest chunks are resident, and moving away leaves zero loaded
templates/chunks. These are CPU-side measurements, not GPU frame timings.

## Rollback

Remove `ASSET_FOUNDRY` from `FEATURES` (or set it to `false`). Nothing in
`assets/foundry/` is fetched; the town returns to its previous procedural
geometry and trees. Assets are static files, so reverting the PR or deleting the
folder fully removes them.

## Not done / untested honestly

- No browser/Chromium or real GPU was available in this environment: no
  Classic/Cinematic screenshots, real-phone/desktop frame times or
  two-browser browser smoke were captured. The Node suite exercises real Three
  classes for geometry/material/instancing/streaming and the real
  `Player`/`Physics` collision code, but not shader compilation or GPU memory
  counters. Re-run the existing browser benchmark/playtest on a graphical
  machine before promoting live.
- Blender itself was not installed here; the pipeline is documented and the
  checked-in original assets are produced by the dependency-free local builder
  using the same scale/origin/LOD/manifest conventions.
- Draco/Meshopt/KTX2 decode paths are intentionally absent; only the rejection
  and fallback behavior is implemented and tested.
- Loading a small thumbnail/preview UI in the panel and a full editor are not
  included; the foundation is reusable for future districts.
