// filename: js/cavern.js
// Draws the Hidden Cavern described in cavern-core.js. The rock is one mesh
// with its lantern light baked into the colours, so it needs no extra lights
// and stays cheap on phones.

import * as T from "../vendor/three.js";
import {
  CAVERN_ORIGIN, CAVERN_SHAPES, CHIMES, GATE_Z, HEART, LADDER, LEDGER, MURALS,
  cavernDistance, cavernFloor, cavernHeadroom, toLocal,
} from "./cavern-core.js";

const CELL = 0.7;

// [x, z, height, colour, strength]
const LAMPS = [
  [2.6, 1.5, 2.3, "#ffb35c", 9], [-1.5, -9, 2.4, "#ffb35c", 6],
  [-9.5, -17, 2.6, "#ffb35c", 11], [9.5, -33.5, 2.6, "#ffb35c", 11], [0, -14.6, 2.6, "#ffb35c", 7],
  [-15, -21.6, 2.4, "#7fd8c0", 6], [-24, -15, 1, "#58e0b8", 13], [-29, -23, 1, "#58c8e0", 11],
  [15, -30.4, 2.4, "#7fb8ff", 6], [28, -34, 0.3, "#4f9dff", 17], [33, -30, 1, "#8f7bff", 9],
  [1.4, -39, 2.5, "#ffb35c", 5], [-4.5, -53, 2.2, "#ffc46a", 9], [4.5, -53, 2.2, "#ffc46a", 9],
];

const hash = (x, y = 0) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export class CavernView {
  /**
   * `shapes`, `lamps` and `decorate(kit)` add an optional branch, baked into the
   * same mesh. kit = { add, box, solid }, in local space.
   */
  constructor(scene, physics, { shapes = CAVERN_SHAPES, lamps = [], decorate = null } = {}) {
    this.shapes = shapes;
    this.lampSpots = [...LAMPS, ...lamps];
    this.group = new T.Group();
    this.group.position.set(CAVERN_ORIGIN.x, CAVERN_ORIGIN.y, CAVERN_ORIGIN.z);
    this.group.visible = false;
    scene.add(this.group);
    this.physics = physics;
    this.parts = [];
    this.lamps = this.lampSpots.map(([x, z, h, color, power]) => ({ x, y: cavernFloor(x, z) + h, z, color: new T.Color(color), power }));
    this.gateLift = 0;
    this.day = null;

    this.#rock();
    this.#landing();
    this.#hall();
    this.#growths();
    this.#lampPosts();
    this.#vault();
    decorate?.({
      add: (geometry, color, glow) => this.#add(geometry, color, glow),
      box: (...args) => this.#box(...args),
      solid: (...args) => this.#solid(...args),
    });
    const mat = new T.MeshBasicMaterial({ vertexColors: true });
    this.group.add(new T.Mesh(T.mergeGeometries(this.parts), mat));
    this.parts.forEach((g) => g.dispose());
    this.parts = null;
    this.#water();
    this.#chimes();
    this.#murals();
    this.#motes();
    this.#ledger();
  }

  /** Lantern light falling on a point facing `n`, on top of a cold ambient. */
  #light(x, y, z, nx, ny, nz, out) {
    out.setRGB(0.1 + 0.035 * ny, 0.115 + 0.035 * ny, 0.16 + 0.03 * ny);
    for (const l of this.lamps) {
      const dx = l.x - x;
      const dy = l.y - y;
      const dz = l.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 420) continue;
      const facing = 0.25 + 0.75 * Math.max(0, (dx * nx + dy * ny + dz * nz) / Math.sqrt(d2 + 0.01));
      const k = (facing * l.power) / (5 + d2);
      out.r += l.color.r * k;
      out.g += l.color.g * k;
      out.b += l.color.b * k;
    }
    return out;
  }

  /** Adds a shape in local space, flat-shaded and lit. `glow` skips the lighting. */
  #add(geometry, color, glow = 0) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.deleteAttribute("uv");
    g.computeVertexNormals();
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const base = new T.Color(color);
    const lit = new T.Color();
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i += 3) {
      const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
      const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
      if (glow) lit.setRGB(glow, glow, glow);
      else this.#light(cx, cy, cz, n.getX(i), n.getY(i), n.getZ(i), lit).multiplyScalar(0.88 + 0.24 * hash(cx * 3, cz * 3 + cy));
      for (let v = 0; v < 3; v++) col.set([base.r * lit.r, base.g * lit.g, base.b * lit.b], (i + v) * 3);
    }
    g.deleteAttribute("normal");
    g.setAttribute("color", new T.BufferAttribute(col, 3));
    this.parts.push(g);
  }

  #solid(x, z, w, d, h, y0 = cavernFloor(x, z)) {
    const o = CAVERN_ORIGIN;
    this.physics.box(o.x + x - w / 2, o.x + x + w / 2, o.y + y0 - 0.5, o.y + y0 + h, o.z + z - d / 2, o.z + z + d / 2);
  }

  #rock() {
    const floor = [];
    const roof = [];
    const bump = (x, z) => 0.4 * Math.sin(x * 1.1 + z * 0.4) * Math.sin(z * 0.9 - x * 0.3) + 0.3 * hash(Math.round(x * 9), Math.round(z * 9));
    const at = (x, z) => {
      const y = cavernFloor(x, z);
      const h = cavernHeadroom(x, z, this.shapes);
      return [y, y + h + bump(x, z) * Math.min(0.9, h / 4)];
    };
    const reach = (axis, base) => Math.max(base, ...this.shapes.map((s) => (s[axis] ?? Math.max(s[`${axis}0`], s[`${axis}1`])) + s.r + 1));
    const xEnd = reach("x", 40);
    const zEnd = reach("z", 8);
    for (let i = Math.floor(-36 / CELL); i < xEnd / CELL; i++)
      for (let j = Math.floor(-62 / CELL); j < zEnd / CELL; j++) {
        const x0 = i * CELL;
        const z0 = j * CELL;
        const c = [[x0, z0], [x0, z0 + CELL], [x0 + CELL, z0 + CELL], [x0 + CELL, z0]];
        if (!c.some(([x, z]) => cavernDistance(x, z, this.shapes) < 0)) continue;
        const h = c.map(([x, z]) => at(x, z));
        for (const t of [[0, 1, 2], [0, 2, 3]]) {
          for (const k of t) floor.push(c[k][0], h[k][0], c[k][1]);
          for (const k of [t[0], t[2], t[1]]) roof.push(c[k][0], h[k][1], c[k][1]);
        }
      }
    for (const [list, color] of [[floor, "#8a7c68"], [roof, "#7d7a80"]]) {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.BufferAttribute(new Float32Array(list), 3));
      this.#add(g, color);
    }
  }

  #box(x, y, z, w, h, d, color, ry = 0, glow = 0) {
    this.#add(new T.BoxGeometry(w, h, d).rotateY(ry).translate(x, y + h / 2, z), color, glow);
  }

  #landing() {
    const { x, z } = LADDER;
    for (const s of [-0.32, 0.32]) this.#box(x + s, 0, z + 0.5, 0.09, 6.5, 0.09, "#8f9ba0");
    for (let y = 0.35; y < 6; y += 0.38) this.#box(x, y, z + 0.5, 0.64, 0.06, 0.06, "#b9c2c6");
    // Daylight down the shaft.
    const shaft = new T.Mesh(
      new T.CylinderGeometry(0.75, 1.5, 6, 20, 1, true).translate(x, 3, z),
      new T.MeshBasicMaterial({ color: "#cfe6ff", transparent: true, opacity: 0.13, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending }),
    );
    this.group.add(shaft);
    this.#add(new T.CircleGeometry(0.8, 20).rotateX(Math.PI / 2).translate(x, 5.05, z), "#dcebff", 1.4);
    // Rails run from the landing right through to the gate.
    for (let r = -2; r > GATE_Z + 1; r -= 1.1) this.#box(0, cavernFloor(0, r) - 0.02, r, 1.7, 0.08, 0.28, "#6b4f38");
    for (const s of [-0.62, 0.62])
      for (let r = -2; r > GATE_Z + 2; r -= 2) this.#box(s, cavernFloor(s, r - 1) + 0.05, r - 1, 0.08, 0.1, 2.02, "#a9adb0");
  }

  /** The hall: an old mine cart, timber props and a riveted frame overhead. */
  #hall() {
    const cz = -25;
    const y = cavernFloor(0, cz);
    this.#box(0, y + 0.45, cz, 1.7, 0.95, 2.6, "#8a5236");
    this.#box(0, y + 1.3, cz, 1.4, 0.12, 2.3, "#3a2a20");
    for (const [i, x, z] of [[0, -0.4, 0.6], [1, 0.35, 0.1], [2, -0.1, -0.7], [3, 0.4, -0.6]])
      this.#add(new T.IcosahedronGeometry(0.34, 0).rotateY(i).translate(x, y + 1.5, cz + z), i % 2 ? "#ffd071" : "#c9a14a");
    for (const x of [-0.78, 0.78]) for (const z of [-0.8, 0.8]) this.#add(new T.CylinderGeometry(0.34, 0.34, 0.12, 14).rotateZ(Math.PI / 2).translate(x, y + 0.42, cz + z), "#4d555a");
    this.#solid(0, cz, 1.9, 2.8, 1.45);
    for (const z of [-16.5, -34]) {
      for (const x of [-3.4, 3.4]) {
        const f = cavernFloor(x, z);
        this.#box(x, f, z, 0.34, 5.2, 0.34, "#9a4a34");
        this.#box(x, f, z, 0.8, 0.12, 0.8, "#9a4a34");
        for (let r = 0.6; r < 5; r += 0.7) for (const s of [-0.1, 0.1]) this.#add(new T.IcosahedronGeometry(0.05, 0).translate(x + s, f + r, z + 0.18), "#e8b04a");
        this.#solid(x, z, 0.36, 0.36, 5.2);
      }
      this.#box(0, cavernFloor(0, z) + 5.1, z, 7.6, 0.42, 0.34, "#9a4a34");
    }
  }

  #growths() {
    // Stalactites and stalagmites, kept off the tunnels and the rails.
    for (let i = 0; i < 230; i++) {
      const s = CAVERN_SHAPES[[2, 2, 4, 6, 8, 0][i % 6]];
      const a = hash(i, 1) * Math.PI * 2;
      const r = s.r * Math.sqrt(hash(i, 2)) * 0.96;
      const x = s.x + Math.cos(a) * r;
      const z = s.z + Math.sin(a) * r;
      const head = cavernHeadroom(x, z, this.shapes);
      if (head < 2.6 || Math.hypot(x - LADDER.x, z - LADDER.z) < 2.6) continue;
      const len = 0.5 + hash(i, 3) * Math.min(1.7, head * 0.24);
      const top = cavernFloor(x, z) + head + 0.25;
      this.#add(new T.ConeGeometry(0.1 + len * 0.16, len, 6).rotateX(Math.PI).rotateY(i).translate(x, top - len / 2, z), "#8b8792");
      if (i % 3 === 0 && cavernDistance(x, z, this.shapes) > -2.2 && Math.abs(x) > 3) {
        const h = 0.4 + hash(i, 4) * 0.9;
        this.#add(new T.ConeGeometry(0.16 + h * 0.2, h, 6).rotateY(i).translate(x, cavernFloor(x, z) + h / 2 - 0.05, z), "#8f8576");
      }
    }
    // Glowing caps in the grotto and around the lake.
    for (let i = 0; i < 74; i++) {
      const lake = i % 3 === 0;
      const s = CAVERN_SHAPES[lake ? 6 : 4];
      const a = hash(i, 5) * Math.PI * 2;
      const r = s.r * (0.72 + 0.2 * hash(i, 6));
      const x = s.x + Math.cos(a) * r;
      const z = s.z + Math.sin(a) * r;
      if (cavernDistance(x, z) > -0.45 || cavernHeadroom(x, z) < 1 || MURALS.some((m) => Math.hypot(m.x - x, m.z - z) < 2)) continue;
      const h = 0.16 + hash(i, 7) * 0.42;
      const y = cavernFloor(x, z);
      this.#add(new T.CylinderGeometry(0.03, 0.05, h, 5).translate(x, y + h / 2, z), "#cfe8dc", 0.5);
      this.#add(new T.SphereGeometry(0.08 + h * 0.26, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(x, y + h, z), lake ? "#7f8cff" : "#4ff0bf", 0.95);
    }
  }

  #lampPosts() {
    for (const [x, z, h, color] of this.lampSpots) {
      if (h < 2) continue;
      const y = cavernFloor(x, z);
      this.#box(x, y, z, 0.09, h + 0.1, 0.09, "#4a3b2c");
      this.#box(x, y + h - 0.2, z, 0.26, 0.36, 0.26, color, 0.4, 1.5);
      this.#box(x, y + h + 0.16, z, 0.34, 0.06, 0.34, "#2b2f36", 0.4);
      this.#solid(x, z, 0.16, 0.16, h);
    }
  }

  #vault() {
    // The gate: riveted bars that rise when the sequence is right.
    this.gate = new T.Group();
    const bars = [];
    const keep = this.parts;
    this.parts = bars;
    const y = cavernFloor(0, GATE_Z);
    for (let i = -4; i <= 4; i++) this.#box(i * 0.5, y - 0.1, GATE_Z, 0.13, 4.3, 0.13, "#d08a4a");
    for (const h of [0.7, 2, 3.3]) this.#box(0, y + h, GATE_Z, 4.4, 0.2, 0.2, "#a8583a");
    for (let i = -4; i <= 4; i++) for (const h of [0.8, 2.1, 3.4]) this.#add(new T.IcosahedronGeometry(0.09, 1).translate(i * 0.5, y + h, GATE_Z + 0.12), "#ffd071");
    this.parts = keep;
    this.gate.add(new T.Mesh(T.mergeGeometries(bars), new T.MeshBasicMaterial({ vertexColors: true })));
    bars.forEach((g) => g.dispose());
    this.group.add(this.gate);

    const f = cavernFloor(HEART.x, HEART.z);
    this.#add(new T.CylinderGeometry(1.3, 1.6, 0.3, 10).translate(HEART.x, f + 0.12, HEART.z), "#9d9484");
    this.#add(new T.CylinderGeometry(0.45, 0.6, 0.9, 8).translate(HEART.x, f + 0.7, HEART.z), "#b3aa98");
    this.#solid(HEART.x, HEART.z, 1, 1, 1.15);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      const r = 5.2 + hash(i, 9) * 0.7;
      const x = HEART.x + Math.cos(a) * r;
      const z = -52 + Math.sin(a) * r;
      if (z > -47.5 && Math.abs(x) < 3) continue;
      const h = 0.5 + hash(i, 8) * 1.3;
      this.#add(new T.ConeGeometry(0.2 + h * 0.1, h, 5).rotateZ((hash(i, 11) - 0.5) * 0.5).translate(x, cavernFloor(x, z) + h / 2 - 0.1, z), "#ffd98a", 0.75);
    }
    // The Heart Rivet itself.
    this.heart = new T.Group();
    const gold = new T.MeshBasicMaterial({ color: "#ffc23a" });
    this.heart.add(
      new T.Mesh(new T.SphereGeometry(0.42, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.16, 0), gold),
      new T.Mesh(new T.CylinderGeometry(0.2, 0.2, 0.62, 14).translate(0, -0.15, 0), new T.MeshBasicMaterial({ color: "#e09a1e" })),
      new T.Mesh(new T.SphereGeometry(0.95, 16, 12), new T.MeshBasicMaterial({ color: "#ffb52e", transparent: true, opacity: 0.16, blending: T.AdditiveBlending, depthWrite: false })),
    );
    this.heart.position.set(HEART.x, f + 1.85, HEART.z);
    this.group.add(this.heart);
  }

  #water() {
    this.waterMat = new T.MeshBasicMaterial({ color: "#2f7fd0", transparent: true, opacity: 0.6, depthWrite: false });
    this.group.add(new T.Mesh(new T.CircleGeometry(7.2, 40).rotateX(-Math.PI / 2).translate(28, -0.32, -34), this.waterMat));
  }

  #chimes() {
    this.crystals = CHIMES.map((c) => {
      const y = cavernFloor(c.x, c.z);
      const g = new T.Group();
      g.position.set(c.x, y, c.z);
      const mat = new T.MeshBasicMaterial({ color: c.color });
      const base = new T.Mesh(new T.CylinderGeometry(0.62, 0.78, 0.55, 8).translate(0, 0.25, 0), new T.MeshBasicMaterial({ color: "#3d3a3c" }));
      g.add(base);
      for (const [x, z, h, tilt] of [[0, 0, 1.9, 0], [0.28, 0.12, 1.1, -0.28], [-0.26, 0.16, 1.25, 0.24], [0.02, -0.28, 0.95, 0.1]])
        g.add(new T.Mesh(new T.CylinderGeometry(0.02, 0.2, h, 6).rotateZ(tilt).translate(x, 0.5 + h / 2, z), mat));
      // One to four brass rivets on the front, matching the chalk marks.
      for (let i = 0; i < c.dots; i++) {
        const a = Math.PI / 2 + (i - (c.dots - 1) / 2) * 0.42;
        const dot = new T.Mesh(new T.IcosahedronGeometry(0.085, 1), new T.MeshBasicMaterial({ color: "#ffe2a0" }));
        dot.position.set(Math.cos(a) * 0.74, 0.3, Math.sin(a) * 0.74);
        const back = dot.clone();
        back.position.z *= -1;
        g.add(dot, back);
      }
      const halo = new T.Mesh(new T.SphereGeometry(1.15, 14, 10).translate(0, 1.3, 0), new T.MeshBasicMaterial({ color: c.color, transparent: true, opacity: 0.08, blending: T.AdditiveBlending, depthWrite: false }));
      g.add(halo);
      this.group.add(g);
      this.#solid(c.x, c.z, 0.9, 0.9, 2);
      return { mat, halo, base: new T.Color(c.color), flash: 0 };
    });
    // Five studs over the gate show how far the sequence has got.
    this.studs = [0, 1, 2, 3, 4].map((i) => {
      const m = new T.Mesh(new T.SphereGeometry(0.15, 12, 8), new T.MeshBasicMaterial({ color: "#3b3833" }));
      m.position.set((i - 2) * 0.5, cavernFloor(0, -36.6) + 3.35, -36.4);
      this.group.add(m);
      return m;
    });
  }

  #murals() {
    this.boards = MURALS.map((m) => {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 320;
      const map = new T.CanvasTexture(canvas);
      map.colorSpace = T.SRGBColorSpace;
      const board = new T.Mesh(new T.PlaneGeometry(3.2, 2), new T.MeshBasicMaterial({ map, toneMapped: false }));
      board.position.set(m.x, cavernFloor(m.x, m.z) + 1.75, m.z);
      board.rotation.y = m.yaw;
      this.group.add(board);
      return { m, canvas, map };
    });
  }

  /** Redraws the chalk when the day, and so the answer, changes. */
  #chalk({ day, answer }) {
    this.day = day;
    for (const { m, canvas, map } of this.boards) {
      const g = canvas.getContext("2d");
      g.fillStyle = "#23282b";
      g.fillRect(0, 0, 512, 320);
      g.strokeStyle = "#6b5a40";
      g.lineWidth = 14;
      g.strokeRect(7, 7, 498, 306);
      g.fillStyle = "#e9e4d4";
      g.textAlign = "center";
      g.font = '700 46px "Barlow Condensed", sans-serif';
      g.fillText(m.from === 0 ? "FIRST" : "…THEN LAST", 256, 66);
      const notes = answer.slice(m.from, m.to);
      notes.forEach((n, i) => {
        const x = 256 + (i - (notes.length - 1) / 2) * 140;
        const c = CHIMES[n];
        g.strokeStyle = c.color;
        g.lineWidth = 7;
        g.beginPath();
        g.moveTo(x, 92);
        g.lineTo(x + 40, 150);
        g.lineTo(x + 26, 212);
        g.lineTo(x - 26, 212);
        g.lineTo(x - 40, 150);
        g.closePath();
        g.stroke();
        g.fillStyle = "#ffe2a0";
        for (let d = 0; d < c.dots; d++) {
          g.beginPath();
          g.arc(x + (d - (c.dots - 1) / 2) * 24, 248, 9, 0, 7);
          g.fill();
        }
        if (i < notes.length - 1) {
          g.fillStyle = "#e9e4d4";
          g.fillText("›", x + 70, 168);
        }
      });
      map.needsUpdate = true;
    }
  }

  /** A lectern for the town's own record of the cavern. Hidden when there isn't one. */
  #ledger() {
    const y = cavernFloor(LEDGER.x, LEDGER.z);
    const wood = new T.MeshBasicMaterial({ color: "#7a5230" });
    const post = new T.Mesh(new T.BoxGeometry(0.16, 1, 0.16).translate(0, 0.5, 0), wood);
    const top = new T.Mesh(new T.BoxGeometry(0.8, 0.08, 0.6).rotateX(0.5).translate(0, 1.08, 0), wood);
    const page = new T.Mesh(new T.BoxGeometry(0.66, 0.03, 0.46).rotateX(0.5).translate(0, 1.14, 0.02), new T.MeshBasicMaterial({ color: "#f0e4c4" }));
    this.ledger = new T.Group();
    this.ledger.add(post, top, page);
    this.ledger.position.set(LEDGER.x, y, LEDGER.z);
    this.ledger.rotation.y = 1.2;
    this.ledger.visible = false;
    this.group.add(this.ledger);
  }

  #motes() {
    const n = 260;
    const p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const s = CAVERN_SHAPES[[2, 4, 6, 8][i % 4]];
      const a = hash(i, 21) * Math.PI * 2;
      const r = s.r * 0.8 * Math.sqrt(hash(i, 22));
      p.set([s.x + Math.cos(a) * r, 0.4 + hash(i, 23) * 3.2, s.z + Math.sin(a) * r], i * 3);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(p, 3));
    this.motes = new T.Points(g, new T.PointsMaterial({ color: "#ffe0a0", size: 0.05, transparent: true, opacity: 0.6, depthWrite: false }));
    this.group.add(this.motes);
  }

  flash(note) {
    if (this.crystals[note]) this.crystals[note].flash = 1;
  }

  update(now, dt, puzzle, heartTaken) {
    if (puzzle.day !== this.day) this.#chalk(puzzle);
    const lift = puzzle.open ? 1 : 0;
    this.gateLift += (lift - this.gateLift) * (1 - Math.exp(-1.6 * dt));
    this.gate.position.y = this.gateLift * 4.4;
    this.gate.visible = this.gateLift < 0.97;
    this.crystals.forEach((c, i) => {
      c.flash = Math.max(0, c.flash - dt * 0.9);
      const idle = 0.62 + 0.08 * Math.sin(now * 1.3 + i * 1.7);
      c.mat.color.copy(c.base).multiplyScalar(idle + c.flash * 1.3);
      c.halo.material.opacity = 0.05 + c.flash * 0.4;
      c.halo.scale.setScalar(1 + c.flash * 0.35);
    });
    this.studs.forEach((s, i) => {
      const note = puzzle.progress[i];
      s.material.color.set(note === undefined ? "#3b3833" : CHIMES[note].color);
    });
    this.heart.visible = !heartTaken;
    this.heart.rotation.y = now * 0.9;
    this.heart.position.y = cavernFloor(HEART.x, HEART.z) + 1.85 + Math.sin(now * 1.6) * 0.08;
    this.waterMat.opacity = 0.56 + 0.06 * Math.sin(now * 0.8);
    this.motes.position.y = Math.sin(now * 0.3) * 0.25;
    this.motes.rotation.y = Math.sin(now * 0.05) * 0.02;
  }

  /** The minimap while you're underground: rooms, chalk, gate and people. */
  drawMap(g, { size, player, others, open, marks = [] }) {
    const k = 3;
    const me = toLocal(player.pos);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#12161b";
    g.fillRect(0, 0, size, size);
    g.translate(size / 2, size / 2);
    g.rotate(player.cam.yaw - Math.PI);
    g.scale(k, k);
    g.translate(-me.x, -me.z);
    g.fillStyle = g.strokeStyle = "#75695a";
    g.lineCap = "round";
    for (const s of this.shapes) {
      g.beginPath();
      if (s.x0 === undefined) {
        g.arc(s.x, s.z, s.r, 0, 7);
        g.fill();
      } else {
        g.lineWidth = s.r * 2;
        g.moveTo(s.x0, s.z0);
        g.lineTo(s.x1, s.z1);
        g.stroke();
      }
    }
    const dot = (x, z, r, color) => {
      g.beginPath();
      g.arc(x, z, r, 0, 7);
      g.fillStyle = color;
      g.fill();
    };
    dot(28, -34, 6.6, "#3f7fb8");
    for (const c of CHIMES) dot(c.x, c.z, 1.5, c.color);
    for (const m of MURALS) dot(m.x, m.z, 1.3, "#f3eedd");
    dot(LADDER.x, LADDER.z, 1.5, "#cfe6ff");
    for (const m of marks) dot(m.x, m.z, m.r, m.color);
    if (!open) {
      g.fillStyle = "#d08a4a";
      g.fillRect(-2.4, GATE_Z - 0.5, 4.8, 1);
    }
    for (const o of others) {
      const p = toLocal(o);
      dot(p.x, p.z, 1.9, "#c23f18");
    }
    g.setTransform(1, 0, 0, 1, size / 2, size / 2);
    g.rotate(player.cam.yaw - player.yaw);
    g.beginPath();
    g.moveTo(0, -13);
    g.lineTo(9, 9);
    g.lineTo(0, 4);
    g.lineTo(-9, 9);
    g.closePath();
    g.fillStyle = "#e6a92f";
    g.strokeStyle = "#fff";
    g.lineWidth = 3;
    g.stroke();
    g.fill();
  }
}
