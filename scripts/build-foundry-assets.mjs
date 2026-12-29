#!/usr/bin/env node
// filename: scripts/build-foundry-assets.mjs
// Offline authoring step for the Asset Foundry's original demonstration assets.
// It writes small self-contained GLB files (three LODs each) and a manifest
// with version, SHA-256 hash, byte size, license and triangle statistics.
// No npm dependencies, no network and no Blender install are required; the
// same layout and specs are documented for Blender in docs/asset-foundry.md.

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import * as T from "../vendor/three.js";
import { FOUNDRY_ASSETS, FOUNDRY_ASSET_IDS } from "../js/foundry-core.js";
import { ASSET_SCHEMA_VERSION, estimateGeometryBytes, estimateTextureBytes } from "../js/asset-core.js";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const OUT = join(ROOT, "assets", "foundry");
const LODS = ["low", "medium", "high"];
const TEXTURE_SIZE = 16;

// ---------- Tiny deterministic PNG writer (for original PBR textures) ----------

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function makePng(seed, pattern) {
  const w = TEXTURE_SIZE;
  const h = TEXTURE_SIZE;
  const rows = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    rows[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const v = y / h;
      let n = 0.5 + 0.5 * Math.sin((x * 3.7 + y * 5.1 + seed * 11.3) * 1.7) * Math.cos((x * 2.3 - y * 4.7 + seed) * 1.3);
      if (pattern === "bark") n = 0.55 + 0.35 * Math.abs(Math.sin(u * 24 + Math.sin(v * 9) * 1.5));
      else if (pattern === "leaf") n = 0.58 + 0.34 * Math.sin(u * 18 + v * 27 + seed);
      else if (pattern === "wood") n = 0.6 + 0.3 * Math.abs(Math.sin((u + v * 0.2) * 27));
      else if (pattern === "roof") n = 0.55 + 0.32 * (Math.floor((v * 8 + u * 2) % 2) ? 0.8 : 0.45);
      else if (pattern === "stone") n = 0.55 + 0.36 * Math.abs(Math.sin(u * 11 + v * 17 + seed) * Math.cos(u * 7 - v * 9));
      else if (pattern === "glow") n = 0.88 + 0.12 * Math.sin(u * 6.283 + v * 3.14);
      const value = Math.max(150, Math.min(255, Math.round(255 * (0.72 + 0.28 * n))));
      for (let k = 0; k < 3; k++) rows[y * (w * 4 + 1) + 1 + x * 4 + k] = value;
      rows[y * (w * 4 + 1) + 4 + x * 4] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- Geometry helpers ----------

const rgb = (hex) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
function place(g, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) {
  if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  if (x || y || z) g.translate(x, y, z);
  return g;
}
function normalize(g, targetHeight) {
  g.computeBoundingBox();
  const b = g.boundingBox;
  const cx = (b.min.x + b.max.x) / 2;
  const cz = (b.min.z + b.max.z) / 2;
  g.translate(-cx, -b.min.y, -cz);
  const h = b.max.y - b.min.y || 1;
  const s = targetHeight / h;
  g.scale(s, s, s);
  g.computeVertexNormals();
  return g;
}
function ensureAttrs(g) {
  const ng = g.index ? g.toNonIndexed() : g.clone();
  if (!ng.attributes.normal) ng.computeVertexNormals();
  if (!ng.attributes.uv) {
    const p = ng.attributes.position;
    const uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      uv[i * 2] = p.getX(i) * 0.5 + 0.5;
      uv[i * 2 + 1] = p.getZ(i) * 0.5 + 0.5;
    }
    ng.setAttribute("uv", new T.BufferAttribute(uv, 2));
  }
  return ng;
}
function rockGeometry(seed, detail = 0) {
  const g = new T.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const key = Math.round(x * 10) * 13 + Math.round(y * 10) * 31 + Math.round(z * 10) * 71;
    const wobble = 0.78 + 0.3 * (Math.sin(key * 0.7 + seed) * 0.5 + 0.5);
    p.setXYZ(i, x * wobble, y * wobble * 0.72, z * wobble);
  }
  g.computeVertexNormals();
  return g;
}

function buildRock(lod) {
  const detail = { low: 0, medium: 1, high: 2 }[lod];
  const parts = [{ material: "stone", geoms: [normalize(rockGeometry(1.3 + detail * 0.7, detail), 1.1)] }];
  if (lod !== "low") {
    const count = lod === "high" ? 3 : 1;
    for (let i = 0; i < count; i++) {
      const cap = normalize(rockGeometry(2.1 + i, lod === "high" ? 1 : 0), 0.16);
      cap.translate(Math.cos(i * 2.1) * 0.32, 0.94, Math.sin(i * 1.7) * 0.28);
      if (!parts[1]) parts.push({ material: "moss", geoms: [cap] });
      else parts[1].geoms.push(cap);
    }
  }
  return parts;
}

function buildTree(lod) {
  const radial = { low: 5, medium: 7, high: 9 }[lod];
  const trunk = new T.CylinderGeometry(0.2, 0.32, 2.9, radial, 1);
  place(trunk, { y: 1.45 });
  const branches = [];
  const branchCount = { low: 0, medium: 2, high: 4 }[lod];
  for (let i = 0; i < branchCount; i++) {
    const a = (i / branchCount) * Math.PI * 2 + 0.4;
    const b = new T.CylinderGeometry(0.07, 0.12, 1.2, Math.max(4, radial - 2), 1);
    place(b, { x: Math.cos(a) * 0.3, y: 2.55, z: Math.sin(a) * 0.3, rz: Math.cos(a) * 0.65, rx: Math.sin(a) * 0.65 });
    branches.push(b);
  }
  const canopy = [];
  const clusters = { low: 3, medium: 5, high: 7 }[lod];
  const detail = { low: 0, medium: 0, high: 1 }[lod];
  for (let i = 0; i < clusters; i++) {
    const a = (i / clusters) * Math.PI * 2 + 0.5;
    const r = i === 0 ? 0 : 0.95;
    const g = new T.IcosahedronGeometry(i === 0 ? 1.05 : 0.72, detail);
    place(g, {
      x: Math.cos(a) * r,
      y: (i === 0 ? 3.45 : 3.0 + (i % 3) * 0.3) - (lod === "low" ? 0.15 : 0),
      z: Math.sin(a) * r,
      sy: 0.82,
      ry: i,
    });
    canopy.push(g);
  }
  const top = new T.ConeGeometry(0.62, 1.1, radial);
  place(top, { y: 4.15 });
  canopy.push(top);
  return [
    { material: "bark", geoms: [trunk, ...branches] },
    { material: "leaf", geoms: canopy },
  ];
}

function buildBench(lod) {
  const slats = lod === "low" ? 2 : 3;
  const seat = [];
  for (let i = 0; i < slats; i++) {
    const z = -0.22 + (i * 0.44) / Math.max(1, slats - 1);
    seat.push(place(new T.BoxGeometry(2.0, 0.1, 0.15), { y: 0.52, z }));
  }
  const backRows = lod === "low" ? 1 : 2;
  for (let i = 0; i < backRows; i++) {
    seat.push(place(new T.BoxGeometry(2.0, 0.15, 0.08), { y: 0.78 + i * 0.25, z: -0.3, rx: -0.08 }));
  }
  const iron = [];
  for (const sx of [-0.8, 0.8]) {
    iron.push(place(new T.BoxGeometry(0.12, 0.5, 0.56), { x: sx, y: 0.27 }));
    iron.push(place(new T.BoxGeometry(0.1, 0.95, 0.08), { x: sx, y: 0.48, z: -0.31 }));
    if (lod === "high") {
      iron.push(place(new T.BoxGeometry(0.08, 0.08, 0.72), { x: sx, y: 0.72, z: 0.01 }));
      iron.push(place(new T.BoxGeometry(1.54, 0.06, 0.06), { y: 0.18, z: 0.24 }));
    }
  }
  if (lod === "high") for (const x of [-0.66, 0.66]) seat.push(place(new T.BoxGeometry(0.1, 0.08, 0.6), { x, y: 0.58 }));
  return [
    { material: "timber", geoms: seat },
    { material: "iron", geoms: iron },
  ];
}

function buildPavilion(lod) {
  const stone = [];
  const timber = [];
  const roof = [];
  stone.push(place(new T.BoxGeometry(5.9, 0.22, 4.3), { y: 0.11 }));
  if (lod !== "low") {
    for (const [x, z] of [[-2.95, -2.15], [2.95, -2.15], [-2.95, 2.15], [2.95, 2.15]]) stone.push(place(new T.BoxGeometry(0.55, 0.24, 0.55), { x, y: 0.12, z }));
  }
  const postGeo = (h) => new T.CylinderGeometry(0.16, 0.2, h, lod === "high" ? 8 : 6, 1);
  const posts = [[-2.35, -1.6], [2.35, -1.6], [-2.35, 1.6], [2.35, 1.6]];
  for (const [x, z] of posts) {
    timber.push(place(postGeo(3.0), { x, y: 1.72, z }));
    if (lod === "high") timber.push(place(new T.BoxGeometry(0.42, 0.16, 0.42), { x, y: 0.3, z }));
  }
  for (const z of [-1.6, 1.6]) timber.push(place(new T.BoxGeometry(5.4, 0.22, 0.22), { y: 3.25, z }));
  for (const x of [-2.35, 2.35]) timber.push(place(new T.BoxGeometry(0.22, 0.22, 4.1), { x, y: 3.25 }));
  // Gable roof: two sloped slabs and the ridge.
  const slope = 0.62;
  const roofLen = 6.2;
  const halfSpan = 2.55;
  for (const s of [-1, 1]) {
    const r = new T.BoxGeometry(roofLen, 0.16, halfSpan * 1.12);
    place(r, { rx: s * slope, y: 4.08, z: s * halfSpan * 0.5 });
    roof.push(r);
  }
  roof.push(place(new T.BoxGeometry(roofLen + 0.12, 0.18, 0.28), { y: 4.68 }));
  if (lod !== "low") {
    for (const x of [-2.2, -1.1, 0, 1.1, 2.2]) {
      for (const s of [-1, 1]) {
        const rafter = new T.BoxGeometry(0.1, 0.12, 2.5);
        place(rafter, { rx: s * slope, x, y: 3.94, z: s * 1.3 });
        timber.push(rafter);
      }
    }
  }
  if (lod === "high") {
    // Braces, a simple rail along the back and two little roof finials.
    for (const [x, z] of posts) {
      const bx = x > 0 ? -1 : 1;
      const brace = new T.BoxGeometry(0.1, 0.1, 1.05);
      place(brace, { rx: -0.8, ry: bx > 0 ? 0 : Math.PI, x: x - bx * 0.38, y: 2.78, z });
      timber.push(brace);
    }
    for (const x of [-1.8, -0.9, 0, 0.9, 1.8]) timber.push(place(new T.BoxGeometry(0.1, 0.72, 0.1), { x, y: 0.8, z: -1.68 }));
    const rail = place(new T.BoxGeometry(3.8, 0.1, 0.12), { y: 1.13, z: -1.68 });
    timber.push(rail);
    for (const s of [-1, 1]) roof.push(place(new T.ConeGeometry(0.18, 0.6, 5), { x: s * (roofLen / 2), y: 4.86 }));
  }
  if (lod !== "low") {
    // Side benches under the roof.
    for (const s of [-1, 1]) timber.push(place(new T.BoxGeometry(2.4, 0.14, 0.45), { x: s * 1.1, y: 0.68, z: 1.25 }));
  }
  return [
    { material: "timber", geoms: timber },
    { material: "roof", geoms: roof },
    { material: "stone", geoms: stone },
  ];
}

function buildLantern(lod) {
  const iron = [];
  const timber = [];
  const glow = [];
  const sides = lod === "high" ? 8 : lod === "medium" ? 6 : 4;
  timber.push(place(new T.CylinderGeometry(0.11, 0.16, 2.0, sides, 1), { y: 1.0 }));
  iron.push(place(new T.CylinderGeometry(0.24, 0.28, 0.18, sides, 1), { y: 0.09 }));
  iron.push(place(new T.BoxGeometry(0.46, 0.08, 0.46), { y: 2.12 }));
  for (const [x, z] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) {
    iron.push(place(new T.BoxGeometry(0.055, 0.44, 0.055), { x, y: 2.38, z }));
  }
  glow.push(place(new T.BoxGeometry(0.32, 0.38, 0.32), { y: 2.38 }));
  iron.push(place(new T.ConeGeometry(0.38, 0.26, sides), { y: 2.74 }));
  if (lod === "high") {
    iron.push(place(new T.CylinderGeometry(0.2, 0.2, 0.06, 6), { y: 0.82 }));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      iron.push(place(new T.BoxGeometry(0.04, 0.3, 0.04), { x: Math.cos(a) * 0.25, y: 1.85, z: Math.sin(a) * 0.25, rz: Math.cos(a) * 0.7, rx: -Math.sin(a) * 0.7 }));
    }
  }
  return [
    { material: "timber", geoms: timber },
    { material: "iron", geoms: iron },
    { material: "glow", geoms: glow },
  ];
}

function buildChair(lod) {
  const timber = [];
  const fabric = [];
  const legSides = lod === "high" ? 8 : lod === "medium" ? 6 : 4;
  for (const x of [-0.25, 0.25]) for (const z of [-0.22, 0.22]) {
    timber.push(place(new T.CylinderGeometry(0.032, 0.04, 0.43, legSides), { x, y: 0.215, z }));
  }
  timber.push(place(new T.BoxGeometry(0.6, 0.1, 0.56), { y: 0.48 }));
  fabric.push(place(new T.BoxGeometry(0.52, 0.1, 0.48), { y: 0.57 }));
  const back = place(new T.BoxGeometry(0.58, lod === "low" ? 0.42 : 0.5, 0.08), { y: 0.76, z: -0.27, rx: -0.12 });
  if (lod === "low") timber.push(back);
  else fabric.push(back);
  if (lod !== "low") {
    for (const s of [-1, 1]) timber.push(place(new T.BoxGeometry(0.06, 0.06, 0.5), { x: s * 0.28, y: 0.66, z: 0.01 }));
    for (const x of [-0.25, 0.25]) timber.push(place(new T.BoxGeometry(0.05, 0.4, 0.05), { x, y: 0.64, z: -0.3, rx: -0.12 }));
    for (const x of [-0.23, 0.23]) timber.push(place(new T.BoxGeometry(0.06, 0.06, 0.42), { x, y: 0.18, z: 0 }));
  }
  if (lod === "high") {
    for (const z of [-0.2, 0.2]) timber.push(place(new T.BoxGeometry(0.46, 0.05, 0.05), { y: 0.22, z }));
    for (const x of [-0.18, 0, 0.18]) fabric.push(place(new T.BoxGeometry(0.1, 0.06, 0.04), { x, y: 0.83, z: -0.315, rx: -0.12 }));
  }
  return [
    { material: "timber", geoms: timber },
    { material: "fabric", geoms: fabric },
  ];
}

function buildCrate(lod) {
  const timber = [];
  const sleeves = [];
  const slats = lod === "low" ? 1 : lod === "medium" ? 2 : 3;
  timber.push(place(new T.BoxGeometry(0.94, 0.08, 0.62), { y: 0.04 }));
  for (const s of [-1, 1]) {
    for (let i = 0; i < slats; i++) {
      const y = 0.16 + i * (0.42 / slats) + (lod === "low" ? 0.06 : 0);
      const h = lod === "low" ? 0.4 : 0.42 / slats - 0.025;
      timber.push(place(new T.BoxGeometry(0.94, h, 0.055), { y, z: s * 0.29 }));
    }
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < (lod === "low" ? 1 : 2); i++) {
      timber.push(place(new T.BoxGeometry(0.055, 0.42, 0.62), { x: s * 0.45, y: 0.34, z: 0 }));
    }
  }
  if (lod !== "low") {
    for (const x of [-0.31, 0.31]) timber.push(place(new T.BoxGeometry(0.075, 0.52, 0.66), { x, y: 0.28 }));
    for (const s of [-1, 1]) timber.push(place(new T.BoxGeometry(0.94, 0.07, 0.06), { y: 0.58, z: s * 0.29 }));
  }
  if (lod === "high") {
    for (const x of [-0.33, 0.33]) timber.push(place(new T.BoxGeometry(0.06, 0.05, 0.58), { x, y: 0.1 }));
  }
  const records = lod === "low" ? 2 : lod === "medium" ? 4 : 6;
  for (let i = 0; i < records; i++) {
    const x = -0.3 + i * (0.6 / Math.max(1, records - 1));
    sleeves.push(place(new T.BoxGeometry(0.42, 0.46, 0.035), { x, y: 0.4, z: -0.02 + (i % 2) * 0.04, rz: (i - (records - 1) / 2) * 0.08 }));
  }
  return [
    { material: "timber", geoms: timber },
    { material: "sleeves", geoms: sleeves },
  ];
}

function buildTheatreSeat(lod) {
  const timber = [];
  const velvet = [];
  const brass = [];
  const legSides = lod === "high" ? 8 : lod === "medium" ? 6 : 4;
  timber.push(place(new T.BoxGeometry(0.78, 0.12, 0.72), { y: 0.22 }));
  for (const x of [-0.32, 0.32]) for (const z of [-0.28, 0.28]) {
    timber.push(place(new T.CylinderGeometry(0.035, 0.045, 0.24, legSides), { x, y: 0.12, z }));
  }
  timber.push(place(new T.BoxGeometry(0.84, lod === "low" ? 0.56 : 0.68, 0.12), { y: 0.72, z: -0.34, rx: -0.08 }));
  velvet.push(place(new T.BoxGeometry(0.7, 0.12, 0.64), { y: 0.53, z: 0.02 }));
  velvet.push(place(new T.BoxGeometry(0.66, lod === "low" ? 0.36 : 0.46, 0.08), { y: 0.74, z: -0.27, rx: -0.08 }));
  for (const x of [-0.4, 0.4]) brass.push(place(new T.BoxGeometry(0.08, 0.08, 0.7), { x, y: 0.64, z: 0.02 }));
  if (lod !== "low") {
    for (const x of [-0.34, 0.34]) brass.push(place(new T.BoxGeometry(0.06, 0.42, 0.06), { x, y: 0.7, z: -0.41 }));
    brass.push(place(new T.BoxGeometry(0.86, 0.07, 0.15), { y: 1.09, z: -0.34 }));
    for (const z of [-0.22, 0.22]) timber.push(place(new T.BoxGeometry(0.66, 0.06, 0.06), { y: 0.16, z }));
  }
  if (lod === "high") {
    for (const x of [-0.24, -0.12, 0, 0.12, 0.24]) {
      velvet.push(place(new T.BoxGeometry(0.08, 0.06, 0.04), { x, y: 0.84, z: -0.33, rx: -0.08 }));
    }
    for (const x of [-0.4, 0.4]) brass.push(place(new T.CylinderGeometry(0.055, 0.055, 0.1, 8), { x, y: 0.69, z: 0.38 }));
  }
  return [
    { material: "timber", geoms: timber },
    { material: "velvet", geoms: velvet },
    { material: "brass", geoms: brass },
  ];
}

function buildArcadeCabinet(lod) {
  const cabinet = [];
  const trim = [];
  const screen = [];
  const marquee = [];
  // Lower pedestal body and angled upright back.
  cabinet.push(place(new T.BoxGeometry(0.76, 0.88, 0.68), { y: 0.44, z: -0.02 }));
  cabinet.push(place(new T.BoxGeometry(0.74, 0.98, 0.52), { y: 1.36, z: -0.1 }));
  // Side wing cheeks & front neon T-molding.
  for (const s of [-1, 1]) {
    cabinet.push(place(new T.BoxGeometry(0.06, 1.88, 0.72), { x: s * 0.39, y: 0.94, z: -0.02 }));
    trim.push(place(new T.BoxGeometry(0.035, 1.86, 0.05), { x: s * 0.41, y: 0.94, z: 0.34 }));
    if (lod !== "low") {
      trim.push(place(new T.BoxGeometry(0.035, 0.05, 0.74), { x: s * 0.41, y: 1.88, z: -0.02 }));
    }
  }
  // Control deck.
  cabinet.push(place(new T.BoxGeometry(0.76, 0.12, 0.36), { y: 0.93, z: 0.25, rx: 0.12 }));
  trim.push(place(new T.BoxGeometry(0.78, 0.04, 0.05), { y: 0.91, z: 0.43 }));
  // Recessed CRT screen & glowing marquee header.
  screen.push(place(new T.BoxGeometry(0.62, 0.5, 0.05), { y: 1.34, z: 0.18, rx: -0.22 }));
  cabinet.push(place(new T.BoxGeometry(0.78, 0.24, 0.34), { y: 1.78, z: 0.14 }));
  marquee.push(place(new T.BoxGeometry(0.68, 0.19, 0.045), { y: 1.77, z: 0.31, rx: 0.12 }));
  if (lod !== "low") {
    // Joysticks and glowing arcade buttons (crisp low-poly prisms).
    for (const x of [-0.18, 0.18]) {
      trim.push(place(new T.BoxGeometry(0.026, 0.09, 0.026), { x, y: 1.03, z: 0.26 }));
      marquee.push(place(new T.BoxGeometry(0.055, 0.055, 0.055), { x, y: 1.09, z: 0.26, ry: Math.PI / 4 }));
    }
    for (const [bx, bz] of [[-0.04, 0.25], [0.03, 0.28], [0.27, 0.27]]) {
      screen.push(place(new T.BoxGeometry(0.044, 0.026, 0.044), { x: bx, y: 0.995, z: bz }));
    }
    trim.push(place(new T.BoxGeometry(0.32, 0.36, 0.04), { y: 0.48, z: 0.33 }));
    marquee.push(place(new T.BoxGeometry(0.06, 0.08, 0.05), { x: -0.07, y: 0.52, z: 0.34 }));
    marquee.push(place(new T.BoxGeometry(0.06, 0.08, 0.05), { x: 0.07, y: 0.52, z: 0.34 }));
  }
  if (lod === "high") {
    for (let i = 0; i < 3; i++) {
      trim.push(place(new T.BoxGeometry(0.56, 0.018, 0.02), { y: 1.63 + i * 0.03, z: 0.23 }));
    }
    screen.push(place(new T.BoxGeometry(0.66, 0.05, 0.03), { y: 0.08, z: 0.33 }));
    for (const s of [-1, 1]) {
      trim.push(place(new T.BoxGeometry(0.035, 0.88, 0.05), { x: s * 0.41, y: 1.44, z: -0.37 }));
    }
  }
  return [
    { material: "cabinet", geoms: cabinet },
    { material: "trim", geoms: trim },
    { material: "screen", geoms: screen },
    { material: "marquee", geoms: marquee },
  ];
}

function buildPinballTable(lod) {
  const body = [];
  const chrome = [];
  const playfield = [];
  const backglass = [];
  const legSides = lod === "high" ? 6 : 4;
  // Four tapered chrome legs (back slightly taller for sloped playfield).
  for (const [x, z, h] of [[-0.35, 0.56, 0.78], [0.35, 0.56, 0.78], [-0.35, -0.54, 0.88], [0.35, -0.54, 0.88]]) {
    chrome.push(place(new T.CylinderGeometry(0.032, 0.022, h, legSides), { x, y: h / 2, z }));
  }
  // Main sloped cabinet box & playfield deck.
  body.push(place(new T.BoxGeometry(0.76, 0.32, 1.32), { y: 0.94, z: 0.02, rx: 0.085 }));
  playfield.push(place(new T.BoxGeometry(0.68, 0.05, 1.2), { y: 1.11, z: 0.02, rx: 0.085 }));
  // Tall retro-futuristic backbox and glowing backglass.
  body.push(place(new T.BoxGeometry(0.82, 0.76, 0.26), { y: 1.44, z: -0.58 }));
  backglass.push(place(new T.BoxGeometry(0.72, 0.62, 0.04), { y: 1.46, z: -0.44 }));
  // Chrome side rails and front lockdown bar.
  for (const s of [-1, 1]) {
    chrome.push(place(new T.BoxGeometry(0.045, 0.055, 1.34), { x: s * 0.38, y: 1.12, z: 0.02, rx: 0.085 }));
  }
  chrome.push(place(new T.BoxGeometry(0.8, 0.07, 0.09), { y: 1.06, z: 0.68 }));
  if (lod !== "low") {
    // Plunger, flipper buttons, and pop-bumper caps.
    chrome.push(place(new T.BoxGeometry(0.042, 0.042, 0.14), { x: 0.24, y: 0.96, z: 0.73 }));
    backglass.push(place(new T.BoxGeometry(0.06, 0.06, 0.06), { x: 0.24, y: 0.96, z: 0.81 }));
    for (const s of [-1, 1]) {
      backglass.push(place(new T.BoxGeometry(0.04, 0.045, 0.045), { x: s * 0.4, y: 0.97, z: 0.52 }));
    }
    for (const [bx, bz] of [[-0.14, -0.18], [0.14, -0.18], [0, -0.02]]) {
      backglass.push(place(new T.CylinderGeometry(0.075, 0.085, 0.06, legSides), { x: bx, y: 1.16 - bz * 0.085, z: bz }));
    }
    chrome.push(place(new T.BoxGeometry(0.86, 0.05, 0.3), { y: 1.84, z: -0.58 }));
  }
  if (lod === "high") {
    for (const s of [-1, 1]) {
      chrome.push(place(new T.BoxGeometry(0.16, 0.03, 0.035), { x: s * 0.11, y: 1.11, z: 0.4, ry: s * 0.38 }));
      playfield.push(place(new T.BoxGeometry(0.025, 0.06, 1.12), { x: s * 0.4, y: 0.93, z: 0.02, rx: 0.085 }));
    }
    playfield.push(place(new T.BoxGeometry(0.54, 0.1, 0.05), { y: 1.24, z: -0.43 }));
  }
  return [
    { material: "body", geoms: body },
    { material: "chrome", geoms: chrome },
    { material: "playfield", geoms: playfield },
    { material: "backglass", geoms: backglass },
  ];
}

function buildArcadeStool(lod) {
  const chrome = [];
  const cushion = [];
  const neon = [];
  const sides = lod === "high" ? 10 : lod === "medium" ? 7 : 5;
  // Weighted pedestal base and center shaft.
  chrome.push(place(new T.CylinderGeometry(0.22, 0.26, 0.05, sides), { y: 0.025 }));
  chrome.push(place(new T.CylinderGeometry(0.042, 0.055, 0.54, sides), { y: 0.3 }));
  // Footrest ring.
  chrome.push(place(new T.CylinderGeometry(0.2, 0.2, 0.028, sides, 1, true), { y: 0.22 }));
  // Padded circular cushion and glowing neon collar.
  neon.push(place(new T.CylinderGeometry(0.245, 0.245, 0.036, sides), { y: 0.56 }));
  cushion.push(place(new T.CylinderGeometry(0.23, 0.24, 0.11, sides), { y: 0.63 }));
  // Curved low backrest.
  cushion.push(place(new T.BoxGeometry(0.34, 0.16, 0.07), { y: 0.8, z: -0.22, rx: -0.1 }));
  if (lod !== "low") {
    for (const s of [-1, 1]) {
      chrome.push(place(new T.BoxGeometry(0.03, 0.22, 0.03), { x: s * 0.11, y: 0.72, z: -0.21 }));
      chrome.push(place(new T.BoxGeometry(0.38, 0.022, 0.022), { y: 0.22, ry: s > 0 ? 0 : Math.PI / 2 }));
    }
  }
  if (lod === "high") {
    neon.push(place(new T.BoxGeometry(0.36, 0.024, 0.03), { y: 0.88, z: -0.23 }));
    chrome.push(place(new T.CylinderGeometry(0.11, 0.13, 0.04, sides), { y: 0.06 }));
  }
  return [
    { material: "chrome", geoms: chrome },
    { material: "cushion", geoms: cushion },
    { material: "neon", geoms: neon },
  ];
}

const BUILDERS = {
  rock: buildRock,
  tree: buildTree,
  bench: buildBench,
  pavilion: buildPavilion,
  lantern: buildLantern,
  chair: buildChair,
  crate: buildCrate,
  theatre_seat: buildTheatreSeat,
  arcade_cabinet: buildArcadeCabinet,
  pinball_table: buildPinballTable,
  arcade_stool: buildArcadeStool,
};

// Material recipes per asset (all original, flat PBR factors + tiny PNG variation).
const MATERIALS = {
  rock: {
    stone: { color: 0x7b827a, metallic: 0.02, roughness: 0.88, pattern: "stone" },
    moss: { color: 0x587045, metallic: 0, roughness: 0.96, pattern: "leaf" },
  },
  tree: {
    bark: { color: 0x6a4b33, metallic: 0, roughness: 0.92, pattern: "bark" },
    leaf: { color: 0x4e7b44, metallic: 0, roughness: 0.86, pattern: "leaf", doubleSided: true },
  },
  bench: {
    timber: { color: 0x8b6846, metallic: 0, roughness: 0.74, pattern: "wood" },
    iron: { color: 0x374144, metallic: 0.62, roughness: 0.42, pattern: "stone" },
  },
  pavilion: {
    timber: { color: 0x8b6846, metallic: 0, roughness: 0.74, pattern: "wood" },
    roof: { color: 0x3f5a4e, metallic: 0.02, roughness: 0.8, pattern: "roof" },
    stone: { color: 0x7e827a, metallic: 0.02, roughness: 0.9, pattern: "stone" },
  },
  lantern: {
    timber: { color: 0x4f3a28, metallic: 0, roughness: 0.86, pattern: "bark" },
    iron: { color: 0x2f383b, metallic: 0.58, roughness: 0.45, pattern: "stone" },
    glow: { color: 0xffcf7a, metallic: 0, roughness: 0.3, pattern: "glow", emissive: 0xffb347 },
  },
  chair: {
    timber: { color: 0x6b4a30, metallic: 0, roughness: 0.78, pattern: "wood" },
    fabric: { color: 0x7a332d, metallic: 0, roughness: 0.94, pattern: "stone" },
  },
  crate: {
    timber: { color: 0x8b6846, metallic: 0, roughness: 0.82, pattern: "wood" },
    sleeves: { color: 0xd9c8a4, metallic: 0, roughness: 0.9, pattern: "roof" },
  },
  theatre_seat: {
    timber: { color: 0x4a2d23, metallic: 0.04, roughness: 0.72, pattern: "wood" },
    velvet: { color: 0x8f2f2e, metallic: 0, roughness: 0.94, pattern: "stone" },
    brass: { color: 0xc08a35, metallic: 0.62, roughness: 0.34, pattern: "stone" },
  },
  arcade_cabinet: {
    cabinet: { color: 0x1b2242, metallic: 0.15, roughness: 0.45, pattern: "stone" },
    trim: { color: 0xd85aa0, metallic: 0.55, roughness: 0.32, pattern: "roof" },
    screen: { color: 0x38e8ff, metallic: 0.1, roughness: 0.18, pattern: "glow", emissive: 0x1ac8e8 },
    marquee: { color: 0xffc766, metallic: 0, roughness: 0.26, pattern: "glow", emissive: 0xff9a3c },
  },
  pinball_table: {
    body: { color: 0x241d4a, metallic: 0.18, roughness: 0.42, pattern: "stone" },
    chrome: { color: 0xcbd6e2, metallic: 0.82, roughness: 0.22, pattern: "stone" },
    playfield: { color: 0x2ee6d6, metallic: 0.08, roughness: 0.2, pattern: "glow", emissive: 0x18b4c8 },
    backglass: { color: 0xff5cb8, metallic: 0, roughness: 0.25, pattern: "glow", emissive: 0xe03a96 },
  },
  arcade_stool: {
    chrome: { color: 0xc8d4e0, metallic: 0.82, roughness: 0.24, pattern: "stone" },
    cushion: { color: 0xb83878, metallic: 0.04, roughness: 0.55, pattern: "stone" },
    neon: { color: 0x38e8ff, metallic: 0.1, roughness: 0.25, pattern: "glow", emissive: 0x1ac8e8 },
  },
};

// ---------- GLB packing ----------

function packPrimitives(parts, materialIndex, materialList, recipes, textures, images, buffer, bufferViews, accessors) {
  const addView = (bytes, target) => {
    while (buffer.length % 4) buffer.push(0);
    const byteOffset = buffer.length;
    buffer.push(...bytes);
    const view = { buffer: 0, byteOffset, byteLength: bytes.length };
    if (target) view.target = target;
    bufferViews.push(view);
    return bufferViews.length - 1;
  };
  const addAccessor = (array, componentType, type, count, itemSize, minmax = false) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    const view = addView(bytes, 34962);
    const acc = { bufferView: view, componentType, count, type };
    if (minmax) {
      const min = Array(itemSize).fill(Infinity);
      const max = Array(itemSize).fill(-Infinity);
      for (let i = 0; i < count; i++) for (let k = 0; k < itemSize; k++) {
        const v = array[i * itemSize + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
      acc.min = min;
      acc.max = max;
    }
    accessors.push(acc);
    return accessors.length - 1;
  };
  const primitives = [];
  let triangles = 0;
  let vertices = 0;
  let geometryBytes = 0;
  let nextTexture = images.length;
  for (const part of parts) {
    const positions = [];
    const normals = [];
    const uvs = [];
    for (const raw of part.geoms) {
      const g = ensureAttrs(raw);
      const p = g.attributes.position;
      const n = g.attributes.normal;
      const uv = g.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        positions.push(p.getX(i), p.getY(i), p.getZ(i));
        normals.push(n.getX(i), n.getY(i), n.getZ(i));
        uvs.push(uv.getX(i), uv.getY(i));
      }
      raw.dispose?.();
    }
    const pos = new Float32Array(positions);
    const nor = new Float32Array(normals);
    const tex = new Float32Array(uvs);
    const vertexCount = pos.length / 3;
    triangles += vertexCount / 3;
    vertices += vertexCount;
    geometryBytes += estimateGeometryBytes({ positions: pos.length, normals: nor.length, uvs: tex.length, indices: 0 });
    const attributes = {
      POSITION: addAccessor(pos, 5126, "VEC3", vertexCount, 3, true),
      NORMAL: addAccessor(nor, 5126, "VEC3", vertexCount, 3),
      TEXCOORD_0: addAccessor(tex, 5126, "VEC2", vertexCount, 2),
    };
    let matIndex = materialIndex[part.material];
    if (matIndex === undefined) {
      const recipe = recipes[part.material];
      if (!recipe) throw new Error(`Missing material recipe: ${part.material}`);
      const png = makePng(nextTexture + 1, recipe.pattern);
      const imageView = addView(png, 0);
      images.push({ bufferView: imageView, mimeType: "image/png", name: `${part.material}-texture` });
      textures.push({ source: nextTexture, sampler: 0 });
      const material = {
        name: part.material,
        pbrMetallicRoughness: {
          baseColorFactor: [...rgb(recipe.color), 1],
          metallicFactor: recipe.metallic,
          roughnessFactor: recipe.roughness,
          baseColorTexture: { index: nextTexture },
        },
      };
      if (recipe.doubleSided) material.doubleSided = true;
      if (recipe.emissive) material.emissiveFactor = rgb(recipe.emissive);
      matIndex = materialIndex[part.material] = materialList.materials.length;
      materialList.materials.push(material);
      nextTexture++;
    }
    primitives.push({ attributes, material: matIndex, mode: 4 });
  }
  return { primitives, triangles, vertices, geometryBytes };
}

function buildGLB(spec, lod) {
  const parts = BUILDERS[spec.builder](lod);
  const recipes = MATERIALS[spec.builder];
  const materialIndex = {};
  const materialList = { materials: [] };
  const textures = [];
  const images = [];
  const buffer = [];
  const bufferViews = [];
  const accessors = [];
  const built = packPrimitives(parts, materialIndex, materialList, recipes, textures, images, buffer, bufferViews, accessors);
  while (buffer.length % 4) buffer.push(0);
  const bin = Buffer.from(buffer);
  const json = {
    asset: { version: "2.0", generator: "Rivet Asset Foundry builder 1.0", copyright: `${spec.license} ${spec.author}` },
    scene: 0,
    scenes: [{ name: spec.id, nodes: [0] }],
    nodes: [{ name: spec.id, mesh: 0 }],
    meshes: [{ name: spec.id, primitives: built.primitives }],
    materials: materialList.materials,
    textures,
    images,
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
  };
  const jsonBytes = Buffer.from(JSON.stringify(json), "utf8");
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonBytes, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const binChunk = Buffer.concat([bin, Buffer.alloc(binPad, 0)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  const glb = Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
  const textureBytes = images.length * estimateTextureBytes(TEXTURE_SIZE, TEXTURE_SIZE);
  return {
    glb,
    triangles: Math.round(built.triangles),
    vertices: built.vertices,
    materials: materialList.materials.length,
    textures: textures.length,
    geometryBytes: built.geometryBytes,
    textureBytes,
    gpuBytes: built.geometryBytes + textureBytes,
  };
}

mkdirSync(OUT, { recursive: true });
const manifest = {
  schemaVersion: ASSET_SCHEMA_VERSION,
  name: "Rivet Asset Foundry",
  version: "1.0.0",
  generatedAt: "2026-12-29",
  license: "CC0-1.0",
  source: "Rivet original assets, generated offline by scripts/build-foundry-assets.mjs",
  generator: "scripts/build-foundry-assets.mjs",
  lods: LODS,
  assets: {},
};
for (const id of FOUNDRY_ASSET_IDS) {
  const spec = FOUNDRY_ASSETS[id];
  const entry = {
    name: spec.name,
    license: spec.license,
    licenseUrl: spec.licenseUrl,
    author: spec.author,
    source: spec.source,
    retrievedAt: spec.retrievedAt,
    version: spec.version,
    collider: spec.collider,
    lods: {},
  };
  for (const lod of LODS) {
    const built = buildGLB(spec, lod);
    const file = `${id}_${lod}.glb`;
    writeFileSync(join(OUT, file), built.glb);
    entry.lods[lod] = {
      url: file,
      hash: createHash("sha256").update(built.glb).digest("hex"),
      bytes: built.glb.length,
      triangles: built.triangles,
      vertices: built.vertices,
      materials: built.materials,
      textures: built.textures,
      estimate: {
        geometryBytes: built.geometryBytes,
        textureBytes: built.textureBytes,
        gpuBytes: built.gpuBytes,
      },
    };
  }
  manifest.assets[id] = entry;
}
writeFileSync(join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
const totalBytes = Object.values(manifest.assets).flatMap((a) => Object.values(a.lods)).reduce((s, l) => s + l.bytes, 0);
console.log(`Wrote ${FOUNDRY_ASSET_IDS.length} assets x ${LODS.length} LODs to assets/foundry (${(totalBytes / 1024).toFixed(1)} KB)`);
for (const id of FOUNDRY_ASSET_IDS) {
  const lods = manifest.assets[id].lods;
  console.log(`  ${id.padEnd(17)} low ${String(lods.low.triangles).padStart(4)} tris / ${String(lods.low.bytes).padStart(5)} B  medium ${String(lods.medium.triangles).padStart(4)} / ${String(lods.medium.bytes).padStart(5)}  high ${String(lods.high.triangles).padStart(4)} / ${String(lods.high.bytes).padStart(5)}`);
}
