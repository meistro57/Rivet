// filename: js/public-works-core.js
// Cooperative Public Works (issue #59): a reusable, declarative project engine.
// Manifests describe a place, protected geometry, collision, material recipes
// and ordered construction stages. No graphics or DOM here, so the server,
// renderer, panel and Node tests all read the same description.

export const PUBLIC_WORKS_CONTRACT = "rivet-public-works/1";
export const PUBLIC_WORKS_FEATURE = "PUBLIC_WORKS";
export const PUBLIC_WORKS_MATERIALS = Object.freeze(["coal", "copper", "iron", "gold", "crystal"]);
export const PUBLIC_WORKS_KINDS = Object.freeze(["monument", "bridge", "tower", "shop"]);

export const PUBLIC_WORKS_MATERIAL_INFO = Object.freeze({
  coal: Object.freeze({ name: "Coal", color: "#4a4f5c" }),
  copper: Object.freeze({ name: "Copper", color: "#d9713a" }),
  iron: Object.freeze({ name: "Iron", color: "#a9b4bd" }),
  gold: Object.freeze({ name: "Gold", color: "#ffc23a" }),
  crystal: Object.freeze({ name: "Crystal", color: "#a68bff" }),
});

export const PUBLIC_WORKS_LIMITS = Object.freeze({
  maxDelivery: 20,
  contributionsShown: 8,
  recentShown: 8,
  contributorsStored: 64,
  receipts: 512,
  receiptTtlMs: 5 * 60_000,
  history: 5,
});

/**
 * The active monument. The site sits beyond the west houses, clear of the
 * railway, roads, creek and every existing venue. The stepped pyramid rises
 * from a fixed stone pad; players can walk the pad, the ramp and the apron
 * around the protected build footprint.
 */
export const PUBLIC_WORKS = Object.freeze({
  id: "riveted-step-pyramid",
  feature: PUBLIC_WORKS_FEATURE,
  kind: "monument",
  name: "The Riveted Step Pyramid",
  contract: PUBLIC_WORKS_CONTRACT,
  version: 1,
  color: "#c08a35",
  description:
    "A cooperative stepped monument built from mined coal, copper, iron, gold and crystal. Deliver materials to the station beside the construction pad.",
  clear: Object.freeze({ x: -103, z: -30, half: 13 }),
  protected: Object.freeze({ x: -104, z: -30, half: 11.5 }),
  pad: Object.freeze({
    x: -105.75,
    z: -30,
    halfX: 9.25,
    halfZ: 10,
    top: 1.8,
    bottom: -0.2,
  }),
  build: Object.freeze({ x: -107, z: -30 }),
  ramp: Object.freeze({
    x0: -96.5,
    x1: -93.5,
    z0: -31.8,
    z1: -28.2,
    high: 1.8,
    low: 0.05,
  }),
  entrance: Object.freeze({ x: -93, y: 0.15, z: -30, radius: 4.2 }),
  delivery: Object.freeze({ x: -99.2, y: 1.8, z: -26.2, radius: 3.2 }),
  noticeboard: Object.freeze({ x: -97.7, y: 1.8, z: -34.5, radius: 3.2 }),
  stages: Object.freeze([
    Object.freeze({
      id: "foundation",
      name: "Stone foundation",
      materials: Object.freeze({ coal: 12, copper: 8, iron: 8 }),
      tier: Object.freeze({ half: 6.4, height: 1.05, grid: 4 }),
    }),
    Object.freeze({
      id: "lower-terrace",
      name: "Lower terrace",
      materials: Object.freeze({ copper: 8, iron: 8 }),
      tier: Object.freeze({ half: 4.8, height: 1.05, grid: 4 }),
    }),
    Object.freeze({
      id: "upper-terrace",
      name: "Upper terrace",
      materials: Object.freeze({ iron: 6, gold: 2 }),
      tier: Object.freeze({ half: 3.2, height: 1.05, grid: 4 }),
    }),
    Object.freeze({
      id: "capstone",
      name: "Summit and capstone",
      materials: Object.freeze({ gold: 2, crystal: 2 }),
      tier: Object.freeze({ half: 1.6, height: 0.95, grid: 2, capstone: true }),
    }),
  ]),
});

export const PUBLIC_WORKS_PROJECTS = Object.freeze({
  [PUBLIC_WORKS.id]: PUBLIC_WORKS,
});

export const PUBLIC_WORKS_PROJECT_IDS = Object.freeze(Object.keys(PUBLIC_WORKS_PROJECTS));

export function publicWorksById(id) {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(PUBLIC_WORKS_PROJECTS, id)
    ? PUBLIC_WORKS_PROJECTS[id]
    : null;
}

export function publicWorksProjectProblems(manifest) {
  const problems = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return ["manifest must be an object"];
  const finite = (value, label) => {
    if (!Number.isFinite(value)) problems.push(`${label} must be finite`);
  };
  if (typeof manifest.id !== "string" || !/^[a-z][a-z0-9-]{2,47}$/.test(manifest.id)) problems.push("id must be a lowercase slug");
  if (typeof manifest.name !== "string" || !manifest.name.trim()) problems.push("name is required");
  if (!PUBLIC_WORKS_KINDS.includes(manifest.kind)) problems.push("kind must be monument, bridge, tower or shop");
  if (typeof manifest.feature !== "string" || !manifest.feature) problems.push("feature is required");
  if (manifest.contract !== PUBLIC_WORKS_CONTRACT) problems.push(`contract must be ${PUBLIC_WORKS_CONTRACT}`);

  finite(manifest.clear?.x, "clear.x");
  finite(manifest.clear?.z, "clear.z");
  finite(manifest.clear?.half, "clear.half");
  if (!(manifest.clear?.half > 0)) problems.push("clear.half must be positive");
  finite(manifest.protected?.x, "protected.x");
  finite(manifest.protected?.z, "protected.z");
  finite(manifest.protected?.half, "protected.half");
  if (!(manifest.protected?.half > 0)) problems.push("protected.half must be positive");

  const pad = manifest.pad ?? {};
  for (const key of ["x", "z", "halfX", "halfZ", "top", "bottom"]) finite(pad[key], `pad.${key}`);
  if (!(pad.halfX > 0) || !(pad.halfZ > 0)) problems.push("pad halves must be positive");
  if (!(pad.top > pad.bottom)) problems.push("pad.top must be above pad.bottom");
  if (manifest.build) {
    finite(manifest.build.x, "build.x");
    finite(manifest.build.z, "build.z");
    if (manifest.build.x < pad.x - pad.halfX || manifest.build.x > pad.x + pad.halfX) problems.push("build must sit on the pad");
    if (manifest.build.z < pad.z - pad.halfZ || manifest.build.z > pad.z + pad.halfZ) problems.push("build must sit on the pad");
  } else problems.push("build is required");

  const spots = [
    ["entrance", manifest.entrance],
    ["delivery", manifest.delivery],
    ["noticeboard", manifest.noticeboard],
  ];
  for (const [name, spot] of spots) {
    if (!spot) {
      problems.push(`${name} is required`);
      continue;
    }
    finite(spot.x, `${name}.x`);
    finite(spot.z, `${name}.z`);
    if (!(spot.radius > 0)) problems.push(`${name}.radius must be positive`);
  }
  const ramp = manifest.ramp;
  if (!ramp) problems.push("ramp is required");
  else {
    finite(ramp.x0, "ramp.x0");
    finite(ramp.x1, "ramp.x1");
    finite(ramp.z0, "ramp.z0");
    finite(ramp.z1, "ramp.z1");
    finite(ramp.low, "ramp.low");
    finite(ramp.high, "ramp.high");
    if (!(ramp.x1 > ramp.x0) || !(ramp.z1 > ramp.z0)) problems.push("ramp must have positive extents");
    if (!(ramp.high > ramp.low)) problems.push("ramp.high must be above ramp.low");
  }

  if (!Array.isArray(manifest.stages) || manifest.stages.length < 1) {
    problems.push("at least one construction stage is required");
  } else {
    const ids = new Set();
    let totalHeight = 0;
    for (const [index, stage] of manifest.stages.entries()) {
      if (!stage || typeof stage !== "object") {
        problems.push(`stage ${index} must be an object`);
        continue;
      }
      if (typeof stage.id !== "string" || !/^[a-z][a-z0-9-]{1,47}$/.test(stage.id)) problems.push(`stage ${index} id is invalid`);
      else if (ids.has(stage.id)) problems.push(`duplicate stage id ${stage.id}`);
      else ids.add(stage.id);
      if (typeof stage.name !== "string" || !stage.name.trim()) problems.push(`stage ${stage.id ?? index} name is required`);
      const materials = stage.materials;
      if (!materials || typeof materials !== "object" || Array.isArray(materials) || Object.keys(materials).length === 0) {
        problems.push(`stage ${stage.id ?? index} needs at least one material`);
      } else {
        for (const [material, amount] of Object.entries(materials)) {
          if (!PUBLIC_WORKS_MATERIALS.includes(material)) problems.push(`stage ${stage.id ?? index} has unknown material ${material}`);
          if (!Number.isInteger(amount) || amount < 1 || amount > 10_000) problems.push(`stage ${stage.id ?? index} ${material} must be a positive whole number`);
        }
      }
      const tier = stage.tier;
      if (!tier) {
        problems.push(`stage ${stage.id ?? index} needs a tier`);
        continue;
      }
      finite(tier.half, `stage ${stage.id ?? index} tier.half`);
      finite(tier.height, `stage ${stage.id ?? index} tier.height`);
      if (!(tier.half > 0) || !(tier.height > 0)) problems.push(`stage ${stage.id ?? index} tier must have positive size`);
      if (!Number.isInteger(tier.grid) || tier.grid < 1 || tier.grid > 12) problems.push(`stage ${stage.id ?? index} tier.grid must be 1..12`);
      if (tier.half > Math.min(pad.halfX, pad.halfZ)) problems.push(`stage ${stage.id ?? index} tier must fit on the pad`);
      if (manifest.build && Number.isFinite(tier.half)) {
        if (manifest.build.x - tier.half < pad.x - pad.halfX || manifest.build.x + tier.half > pad.x + pad.halfX) {
          problems.push(`stage ${stage.id ?? index} tier must fit on the pad`);
        }
        if (manifest.build.z - tier.half < pad.z - pad.halfZ || manifest.build.z + tier.half > pad.z + pad.halfZ) {
          problems.push(`stage ${stage.id ?? index} tier must fit on the pad`);
        }
      }
      totalHeight += Number.isFinite(tier.height) ? tier.height : 0;
    }
    if (!(totalHeight > 0)) problems.push("stages must have a positive total height");
  }

  if (manifest.clear && manifest.protected) {
    const clearMinX = manifest.clear.x - manifest.clear.half;
    const clearMaxX = manifest.clear.x + manifest.clear.half;
    const clearMinZ = manifest.clear.z - manifest.clear.half;
    const clearMaxZ = manifest.clear.z + manifest.clear.half;
    const protMinX = manifest.protected.x - manifest.protected.half;
    const protMaxX = manifest.protected.x + manifest.protected.half;
    const protMinZ = manifest.protected.z - manifest.protected.half;
    const protMaxZ = manifest.protected.z + manifest.protected.half;
    if (protMinX < clearMinX || protMaxX > clearMaxX || protMinZ < clearMinZ || protMaxZ > clearMaxZ) {
      problems.push("protected geometry must stay inside the clearing");
    }
  }
  return problems;
}

export function validatePublicWorksManifest(manifest) {
  const problems = publicWorksProjectProblems(manifest);
  return { ok: problems.length === 0, problems };
}

/** Stage requirements with optional per-stage server overrides: { stageId: { material: count } }. */
export function resolvePublicWorksRequirements(manifest, overrides = {}) {
  const scoped = overrides && typeof overrides === "object" ? overrides[manifest.id] ?? overrides : {};
  return manifest.stages.map((stage) => {
    const override = scoped?.[stage.id];
    const materials = {};
    for (const material of PUBLIC_WORKS_MATERIALS) {
      const value = override && Object.prototype.hasOwnProperty.call(override, material) ? override[material] : stage.materials[material];
      if (Number.isInteger(value) && value > 0) materials[material] = value;
    }
    return { id: stage.id, name: stage.name, tier: stage.tier, materials };
  });
}

export function validatePublicWorksRequirements(manifest, overrides = {}) {
  const problems = [];
  if (!manifest || overrides === null || typeof overrides !== "object" || Array.isArray(overrides)) {
    return ["requirements overrides must be an object"];
  }
  const hasScoped = Object.prototype.hasOwnProperty.call(overrides, manifest.id);
  const scoped = hasScoped ? overrides[manifest.id] : overrides;
  if (!scoped || typeof scoped !== "object" || Array.isArray(scoped)) {
    return [`requirements for ${manifest.id} must be an object`];
  }
  const stageIds = new Map(manifest.stages.map((stage) => [stage.id, stage]));
  for (const [stageId, materials] of Object.entries(scoped)) {
    const stage = stageIds.get(stageId);
    if (!stage) {
      problems.push(`unknown stage ${stageId}`);
      continue;
    }
    if (!materials || typeof materials !== "object" || Array.isArray(materials)) {
      problems.push(`stage ${stageId} requirements must be an object`);
      continue;
    }
    for (const [material, amount] of Object.entries(materials)) {
      if (!PUBLIC_WORKS_MATERIALS.includes(material)) problems.push(`unknown material ${material}`);
      else if (!stage.materials[material]) problems.push(`${stageId} does not use ${material}`);
      else if (!Number.isInteger(amount) || amount < 1 || amount > 10_000) problems.push(`${stageId}.${material} must be a positive whole number`);
    }
  }
  return problems;
}

export function publicWorksMaterialTotals(stages) {
  const totals = Object.fromEntries(PUBLIC_WORKS_MATERIALS.map((m) => [m, 0]));
  for (const stage of stages) {
    for (const [material, amount] of Object.entries(stage.materials)) totals[material] += amount;
  }
  return totals;
}

/** Pure view of a project as of `delivered` totals. Shared by the server and tests. */
export function publicWorksSnapshot(manifest, project = null, { requirements = {}, now = null, maxContributors = PUBLIC_WORKS_LIMITS.contributionsShown, maxRecent = PUBLIC_WORKS_LIMITS.recentShown } = {}) {
  const stagesPlan = resolvePublicWorksRequirements(manifest, requirements);
  const totals = publicWorksMaterialTotals(stagesPlan);
  const delivered = Object.fromEntries(PUBLIC_WORKS_MATERIALS.map((m) => [m, Math.max(0, Math.floor(project?.delivered?.[m] ?? 0))]));
  const prior = Object.fromEntries(PUBLIC_WORKS_MATERIALS.map((m) => [m, 0]));
  const stages = [];
  let stagesComplete = 0;
  let allPreviousComplete = true;
  for (const stage of stagesPlan) {
    const remaining = {};
    for (const [material, amount] of Object.entries(stage.materials)) {
      remaining[material] = Math.max(0, prior[material] + amount - delivered[material]);
    }
    const requirementsMet = Object.entries(stage.materials).every(([m, amount]) => delivered[m] >= prior[m] + amount);
    const complete = allPreviousComplete && requirementsMet;
    let percent = 0;
    if (complete) percent = 1;
    else if (allPreviousComplete) {
      percent = 1;
      for (const [material, amount] of Object.entries(stage.materials)) {
        const toward = Math.max(0, Math.min(amount, delivered[material] - prior[material]));
        percent = Math.min(percent, toward / amount);
      }
      percent = Math.max(0, Math.min(1, percent));
    }
    const status = complete ? "complete" : allPreviousComplete ? "active" : "locked";
    if (complete) stagesComplete += 1;
    else allPreviousComplete = false;
    stages.push({
      id: stage.id,
      name: stage.name,
      status,
      materials: { ...stage.materials },
      remaining,
      percent: Number(percent.toFixed(4)),
    });
    for (const [material, amount] of Object.entries(stage.materials)) prior[material] += amount;
  }
  const remaining = {};
  let deliveredUnits = 0;
  let requiredUnits = 0;
  for (const material of PUBLIC_WORKS_MATERIALS) {
    const need = totals[material];
    remaining[material] = Math.max(0, need - delivered[material]);
    deliveredUnits += Math.min(delivered[material], need);
    requiredUnits += need;
  }
  const completed = stagesComplete === stages.length;
  const contributors = Object.values(project?.contributors ?? {})
    .filter((entry) => entry && Number.isFinite(entry.amount) && entry.amount > 0)
    .map((entry) => ({
      name: entry.acknowledge === true && typeof entry.name === "string" && entry.name ? entry.name : null,
      amount: entry.amount,
      lastAt: entry.lastAt ?? 0,
    }))
    .sort((a, b) => b.amount - a.amount || b.lastAt - a.lastAt || String(a.name ?? "").localeCompare(String(b.name ?? "")))
    .slice(0, maxContributors);
  const recent = (project?.recent ?? [])
    .slice(-maxRecent)
    .reverse()
    .map((entry) => ({
      material: entry.material,
      amount: entry.amount,
      name: entry.acknowledge === true && typeof entry.name === "string" && entry.name ? entry.name : null,
      at: entry.at,
    }));
  const completedAt = completed ? project?.completedAt ?? 0 : 0;
  return {
    id: manifest.id,
    name: manifest.name,
    kind: manifest.kind,
    description: manifest.description ?? "",
    version: manifest.version ?? 1,
    completed,
    completedAt,
    delivered,
    required: totals,
    remaining,
    stages,
    stagesComplete,
    stageCount: stages.length,
    percent: requiredUnits > 0 ? Number((deliveredUnits / requiredUnits).toFixed(4)) : 1,
    contributors,
    recent,
    updatedAt: project?.updatedAt ?? 0,
    revision: project?.revision ?? 0,
    at: now,
  };
}

/** Deterministic list of visible blocks for a manifest, in build order. */
export function publicWorksBlocks(manifest, padY = manifest.pad.top) {
  const blocks = [];
  let y = padY;
  for (const [stageIndex, stage] of manifest.stages.entries()) {
    const { half, height, grid } = stage.tier;
    const blockWidth = (half * 2) / grid;
    for (let row = 0; row < grid; row++) {
      for (let col = 0; col < grid; col++) {
        blocks.push(Object.freeze({
          id: `${stage.id}-${row}-${col}`,
          stageId: stage.id,
          stageIndex,
          index: row * grid + col,
          stageBlocks: grid * grid,
          x: manifest.build.x - half + (col + 0.5) * blockWidth,
          y: y + height / 2,
          z: manifest.build.z - half + (row + 0.5) * blockWidth,
          w: Math.max(0.2, blockWidth - 0.06),
          h: height - 0.04,
          d: Math.max(0.2, blockWidth - 0.06),
          colorIndex: (stageIndex * 3 + row * 2 + col) % 4,
        }));
      }
    }
    y += height;
  }
  return blocks;
}

export function publicWorksCapstone(manifest, padY = manifest.pad.top) {
  let y = padY;
  for (const stage of manifest.stages) y += stage.tier.height;
  const top = manifest.stages.at(-1);
  return {
    x: manifest.build.x,
    y: y + 0.5,
    z: manifest.build.z,
    half: Math.max(0.55, (top?.tier?.half ?? 1.2) * 0.72),
    height: 1.0,
  };
}

export function publicWorksTierColliders(manifest, padY = manifest.pad.top) {
  const colliders = [];
  let y = padY;
  for (const stage of manifest.stages) {
    const { half, height } = stage.tier;
    colliders.push({
      id: stage.id,
      x0: manifest.build.x - half,
      x1: manifest.build.x + half,
      y0: y,
      y1: y + height,
      z0: manifest.build.z - half,
      z1: manifest.build.z + half,
      stageId: stage.id,
    });
    y += height;
  }
  return colliders;
}

export function publicWorksColliderProblems(manifest, { padY = manifest.pad.top, playerRadius = 0.42 } = {}) {
  const problems = [];
  const pad = manifest.pad;
  const padX0 = pad.x - pad.halfX;
  const padX1 = pad.x + pad.halfX;
  const padZ0 = pad.z - pad.halfZ;
  const padZ1 = pad.z + pad.halfZ;
  const spots = [
    ["entrance", manifest.entrance],
    ["delivery", manifest.delivery],
    ["noticeboard", manifest.noticeboard],
  ];
  const distanceToBox = (spot, box) => {
    const dx = Math.max(box.x0 - spot.x, 0, spot.x - box.x1);
    const dz = Math.max(box.z0 - spot.z, 0, spot.z - box.z1);
    return Math.hypot(dx, dz);
  };
  for (const collider of publicWorksTierColliders(manifest, padY)) {
    if (collider.x0 < padX0 - 1e-6 || collider.x1 > padX1 + 1e-6 || collider.z0 < padZ0 - 1e-6 || collider.z1 > padZ1 + 1e-6) {
      problems.push(`${collider.id} collider extends outside the pad`);
    }
    for (const [name, spot] of spots) {
      if (!spot) continue;
      if (distanceToBox(spot, collider) < playerRadius + 0.05) {
        problems.push(`${collider.id} collider blocks the ${name} spot`);
      }
    }
    if (collider.y0 < pad.top - 1e-6) problems.push(`${collider.id} collider must start on the pad`);
  }
  const ramp = manifest.ramp;
  if (ramp && manifest.build) {
    const rampCenterZ = (ramp.z0 + ramp.z1) / 2;
    for (const collider of publicWorksTierColliders(manifest, padY)) {
      if (collider.z0 <= rampCenterZ && collider.z1 >= rampCenterZ && collider.x0 < ramp.x0 && collider.x1 > ramp.x1) {
        problems.push(`${collider.id} collider blocks the ramp approach`);
      }
    }
  }
  return problems;
}

/**
 * Placement and protected-geometry validation for a manifest in the real town.
 * Callers may pass the town's own terrain, railway distance and road predicate.
 */
export function validatePublicWorksPlacement(manifest, {
  attractions = [],
  otherProjects = [],
  terrain = null,
  trackDistance = null,
  roadAt = null,
  edge = Infinity,
  railMargin = 5,
  maxTerrainSpread = 4,
} = {}) {
  const problems = [...publicWorksProjectProblems(manifest), ...publicWorksColliderProblems(manifest)];
  if (!manifest || typeof manifest !== "object") return { ok: false, problems };
  const pad = manifest.pad;
  const clear = manifest.clear;
  const inside = (x, z, area, margin = 0) =>
    x >= area.x - area.half - margin && x <= area.x + area.half + margin &&
    z >= area.z - area.half - margin && z <= area.z + area.half + margin;
  const padCorners = [
    [pad.x - pad.halfX, pad.z - pad.halfZ],
    [pad.x + pad.halfX, pad.z - pad.halfZ],
    [pad.x - pad.halfX, pad.z + pad.halfZ],
    [pad.x + pad.halfX, pad.z + pad.halfZ],
  ];
  for (const [x, z] of padCorners) {
    if (!inside(x, z, clear)) problems.push("pad must stay inside the clearing");
    if (Math.hypot(x, z) > edge + 1e-6) problems.push("site must stay inside the walkable edge");
  }
  const samples = [];
  for (const [x, z] of [
    [clear.x - clear.half, clear.z - clear.half],
    [clear.x + clear.half, clear.z - clear.half],
    [clear.x - clear.half, clear.z + clear.half],
    [clear.x + clear.half, clear.z + clear.half],
    [manifest.entrance.x, manifest.entrance.z],
    [manifest.delivery.x, manifest.delivery.z],
    [manifest.noticeboard.x, manifest.noticeboard.z],
    [(manifest.ramp.x0 + manifest.ramp.x1) / 2, (manifest.ramp.z0 + manifest.ramp.z1) / 2],
  ]) samples.push([x, z]);
  if (roadAt) {
    for (const [x, z] of samples) {
      if (roadAt(x, z)) problems.push("site must preserve town roads");
    }
    // Check a small grid over the protected area so a road cannot cross it.
    for (let i = 0; i <= 4; i++) {
      for (let j = 0; j <= 4; j++) {
        const x = manifest.protected.x - manifest.protected.half + (manifest.protected.half * 2 * i) / 4;
        const z = manifest.protected.z - manifest.protected.half + (manifest.protected.half * 2 * j) / 4;
        if (roadAt(x, z)) problems.push("protected geometry must not cross a road");
      }
    }
  }
  if (trackDistance) {
    let nearest = Infinity;
    for (let i = 0; i <= 6; i++) {
      for (let j = 0; j <= 6; j++) {
        const x = clear.x - clear.half + (clear.half * 2 * i) / 6;
        const z = clear.z - clear.half + (clear.half * 2 * j) / 6;
        nearest = Math.min(nearest, trackDistance(x, z));
      }
    }
    if (nearest < railMargin) problems.push("site must preserve railway access and clearance");
  }
  if (terrain) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i <= 4; i++) {
      for (let j = 0; j <= 4; j++) {
        const x = pad.x - pad.halfX + (pad.halfX * 2 * i) / 4;
        const z = pad.z - pad.halfZ + (pad.halfZ * 2 * j) / 4;
        const h = terrain(x, z);
        if (!Number.isFinite(h)) problems.push("terrain must be finite across the pad");
        else {
          min = Math.min(min, h);
          max = Math.max(max, h);
        }
      }
    }
    if (Number.isFinite(min) && Number.isFinite(max)) {
      if (max - min > maxTerrainSpread) problems.push("terrain under the pad must be buildable");
      if (max > pad.top + 0.2) problems.push("pad top must clear the terrain");
    }
  }
  const boxDistance = (other) => {
    const ox0 = other.x - other.half;
    const ox1 = other.x + other.half;
    const oz0 = other.z - other.half;
    const oz1 = other.z + other.half;
    const dx = Math.max(ox0 - (clear.x + clear.half), clear.x - clear.half - ox1, 0);
    const dz = Math.max(oz0 - (clear.z + clear.half), clear.z - clear.half - oz1, 0);
    return Math.hypot(dx, dz);
  };
  for (const attraction of attractions) {
    if (!attraction?.entrance) continue;
    const radius = attraction.arrivalRadius ?? attraction.promptRadius ?? 3;
    const dx = Math.max(clear.x - clear.half - attraction.entrance.x, 0, attraction.entrance.x - (clear.x + clear.half));
    const dz = Math.max(clear.z - clear.half - attraction.entrance.z, 0, attraction.entrance.z - (clear.z + clear.half));
    if (Math.hypot(dx, dz) < radius + 1) problems.push(`site must not overlap the ${attraction.name ?? attraction.id} place`);
  }
  for (const other of otherProjects) {
    if (!other || other.id === manifest.id) continue;
    if (other.clear && boxDistance(other.clear) < 2) problems.push(`site must not overlap project ${other.id}`);
    if (other.protected) {
      const dx = Math.max(other.protected.x - other.protected.half - (manifest.protected.x + manifest.protected.half), manifest.protected.x - manifest.protected.half - (other.protected.x + other.protected.half), 0);
      const dz = Math.max(other.protected.z - other.protected.half - (manifest.protected.z + manifest.protected.half), manifest.protected.z - manifest.protected.half - (other.protected.z + other.protected.half), 0);
      if (Math.hypot(dx, dz) < 2) problems.push(`protected geometry must not overlap project ${other.id}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

/** What the player can use at this position, in words, or null. */
export function publicWorksInteraction(pos, manifest = PUBLIC_WORKS) {
  if (!pos || !manifest) return null;
  const near = (spot, extra = 0) => Math.hypot(pos.x - spot.x, pos.z - spot.z) <= spot.radius + extra;
  if (near(manifest.delivery)) {
    return { kind: "delivery", prompt: "deliver materials at the Public Works station" };
  }
  if (near(manifest.noticeboard)) {
    return { kind: "noticeboard", prompt: "read the Public Works project noticeboard" };
  }
  const pad = manifest.pad;
  const onPad =
    Math.abs(pos.x - pad.x) <= pad.halfX + 0.4 &&
    Math.abs(pos.z - pad.z) <= pad.halfZ + 0.4 &&
    Math.abs((pos.y ?? pad.top) - pad.top) <= 2.2;
  if (onPad) return { kind: "site", prompt: "check the Public Works project" };
  if (Math.hypot(pos.x - manifest.entrance.x, pos.z - manifest.entrance.z) <= manifest.entrance.radius) {
    return { kind: "entrance", prompt: "visit the Cooperative Public Works site" };
  }
  return null;
}

/** Quality tiers for the site view; touch devices scale effects down. */
export function publicWorksBudget(tier = "medium", { touch = false, calm = false } = {}) {
  const base = {
    low: { particles: 16, confetti: 12, lights: 1, shadows: false, capGlow: false },
    medium: { particles: 28, confetti: 24, lights: 2, shadows: false, capGlow: true },
    high: { particles: 44, confetti: 40, lights: 3, shadows: true, capGlow: true },
  }[tier] ?? { particles: 28, confetti: 24, lights: 2, shadows: false, capGlow: true };
  const scale = (touch ? 0.65 : 1) * (calm ? 0.35 : 1);
  return Object.freeze({
    tier: Object.prototype.hasOwnProperty.call({ low: 1, medium: 1, high: 1 }, tier) ? tier : "medium",
    particles: Math.max(0, Math.round(base.particles * scale)),
    confetti: Math.max(0, Math.round(base.confetti * scale)),
    lights: touch ? Math.max(0, base.lights - 1) : base.lights,
    shadows: base.shadows && !touch,
    capGlow: base.capGlow,
  });
}

/**
 * Proposed scoped contribution contract for issue #63 (supervised AI resident
 * participation). It is documentation and validation only: no agent-capable
 * endpoint exists and human credentials remain the only accepted proof.
 */
export const PUBLIC_WORKS_AGENT_CONTRACT = Object.freeze({
  version: "rivet-public-works-agent/1",
  issue: 63,
  status: "proposed-not-enabled",
  feature: PUBLIC_WORKS_FEATURE,
  humanOnly: true,
  operations: Object.freeze(["observe", "deliver-supervised"]),
  capabilities: Object.freeze(["public-works.observe", "public-works.deliver-supervised"]),
  allowedActions: Object.freeze(["deliver"]),
  grants: Object.freeze({
    miningAuthority: false,
    worldMutationAuthority: false,
    inventoryAuthority: false,
    resetOrRollbackAuthority: false,
  }),
  requires: Object.freeze({
    humanSupervision: true,
    operatorApprovedCapability: true,
    existingMineInventoryOnly: true,
    serverRevalidationBeforeCommit: true,
  }),
});

export function publicWorksAgentContractProblems(contract) {
  const problems = [];
  if (!contract || typeof contract !== "object") return ["agent contract must be an object"];
  if (contract.version !== "rivet-public-works-agent/1") problems.push("unexpected agent contract version");
  if (contract.humanOnly !== true) problems.push("agent contract must remain human-only initially");
  if (!Array.isArray(contract.operations) || contract.operations.length === 0) problems.push("agent contract needs scoped operations");
  if (contract.grants?.worldMutationAuthority !== false || contract.grants?.miningAuthority !== false) {
    problems.push("agent contract must not grant new world mutation or mining permissions");
  }
  if (contract.requires?.humanSupervision !== true) problems.push("agent contract must require supervision");
  return problems;
}

export function describePublicWorksError(code) {
  return (
    {
      public_works_disabled: "Cooperative Public Works is shut: the town service hasn't switched it on.",
      live_public_works_disabled: "Cooperative Public Works is shut on the live town until the owner opens it.",
      world_disabled: "Durable town memory is disabled on this deployment.",
      world_unavailable: "Can't reach the town service. Nothing was changed.",
      service_offline: "Can't reach the town service. Nothing was changed.",
      rate_limited: "Too many actions right now. Wait a moment and try again.",
      insufficient_inventory: "You don't have that much mined material in your bag. Mine more in the cavern first.",
      material_not_needed: "The project doesn't need any more of that material yet.",
      over_delivery: "That would deliver more than the project still needs.",
      stale_action: "Your bag changed in another tab. Look again and try that delivery once more.",
      unknown_project: "That public works project is not registered.",
      invalid_material: "Choose a mined material from the cavern.",
      invalid_amount: `Deliver a whole number from 1 to ${PUBLIC_WORKS_LIMITS.maxDelivery}.`,
      invalid_payload: "That delivery request was not valid.",
      invalid_action: "That public works action is not supported.",
      invalid_idempotency_key: "That delivery could not be prepared; try again.",
      idempotency_conflict: "That delivery key was already used for a different action.",
      agent_scope_denied: "Public Works deliveries are human-only. AI residents need a separately reviewed, supervised contract.",
      rollback_conflict: "New materials were delivered after that reset, so rollback was refused to avoid losing them. Back up the world store and review it offline.",
      invalid_proof: "Your resident proof was not valid. Sign in again.",
      invalid_session: "Your resident session needs renewal. Sign in again.",
      credential_expired: "Your resident credential expired. Sign in again.",
      not_configured: "Town memory is not configured for this deployment.",
    }[code] ?? `Public Works action failed (${code || "unknown error"}).`
  );
}

/** The site-wide interaction radius used by the Places map and prompts. */
export const publicWorksAttraction = (manifest = PUBLIC_WORKS) =>
  Object.freeze({
    id: manifest.id,
    feature: manifest.feature,
    name: manifest.name,
    purpose: "Deliver mined materials to the Cooperative Public Works site and watch the stepped pyramid rise.",
    prompt: "visit the Cooperative Public Works site",
    kind: "public-works",
    color: manifest.color,
    entrance: Object.freeze({ ...manifest.entrance }),
    arrivalRadius: manifest.entrance.radius ?? 4,
    promptRadius: (manifest.entrance.radius ?? 4) + 0.6,
    mapPoints: Object.freeze([
      Object.freeze({ ...manifest.delivery }),
      Object.freeze({ ...manifest.noticeboard }),
    ]),
  });
