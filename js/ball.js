// filename: js/ball.js
// One football for the whole town. Every browser simulates it; whoever kicked
// it last sends the corrections.

import * as T from "../vendor/three.js";
import { STEP } from "./physics.js";
import { EDGE } from "./world.js";

const R = 0.3;

export class Ball {
  constructor(scene, physics, home) {
    this.physics = physics;
    this.home = home;
    this.seq = 0;
    this.mine = false;
    const shape = new T.IcosahedronGeometry(R, 1);
    const g = shape.index ? shape.toNonIndexed() : shape;
    if (g !== shape) shape.dispose();
    const col = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < col.length / 9; i++) col.fill(i % 5 === 0 ? 0.06 : 0.92, i * 9, i * 9 + 9);
    g.setAttribute("color", new T.BufferAttribute(col, 3));
    this.mesh = new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6 }));
    this.mesh.castShadow = true;
    scene.add(this.mesh);
    this.reset();
  }

  reset() {
    this.p = { x: this.home.x, y: this.home.y + R, z: this.home.z };
    this.v = { x: 0, y: 0, z: 0 };
    this.mesh.position.set(this.p.x, this.p.y, this.p.z);
  }

  get moving() {
    return Math.abs(this.v.x) + Math.abs(this.v.z) + Math.abs(this.v.y) > 0.05;
  }

  /** Returns true if this player just kicked it. */
  touch(player) {
    const dx = this.p.x - player.pos.x;
    const dz = this.p.z - player.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > R + 0.42 || this.p.y - R > player.pos.y + 1.7 || this.p.y + R < player.pos.y) return false;
    const nx = dx / (d || 1);
    const nz = dz / (d || 1);
    const push = Math.max(1.5, player.speed * 1.55);
    this.v.x = nx * push + player.vel.x * 0.35;
    this.v.z = nz * push + player.vel.z * 0.35;
    this.v.y = player.speed > 5 ? 3.4 : 1;
    this.p.x = player.pos.x + nx * (R + 0.43);
    this.p.z = player.pos.z + nz * (R + 0.43);
    this.seq++;
    this.mine = true;
    return true;
  }

  update(dt) {
    const { p, v } = this;
    if (!this.moving) return;
    const steps = Math.ceil((Math.hypot(v.x, v.y, v.z) * dt) / 0.2) || 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      p.x += v.x * h;
      p.z += v.z * h;
      const foot = { x: p.x, y: p.y - R - STEP + 0.12, z: p.z };
      if (this.physics.collide(foot, R, R * 2 + STEP)) {
        const nx = foot.x - p.x;
        const nz = foot.z - p.z;
        const d = Math.hypot(nx, nz) || 1;
        const into = (v.x * nx + v.z * nz) / d;
        if (into < 0) {
          v.x -= (1.6 * into * nx) / d;
          v.z -= (1.6 * into * nz) / d;
        }
        p.x = foot.x;
        p.z = foot.z;
      }
      v.y -= 15 * h;
      p.y += v.y * h;
      const floor = this.physics.ground(p.x, p.z, p.y - R - STEP + 0.3) + R;
      if (p.y < floor) {
        p.y = floor;
        v.y = v.y < -1.2 ? -v.y * 0.55 : 0;
        const drag = Math.exp(-0.9 * h);
        v.x *= drag;
        v.z *= drag;
        if (Math.hypot(v.x, v.z) < 0.12) v.x = v.z = 0;
      }
    }
    // Out of town or in the creek: back to the pitch.
    if (this.mine && (Math.hypot(p.x, p.z) > EDGE - 2 || p.y < -0.6)) {
      this.reset();
      this.seq++;
    }
    this.mesh.position.set(p.x, p.y, p.z);
    axis.set(v.z, 0, -v.x);
    const roll = axis.length();
    if (roll > 0.01) this.mesh.quaternion.premultiply(spin.setFromAxisAngle(axis.divideScalar(roll), (roll * dt) / R));
  }

  packet() {
    const n = (x) => Math.round(x * 100) / 100;
    const { p, v } = this;
    return [this.seq, n(p.x), n(p.y), n(p.z), n(v.x), n(v.y), n(v.z)];
  }

  receive(d) {
    if (!Array.isArray(d) || d.length !== 7 || !d.every(Number.isFinite)) return;
    // Ignore old news, and jumps no honest game would make.
    if (d[0] < this.seq || (this.seq && d[0] > this.seq + 5000) || Math.abs(d[1]) > 200 || Math.abs(d[2]) > 80 || Math.abs(d[3]) > 200) return;
    if (d[0] > this.seq) this.mine = false;
    else if (this.mine) return;
    this.seq = d[0];
    const cap = (x) => Math.max(-25, Math.min(25, x));
    this.p = { x: d[1], y: d[2], z: d[3] };
    this.v = { x: cap(d[4]), y: cap(d[5]), z: cap(d[6]) };
    this.mesh.position.set(d[1], d[2], d[3]);
  }
}
const axis = new T.Vector3();
const spin = new T.Quaternion();
