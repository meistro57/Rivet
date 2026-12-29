// filename: js/hive-venue-view.js
// Small world-space interaction indicator for a Hive venue counter (issue
// #67): a warm floor ring and floating chat marker that glow while a private
// conversation is open, billboard toward the camera, cull with distance and
// calm under reduced motion. No collision authority and no extra lights.

import * as T from "../vendor/three.js";
import { hiveVenueById } from "./hive-venues-core.js";
import { localToWorld } from "./interior-core.js";

const RING_COLOR = 0x3fb59a;
const RING_GLOW = 0x2f6f5c;
const ACTIVE_COLOR = 0xffc46a;
const ACTIVE_GLOW = 0xff9b3d;
const BUBBLE_COLOR = 0x16332c;
const DOT_COLOR = 0xffe2a8;
const CULL_DISTANCE = 32;
const UNLOAD_DISTANCE = 46;

export class HiveVenueView {
  constructor({ scene = null, venue, room, touch = false } = {}) {
    const resolved = hiveVenueById(venue?.id ?? venue);
    if (!resolved || !room) throw new Error("HiveVenueView needs a registered venue and room");
    this.venue = resolved;
    this.room = room;
    this.touch = touch === true;
    this.group = new T.Group();
    this.group.name = `hive-venue:${resolved.id}`;
    const anchor = localToWorld(room, { x: resolved.anchor.x, z: resolved.anchor.z });
    this.position = { x: anchor.x, y: room.origin.y + room.floorY, z: anchor.z };
    this.time = 0;
    this.conversation = false;
    this.near = false;
    this.visible = true;
    this.distance = Infinity;
    this.tier = "medium";
    this.qualityScale = 1;

    const segments = this.touch ? 18 : 28;
    this.materials = [];
    const standard = (color, emissive, intensity, extra = {}) => {
      const material = new T.MeshStandardMaterial({
        color,
        emissive,
        emissiveIntensity: intensity,
        roughness: 0.42,
        metalness: 0.25,
        ...extra,
      });
      this.materials.push(material);
      return material;
    };

    this.ringMat = standard(RING_COLOR, RING_GLOW, 0.55);
    this.innerMat = standard(RING_COLOR, RING_GLOW, 0.4);
    this.bubbleMat = standard(BUBBLE_COLOR, ACTIVE_COLOR, 0.55, { roughness: 0.35 });
    this.dotMat = standard(DOT_COLOR, ACTIVE_COLOR, 0.9, { roughness: 0.3 });
    this.padMat = new T.MeshBasicMaterial({
      color: RING_COLOR,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: T.DoubleSide,
    });
    this.materials.push(this.padMat);

    this.ringGroup = new T.Group();
    this.ringGroup.position.set(this.position.x, this.position.y + 0.03, this.position.z);
    this.ringGroup.rotation.y = room.origin.yaw;

    const pad = new T.Mesh(new T.CircleGeometry(0.68, segments).rotateX(-Math.PI / 2), this.padMat);
    pad.position.y = 0.01;
    pad.castShadow = false;
    pad.receiveShadow = false;
    this.ringGroup.add(pad);

    const ring = new T.Mesh(new T.TorusGeometry(0.7, 0.045, 8, segments).rotateX(Math.PI / 2), this.ringMat);
    ring.position.y = 0.03;
    ring.castShadow = false;
    ring.receiveShadow = false;
    this.ringGroup.add(ring);
    this.ring = ring;

    const inner = new T.Mesh(new T.TorusGeometry(0.45, 0.028, 6, Math.max(12, segments - 6)).rotateX(Math.PI / 2), this.innerMat);
    inner.position.y = 0.04;
    inner.castShadow = false;
    inner.receiveShadow = false;
    this.ringGroup.add(inner);
    this.inner = inner;
    this.group.add(this.ringGroup);

    this.bubble = new T.Group();
    this.bubble.name = "hive-venue-marker";
    this.bubble.position.set(this.position.x, this.position.y + 2.55, this.position.z);
    const body = new T.Mesh(new T.BoxGeometry(0.72, 0.44, 0.09), this.bubbleMat);
    body.castShadow = false;
    this.bubble.add(body);
    const tail = new T.Mesh(new T.ConeGeometry(0.12, 0.22, 4).rotateZ(Math.PI), this.bubbleMat);
    tail.position.set(-0.16, -0.32, 0);
    tail.castShadow = false;
    this.bubble.add(tail);
    this.dots = [];
    const dotGeometry = new T.SphereGeometry(0.055, 8, 6);
    for (const dx of [-0.19, 0, 0.19]) {
      const dot = new T.Mesh(dotGeometry, this.dotMat);
      dot.position.set(dx, 0, 0.07);
      dot.castShadow = false;
      this.bubble.add(dot);
      this.dots.push(dot);
    }
    this.group.add(this.bubble);
    this.meshes = 0;
    this.group.traverse((object) => {
      if (object.isMesh) this.meshes += 1;
    });
    if (scene) scene.add(this.group);
  }

  setLayer(layer) {
    if (!Number.isInteger(layer)) return;
    this.group.traverse((object) => object.layers.set(layer));
  }

  setQuality(tier, { touch = this.touch } = {}) {
    this.touch = touch === true;
    const next = ["low", "medium", "high"].includes(tier) ? tier : "medium";
    this.tier = next;
    this.qualityScale = next === "low" ? 0.72 : this.touch ? 0.85 : 1;
    this.inner.visible = next !== "low";
    for (const dot of this.dots) dot.visible = next !== "low";
    this.group.scale.setScalar(this.qualityScale === 0.72 ? 0.9 : 1);
  }

  update(dt, { active = true, camera = null, near = true, inside = false, night = 0, conversation = false, calm = false } = {}) {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0;
    this.time += step;
    this.conversation = conversation === true;
    this.near = near === true || inside === true;
    this.distance = camera?.position
      ? Math.hypot(camera.position.x - this.position.x, camera.position.z - this.position.z)
      : Infinity;
    const inRange = inside || this.distance <= CULL_DISTANCE;
    this.visible = Boolean(active) && this.near && inRange;
    this.group.visible = this.visible;
    if (!this.visible) return;

    const pulse = calm ? 0 : 0.5 + 0.5 * Math.sin(this.time * (this.conversation ? 3.2 : 1.8));
    const glow = this.conversation ? 1 : 0.55;
    const color = this.conversation ? ACTIVE_COLOR : RING_COLOR;
    const glowColor = this.conversation ? ACTIVE_GLOW : RING_GLOW;
    for (const ringMat of [this.ringMat, this.innerMat]) {
      ringMat.color.setHex(color);
      ringMat.emissive.setHex(glowColor);
      ringMat.emissiveIntensity = (this.conversation ? 0.9 + 0.5 * pulse : 0.4 + 0.22 * pulse) * (0.85 + 0.25 * Math.min(1, Math.max(0, night)));
    }
    this.padMat.color.setHex(color);
    this.padMat.opacity = (this.conversation ? 0.24 : 0.14) + 0.05 * pulse;
    this.bubbleMat.emissive.setHex(this.conversation ? ACTIVE_GLOW : ACTIVE_COLOR);
    this.bubbleMat.emissiveIntensity = glow * (0.65 + 0.35 * pulse);
    this.dotMat.emissive.setHex(this.conversation ? 0xfff0c2 : ACTIVE_COLOR);
    this.dotMat.emissiveIntensity = 0.75 + 0.45 * pulse;

    const scale = 1 + (calm ? 0 : 0.035 * pulse);
    this.ringGroup.scale.setScalar(scale);
    this.bubble.position.y = this.position.y + 2.55 + (calm ? 0 : Math.sin(this.time * 1.7) * 0.06);
    this.bubble.scale.setScalar((this.conversation ? 1.08 : 1) * (0.94 + 0.06 * pulse));
    this.dots.forEach((dot, index) => {
      dot.position.y = calm ? 0 : Math.sin(this.time * 3 + index * 0.7) * 0.025;
    });
    if (camera?.position) this.bubble.lookAt(camera.position.x, this.bubble.position.y + 0.1, camera.position.z);
  }

  diagnostics() {
    return {
      id: this.venue.id,
      visible: this.visible,
      conversation: this.conversation,
      near: this.near,
      distance: this.distance,
      position: { ...this.position },
      meshes: this.meshes,
      lights: 0,
      tier: this.tier,
      cullDistance: CULL_DISTANCE,
      unloadDistance: UNLOAD_DISTANCE,
    };
  }

  dispose() {
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.traverse((object) => {
      if (object.isMesh) object.geometry?.dispose?.();
    });
    for (const material of this.materials) material.dispose?.();
    this.materials.length = 0;
  }
}
