// filename: js/whispering-trail.js
// Draws Whispering Creek Trail (issue #73): the path furniture, the reshaped
// ground around the falls, the plunge pool, stream, waterfall, mist and ferns.
// Static pieces are baked into the town's own meshes; moving water, mist and
// foliage are cheap GPU effects that work in Classic and Cinematic.

import * as T from "../vendor/three.js";
import { seeded } from "./cinematic-core.js";
import { nearBlend } from "./near-blend.js";
import { groundColor } from "./world.js";
import {
  TRAIL,
  TRAIL_DIG,
  TRAIL_GRID,
  TRAIL_ROUTES,
  TRAIL_PATHS,
  FALL_FACE_END_Z,
  STREAM_START_Z,
  TrailField,
  distanceToTrail,
  outletX,
  poolRadius,
  sampleRoute,
  streamSurface,
  trailBudget,
  trailClearAt,
  trailIndex,
  upstreamX,
} from "./trail-core.js";

const { x0: DX0, x1: DX1, z0: DZ0, z1: DZ1 } = TRAIL_DIG;
const insideDig = (x, z) => x > DX0 && x < DX1 && z > DZ0 && z < DZ1;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const hash = (a, b = 0) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const TIMBER = 0x8a6a46;
const DARK_TIMBER = 0x4f3a28;
const STONE = 0x7e8888;
const WET_STONE = 0x4e5b5d;

export function trailVenue(natural) {
  const field = new TrailField(natural);
  const heightAt = (x, z) => (insideDig(x, z) ? field.height(x, z) : natural(x, z));
  return Object.freeze({
    clearAt: trailClearAt,
    dig: Object.freeze({ x0: DX0, x1: DX1, z0: DZ0, z1: DZ1, height: (x, z) => field.height(x, z) }),
    field,
    heightAt,
    build: (kit) => buildTrail(kit, heightAt),
  });
}

// ---------- The static woodland furniture ----------

function pathRibbon(kit, heightAt, points, step = 0.8, half = 0.78) {
  const line = sampleRoute(points, step);
  const pos = [];
  const idx = [];
  for (let i = 0; i < line.length; i++) {
    const [x, z] = line[i];
    const prev = line[Math.max(0, i - 1)];
    const next = line[Math.min(line.length - 1, i + 1)];
    let tx = next[0] - prev[0];
    let tz = next[1] - prev[1];
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const nx = -tz;
    const nz = tx;
    for (const s of [-1, 1]) {
      const px = x + nx * half * s;
      const pz = z + nz * half * s;
      pos.push(px, heightAt(px, pz) + 0.055, pz);
    }
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  kit.add(g, 0xb7a585);
}

function signPost(kit, heightAt, text, x, z, yaw, width = 4.4) {
  const y = heightAt(x, z);
  const boardY = y + 2.65;
  for (const s of [-1, 1]) {
    const px = x + Math.cos(yaw) * s * (width / 2 - 0.35);
    const pz = z - Math.sin(yaw) * s * (width / 2 - 0.35);
    kit.add(new T.CylinderGeometry(0.08, 0.11, 2.8, 8).translate(px, y + 1.4, pz), DARK_TIMBER, "steel");
    kit.solid(px - 0.12, px + 0.12, y, y + 2.8, pz - 0.12, pz + 0.12);
  }
  kit.add(new T.BoxGeometry(width, 0.9, 0.14).rotateY(yaw).translate(x, boardY, z), 0x24312f, "steel");
  kit.add(new T.BoxGeometry(width + 0.12, 0.08, 0.2).rotateY(yaw).translate(x, boardY + 0.48, z), 0xb08a58, "steel");
  for (const s of [-1, 1]) {
    kit.sign({ text, x: x + s * Math.sin(yaw) * 0.09, y: boardY + 0.02, z: z + s * Math.cos(yaw) * 0.09, w: width - 0.5, yaw: s > 0 ? yaw : yaw + Math.PI });
  }
}

function bench(kit, heightAt, x, z, yaw) {
  const y = heightAt(x, z);
  const add = (g) => kit.add(g.rotateY(yaw).translate(x, y, z), TIMBER);
  add(new T.BoxGeometry(1.9, 0.12, 0.55).translate(0, 0.52, 0));
  add(new T.BoxGeometry(1.9, 0.5, 0.12).translate(0, 0.88, -0.26));
  for (const s of [-0.78, 0.78]) {
    kit.add(new T.BoxGeometry(0.12, 0.52, 0.5).rotateY(yaw).translate(x + Math.cos(yaw) * s, y + 0.26, z - Math.sin(yaw) * s), DARK_TIMBER, "steel");
  }
  const cw = Math.abs(Math.cos(yaw)) * 1.9 + Math.abs(Math.sin(yaw)) * 0.7;
  const cd = Math.abs(Math.sin(yaw)) * 1.9 + Math.abs(Math.cos(yaw)) * 0.7;
  kit.solid(x - cw / 2, x + cw / 2, y, y + 0.9, z - cd / 2, z + cd / 2);
}

function buildTrail(kit, heightAt) {
  const { add, box, bar, solid, ramp } = kit;

  for (const line of Object.values(TRAIL_ROUTES)) pathRibbon(kit, heightAt, line);

  // Trailhead and wayfinding.
  signPost(kit, heightAt, "Whispering Creek Trail", 110.4, -8.6, Math.PI, 4.6);
  signPost(kit, heightAt, "To the Falls", 100.2, -52.6, Math.PI * 0.5, 2.8);
  signPost(kit, heightAt, "Whispering Creek Falls", 103.2, -63.0, -Math.PI * 0.5, 3.5);

  // A small timber footbridge across the creek, west side low and east side on the hill.
  const b = TRAIL.bridge;
  const deckY = b.deck;
  const half = b.halfWidth;
  const z = b.z;
  const len = b.x1 - b.x0;
  box((b.x0 + b.x1) / 2, deckY - 0.16, z, len, 0.16, half * 2, TIMBER);
  for (let i = 0; i <= 8; i++) {
    const px = b.x0 + (len * i) / 8;
    add(new T.BoxGeometry(0.12, 0.04, half * 2 - 0.1).translate(px, deckY + 0.02, z), DARK_TIMBER);
  }
  // Ramp up from the west bank.
  const run = 2.0;
  const slope = Math.atan2(deckY - 0.02, run);
  add(new T.BoxGeometry(Math.hypot(run, deckY) + 0.08, 0.16, half * 2).rotateZ(slope).translate(b.x0 - run / 2, deckY / 2 - 0.01, z), TIMBER);
  ramp(b.x0 - run, b.x0, z - half, z + half, "x", 0.02, deckY);
  // Railings and their collision, open at both ends.
  for (const s of [-1, 1]) {
    const rz = z + s * (half - 0.06);
    for (const up of [0.52, 0.98]) bar([b.x0, deckY + up, rz], [b.x1, deckY + up, rz], 0.07, 0.07, DARK_TIMBER, "matte");
    for (let i = 0; i <= 8; i++) {
      const px = b.x0 + (len * i) / 8;
      bar([px, deckY, rz], [px, deckY + 1.02, rz], 0.09, 0.09, DARK_TIMBER, "matte");
    }
    solid(b.x0, b.x1, deckY, deckY + 1.08, rz - 0.06, rz + 0.06);
    // Ramp rail, following the slope.
    const rx = b.x0 - run;
    bar([rx, 0.98, rz], [b.x0, deckY + 0.98, rz], 0.06, 0.06, DARK_TIMBER, "matte");
    solid(rx, rx + run * 0.55, 0, 1.05, rz - 0.06, rz + 0.06);
    solid(rx + run * 0.45, b.x0, 0.25, 1.45, rz - 0.06, rz + 0.06);
  }
  // Piers down into the creek bed.
  for (const px of [b.x0 + 4.6, (b.x0 + b.x1) / 2, b.x1 - 4.6]) {
    for (const s of [-1, 1]) box(px, -1.8, z + s * (half - 0.18), 0.22, deckY + 1.66, 0.22, DARK_TIMBER, { solid: false });
    bar([px, -0.5, z - half + 0.18], [px, -0.5, z + half - 0.18], 0.22, 0.18, DARK_TIMBER, "matte");
  }

  // Overlook benches on the dry shore, both looking across the pool to the falls.
  bench(kit, heightAt, 99.74, -62.45, -2.443);
  bench(kit, heightAt, 102.26, -65.55, -2.061);

  // Boulders: wet ones at the waterfall's foot, rounded ones round the pool rim.
  const rock = (x, z, size, seed, color, mat = "facet", collide = false) => {
    const g = new T.IcosahedronGeometry(size, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = Math.round(p.getX(i) * 11) + Math.round(p.getY(i) * 17) * 31 + Math.round(p.getZ(i) * 13) * 73 + seed * 911;
      p.setXYZ(i, p.getX(i) * (0.82 + hash(k, 1) * 0.36), p.getY(i) * (0.7 + hash(k, 2) * 0.35), p.getZ(i) * (0.82 + hash(k, 3) * 0.36));
    }
    g.computeVertexNormals();
    const y = heightAt(x, z);
    add(g.scale(1.15, 0.9, 1).translate(x, y + size * 0.42, z), color, mat);
    if (collide) solid(x - size * 0.7, x + size * 0.7, y, y + size * 1.3, z - size * 0.7, z + size * 0.7);
  };
  const fallBaseZ = TRAIL.pool.z - TRAIL.pool.rz + 0.7;
  const fallX = TRAIL.waterfall.x;
  for (let i = 0; i < 9; i++) {
    const x = fallX - 5.0 + i * 1.24;
    rock(x, fallBaseZ - hash(i + 3) * 0.35, 0.62 + hash(i, 4) * 0.28, i + 50, i % 3 ? WET_STONE : 0x59686a, "steel", true);
  }
  for (const sx of [-1, 1]) {
    const sideX = fallX + sx * 4.6;
    rock(sideX, TRAIL.waterfallLip.z + 0.8, 1.25, 70 + sx, 0x59686a, "steel", true);
    rock(sideX + sx * 1.2, TRAIL.waterfallLip.z - 0.9, 0.95, 74 + sx, 0x576668, "steel", true);
  }
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2 + hash(i, 2) * 0.08;
    const rx = TRAIL.pool.rx * (1.16 + hash(i, 3) * 0.09);
    const rz = TRAIL.pool.rz * (1.16 + hash(i, 4) * 0.09);
    const x = TRAIL.pool.x + Math.cos(a) * rx;
    const z = TRAIL.pool.z + Math.sin(a) * rz;
    if (distanceToTrail(x, z) < 1.8 || Math.hypot(x - TRAIL.overlook.x, z - TRAIL.overlook.z) < 3.2) continue;
    if (z > fallBaseZ - 1.5 && Math.abs(x - fallX) < 5.5) continue; // keep the falls mouth open
    const size = 0.36 + hash(i, 6) * 0.44;
    rock(x, z, size, i + 120, i % 4 === 0 ? 0x8d8d7e : 0x747b6f, "facet", false);
  }
  // Fallen log and mossy rocks beside the path.
  for (let i = 0; i < 22; i++) {
    const p = TRAIL_PATHS[(i * 37 + 11) % TRAIL_PATHS.length];
    const x = p[0] + (hash(i, 7) - 0.5) * 3.6 + (i % 2 ? 1.6 : -1.6);
    const z = p[1] + (hash(i, 8) - 0.5) * 3.6;
    if (distanceToTrail(x, z) < 1.25 || poolRadius(x, z) < 1.05 || (z > TRAIL.waterfallLip.z - 2 && z < fallBaseZ && Math.abs(x - fallX) < 6)) continue;
    rock(x, z, 0.22 + hash(i, 9) * 0.34, i + 210, i % 3 ? 0x7d8578 : 0x66746e, "facet", false);
  }

  // Pines and broadleaves around the pool, where the town's creek clearing left room.
  const rand = seeded(7341);
  const leaves = kit.winter ? [0xdfe8ea, 0xc9d6d8] : [0x5f8a45, 0x71994c, 0x4d7a41];
  const pines = kit.winter ? [0x5f8576, 0x7f9f94] : [0x2f5f45, 0x3a6d4c];
  const addTree = (x, z, scale, pine) => {
    const y = heightAt(x, z);
    if (pine) {
      add(new T.CylinderGeometry(0.16 * scale, 0.22 * scale, 1.2 * scale, 6).translate(x, y + 0.6 * scale, z), 0x6b4a30, "facet");
      for (let i = 0; i < 3; i++)
        add(new T.ConeGeometry((1.7 - i * 0.42) * scale, 2.1 * scale, 7).rotateY(i + x).translate(x, y + (1.9 + i * 1.25) * scale, z), pines[i % pines.length], "facet");
    } else {
      add(new T.CylinderGeometry(0.15 * scale, 0.24 * scale, 2.4 * scale, 6).translate(x, y + 1.2 * scale, z), 0x6b4a30, "facet");
      const c = leaves[Math.floor(rand() * leaves.length)];
      add(new T.IcosahedronGeometry(1.5 * scale, 1).scale(1, 0.85, 1).translate(x, y + 3.2 * scale, z), c, "facet");
      add(new T.IcosahedronGeometry(1.0 * scale, 1).translate(x + 0.8 * scale, y + 2.7 * scale, z + 0.5 * scale), c, "facet");
    }
    solid(x - 0.24, x + 0.24, y, y + 2.6 * scale, z - 0.24, z + 0.24);
  };
  let planted = 0;
  for (let i = 0; i < 120 && planted < 26; i++) {
    const a = rand() * Math.PI * 2;
    const rr = 1.48 + rand() * 1.25;
    const x = TRAIL.pool.x + Math.cos(a) * TRAIL.pool.rx * rr;
    const z = TRAIL.pool.z + Math.sin(a) * TRAIL.pool.rz * rr;
    if (Math.hypot(x, z) > 124) continue;
    if (distanceToTrail(x, z) < 2.9 || poolRadius(x, z) < 1.35) continue;
    if (Math.hypot(x - TRAIL.overlook.x, z - TRAIL.overlook.z) < 4.5) continue;
    if (z > TRAIL.waterfallLip.z - 14 && z < TRAIL.waterfallLip.z + 7 && Math.abs(x - fallX) < 7) continue;
    if (TRAIL.bridge.x0 - 1 < x && x < TRAIL.bridge.x1 + 1 && Math.abs(z - TRAIL.bridge.z) < 5) continue;
    addTree(x, z, 0.78 + rand() * 0.48, rand() < 0.58);
    planted++;
  }
}

// ---------- Shared shaders ----------

const NOISE = `
float hash21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash21(i), hash21(i + vec2(1., 0.)), f.x), mix(hash21(i + vec2(0., 1.)), hash21(i + vec2(1., 1.)), f.x), f.y);
}
float fbm(vec2 p){ return vnoise(p) * .6 + vnoise(p * 2.1 + 3.7) * .3 + vnoise(p * 4.3 - 1.9) * .1; }
`;

const WATER_VERT = `
varying vec3 vWorld;
varying vec2 vUv;
varying float vFog;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.);
  vWorld = wp.xyz;
  vUv = uv;
  vec4 mv = viewMatrix * wp;
  vFog = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const WATER_COMMON = `
uniform float time, calm, night, detail;
uniform vec3 sunDir, sunColor, skyColor, waterColor, foamColor, fogColor, ambient;
uniform vec2 fogRange;
varying vec3 vWorld;
varying vec2 vUv;
varying float vFog;
${NOISE}
vec3 lightTint(float night){
  return ambient * .62 + sunColor * (mix(.55, 0., night));
}
vec3 angleNormal(vec3 p, float strength){
  return normalize(vec3(-p.x, 1., -p.z) * vec3(strength, 1., strength));
}
vec3 fogged(vec3 col, float alpha){
  float f = smoothstep(fogRange.x, fogRange.y, vFog);
  return mix(col, fogColor, f);
}`;

const POOL_FRAG = `
${WATER_COMMON}
uniform vec4 pool; // x, z, rx, rz
uniform vec4 impact; // world x, world z, radius, strength
float waves(vec2 p, float t){
  float h = sin(p.x * .55 + t * 1.05) * .5 + sin(p.y * .48 - t * .9) * .5;
  h += sin((p.x + p.y) * .82 + t * 1.5) * .26;
  if (detail > .5) h += sin(p.x * 1.7 - p.y * 1.35 + t * 2.2) * .13;
  return h;
}
void main(){
  float t = time * (1. - .82 * calm);
  vec2 p = vWorld.xz;
  float e = .25;
  float h0 = waves(p, t);
  float hx = waves(p + vec2(e, 0.), t);
  float hz = waves(p + vec2(0., e), t);
  vec3 n = normalize(vec3(-(hx - h0) / e * .22, 1., -(hz - h0) / e * .22));
  vec3 viewDir = normalize(cameraPosition - vWorld);
  float fres = pow(1. - max(dot(n, viewDir), 0.), 3.);
  vec3 refl = reflect(-viewDir, n);
  vec3 sky = mix(skyColor * .65, skyColor, clamp(refl.y, 0., 1.));
  vec3 light = lightTint(night);
  vec3 col = mix(waterColor * (.45 + .55 * light), sky, clamp(fres * .72, 0., .85));
  col += sunColor * pow(max(dot(refl, sunDir), 0.), 90.) * (1. - .75 * night) * .55;
  float d = distance(p, impact.xy);
  float ring = sin(d * 7.5 - t * 3.4) * exp(-d * .38);
  float foam = smoothstep(impact.z + 1.35, impact.z - .65, d) * (.48 + .32 * fbm(p * 3.2 + t * .9));
  foam += smoothstep(.4, .9, ring) * .16 * smoothstep(impact.z + 3.5, impact.z, d);
  float r = length((p - pool.xy) / pool.zw);
  float shore = smoothstep(.86, 1.03, r) * (.18 + .16 * vnoise(p * 4.5 + t * .25));
  vec3 outCol = col + foamColor * ((foam * .72 + shore) * (.35 + .65 * light));
  outCol = fogged(outCol, 1.);
  float alpha = clamp(.74 + fres * .18 + foam * .2 + shore * .1, 0., 1.);
  gl_FragColor = vec4(outCol, alpha);
}`;

const RIBBON_FRAG = `
${WATER_COMMON}
uniform float speed;
uniform float foamAmt;
void main(){
  float t = time * (1. - .84 * calm);
  float flow = vUv.y * 1.15 - t * speed;
  vec2 q = vec2(vUv.x * 3.2, flow);
  float n = fbm(q);
  float streak = smoothstep(.46, .78, n);
  float edge = smoothstep(0., .17, vUv.x) * smoothstep(1., .83, vUv.x);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  vec3 nrm = normalize(vec3((vnoise(q + vec2(.5, 0.)) - n) * .5, 1., (vnoise(q + vec2(0., .5)) - n) * .5));
  float fres = pow(1. - max(dot(nrm, viewDir), 0.), 2.6);
  vec3 light = lightTint(night);
  vec3 col = mix(waterColor * (.45 + .55 * light), skyColor, fres * .42);
  col += sunColor * pow(max(dot(reflect(-viewDir, nrm), sunDir), 0.), 80.) * (1. - .75 * night) * .35;
  float foam = (streak * (.22 + foamAmt * .38) + (1. - edge) * foamAmt * .5) * (.35 + .65 * light);
  col += foamColor * foam;
  col = fogged(col, 1.);
  float alpha = clamp(edge * (.66 + foamAmt * .22) + foam * .16, 0., 1.);
  gl_FragColor = vec4(col, alpha);
}`;

const FALL_FRAG = `
${WATER_COMMON}
void main(){
  float t = time * (1. - .8 * calm);
  float u = vUv.x, v = vUv.y;
  float n1 = fbm(vec2(u * 5.2, v * 1.9 - t * 3.8));
  float n2 = fbm(vec2(u * 9.5 + 2.1, v * 3.4 - t * 5.6));
  float streak = smoothstep(.38, .72, n1 * .68 + n2 * .32);
  float flow = smoothstep(.82, 1., v);
  float edge = smoothstep(0., .12, u) * smoothstep(1., .88, u);
  float lip = smoothstep(0., .12, v);
  vec3 light = lightTint(night);
  vec3 col = mix(waterColor * (.6 + .4 * light), foamColor, streak * .82 + flow * .25);
  col *= (.5 + .55 * light);
  col += skyColor * .08 * (1. - night);
  col = fogged(col, 1.);
  float alpha = edge * lip * (.55 + .38 * streak + .14 * flow);
  gl_FragColor = vec4(col, alpha);
}`;

const MIST_VERT = `
attribute vec4 seed;
uniform float time, calm, pixel;
uniform vec3 impact;
varying float vAlpha;
void main(){
  float t = time * (1. - .78 * calm);
  float ang = seed.x * 6.2831853 + sin(t * .55 + seed.y * 6.2831853) * .55;
  float rise = fract(seed.z + t * (.045 + .04 * seed.w) * (1. - .78 * calm));
  float spread = .45 + rise * (1.2 + seed.w * 2.4);
  vec3 p = vec3(impact.x + cos(ang) * spread, impact.y + rise * 3.1 - .2, impact.z - .4 + sin(ang) * spread * .72);
  vec4 mv = viewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((380. / max(1., -mv.z)) * (.45 + seed.w * .55) * mix(.8, 1.25, 1. - calm), 1.5, 34.);
  vAlpha = (1. - rise) * (.32 + .32 * seed.y);
}`;

const MIST_FRAG = `
uniform vec3 mistColor, fogColor;
uniform vec2 fogRange;
varying float vAlpha;
void main(){
  float r = length(gl_PointCoord - .5) * 2.;
  float a = smoothstep(1., .15, r) * vAlpha;
  if (a < .01) discard;
  gl_FragColor = vec4(mistColor, a * .55);
}`;

const SHAFT_VERT = `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`;

const SHAFT_FRAG = `
uniform float time, calm, strength;
uniform vec3 shaftColor;
varying vec2 vUv;
void main(){
  float edge = smoothstep(0., .28, vUv.x) * smoothstep(1., .72, vUv.x);
  float fade = smoothstep(0., .22, vUv.y) * smoothstep(1., .5, vUv.y);
  float flick = .82 + .18 * sin(vUv.y * 7. + time * (1. - .8 * calm) * .35);
  gl_FragColor = vec4(shaftColor, edge * fade * flick * strength);
}`;

// ---------- The living view ----------

function fernGeometry() {
  const blade = new T.PlaneGeometry(0.42, 0.82);
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const g = blade.clone().rotateY((i * Math.PI) / 3).translate(0, 0.41, 0);
    parts.push(g);
  }
  const g = T.mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  blade.dispose();
  g.computeVertexNormals();
  return g;
}

export class TrailView {
  constructor(scene, { touch = false, field, material, ground, winter = false } = {}) {
    this.scene = scene;
    this.touch = touch;
    this.field = field;
    this.ground = ground;
    this.winter = winter === true;
    this.t = 0;
    this.quality = "";
    this.cinematic = false;
    this.lamps = [];
    this.group = new T.Group();
    this.group.name = "whispering-creek-trail";
    this.dynamic = new T.Group();
    this.group.add(this.dynamic);
    scene.add(this.group);

    this.shared = {
      time: { value: 0 }, calm: { value: 0 }, night: { value: 0 }, detail: { value: 1 },
      sunDir: { value: new T.Vector3(0.3, 0.7, 0.4).normalize() },
      sunColor: { value: new T.Color("#fff0d8") }, skyColor: { value: new T.Color("#c4dfea") },
      waterColor: { value: new T.Color(this.winter ? "#8fb7c4" : "#2f6f80") },
      foamColor: { value: new T.Color("#e7f4f6") },
      fogColor: { value: new T.Color("#c4dfea") }, fogRange: { value: new T.Vector2(60, 260) },
      ambient: { value: new T.Color("#c8d6e0") },
    };
    this.impact = { value: new T.Vector3(TRAIL.waterfall.x, TRAIL.pool.level + 0.2, TRAIL.waterfall.z) };

    this.#earth(material);
    this.#water();
    this.#mist();
    this.#ferns();
    this.#shafts();
    this.setQuality("medium", { cinematic: false });
  }

  #earth(material) {
    const { x0, z0, step, nx, nz, row } = TRAIL_GRID;
    const count = (nx + 1) * (nz + 1);
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const c = new T.Color();
    const wet = new T.Color("#5b6663");
    for (let j = 0; j <= nz; j++)
      for (let i = 0; i <= nx; i++) {
        const q = i + j * row;
        const x = x0 + i * step;
        const z = z0 + j * step;
        const y = this.field.h[q];
        pos[q * 3] = x;
        pos[q * 3 + 1] = y;
        pos[q * 3 + 2] = z;
        groundColor(c, x, z, y, this.winter);
        const r = poolRadius(x, z);
        if (r < 1.18 || y < TRAIL.pool.level - 0.05) c.lerp(wet, Math.min(0.55, 0.35 + (TRAIL.pool.level - y) * 0.3));
        col[q * 3] = c.r;
        col[q * 3 + 1] = c.g;
        col[q * 3 + 2] = c.b;
      }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(pos, 3));
    g.setAttribute("color", new T.BufferAttribute(col, 3));
    g.setIndex(trailIndex());
    g.computeVertexNormals();
    this.earth = new T.Mesh(g, material);
    this.earth.name = "trail-ground";
    this.earth.receiveShadow = true;
    this.group.add(this.earth);
  }

  #poolMaterial() {
    const s = this.shared;
    return new T.ShaderMaterial({
      uniforms: {
        time: s.time, calm: s.calm, night: s.night, detail: s.detail,
        sunDir: s.sunDir, sunColor: s.sunColor, skyColor: s.skyColor, waterColor: s.waterColor,
        foamColor: s.foamColor, fogColor: s.fogColor, fogRange: s.fogRange, ambient: s.ambient,
        pool: { value: new T.Vector4(TRAIL.pool.x, TRAIL.pool.z, TRAIL.pool.rx, TRAIL.pool.rz) },
        impact: { value: new T.Vector4(TRAIL.waterfall.x, TRAIL.waterfall.z, 2.1, 1) },
      },
      vertexShader: WATER_VERT,
      fragmentShader: POOL_FRAG,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
    });
  }

  #ribbonMaterial(speed, foamAmt, tint) {
    const s = this.shared;
    const water = { value: new T.Color(tint) };
    return new T.ShaderMaterial({
      uniforms: {
        time: s.time, calm: s.calm, night: s.night, detail: s.detail,
        sunDir: s.sunDir, sunColor: s.sunColor, skyColor: s.skyColor, waterColor: water,
        foamColor: s.foamColor, fogColor: s.fogColor, fogRange: s.fogRange, ambient: s.ambient,
        speed: { value: speed }, foamAmt: { value: foamAmt },
      },
      vertexShader: WATER_VERT,
      fragmentShader: RIBBON_FRAG,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
    });
  }

  #fallMaterial() {
    const s = this.shared;
    return new T.ShaderMaterial({
      uniforms: {
        time: s.time, calm: s.calm, night: s.night, detail: s.detail,
        sunDir: s.sunDir, sunColor: s.sunColor, skyColor: s.skyColor, waterColor: s.waterColor,
        foamColor: s.foamColor, fogColor: s.fogColor, fogRange: s.fogRange, ambient: s.ambient,
      },
      vertexShader: WATER_VERT,
      fragmentShader: FALL_FRAG,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
    });
  }

  #water() {
    const p = TRAIL.pool;
    const poolGeo = new T.CircleGeometry(1, 48).rotateX(-Math.PI / 2).scale(p.rx, 1, p.rz).translate(p.x, p.level, p.z);
    this.pool = new T.Mesh(poolGeo, this.#poolMaterial());
    nearBlend(this.pool);
    this.pool.name = "trail-pool";
    this.pool.renderOrder = 2;
    this.dynamic.add(this.pool);

    // Outlet stream from the pool down into the existing creek.
    const outPos = [];
    const outUv = [];
    const outIdx = [];
    const outRows = 31;
    for (let i = 0; i < outRows; i++) {
      const t = i / (outRows - 1);
      const z = lerp(STREAM_START_Z - 0.2, TRAIL.streamEndZ - 0.6, t);
      const x = outletX(z);
      const y = streamSurface(z) + 0.015;
      const half = lerp(1.25, 2.65, t);
      outPos.push(x - half, y, z, x + half, y, z);
      outUv.push(0, t * 12, 1, t * 12);
      if (i > 0) {
        const a = (i - 1) * 2;
        outIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const outGeo = new T.BufferGeometry();
    outGeo.setAttribute("position", new T.BufferAttribute(new Float32Array(outPos), 3));
    outGeo.setAttribute("uv", new T.BufferAttribute(new Float32Array(outUv), 2));
    outGeo.setIndex(outIdx);
    outGeo.computeVertexNormals();
    const outMat = this.#ribbonMaterial(2.8, 0.55, this.winter ? "#a9c4cc" : "#3c8092");
    this.stream = new T.Mesh(outGeo, outMat);
    nearBlend(this.stream);
    this.stream.name = "trail-outlet";
    this.stream.renderOrder = 2;
    this.dynamic.add(this.stream);

    // Upstream creek on the rocky shelf above the lip.
    const upPos = [];
    const upUv = [];
    const upIdx = [];
    const upRows = 19;
    for (let i = 0; i < upRows; i++) {
      const t = i / (upRows - 1);
      const z = lerp(TRAIL.waterfallLip.z - 4.3, TRAIL.waterfallLip.z + 0.04, t);
      const x = upstreamX(z);
      const half = 1.55 - t * 0.12;
      upPos.push(x - half, TRAIL.waterfallLip.y + 0.005, z, x + half, TRAIL.waterfallLip.y + 0.005, z);
      upUv.push(0, t * 9, 1, t * 9);
      if (i > 0) {
        const a = (i - 1) * 2;
        upIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const upGeo = new T.BufferGeometry();
    upGeo.setAttribute("position", new T.BufferAttribute(new Float32Array(upPos), 3));
    upGeo.setAttribute("uv", new T.BufferAttribute(new Float32Array(upUv), 2));
    upGeo.setIndex(upIdx);
    upGeo.computeVertexNormals();
    const upMat = this.#ribbonMaterial(2.1, 0.28, this.winter ? "#9fc0ca" : "#397c8e");
    this.upstream = new T.Mesh(upGeo, upMat);
    nearBlend(this.upstream);
    this.upstream.name = "trail-upstream";
    this.upstream.renderOrder = 2;
    this.dynamic.add(this.upstream);

    // Waterfall curtain layers, from lip to plunge.
    this.fallSheets = [];
    const fallMat = this.#fallMaterial();
    for (let layer = 0; layer < 3; layer++) {
      const rows = 14;
      const cols = 5;
      const pos = [];
      const uvs = [];
      const idx = [];
      const width = 3.55 + layer * 0.18;
      const zOff = 0.04 + layer * 0.09;
      for (let j = 0; j <= rows; j++) {
        const v = j / rows;
        const y = lerp(TRAIL.waterfallLip.y + 0.005, TRAIL.pool.level + 0.02, v);
        const belly = Math.sin(v * Math.PI) * (0.22 + layer * 0.03);
        const z = lerp(TRAIL.waterfallLip.z, TRAIL.waterfallLip.z + 2.78, v * v * 0.88 + v * 0.12) + zOff + belly;
        const w = width * (0.9 + 0.12 * Math.sin(v * Math.PI));
        for (let i = 0; i <= cols; i++) {
          const u = i / cols;
          pos.push(TRAIL.waterfallLip.x + (u - 0.5) * w, y, z);
          uvs.push(u, v);
          if (i > 0 && j > 0) {
            const a = (j - 1) * (cols + 1) + (i - 1);
            const b = a + 1;
            const c = a + cols + 1;
            const d = c + 1;
            idx.push(a, c, b, b, c, d);
          }
        }
      }
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute("uv", new T.BufferAttribute(new Float32Array(uvs), 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = layer ? fallMat.clone() : fallMat;
      if (layer) {
        m.uniforms = { ...fallMat.uniforms };
      }
      const mesh = new T.Mesh(g, m);
      nearBlend(mesh);
      mesh.name = `trail-fall-${layer}`;
      mesh.renderOrder = 3 + layer;
      mesh.visible = layer < 2;
      this.dynamic.add(mesh);
      this.fallSheets.push(mesh);
    }
  }

  #mist() {
    const max = 96;
    const rand = seeded(9153);
    const seeds = new Float32Array(max * 4);
    const pos = new Float32Array(max * 3);
    for (let i = 0; i < max; i++) {
      seeds.set([rand(), rand(), rand(), rand()], i * 4);
      pos.set([TRAIL.waterfall.x, TRAIL.pool.level + 0.25, TRAIL.waterfall.z - 0.4], i * 3);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(pos, 3));
    g.setAttribute("seed", new T.BufferAttribute(seeds, 4));
    g.setDrawRange(0, 36);
    this.mistShared = { mistColor: { value: new T.Color("#eef7f7") }, fogColor: this.shared.fogColor, fogRange: this.shared.fogRange };
    const mat = new T.ShaderMaterial({
      uniforms: {
        time: this.shared.time, calm: this.shared.calm, pixel: { value: 0.002 },
        impact: this.impact, mistColor: this.mistShared.mistColor,
        fogColor: this.shared.fogColor, fogRange: this.shared.fogRange,
      },
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      transparent: true,
      depthWrite: false,
    });
    nearBlend((this.mist = new T.Points(g, mat)));
    this.mist.name = "trail-mist";
    this.mist.frustumCulled = false;
    this.mist.renderOrder = 4;
    this.dynamic.add(this.mist);
  }

  #ferns() {
    const max = 280;
    const rand = seeded(8817);
    const positions = [];
    const routes = Object.values(TRAIL_ROUTES);
    for (const line of routes) {
      const pts = sampleRoute(line, 1.7);
      for (let i = 0; i < pts.length; i++) {
        const [x, z] = pts[i];
        for (const side of [-1, 1]) {
          const ox = x + side * (1.3 + rand() * 1.9) + (rand() - 0.5) * 1.2;
          const oz = z + (rand() - 0.5) * 1.5;
          positions.push([ox, oz]);
        }
      }
    }
    for (let i = 0; i < 180; i++) {
      const a = (i / 180) * Math.PI * 2 + rand() * 0.4;
      const rr = 1.16 + rand() * 0.95;
      positions.push([TRAIL.pool.x + Math.cos(a) * TRAIL.pool.rx * rr, TRAIL.pool.z + Math.sin(a) * TRAIL.pool.rz * rr]);
    }
    const kept = [];
    for (const [x, z] of positions) {
      if (kept.length >= max) break;
      if (Math.hypot(x, z) > 126) continue;
      if (distanceToTrail(x, z) < 1.1 || poolRadius(x, z) < 1.04) continue;
      if (Math.hypot(x - TRAIL.overlook.x, z - TRAIL.overlook.z) < 2.9) continue;
      const b = TRAIL.bridge;
      if (x > b.x0 - 1.5 && x < b.x1 + 1.5 && Math.abs(z - b.z) < b.halfWidth + 1.1) continue;
      if (z > TRAIL.waterfallLip.z - 12 && z < TRAIL.waterfallLip.z + 6.2 && Math.abs(x - 94.1) < 6.2) continue;
      const y = this.ground ? this.ground(x, z) : this.field.height(x, z);
      if (y < TRAIL.pool.level - 0.3) continue;
      kept.push([x, y, z]);
    }
    const geo = fernGeometry();
    const mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, side: T.DoubleSide });
    this.wind = { time: { value: 0 }, calm: { value: 1 } };
    const wind = this.wind;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = wind.time;
      shader.uniforms.uCalm = wind.calm;
      shader.vertexShader = "uniform float uTime;\nuniform float uCalm;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec3 fOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float fSway = sin(uTime * 1.5 + fOrigin.x * .41 + fOrigin.z * .33) * (.17 * uCalm) * max(position.y, 0.);
        transformed.x += fSway;
        transformed.z += fSway * .65;`,
      );
    };
    mat.customProgramCacheKey = () => "rivet-trail-fern";
    this.ferns = new T.InstancedMesh(geo, mat, max);
    this.ferns.name = "trail-ferns";
    this.ferns.frustumCulled = false;
    const dummy = new T.Object3D();
    const palette = this.winter ? [0x8a876c, 0x7a8068, 0x9c9578] : [0x57823f, 0x668d48, 0x47753b, 0x749b52];
    const color = new T.Color();
    this.fernsTotal = kept.length;
    for (let i = 0; i < max; i++) {
      const [x, y, z] = kept.length ? kept[i % kept.length] : [0, 0, 0];
      const s = 0.72 + rand() * 0.65;
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.85 + rand() * 0.35), s);
      dummy.updateMatrix();
      this.ferns.setMatrixAt(i, dummy.matrix);
      color.set(palette[Math.floor(rand() * palette.length)]);
      this.ferns.setColorAt(i, color);
    }
    this.ferns.instanceMatrix.needsUpdate = true;
    if (this.ferns.instanceColor) this.ferns.instanceColor.needsUpdate = true;
    this.ferns.count = Math.min(max, this.fernsTotal);
    this.dynamic.add(this.ferns);
  }

  #shafts() {
    this.shafts = new T.Group();
    this.shafts.name = "trail-shafts";
    this.shaftShared = { time: this.shared.time, calm: this.shared.calm, strength: { value: 0 }, shaftColor: { value: new T.Color("#ffedc4") } };
    const mat = new T.ShaderMaterial({
      uniforms: {
        time: this.shaftShared.time, calm: this.shaftShared.calm,
        strength: this.shaftShared.strength, shaftColor: this.shaftShared.shaftColor,
      },
      vertexShader: SHAFT_VERT,
      fragmentShader: SHAFT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
    });
    for (const [dx, dz, yaw, tilt, h] of [[-1.4, 1.1, 0.35, 0.16, 11], [1.2, 1.4, -0.28, -0.12, 12], [0.2, -0.8, 0.9, 0.08, 9.5]]) {
      const m = new T.Mesh(new T.PlaneGeometry(3.0, h), mat);
      m.position.set(TRAIL.waterfall.x + dx, 4.7, TRAIL.waterfall.z + dz);
      m.rotation.set(0.12, yaw, tilt);
      m.frustumCulled = false;
      this.shafts.add(m);
    }
    this.shafts.visible = false;
    this.dynamic.add(this.shafts);
  }

  setQuality(tier, { cinematic = false } = {}) {
    const key = `${tier}|${cinematic}|${this.touch}`;
    if (this.quality === key) return;
    this.quality = key;
    this.cinematic = cinematic === true;
    const b = (this.budget = trailBudget(tier, { touch: this.touch }));
    this.shared.detail.value = b.detail;
    this.mist.geometry.setDrawRange(0, b.mist);
    this.fallSheets.forEach((m, i) => (m.visible = i < b.fallLayers));
    if (this.ferns) this.ferns.count = Math.min(this.fernsTotal, b.ferns);
    this.shafts.visible = b.shafts && this.cinematic;
  }

  update(dt, { camera, now = 0, night = 0, calm = false, sun, hemi, sky, fog, pixel = 0.002 } = {}) {
    this.t += Math.min(0.1, Math.max(0, dt)) * (calm ? 0.18 : 1);
    const s = this.shared;
    s.time.value = this.t;
    s.calm.value = calm ? 1 : 0;
    s.night.value = clamp(night, 0, 1);
    if (sun?.color && sun?.position && sun?.target?.position) {
      s.sunDir.value.copy(sun.position).sub(sun.target.position).normalize();
      s.sunColor.value.copy(sun.color).multiplyScalar(clamp(sun.intensity / 2, 0.2, 1.2));
    }
    if (hemi?.color) s.ambient.value.copy(hemi.color).multiplyScalar(0.72 - 0.35 * s.night.value);
    if (sky) {
      s.skyColor.value.copy(sky);
      s.fogColor.value.copy(sky);
    }
    if (fog) s.fogRange.value.set(fog.near, fog.far);
    this.wind.time.value = this.t;
    this.wind.calm.value = calm ? 0.25 : 1;
    this.mist.material.uniforms.pixel.value = pixel;
    const off = Math.hypot(camera.position.x - TRAIL.pool.x, camera.position.z - TRAIL.pool.z);
    this.dynamic.visible = off < 190;
    this.mist.visible = off < 150 && this.budget.mist > 0;
    this.shafts.visible = this.budget.shafts && this.cinematic && off < 140 && s.night.value < 0.75;
    this.shaftShared.strength.value = this.shafts.visible ? 0.16 * (1 - s.night.value * 0.8) : 0;
    return { off };
  }
}
