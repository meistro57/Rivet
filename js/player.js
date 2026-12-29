// filename: js/player.js
// Your character: movement, jumping, riding the train, and the camera.

import { DECK, CAR_LENGTH } from "./train.js";
import { EDGE } from "./world.js";

const RADIUS = 0.34;
const HEIGHT = 1.75;
const WALK = 3.6;
const RUN = 7.6;
const JUMP = 6.8;
const GRAVITY = 18;

export class Player {
  constructor(physics, train) {
    this.physics = physics;
    this.train = train;
    this.cam = { yaw: Math.PI, pitch: 0.24, dist: 5.6, now: 5.6 };
    this.seated = false;
    this.seatDrop = 0;
    this.spawn();
  }

  spawn() {
    this.pos = { x: (Math.random() - 0.5) * 4, y: 0.2, z: 15 + Math.random() * 3 };
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = Math.PI;
    this.speed = 0;
    this.grounded = true;
    this.car = -1;
    this.cam.yaw = Math.PI;
    this.seated = false;
    this.seatDrop = 0;
  }

  /** Puts the player somewhere else at once, facing `yaw`, with the camera behind. */
  teleport(x, y, z, yaw = this.yaw) {
    this.pos = { x, y, z };
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = this.cam.yaw = yaw;
    this.speed = 0;
    this.grounded = true;
    this.car = -1;
    this.cam.now = Math.min(this.cam.now, 2);
    this.seated = false;
    this.seatDrop = 0;
  }

  /** Sit on a seat anchor: ordinary movement stops until stand() or standAt(). */
  sitAt(x, y, z, yaw) {
    this.teleport(x, y, z, yaw);
    this.seated = true;
    this.seatDrop = 0.55;
  }

  standAt(x, y, z, yaw = this.yaw) {
    this.teleport(x, y, z, yaw);
  }

  /** Call before the train moves: remembers where we stand on the car. */
  boardCheck() {
    this.car = this.grounded && Math.abs(this.pos.y - DECK) < 0.3 ? this.train.carAt(this.pos.x, this.pos.z) : -1;
    if (this.car >= 0) {
      this.seat = this.train.toLocal(this.car, this.pos.x, this.pos.z);
      this.carYaw = this.train.cars[this.car].yaw;
    }
  }

  /** Call after the train moves: carries us along. */
  ride() {
    if (this.car < 0) return;
    const p = this.train.toWorld(this.car, this.seat.x, this.seat.z);
    this.pos.x = p.x;
    this.pos.z = p.z;
    let turn = this.train.cars[this.car].yaw - this.carYaw;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    this.yaw += turn;
    this.cam.yaw += turn;
  }

  update(dt, input) {
    if (this.seated) input = { x: 0, y: 0, run: false, jump: false };
    const { pos, vel, cam } = this;
    // Input is camera-relative: x is right, y is forward.
    const f = { x: Math.sin(cam.yaw), z: Math.cos(cam.yaw) };
    const len = Math.hypot(input.x, input.y);
    const top = (input.run ? RUN : WALK) * Math.min(1, len);
    const wx = len > 0.05 ? ((-f.z * input.x + f.x * input.y) / len) * top : 0;
    const wz = len > 0.05 ? ((f.x * input.x + f.z * input.y) / len) * top : 0;
    const grip = 1 - Math.exp(-(this.grounded ? 14 : 4) * dt);
    vel.x += (wx - vel.x) * grip;
    vel.z += (wz - vel.z) * grip;
    if (len > 0.05) {
      let d = Math.atan2(wx, wz) - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * (1 - Math.exp(-13 * dt));
    }
    let jumped = false;
    if (input.jump && this.grounded) {
      vel.y = JUMP;
      this.grounded = false;
      jumped = true;
    }

    // Short steps, so nobody runs through a thin railing on a slow frame.
    const steps = Math.ceil((Math.max(Math.hypot(vel.x, vel.z), Math.abs(vel.y)) * dt) / 0.2) || 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      pos.x += vel.x * h;
      pos.z += vel.z * h;
      this.physics.collide(pos, RADIUS, HEIGHT);
      const r = Math.hypot(pos.x, pos.z);
      if (r > EDGE) {
        pos.x *= EDGE / r;
        pos.z *= EDGE / r;
      }
      if (this.car >= 0 && this.grounded) this.#stayAboard();
      vel.y -= GRAVITY * h;
      let y = pos.y + vel.y * h;
      if (vel.y > 0) {
        const lid = this.physics.ceiling(pos.x, pos.z, pos.y + HEIGHT);
        if (y + HEIGHT > lid) {
          y = Math.max(pos.y, lid - HEIGHT);
          vel.y = 0;
        }
      }
      const ground = Math.max(
        this.physics.ground(pos.x, pos.z, pos.y),
        pos.y + 0.46 >= DECK && this.train.carAt(pos.x, pos.z) >= 0 ? DECK : -Infinity,
      );
      // Stick to the ground going down stairs instead of hopping.
      const stick = this.grounded && vel.y <= 0 ? 0.42 : 0;
      if (y <= ground + stick && vel.y <= 0) {
        y = ground;
        this.landed = !this.grounded && vel.y < -5;
        vel.y = 0;
        this.grounded = true;
      } else if (y > ground + 0.02) this.grounded = false;
      pos.y = y;
    }
    this.speed = Math.hypot(vel.x, vel.z);
    return jumped;
  }

  /** Keeps you from walking off the closed side or the ends of the train. */
  #stayAboard() {
    const p = this.train.toLocal(this.car, this.pos.x, this.pos.z);
    p.z = Math.max(-1.1, p.z);
    if (this.car === 0) p.x = Math.min(CAR_LENGTH / 2 - 0.4, p.x);
    if (this.car === this.train.cars.length - 1) p.x = Math.max(-CAR_LENGTH / 2 + 0.4, p.x);
    const w = this.train.toWorld(this.car, p.x, p.z);
    this.pos.x = w.x;
    this.pos.z = w.z;
  }

  look(dx, dy) {
    this.cam.yaw -= dx;
    this.cam.pitch = Math.min(1.25, Math.max(-0.5, this.cam.pitch + dy));
  }

  placeCamera(camera, dt) {
    const c = this.cam;
    const fx = this.pos.x;
    const fy = this.pos.y + 1.65 - this.seatDrop;
    const fz = this.pos.z;
    const back = Math.cos(c.pitch);
    const d = { x: -Math.sin(c.yaw) * back, y: Math.sin(c.pitch), z: -Math.cos(c.yaw) * back };
    let reach = c.dist;
    for (let s = 0.4; s < c.dist; s += 0.2)
      if (this.physics.solidAt(fx + d.x * s, fy + d.y * s, fz + d.z * s)) {
        reach = Math.max(0.5, s - 0.25);
        break;
      }
    // Pull in at once, ease back out.
    c.now = reach < c.now ? reach : c.now + (reach - c.now) * (1 - Math.exp(-5 * dt));
    camera.position.set(fx + d.x * c.now, fy + d.y * c.now, fz + d.z * c.now);
    camera.lookAt(fx, fy, fz);
  }

  /** What other players need to draw us. Positions on the train are relative. */
  packet(emote) {
    const n = (v) => Math.round(v * 100) / 100;
    const air = this.grounded ? 0 : 1;
    this.car = this.grounded && Math.abs(this.pos.y - DECK) < 0.3 ? this.train.carAt(this.pos.x, this.pos.z) : -1;
    const p = this.car >= 0 ? this.train.toLocal(this.car, this.pos.x, this.pos.z) : this.pos;
    const yaw = this.car >= 0 ? this.yaw - this.train.cars[this.car].yaw : this.yaw;
    return [n(p.x), n(this.pos.y), n(p.z), n(Math.atan2(Math.sin(yaw), Math.cos(yaw))), n(this.speed), air, emote, this.car];
  }
}
