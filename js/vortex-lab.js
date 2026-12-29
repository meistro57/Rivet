// filename: js/vortex-lab.js
// Draws Ohm's Vortex Lab (issue #71): the glasshouse, the console and the
// tornado inside. The cloud and flame are one small ray-marched volume and the
// bits flying round it are placed by the graphics chip, so nothing is simulated
// on the processor and nothing is sent. Both renderers draw it.

import * as T from "../vendor/three.js";
import { seeded } from "./cinematic-core.js";
import { nearBlend } from "./near-blend.js";
import { CONSOLE, DIALS, LAB, TINTS, createFlow, stepFlow, vortexBudget } from "./vortex-core.js";

const { x: X, z: Z, floor: Y, half: H, radius: R, height: TALL } = LAB;
const STEEL = 0x3c474e;
const BRASS = 0xc08a35;
const COPPER = 0xb5673a;
const turnAbout = (g, yaw, x, y, z) => g.rotateY(yaw).translate(x, y, z);

// ---------- The building ----------

/** Everything that never moves, baked into the town's own meshes. */
function build(kit) {
  const { add, box, bar, solid, ramp } = kit;
  box(X, -0.7, Z, H * 2, Y + 0.7, H * 2, 0x8f948f);
  add(new T.BoxGeometry(H * 2 + 0.3, 0.16, H * 2 + 0.3).translate(X, Y - 0.12, Z), 0x5d6468);
  // Yellow and black edging round the chamber: look, don't touch.
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    add(turnAbout(new T.BoxGeometry(0.42, 0.03, 0.8), -a, X + Math.cos(a) * (R + 0.95), Y + 0.015, Z + Math.sin(a) * (R + 0.95)), i % 2 ? 0xe6a92f : 0x23282b);
  }
  // Two ramps, facing the town.
  for (const k of [0, 1]) {
    const at = (u, y, v) => (k ? [X + u, y, Z + v] : [X + v, y, Z + u]);
    const run = 2.9;
    const [cx, , cz] = at(0, 0, H + run / 2);
    const slope = Math.atan2(Y, run);
    const g = new T.BoxGeometry(4.4, 0.18, Math.hypot(run, Y) + 0.1).rotateX(slope);
    add((k ? g : g.rotateY(Math.PI / 2)).translate(cx, Y / 2 - 0.08, cz), 0x9aa09c);
    if (k) ramp(X - 2.2, X + 2.2, Z + H, Z + H + run, "z", Y, 0);
    else ramp(X + H, X + H + run, Z - 2.2, Z + 2.2, "x", Y, 0);
  }
  // Railings round the edge, open at the ramps.
  const rail = (x0, z0, x1, z1) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.9));
    for (const y of [0.55, 1.05]) bar([x0, Y + y, z0], [x1, Y + y, z1], 0.07, 0.07, y > 1 ? BRASS : STEEL);
    for (let i = 0; i <= n; i++) bar([x0 + ((x1 - x0) * i) / n, Y, z0 + ((z1 - z0) * i) / n], [x0 + ((x1 - x0) * i) / n, Y + 1.1, z0 + ((z1 - z0) * i) / n], 0.08, 0.08, STEEL);
    solid(Math.min(x0, x1) - 0.06, Math.max(x0, x1) + 0.06, Y, Y + 1.15, Math.min(z0, z1) - 0.06, Math.max(z0, z1) + 0.06);
  };
  const e = H - 0.25;
  rail(X - e, Z - e, X + e, Z - e);
  rail(X - e, Z - e, X - e, Z + e);
  for (const s of [-1, 1]) {
    rail(X + e, Z + s * 2.3, X + e, Z + s * e);
    rail(X + s * 2.3, Z + e, X + s * e, Z + e);
  }

  // The chamber: a deep steel base, ribs, brass hoops and a crown of vents.
  const ring = (y, r, w, h, color, mat = "steel") => add(new T.CylinderGeometry(r + w, r + w, h, 40, 1, true).translate(X, y, Z), color, mat);
  const lip = (y, r0, r1, color) => add(new T.RingGeometry(r0, r1, 40).rotateX(-Math.PI / 2).translate(X, y, Z), color, "steel");
  ring(Y + 0.45, R, 0.32, 0.9, STEEL);
  ring(Y + 0.2, R, 0.46, 0.22, BRASS);
  lip(Y + 0.9, R - 0.5, R + 0.32, 0x55626a);
  add(new T.CylinderGeometry(R - 0.45, R - 0.45, 0.1, 40).translate(X, Y + 0.32, Z), 0x1b2024, "steel");
  for (let i = 0; i < 3; i++) add(new T.TorusGeometry(R - 1 - i * 1.05, 0.05, 6, 36).rotateX(Math.PI / 2).translate(X, Y + 0.4, Z), 0x59656d, "steel");
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    add(turnAbout(new T.BoxGeometry(R * 0.8, 0.06, 0.1), -a, X + Math.cos(a) * R * 0.45, Y + 0.38, Z + Math.sin(a) * R * 0.45), 0x59656d, "steel");
  }
  const ribs = 10;
  for (let i = 0; i < ribs; i++) {
    const a = ((i + 0.5) / ribs) * Math.PI * 2;
    const [cx, cz] = [Math.cos(a), Math.sin(a)];
    add(turnAbout(new T.BoxGeometry(0.2, TALL - 0.6, 0.13), -a, X + cx * (R + 0.1), Y + 0.9 + (TALL - 0.6) / 2, Z + cz * (R + 0.1)), STEEL, "steel");
    for (let k = 0; k < 5; k++) add(new T.IcosahedronGeometry(0.075, 0).translate(X + cx * (R + 0.23), Y + 1.4 + k * 2.7, Z + cz * (R + 0.23)), BRASS, "steel");
  }
  for (const y of [4.6, 8.6]) add(new T.TorusGeometry(R + 0.13, 0.09, 8, 48).rotateX(Math.PI / 2).translate(X, Y + y, Z), BRASS, "steel");
  ring(Y + TALL + 0.55, R, 0.34, 0.9, STEEL);
  ring(Y + TALL + 0.2, R, 0.46, 0.2, BRASS);
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    add(turnAbout(new T.BoxGeometry(0.09, 1.1, 0.5).rotateZ(-0.35), -a, X + Math.cos(a) * (R + 0.02), Y + TALL + 1.5, Z + Math.sin(a) * (R + 0.02)), i % 2 ? COPPER : STEEL, "steel");
  }
  // Pipework up the back, off to a pair of tanks with nothing in them but paint.
  for (const [i, a] of [Math.PI * 1.08, Math.PI * 1.25, Math.PI * 1.42].entries()) {
    const px = X + Math.cos(a) * (R + 0.75);
    const pz = Z + Math.sin(a) * (R + 0.75);
    add(new T.CylinderGeometry(0.16, 0.16, TALL - 1, 10).translate(px, Y + (TALL - 1) / 2, pz), i % 2 ? BRASS : COPPER, "steel");
    for (const y of [1.6, 5.4, 9.2]) add(new T.CylinderGeometry(0.24, 0.24, 0.2, 10).translate(px, Y + y, pz), STEEL, "steel");
    bar([px, Y + TALL - 1, pz], [X + Math.cos(a) * R, Y + TALL - 0.1, Z + Math.sin(a) * R], 0.26, 0.26, COPPER);
  }
  for (const [dx, dz, color] of [[-7, -4.2, 0xc8d0d2], [-4.2, -7, 0xc8452c]]) {
    add(new T.CapsuleGeometry(1.05, 2.3, 6, 18).translate(X + dx, Y + 2.4, Z + dz), color, "steel");
    add(new T.CylinderGeometry(1.08, 1.08, 0.18, 18).translate(X + dx, Y + 2.4, Z + dz), BRASS, "steel");
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      add(new T.CylinderGeometry(0.07, 0.07, 1.4, 6).translate(X + dx + Math.cos(a) * 0.8, Y + 0.7, Z + dz + Math.sin(a) * 0.8), STEEL, "steel");
    }
    solid(X + dx - 1, X + dx + 1, Y, Y + 4.6, Z + dz - 1, Z + dz + 1);
  }
  // The chamber is round but the walls are boxes, so stack strips across it.
  const rows = 9;
  for (let i = 0; i < rows; i++) {
    const z0 = -R - 0.4 + ((2 * R + 0.8) * i) / rows;
    const z1 = z0 + (2 * R + 0.8) / rows;
    const w = Math.sqrt(Math.max(0, (R + 0.42) ** 2 - Math.min(Math.abs(z0), Math.abs(z1)) ** 2));
    solid(X - w, X + w, Y, Y + TALL + 2, Z + z0, Z + z1);
  }

  // The console: a sloped desk the levers sit on.
  const { yaw } = CONSOLE;
  const on = (g, dx, dy, dz) => g.translate(dx, dy, dz).rotateY(yaw).translate(CONSOLE.x, Y, CONSOLE.z);
  add(on(new T.BoxGeometry(2.7, 0.86, 0.62), 0, 0.43, 0), 0x31597a, "steel");
  add(on(new T.BoxGeometry(2.86, 0.09, 0.98).rotateX(0.34), 0, 0.98, 0.04), 0x2a3338, "steel");
  add(on(new T.BoxGeometry(2.7, 0.62, 0.12).rotateX(-0.12), 0, 1.4, -0.42), 0x2a3338, "steel");
  add(on(new T.BoxGeometry(2.82, 0.07, 0.16), 0, 1.74, -0.45), BRASS, "steel");
  for (const s of [-1.36, 1.36]) add(on(new T.BoxGeometry(0.08, 1.02, 0.7), s, 0.5, 0), BRASS, "steel");
  add(on(new T.CylinderGeometry(0.1, 0.1, 2, 8).rotateX(Math.PI / 2), 0.9, 0.16, -1.2), COPPER, "steel");
  add(on(new T.CylinderGeometry(0.1, 0.1, 2, 8).rotateX(Math.PI / 2), 0.55, 0.16, -1.2), BRASS, "steel");
  // Four squares round the diagonal are close enough to the desk's own shape.
  for (const s of [-1.05, -0.35, 0.35, 1.05]) {
    const cx = CONSOLE.x + Math.cos(yaw) * s;
    const cz = CONSOLE.z - Math.sin(yaw) * s;
    solid(cx - 0.4, cx + 0.4, Y, Y + 1.2, cz - 0.4, cz + 0.4);
  }
  // Name board over the way in, readable from the street corner.
  const post = (s) => [CONSOLE.x + Math.cos(yaw) * s + Math.sin(yaw) * 3.7, CONSOLE.z - Math.sin(yaw) * s + Math.cos(yaw) * 3.7];
  for (const s of [-2.7, 2.7]) {
    const [px, pz] = post(s);
    add(new T.CylinderGeometry(0.09, 0.12, 4.6, 8).translate(px, Y + 2.3, pz), STEEL, "steel");
    solid(px - 0.13, px + 0.13, Y, Y + 4.6, pz - 0.13, pz + 0.13);
  }
  const [bx, bz] = post(0);
  add(new T.BoxGeometry(5.7, 0.95, 0.14).rotateY(yaw).translate(bx, Y + 4.25, bz), 0x24312f, "steel");
  add(new T.BoxGeometry(5.84, 0.09, 0.2).rotateY(yaw).translate(bx, Y + 4.76, bz), BRASS, "steel");
  for (const s of [-1, 1]) kit.sign({ text: "Ohm's Vortex Lab", x: bx + s * Math.sin(yaw) * 0.09, y: Y + 4.27, z: bz + s * Math.cos(yaw) * 0.09, w: 5.2, yaw: s > 0 ? yaw : yaw + Math.PI });
  for (const s of [-1, 1]) {
    const [px, pz] = [X + s * (H - 0.9), Z + H - 0.9];
    kit.disc(px, Y, pz, 0.08, 3.6, STEEL, "steel", 8);
    kit.disc(px, Y + 3.6, pz, 0.14, 0.42, 0xffffff, "glow", 6, 0.22);
    kit.disc(px, Y + 4.02, pz, 0.3, 0.2, STEEL, "steel", 6, 0.05);
    solid(px - 0.12, px + 0.12, Y, Y + 4, pz - 0.12, pz + 0.12);
    kit.lamp(px, Y, pz);
  }
}

export const VORTEX_VENUE = Object.freeze({ clear: Object.freeze({ x: X, z: Z, half: H + 7.9 }), build });

// ---------- The tornado ----------

/** Shared shape: where the funnel's middle and wall are at height h (0 to 1). */
const SHAPE = `
uniform float phase, climb, sway, spin, swirl, lift, wobble, dust, mist, heat, time;
vec2 middle(float h){
  float a = wobble * (.35 + .65 * h);
  return vec2(sin(h * 4.6 - sway * 1.3) + .5 * sin(h * 9. - sway * 2.1), cos(h * 4.1 - sway) + .5 * cos(h * 8. - sway * 1.7)) * a * (.25 + .75 * h) * .95;
}
float wall(float h){
  float tight = mix(1.25, .72, swirl);
  return (mix(.10, 1., pow(h, 1.35)) * 3.3 * tight + .12 + .16 * wobble * h * sin(h * 11. - sway * 3.)) * mix(1.3, 1., spin);
}`;

const CLOUD_VERTEX = "varying vec3 at; void main(){ at = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }";
const CLOUD_FRAGMENT = `
precision highp sampler3D;
${SHAPE}
varying vec3 at;
uniform sampler3D grain;
uniform vec3 eye, tint, ambient, sun;
uniform float tall, radius, boost, lean;
float puff(vec3 p){ return texture(grain, p).r; }
void main(){
  vec3 rd = normalize(at - eye);
  // Where this line of sight enters and leaves the glass.
  float a = dot(rd.xz, rd.xz), b = dot(eye.xz, rd.xz), c = dot(eye.xz, eye.xz) - radius * radius;
  float q = b * b - a * c;
  if (q < 0.) discard;
  q = sqrt(q);
  float t0 = max((-b - q) / a, 0.), t1 = (-b + q) / a;
  float y0 = (0. - eye.y) / rd.y, y1 = (tall - eye.y) / rd.y;
  t0 = max(t0, min(y0, y1));
  t1 = min(t1, max(y0, y1));
  if (t1 <= t0) discard;
  float stride = (t1 - t0) / float(STEPS);
  float t = t0 + stride * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  vec3 light = vec3(0.);
  float clear = 1.;
  for (int i = 0; i < STEPS; i++) {
    vec3 p = eye + rd * t;
    float h = clamp(p.y / tall, 0., 1.);
    vec2 m = p.xz - middle(h);
    float r = length(m), w = wall(h);
    float turn = phase * .5 + h * 9. * swirl * spin * lean - r * .55;
    float co = cos(turn), si = sin(turn);
    vec3 k = vec3(co * m.x + si * m.y, p.y * .55 - climb * 7., -si * m.x + co * m.y);
    // Long streaks wound round the funnel, broken up by smaller puffs.
    vec2 way = k.xz / max(r, .05);
    float streak = puff(vec3(way.x * .42, p.y * .035 - climb * .55, way.y * .42));
    float n = streak * .58 + puff(k * vec3(.24, .10, .24) + .37) * .42;
    // The rope of the funnel, a skirt where it meets the floor and loose haze.
    float rim = (r - w) / (.20 + .42 * h);
    float rope = exp(-rim * rim) * spin;
    float core = exp(-r * r / (w * w * .5)) * mix(.55, .12, h) * spin;
    float skirt = exp(-p.y * 1.5) * smoothstep(radius, radius * .3, r) * (.5 + .5 * spin);
    float loose = .05 * smoothstep(radius, radius * .6, r) * (1. - .6 * h);
    float body = (rope * 1.2 + core + skirt * .8 + loose);
    float d = max(0., body * smoothstep(.40, .64, n + .06 * body) - .02) * (.15 + 2.6 * mist);
    vec3 fire = vec3(0.);
    float burn = 0.;
    if (heat > .005) {
      // Flame hugs the inside of the rope and thins into ember smoke at the top.
      float top = .35 + .75 * heat;
      float f = (exp(-pow(r / (w * .8), 2.)) * mix(.9, .12, h) + rope * 1.25) * pow(smoothstep(.36, .66, n + .10 * (1. - h)), 1.7) * (1. - smoothstep(top * .55, top, h + (n - .5) * .35)) * heat;
      float hot = clamp(f * 1.15 + (.30 - h) * .4, 0., 1.);
      fire = mix(vec3(.75, .07, .01), vec3(1.6, .52, .06), smoothstep(.05, .42, hot));
      fire = mix(fire, vec3(2.3, 1.5, .55), smoothstep(.42, .95, hot));
      fire = mix(fire, vec3(.18, .42, 1.5), smoothstep(.10, .0, h) * smoothstep(w * 1.6, w * .3, r) * .85);
      burn = f * 2.2;
    }
    vec3 lit = tint * (ambient * (.55 + .6 * h) + sun * (.30 + .35 * n)) + tint * vec3(1.5, .55, .16) * heat * .75 * exp(-r * .28) * (1. - h * .55);
    lit *= mix(1., .30, heat * smoothstep(.25, .9, h)); // soot
    vec3 seen = (lit * d + fire * burn * boost) / max(d + burn, 1e-3);
    d += burn;
    float pass = exp(-d * stride * 1.35);
    light += clear * (1. - pass) * seen;
    clear *= pass;
    if (clear < .02) break;
    t += stride;
  }
  float cover = 1. - clear;
  if (cover < .003) discard;
  gl_FragColor = vec4(light / max(cover, 1e-3), cover);
  #include <colorspace_fragment>
}`;

const BITS_VERTEX = `
${SHAPE}
attribute vec4 seed;
attribute vec3 seedB;
uniform float tall, radius, pixel, calm;
uniform vec3 tint, ambient, sun;
varying vec4 tone;
varying vec2 at;
void main(){
  float ember = step(.62, seedB.z) * step(.02, heat);
  float h = fract(seed.y + climb * (.55 + .9 * seed.w) * (1. + .6 * ember));
  float w = wall(h) * (.72 + .62 * seed.z);
  float a = seed.x * 6.2831853 + phase * (1.1 + .9 * seed.w) * mix(1.5, .8, h);
  vec2 m = middle(h);
  vec3 p = vec3(m.x + cos(a) * w, h * tall, m.y + sin(a) * w);
  p += (vec3(sin(climb * 21. + seed.w * 50.), sin(climb * 17. + seed.x * 60.), cos(climb * 19. + seed.z * 70.))) * (.08 + .3 * wobble);
  // At rest it all lies about on the floor.
  vec3 rest = vec3(cos(seed.x * 6.2831853), 0., sin(seed.x * 6.2831853)) * sqrt(seed.z) * radius * .84;
  rest.y = .06 + .1 * seed.w;
  p = mix(rest, p, smoothstep(.02 + .6 * seed.w, .35 + .65 * seed.w, spin));
  p.xz *= min(1., (radius - .2) / max(length(p.xz), .01));
  vec4 v = modelViewMatrix * vec4(p, 1.);
  float size = mix(.012 + .022 * seedB.x, .014 + .016 * seedB.x, ember);
  float grown = max(size, pixel * -v.z * 1.1);
  float show = step(seedB.y, dust) * smoothstep(1., .86, h) * (size / grown);
  vec3 cool = mix(tint, vec3(.9), .3 * seedB.x) * (ambient * .9 + sun * .5) + vec3(1.4, .5, .12) * heat * .5 * (1. - h);
  float flick = calm > .5 ? .8 : .6 + .4 * sin(time * (7. + 9. * seed.w) + seed.x * 40.);
  vec3 hot = mix(vec3(2.6, 1.1, .25), vec3(1.7, .32, .05), h) * (2.2 * heat) * flick;
  tone = vec4(mix(cool, hot, ember), show * mix(.45, .8, ember) * (ember > .5 ? smoothstep(0., .1, heat) * step(h, .45 + .6 * heat) : 1.));
  at = position.xy * 2.;
  v.xy += position.xy * grown * 2.;
  gl_Position = tone.a < .01 ? vec4(2., 2., 2., 1.) : projectionMatrix * v;
}`;
const BITS_FRAGMENT = `
varying vec4 tone; varying vec2 at;
void main(){
  float r = length(at);
  gl_FragColor = vec4(tone.rgb, tone.a * smoothstep(1., .35, r));
  #include <colorspace_fragment>
}`;

const GLASS_VERTEX = "varying vec3 n, w; void main(){ n = normalize(mat3(modelMatrix) * normal); vec4 p = modelMatrix * vec4(position, 1.); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }";
const GLASS_FRAGMENT = `
varying vec3 n, w;
uniform vec3 sky, glow;
void main(){
  float f = pow(1. - abs(dot(normalize(cameraPosition - w), normalize(n))), 3.);
  float streak = smoothstep(.0, .5, sin(atan(n.z, n.x) * 6. + w.y * .12)) * .05;
  gl_FragColor = vec4(sky * (.5 + f) + glow, .045 + f * .36 + streak);
  #include <colorspace_fragment>
}`;

/** Small looping 3D noise. One is enough for everyone, and it's the same in every browser. */
function grainTexture() {
  const n = 32;
  const rand = seeded(71);
  const coarse = 8;
  const pts = Array.from({ length: coarse ** 3 }, () => rand());
  const fine = Array.from({ length: 16 ** 3 }, () => rand());
  const at = (list, m, x, y, z) => list[(x % m) + (y % m) * m + (z % m) * m * m];
  const smooth = (list, m, x, y, z) => {
    const [i, j, k] = [x, y, z].map(Math.floor);
    const [u, v, w] = [x - i, y - j, z - k].map((f) => f * f * (3 - 2 * f));
    let sum = 0;
    for (let c = 0; c < 8; c++) sum += at(list, m, i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2)) * (c & 1 ? u : 1 - u) * ((c >> 1) & 1 ? v : 1 - v) * (c >> 2 ? w : 1 - w);
    return sum;
  };
  const data = new Uint8Array(n ** 3);
  for (let z = 0, q = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) data[q++] = 255 * (0.66 * smooth(pts, coarse, (x / n) * coarse, (y / n) * coarse, (z / n) * coarse) + 0.34 * smooth(fine, 16, (x / n) * 16, (y / n) * 16, (z / n) * 16));
  const t = new T.Data3DTexture(data, n, n, n);
  t.format = T.RedFormat;
  t.type = T.UnsignedByteType;
  t.minFilter = t.magFilter = T.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = T.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

export class VortexView {
  constructor(scene, { touch = false, layer = null } = {}) {
    this.touch = touch;
    this.group = new T.Group();
    this.group.name = "vortex-lab";
    this.group.position.set(X, Y + 0.42, Z);
    scene.add(this.group);
    this.flow = createFlow();
    this.heatColor = new T.Color("#ff8a35");
    this.lamps = [];
    const v = (value) => ({ value });
    const shape = Object.fromEntries(["phase", "climb", "sway", "spin", "swirl", "lift", "wobble", "dust", "mist", "heat", "time"].map((k) => [k, v(0)]));
    this.shared = { ...shape, tall: v(TALL), radius: v(R - 0.25), pixel: v(0.002), calm: v(0), eye: v(new T.Vector3()), tint: v(new T.Color(TINTS[0].color)), ambient: v(new T.Color()), sun: v(new T.Color()), grain: v(grainTexture()), boost: v(1), lean: v(1), sky: v(new T.Color()), glow: v(new T.Color()) };
    this.tint = new T.Color(TINTS[0].color);

    this.cloud = new T.Mesh(new T.CylinderGeometry(R - 0.2, R - 0.2, TALL, 36).translate(0, TALL / 2, 0), new T.ShaderMaterial({ vertexShader: CLOUD_VERTEX, fragmentShader: CLOUD_FRAGMENT, uniforms: this.shared, defines: { STEPS: 26 }, transparent: true, depthWrite: false }));
    nearBlend(this.cloud).renderOrder = 2;
    const g = new T.InstancedBufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const most = vortexBudget("high", { touch }).particles;
    const rand = seeded(1871);
    g.setAttribute("seed", new T.InstancedBufferAttribute(Float32Array.from({ length: most * 4 }, rand), 4));
    g.setAttribute("seedB", new T.InstancedBufferAttribute(Float32Array.from({ length: most * 3 }, rand), 3));
    this.bits = new T.Mesh(g, new T.ShaderMaterial({ vertexShader: BITS_VERTEX, fragmentShader: BITS_FRAGMENT, uniforms: this.shared, transparent: true, depthWrite: false }));
    this.bits.frustumCulled = false;
    nearBlend(this.bits).renderOrder = 3;
    this.glass = new T.Mesh(new T.CylinderGeometry(R + 0.02, R + 0.02, TALL, 48, 1, true).translate(0, TALL / 2 + 0.45, 0), new T.ShaderMaterial({ vertexShader: GLASS_VERTEX, fragmentShader: GLASS_FRAGMENT, uniforms: this.shared, transparent: true, depthWrite: false }));
    nearBlend(this.glass).renderOrder = 4;
    this.group.add(this.cloud, this.bits, this.glass);
    this.#floorGlow();
    this.#desk(scene);
    if (layer !== null) for (const top of [this.group, this.desk, this.pool]) top.traverse((o) => o.layers.set(layer));
    this.setQuality("medium");
  }

  /** Firelight on the platform, for the renderer without lamps of its own. */
  #floorGlow() {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d");
    const fade = g.createRadialGradient(64, 64, 20, 64, 64, 64);
    fade.addColorStop(0, "rgba(255,150,60,.9)");
    fade.addColorStop(0.5, "rgba(255,120,40,.3)");
    fade.addColorStop(1, "rgba(255,110,30,0)");
    g.fillStyle = fade;
    g.fillRect(0, 0, 128, 128);
    this.pool = new T.Mesh(new T.PlaneGeometry(H * 2, H * 2).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false }));
    this.pool.position.set(X, Y + 0.05, Z);
    this.group.parent.add(this.pool);
  }

  /** Levers and needles that follow the real settings, so onlookers can read the desk. */
  #desk(scene) {
    this.desk = new T.Group();
    this.desk.position.set(CONSOLE.x, Y, CONSOLE.z);
    this.desk.rotation.y = CONSOLE.yaw;
    scene.add(this.desk);
    const steel = new T.MeshStandardMaterial({ color: 0xbfc7cb, roughness: 0.35, metalness: 0.6 });
    const knob = new T.MeshStandardMaterial({ color: 0xc8452c, roughness: 0.45 });
    const stick = new T.CylinderGeometry(0.022, 0.028, 0.42, 7).translate(0, 0.21, 0);
    const ball = new T.SphereGeometry(0.062, 12, 9).translate(0, 0.44, 0);
    this.levers = DIALS.map((d, i) => {
      const j = new T.Group();
      j.position.set(-0.82 + i * 0.33, 1.0, 0.14);
      const top = new T.Mesh(ball, knob);
      j.add(new T.Mesh(stick, steel), top);
      top.castShadow = true;
      this.desk.add(j);
      return j;
    });
    const face = new T.MeshBasicMaterial({ color: 0xfff0cf });
    const ink = new T.MeshBasicMaterial({ color: 0xc23f18 });
    this.needles = [-0.8, 0, 0.8].map((x) => {
      const dial = new T.Mesh(new T.CircleGeometry(0.22, 28), face);
      dial.position.set(x, 1.42, -0.335);
      dial.rotation.x = -0.12;
      const hand = new T.Mesh(new T.PlaneGeometry(0.022, 0.18).translate(0, 0.09, 0.012), ink);
      dial.add(hand);
      this.desk.add(dial);
      return hand;
    });
    this.beacon = new T.Mesh(new T.SphereGeometry(0.1, 14, 10), new T.MeshStandardMaterial({ color: 0x3a1a10, emissive: 0xff5a1f, emissiveIntensity: 0 }));
    this.beacon.position.set(1.2, 1.82, -0.45);
    this.desk.add(this.beacon);
  }

  setQuality(tier, { cinematic = false } = {}) {
    const key = `${tier}|${cinematic}`;
    if (this.quality === key) return;
    this.quality = key;
    this.budget = vortexBudget(tier, { touch: this.touch });
    this.bits.geometry.instanceCount = this.budget.particles;
    const steps = Math.max(10, Math.round(this.budget.steps * (cinematic ? 1 : 0.75)));
    if (this.cloud.material.defines.STEPS !== steps) {
      this.cloud.material.defines.STEPS = steps;
      this.cloud.material.needsUpdate = true;
    }
    this.cinematic = cinematic;
  }

  /** `controls` are the shared settings; `night` is 0 to 1; `sky` is the town's fog colour. */
  update(controls, dt, { camera, now = 0, night = 0, calm = false, sun, hemi, sky, pixel = 0.002 }) {
    const f = stepFlow(this.flow, controls, dt, { calm });
    const u = this.shared;
    for (const k of ["phase", "climb", "sway", "spin", "swirl", "lift", "wobble", "dust", "mist", "heat"]) u[k].value = f[k];
    // Big numbers turn to mush on phones, and nobody can count the turns.
    u.climb.value = f.climb % 4096;
    u.time.value = now % 600;
    u.lean.value = f.dir;
    u.calm.value = calm ? 1 : 0;
    u.pixel.value = pixel;
    u.eye.value.copy(camera.position).sub(this.group.position);
    this.tint.set(TINTS[controls.tint].color);
    u.tint.value.lerp(this.tint, 1 - Math.exp(-dt / 0.8));
    u.ambient.value.copy(hemi.color).multiplyScalar(0.62 - 0.4 * night);
    u.sun.value.copy(sun.color).multiplyScalar((0.75 - 0.6 * night) * Math.min(1, sun.intensity / 2));
    // Classic has no film curve on effects, so keep its flame inside what a screen can show.
    u.boost.value = this.cinematic ? 0.9 : 0.95;
    const flick = calm ? 1 : 0.88 + 0.12 * Math.sin(now * 11) * Math.sin(now * 7.3);
    u.sky.value.copy(sky).multiplyScalar(0.8);
    u.glow.value.copy(this.heatColor).multiplyScalar(f.heat * 0.22 * flick);
    const off = Math.hypot(camera.position.x - X, camera.position.z - Z);
    this.cloud.visible = off < 190 && (f.spin > 0.01 || f.heat > 0.01 || f.mist > 0.05);
    this.bits.visible = off < 120 && f.dust > 0.01;
    this.pool.visible = f.heat > 0.01;
    this.pool.material.opacity = f.heat * 0.55 * flick * (0.4 + 0.6 * night);
    this.lamps = f.heat > 0.02 && off < 90 ? [{ x: X, y: Y + 3.2, z: Z, power: f.heat * 7 * flick, color: this.heatColor }, { x: X, y: Y + 7.5, z: Z, power: f.heat * 4 * flick, color: this.heatColor }] : [];
    this.levers.forEach((l, i) => (l.rotation.x = 0.55 - (controls[DIALS[i].id] / 10) * 1.1));
    [f.swirl * f.spin, f.lift * f.spin, f.heat].forEach((x, i) => (this.needles[i].rotation.z = 2.1 - 4.2 * x + (calm ? 0 : Math.sin(now * 17 + i * 2) * 0.05 * f.spin)));
    this.beacon.material.emissiveIntensity = controls.lit ? (calm ? 1.5 : 1.2 + 1.1 * Math.sin(now * 3)) : 0;
    return { off, wind: f.spin * (0.35 + 0.65 * f.swirl), heat: f.heat };
  }
}
