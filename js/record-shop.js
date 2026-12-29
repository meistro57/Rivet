// filename: js/record-shop.js
// Grommet's Grooves as a hollow, furnished shop behind real glass. Looks only:
// js/world.js keeps the same solid box around it, so walking, roof jumps,
// races and AI pathfinding are unchanged.
//
// Measurements are local to the shop: x along the front, y up from the
// pavement, z out towards the street. The front wall is z = 0 and the rooms are
// behind it at negative z. `kit` turns that into town geometry; see
// World#recordShop().

import * as T from "../vendor/three.js";

export const RECORD_SHOP = Object.freeze({
  id: "grommet-grooves",
  width: 9.2,
  height: 6.9,
  depth: 14.5,
  room: Object.freeze({ depth: 6.6, ceiling: 3.35 }),
  loft: Object.freeze({ floor: 3.75, ceiling: 6.55, depth: 2.2 }),
});

const TIMBER = 0x1f463d;
const TIMBER_DARK = 0x16332d;
const GOLD = 0xd9a63a;
const STONE = 0xe9e0cb;
const BRICK = 0xb06a48;
const MORTAR = 0xc9b79a;
const IRON = 0x24312f;
const OAK = 0x9a6b3f;
const WALNUT = 0x5c3d27;
const VINYL = 0x15171a;
const SLEEVES = [0xc8452c, 0xe0a52e, 0x2f6f5c, 0x31597a, 0xeadfc4, 0x7a3b52, 0x5b8f9a, 0xd97b4a, 0x3b3f58, 0x9bb06a];

/** The glass itself: nearly clear face on, more sky in it at a glancing angle. */
export function shopGlassMaterial() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      sky: { value: new T.Color(0xcfe2ea) },
      sun: { value: new T.Vector3(0, 1, 0) },
      sunColor: { value: new T.Color(0xffffff) },
      day: { value: 1 },
    },
    vertexShader: `varying vec3 at; varying vec3 n;
      void main(){
        at = (modelMatrix * vec4(position, 1.)).xyz;
        n = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.);
      }`,
    fragmentShader: `varying vec3 at; varying vec3 n;
      uniform vec3 sky, sun, sunColor; uniform float day;
      void main(){
        vec3 eye = normalize(cameraPosition - at);
        vec3 face = normalize(n);
        float facing = abs(dot(eye, face));
        float rim = pow(1. - facing, 4.);
        // Two soft diagonal bands that slide across as you walk past.
        float s = at.x + at.y * .55 - eye.x * 2.2;
        float band = smoothstep(.0, .25, fract(s * .21)) * smoothstep(.5, .3, fract(s * .21));
        float glint = pow(max(dot(reflect(-sun, face), eye), 0.), 220.) * day;
        vec3 c = mix(vec3(.62, .82, .8), sky, .35 + .65 * rim);
        float a = .06 + .62 * rim + band * (.05 + .1 * day);
        gl_FragColor = vec4(c + sunColor * glint, clamp(a + glint, 0., .9));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Indoor surfaces glow in their own colours, standing in for the shop lights. */
export function shopInteriorMaterial() {
  const m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, emissive: 0xffd9a0, emissiveIntensity: 0.3 });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\n  totalEmissiveRadiance *= vColor.rgb;",
    );
  };
  return m;
}

export function buildRecordShop(kit, { winter = false, interiors = false } = {}) {
  const { width: W, height: H, depth: D, room, loft } = RECORD_SHOP;
  const half = W / 2;
  const { rand } = kit;
  const pick = (list) => list[Math.floor(rand() * list.length)];

  // ---------- Small shapes ----------

  /** A box centred on x and z with its base at y. */
  const box = (x, y, z, w, h, d, color, mat = "inside") => kit.geo(new T.BoxGeometry(w, h, d).translate(x, y + h / 2, z), color, mat);
  /** A box given by its edges. */
  const span = (x0, x1, y0, y1, z0, z1, color, mat = "matte") => box((x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, color, mat);
  /** A flat panel centred on a point; ry = 0 faces the street. */
  const card = (x, y, z, w, h, color, ry = 0, rx = 0, mat = "inside") =>
    kit.geo(new T.PlaneGeometry(w, h).rotateX(rx).rotateY(ry).translate(x, y, z), color, mat);
  /** An upright cylinder with its base at y. */
  const rod = (x, y, z, r, h, color, mat = "inside", sides = 10, top = r) =>
    kit.geo(new T.CylinderGeometry(top, r, h, sides).translate(x, y + h / 2, z), color, mat);
  /** A disc facing the street, or turned by ry. */
  const disc = (x, y, z, r, color, ry = 0, sides = 24, mat = "inside") =>
    kit.geo(new T.CircleGeometry(r, sides).rotateY(ry).translate(x, y, z), color, mat);
  /** A record: grooves, label and spindle hole. */
  const record = (x, y, z, r, label, ry = 0) => {
    const out = (d) => [x + Math.sin(ry) * d, z + Math.cos(ry) * d];
    for (const [d, size, color] of [[0, 1, VINYL], [0.004, 0.8, 0x2a2d31], [0.008, 0.76, VINYL], [0.012, 0.36, label], [0.016, 0.05, 0xeadfc4]]) {
      const [px, pz] = out(d);
      disc(px, y, pz, r * size, color, ry, 20);
    }
  };
  /** A made-up sleeve: a plain ground with one simple shape on it. */
  const sleeve = (x, y, z, size, ry = 0, rx = 0) => {
    const ground = pick(SLEEVES);
    let ink = pick(SLEEVES);
    if (ink === ground) ink = 0xf2ead8;
    const place = (g, d) => g.translate(0, 0, d).rotateX(rx).rotateY(ry).translate(x, y, z);
    kit.geo(place(new T.BoxGeometry(size, size, 0.02), 0), ground, "inside");
    const kind = Math.floor(rand() * 4);
    const on = (g, d, color) => kit.geo(place(g, d), color, "inside");
    if (kind === 0) {
      on(new T.CircleGeometry(size * 0.34, 18), 0.014, ink);
      on(new T.CircleGeometry(size * 0.18, 18), 0.018, ground);
    } else if (kind === 1) for (let i = -1; i <= 1; i++) on(new T.PlaneGeometry(size, size * 0.13).translate(0, i * size * 0.26, 0), 0.014, ink);
    else if (kind === 2) on(new T.CircleGeometry(size * 0.36, 3).rotateZ(Math.PI / 2), 0.014, ink);
    else {
      on(new T.PlaneGeometry(size * 0.5, size), 0.014, ink);
      on(new T.CircleGeometry(size * 0.22, 16), 0.018, 0xf2ead8);
    }
  };
  const plant = (x, y, z, s) => {
    rod(x, y, z, 0.13 * s, 0.26 * s, 0xb0603c, "inside", 10, 0.17 * s);
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      kit.geo(
        new T.ConeGeometry(0.06 * s, 0.62 * s, 4).translate(0, 0.31 * s, 0).rotateZ(0.25 + (i % 3) * 0.24).rotateY(a).translate(x, y + 0.24 * s, z),
        i % 2 ? 0x3f7a4a : 0x5a9a58,
        "inside",
      );
    }
  };
  const lamp = (x, y, z, ceiling) => {
    rod(x, y + 0.2, z, 0.012, ceiling - y - 0.2, IRON, "inside", 5);
    rod(x, y, z, 0.24, 0.22, 0x2f6f5c, "inside", 14, 0.06);
    rod(x, y - 0.05, z, 0.09, 0.07, 0xffffff, "glow", 10);
  };

  // ---------- Shell ----------

  const inner = half - 0.2;
  // Party walls, the solid back of the building, and the slab between floors.
  for (const s of [-1, 1]) span(Math.min(s * half, s * inner), Math.max(s * half, s * inner), 0, H, -D, -0.02, BRICK);
  span(-inner, inner, 0, H, -D, -room.depth - 0.1, BRICK);
  span(-inner, inner, loft.floor, H, -room.depth - 0.1, -loft.depth - 0.1, BRICK);
  span(-inner, inner, room.ceiling + 0.02, loft.floor - 0.02, -room.depth - 0.1, -0.02, WALNUT);
  span(-inner, inner, loft.ceiling + 0.02, H, -loft.depth - 0.1, -0.02, BRICK);

  // ---------- Upstairs front ----------

  const sashes = [-3.45, -1.15, 1.15, 3.45];
  const sashW = 1.05;
  const y0 = 4.53;
  const y1 = 5.98;
  const wall = (a, b, c, d) => span(a, b, c, d, -0.26, 0, MORTAR);
  wall(-half, half, 3.4, y0);
  wall(-half, half, y1, H);
  let left = -half;
  for (const x of [...sashes, null]) {
    const right = x === null ? half : x - sashW / 2;
    wall(left, right, y0, y1);
    left = x === null ? half : x + sashW / 2;
  }
  // Brick courses in running bond, cut around the windows.
  const course = 0.155;
  const length = 0.46;
  const tones = [0xa8623f, 0xb56e4c, 0x9c5839, 0xbd7a55, 0xad6644];
  for (let row = 0, y = 4.3; y < 6.55; row++, y += course) {
    const open = y + course > y0 - 0.13 && y < y1 + 0.22;
    let runs = [[-half + 0.01, half - 0.01]];
    if (open) {
      const cuts = sashes.map((x) => [x - sashW / 2 - 0.09, x + sashW / 2 + 0.09]);
      const edges = [-half + 0.01, ...cuts.flat(), half - 0.01];
      runs = [];
      for (let i = 0; i < edges.length; i += 2) runs.push([edges[i], edges[i + 1]]);
    }
    for (let x = -half - (row % 2 ? length / 2 : 0); x < half; x += length) {
      const tone = pick(tones);
      for (const [a, b] of runs) {
        const l = Math.max(a, x + 0.012);
        const r = Math.min(b, x + length - 0.012);
        if (r - l > 0.03) card((l + r) / 2, y + course / 2, 0.022, r - l, course - 0.024, tone, 0, 0, "matte");
      }
    }
  }
  // Cornice with dentils.
  span(-half - 0.06, half + 0.06, 6.52, 6.62, 0, 0.14, STONE);
  for (let i = 0; i < 24; i++) box(-half + 0.2 + i * ((W - 0.4) / 23), 6.62, 0.1, 0.18, 0.14, 0.2, STONE, "matte");
  span(-half - 0.1, half + 0.1, 6.76, H, 0, 0.3, STONE);

  for (const x of sashes) {
    // Stone surround, keystone and sill.
    span(x - sashW / 2 - 0.09, x + sashW / 2 + 0.09, y1, y1 + 0.2, 0, 0.07, STONE);
    span(x - 0.1, x + 0.1, y1 - 0.02, y1 + 0.27, 0, 0.11, STONE);
    span(x - sashW / 2 - 0.16, x + sashW / 2 + 0.16, y0 - 0.12, y0, -0.2, 0.17, STONE);
    // Sash: frame, meeting rail and one glazing bar.
    const f = 0.07;
    span(x - sashW / 2, x - sashW / 2 + f, y0, y1, -0.16, -0.06, TIMBER);
    span(x + sashW / 2 - f, x + sashW / 2, y0, y1, -0.16, -0.06, TIMBER);
    span(x - sashW / 2 + f, x + sashW / 2 - f, y0, y0 + f, -0.16, -0.06, TIMBER);
    span(x - sashW / 2 + f, x + sashW / 2 - f, y1 - f, y1, -0.16, -0.06, TIMBER);
    span(x - sashW / 2 + f, x + sashW / 2 - f, 5.23, 5.29, -0.16, -0.05, TIMBER);
    span(x - 0.018, x + 0.018, y0 + f, y1 - f, -0.14, -0.08, TIMBER);
    kit.glass(x, (y0 + y1) / 2, -0.1, sashW - f * 2, y1 - y0 - f * 2);
    // Window box.
    span(x - 0.46, x + 0.46, y0, y0 + 0.17, 0.0, 0.16, TIMBER_DARK);
    for (let i = 0; i < 9; i++)
      kit.geo(
        new T.IcosahedronGeometry(0.075, 0).translate(x - 0.4 + i * 0.1, y0 + 0.2 + (i % 2) * 0.035, 0.08),
        winter ? [0x3a6d4c, 0xe9f1f3, 0xb8392c][i % 3] : [0x4d7a41, 0xc8452c, 0xe0a52e][i % 3],
        "facet",
      );
    // Curtains, folded back.
    for (const s of [-1, 1])
      for (let i = 0; i < 4; i++) card(x + s * (sashW / 2 - 0.02 - i * 0.055), (y0 + y1) / 2, -0.3 - (i % 2) * 0.03, 0.07, 1.6, i % 2 ? 0x8f3527 : 0xb04632, i % 2 ? 0.4 : -0.4);
  }

  // The listening loft behind those windows.
  const lb = -loft.depth;
  card(0, (loft.floor + loft.ceiling) / 2, lb, inner * 2, loft.ceiling - loft.floor, 0xcaa877);
  for (const s of [-1, 1]) card(s * (inner - 0.02), (loft.floor + loft.ceiling) / 2, lb / 2, loft.depth, loft.ceiling - loft.floor, 0xb8956a, -s * Math.PI / 2);
  card(0, loft.floor, lb / 2, inner * 2, loft.depth, OAK, 0, -Math.PI / 2);
  card(0, loft.ceiling, lb / 2, inner * 2, loft.depth, 0xe3d6ba, 0, Math.PI / 2);
  for (const x of [-2.3, 2.3]) lamp(x, 5.55, -1.1, loft.ceiling);
  for (let shelf = 0; shelf < 3; shelf++) {
    box(-1.15, 4.75 + shelf * 0.5, lb + 0.14, 2.1, 0.04, 0.26, WALNUT);
    for (let x = -2.15; x < -0.2; x += 0.075) card(x + 0.035, 4.79 + shelf * 0.5 + 0.17, lb + 0.24, 0.064, 0.3 + rand() * 0.05, pick(SLEEVES));
  }
  record(1.15, 5.45, lb + 0.02, 0.42, GOLD);
  sleeve(3.3, 5.45, lb + 0.03, 0.7);
  sleeve(-3.45, 5.45, lb + 0.03, 0.7);
  plant(3.75, 4.45, -0.6, 1.1);

  // ---------- Shopfront joinery ----------

  const head = 3.2; // top of the glass
  const rail = 2.52; // transom rail
  const riser = 0.56;
  const door = { x0: 0.36, x1: 1.54 };
  const bays = [
    { x0: -4.1, x1: 0.22, bars: 6, mullions: [-1.94] },
    { x0: 1.68, x1: 4.1, bars: 3, mullions: [] },
  ];
  for (const s of [-1, 1]) {
    const x = s * 4.35;
    box(x, 0, 0.05, 0.5, head + 0.22, 0.3, TIMBER, "matte");
    box(x, 0, 0.08, 0.58, 0.3, 0.36, TIMBER_DARK, "matte");
    box(x, 0.62, 0.21, 0.3, 2.3, 0.03, TIMBER_DARK, "matte");
    for (const o of [-0.09, 0, 0.09]) box(x + o, 0.7, 0.23, 0.035, 2.14, 0.03, TIMBER, "matte");
    box(x, 3.02, 0.08, 0.6, 0.12, 0.38, GOLD, "steel");
  }
  for (const x of [0.29, 1.61]) box(x, 0, 0.04, 0.14, head, 0.24, TIMBER, "matte");
  span(-4.1, 4.1, head, 3.42, -0.1, 0.18, TIMBER);
  span(-4.1, 4.1, rail, rail + 0.08, -0.04, 0.13, TIMBER);
  for (const bay of bays) {
    const w = bay.x1 - bay.x0;
    span(bay.x0, bay.x1, 0, riser, -0.1, 0.1, TIMBER);
    span(bay.x0, bay.x1, 0, 0.12, 0.1, 0.15, TIMBER_DARK);
    const panels = Math.round(w / 1.1);
    for (let i = 0; i < panels; i++) {
      const cx = bay.x0 + (w * (i + 0.5)) / panels;
      const pw = w / panels - 0.16;
      box(cx, 0.17, 0.11, pw, 0.32, 0.025, GOLD, "steel");
      box(cx, 0.19, 0.117, pw - 0.04, 0.28, 0.025, TIMBER_DARK, "matte");
    }
    span(bay.x0, bay.x1, riser, riser + 0.07, -0.12, 0.2, TIMBER_DARK);
    const cuts = [bay.x0, ...bay.mullions, bay.x1];
    for (const x of bay.mullions) box(x, riser + 0.07, 0.04, 0.09, head - riser - 0.07, 0.15, TIMBER, "matte");
    for (let i = 0; i < cuts.length - 1; i++) kit.glass((cuts[i] + cuts[i + 1]) / 2, (riser + 0.07 + rail) / 2, 0.03, cuts[i + 1] - cuts[i], rail - riser - 0.07);
    kit.glass((bay.x0 + bay.x1) / 2, (rail + 0.08 + head) / 2, 0.03, w, head - rail - 0.08);
    for (let i = 1; i < bay.bars; i++) box(bay.x0 + (w * i) / bay.bars, rail + 0.08, 0.04, 0.045, head - rail - 0.08, 0.1, TIMBER, "matte");
  }

  // Door: half timber, half glass, with brass furniture. When interiors are
  // enabled the leaf is built separately so it can swing open and closed.
  const dx = (door.x0 + door.x1) / 2;
  const dw = door.x1 - door.x0;
  kit.glass(dx, (rail + 0.08 + head) / 2, 0.03, dw, head - rail - 0.08);
  span(door.x0 - 0.12, door.x1 + 0.12, 0, 0.05, 0.06, 0.55, STONE);
  if (!interiors) {
    span(door.x0, door.x1, 0.02, 0.78, -0.02, 0.06, 0x8f3527);
    span(door.x0, door.x0 + 0.13, 0.78, 2.48, -0.02, 0.06, 0x8f3527);
    span(door.x1 - 0.13, door.x1, 0.78, 2.48, -0.02, 0.06, 0x8f3527);
    span(door.x0 + 0.13, door.x1 - 0.13, 2.34, 2.48, -0.02, 0.06, 0x8f3527);
    kit.glass(dx, 1.56, 0.02, dw - 0.26, 1.56);
    box(dx, 0.32, 0.07, dw - 0.34, 0.36, 0.02, 0x74281d, "matte");
    box(dx, 0.05, 0.07, dw - 0.1, 0.18, 0.02, GOLD, "steel");
    box(door.x0 + 0.075, 1.0, 0.09, 0.05, 0.42, 0.05, GOLD, "steel");
    box(door.x0 + 0.24, 0.9, 0.11, 0.36, 0.045, 0.045, GOLD, "steel");
    // The card hanging in the door.
    box(dx, 1.62, -0.03, 0.62, 0.27, 0.015, 0xb8392c);
    kit.sign({ text: "OPEN", x: dx, y: 1.755, z: -0.015, w: 0.52, bare: true });
  }

  // ---------- Fascia, awning and street furniture ----------

  span(-half + 0.02, half - 0.02, 3.42, 4.24, 0, 0.16, IRON);
  span(-half, half, 4.2, 4.3, 0, 0.3, TIMBER);
  span(-half, half, 4.3, 4.34, 0, 0.34, GOLD, "steel");
  span(-3.85, 3.85, 3.5, 3.525, 0.16, 0.18, GOLD, "steel");
  span(-3.85, 3.85, 4.12, 4.145, 0.16, 0.18, GOLD, "steel");
  kit.sign({ text: "Grommet's Grooves", x: 0, y: 3.83, z: 0.19, w: 7.2 });
  const stripes = 17;
  const sw = (W - 1) / stripes;
  for (let i = 0; i < stripes; i++) {
    const x = (i - (stripes - 1) / 2) * sw;
    const color = i % 2 ? 0xf2ead8 : 0x2f6f5c;
    kit.geo(new T.BoxGeometry(sw, 0.03, 0.95).translate(0, 0, 0.475).rotateX(0.32).translate(x, 3.42, 0.17), color, "matte");
    // Scalloped valance.
    box(x, 3.03, 1.07, sw, 0.1, 0.02, color, "matte");
    kit.geo(new T.CylinderGeometry(sw / 2, sw / 2, 0.02, 10, 1, false, Math.PI / 2, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI).translate(x, 3.03, 1.07), color, "matte");
  }
  // Speakers at the ends of the sign, where the shop music comes from.
  for (const s of [-1, 1]) {
    const x = s * 4.2;
    box(x, 3.48, 0.3, 0.5, 0.7, 0.32, 0x1a2021, "matte");
    for (const [y, r] of [[3.7, 0.18], [4.0, 0.1]]) {
      disc(x, y, 0.463, r, 0x59636a, 0, 20, "steel");
      disc(x, y, 0.468, r * 0.86, 0x101314, 0, 20, "steel");
      disc(x, y, 0.473, r * 0.34, GOLD, 0, 14, "steel");
    }
  }
  // Swan-neck lamps over the sign.
  for (const x of [-2.4, 0, 2.4]) {
    kit.geo(new T.TorusGeometry(0.22, 0.018, 6, 10, Math.PI).rotateY(-Math.PI / 2).translate(x, 4.42, 0.24), IRON, "steel");
    kit.geo(new T.CylinderGeometry(0.05, 0.17, 0.16, 12, 1, true).translate(x, 4.38, 0.46), IRON, "steel");
    rod(x, 4.29, 0.46, 0.07, 0.06, 0xffffff, "glow", 10);
  }
  // A big record on a bracket, readable from along the street.
  box(4.28, 5.86, 0.5, 0.05, 0.05, 1.0, IRON, "steel");
  for (const z of [0.3, 0.8]) box(4.28, 5.7, z, 0.025, 0.18, 0.025, IRON, "steel");
  kit.geo(new T.CylinderGeometry(0.42, 0.42, 0.06, 28).rotateZ(Math.PI / 2).translate(4.28, 5.3, 0.55), VINYL, "steel");
  for (const s of [-1, 1]) {
    disc(4.28 + s * 0.034, 5.3, 0.55, 0.16, 0xc8452c, (s * Math.PI) / 2, 20, "steel");
    disc(4.28 + s * 0.038, 5.3, 0.55, 0.03, GOLD, (s * Math.PI) / 2, 10, "steel");
  }

  // ---------- The shop floor ----------

  const back = -room.depth;
  const top = room.ceiling;
  const planks = 24;
  for (let i = 0; i < planks; i++) card(-inner + ((i + 0.5) * inner * 2) / planks, 0.01, back / 2, (inner * 2) / planks - 0.012, room.depth, [0xa9784a, 0x9a6b3f, 0xb38353, 0x8f6238][(i * 7) % 4], 0, -Math.PI / 2);
  card(0, 0.004, back / 2, inner * 2, room.depth, 0x4c3220, 0, -Math.PI / 2);
  card(0, top, back / 2, inner * 2, room.depth, 0xe9dec6, 0, Math.PI / 2);
  for (const z of [-1.7, -3.4, -5.1]) box(0, top - 0.14, z, inner * 2, 0.14, 0.16, WALNUT);
  card(0, top / 2, back, inner * 2, top, 0x2c5f63);
  for (const s of [-1, 1]) {
    const turn = -s * Math.PI / 2;
    card(s * (inner - 0.02), top / 2, back / 2, room.depth, top, 0xe2cfa6, turn);
    span(Math.min(s * inner, s * (inner - 0.05)), Math.max(s * inner, s * (inner - 0.05)), 0, 0.95, back, -0.2, 0x2f5a4b, "inside");
    span(Math.min(s * inner, s * (inner - 0.07)), Math.max(s * inner, s * (inner - 0.07)), 0.95, 1.01, back, -0.2, WALNUT, "inside");
    // Framed sleeves down each wall.
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 2; j++) {
        const z = -0.85 - i * 0.92;
        box(s * (inner - 0.03), 1.32 + j * 0.8, z, 0.03, 0.66, 0.66, WALNUT);
        sleeve(s * (inner - 0.06), 1.65 + j * 0.8, z, 0.56, turn);
      }
  }
  for (const [x, z] of [[-2.7, -2.1], [0.95, -2.1], [3.1, -2.1], [-2.7, -4.6], [0.95, -4.6], [3.1, -4.6]]) lamp(x, 2.55, z, top);

  // Back wall: packed shelves either side of the honeycomb.
  const shelves = (a, b) => {
    span(a - 0.05, a, 0, 2.4, back, back + 0.34, WALNUT, "inside");
    span(b, b + 0.05, 0, 2.4, back, back + 0.34, WALNUT, "inside");
    for (let i = 0; i < 6; i++) {
      const y = 0.06 + i * 0.46;
      span(a, b, y, y + 0.035, back, back + 0.34, WALNUT, "inside");
      if (i === 5) break;
      let x = a + 0.02;
      while (x < b - 0.07) {
        if (rand() < 0.05 && x < b - 0.5) {
          sleeve(x + 0.19, y + 0.225, back + 0.29, 0.37);
          x += 0.41;
          continue;
        }
        const w = 0.035 + rand() * 0.045;
        card(x + w / 2, y + 0.035 + 0.185, back + 0.3, w - 0.007, 0.35 + rand() * 0.03, pick(SLEEVES));
        x += w;
      }
    }
  };
  shelves(-4.2, -0.6);
  shelves(2.5, 4.2);
  for (const [q, r] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]) {
    const x = 0.95 + (q + r / 2) * 0.62;
    const y = 1.75 + r * 0.54;
    const cell = (size, d, color) => kit.geo(new T.CircleGeometry(size, 6).rotateZ(Math.PI / 6).translate(x, y, back + d), color, "inside");
    cell(0.34, 0.03, GOLD);
    cell(0.28, 0.04, (q + r) & 1 ? 0xf0c24a : 0xb57a1f);
    if (q === 0 && r === 0) record(x, y, back + 0.05, 0.23, 0xc8452c);
  }
  kit.sign({ text: "HI-FI & VINYL", x: -2.4, y: 2.72, z: back + 0.06, w: 2.9, bare: true });

  // Browsing bins: tilted rows you can see into from the pavement.
  const bin = (x, z, cols, rows) => {
    const w = cols * 0.5 + 0.1;
    const d = rows * 0.13 + 0.3;
    box(x, 0.12, z, w - 0.1, 0.44, d - 0.1, WALNUT);
    box(x, 0.56, z, w, 0.05, d, OAK);
    for (const s of [-1, 1]) {
      box(x + s * (w / 2 - 0.02), 0.56, z, 0.04, 0.34, d, OAK);
      box(x, 0.56, z + s * (d / 2 - 0.02), w, s > 0 ? 0.22 : 0.4, 0.04, OAK);
    }
    for (let c = 0; c < cols; c++) {
      const cx = x + (c - (cols - 1) / 2) * 0.5;
      if (c) box(cx - 0.25, 0.6, z, 0.025, 0.3, d - 0.06, OAK);
      box(cx, 0.58, z + d / 2 + 0.005, 0.26, 0.1, 0.01, 0xf2ead8);
      for (let i = 0; i < rows; i++) {
        const cz = z + d / 2 - 0.16 - i * 0.13;
        if (i === 0) sleeve(cx, 0.82, cz, 0.42, 0, -0.28);
        else kit.geo(new T.BoxGeometry(0.42, 0.42, 0.018).rotateX(-0.28).translate(cx, 0.82 + (rand() < 0.15 ? 0.09 : 0), cz), pick(SLEEVES), "inside");
      }
    }
  };
  bin(-2.75, -2.35, 4, 9);
  bin(-2.75, -4.4, 4, 9);
  bin(0.55, -4.1, 2, 9);

  // Counter, till and a pair of headphones.
  box(3.1, 0, -3.5, 2.0, 0.95, 0.7, 0x2f5a4b);
  box(3.1, 0.95, -3.5, 2.12, 0.06, 0.82, WALNUT);
  for (const x of [2.45, 3.1, 3.75]) box(x, 0.16, -3.14, 0.52, 0.62, 0.02, GOLD);
  for (const x of [2.45, 3.1, 3.75]) box(x, 0.18, -3.135, 0.48, 0.58, 0.02, 0x244a3e);
  box(3.65, 1.01, -3.5, 0.44, 0.2, 0.4, 0xb5823a);
  kit.geo(new T.BoxGeometry(0.4, 0.26, 0.12).rotateX(-0.35).translate(3.65, 1.32, -3.56), 0xd9a63a, "inside");
  box(3.65, 1.42, -3.6, 0.3, 0.14, 0.05, 0xf2ead8);
  kit.geo(new T.TorusGeometry(0.13, 0.02, 6, 14, Math.PI).translate(2.75, 1.16, -3.4), VINYL, "inside");
  for (const s of [-1, 1]) kit.geo(new T.CylinderGeometry(0.065, 0.065, 0.05, 12).rotateZ(Math.PI / 2).translate(2.75 + s * 0.13, 1.12, -3.4), 0xc8452c, "inside");
  // Hi-fi stacks in the back corners.
  for (const x of [2.15, -0.25]) {
    box(x, 0, back + 0.35, 0.46, 1.25, 0.42, 0x4a3020);
    for (const [y, r] of [[0.36, 0.17], [0.78, 0.12], [1.06, 0.06]]) {
      disc(x, y, back + 0.565, r, 0x8d9498);
      disc(x, y, back + 0.57, r * 0.84, 0x1a1d20);
      disc(x, y, back + 0.575, r * 0.3, 0x59636a);
    }
  }
  plant(1.95, 0, -5.4, 1.7);
  kit.geo(new T.CylinderGeometry(1.0, 1.0, 0.02, 6).translate(0.95, 0.02, -1.8), 0x8f3527, "inside");
  kit.geo(new T.CylinderGeometry(0.82, 0.82, 0.02, 6).translate(0.95, 0.027, -1.8), GOLD, "inside");
  kit.geo(new T.CylinderGeometry(0.74, 0.74, 0.02, 6).translate(0.95, 0.033, -1.8), 0x7a2d22, "inside");

  // ---------- Window displays ----------

  span(-4.1, 0.2, 0.1, 0.58, -0.95, -0.12, OAK, "inside");
  span(1.7, 4.1, 0.1, 0.58, -0.95, -0.12, OAK, "inside");
  // Left: sleeves on easels, stepped up around a horn gramophone.
  for (const [x, y, z, size] of [[-3.75, 0.58, -0.42, 0.5], [-3.2, 0.58, -0.36, 0.44], [-1.5, 0.58, -0.36, 0.44], [-0.95, 0.72, -0.5, 0.52], [-0.3, 0.58, -0.4, 0.46]]) {
    if (y > 0.6) box(x, 0.58, z, 0.62, y - 0.58, 0.4, 0x8f3527);
    sleeve(x, y + size / 2 + 0.02, z, size, 0, -0.16);
    box(x, y, z + 0.08, size * 0.8, 0.03, 0.08, WALNUT);
  }
  box(-2.4, 0.58, -0.55, 0.62, 0.3, 0.56, WALNUT);
  box(-2.4, 0.88, -0.55, 0.68, 0.03, 0.62, GOLD);
  rod(-2.4, 0.91, -0.5, 0.26, 0.03, VINYL, "inside", 24);
  rod(-2.4, 0.94, -0.5, 0.09, 0.006, 0xc8452c, "inside", 16);
  rod(-2.4, 0.91, -0.78, 0.03, 0.62, GOLD, "inside", 8);
  // The horn opens towards the street, so it needs an inside and an outside.
  const horn = () => new T.CylinderGeometry(0.36, 0.03, 0.62, 18, 3, true).rotateX(Math.PI / 2 - 0.25).translate(-2.4, 1.6, -0.55);
  kit.geo(horn(), 0xb5823a, "inside");
  kit.geo(flip(horn()), 0xe2b04a, "inside");
  // Records on threads.
  for (const [x, y, r, label] of [[-3.6, 1.85, 0.27, 0xc8452c], [-2.95, 2.15, 0.2, 0xe0a52e], [-1.45, 2.05, 0.23, 0x5b8f9a], [-0.75, 1.8, 0.28, 0x2f6f5c], [-0.1, 2.15, 0.19, 0xd97b4a]]) {
    rod(x, y + r, -0.5, 0.005, top - y - r, 0xd8d2c4, "inside", 4);
    record(x, y, -0.5, r, label);
  }
  // Right: the working turntable (its record spins), an amp and a stack of 45s.
  box(2.45, 0.58, -0.55, 1.0, 0.16, 0.66, WALNUT);
  kit.geo(new T.BoxGeometry(0.92, 0.06, 0.6).rotateX(0.42).translate(2.45, 0.92, -0.55), 0xe9e0cb, "inside");
  kit.geo(new T.CylinderGeometry(0.27, 0.27, 0.03, 28).rotateX(0.42).translate(2.37, 0.955, -0.535), 0x8d9498, "inside");
  kit.geo(new T.BoxGeometry(0.02, 0.02, 0.34).rotateY(-0.35).rotateX(0.42).translate(2.74, 0.99, -0.5), 0xc9ced1, "inside");
  kit.geo(new T.CylinderGeometry(0.04, 0.04, 0.06, 10).rotateX(0.42).translate(2.8, 1.02, -0.65), 0x59636a, "inside");
  box(3.55, 0.58, -0.55, 0.78, 0.34, 0.5, 0x4a3020);
  box(3.55, 0.61, -0.295, 0.72, 0.28, 0.01, 0xc9ced1);
  for (let i = 0; i < 4; i++) disc(3.3 + i * 0.16, 0.7, -0.285, 0.045, 0x24312f, 0, 12);
  box(3.55, 0.78, -0.287, 0.5, 0.07, 0.005, 0xffffff, "glow");
  for (let i = 0; i < 6; i++) rod(3.55 + (i % 2) * 0.02, 0.92 + i * 0.016, -0.55, 0.17, 0.012, i % 2 ? 0x2a2d31 : VINYL, "inside", 18);
  sleeve(3.85, 1.9, -0.6, 0.42);
  rod(3.85, 2.11, -0.6, 0.005, top - 2.11, 0xd8d2c4, "inside", 4);
  kit.sign({ text: "NOW SPINNING", x: 2.75, y: 2.05, z: -0.42, w: 1.5, bare: true });
  // Bulbs along the inside of the big window.
  for (let i = 0; i < 15; i++) kit.geo(new T.IcosahedronGeometry(0.035, 0).translate(-3.95 + i * 0.29, 2.42 + Math.abs(Math.sin((i / 14) * Math.PI * 3)) * -0.08, -0.12), 0xffffff, "glow");

  // The spinning record, tipped towards the street.
  return {
    spinner: { x: 2.37, y: 0.978, z: -0.525, tilt: 0.42, radius: 0.25 },
    door: { hingeX: door.x0, width: dw, height: 2.34, x: dx },
  };
}

/** A moving record needs its own mesh; the label is off-centre so you can see it turn. */
export function spinningRecord(radius) {
  const parts = [];
  const add = (g, color) => {
    const flat = g.toNonIndexed();
    flat.deleteAttribute("uv");
    const c = new T.Color(color);
    const n = flat.attributes.position.count;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    flat.setAttribute("color", new T.BufferAttribute(a, 3));
    parts.push(flat);
  };
  const face = (r, y, color) => add(new T.CircleGeometry(r, 28).rotateX(-Math.PI / 2).translate(0, y, 0), color);
  face(radius, 0, VINYL);
  add(new T.RingGeometry(radius * 0.6, radius * 0.64, 28).rotateX(-Math.PI / 2).translate(0, 0.003, 0), 0x3a3e43);
  face(radius * 0.36, 0.004, 0xc8452c);
  add(new T.PlaneGeometry(radius * 0.3, radius * 0.1).rotateX(-Math.PI / 2).translate(0, 0.007, radius * 0.2), 0xf2ead8);
  add(new T.PlaneGeometry(radius * 0.03, radius * 0.55).rotateX(-Math.PI / 2).translate(0, 0.006, -radius * 0.68), 0x6a7178);
  const geometry = T.mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  return geometry;
}

/** The same surface seen from the other side. */
function flip(geometry) {
  const g = geometry.toNonIndexed();
  const p = g.attributes.position;
  const n = g.attributes.normal;
  for (let i = 0; i < p.count; i += 3)
    for (const a of [p, n]) {
      const [x, y, z] = [a.getX(i + 1), a.getY(i + 1), a.getZ(i + 1)];
      a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2));
      a.setXYZ(i + 2, x, y, z);
    }
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}
