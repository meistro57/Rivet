// filename: js/bee-avatar.js
// Grommet's own body: a round, friendly bumblebee in boots and headphones.
// An original procedural model. It walks on the same legs and joints as everyone
// else, so patrol, waves and collisions don't change. The wings are for show:
// he can't fly.

import * as T from "../vendor/three.js";
import { Avatar, avatarMat, coloredPart, placement } from "./avatar.js";

const C = {
  honey: new T.Color("#f2b128"),
  amber: new T.Color("#e08f1c"),
  coal: new T.Color("#2c2a2e"),
  cream: new T.Color("#fbe9b8"),
  eye: new T.Color("#17161a"),
  glint: new T.Color("#ffffff"),
  blush: new T.Color("#ee7a52"),
  boot: new T.Color("#8a4a2a"),
  sole: new T.Color("#4a2a1c"),
  cans: new T.Color("#c8452c"),
  chrome: new T.Color("#d5dbe0"),
};

const wingMat = new T.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.5, roughness: 0.18, metalness: 0.1, side: T.DoubleSide, depthWrite: false, emissive: 0x9fd4e8, emissiveIntensity: 0.12 });

/** A slice of a ball between two angles from the top, so stripes are part of the shape. */
const band = (r, from, to) => new T.SphereGeometry(r, 18, Math.max(2, Math.round((to - from) / 0.2)), 0, Math.PI * 2, from, to - from);

let shared = null;
/** Every bee uses the same geometry: there are no looks to choose, so nothing to rebuild. */
function parts() {
  if (shared) return shared;
  const merge = (list) => {
    const g = T.mergeGeometries(list, false);
    list.forEach((x) => x.dispose());
    return g;
  };
  const limb = (geometry, color, list, ...at) => coloredPart(list, geometry, placement(...at), color);

  const body = [];
  const stripes = [0, 0.62, 1.02, 1.42, 1.84, 2.28, Math.PI];
  stripes.slice(1).forEach((to, i) => coloredPart(body, band(0.43, stripes[i], to), placement(0, 0.86, 0, 1, 1.12, 0.96), i % 2 ? C.coal : i === 4 ? C.amber : C.honey));
  coloredPart(body, new T.ConeGeometry(0.075, 0.2, 7).rotateX(-2.0), placement(0, 0.56, -0.41), C.coal);
  // A fluffy collar, made of tufts.
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * Math.PI * 2;
    coloredPart(body, new T.IcosahedronGeometry(0.1 + 0.015 * (i % 3), 0).rotateY(i), placement(Math.sin(a) * 0.235, 1.24 + 0.012 * (i % 2), Math.cos(a) * 0.225), C.cream);
  }

  const head = [];
  coloredPart(head, new T.SphereGeometry(0.31, 18, 13), placement(0, 0, 0, 1.06, 0.98, 0.98), C.honey);
  for (const s of [-1, 1]) {
    coloredPart(head, new T.SphereGeometry(0.088, 12, 10), placement(s * 0.125, 0.035, 0.262, 0.86, 1.2, 0.55), C.eye);
    coloredPart(head, new T.SphereGeometry(0.026, 7, 6), placement(s * 0.125 + 0.028, 0.085, 0.306), C.glint);
    coloredPart(head, new T.SphereGeometry(0.014, 6, 5), placement(s * 0.125 - 0.024, 0.005, 0.31), C.glint);
    coloredPart(head, new T.SphereGeometry(0.05, 9, 6), placement(s * 0.222, -0.07, 0.212, 1, 0.62, 0.45), C.blush);
    // Headphones, for the record shop.
    coloredPart(head, new T.CylinderGeometry(0.135, 0.135, 0.1, 16).rotateZ(Math.PI / 2), placement(s * 0.345, 0, -0.01), C.cans);
    coloredPart(head, new T.CylinderGeometry(0.075, 0.075, 0.025, 14).rotateZ(Math.PI / 2), placement(s * 0.405, 0, -0.01), C.chrome);
    coloredPart(head, new T.TorusGeometry(0.108, 0.034, 7, 16).rotateY(Math.PI / 2), placement(s * 0.296, 0, -0.01), C.coal);
  }
  coloredPart(head, new T.TorusGeometry(0.34, 0.03, 7, 22, Math.PI), placement(0, 0.0, -0.01, 1.01, 0.96, 1.5), C.coal);
  coloredPart(head, new T.TorusGeometry(0.062, 0.013, 5, 12, Math.PI).rotateZ(Math.PI), placement(0, -0.085, 0.29), C.eye);

  const feeler = [];
  const curve = new T.QuadraticBezierCurve3(new T.Vector3(0, 0, 0), new T.Vector3(0, 0.16, 0.0), new T.Vector3(0, 0.21, 0.13));
  coloredPart(feeler, new T.TubeGeometry(curve, 7, 0.014, 5), placement(), C.coal);
  coloredPart(feeler, new T.IcosahedronGeometry(0.045, 1), placement(0, 0.21, 0.14), C.amber);

  const arm = [];
  limb(new T.CapsuleGeometry(0.052, 0.3, 3, 8).translate(0, -0.18, 0), C.coal, arm);
  limb(new T.IcosahedronGeometry(0.082, 1).translate(0, -0.4, 0), C.cream, arm);
  const leg = [];
  limb(new T.CapsuleGeometry(0.06, 0.22, 3, 8).translate(0, -0.13, 0), C.coal, leg);
  limb(new T.CylinderGeometry(0.092, 0.1, 0.17, 10).translate(0, -0.33, 0), C.boot, leg);
  limb(new T.SphereGeometry(0.105, 10, 7).scale(1, 0.72, 1.42).translate(0, -0.4, 0.05), C.boot, leg);
  limb(new T.TorusGeometry(0.094, 0.022, 6, 12).rotateX(Math.PI / 2).translate(0, -0.25, 0), C.cream, leg);
  limb(new T.BoxGeometry(0.19, 0.035, 0.3).translate(0, -0.463, 0.045), C.sole, leg);

  // One side's pair of wings, hinged where they meet the back.
  const wing = [];
  const petal = (w, h, tilt, y) => {
    const g = new T.CircleGeometry(1, 20);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i);
      const py = p.getY(i);
      p.setXYZ(i, (px * (0.78 + 0.22 * py)) * w, (py + 1) * h, -0.06 * px * px);
    }
    return g.rotateZ(tilt).translate(0, y, 0);
  };
  coloredPart(wing, petal(0.17, 0.33, -0.95, 0), placement(), new T.Color("#e4f6ff"));
  coloredPart(wing, petal(0.12, 0.2, -1.95, -0.05), placement(), new T.Color("#fff3cf"));
  const rib = (len, tilt, y) => coloredPart(wing, new T.BoxGeometry(0.012, len, 0.006).translate(0, len / 2, 0.006).rotateZ(tilt).translate(0, y, 0), placement(), new T.Color("#7f9aa8"));
  rib(0.54, -0.95, 0);
  rib(0.4, -0.72, 0);
  rib(0.4, -1.2, 0);
  rib(0.3, -1.95, -0.05);

  const right = merge(wing);
  const left = right.clone().applyMatrix4(new T.Matrix4().makeScale(-1, 1, 1));
  left.computeVertexNormals();
  shared = { body: merge(body), head: merge(head), feeler: merge(feeler), arm: merge(arm), leg: merge(leg), wings: [left, right] };
  return shared;
}

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export class BeeAvatar extends Avatar {
  get tagHeight() {
    return 2.3;
  }
  get sitDrop() {
    return -0.36;
  }

  /** Coats and hats are for people, so the look is accepted and ignored. */
  setLook() {
    if (this.wings) return;
    const g = parts();
    const mesh = (geometry, parent, material = avatarMat) => {
      const m = new T.Mesh(geometry, material);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    const joint = (x, y, z = 0, parent = this.body) => {
      const j = new T.Group();
      j.position.set(x, y, z);
      parent.add(j);
      return j;
    };
    mesh(g.body, this.body);
    this.head = joint(0, 1.5);
    mesh(g.head, this.head);
    this.feelers = [-1, 1].map((s) => {
      const f = joint(s * 0.09, 0.27, 0.05, this.head);
      f.rotation.z = -s * 0.34;
      mesh(g.feeler, f);
      return f;
    });
    this.arms = [joint(-0.37, 1.08), joint(0.37, 1.08)];
    this.legs = [joint(-0.15, 0.48), joint(0.15, 0.48)];
    for (const a of this.arms) mesh(g.arm, a);
    for (const l of this.legs) mesh(g.leg, l);
    this.wings = [-1, 1].map((s, i) => {
      const w = joint(s * 0.09, 1.1, -0.36);
      mesh(g.wings[i], w, wingMat).castShadow = false;
      return w;
    });
    this.buzz = 0;
    this.life = Math.random() * 10; // two bees never bob in step
  }

  animate(dt, speed, airborne) {
    const waving = this.emote === 1 && speed < 0.5;
    const t = this.emoteTime;
    super.animate(dt, speed, airborne);
    this.life += dt;
    const calm = still();
    const l = this.life;
    // Wings rest, then buzz when he walks, hops, waves, or every few seconds because he feels like it.
    const wants = airborne || waving ? 1 : speed > 0.4 ? 0.7 : Math.sin(l * 0.9) > 0.82 ? 0.55 : 0.1;
    this.buzz += (wants - this.buzz) * (1 - Math.exp(-7 * dt));
    const flap = calm ? 0 : Math.sin(l * (9 + 38 * this.buzz)) * (0.06 + 0.42 * this.buzz);
    this.wings.forEach((w, i) => {
      const s = i ? 1 : -1;
      w.rotation.y = s * (0.5 - 0.2 * this.buzz + flap);
      w.rotation.z = s * (0.05 - 0.12 * this.buzz);
    });
    if (calm) return;
    this.body.position.y += Math.sin(l * 2.1) * 0.012;
    // His wave is a whole-bee wave: up on one side, then the other.
    const wiggle = waving ? Math.sin(t * 9) * 0.13 * Math.min(1, t * 4) : Math.sin(this.phase) * 0.055 * Math.min(1, speed / 3);
    this.body.rotation.z += (wiggle - this.body.rotation.z) * (1 - Math.exp(-14 * dt));
    this.feelers.forEach((f, i) => (f.rotation.x = Math.sin(l * 2.6 + i * 1.7) * 0.1 + (waving ? Math.sin(t * 14 + i) * 0.2 : 0)));
  }

  /** Geometry is shared by every bee, so leaving town only frees the labels. */
  clearGeometries() {
    this.geometries = [];
  }
}
