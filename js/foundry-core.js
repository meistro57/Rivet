// filename: js/foundry-core.js
// Asset Foundry demonstration area (issue #74): original asset specs, a
// deterministic layout, collision proxies and the opt-in clearing/pad venue.
// No graphics or network here, so the offline builder and Node tests share it.

import * as T from "../vendor/three.js";
import { seeded } from "./cinematic-core.js";

export const FOUNDRY = Object.freeze({
  id: "asset-foundry",
  name: "Asset Foundry",
  feature: "ASSET_FOUNDRY",
  kind: "foundry",
  color: "#7a5c3e",
  center: Object.freeze({ x: 77, z: 77 }),
  half: 13,
  chunkSize: 10,
  clear: Object.freeze({ x: 77, z: 77, half: 13 }),
  entrance: Object.freeze({ x: 68, y: 0.1, z: 68 }),
  promptRadius: 4,
  arrivalRadius: 3.8,
  manifestUrl: "assets/foundry/manifest.json",
});

const ORIGINAL = Object.freeze({
  license: "CC0-1.0",
  licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
  author: "Rivet original",
  source: "scripts/build-foundry-assets.mjs",
  retrievedAt: "2026-12-29",
  version: "1.0.0",
});

/** Original assets built by the offline script and loaded at runtime. */
export const FOUNDRY_ASSETS = Object.freeze({
  woodland_rock: Object.freeze({
    ...ORIGINAL,
    id: "woodland_rock",
    name: "Woodland Rock",
    collider: Object.freeze({ type: "cylinder", radius: 0.82, height: 1.15 }),
    colors: Object.freeze({ stone: 0x7b827a, moss: 0x587045 }),
    builder: "rock",
  }),
  woodland_tree: Object.freeze({
    ...ORIGINAL,
    id: "woodland_tree",
    name: "Woodland Tree",
    collider: Object.freeze({ type: "cylinder", radius: 0.44, height: 4.2 }),
    colors: Object.freeze({ bark: 0x6a4b33, leaf: 0x4e7b44 }),
    builder: "tree",
  }),
  timber_pavilion: Object.freeze({
    ...ORIGINAL,
    id: "timber_pavilion",
    name: "Timber Pavilion",
    collider: Object.freeze({ type: "box", halfX: 2.85, halfZ: 2.05, height: 3.7 }),
    colors: Object.freeze({ timber: 0x8b6846, roof: 0x3f5a4e, stone: 0x7e827a }),
    builder: "pavilion",
  }),
  trail_bench: Object.freeze({
    ...ORIGINAL,
    id: "trail_bench",
    name: "Timber Bench",
    collider: Object.freeze({ type: "box", halfX: 1.06, halfZ: 0.36, height: 0.95 }),
    colors: Object.freeze({ timber: 0x8b6846, iron: 0x374144 }),
    builder: "bench",
  }),
  foundry_lantern: Object.freeze({
    ...ORIGINAL,
    id: "foundry_lantern",
    name: "Foundry Lantern",
    collider: Object.freeze({ type: "cylinder", radius: 0.2, height: 2.45 }),
    colors: Object.freeze({ timber: 0x4f3a28, iron: 0x2f383b, glow: 0xffcf7a }),
    builder: "lantern",
  }),
  listening_chair: Object.freeze({
    ...ORIGINAL,
    id: "listening_chair",
    name: "Listening Chair",
    collider: Object.freeze({ type: "box", halfX: 0.34, halfZ: 0.34, height: 0.95 }),
    colors: Object.freeze({ timber: 0x6b4a30, fabric: 0x7a332d, iron: 0x374144 }),
    builder: "chair",
  }),
  record_crate: Object.freeze({
    ...ORIGINAL,
    id: "record_crate",
    name: "Record Crate",
    collider: Object.freeze({ type: "box", halfX: 0.48, halfZ: 0.33, height: 0.68 }),
    colors: Object.freeze({ timber: 0x8b6846, sleeves: 0xd9c8a4 }),
    builder: "crate",
  }),
  theatre_seat: Object.freeze({
    ...ORIGINAL,
    id: "theatre_seat",
    name: "Theatre Seat",
    collider: Object.freeze({ type: "box", halfX: 0.42, halfZ: 0.38, height: 0.95 }),
    colors: Object.freeze({ timber: 0x4a2d23, velvet: 0x8f2f2e, brass: 0xc08a35 }),
    builder: "theatre_seat",
  }),
  arcade_cabinet: Object.freeze({
    ...ORIGINAL,
    id: "arcade_cabinet",
    name: "Arcade Cabinet",
    collider: Object.freeze({ type: "box", halfX: 0.42, halfZ: 0.44, height: 1.92 }),
    colors: Object.freeze({ cabinet: 0x1b2242, trim: 0xd85aa0, screen: 0x38e8ff, marquee: 0xffc766 }),
    builder: "arcade_cabinet",
  }),
  pinball_table: Object.freeze({
    ...ORIGINAL,
    id: "pinball_table",
    name: "Pinball Table",
    collider: Object.freeze({ type: "box", halfX: 0.45, halfZ: 0.72, height: 1.82 }),
    colors: Object.freeze({ body: 0x241d4a, chrome: 0xcbd6e2, playfield: 0x2ee6d6, backglass: 0xff5cb8 }),
    builder: "pinball_table",
  }),
  arcade_stool: Object.freeze({
    ...ORIGINAL,
    id: "arcade_stool",
    name: "Arcade Stool",
    collider: Object.freeze({ type: "box", halfX: 0.32, halfZ: 0.32, height: 0.88 }),
    colors: Object.freeze({ chrome: 0xc8d4e0, cushion: 0xb83878, neon: 0x38e8ff }),
    builder: "arcade_stool",
  }),
});
export const FOUNDRY_ASSET_IDS = Object.freeze(Object.keys(FOUNDRY_ASSETS));

const distanceToSegment = (x, z, ax, az, bx, bz) => {
  const dx = bx - ax;
  const dz = bz - az;
  const len = dx * dx + dz * dz;
  const t = len > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len)) : 0;
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
};
const PATH_START = FOUNDRY.entrance;
const PATH_END = Object.freeze({ x: 75.0, z: 75.0 });
export const FOUNDRY_PATH = Object.freeze([
  Object.freeze([PATH_START.x, PATH_START.z]),
  Object.freeze([PATH_END.x, PATH_END.z]),
]);
const pathDistance = (x, z) => distanceToSegment(x, z, PATH_START.x, PATH_START.z, PATH_END.x, PATH_END.z);

/** The demo layout: a ring of trees and rocks, benches, lanterns and one pavilion. */
export function foundryPlacements(ground = () => 0) {
  const cx = FOUNDRY.center.x;
  const cz = FOUNDRY.center.z;
  const spot = (assetId, x, z, yaw = 0, scale = 1) => Object.freeze({
    assetId,
    x: Math.round(x * 100) / 100,
    y: Math.round((ground(x, z) + 0.02) * 100) / 100,
    z: Math.round(z * 100) / 100,
    yaw: Math.round(yaw * 1000) / 1000,
    scale,
  });
  const out = [];
  out.push(spot("timber_pavilion", cx + 2.0, cz + 2.0, -Math.PI * 0.75, 1));
  out.push(spot("trail_bench", cx - 4.4, cz - 0.8, Math.atan2(cx - (cx - 4.4), cz - (cz - 0.8)), 1));
  out.push(spot("trail_bench", cx + 4.2, cz - 2.0, Math.atan2(cx - (cx + 4.2), cz - (cz - 2.0)), 1));
  out.push(spot("trail_bench", cx - 1.6, cz + 5.0, Math.atan2(cx - (cx - 1.6), cz - (cz + 5.0)), 1));
  for (const [i, [dx, dz]] of [[-6.2, -3.4], [-3.4, -6.2], [-2.85, 0.0], [0.0, -2.85]].entries()) {
    out.push(spot("foundry_lantern", cx + dx, cz + dz, i * 0.35, 1));
  }
  const rand = seeded(7400);
  const pathClear = (x, z) => pathDistance(x, z) > 2.6;
  const nearPavilion = (x, z, margin = 4.4) => Math.hypot(x - (cx + 2.0), z - (cz + 2.0)) < margin;
  const used = [];
  const free = (x, z, minDist) => !used.some(([ux, uz]) => Math.hypot(x - ux, z - uz) < minDist);
  const addScatter = (assetId, count, radiusMin, radiusMax, scaleMin, scaleMax, minDist) => {
    let added = 0;
    for (let tries = 0; tries < count * 30 && added < count; tries++) {
      const a = rand() * Math.PI * 2;
      const r = radiusMin + rand() * (radiusMax - radiusMin);
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (Math.hypot(x, z) > 125) continue;
      if (!pathClear(x, z) || nearPavilion(x, z)) continue;
      if (!free(x, z, minDist)) continue;
      used.push([x, z]);
      out.push(spot(assetId, x, z, rand() * Math.PI * 2, scaleMin + rand() * (scaleMax - scaleMin)));
      added++;
    }
  };
  // Keep the approach, pavilion and benches uncluttered.
  for (const p of out) used.push([p.x, p.z]);
  addScatter("woodland_tree", 14, 8.2, 11.5, 0.85, 1.18, 2.6);
  addScatter("woodland_rock", 18, 5.4, 11.6, 0.55, 1.35, 1.8);
  return Object.freeze(out);
}

export const FOUNDRY_COLLIDER_COUNT = foundryPlacements().length;

/** Static pad, flagstones, signs and collision proxies; cosmetic meshes load later. */
export function foundryVenue() {
  return Object.freeze({
    clear: FOUNDRY.clear,
    build(kit) {
      const { add, box, disc, solid, sign } = kit;
      const ground = kit.ground;
      // Gravel apron rings and flagstones from the entrance to the pavilion.
      const [sx, sz] = FOUNDRY_PATH[0];
      const [ex, ez] = FOUNDRY_PATH[1];
      const steps = Math.ceil(Math.hypot(ex - sx, ez - sz) / 1.05);
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = sx + (ex - sx) * t + Math.sin(i * 1.7) * 0.25;
        const z = sz + (ez - sz) * t + Math.cos(i * 1.3) * 0.25;
        const y = ground(x, z);
        disc(x, y + 0.015, z, 0.62, 0.045, i % 3 ? 0x9a9587 : 0xa6a08f, "matte", 10, 0.56);
      }
      // A small pebble border round the display pad.
      const cx = FOUNDRY.center.x;
      const cz = FOUNDRY.center.z;
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        const x = cx + Math.cos(a) * 12.2;
        const z = cz + Math.sin(a) * 12.2;
        if (Math.hypot(x, z) > 124) continue;
        const y = ground(x, z);
        disc(x, y, z, 0.34 + (i % 3) * 0.08, 0.14, i % 2 ? 0x7f857b : 0x8d8b80, "facet", 7, 0.24);
      }
      // Entry sign facing back towards town.
      const sy = ground(sx - 1.7, sz - 1.7);
      const px = sx - 1.7;
      const pz = sz - 1.7;
      const yaw = Math.PI * 0.25;
      for (const s of [-1, 1]) {
        const ox = Math.cos(yaw) * s * 1.75;
        const oz = -Math.sin(yaw) * s * 1.75;
        add(new T.CylinderGeometry(0.08, 0.11, 2.8, 8).translate(px + ox, sy + 1.4, pz + oz), 0x3d3a32, "steel");
        solid(px + ox - 0.12, px + ox + 0.12, sy, sy + 2.8, pz + oz - 0.12, pz + oz + 0.12);
      }
      add(new T.BoxGeometry(4.2, 0.85, 0.14).rotateY(yaw).translate(px, sy + 2.65, pz), 0x24312f, "steel");
      add(new T.BoxGeometry(4.34, 0.08, 0.2).rotateY(yaw).translate(px, sy + 3.12, pz), 0x9b7b4d, "steel");
      for (const s of [-1, 1]) sign({ text: "Asset Foundry", x: px + s * Math.sin(yaw) * 0.09, y: sy + 2.69, z: pz + s * Math.cos(yaw) * 0.09, w: 3.8, yaw: s > 0 ? yaw : yaw + Math.PI });
      // Two warm lamps at the entry and one by the pavilion.
      for (const [lx, lz] of [[sx + 1.8, sz - 1.8], [ex + 0.5, ez - 2.0]]) {
        const y = ground(lx, lz);
        disc(lx, y, lz, 0.14, 0.5, 0x24312f, "steel", 8, 0.09);
        disc(lx, y, lz, 0.06, 3.3, 0x24312f, "steel", 6);
        disc(lx, y + 3.3, lz, 0.13, 0.4, 0xffffff, "glow", 6, 0.2);
        disc(lx, y + 3.7, lz, 0.27, 0.18, 0x24312f, "steel", 6, 0.05);
        solid(lx - 0.11, lx + 0.11, y, y + 3.6, lz - 0.11, lz + 0.11);
        kit.lamp(lx, y, lz);
      }
      // Simplified collision proxies for every placed asset.
      for (const p of foundryPlacements(ground)) {
        const spec = FOUNDRY_ASSETS[p.assetId];
        if (!spec?.collider) continue;
        const c = spec.collider;
        const s = p.scale;
        if (c.type === "box") {
          const cs = Math.abs(Math.cos(p.yaw));
          const sn = Math.abs(Math.sin(p.yaw));
          const hx = (c.halfX * cs + c.halfZ * sn) * s;
          const hz = (c.halfX * sn + c.halfZ * cs) * s;
          solid(p.x - hx, p.x + hx, p.y, p.y + c.height * s, p.z - hz, p.z + hz);
        } else {
          const r = c.radius * s;
          solid(p.x - r, p.x + r, p.y, p.y + c.height * s, p.z - r, p.z + r);
        }
      }
      // A low stone foot under the pavilion, matching its rendered base.
      const pav = foundryPlacements(ground).find((p) => p.assetId === "timber_pavilion");
      if (pav) box(pav.x, pav.y - 0.02, pav.z, 5.2, 0.14, 3.7, 0x7b8078);
    },
  });
}
