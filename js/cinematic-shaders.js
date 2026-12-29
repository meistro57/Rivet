// filename: js/cinematic-shaders.js
// GLSL for the Cinematic renderer (issue #70). Everything is original and
// procedural: no textures, look-up tables or outside assets.

export const FULLSCREEN = `
varying vec2 vUv;
void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 1., 1.); }`;

const NOISE = `
float hash12(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash12(i), hash12(i + vec2(1., 0.)), f.x), mix(hash12(i + vec2(0., 1.)), hash12(i + vec2(1., 1.)), f.x), f.y);
}
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.1; a *= .5; } return s; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }`;

// Where a pixel is, from depth alone. Positions are world space.
const PLACE = `
uniform highp sampler2D tDepth;
uniform mat4 invProj, camWorld;
uniform vec3 eye;
uniform vec2 texel;
vec3 viewAt(vec2 uv, float z){ vec4 p = invProj * vec4(vec3(uv, z) * 2. - 1., 1.); return p.xyz / p.w; }
vec3 worldAt(vec2 uv, float z){ return mat3(camWorld) * viewAt(uv, z) + eye; }
vec3 normalAt(vec2 uv, float z, vec3 p){
  vec2 dx = vec2(texel.x, 0.), dy = vec2(0., texel.y);
  vec3 l = p - worldAt(uv - dx, texture2D(tDepth, uv - dx).x), r = worldAt(uv + dx, texture2D(tDepth, uv + dx).x) - p;
  vec3 d = p - worldAt(uv - dy, texture2D(tDepth, uv - dy).x), u = worldAt(uv + dy, texture2D(tDepth, uv + dy).x) - p;
  vec3 h = dot(l, l) < dot(r, r) ? l : r, v = dot(d, d) < dot(u, u) ? d : u;
  vec3 n = cross(h, v);
  float m = length(n);
  return m > 1e-9 ? n / m : vec3(0., 1., 0.);
}`;

/** Soft shade in corners and under things. Red is the shade, green the distance. */
export const SHADE = `
${NOISE}${PLACE}
varying vec2 vUv;
uniform float reach;
void main(){
  float z = texture2D(tDepth, vUv).x;
  if (z >= 1.) { gl_FragColor = vec4(1., 1e4, 0., 1.); return; }
  vec3 p = worldAt(vUv, z), n = normalAt(vUv, z, p);
  float dist = length(p - eye), a = ign(gl_FragCoord.xy) * 6.2831853, sum = 0.;
  vec2 size = vec2(texel.y / texel.x, 1.) ; // square steps on any screen
  float span = clamp(.62 * reach / dist, .004, .12);
  for (int i = 0; i < SHADE_STEPS; i++) {
    float k = (float(i) + .5) / float(SHADE_STEPS);
    float t = a + k * 6.2831853 * 3.;
    vec2 uv = vUv + vec2(cos(t) * texel.x / texel.y, sin(t)) * span * k;
    vec3 v = worldAt(uv, texture2D(tDepth, uv).x) - p;
    float vv = dot(v, v), vn = dot(v, n) - .015 - dist * .0012;
    float f = max(reach * reach - vv, 0.) / (reach * reach);
    sum += f * f * max(vn / (sqrt(vv) + .06), 0.);
  }
  float shade = 1. - min(1., 1.9 * sum / float(SHADE_STEPS));
  gl_FragColor = vec4(mix(shade, 1., smoothstep(50., 90., dist)), dist, 0., 1.);
}`;

/** Haze, sun shafts and the glow around lamps. Colour is light added; alpha is what gets through. */
export const AIR = `
${NOISE}${PLACE}
varying vec2 vUv;
uniform highp sampler2DShadow tShadow;
uniform mat4 sunMatrix;
uniform vec3 sunDir, sunColor, skyLow, skyTop, flashColor;
uniform float haze, shafts, flash, time;
uniform vec4 lampAt[LAMPS];
uniform vec3 lampColor[LAMPS];
uniform int lampCount;
void main(){
  float z = texture2D(tDepth, vUv).x;
  vec3 p = worldAt(vUv, min(z, .99999));
  vec3 v = p - eye;
  float far = length(v);
  vec3 rd = v / far;
  float dist = z >= 1. ? 190. : min(far, 190.);
  // Fog that thins with height, added up exactly along the ray.
  float b = .055, base = haze * .0052 * exp(-b * max(eye.y, -2.));
  float slope = abs(rd.y) < 1e-3 ? 1e-3 : rd.y;
  float depth = clamp(base * (1. - exp(-dist * slope * b)) / (slope * b), 0., 3.);
  float through = exp(-depth);
  float toward = max(dot(rd, sunDir), 0.);
  float phase = .22 + 1.5 * pow(toward, 5.) + 3. * pow(toward, 40.);
  float lit = 1.;
#if SHAFT_STEPS > 0
  if (shafts > .01) {
    lit = 0.;
    float reach = min(dist, 58.), jitter = ign(gl_FragCoord.xy);
    for (int i = 0; i < SHAFT_STEPS; i++) {
      vec3 q = eye + rd * reach * (float(i) + jitter) / float(SHAFT_STEPS);
      vec4 s = sunMatrix * vec4(q, 1.);
      vec3 c = s.xyz / s.w;
      bool inside = all(greaterThan(c, vec3(0.))) && all(lessThan(c, vec3(1.)));
      lit += inside ? texture(tShadow, vec3(c.xy, c.z - .0006)) : 1.;
    }
    lit = mix(1., lit / float(SHAFT_STEPS), min(1., reach / 6.));
    // Beyond the shadow map there is only open air.
    lit = mix(lit, 1., 1. - min(1., 58. / dist));
  }
#endif
  vec3 ambient = mix(skyLow, skyTop, .25 + .25 * rd.y);
  vec3 add = (1. - through) * (ambient * .8 + sunColor * phase * lit * .55 + flashColor * flash * .22);
  // Extra sparkle in the beams themselves, which is what makes them read as beams.
  add += sunColor * shafts * lit * lit * (pow(toward, 3.) * .05 + .006) * min(1., dist / 30.) * haze;
  for (int i = 0; i < LAMPS; i++) {
    if (i >= lampCount) break;
    vec3 q = eye - lampAt[i].xyz;
    float d = dot(rd, q), c = dot(q, q);
    float s = 1. / sqrt(max(c - d * d, .02));
    add += lampColor[i] * lampAt[i].w * s * (atan((dist + d) * s) - atan(d * s)) * (.0035 + .011 * haze);
  }
  gl_FragColor = vec4(add, through);
}`;

/** Smooths the noise out of a half-size buffer without smearing across edges. */
export const SMOOTH = `
varying vec2 vUv;
uniform sampler2D tIn;
uniform highp sampler2D tDepth;
uniform vec2 step, nearFar;
float far(vec2 uv){ float z = texture2D(tDepth, uv).x; return nearFar.x * nearFar.y / (nearFar.y - z * (nearFar.y - nearFar.x)); }
void main(){
  float here = far(vUv), total = 0.;
  vec4 sum = vec4(0.);
  for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
    vec2 uv = vUv + (vec2(float(x), float(y)) + .5) * step;
    float w = exp(-abs(far(uv) - here) * 6. / (here * .25 + .4)) + 1e-4;
    sum += texture2D(tIn, uv) * w;
    total += w;
  }
  gl_FragColor = sum / total;
}`;

/** Puddles, wet streets and the creek: marches the picture itself for reflections. */
export const MIRROR = `
${NOISE}${PLACE}
varying vec2 vUv;
uniform sampler2D tScene;
uniform mat4 viewProj;
uniform vec3 skyLow, skyTop, flashColor;
uniform float wet, rain, time, flash, frozen;
float ring(vec2 p){ // raindrop rings
  vec2 c = floor(p), f = fract(p) - .5;
  float h = hash12(c), t = fract(time * (.8 + .5 * h) + h * 7.);
  float r = length(f - (vec2(hash12(c + 3.1), hash12(c + 9.7)) - .5) * .4);
  return sin(34. * (r - t * .42)) * smoothstep(.07, .0, abs(r - t * .42)) * (1. - t);
}
void main(){
  gl_FragColor = vec4(0.);
  float z = texture2D(tDepth, vUv).x;
  if (z >= 1.) return;
  vec3 p = worldAt(vUv, z), n = normalAt(vUv, z, p);
  if (n.y < .93) return;
  vec2 q = abs(p.xz);
  float wide = max(q.x, q.y), narrow = min(q.x, q.y);
  float creek = step(abs(p.x - 90. - sin(p.z / 24.) * 4.), 8.) * step(abs(p.y + .7), .08);
  float paved = max(step(wide, 57.2), max(step(abs(wide - 62.), 5.2), step(narrow, 4.7)));
  paved *= 1. - step(abs(q.x - 14.5), 8.3) * step(abs(q.y - 14.5), 8.3); // lawns
  float puddle = smoothstep(.44, .56, fbm(p.xz * .21) + .10 * vnoise(p.xz * 1.7) - .06);
  float sheen = wet * mix(.10, mix(.42, 1., puddle), paved) * step(p.y, 9.);
  sheen = max(sheen, creek * mix(.85, .5, frozen));
  if (sheen < .02) return;
  float dist = length(p - eye);
  vec3 rd = (p - eye) / dist;
  float near = 1. - smoothstep(6., 26., dist);
  vec2 tilt = (vec2(vnoise(p.xz * 2.3 + time * .5), vnoise(p.zx * 2.3 - time * .4)) - .5) * mix(.05, .012, puddle) * (1. - .8 * frozen);
  tilt += creek * (1. - frozen) * (vec2(vnoise(p.xz * .9 + time * .8), vnoise(p.zx * 1.1 - time * .7)) - .5) * .09;
  if (rain > .01) tilt += rain * near * .05 * vec2(ring(p.xz * 2.6), ring(p.zx * 2.6 + 4.));
  vec3 m = normalize(vec3(tilt.x, 1., tilt.y));
  vec3 r = reflect(rd, m);
  r.y = abs(r.y);
  float fresnel = .05 + .95 * pow(1. - max(dot(-rd, m), 0.), 4.);
  vec3 sky = mix(skyLow, skyTop, smoothstep(0., .6, r.y)) + flashColor * flash * .15;
  vec3 color = sky;
#if MIRROR_STEPS > 0
  float t = .12 + .25 * ign(gl_FragCoord.xy), grow = 1.24;
  float stride = .16 + dist * .012;
  for (int i = 0; i < MIRROR_STEPS; i++) {
    vec3 h = p + r * t;
    vec4 c = viewProj * vec4(h, 1.);
    vec2 uv = c.xy / c.w * .5 + .5;
    if (c.w <= 0. || uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.) break;
    float sz = texture2D(tDepth, uv).x;
    float gap = length(h - eye) - length(worldAt(uv, sz) - eye);
    if (sz < 1. && gap > 0. && gap < stride * 2.2 + .25) {
      float lo = max(t - stride, 0.), hi = t;
      for (int k = 0; k < 5; k++) {
        float mid = (lo + hi) * .5;
        vec4 e = viewProj * vec4(p + r * mid, 1.);
        vec2 u = e.xy / e.w * .5 + .5;
        if (length(p + r * mid - eye) > length(worldAt(u, texture2D(tDepth, u).x) - eye)) { hi = mid; uv = u; } else lo = mid;
      }
      vec2 edge = smoothstep(vec2(0.), vec2(.08), uv) * smoothstep(vec2(0.), vec2(.08), 1. - uv);
      color = mix(sky, min(texture2D(tScene, uv).rgb, vec3(12.)), edge.x * edge.y);
      break;
    }
    t += stride;
    stride *= grow;
  }
#endif
  gl_FragColor = vec4(color, sheen * fresnel);
}`;

/** Puts it together, still in high range. */
export const COMBINE = `
${NOISE}${PLACE}
varying vec2 vUv;
uniform sampler2D tScene, tShade, tAir, tMirror;
uniform vec4 lampAt[LAMPS];
uniform vec3 lampColor[LAMPS];
uniform int lampCount;
uniform float wet, hasShade, hasMirror;
void main(){
  vec4 seen = texture2D(tScene, vUv);
  vec3 c = seen.rgb;
  float z = texture2D(tDepth, vUv).x;
  if (z < 1.) {
    vec3 p = worldAt(vUv, z);
    float bright = max(c.r, max(c.g, c.b));
    vec3 lamps = vec3(0.);
    if (lampCount > 0) {
      vec3 n = normalAt(vUv, z, p);
      for (int i = 0; i < LAMPS; i++) {
        if (i >= lampCount) break;
        vec3 l = lampAt[i].xyz - p;
        float d2 = dot(l, l);
        float facing = max(dot(n, l) / sqrt(d2 + .01), 0.);
        lamps += lampColor[i] * lampAt[i].w * (facing * .92 + .08) / (1. + .34 * d2) * smoothstep(420., 160., d2);
      }
    }
    if (hasShade > .5) c *= mix(texture2D(tShade, vUv).r, 1., smoothstep(.9, 1.8, bright));
    c += min(c, vec3(1.)) * lamps * 6.;
    if (hasMirror > .5) {
      vec4 m = texture2D(tMirror, vUv);
      c = c * (1. - .34 * wet * step(p.y, 9.)) * (1. - m.a) + m.rgb * m.a;
    }
  }
  vec4 air = texture2D(tAir, vUv);
  c = c * air.a + air.rgb;
  // Name tags and falling weather mark themselves in alpha: they're nearer than what's behind them.
  gl_FragColor = vec4(mix(seen.rgb * mix(1.2, air.a, .35), c, clamp(seen.a, 0., 1.)), 1.);
}`;

export const BLOOM_DOWN = `
varying vec2 vUv;
uniform sampler2D tIn;
uniform vec2 step;
uniform float first, threshold;
vec3 tap(vec2 o){
  vec3 c = min(texture2D(tIn, vUv + o * step).rgb, vec3(40.));
  if (first > .5) {
    float b = max(c.r, max(c.g, c.b));
    c *= smoothstep(threshold * .7, threshold * 1.6, b);
    c /= 1. + .25 * b; // stops lone bright pixels from sparkling
  }
  return c;
}
void main(){
  vec3 c = tap(vec2(0.)) * .125;
  c += (tap(vec2(-1., -1.)) + tap(vec2(1., -1.)) + tap(vec2(-1., 1.)) + tap(vec2(1., 1.))) * .125;
  c += (tap(vec2(-2., -2.)) + tap(vec2(2., -2.)) + tap(vec2(-2., 2.)) + tap(vec2(2., 2.))) * .03125;
  c += (tap(vec2(-2., 0.)) + tap(vec2(2., 0.)) + tap(vec2(0., -2.)) + tap(vec2(0., 2.))) * .0625;
  gl_FragColor = vec4(max(c, 0.), 1.);
}`;

export const BLOOM_UP = `
varying vec2 vUv;
uniform sampler2D tIn, tBase;
uniform vec2 step;
uniform float spread;
void main(){
  vec3 c = texture2D(tIn, vUv).rgb * 4.;
  for (int i = 0; i < 4; i++) {
    vec2 d = i == 0 ? vec2(1., 0.) : i == 1 ? vec2(-1., 0.) : i == 2 ? vec2(0., 1.) : vec2(0., -1.);
    c += texture2D(tIn, vUv + d * step).rgb * 2.;
    c += texture2D(tIn, vUv + (d + d.yx * vec2(1., -1.)) * step).rgb;
  }
  gl_FragColor = vec4(texture2D(tBase, vUv).rgb + c / 16. * spread, 1.);
}`;

/** Exposure, glow, grade and film curve. The curve is Three.js's own, the same one Classic uses. */
export const FINISH = `
${NOISE}
varying vec2 vUv;
uniform sampler2D tLit, tBloom;
uniform float exposure, glow, time, aspect;
uniform vec3 tint;
void main(){
  vec3 c = texture2D(tLit, vUv).rgb + texture2D(tBloom, vUv).rgb * glow;
  c *= exposure;
  float l = dot(c, vec3(.2126, .7152, .0722));
  c = mix(vec3(l), c, 1.1);
  c = mix(c * tint, c, smoothstep(0., .55, l)); // cool or warm the shadows only
  vec2 v = (vUv - .5) * vec2(min(aspect, 1.4), 1.);
  c *= 1. - .34 * smoothstep(.25, .95, length(v));
  gl_FragColor = vec4(max(c, 0.), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += (hash12(gl_FragCoord.xy + fract(time) * 61.) - .5) / 170.;
}`;

// ---------- Sky ----------

export const SKY_VERTEX = "varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }";
export const SKY = `
${NOISE}
varying vec3 d;
uniform vec3 top, low, sun, glow, flashColor, flashDir;
uniform float night, cover, storm, time, flash, gold;
uniform vec2 drift;
float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float cloud(vec2 p){ return fbm(p + fbm(p * .7 + time * .006) * .9); }
void main(){
  vec3 n = normalize(d);
  float up = clamp(n.y, 0., 1.);
  float s = max(dot(n, sun), 0.);
  vec3 c = mix(low, top, pow(up, .5));
  c = max(mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, 1.5 - .4 * cover), 0.) * (1.12 + .2 * (1. - night)); // the film curve takes this back
  float day = 1. - night;
  c = mix(c, vec3(1.25, .50, .16) * (.35 + .9 * pow(s, 4.)), gold * (.18 + .82 * pow(s, 2.)) * exp(-up * 3.2) * .85);
  c += glow * (pow(s, 5.) * .32 + pow(s, 60.) * .5) * (1. - .7 * cover);
  vec3 disc = mix(vec3(.75, .85, 1.1) * 2.2, glow * 14., day) * smoothstep(.99935, .9997, s);
  vec3 g = n * 130.;
  float star = step(.9955, hash(floor(g))) * smoothstep(.24, .04, length(fract(g) - .5));
  disc += night * star * smoothstep(.04, .35, n.y) * (.7 + .8 * hash(floor(g) + 3.));
  float m = 0.;
  if (n.y > .015) {
    vec2 p = n.xz / (n.y + .16) * 1.25 + drift;
    float a = cloud(p);
    float edge = .78 - .62 * cover;
    m = smoothstep(edge, edge + .34, a) * smoothstep(.015, .16, n.y);
    float lit = clamp(a - cloud(p - sun.xz * .22) + .5, 0., 1.);
    vec3 dark = mix(low * .62, top * .5, .4), bright = mix(low * 1.25 + glow * .28, glow * 1.5 + low * .4, pow(s, 3.) * .8);
    vec3 body = mix(dark, bright, lit * (1. - .55 * storm));
    body = mix(body, dark * .55, storm * (.35 + .65 * smoothstep(.45, .85, a)));
    body += flashColor * flash * (.05 + 1.5 * pow(max(dot(n, flashDir), 0.), 9.)) * a * a;
    c = mix(c, body, m * .94);
  }
  c += disc * (1. - m);
  c += flashColor * flash * .025;
  gl_FragColor = vec4(c, 1.);
}`;

// ---------- Particles ----------
// Positions live in a texture and are moved by the GPU. They are kept relative
// to the camera, so half-float buffers stay precise anywhere in town.

export const FIELD_MOVE = `
varying vec2 vUv;
uniform sampler2D tPos;
uniform vec3 shift, eye, box, wind;
uniform float dt, time, fall, swirl;
// A sum of divergence-free waves: it stirs without ever bunching particles up.
vec3 flow(vec3 p, float t){
  return vec3(sin(p.z + t) + .8 * cos(p.y - t * .7), sin(p.x - t * .6) + .8 * cos(p.z + t * .4), sin(p.y + t * .5) + .8 * cos(p.x + t * .9));
}
void main(){
  vec4 p = texture2D(tPos, vUv);
  vec3 q = p.xyz - shift, w = q + eye;
  float gust = .75 + .5 * sin(time * .37 + w.x * .05) * sin(time * .23 + w.z * .04);
  vec3 v = wind * gust;
  v += (flow(w * .22, time * .35) * .65 + flow(w * .71 + 5., time * .8) * .35) * swirl;
  v.y -= fall * (.7 + .6 * p.w);
  q += v * dt;
  gl_FragColor = vec4(mod(q + box * .5, box) - box * .5, p.w);
}`;

export const FIELD_VERTEX = `
uniform sampler2D tPos;
uniform vec3 eye, box, wind, ambient, sunColor, flashColor, dryMin, dryMax, dryTheatreMin, dryTheatreMax;
uniform float side, fall, size, stretch, time, pixel, kind, flash;
uniform highp sampler2DShadow tShadow;
uniform mat4 sunMatrix;
uniform float hasShadow;
uniform vec4 lampAt[LAMPS];
uniform vec3 lampColor[LAMPS];
uniform int lampCount;
varying vec2 at;
varying vec4 tone;
void main(){
  float id = float(gl_InstanceID);
  vec4 p = texture2D(tPos, (vec2(mod(id, side), floor(id / side)) + .5) / side);
  vec3 w = p.xyz + eye;
  float s = p.w;
  vec4 v = viewMatrix * vec4(w, 1.);
  float d = max(-v.z, .01);
  float edge = smoothstep(.5, .38, max(abs(p.x) / box.x, abs(p.z) / box.z)) * smoothstep(.5, .42, abs(p.y) / box.y);
  at = position.xy * 2.;
  float wide = size * (.6 + .8 * s), grown = max(wide, pixel * d * 1.1);
  float a = edge * (wide / grown) * smoothstep(.5, kind < .5 ? 7. : 4., d);
  vec2 along = vec2(0., 1.);
  float tall = grown;
  if (kind < .5) { // rain: a streak along its own path
    vec3 go = mat3(viewMatrix) * normalize(vec3(wind.x, -fall, wind.z));
    along = normalize(go.xy + vec2(1e-4));
    tall = stretch * (.6 + .8 * s) * length(go.xy);
  } else if (kind > 2.5) { // leaves tumble
    float r = time * (1.5 + 3. * s) + s * 40.;
    along = vec2(cos(r), sin(r));
    tall = grown * (.35 + .65 * abs(sin(r * 1.3)));
  }
  v.xy += along * position.y * tall * 2. + vec2(along.y, -along.x) * position.x * grown * 2.;
  vec3 light = ambient;
  float sunny = 1.;
  if (hasShadow > .5) {
    vec4 c = sunMatrix * vec4(w, 1.);
    vec3 k = c.xyz / c.w;
    if (all(greaterThan(k, vec3(0.))) && all(lessThan(k, vec3(1.)))) sunny = texture(tShadow, vec3(k.xy, k.z - .0006));
  }
  light += sunColor * sunny * .5 + flashColor * flash * .35;
  for (int i = 0; i < LAMPS; i++) {
    if (i >= lampCount) break;
    vec3 l = lampAt[i].xyz - w;
    light += lampColor[i] * lampAt[i].w * 2.6 / (1. + .5 * dot(l, l));
  }
  if (kind < .5) { tone = vec4(light * vec3(.62, .72, .85), .34 * a); }
  else if (kind < 1.5) { tone = vec4(light, .92 * a); }
  else if (kind < 2.5) { tone = vec4(sunColor * sunny * 1.2 + light * .2, a * (.05 + .4 * s * s) * (.6 + .4 * sin(time * 2. + s * 50.))); }
  else { tone = vec4(light * mix(vec3(.75, .32, .08), vec3(.8, .6, .15), fract(s * 7.)), a); }
  if ((all(greaterThan(w, dryMin)) && all(lessThan(w, dryMax))) || (all(greaterThan(w, dryTheatreMin)) && all(lessThan(w, dryTheatreMax)))) tone.a = 0.;
  gl_Position = tone.a < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * v;
}`;

export const FIELD_FRAGMENT = `
uniform float kind;
varying vec2 at;
varying vec4 tone;
void main(){
  float r = length(at);
  float a = kind < .5 ? (1. - at.x * at.x) * smoothstep(1., .2, abs(at.y)) : kind > 2.5 ? step(abs(at.x) + at.y * at.y, 1.) : smoothstep(1., .25, r);
  gl_FragColor = vec4(tone.rgb, tone.a * a);
}`;

// ---------- Surfaces ----------
// Adds brick courses, paving joints, grain and grime to the town's own
// materials. World-space and procedural, so no model or texture changes.

export const SURFACE_VERTEX_PARS = "varying vec3 vPlace;\n";
export const SURFACE_VERTEX = "\nvPlace = (modelMatrix * vec4(transformed, 1.)).xyz;\n";
export const SURFACE_PARS = `
varying vec3 vPlace;
uniform float uWet, uWinter;
${NOISE}
`;
export const surfaceColor = (bricks) => `
{
  vec3 face = cross(dFdx(vPlace), dFdy(vPlace));
  face /= max(length(face), 1e-9);
  vec3 way = abs(face);
  vec2 q = way.y > .6 ? vPlace.xz : way.x > way.z ? vPlace.zy : vPlace.xy;
  float d = length(vPlace - cameraPosition);
  float close = 1. - smoothstep(12., 42., d);
  vec3 base = diffuseColor.rgb;
  float top = max(base.r, max(base.g, base.b)), bottom = min(base.r, min(base.g, base.b));
  float snowy = uWinter * step(.6, bottom) * step(.5, face.y);
  float grime = fbm(q * .31 + 3.), grain = vnoise(q * 11.);
  float k = 1. + (grime - .47) * .42 * (1. - .75 * snowy) + (grain - .5) * .16 * close;
  if (way.y < .4) k *= mix(.72, 1., smoothstep(-.1, 1.1, vPlace.y + (grime - .5) * .9)); // splash marks low on walls
  float mx = max(fwidth(q.x), fwidth(q.y));
${bricks ? `
  bool red = base.g < base.r * .33 && base.b > base.r * .068 && base.r > .09;
  bool stone = top - bottom < .16 && bottom > .22 && face.y > .9 && vPlace.y > .08 && vPlace.y < .3 && snowy < .5;
  if (red && way.y < .4) {
    vec2 b = q / vec2(.46, .165);
    float row = floor(b.y);
    b.x += .5 * mod(row, 2.);
    vec2 f = abs(fract(b) - .5);
    float line = max(smoothstep(.5 - .035 - mx / .46, .5, f.x), smoothstep(.5 - .085 - mx / .165, .5, f.y));
    float show = 1. - smoothstep(.02, .085, mx);
    k *= mix(1., .72 + .5 * hash12(vec2(row, floor(b.x))), show * .8);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42, .38, .33) * (.6 + .4 * grain), line * show * .62);
  } else if (stone) {
    vec2 b = q / vec2(1.5, 1.5);
    b.x += .5 * mod(floor(b.y), 2.);
    vec2 f = abs(fract(b) - .5);
    float line = smoothstep(.5 - .014 - mx / 1.5, .5 - .004, max(f.x, f.y)), show = 1. - smoothstep(.05, .3, mx);
    k *= mix(1., .86 + .24 * hash12(floor(b)), show);
    k *= 1. - .42 * line * show;
  } else if (face.y > .8 && base.g > base.r * 1.15 && base.g > base.b * 1.15) { // grass
    k *= .82 + .42 * vnoise(q * vec2(26., 7.)) * close + .18 * (1. - close);
  }` : ""}
  diffuseColor.rgb *= k;
  diffuseColor.rgb *= 1. - .22 * uWet * step(-.2, face.y);
}
`;
export const SURFACE_ROUGHNESS = "\nroughnessFactor = mix(roughnessFactor, roughnessFactor * .45, uWet * .8);\n";

/**
 * Panes with something behind them: frames, a glazing bar, curtains and shelves.
 * `lit` rooms glow unevenly; dark ones only show the bars.
 */
export const PANE_VERTEX_PARS = "varying vec3 vPane;\nvarying float vRoom;\n";
export const PANE_VERTEX = "\nvPane = position;\nvRoom = fract(dot(instanceMatrix[3].xyz, vec3(.731, .417, .293)));\n";
export const PANE_PARS = "\nvarying vec3 vPane;\nvarying float vRoom;\nvec2 paneBars(){ vec2 p = abs(vPane.xy), w = fwidth(vPane.xy) + 1e-4; float edge = max(smoothstep(.462 - w.x, .462 + w.x, p.x), smoothstep(.462 - w.y, .462 + w.y, p.y)); float bar = max(1. - smoothstep(.012, .012 + w.x * 1.5, p.x), 1. - smoothstep(.014, .014 + w.y * 1.5, abs(vPane.y - .16))); return vec2(edge, bar); }\n";
export const PANE_COLOR = "\n{ vec2 k = paneBars(); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.05, .06, .06), max(k.x, k.y * .85)); }\n";
export const PANE_GLOW = `
{
  vec2 k = paneBars();
  float r = vRoom, y = vPane.y + .5, x = vPane.x;
  float curtain = smoothstep(.20 + .14 * r, .34 + .12 * r, abs(x)) * step(.35, fract(r * 5.));
  float fold = .75 + .25 * sin(x * 95.);
  float shelf = step(.55, fract(r * 13.)) * (1. - smoothstep(.02, .03, abs(fract(y * 3.4 + r) - .5) - .02)) * step(y, .62);
  float sill = (1. - smoothstep(.10 + .12 * r, .14 + .12 * r, y + .05 * step(.5, fract(x * 4. + r * 9.)))) * .75;
  float lampLit = exp(-9. * dot(vec2(x - (r - .5) * .5, y - .72), vec2(x - (r - .5) * .5, y - .72)));
  float room = (.26 + .3 * y + 1.15 * lampLit) * mix(1., .5 * fold, curtain) * (1. - .55 * shelf) * (1. - sill);
  totalEmissiveRadiance *= room * mix(vec3(1.05, .98, .85), vec3(1.0, .78, .55), fract(r * 7.)) * (1. - max(k.x, k.y * .9));
}
`;

// ---------- Lightning ----------

export const BOLT_VERTEX = `
attribute vec3 from, to;
attribute float wide;
uniform float pixel;
varying float across;
void main(){
  vec4 a = viewMatrix * vec4(from, 1.), b = viewMatrix * vec4(to, 1.);
  vec4 p = position.y > 0. ? b : a;
  vec2 way = normalize(b.xy / max(-b.z, .1) - a.xy / max(-a.z, .1) + vec2(1e-5));
  float w = max(.055 * wide, pixel * max(-p.z, .1) * .9);
  p.xy += vec2(way.y, -way.x) * position.x * w * 2. + way * position.y * w * .6;
  across = position.x * 2.;
  gl_Position = projectionMatrix * p;
}`;
export const BOLT_FRAGMENT = `
uniform vec3 color;
varying float across;
void main(){ float k = 1. - abs(across); gl_FragColor = vec4(color * (k * k * 1.4 + .15), 1.); }`;
