// filename: js/world.js
// Builds the town. Everything is generated here, so there are no model files.
//
// Layout, from the middle out: the square, a ring road, shop blocks, the
// street under the elevated line, houses, then fields and trees. The shop
// blocks are described once in "side of town" coordinates (u along the street,
// v away from the square) and turned to face each compass direction.

import * as T from "../vendor/three.js";
import { Physics } from "./physics.js";
import { track, turn, trackDistance, LOOP, DECK, RAIL } from "./train.js";
import { ATTRACTIONS } from "./attractions.js";
import { CAVERN_HATCH, CONSTRUCTION_PLOT, cellCenter } from "./plot.js";
import { RECORD_SHOP, buildRecordShop, shopGlassMaterial, shopInteriorMaterial, spinningRecord } from "./record-shop.js";
import { GROMMET_GROOVES_INTERIOR, THEATRE_INTERIOR, ARCADE_INTERIOR, installRoomPhysics } from "./interior-core.js";

export const EDGE = 128; // how far you can walk from the middle
export const CHUNK_SIZE = 64; // static mesh chunk size for frustum culling

const DAY = 20 * 60; // seconds in a town day

// Same pseudo-random numbers in every browser, so everyone gets the same town.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const creekX = (z) => 90 + Math.sin(z / 24) * 4;

export function terrain(x, z) {
  const r = Math.hypot(x, z);
  const hills = smooth(100, 170, r) * (7 + 5 * Math.sin(x / 19) * Math.cos(z / 23));
  const keepRoad = smooth(5, 16, Math.min(Math.abs(x), Math.abs(z)));
  const creek = 1 - smooth(3.2, 6.5, Math.abs(x - creekX(z)));
  return hills * keepRoad - creek * 1.7;
}

/** What colour the open ground is, for the town's mesh and for places that redraw a piece of it. */
export function groundColor(out, x, z, y, winter) {
  const [a, b] = winter ? SNOW : GRASS;
  return out.copy(a).lerp(b, 0.5 + 0.5 * Math.sin(x / 9 + Math.sin(z / 13) * 2)).lerp(MUD, smooth(-0.3, -1.4, y));
}
const SNOW = [new T.Color("#e6ecef"), new T.Color("#d3dde2")];
const GRASS = [new T.Color("#7d9b52"), new T.Color("#64854a")];
const MUD = new T.Color("#8b7a5c");

const SIGNS = [
  "The Rivet Diner", "Union Hardware", "Plumb Line Books", "Corner Bakery", "Second Shift Coffee", "Gusset & Co.",
  "Beam Street Cinema", "Tin Whistle Music", "Moonlight Laundry", "Copper Kettle Tea", "Post Office", "Clip Angle Barbers",
  "Night Owl Records", "Flange & Thread", "Lantern Supply", "Market Hall", "Keystone Florist", "Camber Bicycles",
  "Old Mill Noodles", "Town Library", "Paper Crane Gifts", "Weld & Ember Grill", "Green Door Hotel", "Whistle Stop Toys",
];

export class World {
  /**
   * `venues` are optional places outside town: [{ clear: { x, z, half }, build(kit) }].
   * One that digs also has `dig: { x0, x1, z0, z1, height(x, z) }` on whole ground
   * squares. The town leaves that square out of its own mesh and asks height() there.
   */
  constructor(scene, { touch, month = new Date().getMonth(), venues = [], interiors = false, theatre = false, arcade = false }) {
    this.scene = scene;
    this.venues = venues;
    this.interiorsEnabled = interiors === true;
    this.theatreEnabled = theatre === true;
    this.arcadeEnabled = arcade === true;
    this.interiorPhysics = new Map();
    this.surfaceLayer = null;
    this.digs = venues.map((v) => v.dig).filter(Boolean);
    const dug = (x, z) => this.digs.find((d) => x > d.x0 && x < d.x1 && z > d.z0 && z < d.z1);
    this.physics = new Physics(this.digs.length ? (x, z) => dug(x, z)?.height(x, z) ?? terrain(x, z) : terrain);
    this.month = month;
    this.winter = this.month === 11 || this.month < 2;
    this.parts = new Map();
    this.windows = { lit: [], dark: [] };
    this.lamps = [];
    this.signs = [];
    this.panes = []; // clear shop glass, drawn as one mesh
    this.dryTheatre = null;
    this.dry = null; // indoor space you can see into, where snow must not fall
    this.rand = seeded(1871);

    this.mats = {
      matte: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }),
      facet: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }),
      steel: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 }),
      glow: new T.MeshStandardMaterial({ color: 0xfff0cc, emissive: 0xffc774, emissiveIntensity: 0 }),
      inside: shopInteriorMaterial(),
    };

    this.#ground();
    this.#streets();
    this.#square();
    for (let k = 0; k < 4; k++) this.#shops(k);
    this.#attractions();
    this.#testPlot();
    this.#railway();
    this.#station(0);
    this.#station(2);
    this.#waterTower(45, -45);
    this.#pitch(45.5, 45.5);
    this.#market(-45, 45);
    this.#playground(-45, -45);
    for (const k of [0, 2, 3]) this.#houses(k);
    this.#bridge();
    this.#trees();
    this.#lampPosts();
    for (const venue of venues) venue.build(this.#kit());
    if (this.interiorsEnabled && this.theatreEnabled) {
      this.interiorPhysics.set(THEATRE_INTERIOR.id, installRoomPhysics(this.physics, THEATRE_INTERIOR));
      const room = THEATRE_INTERIOR, b = room.interiorBounds;
      const place = new T.Matrix4().makeRotationY(room.origin.yaw).setPosition(room.origin.x, room.origin.y, room.origin.z);
      this.dryTheatre = new T.Box3(new T.Vector3(b.x0, room.floorY - 0.6, b.z0), new T.Vector3(b.x1, room.ceilingY + 0.2, b.z1)).applyMatrix4(place);
    }
    if (this.arcadeEnabled) {
      this.interiorPhysics.set(ARCADE_INTERIOR.id, installRoomPhysics(this.physics, ARCADE_INTERIOR));
    }
    this.#finish();
    this.#sky(touch);
    this.#rivets();
    if (this.winter) this.#snow(touch ? 700 : 1600);
  }

  // ---------- Building blocks ----------

  #add(geometry, color, mat = "matte") {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.deleteAttribute("uv");
    const c = new T.Color(color);
    const n = g.attributes.position.count;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new T.BufferAttribute(a, 3));
    g.computeBoundingBox();
    const box = g.boundingBox;
    const cx = Math.floor(((box.min.x + box.max.x) / 2) / CHUNK_SIZE);
    const cz = Math.floor(((box.min.z + box.max.z) / 2) / CHUNK_SIZE);
    const key = `${mat}|${cx}|${cz}`;
    if (!this.parts.has(key)) this.parts.set(key, { mat, list: [] });
    this.parts.get(key).list.push(g);
  }

  /** What a venue may build with. Everything lands in the same few meshes as the rest of town. */
  #kit() {
    return {
      winter: this.winter,
      ground: terrain,
      add: (geometry, color, mat) => this.#add(geometry, color, mat),
      box: (...args) => this.#box(...args),
      bar: (...args) => this.#bar(...args),
      disc: (...args) => this.#disc(...args),
      stair: (...args) => this.#stair(...args),
      solid: (...args) => this.physics.box(...args),
      ramp: (...args) => this.physics.ramp(...args),
      sign: (sign) => this.signs.push(sign),
      lamp: (x, y, z) => this.lamps.push([x, y, z]),
    };
  }

  /** A box centred on x, z with its base at y. */
  #box(x, y, z, w, h, d, color, { mat = "matte", solid = true } = {}) {
    this.#add(new T.BoxGeometry(w, h, d).translate(x, y + h / 2, z), color, mat);
    if (solid) this.physics.box(x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2);
  }

  /** The same, in side-of-town coordinates. */
  #sideBox(k, u, y, v, du, h, dv, color, opts) {
    const p = turn(k, u, v);
    this.#box(p.x, y, p.z, k & 1 ? dv : du, h, k & 1 ? du : dv, color, opts);
  }

  /** A stair between two points on the same axis, drawn as steps. */
  #stair(x0, z0, h0, x1, z1, h1, width, color = 0x6d757a) {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const n = Math.max(2, Math.round(Math.abs(h1 - h0) / 0.25));
    const run = (alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0)) / n;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const y = h0 + (h1 - h0) * t;
      this.#box(x0 + (x1 - x0) * t, y - 0.09, z0 + (z1 - z0) * t, alongX ? run * 1.1 : width, 0.1, alongX ? width : run * 1.1, color, { mat: "steel", solid: false });
    }
    const w = width / 2;
    if (alongX) this.physics.ramp(Math.min(x0, x1), Math.max(x0, x1), z0 - w, z0 + w, "x", x0 < x1 ? h0 : h1, x0 < x1 ? h1 : h0);
    else this.physics.ramp(x0 - w, x0 + w, Math.min(z0, z1), Math.max(z0, z1), "z", z0 < z1 ? h0 : h1, z0 < z1 ? h1 : h0);
    // Stringers and handrails.
    for (const s of [-1, 1]) {
      const ox = alongX ? 0 : s * w;
      const oz = alongX ? s * w : 0;
      this.#bar([x0 + ox, h0 - 0.1, z0 + oz], [x1 + ox, h1 - 0.1, z1 + oz], 0.08, 0.28, 0x2f4a42);
      this.#bar([x0 + ox, h0 + 0.95, z0 + oz], [x1 + ox, h1 + 0.95, z1 + oz], 0.07, 0.07, 0x2f4a42);
      for (const t of [0.02, 0.35, 0.67, 0.98])
        this.#bar([x0 + ox + (x1 - x0) * t, h0 + (h1 - h0) * t, z0 + oz + (z1 - z0) * t], [x0 + ox + (x1 - x0) * t, h0 + (h1 - h0) * t + 0.95, z0 + oz + (z1 - z0) * t], 0.06, 0.06, 0x2f4a42);
      if (alongX) {
        const low = (x0 < x1 ? h0 : h1) + 1;
        const high = (x0 < x1 ? h1 : h0) + 1;
        this.physics.ramp(Math.min(x0, x1), Math.max(x0, x1), z0 + oz - 0.06, z0 + oz + 0.06, "x", low, high);
      } else {
        const low = (z0 < z1 ? h0 : h1) + 1;
        const high = (z0 < z1 ? h1 : h0) + 1;
        this.physics.ramp(x0 + ox - 0.06, x0 + ox + 0.06, Math.min(z0, z1), Math.max(z0, z1), "z", low, high);
      }
    }
  }

  /** A straight steel member between two points. Looks only, no collision. */
  #bar(a, b, w, h, color, mat = "steel") {
    const from = new T.Vector3(...a);
    const to = new T.Vector3(...b);
    const len = from.distanceTo(to);
    const m = new T.Matrix4().lookAt(from, to, Math.abs(to.y - from.y) > len * 0.99 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0));
    m.setPosition(from.add(to).multiplyScalar(0.5));
    this.#add(new T.BoxGeometry(w, h, len).applyMatrix4(m), color, mat);
  }

  #disc(x, y, z, r, h, color, mat = "matte", sides = 24, top = r) {
    this.#add(new T.CylinderGeometry(top, r, h, sides).translate(x, y + h / 2, z), color, mat);
  }

  #window(x, y, z, w, h, yaw, chance = 0.5) {
    (this.rand() < chance ? this.windows.lit : this.windows.dark).push([x, y, z, w, h, yaw]);
  }

  // ---------- Places ----------

  #ground() {
    const size = 420;
    const n = 150;
    const g = new T.PlaneGeometry(size, size, n, n).rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    const col = new Float32Array(p.count * 3);
    const c = new T.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const y = terrain(x, z);
      p.setY(i, y);
      groundColor(c, x, z, y, this.winter);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new T.BufferAttribute(col, 3));
    g.computeVertexNormals();
    if (this.digs.length) {
      const kept = [];
      const at = g.index.array;
      for (let i = 0; i < at.length; i += 3) {
        const x = (p.getX(at[i]) + p.getX(at[i + 1]) + p.getX(at[i + 2])) / 3;
        const z = (p.getZ(at[i]) + p.getZ(at[i + 1]) + p.getZ(at[i + 2])) / 3;
        if (!this.digs.some((d) => x > d.x0 && x < d.x1 && z > d.z0 && z < d.z1)) kept.push(at[i], at[i + 1], at[i + 2]);
      }
      g.setIndex(kept);
    }
    const mesh = new T.Mesh(g, this.mats.matte);
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const w = new T.PlaneGeometry(16, 340, 1, 68).rotateX(-Math.PI / 2);
    const wp = w.attributes.position;
    for (let i = 0; i < wp.count; i++) wp.setX(i, wp.getX(i) + creekX(wp.getZ(i)));
    const water = new T.Mesh(w, new T.MeshStandardMaterial({ color: this.winter ? 0x9fc4d2 : 0x3f7f93, roughness: 0.15, metalness: 0.2, transparent: true, opacity: 0.85 }));
    water.position.y = -0.7;
    this.scene.add(water);
  }

  #streets() {
    const road = 0x4c4f55;
    const flat = (x, z, w, d, y, color) => this.#add(new T.BoxGeometry(w, 0.06, d).translate(x, y, z), color);
    for (let k = 0; k < 4; k++) {
      const strip = (u, v, du, dv, y, color) => {
        const p = turn(k, u, v);
        flat(p.x, p.z, k & 1 ? dv : du, k & 1 ? du : dv, y, color);
      };
      strip(0, 30, 69, 9, 0.02, road);
      strip(0, 62, 133, 10, 0.02, road);
      const reach = k === 1 ? 79 : 118; // the east road stops at the bridge
      strip(0, (34 + reach) / 2, 9, reach - 34, 0.021, road);
      if (k === 1) strip(0, 110, 9, 16, 0.021, road);
      for (let u = -30; u <= 30; u += 6) strip(u, 30, 2.4, 0.16, 0.03, 0xe8d9a8);
      for (let v = 38; v < reach; v += 6) if (Math.abs(v - 62) > 6) strip(0, v, 0.16, 2.4, 0.03, 0xe8d9a8);
      for (let i = -3; i <= 3; i++) strip(i * 1.2, 36.4, 0.6, 2.4, 0.031, 0xe9e6dc);
      for (const s of [-1, 1]) {
        const slab = 0xb9b2a3;
        this.#sideBox(k, s * 30.75, -0.35, 45.75, 51.5, 0.5, 22.5, slab);
      }
    }
  }

  #square() {
    this.#box(0, -0.35, 0, 51, 0.5, 51, 0xc2b9a7);
    const lawn = this.winter ? 0xe9eff1 : 0x7f9f55;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        this.#box(sx * 14.5, 0.1, sz * 14.5, 17, 0.12, 17, 0xa49a86);
        this.#add(new T.BoxGeometry(16.4, 0.06, 16.4).translate(sx * 14.5, 0.24, sz * 14.5), lawn);
      }
    // Fountain, or the big tree in December.
    this.#add(new T.CylinderGeometry(4.6, 4.8, 0.7, 28, 1, true).translate(0, 0.5, 0), 0x9d9484);
    this.#add(new T.CylinderGeometry(4.1, 4.1, 0.7, 28, 1, true).scale(-1, 1, 1).translate(0, 0.5, 0), 0x8d8575);
    this.#add(new T.RingGeometry(4.1, 4.62, 28).rotateX(-Math.PI / 2).translate(0, 0.85, 0), 0xb3aa98);
    this.physics.box(-4.2, 4.2, 0, 0.85, -2.6, 2.6);
    this.physics.box(-2.6, 2.6, 0, 0.85, -4.2, 4.2);
    this.physics.box(-3.5, 3.5, 0, 0.85, -3.5, 3.5);
    if (this.month === 11) this.#bigTree();
    else {
      this.#disc(0, 0.62, 0, 4.15, 0.05, this.winter ? 0xd5e8ee : 0x5b9fb0);
      this.#disc(0, 0.6, 0, 0.8, 1.5, 0x9d9484, "matte", 12, 0.5);
      this.#disc(0, 2.1, 0, 0.6, 0.35, 0xb3aa98, "matte", 16, 1.9);
      this.#disc(0, 2.4, 0, 0.25, 1, 0x9d9484, "matte", 10, 0.18);
      this.physics.box(-1, 1, 0, 3, -1, 1);
    }
    for (let k = 0; k < 4; k++)
      for (const s of [-1, 1]) {
        this.#bench(k, s * 3.6, 9);
        this.#bench(k, s * 3.6, 18);
      }
  }

  #bench(k, u, v) {
    const s = Math.sign(u);
    this.#sideBox(k, u, 0.55, v, 0.55, 0.08, 2.2, 0x9a6b3f);
    this.#sideBox(k, u + s * 0.28, 0.75, v, 0.07, 0.45, 2.2, 0x9a6b3f, { solid: false });
    for (const e of [-0.9, 0.9]) this.#sideBox(k, u, 0.15, v + e, 0.5, 0.4, 0.08, 0x34403f, { mat: "steel", solid: false });
  }

  #bigTree() {
    this.#disc(0, 0.6, 0, 4.1, 0.1, 0xeef3f4);
    this.#disc(0, 0.6, 0, 0.45, 2, 0x6b4a30, "matte", 8);
    for (let i = 0; i < 6; i++)
      this.#add(new T.ConeGeometry(3.7 - i * 0.55, 3, 11).rotateY(i).translate(0, 3.2 + i * 1.75, 0), i % 2 ? 0x2d5c40 : 0x34694a, "facet");
    this.physics.box(-1.2, 1.2, 0, 13, -1.2, 1.2);
    const colors = [0xff5a3c, 0xffc94d, 0x6fd3ff, 0x8df08a];
    const bulbs = new T.InstancedMesh(BULB, new T.MeshBasicMaterial({ color: 0xffffff }), 90);
    const dummy = new T.Object3D();
    const color = new T.Color();
    for (let i = 0; i < 90; i++) {
      const t = i / 90;
      const y = 2 + t * 10.4;
      const r = (1 - t) * 3.4 + 0.35;
      const a = i * 0.72;
      dummy.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      dummy.updateMatrix();
      bulbs.setMatrixAt(i, dummy.matrix);
      bulbs.setColorAt(i, color.setHex(colors[i % 4]));
    }
    bulbs.instanceMatrix.needsUpdate = true;
    bulbs.instanceColor.needsUpdate = true;
    bulbs.computeBoundingSphere();
    this.bulbs = bulbs;
    this.scene.add(bulbs);
    const star = new T.Mesh(new T.OctahedronGeometry(0.6), new T.MeshBasicMaterial({ color: 0xffe08a }));
    star.position.y = 13.9;
    this.star = star;
    this.scene.add(star);
  }

  #shops(k) {
    const bricks = [0xa8523c, 0x8f4536, 0xc27a4e, 0xd8c29a, 0x7c8a86, 0xb9694a, 0x5f7480, 0xcbb387];
    const trims = [0xeadfc4, 0x2e4c43, 0x39424a, 0xf0e8d6];
    // North and south stay low, so you can hop from the platforms to the roofs.
    const low = [6, 6.9, 7.8, 7, 6.7, 7.6];
    const tall = [9.5, 13, 11, 15, 10, 12.5];
    const r = this.rand;
    [[-30, 9], [-20.6, 9.2], [-11.3, 9], [11.3, 9], [20.6, 9.2], [30, 9]].forEach(([u, w], i) => {
      const h = (k & 1 ? tall : low)[(i + (k >> 1) * 2) % 6];
      const d = 14.5;
      const v = 45.75;
      const front = v - d / 2;
      const brick = bricks[(i * 3 + k * 5) % 8];
      const trim = trims[(i + k) % 4];
      const base = 0.15;
      // The record shop has its own hollow building in the same solid outline.
      // It still draws its share of random numbers, so the rest of town stays put.
      const p0 = turn(k, u, front);
      const grooves = ATTRACTIONS.find((a) => a.id === RECORD_SHOP.id);
      const special = Math.hypot(p0.x - grooves.front.x, p0.z - grooves.front.z) < 1;
      if (special) {
        if (!this.interiorsEnabled) this.physics.box(...this.#yRect(k, u, v, w, d, base, base + h));
        this.#recordShop(p0.x, base, p0.z, -k * (Math.PI / 2));
      } else this.#sideBox(k, u, base, v, w, h, d, brick);
      this.#sideBox(k, u, base + h, v, w + 0.3, 0.22, d + 0.3, trim, { solid: false });
      this.#sideBox(k, u, base + h + 0.2, v, w - 0.7, 0.04, d - 0.7, this.winter ? 0xe8edf0 : 0x5a5c5e, { solid: false });
      this.physics.box(...this.#yRect(k, u, v, w, d, base + h, base + h + 0.24));
      // Shop front.
      if (!special) this.#sideBox(k, u, base, front - 0.06, w - 0.5, 3, 0.16, trim, { solid: false });
      const yaw = -k * (Math.PI / 2);
      const face = (du, y, out, ww, hh, chance) => {
        if (special) return void r();
        const p = turn(k, u + du, front - out);
        this.#window(p.x, y, p.z, ww, hh, yaw, chance);
      };
      face(-w * 0.21, 1.55, 0.16, w * 0.4, 1.9, 0.9);
      face(w * 0.32, 1.55, 0.16, w * 0.2, 1.9, 0.9);
      if (!special) {
        this.#sideBox(k, u + w * 0.1, base, front - 0.17, 1.05, 2.3, 0.08, 0x3b2a20, { solid: false });
        const stripe = [0xc8452c, 0x2f6f5c, 0x31597a, 0xd8962c][(i + k * 3) % 4];
        const n = 9;
        for (let j = 0; j < n; j++) {
          const p = turn(k, u + (j - (n - 1) / 2) * ((w - 0.8) / n), front - 0.75);
          const g = new T.BoxGeometry((w - 0.8) / n, 0.07, 1.5).rotateX(0.38).rotateY(-k * (Math.PI / 2)).translate(p.x, 3.02, p.z);
          this.#add(g, j % 2 ? 0xf2ead8 : stripe);
        }
        const sp = turn(k, u, front - 0.2);
        this.signs.push({ text: SIGNS[(k * 6 + i) % SIGNS.length], x: sp.x, y: 3.85, z: sp.z, w: w - 1.2, yaw });
        this.#sideBox(k, u, 3.42, front - 0.08, w - 0.9, 0.86, 0.2, 0x24312f, { solid: false });
      }
      // Upstairs windows, front and back.
      const cols = 3 + (i % 2);
      for (let y = 5.4; y < h - 0.5; y += 2.5)
        for (let c = 0; c < cols; c++) {
          const du = (c - (cols - 1) / 2) * (w / cols);
          face(du, y, 0.03, 1.05, 1.45, 0.45);
          if (!special) this.#sideBox(k, u + du, y - 0.9, front - 0.1, 1.35, 0.12, 0.24, trim, { solid: false });
          const back = turn(k, u + du, front + d + 0.03);
          this.#window(back.x, y, back.z, 1.05, 1.45, yaw + Math.PI, 0.4);
        }
      // Roof clutter.
      if (r() < 0.7) this.#sideBox(k, u + (r() - 0.5) * 4, base + h + 0.2, v + 2 + r() * 2, 1.4, 1.1, 1.4, 0x8a9094, { mat: "steel" });
      if (r() < 0.6) this.#sideBox(k, u + 3, base + h + 0.2, v - 4, 0.8, 1.6, 0.8, 0x8f4536);
    });
  }

  /** Builds js/record-shop.js at a shop front, turned to face its street. */
  #recordShop(x, y, z, yaw) {
    const place = new T.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
    const shop = buildRecordShop(
      {
        rand: seeded(4501), // its own numbers, so stocking shelves can't move a tree
        geo: (g, color, mat) => this.#add(g.applyMatrix4(place), color, mat),
        glass: (gx, gy, gz, w, h) => this.panes.push(new T.PlaneGeometry(w, h).translate(gx, gy, gz).applyMatrix4(place)),
        sign: (s) => {
          const p = new T.Vector3(s.x, s.y, s.z).applyMatrix4(place);
          this.signs.push({ ...s, x: p.x, y: p.y, z: p.z, yaw });
        },
      },
      { winter: this.winter, interiors: this.interiorsEnabled },
    );
    if (this.interiorsEnabled) this.interiorPhysics.set(GROMMET_GROOVES_INTERIOR.id, installRoomPhysics(this.physics, GROMMET_GROOVES_INTERIOR));
    const { spinner } = shop;
    const tilt = new T.Group();
    tilt.position.set(spinner.x, spinner.y, spinner.z).applyMatrix4(place);
    tilt.rotation.set(spinner.tilt, yaw, 0, "YXZ");
    this.record = new T.Mesh(spinningRecord(spinner.radius), this.mats.inside);
    tilt.add(this.record);
    this.scene.add(tilt);
    const half = RECORD_SHOP.width / 2;
    this.dry = new T.Box3(new T.Vector3(-half, 0, -RECORD_SHOP.room.depth), new T.Vector3(half, RECORD_SHOP.height, 0)).applyMatrix4(place);
  }

  #attractions() {
    for (const attraction of ATTRACTIONS) {
      if (attraction.kind === "plot" || attraction.feature) continue; // they build their own
      const front = attraction.front;
      if (attraction.id !== RECORD_SHOP.id) {
        const out = front.z - Math.sign(front.z || 1) * 0.2;
        this.#box(front.x, attraction.signY - 0.45, out, 6.4, 0.9, 0.16, 0x24312f, { solid: false });
        this.signs.push({
          text: attraction.name,
          x: front.x,
          y: attraction.signY,
          z: out + (front.z < 0 ? 0.1 : -0.1),
          w: 5.6,
          yaw: attraction.facing,
        });
        for (const side of [-1, 1]) {
          const sx = front.x + side * 2.55;
          this.#box(sx, 3.55, out + (front.z < 0 ? 0.12 : -0.12), 0.58, 0.84, 0.34, 0x1f2a28, { solid: false });
          this.#box(sx, 3.7, out + (front.z < 0 ? 0.31 : -0.31), 0.4, 0.34, 0.06, 0xe6a92f, { solid: false });
        }
      }
      const standX = front.x + 3.35;
      const standZ = attraction.entrance.z;
      this.#box(standX, 0.15, standZ, 0.82, 1.05, 0.48, 0x24312f);
      this.#box(standX, 1.2, standZ, 0.92, 0.12, 0.58, 0xe6a92f, { solid: false });
      this.#box(standX, 1.32, standZ, 0.62, 0.42, 0.38, parseInt(attraction.color.slice(1), 16) || 0x31597a, { solid: false });
    }
  }

  #testPlot() {
    const center = CONSTRUCTION_PLOT.center;
    const span = CONSTRUCTION_PLOT.cellsX * CONSTRUCTION_PLOT.cellSize + 0.6;
    this.#box(center.x, 0.15, center.z, span, 0.12, span, 0x9a9484);
    const half = span / 2 - 0.25;
    const gate = 1.1;
    for (const [dx, dz] of [
      [-half, -half], [half, -half], [-half, half], [half, half],
      [0, -half], [-gate, half], [gate, half], [-half, 0], [half, 0],
    ]) {
      this.#box(center.x + dx, 0.27, center.z + dz, 0.18, 0.75, 0.18, 0x6b4a30, { solid: false });
    }
    const fenceTop = 1.07;
    const fenceThickness = 0.14;
    for (const s of [-1, 1]) {
      const x = center.x + s * half;
      this.#box(x, 0.95, center.z, 0.12, 0.12, span - 0.6, 0x6b4a30, { solid: false });
      this.physics.box(x - fenceThickness / 2, x + fenceThickness / 2, 0.15, fenceTop, center.z - half, center.z + half);
      const z = center.z + s * half;
      if (s < 0) {
        this.#box(center.x, 0.95, z, span - 0.6, 0.12, 0.12, 0x6b4a30, { solid: false });
        this.physics.box(center.x - half, center.x + half, 0.15, fenceTop, z - fenceThickness / 2, z + fenceThickness / 2);
      } else {
        for (const side of [-1, 1]) {
          const a = side * gate;
          const b = side * (span / 2 - 0.3);
          this.#box(center.x + (a + b) / 2, 0.95, z, Math.abs(b - a), 0.12, 0.12, 0x6b4a30, { solid: false });
          this.physics.box(center.x + Math.min(a, b), center.x + Math.max(a, b), 0.15, fenceTop, z - fenceThickness / 2, z + fenceThickness / 2);
        }
      }
    }
    this.#box(center.x, 2.25, center.z + 4.45, 4.8, 0.82, 0.16, 0x24312f, { solid: false });
    this.signs.push({
      text: "Experimental Test Plot",
      x: center.x,
      y: 2.66,
      z: center.z + 4.55,
      w: 4.4,
      yaw: 0,
    });
    this.#box(center.x + 4.6, 0.15, center.z + 3.4, 0.82, 1.05, 0.48, 0x24312f);
    this.#box(center.x + 4.6, 1.2, center.z + 3.4, 0.92, 0.12, 0.58, 0xe6a92f, { solid: false });

    this.cubeGeometry = new T.BoxGeometry(1, 1, 1);
    this.constructionMaterials = new Map();
    this.constructionGroup = new T.Group();
    this.constructionGroup.name = "construction";
    this.scene.add(this.constructionGroup);
    this.constructionPreview = null;
    this.previewMaterial = new T.MeshStandardMaterial({
      color: 0x6fd3ff,
      transparent: true,
      opacity: 0.45,
      roughness: 0.5,
      depthWrite: false,
    });

    const hatch = new T.Group();
    hatch.name = "hidden-cavern-hatch";
    const recess = new T.Mesh(
      new T.BoxGeometry(1.15, 0.08, 1.15),
      new T.MeshBasicMaterial({ color: 0x0a1014 }),
    );
    recess.position.y = CONSTRUCTION_PLOT.baseY + 0.06;
    const frameMat = new T.MeshStandardMaterial({ color: 0x6b4a30, roughness: 0.85 });
    const frameParts = [];
    for (const [w, d, x, z] of [
      [1.3, 0.12, 0, 0.62], [1.3, 0.12, 0, -0.62], [0.12, 1.3, 0.62, 0], [0.12, 1.3, -0.62, 0],
    ]) {
      const rail = new T.Mesh(new T.BoxGeometry(w, 0.16, d), frameMat);
      rail.position.set(x, CONSTRUCTION_PLOT.baseY + 0.2, z);
      frameParts.push(rail);
    }
    const glow = new T.Mesh(
      new T.BoxGeometry(1.02, 0.03, 1.02),
      new T.MeshBasicMaterial({ color: 0xe6a92f, transparent: true, opacity: 0.45 }),
    );
    glow.position.y = CONSTRUCTION_PLOT.baseY + 0.12;
    hatch.add(recess, ...frameParts, glow);
    hatch.position.set(CAVERN_HATCH.x, 0, CAVERN_HATCH.z);
    hatch.visible = false;
    this.hatch = hatch;
    this.scene.add(hatch);
  }

  /** Side-of-town rectangle as the arguments Physics.box takes. */
  #yRect(k, u, v, w, d, y0, y1) {
    const p = turn(k, u, v);
    const [dx, dz] = k & 1 ? [d, w] : [w, d];
    return [p.x - dx / 2, p.x + dx / 2, y0, y1, p.z - dz / 2, p.z + dz / 2];
  }

  #railway() {
    const green = 0x2f5a4b;
    const steps = 240;
    for (let i = 0; i < steps; i++) {
      const a = track((i / steps) * LOOP);
      const b = track(((i + 1.04) / steps) * LOOP);
      const off = (p, d, y) => [p.x - p.h.z * d, y, p.z + p.h.x * d];
      for (const d of [-1.05, 1.05]) {
        this.#bar(off(a, d, RAIL - 0.75), off(b, d, RAIL - 0.75), 0.06, 0.9, green);
        this.#bar(off(a, d, RAIL - 0.32), off(b, d, RAIL - 0.32), 0.36, 0.06, green);
        this.#bar(off(a, d, RAIL - 1.2), off(b, d, RAIL - 1.2), 0.36, 0.06, green);
        this.#bar(off(a, d * 0.75, RAIL), off(b, d * 0.75, RAIL), 0.08, 0.14, 0xa9adb0);
      }
      const mid = track(((i + 0.5) / steps) * LOOP);
      this.#bar(off(mid, -1.75, RAIL - 0.18), off(mid, 1.75, RAIL - 0.18), 0.3, 0.16, 0x6b4f38, "matte");
    }
    const bents = 40;
    for (let i = 0; i < bents; i++) {
      const p = track(((i + 0.5) / bents) * LOOP);
      const at = (d) => ({ x: p.x - p.h.z * d, z: p.z + p.h.x * d });
      const l = at(-2.9);
      const r = at(2.9);
      this.#bar([l.x, RAIL - 1.45, l.z], [r.x, RAIL - 1.45, r.z], 0.3, 0.5, green);
      for (const [e, s] of [[l, 1], [r, -1]]) {
        this.#box(e.x, 0, e.z, 0.32, RAIL - 1.2, 0.32, green, { mat: "steel" });
        this.#box(e.x, 0, e.z, 0.7, 0.3, 0.7, 0x9d9484, { solid: false });
        const k = at(s === 1 ? -1.8 : 1.8);
        this.#bar([e.x, RAIL - 2.7, e.z], [k.x, RAIL - 1.6, k.z], 0.14, 0.14, green);
      }
    }
    // You can walk the track. The train will scoop you up.
    this.physics.extraGround.push((x, z, feet) => (feet + 0.45 >= RAIL && trackDistance(x, z) < 1.8 ? RAIL : -Infinity));
  }

  #station(k) {
    const name = k ? "South Station" : "North Station";
    const green = 0x2f5a4b;
    this.#sideBox(k, 0, DECK - 0.25, 58.35, 40, 0.25, 4, 0x9a7a55);
    this.#sideBox(k, 0, DECK - 0.55, 58.35, 40, 0.3, 3.4, green, { mat: "steel", solid: false });
    this.#sideBox(k, 0, DECK, 60.15, 40, 0.02, 0.35, 0xf0c24a, { solid: false });
    for (const u of [-18, -9, 9, 18]) this.#sideBox(k, u, 0, 57, 0.3, DECK - 0.5, 0.3, green, { mat: "steel" });
    // Railing along the back, open where the roofs are close enough to jump to.
    for (const [a, b] of [[-15.5, 15.5], [-20, -19.4], [19.4, 20]]) {
      const w = b - a;
      this.#sideBox(k, (a + b) / 2, DECK + 0.95, 56.4, w, 0.08, 0.1, green, { mat: "steel", solid: false });
      this.#sideBox(k, (a + b) / 2, DECK + 0.5, 56.4, w, 0.05, 0.05, green, { mat: "steel", solid: false });
      for (let u = a; u <= b + 0.01; u += Math.max(w / Math.max(1, Math.round(w / 2)), 0.3))
        this.#sideBox(k, u, DECK, 56.4, 0.07, 1, 0.07, green, { mat: "steel", solid: false });
      this.physics.box(...this.#yRect(k, (a + b) / 2, 56.4, w, 0.12, DECK, DECK + 1));
    }
    // Canopy.
    for (const u of [-10, -3.3, 3.3, 10]) this.#sideBox(k, u, DECK, 57.2, 0.16, 3, 0.16, green, { mat: "steel" });
    this.#sideBox(k, 0, DECK + 3, 58, 24, 0.14, 3.2, 0xb84a30, { solid: false });
    this.#sideBox(k, 0, DECK + 2.86, 58, 24.2, 0.16, 3.4, 0xeadfc4, { solid: false });
    for (const u of [-6.6, 6.6]) {
      this.#sideBox(k, u, DECK + 0.4, 57, 3, 0.08, 0.55, 0x9a6b3f);
      for (const e of [-1.2, 1.2]) this.#sideBox(k, u + e, DECK, 57, 0.08, 0.4, 0.45, green, { mat: "steel", solid: false });
    }
    for (const u of [-6.6, 0, 6.6]) {
      const p = turn(k, u, 58.2);
      this.#box(p.x, DECK + 2.7, p.z, 0.5, 0.12, 0.5, 0xffffff, { mat: "glow", solid: false });
    }
    // The name board faces the train; a second one faces the street.
    this.#sideBox(k, 0, DECK + 1.75, 57.2, 5.2, 0.85, 0.08, 0x24312f, { solid: false });
    this.signs.push({ text: name, x: turn(k, 0, 57.26).x, y: DECK + 2.17, z: turn(k, 0, 57.26).z, w: 5, yaw: -k * (Math.PI / 2) + Math.PI });
    this.signs.push({ text: name, x: turn(k, 0, 57.14).x, y: DECK + 2.17, z: turn(k, 0, 57.14).z, w: 5, yaw: -k * (Math.PI / 2) });
    // Stairs at both ends.
    for (const s of [-1, 1]) {
      const top = turn(k, s * 20, 58);
      const foot = turn(k, s * 33.5, 58);
      this.#stair(foot.x, foot.z, 0.05, top.x, top.z, DECK, 2.6);
    }
  }

  #waterTower(cx, cz) {
    const steel = 0x7f9097;
    const red = 0xb84a30;
    const top = 20;
    const leg = 5;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        this.#bar([cx + sx * (leg + 0.6), 0, cz + sz * (leg + 0.6)], [cx + sx * 3.6, top, cz + sz * 3.6], 0.45, 0.45, steel);
        this.physics.box(cx + sx * 5.4 - 0.35, cx + sx * 5.4 + 0.35, 0, 4, cz + sz * 5.4 - 0.35, cz + sz * 5.4 + 0.35);
      }
    for (let i = 0; i < 4; i++) {
      const y0 = i * 5;
      const y1 = y0 + 5;
      const r0 = 5.6 - (y0 / top) * 2;
      const r1 = 5.6 - (y1 / top) * 2;
      for (let f = 0; f < 4; f++) {
        const p = (u, r, y) => {
          const q = turn(f, u * r, r);
          return [cx + q.x, y, cz + q.z];
        };
        this.#bar(p(-1, r0, y0), p(1, r1, y1), 0.12, 0.12, steel);
        this.#bar(p(1, r0, y0), p(-1, r1, y1), 0.12, 0.12, steel);
        this.#bar(p(-1, r1, y1), p(1, r1, y1), 0.22, 0.28, steel);
      }
      // One flight along each side, climbing 5 m, with a landing at the corner.
      const a = turn(i, -5.6, 7.4);
      const b = turn(i, 6.4, 7.4);
      this.#stair(cx + a.x, cz + a.z, i ? y0 : 0.15, cx + b.x, cz + b.z, y1, 1.8);
      const l = turn(i, 7.4, 7.4);
      const pad = i === 3 ? 3 : 2;
      this.#box(cx + l.x, y1 - 0.12, cz + l.z, pad, 0.12, pad, 0x6d757a, { mat: "steel" });
      const c = turn(i, 5.6 - (y1 / top) * 2, 5.6 - (y1 / top) * 2);
      this.#bar([cx + c.x, y1 - 0.2, cz + c.z], [cx + l.x, y1 - 0.2, cz + l.z], 0.16, 0.22, steel);
    }
    // Catwalk: a square ring with railings, open where you arrive.
    for (let f = 0; f < 4; f++) {
      const p = turn(f, 0, 6);
      const long = 14.4;
      this.#box(cx + p.x, top - 0.12, cz + p.z, f & 1 ? 2.4 : long, 0.12, f & 1 ? long : 2.4, 0x6d757a, { mat: "steel" });
      if (f === 3) continue;
      const from = f === 0 ? -5.2 : -7.15; // leave a gate at the top of the stairs
      const len = 7.15 - from;
      const q = turn(f, from + len / 2, 7.15);
      const [w, d] = f & 1 ? [0.08, len] : [len, 0.08];
      this.physics.box(cx + q.x - w / 2, cx + q.x + w / 2, top, top + 1.05, cz + q.z - d / 2, cz + q.z + d / 2);
      for (const y of [0.55, 1.05]) this.#box(cx + q.x, top + y - 0.06, cz + q.z, w, 0.06, d, red, { mat: "steel", solid: false });
      for (let u = from; u <= 7.2; u += len / 7) {
        const o = turn(f, u, 7.15);
        this.#box(cx + o.x, top, cz + o.z, 0.07, 1.05, 0.07, red, { mat: "steel", solid: false });
      }
    }
    this.#disc(cx, top, cz, 4.4, 7, 0xdcd6c4, "matte", 28);
    this.#disc(cx, top + 2.6, cz, 4.45, 1.9, red, "matte", 28);
    this.#add(new T.ConeGeometry(4.9, 2.6, 28).translate(cx, top + 8.3, cz), red);
    this.#disc(cx, top - 1.5, cz, 1.2, 1.5, 0xdcd6c4, "matte", 28, 4.4);
    this.#disc(cx, 0, cz, 0.45, top - 1, steel, "steel", 10);
    this.physics.box(cx - 3.1, cx + 3.1, top - 1, top + 9, cz - 3.1, cz + 3.1);
    this.physics.box(cx - 4.3, cx + 4.3, top - 0.5, top + 9, cz - 1.8, cz + 1.8);
    this.physics.box(cx - 1.8, cx + 1.8, top - 0.5, top + 9, cz - 4.3, cz + 4.3);
    this.physics.box(cx - 0.45, cx + 0.45, 0, top - 1, cz - 0.45, cz + 0.45);
    for (let f = 0; f < 4; f++) {
      const p = turn(f, 0, 4.52);
      this.signs.push({ text: "RIVET", x: cx + p.x, y: top + 3.55, z: cz + p.z, w: 5, yaw: -f * (Math.PI / 2) + Math.PI, bare: true });
    }
    this.towerTop = { x: cx, y: top, z: cz };
  }

  #pitch(cx, cz) {
    const w = 18;
    this.#add(new T.BoxGeometry(w, 0.04, w).translate(cx, 0.17, cz), 0x3f7d5c);
    const line = (x, z, dx, dz) => this.#add(new T.BoxGeometry(dx, 0.02, dz).translate(cx + x, 0.2, cz + z), 0xf2efe4);
    for (const s of [-1, 1]) {
      line(s * 8.6, 0, 0.12, 17.3);
      line(0, s * 8.6, 17.3, 0.12);
      const z = cz + s * 8.4;
      for (const x of [-2, 2]) this.#box(cx + x, 0.15, z, 0.14, 2.2, 0.14, 0xf2efe4, { mat: "steel" });
      this.#box(cx, 2.3, z, 4.14, 0.14, 0.14, 0xf2efe4, { mat: "steel" });
    }
    line(0, 0, 17.3, 0.12);
    this.#add(new T.RingGeometry(2.3, 2.42, 32).rotateX(-Math.PI / 2).translate(cx, 0.21, cz), 0xf2efe4);
    this.pitch = { x: cx, y: 0.2, z: cz };
  }

  #market(cx, cz) {
    const cloth = [0xc8452c, 0xe0a52e, 0x2f6f5c, 0x31597a];
    let i = 0;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = cx + sx * 5;
        const z = cz + sz * 5;
        this.#box(x, 0.15, z, 3.6, 1, 1.5, 0x9a6b3f);
        for (const px of [-1.8, 1.8]) for (const pz of [-1, 1]) this.#box(x + px, 0.15, z + pz, 0.1, 2.5, 0.1, 0xeadfc4);
        for (let j = 0; j < 6; j++) this.#box(x - 1.75 + j * 0.7, 2.65, z, 0.7, 0.1, 2.6, j % 2 ? 0xf2ead8 : cloth[i], {});
        for (let j = 0; j < 9; j++)
          this.#add(new T.IcosahedronGeometry(0.16, 0).translate(x - 1.4 + j * 0.35, 1.28, z + (j % 2 ? 0.3 : -0.3)), [0xd9482b, 0xe8a52b, 0x7fae45][(j + i) % 3], "facet");
        i++;
      }
    for (const [dx, dz, s] of [[0, 0, 1.1], [1.15, 0.2, 0.9], [0.3, 1.1, 0.8]]) this.#box(cx + dx, 0.15, cz + dz, s, s, s, 0xb08a58);
    this.#box(cx + 0.3, 1.25, cz + 0.1, 0.8, 0.8, 0.8, 0xc19a66);
  }

  #playground(cx, cz) {
    this.#add(new T.BoxGeometry(18, 0.04, 18).translate(cx, 0.17, cz), this.winter ? 0xdfe6e9 : 0xd9c08a);
    // A climbing frame made of I-beams and platforms.
    [[0, 0, 1], [3.2, 0, 2], [3.2, 3.2, 3], [0, 3.2, 4], [-3.2, 3.2, 5], [-3.2, 0, 6]].forEach(([x, z, h], i) => {
      const c = [0xc8452c, 0xe0a52e, 0x2f6f5c, 0x31597a][i % 4];
      this.#box(cx + x, 0.15 + h - 0.15, cz + z - 1.5, 2.4, 0.15, 2.4, c, { mat: "steel" });
      for (const px of [-1, 1]) for (const pz of [-1, 1]) this.#box(cx + x + px, 0.15, cz + z - 1.5 + pz, 0.14, h - 0.1, 0.14, 0x3a4248, { mat: "steel" });
    });
    this.#box(cx + 6, 0.15, cz - 5, 0.4, 0.5, 5, 0x9a6b3f);
    this.#box(cx - 6.5, 0.15, cz + 5.5, 2, 0.5, 2, 0x9a6b3f);
  }

  #houses(k) {
    const walls = [0xe8dcc0, 0xb9cbd0, 0xd8a58a, 0xc9d1a8, 0xe6c977, 0xcfc4d6];
    const roofs = [0x8a4a38, 0x4f5a63, 0x6b4a3a, 0x3f5a50];
    const r = this.rand;
    for (const [i, u] of [-52, -36, -20, 20, 36, 52].entries()) {
      const v = 84 + (i % 2) * 4;
      const w = 7 + r() * 2;
      const d = 7;
      const h = 3.4 + (i % 3) * 0.9;
      const wall = walls[(i + k * 2) % 6];
      const roof = this.winter ? 0xeef2f4 : roofs[(i + k) % 4];
      this.#sideBox(k, u, 0, v, w, h, d, wall);
      const yaw = -k * (Math.PI / 2);
      const p = turn(k, u, v);
      const gable = new T.CylinderGeometry(0.01, 1, 1, 4, 1).rotateY(Math.PI / 4).scale(((w + 1) / Math.SQRT2), 2.6, ((d + 1.2) / Math.SQRT2)).rotateY(yaw).translate(p.x, h + 1.3, p.z);
      this.#add(gable, roof, "facet");
      this.physics.box(...this.#yRect(k, u, v, w * 0.5, d * 0.5, h, h + 1.3));
      const front = v - d / 2;
      this.#sideBox(k, u, 0, front - 0.05, 1.1, 2.2, 0.1, 0x6a3b2a, { solid: false });
      this.#sideBox(k, u, 0, front - 0.7, 1.8, 0.16, 1.3, 0xb9b2a3);
      for (const s of [-1, 1]) {
        const q = turn(k, u + s * w * 0.31, front - 0.03);
        this.#window(q.x, 1.7, q.z, 1.2, 1.2, yaw, 0.7);
        const b = turn(k, u + s * w * 0.31, v + d / 2 + 0.03);
        this.#window(b.x, 1.7, b.z, 1.2, 1.2, yaw + Math.PI, 0.6);
      }
      this.#sideBox(k, u + w * 0.3, h, v + 1, 0.8, 2.6, 0.8, 0x8f4536);
      // Path, fence and mailbox.
      this.#sideBox(k, u, -0.02, (front + 67) / 2, 1.3, 0.06, front - 67, 0xb9b2a3, { solid: false });
      for (const s of [-1, 1]) this.#sideBox(k, u + s * (w / 2 + 0.6), 0, 73.5, 5.4, 0.8, 0.1, 0xf0ebdc);
      this.#sideBox(k, u + 1.4, 0, 69, 0.12, 1.1, 0.12, 0x6b4f38);
      this.#sideBox(k, u + 1.4, 1.1, 69, 0.3, 0.3, 0.5, 0xc8452c, { solid: false });
    }
  }

  #bridge() {
    const x0 = 78;
    const x1 = 102;
    const red = 0xb84a30;
    this.#box((x0 + x1) / 2, 0.1, 0, x1 - x0, 0.25, 7, 0x8a7355);
    const h = 5;
    const n = 6;
    const px = (i) => x0 + ((x1 - x0) * i) / n;
    for (const z of [-3.6, 3.6]) {
      this.#bar([x0, 0.3, z], [x1, 0.3, z], 0.3, 0.5, red);
      this.#bar([px(1), h, z], [px(n - 1), h, z], 0.3, 0.35, red);
      this.#bar([x0, 0.3, z], [px(1), h, z], 0.3, 0.35, red);
      this.#bar([x1, 0.3, z], [px(n - 1), h, z], 0.3, 0.35, red);
      for (let i = 1; i < n; i++) {
        this.#bar([px(i), 0.3, z], [px(i), h, z], 0.2, 0.22, red);
        this.#box(px(i), 0.55, z, 0.5, 0.5, 0.42, red, { mat: "steel", solid: false });
        if (i < n / 2) this.#bar([px(i), h, z], [px(i + 1), 0.3, z], 0.12, 0.16, red);
        else if (i > n / 2) this.#bar([px(i), h, z], [px(i - 1), 0.3, z], 0.12, 0.16, red);
      }
      this.physics.box(x0, x1, 0, 1.3, z - 0.15, z + 0.15);
      this.#bar([x0, 1.25, z * 0.96], [x1, 1.25, z * 0.96], 0.08, 0.08, 0xeadfc4);
    }
    for (let i = 1; i < n; i++) this.#bar([px(i), h, -3.6], [px(i), h, 3.6], 0.2, 0.25, red);
  }

  #trees() {
    const spots = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const [a, b] of [[9, 9], [20, 9], [9, 20], [20.5, 20.5], [14.5, 14.5]]) spots.push([sx * a, 0.2, sz * b, 0.9, this.rand() < 0.3]);
    let tries = 0;
    while (spots.length < 330 && tries++ < 4000) {
      const a = this.rand() * Math.PI * 2;
      const d = 72 + Math.pow(this.rand(), 0.7) * 110;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      const m = Math.max(Math.abs(x), Math.abs(z));
      if (m < 70 || Math.min(Math.abs(x), Math.abs(z)) < 9 || Math.abs(x - creekX(z)) < 8) continue;
      if (m < 96 && x < 70 && (Math.abs(z) > 70 ? Math.abs(x) < 62 : Math.abs(z) < 62)) continue; // yards
      if (spots.some((s) => Math.hypot(s[0] - x, s[2] - z) < 3.6)) continue;
      spots.push([x, terrain(x, z), z, 0.8 + this.rand() * 0.7, this.rand() < 0.62]);
    }
    const leaves = this.winter ? [0xdfe8ea, 0xc9d6d8, 0x9fb3ae] : this.month > 7 && this.month < 11 ? [0xc8702c, 0xd99a35, 0x9f4a2c] : [0x5f8a45, 0x71994c, 0x4d7a41];
    const pines = this.winter ? [0x5f8576, 0x7f9f94] : [0x2f5f45, 0x3a6d4c];
    // Trees in the way of a venue still take their turn with the random numbers,
    // so every other tree in town stays exactly where it was.
    const cleared = (x, z) =>
      this.venues.some(({ clear, clears, clearAt }) =>
        clearAt?.(x, z) ||
        (clear && Math.abs(x - clear.x) < clear.half && Math.abs(z - clear.z) < clear.half) ||
        clears?.some((c) => Math.abs(x - c.x) < c.half && Math.abs(z - c.z) < c.half),
      );
    for (const [x, y, z, s, pine] of spots) {
      const gone = cleared(x, z);
      const add = (...args) => gone || this.#add(...args);
      const pick = (list) => list[Math.floor(this.rand() * list.length)];
      if (pine) {
        add(new T.CylinderGeometry(0.16 * s, 0.22 * s, 1.2 * s, 6).translate(x, y + 0.6 * s, z), 0x6b4a30, "facet");
        for (let i = 0; i < 3; i++)
          add(new T.ConeGeometry((1.7 - i * 0.42) * s, 2.1 * s, 7).rotateY(i + x).translate(x, y + (1.9 + i * 1.25) * s, z), pick(pines), "facet");
      } else {
        add(new T.CylinderGeometry(0.15 * s, 0.24 * s, 2.4 * s, 6).translate(x, y + 1.2 * s, z), 0x6b4a30, "facet");
        const c = pick(leaves);
        add(new T.IcosahedronGeometry(1.5 * s, 1).scale(1, 0.85, 1).translate(x, y + 3.2 * s, z), c, "facet");
        add(new T.IcosahedronGeometry(1 * s, 1).translate(x + 0.8 * s, y + 2.7 * s, z + 0.5 * s), c, "facet");
      }
      if (!gone) this.physics.box(x - 0.25, x + 0.25, y, y + 2.6 * s, z - 0.25, z + 0.25);
    }
  }

  #lampPosts() {
    const spots = [];
    for (let k = 0; k < 4; k++) {
      for (const u of [-24, -8, 8, 24]) spots.push(turn(k, u, 24.8));
      for (const u of [-25, 25]) spots.push(turn(k, u, 35.4));
      for (const v of [42, 52, 76, 92]) if (!(k === 1 && v > 70)) for (const s of [-1, 1]) spots.push(turn(k, s * 5.4, v));
    }
    for (const { x, z } of spots) {
      const y = Math.max(Math.abs(x), Math.abs(z)) < 58 ? 0.15 : 0;
      this.#disc(x, y, z, 0.16, 0.5, 0x24312f, "steel", 8, 0.1);
      this.#disc(x, y, z, 0.06, 3.6, 0x24312f, "steel", 6);
      this.#disc(x, y + 3.6, z, 0.14, 0.42, 0xffffff, "glow", 6, 0.22);
      this.#disc(x, y + 4.02, z, 0.3, 0.2, 0x24312f, "steel", 6, 0.05);
      this.physics.box(x - 0.12, x + 0.12, y, y + 4, z - 0.12, z + 0.12);
      this.lamps.push([x, y, z]);
    }
  }

  // ---------- Assembly ----------

  #finish() {
    for (const { mat, list } of this.parts.values()) {
      const geometry = T.mergeGeometries(list, false);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const mesh = new T.Mesh(geometry, this.mats[mat]);
      mesh.castShadow = mat !== "glow" && mat !== "inside";
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      list.forEach((g) => g.dispose());
    }
    this.parts.clear();

    // Windows: one draw call for lit ones, one for dark ones.
    this.litGlass = new T.MeshStandardMaterial({ color: 0x8aa4ab, roughness: 0.2, metalness: 0.3, emissive: 0xffbd66, emissiveIntensity: 0 });
    const darkGlass = (this.darkGlass = new T.MeshStandardMaterial({ color: 0x5b737c, roughness: 0.2, metalness: 0.4 }));
    const dummy = new T.Object3D();
    for (const [list, mat] of [[this.windows.lit, this.litGlass], [this.windows.dark, darkGlass]]) {
      const im = new T.InstancedMesh(new T.BoxGeometry(1, 1, 0.08), mat, list.length);
      list.forEach(([x, y, z, w, h, yaw], i) => {
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(w, h, 1);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      this.scene.add(im);
    }

    // Clear shop glass, after the signs so lettering behind it still shows.
    this.shopGlass = shopGlassMaterial();
    const panes = new T.Mesh(T.mergeGeometries(this.panes, false), this.shopGlass);
    panes.name = "shop-glass";
    panes.renderOrder = 1;
    this.scene.add(panes);
    this.panes.forEach((g) => g.dispose());

    // Pools of light under the lamps, visible at night.
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, "rgba(255,196,110,.75)");
    grad.addColorStop(0.5, "rgba(255,180,90,.25)");
    grad.addColorStop(1, "rgba(255,170,80,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    this.poolMat = new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const pools = new T.InstancedMesh(new T.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), this.poolMat, this.lamps.length);
    this.lamps.forEach(([x, , z], i) => pools.setMatrixAt(i, new T.Matrix4().makeTranslation(x, 0.24, z)));
    this.scene.add((this.pools = pools));

    this.#paintSigns();
  }

  #paintSigns() {
    const cols = 2;
    const rows = Math.ceil(this.signs.length / cols);
    const W = 640;
    const H = 88;
    const c = document.createElement("canvas");
    c.width = W * cols;
    c.height = H * rows;
    const g = c.getContext("2d");
    g.textAlign = "center";
    g.textBaseline = "middle";
    const list = [];
    this.signs.forEach((s, i) => {
      const cx = (i % cols) * W;
      const cy = Math.floor(i / cols) * H;
      let size = 66;
      do g.font = `700 ${size}px "Barlow Condensed", sans-serif`;
      while (g.measureText(s.text).width > W - 40 && --size > 20);
      g.fillStyle = "#fff3d6";
      g.fillText(s.text, cx + W / 2, cy + H / 2 + 3);
      // Lettering on the water tank has no board, so trim it to the text.
      const cut = s.bare ? g.measureText(s.text).width + 16 : W;
      const h = Math.min(s.bare ? 1.7 : 0.78, (s.w * H) / cut);
      const w = (h * cut) / H;
      const q = new T.PlaneGeometry(w, h).rotateY(s.yaw).translate(s.x, s.y, s.z);
      const uv = q.attributes.uv;
      for (let v = 0; v < uv.count; v++) uv.setXY(v, (cx + W / 2 + (uv.getX(v) - 0.5) * cut) / c.width, 1 - (cy + (1 - uv.getY(v)) * H) / c.height);
      list.push(q);
    });
    const map = new T.CanvasTexture(c);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    this.signMat = new T.MeshStandardMaterial({ map, transparent: true, roughness: 0.8, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.2, depthWrite: false });
    this.scene.add(new T.Mesh(T.mergeGeometries(list), this.signMat));
  }

  #sky(touch) {
    this.sun = new T.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(touch ? 1024 : 2048);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -42;
    cam.right = cam.top = 42;
    cam.near = 10;
    cam.far = 220;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;
    this.hemi = new T.HemisphereLight(0xffffff, 0x8a7a60, 1);
    this.scene.add(this.sun, this.sun.target, this.hemi);
    this.scene.fog = new T.Fog(0xffffff, 60, 260);
    this.skyMat = new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { top: { value: new T.Color() }, low: { value: new T.Color() }, sun: { value: new T.Vector3() }, glow: { value: new T.Color() }, night: { value: 0 } },
      vertexShader: "varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }",
      fragmentShader: `varying vec3 d; uniform vec3 top, low, sun, glow; uniform float night;
        float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
        void main(){
          vec3 n = normalize(d);
          vec3 c = mix(low, top, pow(clamp(n.y, 0., 1.), .55));
          float s = max(dot(n, sun), 0.);
          c += glow * (pow(s, 6.) * .35 + smoothstep(.9992, .9996, s) * 3.);
          vec3 g = n * 130.;
          float star = step(.996, hash(floor(g))) * smoothstep(.22, .05, length(fract(g) - .5));
          c += night * star * smoothstep(.05, .4, n.y);
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`,
    });
    this.dome = new T.Mesh(new T.SphereGeometry(400, 24, 16), this.skyMat);
    this.dome.renderOrder = -1;
    this.scene.add(this.dome);
  }

  #rivets() {
    // [x, y, z]; y is the surface the rivet floats above.
    const t = this.towerTop;
    const at = (k, u, v, y) => {
      const p = turn(k, u, v);
      return [p.x, y, p.z];
    };
    const roof = (k, u, v) => {
      const p = turn(k, u, v);
      return [p.x, this.physics.ground(p.x, p.z, 30), p.z];
    };
    const spots = [
      [0, 0.15, 7.2], [23.5, 0.15, -23.5], [-14.5, 0.27, 12],
      [t.x + 6, t.y, t.z - 6], [t.x + 7.4, 10, t.z + 7.4],
      at(0, 0, 58.6, DECK), at(2, -13, 58.4, DECK), roof(0, 30, 45), roof(0, -20.6, 44),
      roof(2, 11.3, 44), roof(2, -30, 46), roof(2, 30, 43),
      [this.pitch.x + 7, 0.15, this.pitch.z - 7], [-48.2, 6.15, -46.5], [-44.7, 2.05, 45.1], [-52.5, 0.15, 52.5],
      [90, 0.35, 0], [creekX(20), terrain(creekX(20), 20), 20], [creekX(-60), terrain(creekX(-60), -60), -60],
      [112, terrain(112, 30), 30], at(3, 0, 114, terrain(-114, 0)), at(0, 44, 97, terrain(44, -97)), at(2, -44, 97, terrain(44, 97)),
      at(3, -28, 97, terrain(-97, 28)), at(1, 4.2, 62, 0.05), at(3, -26, 55.8, 0.15),
      [62, RAIL, 0], [-62, RAIL, 10],
    ];
    this.rivets = spots.map(([x, y, z], id) => {
      const g = new T.Group();
      const m = new T.MeshStandardMaterial({ color: 0xf5b52e, metalness: 0.8, roughness: 0.25, emissive: 0xc97a10, emissiveIntensity: 0.6 });
      const head = new T.Mesh(RIVET_HEAD, m);
      const shank = new T.Mesh(RIVET_SHANK, m);
      g.add(head, shank);
      g.position.set(x, y + 1, z);
      this.scene.add(g);
      return { id, group: g, x, y, z, taken: false };
    });
  }

  #snow(count) {
    const p = new Float32Array(count * 3);
    for (let i = 0; i < p.length; i++) p[i] = Math.random();
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(p, 3));
    this.snowMat = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { t: { value: 0 }, eye: { value: new T.Vector3() }, shade: { value: 1 }, dryMin: { value: this.dry.min }, dryMax: { value: this.dry.max }, dryTheatreMin: { value: this.dryTheatre?.min ?? this.dry.min }, dryTheatreMax: { value: this.dryTheatre?.max ?? this.dry.min } },
      vertexShader: `uniform float t; uniform vec3 eye, dryMin, dryMax, dryTheatreMin, dryTheatreMax; varying float a;
        void main(){
          vec3 size = vec3(60., 30., 60.);
          vec3 p = position * size;
          p.y -= t * (1.4 + position.x);
          p.x += sin(t * .7 + position.z * 40.) * 1.2;
          p = mod(p - eye, size) - size * .5 + eye;
          vec4 v = modelViewMatrix * vec4(p, 1.);
          a = smoothstep(32., 10., -v.z);
          if ((all(greaterThan(p, dryMin)) && all(lessThan(p, dryMax))) || (all(greaterThan(p, dryTheatreMin)) && all(lessThan(p, dryTheatreMax)))) a = 0.;
          gl_PointSize = clamp(90. / -v.z, 1.5, 9.);
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: "varying float a; uniform float shade; void main(){ float r = length(gl_PointCoord - .5); gl_FragColor = vec4(vec3(shade), a * .85 * smoothstep(.5, .25, r)); }",
    });
    const pts = new T.Points(g, this.snowMat);
    pts.frustumCulled = false;
    this.snow = pts;
    this.snowCount = count;
    this.scene.add(pts);
  }

  #constructionMesh(primitive, color, material = null, ghost = false) {
    const def = CONSTRUCTION_PLOT.primitives[primitive];
    if (!def) return null;
    let mat = material;
    if (!mat && ghost) mat = this.previewMaterial;
    if (!mat) {
      mat = this.constructionMaterials.get(color);
      if (!mat) {
        mat = new T.MeshStandardMaterial({ color: new T.Color(color), roughness: 0.8 });
        this.constructionMaterials.set(color, mat);
      }
    }
    const mesh = new T.Mesh(this.cubeGeometry, mat);
    mesh.scale.set(def.w, def.h, def.d);
    mesh.castShadow = !ghost;
    mesh.receiveShadow = !ghost;
    return mesh;
  }

  setConstructionObjects(objects = []) {
    if (!this.constructionGroup) return;
    for (const child of [...this.constructionGroup.children]) this.constructionGroup.remove(child);
    for (const object of objects ?? []) {
      const def = CONSTRUCTION_PLOT.primitives[object.primitive];
      if (!def) continue;
      const mesh = this.#constructionMesh(object.primitive, def.color);
      if (!mesh) continue;
      const cell = cellCenter(object.cellX, object.cellZ);
      mesh.position.set(cell.x, CONSTRUCTION_PLOT.baseY + def.h / 2, cell.z);
      mesh.rotation.y = (Number(object.rotation) * Math.PI) / 180;
      mesh.userData.objectId = object.id;
      if (this.surfaceLayer !== null) mesh.layers.set(this.surfaceLayer);
      this.constructionGroup.add(mesh);
    }
  }

  setConstructionPreview(preview = null) {
    if (!this.constructionPreview) {
      this.constructionPreview = new T.Mesh(this.cubeGeometry, this.previewMaterial);
      if (this.surfaceLayer !== null) this.constructionPreview.layers.set(this.surfaceLayer);
      this.scene.add(this.constructionPreview);
    }
    if (!preview) {
      this.constructionPreview.visible = false;
      return;
    }
    const def = CONSTRUCTION_PLOT.primitives[preview.primitive];
    if (!def) {
      this.constructionPreview.visible = false;
      return;
    }
    const cell = cellCenter(preview.cellX, preview.cellZ);
    this.constructionPreview.visible = true;
    this.constructionPreview.scale.set(def.w, def.h, def.d);
    this.constructionPreview.position.set(cell.x, CONSTRUCTION_PLOT.baseY + def.h / 2, cell.z);
    this.constructionPreview.rotation.y = (Number(preview.rotation) * Math.PI) / 180;
  }

  /**
   * Puts the whole town on camera layer 1, so it costs nothing to draw while
   * the camera is underground. Lights and people stay on layer 0.
   */
  useSurfaceLayer(extra = []) {
    this.surfaceLayer = 1;
    const lights = new Set([this.sun, this.sun.target, this.hemi]);
    for (const top of [...this.scene.children, ...extra])
      if (!lights.has(top)) top.traverse((o) => o.layers.set(1));
  }

  setUnderground(below) {
    this.underground = below === true;
  }

  setHatchVisible(visible) {
    if (this.hatch) this.hatch.visible = visible === true;
  }

  /** Apply device-quality controls without changing world geometry or physics. */
  setQuality({ shadowMapSize, snowScale } = {}) {
    if (this.sun && Number.isFinite(shadowMapSize) && shadowMapSize > 0) {
      const size = Math.round(shadowMapSize);
      if (this.sun.shadow.mapSize.x !== size) {
        this.sun.shadow.mapSize.setScalar(size);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
    }
    if (this.snow && Number.isFinite(snowScale)) {
      const count = Math.max(0, Math.min(this.snowCount, Math.round(this.snowCount * snowScale)));
      this.snow.geometry.setDrawRange(0, count);
    }
  }

  // ---------- Every frame ----------

  /** Time of day from 0 to 1 (0.5 is noon), the same for everyone. */
  static clock(now) {
    return (now / DAY) % 1;
  }

  update(now, eye, focus) {
    const day = World.clock(now);
    const angle = (day - 0.25) * Math.PI * 2;
    const height = Math.sin(angle) + 0.22; // a little more day than night
    const light = smooth(-0.12, 0.3, height);
    const dusk = Math.max(0, 1 - Math.abs(height - 0.12) / 0.34);
    const u = this.skyMat.uniforms;
    u.top.value.set("#0d1830").lerp(tmp.set(this.winter ? "#6f9cc0" : "#4a90cc"), light);
    u.low.value.set("#24304a").lerp(tmp.set(this.winter ? "#d3e0e8" : "#c4dfea"), light).lerp(tmp.set("#f0935c"), dusk * 0.7);
    u.glow.value.set("#ffd9a0").multiplyScalar(light);
    u.night.value = 1 - light;
    // By night the same light plays the moon, from the other side.
    const up = height > 0 ? 1 : -1;
    dir.set(Math.cos(angle) * up, Math.max(0.22, Math.abs(height)), 0.45).normalize();
    u.sun.value.copy(dir);
    this.sun.color.set("#8fa8e0").lerp(tmp.set("#fff0d8"), light).lerp(tmp.set("#ffab70"), dusk * 0.6 * light);
    this.sun.intensity = 1.2 + 1.8 * light - 0.8 * Math.max(0, 1 - Math.abs(height) / 0.08);
    this.hemi.intensity = 1.7 + 0.1 * light;
    this.hemi.color.set("#7f93c8").lerp(tmp.set("#dcebf5"), light);
    this.hemi.groundColor.set("#544c68").lerp(tmp.set("#a08f72"), light);
    this.scene.fog.color.copy(u.low.value);
    this.scene.fog.near = 60;
    this.scene.fog.far = 260;
    if (this.underground) {
      // The rock is lit by its own baked colours; this is only for the people in it.
      this.sun.intensity = 0;
      this.hemi.intensity = 1.5;
      this.hemi.color.set("#ffd9a4");
      this.hemi.groundColor.set("#3d4a63");
      this.scene.fog.color.set("#0a0d12");
      this.scene.fog.near = 14;
      this.scene.fog.far = 62;
      return { day, night: 1 };
    }
    // Snap the shadow area to a grid so edges don't crawl as you walk.
    const fx = Math.round(focus.x / 2) * 2;
    const fz = Math.round(focus.z / 2) * 2;
    this.sun.target.position.set(fx, focus.y, fz);
    this.sun.position.copy(dir).multiplyScalar(110).add(this.sun.target.position);
    this.dome.position.copy(eye);
    const night = 1 - smooth(0.1, 0.6, light);
    this.mats.glow.emissiveIntensity = 0.1 + night * 2.2;
    this.litGlass.emissiveIntensity = night * 1.5;
    this.mats.inside.emissiveIntensity = 0.3 + night * 0.55;
    const g = this.shopGlass.uniforms;
    g.sky.value.copy(u.low.value);
    g.sun.value.copy(dir);
    g.sunColor.value.copy(this.sun.color);
    g.day.value = light;
    this.record.rotation.y = -((now % 1.8) / 1.8) * Math.PI * 2; // 33 1/3 rpm
    this.signMat.emissiveIntensity = 0.12 + night * 0.7;
    this.poolMat.opacity = night * 0.8;
    this.pools.visible = night > 0.02;
    for (const r of this.rivets) {
      if (r.taken) continue;
      r.group.rotation.y = now * 1.6 + r.id;
      r.group.position.y = r.y + 1 + Math.sin(now * 2 + r.id) * 0.1;
    }
    if (this.star) this.star.rotation.y = now;
    if (this.snowMat) {
      this.snowMat.uniforms.t.value = now % 3600;
      this.snowMat.uniforms.eye.value.copy(eye);
      this.snowMat.uniforms.shade.value = 0.55 + 0.45 * light;
    }
    return { day, night };
  }
}

const tmp = new T.Color();
const dir = new T.Vector3();
const RIVET_HEAD = new T.SphereGeometry(0.27, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.12, 0);
const RIVET_SHANK = new T.CylinderGeometry(0.14, 0.14, 0.42, 12).translate(0, -0.09, 0);
const BULB = new T.IcosahedronGeometry(0.11, 0);
