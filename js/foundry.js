// filename: js/foundry.js
// Controller for the opt-in Asset Foundry demonstration area (issue #74).
// It owns the asset manager, spatial chunk streamer and diagnostics snapshot;
// static pad/colliders live in foundry-core.js and the diagnostics DOM lives in
// asset-panel.js.

import {
  AssetManager,
  SpatialAssetStreamer,
  browserImageLoader,
  proceduralFallbackTemplate,
} from "./asset-engine.js";
import { assetBudget } from "./asset-core.js";
import { FOUNDRY, FOUNDRY_ASSETS, foundryPlacements } from "./foundry-core.js";

export function createFoundryArea({
  scene,
  ground = () => 0,
  touch = false,
  tier = "medium",
  manifestUrl = FOUNDRY.manifestUrl,
  fetchImpl,
  imageLoader = browserImageLoader,
  origin,
} = {}) {
  let qualityKey = "";
  let budget = assetBudget(tier, { touch });
  const manager = new AssetManager({
    manifestUrl,
    fetchImpl,
    imageLoader,
    origin,
    budgets: budget,
    fallbackFor: (assetId, lod, spec, error) => proceduralFallbackTemplate(assetId, lod, FOUNDRY_ASSETS[assetId] ?? spec),
  });
  const placements = foundryPlacements(ground);
  const streamer = new SpatialAssetStreamer({
    manager,
    scene,
    placements,
    chunkSize: FOUNDRY.chunkSize,
    loadRadius: touch ? 30 : 42,
    unloadRadius: touch ? 40 : 54,
    lodDistances: { highMetres: budget.highMetres, mediumMetres: budget.mediumMetres },
    name: "foundry-chunks",
  });
  let night = 0;
  let active = false;

  function setQuality(nextTier, { touch: nextTouch = touch } = {}) {
    const key = `${nextTier}|${nextTouch}`;
    if (key === qualityKey) return;
    qualityKey = key;
    budget = assetBudget(nextTier, { touch: nextTouch });
    manager.setBudget({ maxGpuMB: budget.maxGpuMB, maxTriangles: budget.maxTriangles });
    streamer.setLodDistances({ highMetres: budget.highMetres, mediumMetres: budget.mediumMetres });
    streamer.setRadii({ loadRadius: nextTouch ? 30 : 42, unloadRadius: nextTouch ? 40 : 54 });
  }

  return {
    manager,
    streamer,
    placements,
    setQuality,
    setLayer(layer) {
      streamer.setLayer(layer);
    },
    start() {
      active = true;
      void manager.loadManifest().catch(() => {});
    },
    stop() {
      active = false;
    },
    update(camera, dt = 0, { night: nowNight = 0, active: enabled = active } = {}) {
      night = nowNight;
      manager.setNight(night);
      if (!enabled || !camera) return null;
      return streamer.update(camera);
    },
    setNight(value) {
      night = value;
      manager.setNight(night);
    },
    diagnostics() {
      const assets = manager.snapshot();
      const chunks = streamer.snapshot();
      return {
        ...assets,
        ...chunks,
        activeLods: chunks.lods,
        drawCalls: chunks.drawCalls,
        sceneTriangles: chunks.triangles,
        sceneInstances: chunks.instances,
        gpuMB: assets.gpuMB,
        triangles: chunks.triangles,
        loadedTriangles: assets.triangles,
        loadedAssets: assets.loadedAssets,
      };
    },
    clear() {
      streamer.clear();
    },
    dispose() {
      streamer.dispose();
      manager.dispose();
    },
  };
}
