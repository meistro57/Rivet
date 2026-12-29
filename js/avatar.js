// filename: js/avatar.js
// The townspeople: a jointed low-poly figure, a name tag and a speech bubble.

import * as T from "../vendor/three.js";

export const COATS = ["#c8452c", "#e0a52e", "#3f7d5c", "#2f6f9f", "#7a4a8c", "#d9d2c0", "#3a3f46", "#d1708a"];
export const SKINS = ["#f3cfb0", "#dba67c", "#b57a4f", "#8a5636", "#5c3822"];
export const HATS = ["Cap", "Beanie", "Hard hat", "Bare", "Miner's lamp"];
export const LAMP_HAT = 4; // earned in the Hidden Cavern
export const EMOTES = ["Wave", "Dance", "Sit", "Cheer"];
export const SWING = 5; // a pickaxe swing: sent like an emote, but not on the menu

export const cleanLook = (l) => ({
  coat: Math.min(COATS.length - 1, Math.max(0, Number(l?.coat) | 0)),
  skin: Math.min(SKINS.length - 1, Math.max(0, Number(l?.skin) | 0)),
  hat: Math.min(HATS.length - 1, Math.max(0, Number(l?.hat) | 0)),
});

const geo = {
  torso: new T.CylinderGeometry(0.2, 0.29, 0.68, 8),
  head: new T.IcosahedronGeometry(0.2, 2),
  arm: new T.CapsuleGeometry(0.07, 0.42, 3, 8).translate(0, -0.24, 0),
  leg: new T.CapsuleGeometry(0.09, 0.46, 3, 8).translate(0, -0.29, 0),
  hand: new T.IcosahedronGeometry(0.08, 1).translate(0, -0.54, 0),
  shoe: new T.BoxGeometry(0.18, 0.11, 0.3).translate(0, -0.63, 0.05),
  dome: new T.SphereGeometry(0.225, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2),
  brim: new T.CylinderGeometry(0.29, 0.29, 0.03, 14),
  peak: new T.BoxGeometry(0.26, 0.03, 0.2),
  cuff: new T.TorusGeometry(0.205, 0.045, 6, 14).rotateX(Math.PI / 2),
  pom: new T.IcosahedronGeometry(0.07, 1),
  eye: new T.SphereGeometry(0.025, 6, 6),
  scarf: new T.TorusGeometry(0.16, 0.055, 6, 12).rotateX(Math.PI / 2),
};
export const avatarMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
const goldMat = new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.7, roughness: 0.3, flatShading: true });
const hardHatMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, flatShading: true });
const lampMat = new T.MeshBasicMaterial({ vertexColors: true });
const COLORS = {
  lamp: new T.Color("#fff0b8"),
  dark: new T.Color("#2b2f36"),
  trousers: new T.Color("#43505c"),
  gold: new T.Color("#f2b632"),
  hardHat: new T.Color("#f0a020"),
};

export const placement = (x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) =>
  new T.Matrix4().compose(
    new T.Vector3(x, y, z),
    new T.Quaternion(),
    new T.Vector3(sx, sy, sz),
  );

export function coloredPart(list, geometry, matrix, color) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  g.deleteAttribute("uv");
  g.applyMatrix4(matrix);
  const c = color instanceof T.Color ? color : new T.Color(color);
  const n = g.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new T.BufferAttribute(colors, 3));
  list.push(g);
}

let pickGeometry = null;
/** One shared pickaxe, held at the end of an arm. */
function pickaxe() {
  if (!pickGeometry) {
    const parts = [];
    coloredPart(parts, new T.CylinderGeometry(0.022, 0.028, 0.8, 6), placement(0, 0, 0), new T.Color("#8a5a34"));
    coloredPart(parts, new T.BoxGeometry(0.07, 0.07, 0.3), placement(0, 0.38, 0), new T.Color("#9aa5ac"));
    for (const s of [-1, 1]) coloredPart(parts, new T.ConeGeometry(0.04, 0.2, 5).rotateX((s * Math.PI) / 2), placement(0, 0.38, s * 0.24), new T.Color("#c3ccd1"));
    pickGeometry = T.mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
  }
  const mesh = new T.Mesh(pickGeometry, avatarMat);
  mesh.position.set(0, -0.54, 0.26);
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}

export class Avatar {
  // Body proportions that other models may override.
  get tagHeight() {
    return 2.12;
  }
  get sitDrop() {
    return -0.56;
  }

  constructor(name, look, gilded = false) {
    this.root = new T.Group();
    this.body = new T.Group();
    this.root.add(this.body);
    this.name = name;
    this.phase = 0;
    this.speed = 0;
    this.emote = 0;
    this.emoteTime = 0;
    this.pose = { lean: 0, drop: 0 };
    this.geometries = [];
    this.setLook(look, gilded);
    if (name) {
      this.tag = label(name, { size: 40, pad: 14, bg: "rgba(20,28,30,.72)", fg: "#fff8e8" });
      this.tag.position.y = this.tagHeight;
      this.root.add(this.tag);
    }
  }

  clearGeometries() {
    for (const g of this.geometries) g.dispose();
    this.geometries = [];
  }

  setLook(look, gilded = false) {
    look = cleanLook(look);
    this.body.clear();
    this.clearGeometries();
    const coat = new T.Color(COATS[look.coat]);
    const skin = new T.Color(SKINS[look.skin]);
    const trim = new T.Color(COATS[look.coat]).offsetHSL(0, 0, -0.14);
    const addMesh = (list, material, parent) => {
      if (!list.length) return null;
      const merged = T.mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      const mesh = new T.Mesh(merged, material);
      mesh.castShadow = true;
      parent.add(mesh);
      this.geometries.push(merged);
      return mesh;
    };
    const joint = (x, y) => {
      const j = new T.Group();
      j.position.set(x, y, 0);
      this.body.add(j);
      return j;
    };

    const bodyParts = [];
    coloredPart(bodyParts, geo.torso, placement(0, 1.02, 0), coat);
    coloredPart(bodyParts, geo.scarf, placement(0, 1.36, 0), trim);
    addMesh(bodyParts, avatarMat, this.body);

    const head = (this.head = new T.Group());
    head.position.y = 1.55;
    this.body.add(head);
    const headParts = [];
    coloredPart(headParts, geo.head, placement(), skin);
    for (const x of [-0.075, 0.075]) {
      coloredPart(headParts, geo.eye, placement(x, 0.02, 0.185), COLORS.dark);
    }
    const hatParts = [];
    let hatMat = null;
    if (look.hat === LAMP_HAT) {
      hatMat = gilded ? goldMat : hardHatMat;
      const shell = gilded ? COLORS.gold : COLORS.trousers;
      coloredPart(hatParts, geo.dome, placement(0, 0.06, 0), shell);
      coloredPart(hatParts, geo.brim, placement(0, 0.07, 0.03, 0.95, 1, 0.95), shell);
      const lampParts = [];
      coloredPart(lampParts, geo.pom, placement(0, 0.17, 0.215, 1, 1, 0.7), COLORS.lamp);
      addMesh(lampParts, lampMat, head);
    } else if (gilded || look.hat === 2) {
      hatMat = gilded ? goldMat : hardHatMat;
      const color = gilded ? COLORS.gold : COLORS.hardHat;
      coloredPart(hatParts, geo.dome, placement(0, 0.06, 0), color);
      coloredPart(hatParts, geo.brim, placement(0, 0.07, 0.03), color);
    } else if (look.hat === 0) {
      coloredPart(headParts, geo.dome, placement(0, 0.05, 0, 1, 0.75, 1), trim);
      coloredPart(headParts, geo.peak, placement(0, 0.08, 0.25), trim);
    } else if (look.hat === 1) {
      coloredPart(headParts, geo.dome, placement(0, 0.04, 0), trim);
      coloredPart(headParts, geo.cuff, placement(0, 0.07, 0), coat);
      coloredPart(headParts, geo.pom, placement(0, 0.29, 0), coat);
    } else {
      coloredPart(headParts, geo.dome, placement(0, 0.03, -0.03, 1, 0.85, 1), COLORS.dark);
    }
    addMesh(headParts, avatarMat, head);
    if (hatParts.length) addMesh(hatParts, hatMat, head);

    this.arms = [joint(-0.29, 1.28), joint(0.29, 1.28)];
    this.legs = [joint(-0.12, 0.7), joint(0.12, 0.7)];
    for (const a of this.arms) {
      const parts = [];
      coloredPart(parts, geo.arm, placement(), coat);
      coloredPart(parts, geo.hand, placement(), skin);
      addMesh(parts, avatarMat, a);
    }
    for (const l of this.legs) {
      const parts = [];
      coloredPart(parts, geo.leg, placement(), COLORS.trousers);
      coloredPart(parts, geo.shoe, placement(), COLORS.dark);
      addMesh(parts, avatarMat, l);
    }
  }

  say(text) {
    this.hush();
    this.bubble = label(text, { size: 34, pad: 18, bg: "#fff8e8", fg: "#22292c", wrap: 460 });
    this.bubble.position.y = this.tagHeight + 0.2 + this.bubble.scale.y / 2;
    this.root.add(this.bubble);
    this.bubbleLeft = 4 + text.length * 0.06;
  }
  hush() {
    if (!this.bubble) return;
    this.root.remove(this.bubble);
    freeLabel(this.bubble);
    this.bubble = null;
  }

  /** Shows or hides the little speaker mark above someone who is talking. */
  setTalking(on) {
    if (on === Boolean(this.talkMark)) return;
    if (on) {
      this.talkMark = label("♪ ) )", { size: 34, pad: 12, bg: "#e6a92f", fg: "#16332c" });
      this.talkMark.position.y = this.tagHeight + (this.name ? 0.3 : -0.02);
      this.root.add(this.talkMark);
    } else {
      this.root.remove(this.talkMark);
      freeLabel(this.talkMark);
      this.talkMark = null;
    }
  }

  play(emote) {
    this.emote = emote;
    this.emoteTime = 0;
    if (emote === SWING && this.pick?.parent !== this.arms[1]) {
      this.pick ??= pickaxe();
      this.arms[1].add(this.pick);
    }
  }

  animate(dt, speed, airborne) {
    if (this.bubble && (this.bubbleLeft -= dt) < 0) this.hush();
    const ease = 1 - Math.exp(-12 * dt);
    this.speed += (speed - this.speed) * ease;
    const s = this.speed;
    this.phase += dt * (2.2 + s * 1.75);
    const stride = Math.min(1, s / 3);
    const swing = Math.sin(this.phase) * stride * (0.55 + Math.min(s, 8) * 0.05);
    let arms = [-swing, swing];
    let spread = 0.09;
    let legs = [swing, -swing];
    let lean = Math.min(0.2, s * 0.02);
    let drop = 0;
    let sway = 0;
    let bob = Math.abs(Math.cos(this.phase)) * 0.05 * stride;
    let nod = 0;
    let spreadLeft = null;

    if (airborne) {
      arms = [-0.7, -0.7];
      spread = 0.8;
      legs = [0.45, -0.35];
    } else if (this.emote && speed < 0.5) {
      this.emoteTime += dt;
      const t = this.emoteTime;
      const beat = Math.sin(t * 8);
      if (this.emote === 1) {
        arms = [0, 0];
        spread = 2.55 + Math.sin(t * 11) * 0.3;
        spreadLeft = 0.09;
        if (t > 2.6) this.emote = 0;
      } else if (this.emote === 2) {
        arms = [-1.4 + beat * 0.6, -1.4 - beat * 0.6];
        spread = 0.5;
        legs = [beat * 0.3, -beat * 0.3];
        sway = Math.sin(t * 4) * 0.35;
        bob = Math.abs(beat) * 0.09;
      } else if (this.emote === 3) {
        legs = [-1.5, -1.5];
        arms = [-0.55, -0.55];
        drop = this.sitDrop;
      } else if (this.emote === SWING) {
        // Up slowly, down fast.
        const up = Math.min(1, t / 0.42);
        const down = Math.min(1, Math.max(0, (t - 0.42) / 0.16));
        const reach = -2.7 * up + 2 * down;
        arms = [reach, reach];
        spread = 0.02;
        lean = 0.28 * down;
        if (t > 0.95) this.emote = 0;
      } else {
        arms = [0, 0];
        spread = 2.8 + beat * 0.15;
        bob = Math.abs(beat) * 0.16;
        nod = -0.2;
        if (t > 3) this.emote = 0;
      }
    } else if (this.emote && speed >= 0.5) this.emote = 0;

    if (this.pick) this.pick.visible = this.emote === SWING;
    const to = (o, k, v) => (o[k] += (v - o[k]) * ease);
    to(this.arms[0].rotation, "x", arms[0]);
    to(this.arms[1].rotation, "x", arms[1]);
    to(this.arms[0].rotation, "z", -(spreadLeft ?? spread));
    to(this.arms[1].rotation, "z", spread);
    to(this.legs[0].rotation, "x", legs[0]);
    to(this.legs[1].rotation, "x", legs[1]);
    to(this.body.rotation, "x", lean);
    to(this.body.rotation, "y", sway);
    to(this.head.rotation, "x", nod);
    to(this.pose, "drop", drop);
    this.body.position.y = this.pose.drop + bob;
  }

  dispose() {
    this.hush();
    this.setTalking(false);
    if (this.tag) freeLabel(this.tag);
    this.clearGeometries();
    this.root.removeFromParent();
  }
}

const freeLabel = (s) => {
  s.material.map.dispose();
  s.material.dispose();
};

function label(text, { size, pad, bg, fg, wrap = 2000 }) {
  const c = document.createElement("canvas");
  const g = c.getContext("2d");
  const font = `600 ${size}px Barlow, sans-serif`;
  g.font = font;
  const lines = [""];
  for (let word of text.split(" ")) {
    // Break words that are too long for a line on their own.
    while (g.measureText(word).width > wrap) {
      let n = word.length;
      while (n > 1 && g.measureText(word.slice(0, n)).width > wrap) n--;
      lines.push(word.slice(0, n), "");
      word = word.slice(n);
    }
    const next = (lines.at(-1) + " " + word).trim();
    if (g.measureText(next).width > wrap) lines.push(word);
    else lines[lines.length - 1] = next;
  }
  const rows = lines.filter(Boolean);
  const w = Math.max(...rows.map((l) => g.measureText(l).width)) + pad * 2;
  const h = rows.length * size * 1.2 + pad * 1.4;
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  g.font = font;
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(0, 0, c.width, c.height, Math.min(20, h / 2));
  g.fill();
  g.fillStyle = fg;
  g.textAlign = "center";
  g.textBaseline = "middle";
  rows.forEach((l, i) => g.fillText(l, c.width / 2, pad * 0.75 + size * 1.2 * (i + 0.5)));
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  const material = new T.SpriteMaterial({
    map, transparent: true, depthWrite: false, fog: false, toneMapped: false,
    blending: T.CustomBlending, blendSrc: T.SrcAlphaFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor,
  });
  const sprite = new T.Sprite(material);
  // On screen this is ordinary blending. In the Cinematic renderer's own buffer it
  // also marks the tag in alpha, so haze meant for the background stays off it.
  sprite.onBeforeRender = (renderer) => (material.blendSrcAlpha = renderer.getRenderTarget() ? T.ZeroFactor : T.OneFactor);
  sprite.scale.set(c.width * 0.0062, c.height * 0.0062, 1);
  return sprite;
}
