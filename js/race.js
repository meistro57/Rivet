// filename: js/race.js
// Draws the race start pads and the gate you're running for.

import * as T from "../vendor/three.js";
import { COURSES } from "./race-core.js";

export class RaceView {
  constructor(scene) {
    this.group = new T.Group();
    scene.add(this.group);
    const pole = new T.CylinderGeometry(0.06, 0.06, 2.6, 8).translate(0, 1.3, 0);
    const steel = new T.MeshStandardMaterial({ color: "#2f4a42", roughness: 0.6 });
    for (const c of COURSES) {
      const pad = new T.Group();
      pad.position.set(c.start.x, c.start.y, c.start.z);
      pad.rotation.y = c.start.yaw;
      const color = new T.MeshStandardMaterial({ color: c.color, emissive: c.color, emissiveIntensity: 0.45, roughness: 0.6 });
      for (const s of [-1.5, 1.5]) {
        const p = new T.Mesh(pole, steel);
        p.position.x = s;
        p.castShadow = true;
        pad.add(p);
      }
      pad.add(new T.Mesh(new T.BoxGeometry(3.3, 0.5, 0.1).translate(0, 2.55, 0), color));
      pad.add(new T.Mesh(new T.RingGeometry(1.25, 1.5, 32).rotateX(-Math.PI / 2).translate(0, 0.14, 0), color));
      // A chequered strip across the board, front and back.
      const squares = [];
      for (let i = 0; i < 12; i++) for (let j = 0; j < 2; j++) if ((i + j) % 2) squares.push(new T.BoxGeometry(0.27, 0.14, 0.13).translate(-1.5 + i * 0.273, 2.48 + j * 0.14, 0));
      pad.add(new T.Mesh(T.mergeGeometries(squares), new T.MeshBasicMaterial({ color: "#16211e" })));
      this.group.add(pad);
    }
    const glow = (opacity) => new T.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending });
    this.ring = new T.Mesh(new T.TorusGeometry(1.7, 0.13, 8, 36), new T.MeshBasicMaterial());
    this.beam = new T.Mesh(new T.CylinderGeometry(0.5, 0.5, 60, 12, 1, true).translate(0, 30, 0), glow(0.22));
    this.after = new T.Mesh(new T.TorusGeometry(1.2, 0.07, 6, 28), glow(0.5));
    this.ring.visible = this.beam.visible = this.after.visible = false;
    scene.add(this.ring, this.beam, this.after);
  }

  update(run, now, eye) {
    const t = run.target;
    const show = Boolean(t);
    this.ring.visible = this.beam.visible = show;
    const next = show ? run.course.checks[run.next + 1] : null;
    this.after.visible = Boolean(next);
    if (!show) return;
    this.ring.position.set(t.x, t.y + 1.4, t.z);
    this.ring.lookAt(eye.x, t.y + 1.4, eye.z);
    this.ring.scale.setScalar(1 + Math.sin(now * 5) * 0.05);
    this.beam.position.set(t.x, t.y, t.z);
    const last = run.next === run.course.checks.length - 1;
    this.ring.material.color.set(last ? "#ffffff" : run.course.color);
    this.beam.material.color.set(run.course.color);
    if (next) {
      this.after.position.set(next.x, next.y + 1.4, next.z);
      this.after.lookAt(eye.x, next.y + 1.4, eye.z);
      this.after.material.color.set(run.course.color);
    }
  }
}
