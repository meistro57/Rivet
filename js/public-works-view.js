// filename: js/public-works-view.js
// Draws the Cooperative Public Works site (issue #59): the protected stone
// pad, delivery station, noticeboard, scaffolding and cranes, and the stepped
// pyramid as it rises block by block. Static architecture bakes into the
// town's own meshes through the venue kit; animated blocks, collision and the
// completion ceremony live in PublicWorksView and work under Classic and Cinematic.

import * as T from "../vendor/three.js";
import { seeded } from "./cinematic-core.js";
import {
  PUBLIC_WORKS,
  PUBLIC_WORKS_MATERIAL_INFO,
  PUBLIC_WORKS_MATERIALS,
  publicWorksBlocks,
  publicWorksBudget,
  publicWorksCapstone,
  publicWorksColliderProblems,
  publicWorksSnapshot,
  publicWorksTierColliders,
  validatePublicWorksManifest,
} from "./public-works-core.js";

const STONE = 0x8d8780;
const LIGHT_STONE = 0xa9a294;
const DARK_STONE = 0x5f5b55;
const TIMBER = 0x7a5638;
const DARK_TIMBER = 0x4f3a28;
const STEEL = 0x3c474e;
const BRASS = 0xb98135;
const AMBER = 0xe6a92f;
const RUST = 0xa4552b;
const BLOCK_COLORS = [0xb5aa93, 0xa79c84, 0xbcb19a, 0x948b78];
const RAMP_STEPS = 6;

function signPost(kit, text, x, z, yaw, width, postHeight = 3.4) {
  const y = kit.ground(x, z);
  for (const side of [-1, 1]) {
    const px = x + Math.cos(yaw) * side * (width / 2 - 0.3);
    const pz = z - Math.sin(yaw) * side * (width / 2 - 0.3);
    kit.add(new T.CylinderGeometry(0.08, 0.11, postHeight, 8).translate(px, y + postHeight / 2, pz), DARK_TIMBER, "steel");
    kit.solid(px - 0.12, px + 0.12, y, y + postHeight, pz - 0.12, pz + 0.12);
  }
  kit.add(new T.BoxGeometry(width, 0.75, 0.12).rotateY(yaw).translate(x, y + postHeight - 0.25, z), 0x24312f, "steel");
  kit.add(new T.BoxGeometry(width + 0.1, 0.07, 0.17).rotateY(yaw).translate(x, y + postHeight + 0.14, z), BRASS, "steel");
  kit.sign({ text, x: x + Math.sin(yaw) * 0.08, y: y + postHeight - 0.25, z: z + Math.cos(yaw) * 0.08, w: width - 0.4, yaw });
}

/** One venue factory for World: clears trees and bakes the static site. */
export function publicWorksVenue(manifest = PUBLIC_WORKS) {
  const problems = [
    ...validatePublicWorksManifest(manifest).problems,
    ...publicWorksColliderProblems(manifest),
  ];
  if (problems.length) throw new Error(`invalid public works manifest: ${problems.join("; ")}`);
  return Object.freeze({
    manifest,
    clear: Object.freeze({ ...manifest.clear }),
    build: (kit) => buildSite(kit, manifest),
  });
}

function scaffold(kit, manifest, x0, x1, z, levels) {
  const { pad } = manifest;
  const base = pad.top;
  const posts = [];
  const count = Math.max(2, Math.round((x1 - x0) / 3));
  for (let i = 0; i <= count; i++) {
    const x = x0 + ((x1 - x0) * i) / count;
    posts.push([x, z - 0.45], [x, z + 0.45]);
  }
  const top = base + levels * 1.75;
  for (const [x, pz] of posts) {
    kit.add(new T.CylinderGeometry(0.07, 0.09, top - base, 6).translate(x, (base + top) / 2, pz), STEEL, "steel");
    kit.solid(x - 0.11, x + 0.11, base, base + 2.2, pz - 0.11, pz + 0.11);
  }
  for (let l = 1; l <= levels; l++) {
    const y = base + l * 1.75;
    for (const pz of [z - 0.45, z + 0.45]) kit.bar([x0, y, pz], [x1, y, pz], 0.07, 0.07, STEEL);
    for (let i = 0; i < count; i++) {
      const a = x0 + ((x1 - x0) * i) / count;
      const b = x0 + ((x1 - x0) * (i + 1)) / count;
      kit.bar([a, base + 0.2, z - 0.45], [b, y, z - 0.45], 0.045, 0.045, STEEL);
      kit.bar([b, base + 0.2, z + 0.45], [a, y, z + 0.45], 0.045, 0.045, STEEL);
    }
    for (let i = 0; i < count; i++) {
      const a = x0 + ((x1 - x0) * i) / count;
      const b = x0 + ((x1 - x0) * (i + 1)) / count;
      kit.add(new T.BoxGeometry(b - a - 0.2, 0.09, 0.9).translate((a + b) / 2, y + 0.08, z), TIMBER);
    }
  }
  for (const pz of [z - 0.45, z + 0.45]) kit.bar([x0, top + 0.9, pz], [x1, top + 0.9, pz], 0.06, 0.06, AMBER);
}

function towerCrane(kit, base, height, jibLength, yaw = 0, baseY = 0) {
  const [x, z] = base;
  const mastHalf = 0.42;
  const topY = baseY + height;
  kit.box(x, baseY, z, 1.5, 0.45, 1.5, DARK_STONE);
  kit.add(new T.BoxGeometry(1.35, 0.16, 1.35).translate(x, baseY + 0.52, z), AMBER, "steel");
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const px = x + sx * mastHalf;
    const pz = z + sz * mastHalf;
    kit.bar([px, baseY + 0.4, pz], [px, topY, pz], 0.09, 0.09, AMBER, "steel");
  }
  for (let y = baseY + 1.1; y < topY; y += 1.15) {
    for (const sz of [-1, 1]) {
      kit.bar([x - mastHalf, y, z + sz * mastHalf], [x + mastHalf, y + 0.55, z + sz * mastHalf], 0.045, 0.045, STEEL);
      kit.bar([x + mastHalf, y, z + sz * mastHalf], [x - mastHalf, y + 0.55, z + sz * mastHalf], 0.045, 0.045, STEEL);
    }
  }
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const tipX = x + cos * jibLength;
  const tipZ = z - sin * jibLength;
  const backX = x - cos * 2.8;
  const backZ = z + sin * 2.8;
  kit.add(new T.BoxGeometry(1.15, 1.0, 1.0).translate(x + cos * 0.9, topY - 1.5, z - sin * 0.9), 0x273037, "steel");
  kit.bar([x, topY, z], [tipX, topY, tipZ], 0.2, 0.26, AMBER, "steel");
  kit.bar([x, topY, z], [backX, topY, backZ], 0.22, 0.28, AMBER, "steel");
  kit.bar([x, topY + 1.5, z], [tipX, topY + 0.1, tipZ], 0.035, 0.035, STEEL);
  kit.bar([x, topY + 1.5, z], [backX, topY + 0.1, backZ], 0.035, 0.035, STEEL);
  kit.add(new T.CylinderGeometry(0.1, 0.14, 1.8, 6).translate(x, topY + 0.9, z), STEEL, "steel");
  kit.box(backX, topY - 0.65, backZ, 1.0, 0.8, 0.8, 0x59656d, { mat: "steel", solid: false });
  const hookX = x + cos * jibLength * 0.68;
  const hookZ = z - sin * jibLength * 0.68;
  kit.bar([hookX, topY - 0.2, hookZ], [hookX, topY - 4.2, hookZ], 0.025, 0.025, 0x23282b);
  kit.add(new T.BoxGeometry(0.55, 0.45, 0.55).translate(hookX, topY - 4.5, hookZ), RUST, "steel");
  kit.add(new T.SphereGeometry(0.14, 8, 6).translate(x, topY + 1.95, z), 0xffffff, "glow");
  kit.solid(x - 0.85, x + 0.85, baseY, baseY + 1.65, z - 0.85, z + 0.85);
}

function buildSite(kit, manifest) {
  const { add, box, bar, solid, ramp, ground } = kit;
  const pad = manifest.pad;
  const y = pad.top;
  const x0 = pad.x - pad.halfX;
  const x1 = pad.x + pad.halfX;
  const z0 = pad.z - pad.halfZ;
  const z1 = pad.z + pad.halfZ;

  // Stone pad with a flagstone top and a visible retaining edge.
  box(pad.x, pad.bottom, pad.z, pad.halfX * 2, y - pad.bottom, pad.halfZ * 2, STONE);
  box(pad.x, y - 0.13, pad.z, pad.halfX * 2 - 0.14, 0.13, pad.halfZ * 2 - 0.14, LIGHT_STONE, { solid: false });
  for (let i = -5; i <= 5; i++) {
    add(new T.BoxGeometry(0.06, 0.02, pad.halfZ * 2 - 0.5).translate(pad.x + i * 1.65, y + 0.012, pad.z), 0x8c8578);
  }
  for (let j = -5; j <= 5; j++) {
    add(new T.BoxGeometry(pad.halfX * 2 - 0.5, 0.02, 0.06).translate(pad.x, y + 0.014, pad.z + j * 1.8), 0x8c8578);
  }
  // Decorative retaining edge and hazard posts.
  for (const [px, pz] of [[x0 + 0.35, z0 + 0.35], [x0 + 0.35, z1 - 0.35], [x1 - 0.35, z0 + 0.35], [x1 - 0.35, z1 - 0.35]]) {
    add(new T.BoxGeometry(0.55, 0.55, 0.55).translate(px, y + 0.3, pz), AMBER, "steel");
    add(new T.BoxGeometry(0.58, 0.16, 0.58).translate(px, y + 0.38, pz), 0x23282b, "steel");
  }

  // Ramp from the town path up to the pad, with side curbs.
  const rampCfg = manifest.ramp;
  const run = rampCfg.x1 - rampCfg.x0;
  const rise = rampCfg.high - rampCfg.low;
  const slope = Math.atan2(rise, run);
  const midX = (rampCfg.x0 + rampCfg.x1) / 2;
  const midZ = (rampCfg.z0 + rampCfg.z1) / 2;
  const widthZ = rampCfg.z1 - rampCfg.z0;
  ramp(rampCfg.x0, rampCfg.x1, rampCfg.z0, rampCfg.z1, "x", rampCfg.high, rampCfg.low);
  add(
    new T.BoxGeometry(Math.hypot(run, rise) + 0.08, 0.18, widthZ)
      .rotateZ(-slope)
      .translate(midX, (rampCfg.high + rampCfg.low) / 2 - 0.07, midZ),
    0xa8a094,
  );
  for (const sz of [rampCfg.z0, rampCfg.z1]) {
    bar([rampCfg.x0, rampCfg.high + 0.78, sz], [rampCfg.x1, rampCfg.low + 0.78, sz], 0.07, 0.07, STEEL);
    for (let i = 0; i <= RAMP_STEPS; i++) {
      const t = i / RAMP_STEPS;
      const px = rampCfg.x0 + run * t;
      const py = rampCfg.high - rise * t;
      bar([px, py, sz], [px, py + 0.8, sz], 0.06, 0.06, STEEL);
    }
  }
  add(new T.BoxGeometry(0.7, 0.1, widthZ).translate(rampCfg.x1 + 0.35, 0.04, midZ), LIGHT_STONE);

  // Corner lamps (physical glow points and Cinematic lamps).
  for (const [px, pz] of [[x1 - 3.9, z0 + 0.8], [x0 + 0.85, z0 + pad.halfZ], [x1 - 0.7, z1 - 0.8], [x1 - 0.7, z0 + 0.8]]) {
    add(new T.CylinderGeometry(0.11, 0.16, 0.5, 7).translate(px, y + 0.25, pz), DARK_STONE, "steel");
    add(new T.CylinderGeometry(0.055, 0.07, 3.1, 6).translate(px, y + 1.55, pz), STEEL, "steel");
    add(new T.CylinderGeometry(0.16, 0.1, 0.34, 7).translate(px, y + 3.25, pz), 0xffffff, "glow");
    add(new T.CylinderGeometry(0.3, 0.14, 0.16, 7).translate(px, y + 3.46, pz), STEEL, "steel");
    kit.lamp(px, y, pz);
    solid(px - 0.13, px + 0.13, y, y + 3.2, pz - 0.13, pz + 0.13);
  }

  // Scaffolding on the north and south faces of the build footprint.
  scaffold(kit, manifest, -111.8, -102.4, z0 + 2.4, 3);
  scaffold(kit, manifest, -111.8, -102.4, z1 - 2.4, 3);

  // Two original cranes, one tall tower crane and a small materials jib.
  towerCrane(kit, [x0 + 1.4, z1 - 0.9], 10.5, 8.6, 0.05, y);
  towerCrane(kit, [x0 + 1.4, z0 + 0.9], 4.8, 5.2, -0.55, y);

  // Material delivery station at the south-east apron.
  const dx = manifest.delivery.x;
  const dz = -23.4;
  add(new T.BoxGeometry(3.5, 0.14, 2.5).translate(dx, y + 2.75, dz), TIMBER);
  add(new T.BoxGeometry(3.75, 0.1, 2.75).translate(dx, y + 2.88, dz), DARK_TIMBER);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const px = dx + sx * 1.55;
    const pz = dz + sz * 1.05;
    bar([px, y, pz], [px, y + 2.8, pz], 0.13, 0.13, DARK_TIMBER, "steel");
    solid(px - 0.13, px + 0.13, y, y + 2.8, pz - 0.13, pz + 0.13);
  }
  box(dx, y, dz - 0.78, 2.5, 0.82, 0.5, TIMBER);
  add(new T.BoxGeometry(2.64, 0.09, 0.64).translate(dx, y + 0.86, dz - 0.78), BRASS, "steel");
  solid(dx - 1.28, dx + 1.28, y, y + 0.95, dz - 1.05, dz - 0.5);
  // Ore bins and delivery crates.
  const binColors = { coal: 0x4a4f5c, copper: 0xd9713a, iron: 0xa9b4bd, gold: 0xffc23a, crystal: 0xa68bff };
  PUBLIC_WORKS_MATERIALS.forEach((material, index) => {
    const bx = dx - 1.5 + index * 0.75;
    const bz = dz + 0.55;
    add(new T.BoxGeometry(0.58, 0.62, 0.62).translate(bx, y + 0.31, bz), DARK_TIMBER);
    add(new T.CylinderGeometry(0.2, 0.17, 0.2, 7).translate(bx, y + 0.68, bz), binColors[material], "facet");
    if (index === 1) solid(bx - 0.3, bx + 0.3, y, y + 0.9, bz - 0.32, bz + 0.32);
  });
  // The delivery station's crate stack to one side, clear of the interaction spot.
  add(new T.BoxGeometry(0.85, 0.7, 0.85).translate(dx - 2.0, y + 0.35, dz + 0.1), TIMBER);
  add(new T.BoxGeometry(0.7, 0.55, 0.7).translate(dx - 2.05, y + 0.98, dz + 0.12), 0x8a6845);
  solid(dx - 2.45, dx - 1.55, y, y + 1.55, dz - 0.35, dz + 0.55);
  for (const side of [-1, 1]) {
    kit.sign({ text: "Material Delivery", x: dx + side * 0.12, y: y + 2.95, z: dz + 0.05, w: 2.6, yaw: side > 0 ? 0 : Math.PI });
  }

  // Noticeboard frame west of its interaction spot; the view adds the live canvas.
  const nb = manifest.noticeboard;
  const nbX = nb.x - 2.1;
  const boardBottom = y + 1.1;
  const boardTop = boardBottom + 2.25;
  for (const side of [-1, 1]) {
    const pz = nb.z + side * 1.65;
    bar([nbX, y, pz], [nbX, boardTop + 0.55, pz], 0.15, 0.15, DARK_TIMBER, "steel");
    solid(nbX - 0.15, nbX + 0.15, y, boardTop + 0.5, pz - 0.15, pz + 0.15);
  }
  add(new T.BoxGeometry(0.2, 2.55, 3.75).translate(nbX, boardBottom + 1.25, nb.z), 0x2b3a35, "steel");
  add(new T.BoxGeometry(0.3, 0.15, 4.1).translate(nbX + 0.02, boardTop + 0.52, nb.z), BRASS, "steel");
  add(new T.BoxGeometry(0.3, 0.12, 4.05).translate(nbX + 0.03, boardBottom + 0.02, nb.z), BRASS, "steel");
  kit.sign({ text: "Cooperative Public Works", x: nbX + 0.17, y: boardTop + 0.55, z: nb.z, w: 3.6, yaw: Math.PI / 2 });

  // Sign at the foot of the ramp.
  signPost(kit, "Cooperative Public Works", manifest.entrance.x - 0.6, manifest.entrance.z + 4.2, 0.15, 4.2, 3.8);
}

// ---------- The living site ----------

export class PublicWorksView {
  constructor(scene, { manifest = PUBLIC_WORKS, physics = null, touch = false, onCeremony = null } = {}) {
    this.manifest = manifest;
    this.physics = physics;
    this.touch = touch;
    this.onCeremony = onCeremony;
    this.padY = manifest.pad.top;
    this.blocks = publicWorksBlocks(manifest, this.padY);
    this.capstone = publicWorksCapstone(manifest, this.padY);
    this.byStage = new Map(manifest.stages.map((stage) => [stage.id, []]));
    for (const block of this.blocks) this.byStage.get(block.stageId).push(block);
    this.blockMeshes = [];
    this.stageState = new Map();
    this.handles = [];
    this.ceremonyLeft = 0;
    this.wasCompleted = null;
    this.seenRevision = -1;
    this.tier = "";
    this.budget = publicWorksBudget("medium", { touch });
    this.group = new T.Group();
    this.group.name = "public-works";
    scene.add(this.group);
    this.#buildBlocks();
    this.#buildColliders();
    this.#buildNoticeboard();
    this.#buildCeremony();
    this.setQuality("medium", { touch });
  }

  #buildBlocks() {
    const blockGeometry = new Map();
    const materials = BLOCK_COLORS.map((color) => new T.MeshStandardMaterial({ color, roughness: 0.9 }));
    this.blockMaterials = materials;
    for (const block of this.blocks) {
      const key = `${block.w}:${block.h}`;
      let geometry = blockGeometry.get(key);
      if (!geometry) {
        geometry = new T.BoxGeometry(block.w, block.h, block.d).translate(0, block.h / 2, 0);
        blockGeometry.set(key, geometry);
      }
      const mesh = new T.Mesh(geometry, materials[block.colorIndex]);
      mesh.position.set(block.x, block.y - block.h / 2, block.z);
      mesh.visible = false;
      mesh.scale.set(1, 0.02, 1);
      mesh.userData.block = block;
      mesh.userData.spawn = 0;
      mesh.userData.visible = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.blockMeshes.push(mesh);
    }
    const capMat = new T.MeshStandardMaterial({
      color: 0xd8a43a,
      metalness: 0.55,
      roughness: 0.32,
      emissive: 0x8a5a12,
      emissiveIntensity: 0,
    });
    this.capMaterial = capMat;
    const cap = new T.Mesh(
      new T.ConeGeometry(this.capstone.half * Math.SQRT2, this.capstone.height, 4).rotateY(Math.PI / 4).translate(0, this.capstone.height / 2, 0),
      capMat,
    );
    cap.position.set(this.capstone.x, this.padY + this.#stackHeight() - 0.01, this.capstone.z);
    cap.visible = false;
    cap.castShadow = true;
    cap.userData.spawn = 0;
    cap.userData.visible = false;
    this.capMesh = cap;
    this.group.add(cap);
  }

  #stackHeight() {
    return this.manifest.stages.reduce((sum, stage) => sum + stage.tier.height, 0);
  }

  #buildColliders() {
    if (!this.physics?.door) return;
    for (const collider of publicWorksTierColliders(this.manifest, this.padY)) {
      const handle = this.physics.door(
        collider.x0,
        collider.x1,
        collider.y0,
        collider.y1,
        collider.z0,
        collider.z1,
        false,
      );
      handle.kind = "public-works";
      this.handles.push({ stageId: collider.stageId, handle });
    }
  }

  #buildNoticeboard() {
    if (typeof document === "undefined" || !document.createElement) return;
    const nb = this.manifest.noticeboard;
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 512;
    this.boardContext = canvas.getContext("2d");
    this.boardTexture = new T.CanvasTexture(canvas);
    this.boardTexture.colorSpace = T.SRGBColorSpace;
    this.boardTexture.anisotropy = 4;
    const material = new T.MeshStandardMaterial({
      map: this.boardTexture,
      roughness: 0.78,
      emissive: 0xffffff,
      emissiveMap: this.boardTexture,
      emissiveIntensity: 0.16,
    });
    this.boardMaterial = material;
    const plane = new T.Mesh(new T.PlaneGeometry(3.35, 1.95), material);
    plane.position.set(nb.x - 1.97, this.padY + 2.23, nb.z);
    plane.rotation.y = Math.PI / 2;
    plane.layers.set(1);
    this.group.add(plane);
    this.boardMesh = plane;
    this.drawNoticeboard(null);
  }

  drawNoticeboard(project) {
    const ctx = this.boardContext;
    if (!ctx) return;
    const canvas = ctx.canvas;
    const w = canvas.width;
    const h = canvas.height;
    const view = project ?? publicWorksSnapshot(this.manifest, null);
    const complete = view.completed === true || view.percent >= 1;
    ctx.fillStyle = "#1c2a27";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#c08a35";
    ctx.lineWidth = 14;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = "#f4ead1";
    ctx.font = "700 56px Barlow Condensed, sans-serif";
    ctx.fillText(this.manifest.name.toUpperCase().slice(0, 28), 48, 88);
    ctx.fillStyle = "#ffd58a";
    ctx.font = "700 34px Barlow, sans-serif";
    const active = view.stages?.find((stage) => stage.status === "active") ?? view.stages?.at(-1);
    const stageLine = complete
      ? "COMPLETE - Thank you, Rivet!"
      : active
        ? `Stage ${view.stagesComplete + 1}/${view.stageCount}: ${active.name}`
        : `Stage ${view.stagesComplete}/${view.stageCount}`;
    ctx.fillText(stageLine.slice(0, 56), 48, 144);
    // Progress bar.
    const barX = 48;
    const barY = 176;
    const barW = w - 96;
    const barH = 46;
    ctx.fillStyle = "#0d1614";
    ctx.fillRect(barX, barY, barW, barH);
    ctx.fillStyle = complete ? "#ffd15c" : "#7fc8b0";
    ctx.fillRect(barX + 4, barY + 4, Math.max(0, (barW - 8) * Math.min(1, Math.max(0, view.percent ?? 0))), barH - 8);
    ctx.strokeStyle = "#c08a35";
    ctx.lineWidth = 4;
    ctx.strokeRect(barX, barY, barW, barH);
    ctx.fillStyle = "#f4ead1";
    ctx.font = "700 30px Barlow, sans-serif";
    ctx.fillText(`${Math.round((view.percent ?? 0) * 100)}%`, barX + 14, barY + 34);
    // Material needs.
    ctx.font = "600 28px Barlow, sans-serif";
    let line = "Needs:";
    if (!complete) {
      for (const material of PUBLIC_WORKS_MATERIALS) {
        const remaining = view.remaining?.[material] ?? 0;
        if (remaining > 0) line += `  ${remaining} ${PUBLIC_WORKS_MATERIAL_INFO[material].name}`;
      }
    } else line = "Every tier is finished. The lights are on for the ceremony.";
    ctx.fillText(line.slice(0, 76), 48, 276);
    ctx.font = "600 26px Barlow, sans-serif";
    ctx.fillStyle = "#cfe2da";
    const thanks = (view.contributors ?? [])
      .filter((entry) => entry.name)
      .slice(0, 4)
      .map((entry) => entry.name);
    ctx.fillText(thanks.length ? `Thanks: ${thanks.join(", ")}`.slice(0, 74) : "Contributors can choose to be thanked here.", 48, 330);
    ctx.font = "400 24px Barlow, sans-serif";
    ctx.fillStyle = "#a9c4b9";
    ctx.fillText("Walk to the station and press E to deliver mined materials.", 48, 388);
    ctx.fillText("Fictional resources only. No purchases, payments or real money.", 48, 430);
    const unlocked = (view.stages ?? []).filter((stage) => stage.status === "complete").length;
    ctx.fillStyle = "#ffd58a";
    ctx.font = "700 26px Barlow, sans-serif";
    ctx.fillText(`${unlocked}/${view.stageCount} tiers complete`, 48, 478);
    this.boardTexture.needsUpdate = true;
  }

  #buildCeremony() {
    this.lights = [];
    const max = publicWorksBudget("high", { touch: this.touch });
    this.maxConfetti = max.confetti;
    this.confetti = new T.InstancedMesh(
      new T.BoxGeometry(0.13, 0.04, 0.09),
      new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
      Math.max(1, max.confetti),
    );
    this.confetti.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.confetti.frustumCulled = false;
    this.confetti.visible = false;
    const rand = seeded(591);
    this.confettiBits = Array.from({ length: Math.max(1, max.confetti) }, (_, index) => ({
      index,
      x: this.manifest.build.x + (rand() - 0.5) * 11,
      z: this.manifest.build.z + (rand() - 0.5) * 11,
      y: this.padY + 1 + rand() * 5,
      speed: 0.7 + rand() * 1.4,
      drift: (rand() - 0.5) * 1.2,
      spin: (rand() - 0.5) * 4,
      phase: rand() * Math.PI * 2,
    }));
    this.confettiColors = [0xffd15c, 0x7fc8b0, 0xe2523a, 0xf4ead1, 0xe6a92f];
    const color = new T.Color();
    for (let i = 0; i < this.confetti.count; i++) {
      this.confetti.setColorAt(i, color.setHex(this.confettiColors[i % this.confettiColors.length]));
    }
    this.confetti.instanceColor.needsUpdate = true;
    this.group.add(this.confetti);
    this.confettiDummy = new T.Object3D();

    const haloMat = new T.MeshBasicMaterial({
      color: 0xffd58a,
      transparent: true,
      opacity: 0,
      blending: T.AdditiveBlending,
      depthWrite: false,
    });
    this.haloMaterial = haloMat;
    const halo = new T.Mesh(new T.SphereGeometry(1, 16, 10), haloMat);
    halo.position.set(this.capstone.x, this.padY + this.#stackHeight() + 0.9, this.capstone.z);
    halo.scale.setScalar(1.2);
    halo.visible = false;
    this.halo = halo;
    this.group.add(halo);

    const lightPositions = [
      [this.manifest.build.x, this.padY + this.#stackHeight() + 2.4, this.manifest.build.z],
      [this.manifest.noticeboard.x - 0.4, this.padY + 4.4, this.manifest.noticeboard.z],
      [this.manifest.delivery.x, this.padY + 4.2, this.manifest.delivery.z],
    ];
    for (const [x, py, z] of lightPositions) {
      const light = new T.PointLight(0xffc66e, 0, 26, 2);
      light.position.set(x, py, z);
      light.visible = false;
      this.group.add(light);
      this.lights.push(light);
    }
  }

  // Cinematic consumes coloured world-space light descriptors, not World.lamps
  // coordinate triples. Derive them from the same active ceremony lights as Classic.
  get lamps() {
    return this.lights.filter((light) => light.userData.enabledBudget && light.visible && light.intensity > 0)
      .map((light) => ({
        x: light.position.x, y: light.position.y, z: light.position.z,
        power: light.intensity * 0.25, color: light.color,
      }));
  }

  setLayer(layer) {
    if (layer === null || layer === undefined) return;
    this.group.traverse((object) => object.layers.set(layer));
  }

  setQuality(tier = "medium", { touch = this.touch } = {}) {
    const key = `${tier}|${touch}`;
    if (this.tier === key) return;
    this.tier = key;
    this.budget = publicWorksBudget(tier, { touch });
    if (this.confetti) this.confetti.count = Math.max(1, this.budget.confetti);
    for (const mesh of this.blockMeshes) mesh.castShadow = this.budget.shadows;
    this.capMesh.castShadow = this.budget.shadows;
    this.capMaterial.emissiveIntensity = this.budget.capGlow ? 0.08 : 0;
    this.lights.forEach((light, index) => {
      light.userData.enabledBudget = index < this.budget.lights;
      if (!light.userData.enabledBudget) light.intensity = 0;
    });
  }

  #projectFrom(state) {
    const view = state?.publicWorks;
    if (!view?.available) return null;
    return (view.projects ?? []).find((project) => project.id === this.manifest.id) ?? null;
  }

  #syncState(state, now) {
    const project = this.#projectFrom(state);
    const view = project ?? publicWorksSnapshot(this.manifest, null, { now });
    const revisionKey = project ? `${project.revision}|${project.updatedAt}|${project.completed}|${view.percent}` : `offline`;
    if (revisionKey !== this.seenRevision) {
      this.seenRevision = revisionKey;
      this.drawNoticeboard(project);
    }

    const stagePercents = new Map();
    for (const stage of this.manifest.stages) {
      const live = view.stages?.find((entry) => entry.id === stage.id);
      stagePercents.set(stage.id, live?.status === "complete" ? 1 : Math.max(0, Math.min(1, live?.percent ?? 0)));
    }
    for (const mesh of this.blockMeshes) {
      const block = mesh.userData.block;
      const percent = stagePercents.get(block.stageId) ?? 0;
      const stageBlocks = this.byStage.get(block.stageId).length;
      const visibleCount = percent >= 1 ? stageBlocks : percent > 0 ? Math.min(stageBlocks, Math.ceil(percent * stageBlocks)) : 0;
      const visible = block.index < visibleCount;
      if (visible && !mesh.userData.visible) {
        mesh.userData.visible = true;
        mesh.userData.spawn = 0;
        mesh.visible = true;
        mesh.scale.set(0.92, 0.04, 0.92);
      } else if (!visible && mesh.userData.visible) {
        mesh.userData.visible = false;
        mesh.visible = false;
        mesh.userData.spawn = 0;
        mesh.scale.set(1, 0.02, 1);
      }
    }
    const lastStage = this.manifest.stages.at(-1);
    const capVisible = (stagePercents.get(lastStage.id) ?? 0) >= 1;
    if (capVisible && !this.capMesh.userData.visible) {
      this.capMesh.userData.visible = true;
      this.capMesh.userData.spawn = 0;
      this.capMesh.visible = true;
      this.capMesh.scale.set(0.25, 0.02, 0.25);
    } else if (!capVisible && this.capMesh.userData.visible) {
      this.capMesh.userData.visible = false;
      this.capMesh.visible = false;
      this.capMesh.userData.spawn = 0;
    }
    for (const { stageId, handle } of this.handles) {
      const percent = stagePercents.get(stageId) ?? 0;
      handle.enabled = percent > 0;
    }
    const completed = view.completed === true;
    if (completed && this.wasCompleted !== true) {
      const recent = (view.completedAt ?? 0) >= (now - 60_000);
      if (this.wasCompleted === false || recent) {
        this.ceremonyLeft = 16;
        this.onCeremony?.(view);
      }
    }
    if (!completed) this.ceremonyLeft = 0;
    this.wasCompleted = completed;
    this.completed = completed;
    return view;
  }

  update(dt, { state = null, now = Date.now(), night = 0, calm = false } = {}) {
    const view = this.#syncState(state, now);
    const step = Math.min(0.05, Math.max(0, dt));
    for (const mesh of this.blockMeshes) {
      if (!mesh.userData.visible) continue;
      if (mesh.userData.spawn < 1) {
        mesh.userData.spawn = Math.min(1, mesh.userData.spawn + step / 0.42);
        const t = mesh.userData.spawn;
        const ease = 1 - Math.pow(1 - t, 3);
        const overshoot = 1 + 0.08 * Math.sin(t * Math.PI);
        mesh.scale.set(0.92 + 0.08 * ease, Math.max(0.02, ease * overshoot), 0.92 + 0.08 * ease);
      }
    }
    if (this.capMesh.userData.visible && this.capMesh.userData.spawn < 1) {
      this.capMesh.userData.spawn = Math.min(1, this.capMesh.userData.spawn + step / 0.6);
      const t = this.capMesh.userData.spawn;
      const ease = 1 - Math.pow(1 - t, 3);
      this.capMesh.scale.setScalar(0.25 + 0.75 * ease);
      if (t >= 1) this.capMesh.scale.setScalar(1);
    }
    const completed = this.completed === true;
    const pulse = 0.5 + 0.5 * Math.sin(now / 420);
    if (completed) {
      this.capMaterial.emissiveIntensity = this.budget.capGlow ? 0.18 + pulse * 0.22 + (this.ceremonyLeft > 0 ? 0.5 : 0) : 0.16;
      this.halo.visible = !calm || this.budget.capGlow;
      this.haloMaterial.opacity = Math.min(0.5, (this.ceremonyLeft > 0 ? 0.35 : 0.13) + pulse * 0.06);
      this.halo.scale.setScalar(1.05 + pulse * 0.18 + (this.ceremonyLeft > 0 ? 0.35 * Math.min(1, this.ceremonyLeft / 4) : 0));
    } else {
      this.capMaterial.emissiveIntensity = this.budget.capGlow ? 0.08 : 0;
      this.halo.visible = false;
    }
    for (const light of this.lights) {
      if (!light.userData.enabledBudget) continue;
      if (completed) {
        const draw = this.ceremonyLeft > 0 ? 1 : 0.42;
        light.intensity = (night > 0.4 ? 4.8 : 2.2) * draw * (0.85 + pulse * 0.15);
        light.visible = true;
      } else {
        light.intensity = 0;
        light.visible = false;
      }
    }
    if (this.ceremonyLeft > 0) {
      this.ceremonyLeft = Math.max(0, this.ceremonyLeft - step);
      this.confetti.visible = !calm && this.budget.confetti > 0;
      if (this.confetti.visible) {
        const elapsed = 16 - this.ceremonyLeft;
        for (const bit of this.confettiBits) {
          if (bit.index >= this.confetti.count) break;
          const fall = bit.y - elapsed * bit.speed * 0.85;
          const wrapped = this.padY + 0.2 + (((fall - this.padY) % 8.5) + 8.5) % 8.5;
          this.confettiDummy.position.set(
            bit.x + Math.sin(elapsed * 1.4 + bit.phase) * bit.drift,
            wrapped,
            bit.z + Math.cos(elapsed * 1.1 + bit.phase) * bit.drift,
          );
          this.confettiDummy.rotation.set(elapsed * bit.spin, bit.phase + elapsed, elapsed * bit.spin * 0.6);
          this.confettiDummy.updateMatrix();
          this.confetti.setMatrixAt(bit.index, this.confettiDummy.matrix);
        }
        this.confetti.instanceMatrix.needsUpdate = true;
      }
    } else {
      this.confetti.visible = false;
    }
    return view;
  }

  dispose() {
    for (const { handle } of this.handles) handle.enabled = false;
    this.group.traverse((object) => {
      object.geometry?.dispose?.();
      if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose?.());
      else object.material?.dispose?.();
    });
    this.group.parent?.remove(this.group);
  }
}
