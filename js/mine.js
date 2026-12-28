// filename: js/mine.js
// Draws the Diggings described in mine-core.js. Rock, stall and lamps are baked
// into the cavern's own mesh through mineDecor(); this file adds only what
// changes: ore, cracks, loot, seals and the show when one goes up.

import * as T from "../vendor/three.js";
import { cavernFloor, toLocal } from "./cavern-core.js";
import { BLAST_RADIUS, MATERIALS, MINE_SIGN, SEALS, STALL, VEINS, dropPlace, sealStatus, veinStatus } from "./mine-core.js";

// [x, z, height, colour, strength], as in cavern.js. Under 2 m high means a glow with no post.
export const MINE_LAMPS = Object.freeze([
  [19, 9.2, 2.5, "#ffb35c", 11], [21.9, -1.2, 2.5, "#ffb35c", 11], [9, 0.3, 1.8, "#ffb35c", 4],
  [32.8, 0.7, 1.4, "#ffb35c", 3], [43, 1.4, 2.4, "#ffd071", 8], [38, -3.6, 1, "#ff9a5c", 5],
  [24, 17, 1.4, "#a68bff", 3], [23.6, 27, 1, "#a68bff", 11], [31, 27.6, 1, "#7f9cff", 10], [27, 21.4, 1, "#cfa0ff", 5],
]);
const CENTRE = { x: 20, z: 4 };
const DEBRIS = 40;

const hash = (x, y = 0) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Everything that never moves. `kit` comes from CavernView. */
export function mineDecor({ add, box, solid }) {
  VEINS.forEach((v, i) => {
    const y = cavernFloor(v.x, v.z);
    add(new T.IcosahedronGeometry(0.95, 1).scale(1, 1.05, 0.9).rotateY(v.yaw + i).translate(v.x, y + 0.85, v.z), "#6d6a74");
    for (const s of [-1, 1]) {
      const a = v.yaw + s * 1.25;
      add(new T.IcosahedronGeometry(0.42, 0).rotateY(i * s).translate(v.x + Math.sin(a) * 0.95, y + 0.25, v.z + Math.cos(a) * 0.95), "#7a7680");
    }
    solid(v.x, v.z, 1.2, 1.2, 1.7);
  });
  // The supply stall: a counter, a striped awning and a crate that says it all.
  const { x, z, yaw } = STALL;
  const y = cavernFloor(x, z);
  const at = (g, dx, dy, dz) => g.translate(dx, dy, dz).rotateY(yaw).translate(x, y, z);
  add(at(new T.BoxGeometry(2.2, 0.95, 0.7), 0, 0.47, 0), "#8a5a34");
  add(at(new T.BoxGeometry(2.4, 0.1, 0.9), 0, 1, 0), "#a9713f");
  for (const s of [-1.05, 1.05]) add(at(new T.BoxGeometry(0.1, 2.5, 0.1), s, 1.25, -0.25), "#5b3d28");
  for (let i = 0; i < 6; i++) add(at(new T.BoxGeometry(0.4, 0.07, 1.3).rotateX(0.22), -1 + i * 0.4, 2.5, 0.1), i % 2 ? "#f0e4c4" : "#c23f18", 0.55);
  for (let i = 0; i < 5; i++) add(at(new T.CylinderGeometry(0.06, 0.06, 0.42, 8), 0.45 + (i % 3) * 0.14, 1.26, i > 2 ? 0.13 : 0), "#d8402a", 0.7);
  add(at(new T.IcosahedronGeometry(0.16, 0), -0.6, 1.2, 0), "#ffc64a", 0.8);
  add(at(new T.IcosahedronGeometry(0.13, 0), -0.28, 1.17, 0.1), "#d9713a", 0.8);
  solid(x, z, 1.9, 1.9, 1.05);
  // Rubble either side of each seal stays put after it opens.
  for (const s of SEALS)
    for (const side of [-1, 1])
      for (let i = 0; i < 3; i++) {
        const off = side * (1.25 + 0.2 * i);
        const along = (i - 1) * 0.55;
        const px = s.x - s.dz * off + s.dx * along;
        const pz = s.z + s.dx * off + s.dz * along;
        add(new T.IcosahedronGeometry(0.34 + 0.12 * hash(i, side), 0).rotateY(i).translate(px, cavernFloor(px, pz) + 0.15, pz), "#7d7780");
      }
  // Timber sets where the branch leaves the landing.
  for (const px of [6.2, 10.4]) {
    const pz = -1 + ((px - 4) / 9.5) * 3;
    for (const s of [-1.45, 1.45]) box(px, cavernFloor(px, pz + s), pz + s, 0.22, 2.75, 0.22, "#6b4a30");
    box(px, cavernFloor(px, pz) + 2.75, pz, 0.26, 0.24, 3.3, "#7a5638");
  }
}

/** Flat-shaded, self-lit geometry with its colour baked in. */
function paint(list, geometry, color) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute("uv");
  g.computeVertexNormals();
  const n = g.attributes.normal;
  const c = new T.Color(color);
  const col = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) {
    const k = 0.62 + 0.28 * n.getY(i) + 0.22 * n.getZ(i);
    col.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  g.deleteAttribute("normal");
  g.setAttribute("color", new T.BufferAttribute(col, 3));
  list.push(g);
}
function merged(list, material) {
  const mesh = new T.Mesh(T.mergeGeometries(list), material);
  list.forEach((g) => g.dispose());
  return mesh;
}

/** Zigzag cracks over a lump of rock facing +z, in the order they appear. */
function crackGeometry(seed) {
  const list = [];
  const m = new T.Matrix4();
  const up = new T.Vector3(0, 1, 0);
  for (let step = 0; step < 4; step++)
    for (let arm = 0; arm < 4; arm++) {
      const point = (k) => {
        const a = (arm / 4) * Math.PI * 2 + 0.5 + (hash(seed + arm, k) - 0.5) * 0.9;
        const r = k * 0.21;
        return new T.Vector3(Math.cos(a) * r, Math.sin(a) * r, Math.sqrt(Math.max(0, 1.06 - r * r))).multiply(new T.Vector3(1, 1.05, 0.95));
      };
      const from = point(step);
      const to = point(step + 1);
      const g = new T.BoxGeometry(0.055, 0.055, from.distanceTo(to) + 0.03);
      g.applyMatrix4(m.lookAt(from, to, up).setPosition(from.clone().add(to).multiplyScalar(0.5)));
      paint(list, g, "#ffd890");
    }
  return T.mergeGeometries(list);
}

export class MineView {
  /** `onBoom(seal)` runs once when a seal this browser saw lit goes up. */
  constructor(parent, { onBoom = () => {} } = {}) {
    this.onBoom = onBoom;
    this.group = new T.Group();
    parent.add(this.group);
    this.solidMat = new T.MeshBasicMaterial({ vertexColors: true });
    this.lit = new Map(); // seal id -> the opensAt we saw burning
    this.drops = new Map();
    this.#veins();
    this.#seals();
    this.#sign();
    this.#burst();
    this.loot = Object.fromEntries(Object.entries(MATERIALS).map(([id, m]) => {
      const list = [];
      for (const [x, y, z, r] of [[0, 0, 0, 0.2], [0.2, -0.06, 0.05, 0.13], [-0.16, -0.05, 0.12, 0.14]])
        paint(list, id === "crystal" ? new T.OctahedronGeometry(r * 1.25).scale(0.7, 1.5, 0.7).translate(x, y, z) : new T.IcosahedronGeometry(r, 0).translate(x, y, z), m.glow);
      const geometry = T.mergeGeometries(list);
      return [id, { geometry, halo: new T.MeshBasicMaterial({ color: m.glow, transparent: true, opacity: 0.16, blending: T.AdditiveBlending, depthWrite: false }) }];
    }));
    this.haloGeometry = new T.SphereGeometry(0.55, 12, 8);
  }

  #veins() {
    this.veins = VEINS.map((v, i) => {
      const g = new T.Group();
      g.position.set(v.x, cavernFloor(v.x, v.z) + 0.85, v.z);
      g.rotation.y = v.yaw;
      const list = [];
      for (let k = 0; k < 11; k++) {
        const a = hash(i, k) * Math.PI * 2;
        const r = 0.18 + 0.68 * hash(i + 20, k);
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r * 0.95 + 0.05;
        const z = Math.sqrt(Math.max(0.05, 0.98 - r * r)) * 0.88;
        const size = 0.11 + 0.1 * hash(i + 40, k);
        const { color } = MATERIALS[v.material];
        if (v.material === "crystal") paint(list, new T.ConeGeometry(size * 0.75, size * 4.2, 5).rotateX(Math.PI / 2).rotateY(x * 0.9).rotateX(-y * 0.7).translate(x, y, z + size), k % 3 ? color : MATERIALS.crystal.glow);
        else paint(list, new T.IcosahedronGeometry(size, 0).rotateY(k).translate(x, y, z), k % 4 ? color : MATERIALS[v.material].glow);
      }
      const ore = merged(list, this.solidMat);
      const cracks = new T.Mesh(crackGeometry(i + 3), this.solidMat);
      g.add(ore, cracks);
      this.group.add(g);
      return { def: v, g, ore, cracks, total: cracks.geometry.attributes.position.count, shake: 0 };
    });
  }

  #seals() {
    this.seals = SEALS.map((s, i) => {
      const y = cavernFloor(s.x, s.z);
      const g = new T.Group();
      g.position.set(s.x, y, s.z);
      g.rotation.y = Math.atan2(s.dx, s.dz); // +z points inwards
      const rocks = [];
      for (let row = 0; row < 5; row++)
        for (let k = 0; k < 5; k++) {
          const r = 0.5 + 0.18 * hash(row + i * 7, k);
          paint(rocks, new T.IcosahedronGeometry(r, 0).rotateY(row + k * 2).rotateX(k).translate((k - 2) * 0.86 + (row % 2) * 0.3, 0.35 + row * 0.82, 0.25 * hash(k, row + 5)), (row + k) % 2 ? "#6c6672" : "#5c5764");
        }
      // Bright cracks mark it as something you can open.
      for (let k = 0; k < 9; k++) {
        const x = (k - 4) * 0.36;
        paint(rocks, new T.BoxGeometry(0.07, 0.62, 0.07).rotateZ(k % 2 ? 0.75 : -0.6).translate(x, 1.5 + 0.5 * Math.sin(k * 1.9), -0.52), "#ffb35c");
      }
      const wall = merged(rocks, this.solidMat);

      const sticks = [];
      for (const [x, yy] of [[-0.17, 0.17], [0.17, 0.17], [0, 0.46]]) {
        paint(sticks, new T.CylinderGeometry(0.16, 0.16, 1, 12).rotateZ(Math.PI / 2).translate(x * 0, yy, x * 1.05), "#e2452c");
        for (const e of [-0.3, 0.3]) paint(sticks, new T.CylinderGeometry(0.168, 0.168, 0.08, 12).rotateZ(Math.PI / 2).translate(e, yy, x * 1.05), "#ffe2a0");
      }
      paint(sticks, new T.CylinderGeometry(0.02, 0.02, 0.5, 5).rotateZ(-0.9).translate(0.66, 0.66, 0), "#f0e4c4");
      const dynamite = merged(sticks, this.solidMat);
      dynamite.position.set(0, 0.02, -1.15);
      const spark = new T.Mesh(new T.OctahedronGeometry(0.16), new T.MeshBasicMaterial({ color: "#fff3b0" }));
      spark.position.set(0.86, 0.84, 0);
      dynamite.add(spark);

      const ring = new T.Mesh(
        new T.RingGeometry(BLAST_RADIUS - 0.22, BLAST_RADIUS, 48).rotateX(-Math.PI / 2).translate(0, 0.14, 0),
        new T.MeshBasicMaterial({ color: "#ffb35c", transparent: true, opacity: 0.8, side: T.DoubleSide }),
      );
      dynamite.visible = ring.visible = false;
      g.add(wall, dynamite, ring);
      this.group.add(g);
      return { def: s, wall, dynamite, spark, ring };
    });
  }

  #sign() {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 160;
    this.signText = c.getContext("2d");
    this.signMap = new T.CanvasTexture(c);
    this.signMap.colorSpace = T.SRGBColorSpace;
    const board = new T.Mesh(new T.PlaneGeometry(2.3, 0.72), new T.MeshBasicMaterial({ map: this.signMap, side: T.DoubleSide }));
    board.position.set(MINE_SIGN.x, cavernFloor(MINE_SIGN.x, MINE_SIGN.z) + 2.95, MINE_SIGN.z);
    board.rotation.y = -Math.PI / 2 + 0.2;
    this.group.add(board);
    this.signOpen = null;
  }
  #paintSign(open) {
    if (this.signOpen === open) return;
    this.signOpen = open;
    const g = this.signText;
    g.fillStyle = "#5b3d28";
    g.fillRect(0, 0, 512, 160);
    g.strokeStyle = "#ffc64a";
    g.lineWidth = 8;
    g.strokeRect(8, 8, 496, 144);
    g.textAlign = "center";
    g.fillStyle = "#fff0cf";
    g.font = '700 68px "Barlow Condensed", sans-serif';
    g.fillText("THE DIGGINGS", 256, 78);
    g.fillStyle = open ? "#8ff0b0" : "#ffb09a";
    g.font = '700 42px "Barlow Condensed", sans-serif';
    g.fillText(open ? "OPEN · MIND YOUR HEAD" : "CLOSED · NO MINING TODAY", 256, 128);
    this.signMap.needsUpdate = true;
  }

  /** One pool of rock chips, a puff and a flash, shared by every hit and blast. */
  #burst() {
    this.chips = new T.InstancedMesh(new T.IcosahedronGeometry(0.12, 0), new T.MeshBasicMaterial({ color: "#a79c92" }), DEBRIS);
    this.chips.frustumCulled = false;
    this.chips.visible = false;
    this.bits = Array.from({ length: DEBRIS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, floor: 0, size: 0, left: 0 }));
    this.nextBit = 0;
    const soft = (color) => new T.Mesh(new T.SphereGeometry(1, 16, 12), new T.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false }));
    this.puffs = Array.from({ length: 5 }, () => soft("#b8a894"));
    this.flash = soft("#ffd890");
    this.flash.material.blending = T.AdditiveBlending;
    for (const m of [...this.puffs, this.flash]) m.visible = false;
    this.group.add(this.chips, ...this.puffs, this.flash);
    this.puffAge = Infinity;
    this.dummy = new T.Object3D();
  }
  #throw(x, y, z, count, power) {
    const floor = cavernFloor(x, z);
    for (let i = 0; i < count; i++) {
      const b = this.bits[(this.nextBit = (this.nextBit + 1) % DEBRIS)];
      const a = Math.random() * Math.PI * 2;
      const v = power * (0.4 + Math.random());
      Object.assign(b, { x, y, z, vx: Math.cos(a) * v, vy: power * (0.8 + Math.random()), vz: Math.sin(a) * v, floor, size: 0.35 + Math.random() * (power > 3 ? 1.6 : 0.5), left: power > 3 ? 1.9 : 0.6 });
    }
    this.chips.visible = true;
  }

  /** Chips off a vein. */
  hit(veinId, broke) {
    const v = this.veins.find((x) => x.def.id === veinId);
    if (!v) return;
    v.shake = 1;
    this.#throw(v.g.position.x + Math.sin(v.def.yaw) * 0.9, v.g.position.y + 0.1, v.g.position.z + Math.cos(v.def.yaw) * 0.9, broke ? 14 : 5, broke ? 2.6 : 1.7);
  }

  #boom(seal, calm) {
    const { x, z } = seal.def;
    const y = cavernFloor(x, z) + 1.4;
    this.#throw(x, y, z, calm ? 8 : DEBRIS, 3.6);
    this.puffAge = 0;
    this.puffs.forEach((p, i) => p.position.set(x + (hash(i) - 0.5) * 2, y - 0.6 + hash(i, 2) * 1.4, z + (hash(i, 3) - 0.5) * 2));
    this.flash.position.set(x, y, z);
    this.flash.visible = !calm;
    this.onBoom(seal.def);
  }

  /** `now` is the service's clock in ms; `calm` means no flash, less debris, no blinking. */
  update(now, dt, view, pos, calm) {
    const p = toLocal(pos);
    this.group.visible = Math.hypot(p.x - CENTRE.x, p.z - CENTRE.z) < 34;
    this.#paintSign(view?.available === true);
    for (const v of this.veins) {
      const s = veinStatus(view, v.def.id, now);
      v.ore.visible = !s.resting;
      v.cracks.visible = !s.resting && s.hits > 0;
      v.cracks.geometry.setDrawRange(0, Math.ceil((v.total / 36) * Math.min(1, s.hits / (v.def.hits - 1))) * 36);
      v.shake = Math.max(0, v.shake - dt * 5);
      v.ore.position.x = calm ? 0 : Math.sin(v.shake * 22) * 0.03 * v.shake;
    }
    for (const s of this.seals) {
      const status = sealStatus(view, s.def.id, now);
      const lit = status === "lit";
      s.wall.visible = status !== "open";
      s.dynamite.visible = s.ring.visible = lit;
      if (lit) {
        const { opensAt } = view.seals.find((x) => x.id === s.def.id);
        this.lit.set(s.def.id, opensAt);
        const t = now / 1000;
        s.spark.scale.setScalar(calm ? 1 : 0.8 + 0.5 * Math.abs(Math.sin(t * 17)));
        s.dynamite.scale.setScalar(calm ? 1 : 1 + 0.05 * Math.sin(t * (6 + 20 * Math.max(0, 1 - (opensAt - now) / 6000))));
      } else if (this.lit.has(s.def.id)) {
        const saw = this.lit.get(s.def.id);
        this.lit.delete(s.def.id);
        // Not if we were elsewhere and only now came back to it.
        if (status === "open" && now - saw < 3000) this.#boom(s, calm);
      }
    }
    this.#loot(now, view);
    this.#fly(dt, calm);
  }

  #loot(now, view) {
    const wanted = new Map((view?.available ? view.you.drops : []).filter((d) => d.readyAt <= now && d.expiresAt > now).map((d) => [d.id, d]));
    for (const [id, m] of this.drops) if (!wanted.has(id)) {
      this.group.remove(m);
      this.drops.delete(id);
    }
    for (const [id, d] of wanted) {
      let m = this.drops.get(id);
      const at = dropPlace(d);
      if (!at) continue;
      if (!m) {
        const { geometry, halo } = this.loot[d.material];
        m = new T.Group();
        m.add(new T.Mesh(geometry, this.solidMat), new T.Mesh(this.haloGeometry, halo));
        m.position.set(at.x, 0, at.z);
        this.group.add(m);
        this.drops.set(id, m);
      }
      m.position.y = cavernFloor(at.x, at.z) + 0.6 + Math.sin(now / 500) * 0.07;
      m.rotation.y = now / 900;
    }
  }

  #fly(dt, calm) {
    if (this.chips.visible) {
      let alive = 0;
      this.bits.forEach((b, i) => {
        b.left -= dt;
        if (b.left > 0) {
          alive++;
          b.vy -= 14 * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z += b.vz * dt;
          if (b.y < b.floor + 0.08) {
            b.y = b.floor + 0.08;
            b.vy *= -0.35;
            b.vx *= 0.6;
            b.vz *= 0.6;
          }
        }
        this.dummy.position.set(b.x, b.y, b.z);
        this.dummy.rotation.set(b.x * 3, b.y * 3, b.z * 3);
        this.dummy.scale.setScalar(b.left > 0 ? b.size * Math.min(1, b.left * 3) : 0);
        this.dummy.updateMatrix();
        this.chips.setMatrixAt(i, this.dummy.matrix);
      });
      this.chips.instanceMatrix.needsUpdate = true;
      this.chips.visible = alive > 0;
    }
    if (this.puffAge < 2.4) {
      this.puffAge += dt;
      const k = Math.min(1, this.puffAge / 2.4);
      this.puffs.forEach((p, i) => {
        p.visible = k < 1;
        p.scale.setScalar(0.5 + (1.4 + 0.5 * hash(i, 4)) * Math.sqrt(k));
        p.material.opacity = (calm ? 0.25 : 0.42) * (1 - k);
      });
      const f = Math.min(1, this.puffAge / 0.4);
      this.flash.visible = !calm && f < 1;
      this.flash.scale.setScalar(0.4 + 2.4 * f);
      this.flash.material.opacity = 0.5 * (1 - f);
    }
  }

  /** Dots for the minimap: ready veins by colour, shut seals and the stall. */
  marks(view, now) {
    const out = [{ x: STALL.x, z: STALL.z, r: 1.4, color: "#f0e4c4" }];
    for (const v of VEINS) if (!veinStatus(view, v.id, now).resting) out.push({ x: v.x, z: v.z, r: 1.1, color: MATERIALS[v.material].glow });
    for (const s of SEALS) if (sealStatus(view, s.id, now) !== "open") out.push({ x: s.x, z: s.z, r: 2, color: "#d08a4a" });
    return out;
  }
}
