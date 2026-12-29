// filename: js/blast-pit.js
// Draws the Blast Pit (issue #72): the quarry, the throwing platform, the ground
// as it is now, and the show when a stick goes off. Rocks and dust are cosmetic,
// made separately in every browser and never sent. Both renderers draw it.

import * as T from "../vendor/three.js";
import { seeded } from "./cinematic-core.js";
import { nearBlend } from "./near-blend.js";
import { FINDS, FLIGHT_MS, PIT, PIT_GATE, PIT_RING, PLATFORM, cubicYards, feet, flight, pitBudget, pitIndex } from "./pit-core.js";
import { groundColor } from "./world.js";

const { x: X, z: Z, half: H, radius: R, cells: N, cell: CELL } = PIT;
const ROW = N + 1;
const { x: PX, z: PZ, floor: FLOOR, half: P } = PLATFORM;
const D = Math.SQRT1_2;
const TOWNWARD = (Math.PI * 3) / 4; // a sign turned this way faces town
const STEEL = 0x3c474e;
const BRASS = 0xc08a35;
const RUST = 0xa4552b;
const TIMBER = 0x7a5638;
const FAR = -Math.PI / 4 + Math.PI; // the side of the pit away from town
const WALL = 1.22; // the rock face reaches this far round, either way

const hash = (a, b = 0) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Layers in the ground, from the top: [how deep it starts, colour]. */
const LAYERS = [[0.06, "#5b4532"], [0.75, "#a5683a"], [1.7, "#c79c63"], [2.5, "#a85a3c"], [3.3, "#d0b184"], [4.1, "#7d8790"], [5.1, "#55616e"], [6.1, "#3b4552"]].map(([d, c]) => [d, new T.Color(c)]);
function layerColor(out, down, x, z) {
  const wavy = down + 0.16 * Math.sin(x * 0.55 + z * 0.3) + 0.1 * Math.sin(z * 0.9 - x * 0.2);
  let c = LAYERS[0][1];
  for (const [d, color] of LAYERS) if (wavy >= d) c = color;
  return out.copy(c);
}

// ---------- The quarry ----------

/** A block of rock with a broken face. Corners that meet stay together. */
function rock(w, h, d, seed) {
  const g = new T.BoxGeometry(w, h, d, 2, 2, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = Math.round(x * 7) + Math.round(y * 5) * 31 + Math.round(z * 3) * 101 + seed * 977;
    p.setXYZ(i, x + (hash(k, 1) - 0.5) * 0.4, y + (hash(k, 2) - 0.5) * 0.24, z + (hash(k, 3) - 0.5) * 0.45);
  }
  return g;
}

function build(kit) {
  const { add, box, bar, solid, ramp, ground } = kit;
  const round = (a, r) => [X + Math.cos(a) * r, Z + Math.sin(a) * r];

  // The platform, with a ramp from each street.
  box(PX, -0.6, PZ, P * 2, FLOOR + 0.6, P * 2, 0x8f8a80);
  add(new T.BoxGeometry(P * 2 + 0.24, 0.16, P * 2 + 0.24).translate(PX, FLOOR - 0.12, PZ), 0x5d6468);
  for (const k of [0, 1]) {
    const run = 2.8;
    const slope = Math.atan2(FLOOR, run);
    const g = new T.BoxGeometry(2.4, 0.18, Math.hypot(run, FLOOR) + 0.1).rotateX(-slope);
    const mid = P + run / 2;
    add((k ? g : g.rotateY(-Math.PI / 2)).translate(k ? PX : PX + mid, FLOOR / 2 - 0.08, k ? PZ - mid : PZ), 0x9aa09c);
    if (k) ramp(PX - 1.2, PX + 1.2, PZ - P - run, PZ - P, "z", 0, FLOOR);
    else ramp(PX + P, PX + P + run, PZ - 1.2, PZ + 1.2, "x", FLOOR, 0);
  }
  const rail = (x0, z0, x1, z1, y) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.6));
    for (const up of [0.55, 1.05]) bar([x0, y + up, z0], [x1, y + up, z1], 0.07, 0.07, up > 1 ? BRASS : STEEL);
    for (let i = 0; i <= n; i++) bar([x0 + ((x1 - x0) * i) / n, y, z0 + ((z1 - z0) * i) / n], [x0 + ((x1 - x0) * i) / n, y + 1.1, z0 + ((z1 - z0) * i) / n], 0.08, 0.08, STEEL);
    solid(Math.min(x0, x1) - 0.06, Math.max(x0, x1) + 0.06, y, y + 1.15, Math.min(z0, z1) - 0.06, Math.max(z0, z1) + 0.06);
  };
  const e = P - 0.1;
  for (const s of [-1, 1]) {
    rail(PX + e, PZ + s * 1.3, PX + e, PZ + s * e, FLOOR);
    rail(PX + s * 1.3, PZ - e, PX + s * e, PZ - e, FLOOR);
  }
  // Towards the pit, a steel blast shield in warning stripes instead of a rail.
  for (const k of [0, 1]) {
    const across = (u, y, w, h, thick, color) => add((k ? new T.BoxGeometry(w, h, thick) : new T.BoxGeometry(thick, h, w)).translate(k ? PX + u : PX - e, y, k ? PZ + e : PZ + u), color, "steel");
    across(0, FLOOR + 0.5, P * 2, 1, 0.12, STEEL);
    across(0, FLOOR + 1.04, P * 2 + 0.1, 0.1, 0.2, BRASS);
    for (let i = 0; i < 8; i++) across(-P + 0.3 + i * 0.6, FLOOR + 0.8, 0.3, 0.22, 0.14, i % 2 ? 0xe6a92f : 0x23282b);
    if (k) solid(PX - P, PX + P, FLOOR, FLOOR + 1.1, PZ + e - 0.08, PZ + e + 0.08);
    else solid(PX - e - 0.08, PX - e + 0.08, FLOOR, FLOOR + 1.1, PZ - P, PZ + P);
  }
  // A crate of sticks, a plunger that isn't wired to anything, and a warning light.
  const [cx, cz] = [PX - 1.7, PZ - 1.35];
  add(new T.BoxGeometry(1, 0.62, 0.75).translate(cx, FLOOR + 0.31, cz), TIMBER);
  for (const s of [-0.38, 0.38]) add(new T.BoxGeometry(1.06, 0.1, 0.06).translate(cx, FLOOR + 0.31, cz + s), 0x4f3826);
  for (let i = 0; i < 12; i++) add(new T.CylinderGeometry(0.055, 0.055, 0.5, 8).rotateX((hash(i) - 0.5) * 0.3).rotateZ((hash(i, 4) - 0.5) * 0.3).translate(cx - 0.34 + (i % 6) * 0.135, FLOOR + 0.72, cz - 0.14 + Math.floor(i / 6) * 0.26), i % 4 ? 0xd8402a : 0xe86a3a);
  solid(cx - 0.5, cx + 0.5, FLOOR, FLOOR + 0.9, cz - 0.38, cz + 0.38);
  const [bx, bz] = [PX + 1.35, PZ + 1.7];
  add(new T.BoxGeometry(0.55, 0.62, 0.45).translate(bx, FLOOR + 0.31, bz), 0xb03622);
  add(new T.CylinderGeometry(0.03, 0.03, 0.44, 6).translate(bx, FLOOR + 0.82, bz), STEEL, "steel");
  add(new T.CylinderGeometry(0.035, 0.035, 0.52, 6).rotateZ(Math.PI / 2).translate(bx, FLOOR + 1.04, bz), 0x23282b, "steel");
  solid(bx - 0.28, bx + 0.28, FLOOR, FLOOR + 0.8, bz - 0.23, bz + 0.23);
  add(new T.CylinderGeometry(0.06, 0.08, 2.9, 8).translate(PX - 2.1, FLOOR + 1.45, PZ + 2.1), STEEL, "steel");

  // The name over the way in.
  const post = (s) => [PX + 5 * D + s * D, PZ - 5 * D + s * D];
  for (const s of [-1.95, 1.95]) {
    const [px, pz] = post(s);
    add(new T.CylinderGeometry(0.09, 0.12, 4.5, 8).translate(px, 2.25, pz), STEEL, "steel");
    solid(px - 0.13, px + 0.13, 0, 4.5, pz - 0.13, pz + 0.13);
  }
  const [nx, nz] = post(0);
  add(new T.BoxGeometry(4.4, 0.95, 0.14).rotateY(TOWNWARD).translate(nx, 4.3, nz), 0x3a2418, "steel");
  add(new T.BoxGeometry(4.54, 0.09, 0.2).rotateY(TOWNWARD).translate(nx, 4.81, nz), BRASS, "steel");
  for (const s of [-1, 1]) kit.sign({ text: "The Blast Pit", x: nx + s * Math.sin(TOWNWARD) * 0.09, y: 4.32, z: nz + s * Math.cos(TOWNWARD) * 0.09, w: 4, yaw: s > 0 ? TOWNWARD : TOWNWARD + Math.PI });
  for (const [px, pz] of [[PX + P + 0.5, PZ + 1.9], [PX - 1.9, PZ - P - 0.5]]) {
    const y = ground(px, pz);
    kit.disc(px, y, pz, 0.08, 3.6, STEEL, "steel", 8);
    kit.disc(px, y + 3.6, pz, 0.14, 0.42, 0xffffff, "glow", 6, 0.22);
    kit.disc(px, y + 4.02, pz, 0.3, 0.2, STEEL, "steel", 6, 0.05);
    solid(px - 0.12, px + 0.12, y, y + 4, pz - 0.12, pz + 0.12);
    kit.lamp(px, y, pz);
  }

  // Railing round the near side, with a gap to walk through.
  const ring = R + 0.42;
  const gap = (a) => Math.abs(Math.atan2(Math.sin(a - PIT_GATE.angle), Math.cos(a - PIT_GATE.angle))) < PIT_GATE.half;
  const from = FAR + WALL - 0.06;
  const to = FAR - WALL + 0.06 + Math.PI * 2;
  const at = (a, up) => {
    const [x, z] = round(a, ring);
    return [x, ground(x, z) + up, z];
  };
  const steps = 26;
  for (let i = 0; i <= steps; i++) {
    const a = from + ((to - from) * i) / steps;
    const b = from + ((to - from) * (i + 1)) / steps;
    if (!gap(a)) bar(at(a, -0.2), at(a, 1.1), 0.09, 0.09, STEEL);
    if (i < steps && !gap(a) && !gap(b)) for (const up of [0.55, 1.05]) bar(at(a, up), at(b, up), 0.07, 0.07, up > 1 ? 0xe6a92f : STEEL);
  }
  for (let a = from; a <= to; a += 0.035) {
    if (gap(a)) continue;
    const [x, y, z] = at(a, 0);
    solid(x - 0.23, x + 0.23, y - 0.5, y + 1.1, z - 0.23, z + 0.23);
  }
  for (const s of [-1, 1]) {
    const [x, y, z] = at(PIT_GATE.angle + s * (PIT_GATE.half + 0.03), 0);
    add(new T.BoxGeometry(0.24, 1.7, 0.24).translate(x, y + 0.75, z), 0xe6a92f, "steel");
    add(new T.BoxGeometry(0.26, 0.24, 0.26).translate(x, y + 1.05, z), 0x23282b, "steel");
    solid(x - 0.14, x + 0.14, y, y + 1.6, z - 0.14, z + 0.14);
  }

  // The rock face behind, in two benches.
  const stone = [0xa77c52, 0xb98d5e, 0x8f6a4a, 0xa05f42, 0x9b8a72];
  const blocks = 17;
  for (let i = 0; i < blocks; i++) {
    const a = FAR - WALL + (WALL * 2 * (i + 0.5)) / blocks;
    const [x, z] = round(a, R + 1.55);
    const y = ground(x, z) - 0.6;
    const h = 2.7 + hash(i, 1) * 1.1;
    const turn = Math.PI / 2 - a;
    add(rock(2.35, h, 2.2, i).rotateY(turn).translate(x, y + h / 2, z), stone[i % 5], "facet");
    add(rock(2.3, 0.5, 2.25, i + 40).rotateY(turn).translate(x, y + h * 0.45, z), stone[(i + 2) % 5], "facet");
    solid(x - 1.05, x + 1.05, y, y + h, z - 1.05, z + 1.05);
    const [x2, z2] = round(a + 0.05, R + 2.9);
    const h2 = h + 1.5 + hash(i, 2) * 2.2;
    add(rock(2.6, h2, 2, i + 80).rotateY(turn).translate(x2, y + h2 / 2, z2), stone[(i + 3) % 5], "facet");
    solid(x2 - 1, x2 + 1, y, y + h2, z2 - 1, z2 + 1);
    if (kit.winter) {
      add(rock(2.2, 0.26, 1.5, i + 120).rotateY(turn).translate(x, y + h + 0.06, z), 0xe6ecef, "facet");
      add(rock(2.5, 0.3, 1.9, i + 160).rotateY(turn).translate(x2, y + h2 + 0.08, z2), 0xdfe7eb, "facet");
    }
  }

  // An old derrick, left over from when this was honest work.
  const [mx, mz] = round((-112 * Math.PI) / 180, R + 3.2);
  const my = ground(mx, mz);
  const tip = [X - 3.6, my + 9.2, Z - 7.2];
  add(new T.CylinderGeometry(0.2, 0.28, 10.5, 9).translate(mx, my + 5.25, mz), TIMBER);
  bar([mx, my + 1.4, mz], tip, 0.3, 0.34, TIMBER, "matte");
  for (const k of [0.35, 0.7]) bar([mx, my + 10.3, mz], [mx + (tip[0] - mx) * k, my + 1.4 + (tip[1] - my - 1.4) * k, mz + (tip[2] - mz) * k], 0.05, 0.05, 0x23282b);
  bar([mx, my + 10.3, mz], tip, 0.06, 0.06, 0x23282b);
  bar(tip, [tip[0], my + 4.9, tip[2]], 0.05, 0.05, 0x23282b);
  add(new T.CylinderGeometry(0.75, 0.5, 0.95, 10).translate(tip[0], my + 4.2, tip[2]), RUST, "steel");
  add(new T.TorusGeometry(0.75, 0.07, 6, 16).rotateX(Math.PI / 2).translate(tip[0], my + 4.68, tip[2]), STEEL, "steel");
  for (const a of [-2.7, -1.5, 0.1]) bar([mx, my + 10.3, mz], [mx + Math.cos(a) * 4.4, ground(mx + Math.cos(a) * 4.4, mz + Math.sin(a) * 4.4), mz + Math.sin(a) * 4.4], 0.04, 0.04, 0x23282b);
  add(new T.CylinderGeometry(0.42, 0.42, 1.1, 12).rotateZ(Math.PI / 2).translate(mx + 0.2, my + 0.85, mz - 0.75), RUST, "steel");
  box(mx, my - 0.2, mz, 1.7, 0.5, 1.7, TIMBER);
  solid(mx - 0.3, mx + 0.3, my, my + 9, mz - 0.3, mz + 0.3);

  // What's down there. It all sits under the ground until someone digs that far.
  for (const f of FINDS) {
    const [x, z] = [X + f.x, Z + f.z];
    const top = ground(x, z) - f.down;
    const y = top - f.h / 2;
    solid(x - f.w / 2, x + f.w / 2, top - f.h, top, z - f.d / 2, z + f.d / 2);
    if (f.id === "girder") {
      for (const s of [-1, 1]) add(new T.BoxGeometry(f.w, 0.08, f.d).translate(x, y + s * (f.h / 2 - 0.04), z), 0x9a4a2a, "steel");
      add(new T.BoxGeometry(f.w, f.h - 0.1, 0.07).translate(x, y, z), 0x8a4024, "steel");
      for (let i = 0; i < 10; i++) for (const s of [-1, 1]) add(new T.IcosahedronGeometry(0.05, 0).translate(x - f.w / 2 + 0.2 + i * 0.355, y + f.h / 2, z + s * 0.16), 0xc27a4a, "steel");
    } else if (f.id === "wheel") {
      const c = [x, top - 0.95, z];
      add(new T.TorusGeometry(0.85, 0.11, 8, 28).translate(...c), 0x59656d, "steel");
      add(new T.CylinderGeometry(0.2, 0.2, 0.4, 12).rotateX(Math.PI / 2).translate(...c), 0x59656d, "steel");
      for (let i = 0; i < 8; i++) add(new T.BoxGeometry(0.09, 0.8, 0.1).translate(0, 0.42, 0).rotateZ((i / 8) * Math.PI * 2).translate(...c), 0x7a868d, "steel");
    } else if (f.id === "shell") {
      for (let i = 0; i < 34; i++) {
        const k = 1 - i / 40;
        const a = i * 0.42;
        add(new T.IcosahedronGeometry(0.26 * k * k + 0.05, 1).scale(1, 0.9, 1).translate(x + Math.cos(a) * 0.72 * k, top - 0.24, z + Math.sin(a) * 0.72 * k), i % 2 ? 0xe4d3ad : 0xc9ae7c);
      }
    } else {
      add(new T.SphereGeometry(1.2, 22, 9, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 1).translate(x, top - 0.96, z), 0xf2b134, "steel");
      add(new T.CylinderGeometry(1.24, 1.24, 0.12, 22).translate(x, top - 1.0, z), 0xb97d1c, "steel");
      add(new T.CylinderGeometry(0.62, 0.62, 2.4, 16).translate(x, top - 2.2, z), 0xd99a2b, "steel");
    }
  }
}

/** The place itself. `field` is the PitField everyone walks on. */
export const pitVenue = (field) =>
  Object.freeze({
    clear: Object.freeze({ x: X, z: Z, half: H + 4 }),
    dig: Object.freeze({ x0: X - H, x1: X + H, z0: Z - H, z1: Z + H, height: (x, z) => field.height(x, z) }),
    build,
  });

// ---------- The show ----------

const SLOTS = 3; // blasts with dust in the air at once; a fourth takes over the oldest
const LIFE = 9;

const CLOUD_VERTEX = `
attribute vec4 seed;
attribute vec3 kind; // which blast, 0 dust or 1 dirt, and how much of the budget must be on for it
uniform vec4 blast[${SLOTS}];
uniform vec4 soil[${SLOTS}];
uniform vec2 amount;
uniform float calm;
uniform vec3 ambient, sun;
varying vec4 tone;
varying vec3 at;
void main(){
  int slot = int(kind.x + .5);
  vec4 b = blast[0], s = soil[0];
  ${Array.from({ length: SLOTS - 1 }, (_, i) => `if (slot == ${i + 1}) { b = blast[${i + 1}]; s = soil[${i + 1}]; }`).join("\n  ")}
  float age = b.w;
  float a = seed.x * 6.2831853;
  vec2 way = vec2(cos(a), sin(a));
  vec3 p; float size, show;
  if (kind.y < .5) {
    float skirt = step(.45, seed.y);
    float push = 1. - exp(-age * 2.1);
    float reach = mix(1.4 + 2.6 * seed.z, 3.8 + 6.2 * seed.z, skirt) * push;
    float rise = mix((3. + 7.5 * seed.w) * push + .35 * age, .3 + .16 * age, skirt);
    size = mix(.75, 1.25, seed.w) * (.6 + 2.6 * push + .3 * age);
    p = vec3(b.x + way.x * reach + .35 * age * (.6 + seed.w), b.y + rise + size * .25, b.z + way.y * reach * .92 - .2 * age);
    float last = mix(4.5, ${LIFE.toFixed(1)}, seed.w);
    show = smoothstep(0., .12, age) * pow(max(0., 1. - age / last), 1.4) * mix(.8, .62, skirt);
  } else {
    float v = 3.2 + 5.8 * seed.z;
    vec3 u = vec3(way.x * v * .42, v * (.75 + .6 * seed.w), way.y * v * .42);
    p = vec3(b.x, b.y + .2, b.z) + u * age - vec3(0., 6.2 * age * age, 0.);
    size = .05 + .11 * seed.w * seed.w;
    show = step(age, 2.6) * .95;
  }
  show *= step(kind.z, kind.y < .5 ? amount.x : amount.y) * step(.0001, age);
  vec3 light = ambient * .9 + sun * mix(.35, .75, seed.w);
  vec3 hot = vec3(1.9, .75, .18) * exp(-age * 7.) * (1. - calm);
  tone = vec4(s.rgb * light * mix(.8, 1.15, seed.z) + hot * (1. - kind.y), show);
  at = vec3(position.xy * 2., seed.w * 17. + kind.y * 100.);
  vec4 v = modelViewMatrix * vec4(p, 1.);
  float turn = seed.z * 6.28 + age * (seed.w - .5) * .6;
  v.xy += mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy * size * 2.;
  gl_Position = show < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * v;
}`;
const CLOUD_FRAGMENT = `
varying vec4 tone; varying vec3 at;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1., 0.)), f.x), mix(h(i + vec2(0., 1.)), h(i + 1.), f.x), f.y); }
void main(){
  float r = length(at.xy);
  float a;
  if (at.z > 90.) a = step(abs(at.x) + abs(at.y) * .8, .9);
  else {
    vec2 q = at.xy * 1.7 + at.z;
    float puff = n(q) * .6 + n(q * 2.3) * .4;
    a = smoothstep(1., .15, r + (puff - .5) * .75);
    a *= .6 + .6 * puff;
  }
  if (a * tone.a < .004) discard;
  gl_FragColor = vec4(tone.rgb * (at.z > 90. ? 1. : .86 + .2 * at.y), min(1., a * tone.a));
  #include <colorspace_fragment>
}`;

const tmpColor = new T.Color();
const LAMP = new T.Color("#ffb45c");

/** A flat ring that lies on the ground, however bumpy it is. */
function drapedRing(inner, outer, material, steps = 56) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(new Float32Array((steps + 1) * 6), 3));
  const index = [];
  for (let i = 0; i < steps; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  g.setIndex(index);
  const mesh = new T.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.lay = (x, z, ground) => {
    const p = g.attributes.position;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      for (const [k, r] of [inner, outer].entries()) {
        const [px, pz] = [x + Math.cos(a) * r, z + Math.sin(a) * r];
        p.setXYZ(i * 2 + k, px, ground(px, pz) + 0.09, pz);
      }
    }
    p.needsUpdate = true;
  };
  return mesh;
}

export class PitView {
  constructor(scene, { touch = false, field, material, ground, winter = false }) {
    Object.assign(this, { touch, field, ground, winter, lamps: [], slot: 0, seen: -1, laid: "", boardText: "" });
    this.group = new T.Group();
    this.group.name = "blast-pit";
    scene.add(this.group);
    this.#earth(material);
    this.#sticks();
    this.#rocks();
    this.#cloud();
    this.#board();
    this.setQuality("medium");
    this.redraw();
  }

  // ---------- The ground ----------

  #earth(material) {
    this.index = pitIndex();
    const n = this.index.length;
    const g = new T.BufferGeometry();
    for (const k of ["position", "normal", "color"]) g.setAttribute(k, new T.BufferAttribute(new Float32Array(n * 3), 3));
    this.smooth = new Float32Array(ROW * ROW * 3);
    this.earth = new T.Mesh(g, material);
    this.earth.name = "blast-pit-ground";
    this.earth.castShadow = this.earth.receiveShadow = true;
    this.earth.frustumCulled = true;
    g.boundingSphere = new T.Sphere(new T.Vector3(X, -2, Z), H * 1.6);
    g.boundingBox = new T.Box3(new T.Vector3(X - H, -8, Z - H), new T.Vector3(X + H, 4, Z + H));
    this.group.add(this.earth);
  }

  /** Copies the field into the mesh. Cheap enough to do whole, and only ever done after a blast. */
  redraw() {
    const { field, index, smooth } = this;
    if (this.seen === field.version) return;
    this.seen = field.version;
    const { h, base } = field;
    const y = (i, j) => h[Math.min(N, Math.max(0, i)) + Math.min(N, Math.max(0, j)) * ROW] / 1000;
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        // Along the edge, ask the town for the slope so the seam can't be seen.
        const [x, z] = [X - H + i * CELL, Z - H + j * CELL];
        const edge = i === 0 || j === 0 || i === N || j === N;
        const e = edge ? 2.8 : CELL;
        const nx = edge ? this.ground(x - e, z) - this.ground(x + e, z) : y(i - 1, j) - y(i + 1, j);
        const nz = edge ? this.ground(x, z - e) - this.ground(x, z + e) : y(i, j - 1) - y(i, j + 1);
        const l = Math.hypot(nx, 2 * e, nz);
        smooth.set([nx / l, (2 * e) / l, nz / l], (i + j * ROW) * 3);
      }
    const { position: p, normal: m, color: c } = this.earth.geometry.attributes;
    const v = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
    const face = new T.Vector3();
    const side = new T.Vector3();
    for (let t = 0; t < index.length; t += 3) {
      let down = 0;
      for (let k = 0; k < 3; k++) {
        const q = index[t + k];
        v[k].set(X - H + (q % ROW) * CELL, h[q] / 1000, Z - H + Math.floor(q / ROW) * CELL);
        down += (base[q] - h[q]) / 3000;
      }
      face.subVectors(v[1], v[0]).cross(side.subVectors(v[2], v[0])).normalize();
      const [mx, mz] = [(v[0].x + v[1].x + v[2].x) / 3, (v[0].z + v[1].z + v[2].z) / 3];
      // Both halves of a square share a layer, nudged a little, so edges break like rock and not like a saw.
      const square = Math.floor(t / 6);
      const corner = index[t - (t % 6)];
      const under = (base[corner] - h[corner] + base[corner + 1] - h[corner + 1] + base[corner + ROW] - h[corner + ROW] + base[corner + ROW + 1] - h[corner + ROW + 1]) / 4000 + (hash(square, 3) - 0.5) * 0.34;
      const dug = down > 0.05 || down < -0.03; // loose dirt thrown up on the bank counts too
      for (let k = 0; k < 3; k++) {
        const q = index[t + k];
        p.setXYZ(t + k, v[k].x, v[k].y, v[k].z);
        if (dug) m.setXYZ(t + k, face.x, face.y, face.z);
        else m.setXYZ(t + k, smooth[q * 3], smooth[q * 3 + 1], smooth[q * 3 + 2]);
        // The lip blends by corner into the grass or snow round it.
        const deep = (base[q] - h[q]) / 1000;
        if (dug && (deep > 0.05 || deep < -0.03)) layerColor(tmpColor, Math.max(0.1, under), mx, mz).multiplyScalar(0.84 + 0.32 * hash(t));
        else groundColor(tmpColor, v[k].x, v[k].z, v[k].y, this.winter);
        if (dug) for (const [s, scar] of field.scars.entries()) {
          const near = 1 - Math.hypot(mx - X - scar.x, mz - Z - scar.z) / 2.1;
          if (near > 0) tmpColor.multiplyScalar(1 - Math.min(0.62, near) * ((s + 1) / field.scars.length));
        }
        c.setXYZ(t + k, tmpColor.r, tmpColor.g, tmpColor.b);
      }
    }
    for (const a of [p, m, c]) a.needsUpdate = true;
    this.laid = "";
    this.#paintBoard();
  }

  // ---------- Sticks, rings and rocks ----------

  #sticks() {
    const parts = [];
    const paint = (g, color) => {
      const flat = g.index ? g.toNonIndexed() : g;
      flat.deleteAttribute("uv");
      const c = new T.Color(color);
      flat.setAttribute("color", new T.BufferAttribute(new Float32Array(flat.attributes.position.count * 3).map((_, i) => [c.r, c.g, c.b][i % 3]), 3));
      parts.push(flat);
    };
    for (const [y, z] of [[0.15, -0.16], [0.15, 0.16], [0.43, 0]]) {
      paint(new T.CylinderGeometry(0.155, 0.155, 0.95, 12).rotateZ(Math.PI / 2).translate(0, y, z), "#e2452c");
      for (const e of [-0.28, 0.28]) paint(new T.CylinderGeometry(0.163, 0.163, 0.07, 12).rotateZ(Math.PI / 2).translate(e, y, z), "#ffe2a0");
    }
    paint(new T.CylinderGeometry(0.02, 0.02, 0.46, 5).rotateZ(-0.9).translate(0.62, 0.62, 0), "#f0e4c4");
    const geometry = T.mergeGeometries(parts);
    const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    const spark = new T.MeshBasicMaterial({ color: "#ffe9a0" });
    const glow = new T.MeshBasicMaterial({ color: "#ffb35c", transparent: true, opacity: 0.4, blending: T.AdditiveBlending, depthWrite: false });
    const amber = new T.MeshBasicMaterial({ color: "#ffb02e", transparent: true, opacity: 0.85, side: T.DoubleSide, depthWrite: false });
    this.bundles = Array.from({ length: 4 }, () => {
      const g = new T.Group();
      const body = new T.Mesh(geometry, material);
      body.castShadow = true;
      const tip = new T.Mesh(new T.OctahedronGeometry(0.11), spark);
      tip.position.set(0.82, 0.78, 0);
      const halo = new T.Mesh(new T.SphereGeometry(0.42, 12, 8), glow);
      halo.position.copy(tip.position);
      g.add(body, tip, halo);
      g.visible = false;
      const ring = drapedRing(PIT_RING - 0.16, PIT_RING, amber);
      this.group.add(g, ring);
      return { g, tip, halo, ring, n: -1 };
    });
    const white = new T.MeshBasicMaterial({ color: "#fff3d6", transparent: true, opacity: 0.95, side: T.DoubleSide, depthTest: false, depthWrite: false, fog: false, toneMapped: false });
    this.aimMaterial = white;
    this.aimRing = drapedRing(1.05, 1.3, white, 40);
    this.aimDot = drapedRing(0, 0.24, white, 14);
    this.aimRing.renderOrder = this.aimDot.renderOrder = 6;
    this.group.add(this.aimRing, this.aimDot);
    this.beacon = new T.Mesh(new T.CylinderGeometry(0.13, 0.15, 0.26, 12), new T.MeshStandardMaterial({ color: 0x4a1a10, emissive: 0xff4a1f, emissiveIntensity: 0 }));
    this.beacon.position.set(PX - 2.1, FLOOR + 3.03, PZ + 2.1);
    this.group.add(this.beacon);
  }

  #rocks() {
    const most = pitBudget("high", { touch: this.touch }).rocks;
    this.stones = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0).scale(1, 0.8, 0.9), new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), most);
    this.stones.castShadow = true;
    this.stones.frustumCulled = false;
    this.stones.visible = false;
    this.bits = Array.from({ length: most }, () => ({ left: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, a: 0, b: 0, wa: 0, wb: 0 }));
    for (let i = 0; i < most; i++) this.stones.setColorAt(i, tmpColor.set("#8a7a66"));
    this.nextBit = 0;
    this.dummy = new T.Object3D();
    this.group.add(this.stones);
    this.flash = new T.Mesh(new T.SphereGeometry(1, 20, 14), new T.MeshBasicMaterial({ color: "#ffd890", transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false }));
    this.flash.visible = false;
    this.flashAge = 9;
    this.group.add(this.flash);
  }

  #cloud() {
    const b = pitBudget("high", { touch: this.touch });
    const each = b.dust + b.dirt;
    const count = each * SLOTS;
    const g = new T.InstancedBufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const rand = seeded(72);
    const seed = new Float32Array(count * 4).map(() => rand());
    const kind = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const k = Math.floor(i / SLOTS);
      const dirt = k >= b.dust;
      kind.set([i % SLOTS, dirt ? 1 : 0, dirt ? (k - b.dust) / b.dirt : k / b.dust], i * 3);
    }
    g.setAttribute("seed", new T.InstancedBufferAttribute(seed, 4));
    g.setAttribute("kind", new T.InstancedBufferAttribute(kind, 3));
    g.instanceCount = count;
    const v = (value) => ({ value });
    this.air = { blast: v(Array.from({ length: SLOTS }, () => new T.Vector4(0, 0, 0, 0))), soil: v(Array.from({ length: SLOTS }, () => new T.Vector4(0.6, 0.5, 0.4, 0))), amount: v(new T.Vector2(1, 1)), calm: v(0), ambient: v(new T.Color()), sun: v(new T.Color()) };
    this.cloud = new T.Mesh(g, new T.ShaderMaterial({ vertexShader: CLOUD_VERTEX, fragmentShader: CLOUD_FRAGMENT, uniforms: this.air, transparent: true, depthWrite: false }));
    nearBlend(this.cloud).renderOrder = 4;
    this.cloud.frustumCulled = false;
    this.cloud.visible = false;
    this.most = b;
    this.group.add(this.cloud);
  }

  setQuality(tier) {
    if (this.tier === tier) return;
    this.tier = tier;
    this.budget = pitBudget(tier, { touch: this.touch });
    this.quiet = pitBudget(tier, { touch: this.touch, calm: true });
  }

  // ---------- The board ----------

  #board() {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 448;
    this.chalk = c.getContext("2d");
    this.boardMap = new T.CanvasTexture(c);
    this.boardMap.colorSpace = T.SRGBColorSpace;
    this.boardMap.anisotropy = 4;
    const board = new T.Mesh(new T.PlaneGeometry(7.4, 3.24), (this.boardMat = new T.MeshStandardMaterial({ map: this.boardMap, roughness: 0.8, emissive: 0xffffff, emissiveMap: this.boardMap, emissiveIntensity: 0.12 })));
    const out = R + 0.36;
    const [x, z] = [X - out * D, Z + out * D];
    const y = this.ground(x, z) + 5.1; // clear of the rocks in front
    board.position.set(x, y, z);
    board.rotation.y = TOWNWARD;
    const steel = new T.MeshStandardMaterial({ color: STEEL, roughness: 0.6, metalness: 0.3 });
    const back = new T.Mesh(new T.BoxGeometry(7.7, 3.54, 0.14), steel);
    back.position.set(x - 0.09 * D, y, z + 0.09 * D);
    back.rotation.y = TOWNWARD;
    back.castShadow = true;
    this.group.add(board, back);
    for (const s of [-3, 3]) {
      const leg = new T.Mesh(new T.CylinderGeometry(0.11, 0.13, 4, 8), steel);
      leg.position.set(x - 0.09 * D + s * D, y - 3.4, z + 0.09 * D + s * D);
      this.group.add(leg);
    }
  }

  #paintBoard() {
    const { depth, dug, blasts } = this.field.stats();
    const text = `${feet(depth)}|${cubicYards(dug)}|${blasts}`;
    if (text === this.boardText) return;
    this.boardText = text;
    const g = this.chalk;
    g.fillStyle = "#2b1a12";
    g.fillRect(0, 0, 1024, 448);
    for (let i = 0; i < 26; i++) {
      g.fillStyle = i % 2 ? "#e6a92f" : "#1b1512";
      g.beginPath();
      g.moveTo(i * 44 - 40, 0);
      g.lineTo(i * 44 + 4, 0);
      g.lineTo(i * 44 - 20, 34);
      g.lineTo(i * 44 - 64, 34);
      g.fill();
    }
    const say = (words, x, y, font, color, align = "center") => {
      g.textAlign = align;
      g.fillStyle = color;
      g.font = font;
      g.fillText(words, x, y);
    };
    const face = '"Barlow Condensed", sans-serif';
    say("DEPTH", 262, 94, `600 46px ${face}`, "#f0b44a");
    say(feet(depth), 262, 238, `700 156px ${face}`, "#fff0cf");
    say("DUG OUT", 762, 94, `600 46px ${face}`, "#f0b44a");
    say(cubicYards(dug).split(" ")[0], 762, 212, `700 124px ${face}`, "#fff0cf");
    say("cubic yards", 762, 258, `500 42px ${face}`, "#e8d9b4");
    g.fillStyle = "#5b3d28";
    g.fillRect(40, 286, 944, 4);
    say(blasts ? "DAYS WITHOUT A BLAST:  0" : "DAYS WITHOUT A BLAST:  1", 512, 352, `700 62px ${face}`, "#fff0cf");
    say(blasts ? `Blasts this pit: ${blasts}` : "Freshly refilled. Somebody ruin it.", 512, 410, `500 42px ${face}`, "#e8d9b4");
    this.boardMap.needsUpdate = true;
  }

  // ---------- Blasts ----------

  /** One stick going off. `y` is where the ground was a moment ago. */
  boom({ x, z, y }, { calm = false } = {}) {
    const [bx, bz] = [X + x / 10, Z + z / 10];
    const down = Math.max(0.1, this.ground(bx, bz) - y);
    layerColor(tmpColor, down, bx, bz);
    const s = this.slot;
    this.slot = (s + 1) % SLOTS;
    this.air.blast.value[s].set(bx, y, bz, 0.0002);
    this.air.soil.value[s].set(tmpColor.r * 0.75 + 0.14, tmpColor.g * 0.75 + 0.12, tmpColor.b * 0.75 + 0.1, 0);
    this.cloud.visible = true;
    this.flash.position.set(bx, y + 0.8, bz);
    this.flashAge = 0;
    this.flashOn = !calm;
    const count = (calm ? this.quiet : this.budget).rocks;
    for (let i = 0; i < Math.ceil(count / 2); i++) {
      const b = this.bits[(this.nextBit = (this.nextBit + 1) % Math.max(1, count))];
      const a = Math.random() * Math.PI * 2;
      const v = (calm ? 0.6 : 1) * (1 + Math.random() * 4.2);
      const big = Math.random() ** 3;
      Object.assign(b, { left: 7 + Math.random() * 4, x: bx + Math.cos(a) * 0.5, y: y + 0.3, z: bz + Math.sin(a) * 0.5, vx: Math.cos(a) * v, vy: (calm ? 0.6 : 1) * (4.5 + Math.random() * 7.5 - big * 3), vz: Math.sin(a) * v, size: 0.09 + big * 0.34, a: Math.random() * 6, b: Math.random() * 6, wa: (Math.random() - 0.5) * 14, wb: (Math.random() - 0.5) * 14 });
      layerColor(tmpColor, down + Math.random() * 0.8, bx, bz).multiplyScalar(0.8 + 0.35 * Math.random());
      this.stones.setColorAt(this.nextBit, tmpColor);
    }
    this.stones.instanceColor.needsUpdate = true;
    this.stones.visible = true;
  }

  #fly(dt) {
    if (!this.stones.visible) return;
    let alive = 0;
    const g = this.dummy;
    this.bits.forEach((b, i) => {
      if (b.left > 0) {
        b.left -= dt;
        alive++;
        const moving = Math.abs(b.vx) + Math.abs(b.vy) + Math.abs(b.vz) > 0.12;
        if (moving) {
          b.vy -= 15 * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z += b.vz * dt;
          b.a += b.wa * dt;
          b.b += b.wb * dt;
          const floor = this.ground(b.x, b.z) + b.size * 0.55;
          if (b.y < floor) {
            // Bounce, then roll the way the ground falls away.
            const e = 0.3;
            b.y = floor;
            b.vx = b.vx * 0.55 + (this.ground(b.x - e, b.z) - this.ground(b.x + e, b.z)) * 0.9;
            b.vz = b.vz * 0.55 + (this.ground(b.x, b.z - e) - this.ground(b.x, b.z + e)) * 0.9;
            b.vy = b.vy < -1.4 ? b.vy * -0.32 : 0;
            b.wa *= 0.5;
            b.wb *= 0.5;
          }
        } else if (b.y > this.ground(b.x, b.z) + b.size) b.vy = -0.5; // the floor just went
      }
      g.position.set(b.x, b.y, b.z);
      g.rotation.set(b.a, b.b, 0);
      g.scale.setScalar(b.left > 0 ? b.size * Math.min(1, b.left) : 0);
      g.updateMatrix();
      this.stones.setMatrixAt(i, g.matrix);
    });
    this.stones.instanceMatrix.needsUpdate = true;
    this.stones.visible = alive > 0;
  }

  /** `live` is PitTimeline.live(); `aim` is { x, z, ok } in town metres while someone is aiming. */
  update(dt, { camera, now = 0, night = 0, calm = false, live = [], aim = null, sun, hemi }) {
    const off = Math.hypot(camera.position.x - X, camera.position.z - Z);
    this.redraw();
    this.lamps = [];
    this.boardMat.emissiveIntensity = 0.12 + 0.55 * night;
    this.beacon.material.emissiveIntensity = live.length ? (calm ? 1.4 : 1.1 + 0.9 * Math.sin(now * 5)) : 0;

    this.bundles.forEach((s, i) => {
      const b = live[i];
      s.g.visible = Boolean(b) && b.age >= 0;
      s.ring.visible = s.g.visible && b.age >= FLIGHT_MS;
      if (!s.g.visible) return;
      const [x, z] = [X + b.x / 10, Z + b.z / 10];
      const y = this.ground(x, z);
      const k = b.age / FLIGHT_MS;
      const p = flight(k, { x, y, z });
      s.g.position.set(p.x, p.y, p.z);
      const spin = k < 1 ? k * 11 : 0;
      s.g.rotation.set(calm ? 0 : spin, b.n * 1.7, calm ? 0 : spin * 0.7);
      const fizz = calm ? 1 : 0.75 + 0.5 * Math.abs(Math.sin(now * 23 + i));
      s.tip.scale.setScalar(fizz);
      s.halo.scale.setScalar(fizz);
      const last = Math.max(0, b.age - 3000) / 1000;
      s.g.scale.setScalar(1.15 * (calm ? 1 : 1 + 0.12 * last * Math.abs(Math.sin(now * 14))));
      const key = `${b.n}|${this.seen}`;
      if (s.ring.visible && s.key !== key) {
        s.key = key;
        s.ring.lay(x, z, this.ground);
      }
      if (night > 0.1 || off < 60) this.lamps.push({ x: p.x, y: p.y + 0.9, z: p.z, power: 0.5 * fizz, color: LAMP });
    });

    this.aimRing.visible = this.aimDot.visible = Boolean(aim);
    if (aim) {
      const key = `${aim.x}|${aim.z}|${this.seen}`;
      if (key !== this.laid) {
        this.laid = key;
        this.aimRing.lay(aim.x, aim.z, this.ground);
        this.aimDot.lay(aim.x, aim.z, this.ground);
      }
      this.aimMaterial.color.set(aim.ok ? "#fff3d6" : "#ff8a5c");
      this.aimMaterial.opacity = aim.ok ? 0.95 : 0.55;
    }

    if (this.cloud.visible) {
      let up = false;
      for (const b of this.air.blast.value) if (b.w > 0) {
        b.w += dt;
        if (b.w > LIFE) b.w = 0;
        else up = true;
      }
      this.cloud.visible = up && off < 200;
      const { dust, dirt } = calm ? this.quiet : this.budget;
      this.air.amount.value.set(dust / this.most.dust, dirt / this.most.dirt);
      this.air.calm.value = calm ? 1 : 0;
      this.air.ambient.value.copy(hemi.color).multiplyScalar(0.62 - 0.42 * night);
      this.air.sun.value.copy(sun.color).multiplyScalar((0.7 - 0.55 * night) * Math.min(1, sun.intensity / 2));
      if (!up) this.cloud.visible = false;
    }
    this.flashAge += dt;
    const f = this.flashAge / 0.32;
    this.flash.visible = this.flashOn === true && f < 1;
    if (this.flash.visible) {
      this.flash.scale.setScalar(0.6 + 2.6 * Math.sqrt(f));
      this.flash.material.opacity = 0.75 * (1 - f) ** 2;
    }
    if (this.flashAge < 0.7 && this.flashOn) this.lamps.push({ x: this.flash.position.x, y: this.flash.position.y + 1.2, z: this.flash.position.z, power: 9 * (1 - this.flashAge / 0.7) ** 2, color: LAMP });
    this.#fly(dt);
    return { off };
  }
}
