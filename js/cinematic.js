// filename: js/cinematic.js
// The Cinematic renderer (issue #70): a second way to draw the same town.
//
// Classic stays the default and is never changed by this file. attach() swaps in
// richer materials, sky and particles; detach() puts every one of them back.
// It only ever reads the game: nothing here can move a player, change the
// weather or send a message.
//
// Lifecycle: support() -> new -> attach() -> render() each frame, resize() and
// setTier() as needed -> detach() or dispose().

import * as T from "../vendor/three.js";
import { CALM_MOOD, LIMITS, bufferMegabytes, budgetFor, cinematicSupport, seeded } from "./cinematic-core.js";
import {
  AIR, BLOOM_DOWN, BLOOM_UP, COMBINE, FIELD_FRAGMENT, FIELD_MOVE, FIELD_VERTEX, FINISH, FULLSCREEN, MIRROR, PANE_COLOR, PANE_GLOW, PANE_PARS, PANE_VERTEX, PANE_VERTEX_PARS, SHADE, SKY, SKY_VERTEX, SMOOTH,
  SURFACE_PARS, SURFACE_ROUGHNESS, SURFACE_VERTEX, SURFACE_VERTEX_PARS, surfaceColor,
} from "./cinematic-shaders.js";

const KINDS = {
  rain: { kind: 0, fall: 15, swirl: 0.5, size: 0.0045, stretch: 0.2, box: [40, 22, 40], share: 1 },
  snow: { kind: 1, fall: 1.25, swirl: 0.9, size: 0.026, stretch: 0, box: [44, 22, 44], share: 1 },
  dust: { kind: 2, fall: 0.03, swirl: 0.22, size: 0.006, stretch: 0, box: [26, 13, 26], share: 0.3 },
  leaves: { kind: 3, fall: 0.8, swirl: 1.5, size: 0.055, stretch: 0, box: [46, 16, 46], share: 0.06 },
  embers: { kind: 2, fall: -0.7, swirl: 1.1, size: 0.02, stretch: 0, box: [30, 16, 30], share: 0.3 },
};
const NOWHERE = new T.Vector3(1e6, 1e6, 1e6);
const LAMP_COLOR = new T.Color("#ffc474");

export function detectSupport(renderer) {
  const gl = renderer.getContext();
  const webgl2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
  return cinematicSupport({
    webgl2,
    colorBufferFloat: webgl2 && Boolean(gl.getExtension("EXT_color_buffer_float")),
    colorBufferHalfFloat: webgl2 && Boolean(gl.getExtension("EXT_color_buffer_half_float")),
    vertexTextures: gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS),
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
  });
}

export class CinematicRenderer {
  /** `makePmrem` lets tests stand in for the part of Three.js that needs a real graphics chip. */
  constructor({ renderer, scene, world, touch = false, tier = "medium", makePmrem = (r) => new T.PMREMGenerator(r) }) {
    const support = detectSupport(renderer);
    if (!support.ok) throw Object.assign(new Error("cinematic unavailable"), { reason: support.reason });
    this.renderer = renderer;
    this.scene = scene;
    this.world = world;
    this.touch = touch;
    this.fullFloat = support.fullFloat;
    this.mood = CALM_MOOD;
    this.attached = false;
    this.extraLamps = []; // [{ x, y, z, power, color }], e.g. the storm's arcs
    this.flash = { level: 0, dir: new T.Vector3(0.3, 0.6, -0.5).normalize(), color: new T.Color(0.72, 0.82, 1.25) };
    this.targets = [];
    this.stats = { calls: 0, triangles: 0 };
    this.lastEye = new T.Vector3();
    this.lampTimer = 0;
    this.skyAge = Infinity;

    // One set of values shared by every pass, so nothing can disagree.
    const v = (value) => ({ value });
    this.shared = {
      tDepth: v(null), invProj: v(new T.Matrix4()), camWorld: v(new T.Matrix4()), viewProj: v(new T.Matrix4()), eye: v(new T.Vector3()), texel: v(new T.Vector2()),
      tShadow: v(null), sunMatrix: v(new T.Matrix4()), hasShadow: v(0),
      sunDir: v(new T.Vector3(0, 1, 0)), sunColor: v(new T.Color()), skyLow: v(new T.Color()), skyTop: v(new T.Color()), ambient: v(new T.Color()),
      flash: v(0), flashColor: v(this.flash.color), flashDir: v(this.flash.dir),
      lampAt: v(Array.from({ length: LIMITS.lamps }, () => new T.Vector4())), lampColor: v(Array.from({ length: LIMITS.lamps }, () => new T.Color())), lampCount: v(0),
      time: v(0), wet: v(0), haze: v(0), shafts: v(0), rain: v(0), frozen: v(world.winter ? 1 : 0), cover: v(0), storm: v(0), drift: v(new T.Vector2()), gold: v(0), nearFar: v(new T.Vector2()),
      uWet: v(0), uWinter: v(world.winter ? 1 : 0),
    };

    this.quad = new T.Mesh(new T.BufferGeometry().setAttribute("position", new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)));
    this.quad.frustumCulled = false;
    this.stage = new T.Scene();
    this.stage.add(this.quad);
    this.lens = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    try {
      this.pmrem = makePmrem(renderer);
      this.#sky();
      this.#surfaces();
      this.setTier(tier);
    } catch (error) {
      this.dispose(); // don't leave half a renderer behind
      throw error;
    }
  }

  // ---------- Building ----------

  #pass(fragmentShader, uniforms = {}, defines = {}, toneMapped = false) {
    return new T.ShaderMaterial({
      vertexShader: FULLSCREEN, fragmentShader, defines: { LAMPS: this.budget.lamps, ...defines },
      uniforms: { ...this.shared, ...uniforms }, depthTest: false, depthWrite: false, blending: T.NoBlending, toneMapped,
    });
  }

  #target(w, h, options = {}) {
    const t = new T.WebGLRenderTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), {
      type: T.HalfFloatType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false, generateMipmaps: false, ...options,
    });
    this.targets.push(t);
    return t;
  }

  /** The same sky colours as Classic, straight from the town, with clouds, stars and a sun worth looking at. */
  #sky() {
    const from = this.world.skyMat.uniforms;
    this.skyMat = new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, fog: false, vertexShader: SKY_VERTEX, fragmentShader: SKY,
      uniforms: { ...this.shared, top: from.top, low: from.low, sun: from.sun, glow: from.glow, night: from.night },
    });
    // The same sky once more, very small, to light shiny things.
    this.skyScene = new T.Scene();
    this.skyScene.add(new T.Mesh(new T.SphereGeometry(50, 24, 16), this.skyMat));
  }

  #surfaces() {
    const { matte, facet, steel } = this.world.mats;
    const shared = this.shared;
    const rich = (material, bricks) => {
      const m = material.clone();
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uWet = shared.uWet;
        shader.uniforms.uWinter = shared.uWinter;
        shader.vertexShader = SURFACE_VERTEX_PARS + shader.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>${SURFACE_VERTEX}`);
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", `#include <common>${SURFACE_PARS}`)
          .replace("#include <color_fragment>", `#include <color_fragment>${surfaceColor(bricks)}`)
          .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>${SURFACE_ROUGHNESS}`);
      };
      m.customProgramCacheKey = () => `rivet-cinematic-${bricks}`;
      return m;
    };
    const pane = (material, lit) => {
      const m = material.clone();
      m.onBeforeCompile = (shader) => {
        shader.vertexShader = PANE_VERTEX_PARS + shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>${PANE_VERTEX}`);
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", `#include <common>${PANE_PARS}`)
          .replace("#include <color_fragment>", `#include <color_fragment>${PANE_COLOR}`)
          .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>${lit ? PANE_GLOW : ""}`);
      };
      m.customProgramCacheKey = () => `rivet-cinematic-pane-${lit}`;
      return m;
    };
    const { litGlass, darkGlass } = this.world;
    this.litPane = pane(litGlass, true);
    this.rich = new Map([[litGlass, this.litPane], [darkGlass, pane(darkGlass, false)], [matte, rich(matte, true)], [facet, rich(facet, false)], [steel, rich(steel, false)]]);
  }

  setTier(name) {
    this.budget = budgetFor(name, { touch: this.touch });
    const wasOn = this.attached;
    if (wasOn) this.detach();
    this.#freePasses();
    const b = this.budget;
    const t = (value = null) => ({ value });
    this.passes = {
      shade: b.shade ? this.#pass(SHADE, { reach: t(0.95) }, { SHADE_STEPS: b.shade }) : null,
      air: this.#pass(AIR, {}, { SHAFT_STEPS: b.shaftSteps }),
      smooth: this.#pass(SMOOTH, { tIn: t(), step: t(new T.Vector2()) }),
      mirror: b.mirrorSteps ? this.#pass(MIRROR, { tScene: t() }, { MIRROR_STEPS: b.mirrorSteps }) : null,
      combine: this.#pass(COMBINE, { tScene: t(), tShade: t(), tAir: t(), tMirror: t(), hasShade: t(0), hasMirror: t(0) }),
      down: this.#pass(BLOOM_DOWN, { tIn: t(), step: t(new T.Vector2()), first: t(0), threshold: t(1) }),
      up: this.#pass(BLOOM_UP, { tIn: t(), tBase: t(), step: t(new T.Vector2()), spread: t(0.85) }),
      finish: this.#pass(FINISH, { tLit: t(), tBloom: t(), exposure: t(1), glow: t(0.1), aspect: t(1), tint: t(new T.Color(1, 1, 1)) }, {}, true),
    };
    this.#field();
    this.resize();
    if (wasOn) this.attach();
  }

  /** The particles: one texture of positions, moved by the GPU, drawn as little cards. */
  #field() {
    const side = this.budget.field;
    const type = this.fullFloat ? T.FloatType : T.HalfFloatType;
    const start = new Float32Array(side * side * 4);
    const rand = seeded(side); // the same every time, so lab pictures repeat
    for (let i = 0; i < start.length; i++) start[i] = rand();
    for (let i = 0; i < start.length; i += 4) for (let k = 0; k < 3; k++) start[i + k] = (start[i + k] - 0.5) * 60;
    this.seedMap = new T.DataTexture(start, side, side, T.RGBAFormat, T.FloatType);
    this.seedMap.needsUpdate = true;
    const make = () => new T.WebGLRenderTarget(side, side, { type, format: T.RGBAFormat, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: false, generateMipmaps: false });
    this.positions = [make(), make()];
    this.fieldFresh = true;
    const v = (value) => ({ value });
    this.fieldUniforms = {
      tPos: v(null), shift: v(new T.Vector3()), box: v(new T.Vector3(40, 20, 40)), wind: v(new T.Vector3()), dt: v(0), fall: v(1), swirl: v(1), side: v(side), size: v(0.03), stretch: v(0), pixel: v(0.002), kind: v(1),
      dryMin: v(this.world.dry?.min ?? NOWHERE), dryMax: v(this.world.dry?.max ?? NOWHERE),
      dryTheatreMin: v(this.world.dryTheatre?.min ?? NOWHERE), dryTheatreMax: v(this.world.dryTheatre?.max ?? NOWHERE),
    };
    this.passes.move = this.#pass(FIELD_MOVE, this.fieldUniforms);
    const g = new T.InstancedBufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = 0;
    // Alpha is written as "how much of what's behind still shows", for the combine pass.
    this.fieldMat = new T.ShaderMaterial({
      vertexShader: FIELD_VERTEX, fragmentShader: FIELD_FRAGMENT, defines: { LAMPS: this.budget.lamps }, uniforms: { ...this.shared, ...this.fieldUniforms },
      transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.CustomBlending, blendSrc: T.SrcAlphaFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor,
    });
    this.field = new T.Mesh(g, this.fieldMat);
    this.field.name = "cinematic-weather";
    this.field.frustumCulled = false;
    this.field.renderOrder = 5;
  }

  resize() {
    for (const t of this.targets) {
      t.depthTexture?.dispose();
      t.dispose();
    }
    this.targets = [];
    const size = this.renderer.getDrawingBufferSize(new T.Vector2());
    // Never more pixels than the cap, however big the window gets.
    const axis = this.renderer.capabilities?.maxTextureSize || 4096;
    const k = Math.min(1, Math.sqrt(LIMITS.pixels / Math.max(1, size.x * size.y)), axis / Math.max(1, size.x), axis / Math.max(1, size.y));
    const w = (this.width = Math.max(1, Math.round(size.x * k)));
    const h = (this.height = Math.max(1, Math.round(size.y * k)));
    const b = this.budget;
    const depthTexture = new T.DepthTexture(w, h, T.UnsignedIntType);
    this.main = this.#target(w, h, { depthBuffer: true, depthTexture, samples: b.samples });
    const aw = w * b.air;
    const ah = h * b.air;
    this.small = { shade: b.shade ? [this.#target(aw, ah), this.#target(aw, ah)] : null, air: [this.#target(aw, ah), this.#target(aw, ah)], mirror: b.mirrorSteps ? [this.#target(aw, ah), this.#target(aw, ah)] : null };
    this.lit = this.#target(w, h);
    this.bloom = [];
    for (let i = 0, bw = w / 2, bh = h / 2; i < b.bloomLevels && Math.min(bw, bh) >= 4; i++, bw /= 2, bh /= 2) this.bloom.push({ down: this.#target(bw, bh), up: this.#target(bw, bh) });
    this.shared.texel.value.set(1 / w, 1 / h);
  }

  // ---------- Switching on and off ----------

  attach() {
    if (this.attached) return;
    const { world, scene, renderer } = this;
    // Note how everything was before touching any of it, so a failure part-way can still be undone.
    this.swapped = [];
    this.glows = new Set();
    this.had = { snow: world.snow?.visible, environment: scene.environment, intensity: scene.environmentIntensity, autoReset: renderer.info.autoReset };
    this.attached = true;
    try {
      const swap = (o, material) => {
        this.swapped.push([o, o.material]);
        o.material = material;
      };
      scene.traverse((o) => {
        if (o.material?.blending === T.AdditiveBlending && !o.material.isShaderMaterial) this.glows.add(o.material);
        const m = this.budget.detail && this.rich.get(o.material);
        if (m) swap(o, m);
      });
      swap(world.dome, this.skyMat);
      if (world.snow) world.snow.visible = false; // the particle field does the snowing
      scene.environment = this.environment?.texture ?? null;
      renderer.info.autoReset = false;
      scene.add(this.field);
      renderer.shadowMap.needsUpdate = true;
    } catch (error) {
      this.detach();
      throw error;
    }
  }

  detach() {
    if (!this.attached) return;
    this.attached = false;
    const { world, scene, renderer, had } = this;
    for (const [o, material] of this.swapped) o.material = material;
    this.swapped = [];
    if (world.snow) world.snow.visible = had.snow;
    scene.environment = had.environment;
    scene.environmentIntensity = had.intensity;
    renderer.info.autoReset = had.autoReset;
    if (this.field) scene.remove(this.field);
    renderer.setRenderTarget(null);
  }

  // ---------- Every frame ----------

  #draw(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.stage, this.lens);
  }

  #lamps(eye, night, dt) {
    const u = this.shared;
    const max = this.budget.lamps;
    if ((this.lampTimer -= dt) <= 0) {
      this.lampTimer = 0.25;
      const reach = (l) => (l[0] - eye.x) ** 2 + (l[2] - eye.z) ** 2;
      this.nearLamps = night > 0.02 ? [...this.world.lamps].sort((a, b) => reach(a) - reach(b)).slice(0, max) : [];
    }
    let n = 0;
    for (const l of this.extraLamps) {
      if (n >= max) break;
      // Optional venues must not take the whole renderer down with malformed lamps.
      if (!l?.color?.isColor || l.power <= 0 ||
        ![l.x, l.y, l.z, l.power, l.color.r, l.color.g, l.color.b].every(Number.isFinite)) continue;
      u.lampAt.value[n].set(l.x, l.y, l.z, l.power);
      u.lampColor.value[n++].copy(l.color);
    }
    for (const [i, [x, y, z]] of (this.nearLamps ?? []).entries()) {
      if (n >= max) break;
      // The furthest few fade, so lamps don't pop as you walk.
      const fade = Math.min(1, (max - i) / 3);
      u.lampAt.value[n].set(x, y + 3.75, z, night * fade);
      u.lampColor.value[n++].copy(LAMP_COLOR);
    }
    u.lampCount.value = n;
  }

  #weather(eye, dt) {
    const f = this.fieldUniforms;
    const { mood } = this;
    const k = KINDS[mood.falling];
    const count = k ? Math.min(this.budget.particles, Math.round(this.budget.particles * k.share * Math.min(1, mood.amount))) : 0;
    this.field.geometry.instanceCount = count;
    this.field.visible = count > 0;
    if (!count) return;
    f.kind.value = k.kind;
    f.fall.value = k.fall;
    f.swirl.value = k.swirl;
    f.size.value = k.size;
    f.stretch.value = k.stretch;
    f.box.value.set(...k.box);
    f.wind.value.set(mood.wind.x, 0, mood.wind.z);
    f.dt.value = dt;
    f.shift.value.copy(eye).sub(this.lastEye);
    if (f.shift.value.lengthSq() > 900) f.shift.value.set(0, 0, 0); // climbed down a hatch, not walked
    f.tPos.value = this.fieldFresh ? this.seedMap : this.positions[0].texture;
    this.fieldFresh = false;
    this.#draw(this.passes.move, this.positions[1]);
    this.positions.reverse();
    f.tPos.value = this.positions[0].texture;
  }

  /** A soft reflection of the sky for steel and glass. Redrawn only when the sky has really changed. */
  #environment(dt) {
    const { low, top } = this.skyMat.uniforms;
    const key = low.value.r + low.value.g * 2 + top.value.b * 3 + this.mood.cover + this.mood.storm;
    if ((this.skyAge += dt) < 6 && this.environment) return;
    if (this.environment && Math.abs(key - this.skyKey) < 0.04) return;
    this.skyAge = 0;
    this.skyKey = key;
    const old = this.environment;
    const flash = this.shared.flash.value;
    this.shared.flash.value = 0;
    try {
      this.environment = this.pmrem.fromScene(this.skyScene, 0, 0.1, 100);
    } finally {
      this.shared.flash.value = flash;
    }
    this.scene.environment = this.environment.texture;
    old?.dispose();
  }

  /** Notes everything a frame changes for a moment. Call the result to put it all back. */
  #borrow() {
    const { renderer, scene, world: { sun, hemi } } = this;
    const { top, low } = this.skyMat.uniforms;
    const { fog } = scene;
    const colors = [hemi.color, fog.color, top.value, low.value].map((c) => [c, c.clone()]);
    const numbers = [[sun, "intensity"], [hemi, "intensity"], [fog, "near"], [fog, "far"], [renderer, "toneMapping"], [renderer, "autoClear"], ...[...this.glows].map((m) => [m, "opacity"])].map(([o, k]) => [o, k, o[k]]);
    return () => {
      for (const [c, was] of colors) c.copy(was);
      for (const [o, k, was] of numbers) o[k] = was;
      renderer.setRenderTarget(null);
    };
  }

  /**
   * Draws one frame to the canvas. `dt` and `now` are seconds; `night` is 0 to 1;
   * `below` means underground. Everything borrowed from the town is given back
   * before this returns, and also if it throws.
   */
  render(camera, frame = {}) {
    const giveBack = this.#borrow();
    try {
      this.#frame(camera, frame);
    } finally {
      giveBack();
    }
  }

  #frame(camera, { dt = 0.016, now = 0, night = 0, below = false } = {}) {
    const { renderer, scene, world, shared: u, mood, passes: p, small } = this;
    renderer.info.reset();
    const eye = camera.getWorldPosition(u.eye.value);
    const storm = mood.storm;
    const { sun, hemi } = world;
    const { top, low } = this.skyMat.uniforms;

    // The mood, on top of whatever time of day the town says it is.
    const day = 1 - night;
    // Low sun: longer, warmer, stronger.
    const gold = below ? 0 : day * Math.min(1, Math.max(0, (0.62 - this.skyMat.uniforms.sun.value.y) / 0.3)) * (1 - 0.8 * mood.cover);
    this.litPane.emissiveIntensity = world.litGlass.emissiveIntensity * 1.5;
    const grey = mood.cover * mood.cover * 0.55;
    const veil = new T.Color().setRGB(0.36, 0.41, 0.47).multiplyScalar(0.14 + 0.86 * day);
    const dread = new T.Color().setRGB(0.052, 0.066, 0.088).multiplyScalar(0.4 + 0.6 * day);
    top.value.lerp(veil, grey).lerp(dread, storm * 0.85);
    low.value.lerp(veil, grey).lerp(dread.clone().multiplyScalar(2.1), storm * 0.8);
    if (!below) {
      const flash = this.flash.level;
      sun.intensity *= (1 - 0.72 * Math.max(grey * 1.4, storm)) * (0.62 + 0.46 * day + 1.1 * gold);
      hemi.intensity = hemi.intensity * (0.42 + 0.24 * day - 0.2 * gold) * (1 - 0.42 * storm) + flash * 1.1;
      if (flash > 0.01) hemi.color.lerp(this.flash.color, Math.min(1, flash));
      scene.fog.color.copy(low.value);
      scene.fog.near = 90;
      scene.fog.far = 330;
    }

    u.time.value = now % 3600;
    u.invProj.value.copy(camera.projectionMatrixInverse);
    u.camWorld.value.copy(camera.matrixWorld);
    u.viewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    u.nearFar.value.set(camera.near, camera.far);
    u.sunDir.value.copy(this.skyMat.uniforms.sun.value);
    u.sunColor.value.copy(sun.color).multiplyScalar(below ? 0 : sun.intensity * 0.34);
    u.skyLow.value.copy(below ? scene.fog.color : low.value);
    u.skyTop.value.copy(below ? scene.fog.color : top.value);
    u.ambient.value.copy(hemi.color).multiplyScalar(hemi.intensity * 0.34);
    u.flash.value = below ? 0 : this.flash.level;
    u.wet.value = u.uWet.value = below ? 0 : mood.wet;
    u.rain.value = mood.falling === "rain" && !below ? mood.amount : 0;
    u.cover.value = mood.cover;
    u.storm.value = storm;
    u.gold.value = gold;
    u.haze.value = mood.haze * (1 + 1.6 * gold);
    u.shafts.value = below || sun.intensity < 0.05 ? 0 : 1 - 0.8 * mood.cover;
    u.drift.value.set(u.time.value * (0.004 + mood.wind.x * 0.0012), u.time.value * (0.002 + mood.wind.z * 0.0012));
    if (below) u.lampCount.value = 0;
    else {
      this.#lamps(eye, night, dt);
      this.#environment(dt);
    }
    scene.environmentIntensity = below ? 0 : 0.42;
    const shadow = sun.shadow.map?.depthTexture ?? null;
    u.tShadow.value = shadow;
    u.hasShadow.value = shadow && !below ? 1 : 0;
    u.sunMatrix.value.copy(sun.shadow.matrix);
    u.tDepth.value = null;
    const px = (2 * Math.tan((camera.fov * Math.PI) / 360)) / this.height;
    this.fieldUniforms.pixel.value = px;
    this.#weather(eye, dt);
    this.lastEye.copy(eye);

    // Faint glows are mixed in before the film curve here, where the same number is far brighter.
    for (const m of this.glows) m.opacity = Math.pow(m.opacity, 2.1) * (m === world.poolMat ? 0.3 : 1); // lamps light the street themselves
    renderer.setRenderTarget(this.main);
    renderer.render(scene, camera);
    // The shadow map only exists once something has been drawn with it.
    u.tShadow.value = sun.shadow.map?.depthTexture ?? null;
    if (!u.tShadow.value) u.shafts.value = 0;
    u.sunMatrix.value.copy(sun.shadow.matrix);
    u.tDepth.value = this.main.depthTexture;

    const soften = (pair) => {
      p.smooth.uniforms.tIn.value = pair[0].texture;
      p.smooth.uniforms.step.value.set(1 / pair[0].width, 1 / pair[0].height);
      this.#draw(p.smooth, pair[1]);
      return pair[1].texture;
    };
    const c = p.combine.uniforms;
    if (p.shade) {
      this.#draw(p.shade, small.shade[0]);
      c.tShade.value = soften(small.shade);
    }
    c.hasShade.value = p.shade ? 1 : 0;
    this.#draw(p.air, small.air[0]);
    c.tAir.value = soften(small.air);
    if (p.mirror && !below) {
      p.mirror.uniforms.tScene.value = this.main.texture;
      this.#draw(p.mirror, small.mirror[0]);
      c.tMirror.value = soften(small.mirror);
    }
    c.hasMirror.value = p.mirror && !below ? 1 : 0;
    c.tScene.value = this.main.texture;
    this.#draw(p.combine, this.lit);

    // Glow: shrink the bright parts step by step, then add them back up.
    let from = this.lit;
    this.bloom.forEach((level, i) => {
      p.down.uniforms.tIn.value = from.texture;
      p.down.uniforms.step.value.set(1 / from.width, 1 / from.height);
      p.down.uniforms.first.value = i ? 0 : 1;
      p.down.uniforms.threshold.value = below ? 0.8 : 0.75 + 0.75 * day;
      this.#draw(p.down, (from = level.down));
    });
    let up = this.bloom.at(-1).down;
    for (let i = this.bloom.length - 2; i >= 0; i--) {
      p.up.uniforms.tIn.value = up.texture;
      p.up.uniforms.tBase.value = this.bloom[i].down.texture;
      p.up.uniforms.step.value.set(1 / up.width, 1 / up.height);
      this.#draw(p.up, (up = this.bloom[i].up));
    }
    const f = p.finish.uniforms;
    f.tLit.value = this.lit.texture;
    f.tBloom.value = up.texture;
    f.exposure.value = below ? 1.4 : 1.08 + 0.42 * night + 0.6 * storm;
    f.glow.value = 0.2 + 0.14 * night;
    f.aspect.value = this.width / this.height;
    f.tint.value.setRGB(0.94 - 0.06 * night + 0.08 * gold, 0.99, 1.07 + 0.11 * night);
    this.#draw(p.finish, null);

    this.stats = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  }

  /** What it's costing, for the diagnostics box and the benchmark. */
  info() {
    return {
      backend: "Three.js WebGL 2",
      tier: this.budget.tier,
      width: this.width,
      height: this.height,
      particles: this.field.geometry.instanceCount,
      particleBudget: this.budget.particles,
      bufferMB: Number(bufferMegabytes(this.width, this.height, this.budget, { fullFloat: this.fullFloat }).toFixed(1)),
      ...this.stats,
    };
  }

  #freePasses() {
    for (const m of Object.values(this.passes ?? {})) m?.dispose();
    this.field?.geometry.dispose();
    this.fieldMat?.dispose();
    this.seedMap?.dispose();
    for (const t of this.positions ?? []) t.dispose();
  }

  dispose() {
    this.detach();
    this.#freePasses();
    for (const t of this.targets) {
      t.depthTexture?.dispose();
      t.dispose();
    }
    this.targets = [];
    this.environment?.dispose();
    this.environment = null;
    this.pmrem?.dispose();
    this.skyMat?.dispose();
    this.skyScene?.children[0].geometry.dispose();
    for (const m of this.rich?.values() ?? []) m.dispose();
    this.quad.geometry.dispose();
  }
}
