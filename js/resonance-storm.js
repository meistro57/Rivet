// filename: js/resonance-storm.js
// The Resonance Storm: four pylons in the square, arcs that climb between them
// and a sky that answers. A picture only. It has no physics, sends nothing and
// can't hurt anyone, and it runs in the Graphics Lab, not in the live town.

import * as T from "../vendor/three.js";
import { STORM, boltSegments, stormFlash, stormLevel, stormStrikes } from "./cinematic-core.js";
import { BOLT_FRAGMENT, BOLT_VERTEX } from "./cinematic-shaders.js";

const HEIGHT = 15;
export const PYLONS = Object.freeze([[-15, -15], [15, -15], [15, 15], [-15, 15]].map(([x, z]) => Object.freeze({ x, y: 0.25, z })));
const ARC = new T.Color(0.62, 0.78, 1.7);
const MAX = 700; // segments drawn at once, across every bolt

export class ResonanceStorm {
  constructor(scene, seed = 70) {
    this.seed = seed;
    this.strikes = stormStrikes(seed, PYLONS.length);
    this.group = new T.Group();
    this.group.name = "resonance-storm";
    scene.add(this.group);
    this.#pylons();
    this.#bolts();
    this.time = 0;
    this.level = 0;
    this.lamps = PYLONS.map((p) => ({ x: p.x, y: HEIGHT + 0.6, z: p.z, power: 0, color: ARC.clone() }));
  }

  #pylons() {
    const parts = [];
    const add = (g, color) => {
      g = g.index ? g.toNonIndexed() : g;
      g.deleteAttribute("uv");
      const c = new T.Color(color);
      const n = g.attributes.position.count;
      g.setAttribute("color", new T.BufferAttribute(new Float32Array(n * 3).map((_, i) => [c.r, c.g, c.b][i % 3]), 3));
      parts.push(g);
    };
    const bar = (a, b, w, color) => {
      const from = new T.Vector3(...a);
      const to = new T.Vector3(...b);
      const m = new T.Matrix4().lookAt(from, to, Math.abs(to.y - from.y) > from.distanceTo(to) * 0.99 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0));
      add(new T.BoxGeometry(w, w, from.distanceTo(to)).applyMatrix4(m.setPosition(from.clone().add(to).multiplyScalar(0.5))), color);
    };
    const wide = (y) => 1.25 - (y / HEIGHT) * 0.85;
    const bays = 6;
    for (let i = 0; i < bays; i++) {
      const y0 = (i / bays) * (HEIGHT - 1.4);
      const y1 = ((i + 1) / bays) * (HEIGHT - 1.4);
      const r0 = wide(y0);
      const r1 = wide(y1);
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      corners.forEach(([x, z], k) => {
        const [u, v] = corners[(k + 1) % 4];
        bar([x * r0, y0, z * r0], [x * r1, y1, z * r1], 0.16, "#3d4a52");
        bar([x * r1, y1, z * r1], [u * r1, y1, v * r1], 0.09, "#4d5b63");
        bar([x * r0, y0, z * r0], [u * r1, y1, v * r1], 0.07, "#4d5b63");
      });
    }
    add(new T.BoxGeometry(3.4, 0.5, 3.4).translate(0, 0.1, 0), "#7d7a72");
    for (let i = 0; i < 5; i++) add(new T.TorusGeometry(0.62 - i * 0.07, 0.09, 8, 24).rotateX(Math.PI / 2).translate(0, HEIGHT - 1.5 + i * 0.27, 0), i % 2 ? "#b9743a" : "#d9955a");
    this.steel = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55 });
    this.pylonGeometry = T.mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    this.orbMat = new T.MeshStandardMaterial({ color: "#c8d6e6", roughness: 0.15, metalness: 0.7, emissive: ARC, emissiveIntensity: 0 });
    this.orbGeometry = new T.IcosahedronGeometry(0.62, 3);
    for (const p of PYLONS) {
      const body = new T.Mesh(this.pylonGeometry, this.steel);
      body.position.set(p.x, p.y, p.z);
      body.castShadow = body.receiveShadow = true;
      const orb = new T.Mesh(this.orbGeometry, this.orbMat);
      orb.position.set(p.x, HEIGHT + 0.6, p.z);
      this.group.add(body, orb);
    }
  }

  #bolts() {
    const g = new T.InstancedBufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.data = new T.InstancedInterleavedBuffer(new Float32Array(MAX * 7), 7).setUsage(T.DynamicDrawUsage);
    g.setAttribute("from", new T.InterleavedBufferAttribute(this.data, 3, 0));
    g.setAttribute("to", new T.InterleavedBufferAttribute(this.data, 3, 3));
    g.setAttribute("wide", new T.InterleavedBufferAttribute(this.data, 1, 6));
    g.instanceCount = 0;
    this.boltMat = new T.ShaderMaterial({
      vertexShader: BOLT_VERTEX, fragmentShader: BOLT_FRAGMENT, uniforms: { color: { value: new T.Color() }, pixel: { value: 0.002 } },
      transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
    });
    this.bolts = new T.Mesh(g, this.boltMat);
    this.bolts.frustumCulled = false;
    this.group.add(this.bolts);
  }

  #ends(s) {
    const a = PYLONS[s.from];
    const from = [a.x, HEIGHT + 0.6, a.z];
    if (s.to >= 0) return [from, [PYLONS[s.to].x, HEIGHT + 0.6, PYLONS[s.to].z]];
    return [[a.x + ((s.seed % 40) - 20), 62, a.z + (((s.seed >> 6) % 40) - 20)], from];
  }

  /** Puts everything where it belongs `t` seconds in. `calm` holds a steady glow: no flashes, no bolts, no flicker. */
  update(t, { calm = false, pixel = 0.002 } = {}) {
    this.time = t;
    this.level = stormLevel(t);
    this.flash = stormFlash(this.strikes, t, { calm });
    let n = 0;
    let heat = 0;
    const live = calm ? [] : this.strikes.filter((s) => t >= s.at && t - s.at < STORM.boltSeconds);
    for (const s of live) {
      const age = (t - s.at) / STORM.boltSeconds;
      heat = Math.max(heat, 1 - age);
      const [a, b] = this.#ends(s);
      const segments = boltSegments(a, b, s.seed + Math.floor(age * 3), { depth: s.to < 0 ? 6 : 5, branches: s.to < 0 ? 6 : 3 });
      const room = Math.min(segments.length, (MAX - n) * 7);
      this.data.array.set(segments.slice(0, room), n * 7);
      n += room / 7;
      this.strikeAt = b;
    }
    this.data.needsUpdate = n > 0;
    this.bolts.geometry.instanceCount = n;
    this.bolts.visible = n > 0;
    this.boltMat.uniforms.color.value.copy(ARC).multiplyScalar(4 + 14 * heat);
    this.boltMat.uniforms.pixel.value = pixel;
    const idle = this.level * (calm ? 0.5 : 0.42 + 0.12 * Math.sin(t * 3.1));
    this.orbMat.emissiveIntensity = idle * 2.4 + (calm ? 0 : heat * 5);
    this.lamps.forEach((l, i) => (l.power = idle * 1.3 + (live.some((s) => s.from === i || s.to === i) ? heat * 7 : 0)));
  }

  dispose() {
    this.group.removeFromParent();
    this.pylonGeometry.dispose();
    this.orbGeometry.dispose();
    this.bolts.geometry.dispose();
    for (const m of [this.steel, this.orbMat, this.boltMat]) m.dispose();
  }
}
