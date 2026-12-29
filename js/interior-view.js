// filename: js/interior-view.js
// Three.js side of the reusable interior system (issue #57). It builds the
// swinging shop door, lazy Asset Foundry furniture, warm interior lights and
// distance culling, while interior-core.js owns the room rules and Physics.

import * as T from "../vendor/three.js";
import { AssetManager, browserImageLoader, proceduralFallbackTemplate } from "./asset-engine.js";
import { assetBudget, chooseLod } from "./asset-core.js";
import { FOUNDRY, FOUNDRY_ASSETS } from "./foundry-core.js";
import {
  INTERIOR_ROOMS,
  InteriorState,
  acousticForRoom,
  agentInteriorTarget,
  doorWorld,
  interiorAgentLandmarks,
  interiorInteraction,
  localToWorld,
  planInteriorPath,
  recoverInteriorSpawn,
  roomAt,
  roomContains,
  roomDistance,
  roomHoursStatus,
  seatPose,
} from "./interior-core.js";

const DOOR_WOOD = 0x8f3527;
const DOOR_DARK = 0x74281d;
const BRASS = 0xd9a63a;
const GLASS = 0xbfd9dd;

function doorLeaf(room) {
  const pivot = new T.Group();
  pivot.name = `interior-door:${room.id}`;
  const hinge = localToWorld(room, { x: room.door.hingeX, z: 0 });
  pivot.position.set(hinge.x, room.origin.y + 0.02, hinge.z);
  pivot.rotation.y = room.origin.yaw;
  const add = (geometry, material, x, y, z, shadows = true) => {
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    pivot.add(mesh);
    return mesh;
  };
  const w = room.door.width;
  const h = room.door.height;
  if (room.door.style === "theatre") {
    const wood = new T.MeshStandardMaterial({ color: 0x4a2d23, roughness: 0.72, metalness: 0.04 });
    const dark = new T.MeshStandardMaterial({ color: 0x2a1b18, roughness: 0.8 });
    const brass = new T.MeshStandardMaterial({ color: 0xc08a35, roughness: 0.32, metalness: 0.62 });
    const velvet = new T.MeshStandardMaterial({ color: 0x7f2a2c, roughness: 0.9 });
    const glass = new T.MeshStandardMaterial({ color: 0xffc978, emissive: 0xb56a22, emissiveIntensity: 0.55, roughness: 0.24, transparent: true, opacity: 0.72, depthWrite: false });
    add(new T.BoxGeometry(w, 0.82, 0.1), wood, w / 2, 0.41, 0);
    add(new T.BoxGeometry(0.16, h, 0.1), wood, 0.08, h / 2, 0);
    add(new T.BoxGeometry(0.16, h, 0.1), wood, w - 0.08, h / 2, 0);
    add(new T.BoxGeometry(w - 0.32, 0.16, 0.1), wood, w / 2, h - 0.08, 0);
    add(new T.BoxGeometry(0.08, h - 0.98, 0.08), dark, w / 2, 0.82 + (h - 0.98) / 2, 0.045);
    for (const cx of [w * 0.27, w * 0.73]) {
      add(new T.BoxGeometry(w * 0.36, 1.45, 0.035), velvet, cx, 1.68, 0.06);
      add(new T.BoxGeometry(w * 0.4, 0.08, 0.06), brass, cx, 2.44, 0.08, false);
      add(new T.BoxGeometry(w * 0.4, 0.08, 0.06), brass, cx, 0.92, 0.08, false);
      add(new T.BoxGeometry(w * 0.38, 0.12, 0.03), dark, cx, 0.42, 0.065);
    }
    add(new T.CircleGeometry(0.42, 20), glass, w / 2, h - 0.98, 0.075, false);
    add(new T.TorusGeometry(0.44, 0.05, 6, 22), brass, w / 2, h - 0.98, 0.085, false);
    add(new T.TorusGeometry(0.18, 0.035, 5, 14), brass, w / 2, h - 0.98, 0.1, false);
    for (const y of [1.35, 2.05]) add(new T.CylinderGeometry(0.05, 0.05, 0.36, 6).rotateX(Math.PI / 2), brass, w - 0.28, y, 0.1, false);
    add(new T.BoxGeometry(0.12, 0.42, 0.06), brass, w - 0.28, 1.7, 0.12, false);
    return { pivot, materials: [wood, dark, brass, velvet, glass] };
  }
  if (room.door.style === "arcade") {
    const indigo = new T.MeshStandardMaterial({ color: 0x1b203d, roughness: 0.48, metalness: 0.22 });
    const chrome = new T.MeshStandardMaterial({ color: 0xc5d2df, roughness: 0.24, metalness: 0.78 });
    const cyan = new T.MeshStandardMaterial({ color: 0x38e8ff, emissive: 0x1ac8e8, emissiveIntensity: 0.9, roughness: 0.2 });
    const magenta = new T.MeshStandardMaterial({ color: 0xff4ea8, emissive: 0xe03a96, emissiveIntensity: 0.85, roughness: 0.2 });
    const glass = new T.MeshStandardMaterial({ color: 0x62d9ff, emissive: 0x194d66, emissiveIntensity: 0.45, roughness: 0.16, transparent: true, opacity: 0.48, depthWrite: false });
    add(new T.BoxGeometry(w, 0.78, 0.1), indigo, w / 2, 0.39, 0);
    add(new T.BoxGeometry(0.16, h, 0.1), indigo, 0.08, h / 2, 0);
    add(new T.BoxGeometry(0.16, h, 0.1), indigo, w - 0.08, h / 2, 0);
    add(new T.BoxGeometry(w - 0.32, 0.18, 0.1), indigo, w / 2, h - 0.09, 0);
    add(new T.BoxGeometry(0.08, h - 0.96, 0.08), chrome, w / 2, 0.78 + (h - 0.96) / 2, 0.04);
    add(new T.BoxGeometry(w - 0.34, h - 0.98, 0.03), glass, w / 2, 0.78 + (h - 0.98) / 2, 0, false);
    add(new T.BoxGeometry(w - 0.12, 0.16, 0.04), chrome, w / 2, 0.12, 0.055);
    add(new T.BoxGeometry(w - 0.4, 0.05, 0.04), cyan, w / 2, 0.8, 0.06, false);
    add(new T.BoxGeometry(w - 0.4, 0.05, 0.04), magenta, w / 2, h - 0.22, 0.06, false);
    add(new T.TorusGeometry(0.32, 0.04, 6, 20), cyan, w / 2, h * 0.62, 0.075, false);
    add(new T.BoxGeometry(0.08, 0.64, 0.08), chrome, w - 0.26, 1.38, 0.09, false);
    return { pivot, materials: [indigo, chrome, cyan, magenta, glass] };
  }
  const wood = new T.MeshStandardMaterial({ color: DOOR_WOOD, roughness: 0.74, metalness: 0.02 });
  const dark = new T.MeshStandardMaterial({ color: DOOR_DARK, roughness: 0.8 });
  const brass = new T.MeshStandardMaterial({ color: BRASS, roughness: 0.36, metalness: 0.55 });
  const glass = new T.MeshStandardMaterial({ color: GLASS, transparent: true, opacity: 0.32, roughness: 0.16, metalness: 0, depthWrite: false });
  const card = new T.MeshStandardMaterial({ color: 0xb8392c, roughness: 0.7 });
  add(new T.BoxGeometry(w, 0.76, 0.08), wood, w / 2, 0.4, 0);
  add(new T.BoxGeometry(0.13, h, 0.08), wood, 0.065, h / 2, 0);
  add(new T.BoxGeometry(0.13, h, 0.08), wood, w - 0.065, h / 2, 0);
  add(new T.BoxGeometry(w - 0.26, 0.12, 0.08), wood, w / 2, h - 0.06, 0);
  add(new T.BoxGeometry(w - 0.26, 1.42, 0.025), glass, w / 2, 1.5, 0, false);
  add(new T.BoxGeometry(w - 0.34, 0.36, 0.025), dark, w / 2, 0.5, 0.055);
  add(new T.BoxGeometry(w - 0.1, 0.18, 0.025), brass, w / 2, 0.14, 0.06);
  add(new T.BoxGeometry(0.05, 0.42, 0.05), brass, 0.19, 0.82, 0.075);
  add(new T.BoxGeometry(0.34, 0.045, 0.045), brass, 0.36, 1.02, 0.075);
  add(new T.BoxGeometry(0.62, 0.27, 0.018), card, w / 2, 1.7, 0.05, false);
  return { pivot, materials: [wood, dark, brass, glass, card] };
}

class RoomView {
  constructor(system, room) {
    this.system = system;
    this.room = room;
    this.loaded = false;
    this.loading = null;
    this.loadedLods = [];
    this.templates = [];
    this.fallback = false;
    this.inside = false;
    this.visible = false;
    this.away = false;
    this.lazyStarted = 0;
    this.door = doorLeaf(room);
    this.doorPivot = this.door.pivot;
    this.system.group.add(this.doorPivot);
    this.propsGroup = new T.Group();
    this.propsGroup.name = `interior-props:${room.id}`;
    this.propsGroup.position.set(room.origin.x, room.origin.y, room.origin.z);
    this.propsGroup.rotation.y = room.origin.yaw;
    this.propsGroup.visible = false;
    this.system.group.add(this.propsGroup);
    this.lightsGroup = new T.Group();
    this.lightsGroup.name = `interior-lights:${room.id}`;
    this.lightsGroup.position.set(room.origin.x, room.origin.y, room.origin.z);
    this.lightsGroup.rotation.y = room.origin.yaw;
    this.lightsGroup.visible = false;
    this.lights = room.lights.map((l) => {
      const light = new T.PointLight(l.color, l.intensity, l.distance, 2);
      light.position.set(l.x, l.y, l.z);
      light.castShadow = false;
      light.userData.baseIntensity = l.intensity;
      this.lightsGroup.add(light);
      return light;
    });
    this.system.group.add(this.lightsGroup);
    this.assignLayers();
  }

  assignLayers() {
    const layer = this.system.layer;
    if (layer === null) return;
    for (const root of [this.doorPivot, this.propsGroup, this.lightsGroup]) root.traverse((o) => o.layers.set(layer));
  }

  ensureProps() {
    if (this.loaded || this.loading) return this.loading;
    this.lazyStarted = 1;
    this.loading = (async () => {
      try {
        const byAsset = new Map();
        for (const placement of this.room.foundry) {
          if (!byAsset.has(placement.assetId)) byAsset.set(placement.assetId, []);
          byAsset.get(placement.assetId).push(placement);
        }
        this.propsGroup.clear();
        this.templates.length = 0;
        this.loadedLods.length = 0;
        this.fallback = false;
        for (const [assetId, list] of byAsset) {
          const desired = this.room.assetLod ?? (this.system.tier === "low" ? "medium" : "high");
          const lod = this.system.manager.pickAffordableLod(assetId, desired);
          if (!lod) continue;
          const template = await this.system.manager.loadAsset(assetId, lod);
          this.system.manager.retain(template);
          this.templates.push(template);
          this.loadedLods.push(`${assetId}:${lod}`);
          if (template.fallback) this.fallback = true;
          const matrices = list.map((p) => {
            const m = new T.Matrix4().compose(
              new T.Vector3(p.x, p.y ?? roomContainsFloorY(this.room), p.z),
              new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), p.yaw ?? 0),
              new T.Vector3(p.scale ?? 1, p.scale ?? 1, p.scale ?? 1),
            );
            return m;
          });
          const group = this.system.manager.createInstances(template, matrices, { name: `interior:${assetId}` });
          this.propsGroup.add(group);
        }
        this.loaded = true;
      } catch (error) {
        this.system.errors.push(error?.message ?? String(error));
      } finally {
        this.loading = null;
        this.assignLayers();
      }
    })();
    return this.loading;
  }

  unloadProps() {
    for (const template of this.templates) this.system.manager.release(template);
    this.templates.length = 0;
    this.loadedLods.length = 0;
    this.propsGroup.traverse((o) => o.isInstancedMesh && o.dispose?.());
    this.propsGroup.clear();
    this.loaded = false;
    this.fallback = false;
  }

  syncSeatColliders(seated) {
    const handles = this.system.world?.interiorPhysics?.get(this.room.id);
    if (!handles) return;
    for (const seat of this.room.seats) {
      const handle = handles.get(seat.collider);
      if (handle) handle.enabled = !(seated && seated.roomId === this.room.id && seated.seatId === seat.id);
    }
  }

  update(dt, { active, camera, player, night, door }) {
    const eye = camera?.position ?? player ?? null;
    const playerPos = player ?? eye;
    this.inside = Boolean(playerPos && roomContains(this.room, playerPos));
    const distance = roomDistance(this.room, eye);
    this.away = distance > this.room.unloadDistance && !this.inside;
    this.visible = Boolean(active) && (this.inside || distance <= this.room.cullDistance);
    const warm = Boolean(active) && (this.inside || distance <= this.room.warmDistance);
    if (warm && !this.loaded && !this.loading) void this.ensureProps();
    if (this.away && this.loaded) this.unloadProps();
    this.propsGroup.visible = this.visible && this.loaded;
    this.lightsGroup.visible = this.visible;
    for (const light of this.lights) {
      const base = light.userData.baseIntensity ?? 8;
      light.intensity = base * (0.78 + 0.5 * Math.min(1, Math.max(0, night)));
    }
    this.doorPivot.visible = Boolean(active);
    const angle = Math.PI * 0.52 * (door?.progress ?? 0);
    this.doorPivot.rotation.y = this.room.origin.yaw + angle;
    const handle = this.system.world?.interiorPhysics?.get(this.room.id)?.get("door");
    if (handle) handle.enabled = !(door?.passable === true);
    this.syncSeatColliders(this.system.seated);
    this.distance = distance;
    this.pendingDt = dt;
  }
}

const roomContainsFloorY = (room) => room.floorY;

export class InteriorSystem {
  constructor({
    scene,
    world = null,
    touch = false,
    tier = "medium",
    manifestUrl = FOUNDRY.manifestUrl,
    fetchImpl = typeof fetch === "function" ? fetch.bind(globalThis) : null,
    imageLoader = browserImageLoader,
    origin = globalThis.location?.href ?? "http://localhost/",
    rooms = INTERIOR_ROOMS,
  } = {}) {
    this.scene = scene;
    this.world = world;
    this.touch = touch;
    this.tier = tier;
    this.rooms = Array.isArray(rooms) ? rooms : Object.values(rooms);
    this.state = new InteriorState(this.rooms);
    this.group = new T.Group();
    this.group.name = "interiors";
    if (scene) scene.add(this.group);
    this.layer = null;
    this.seated = null;
    this.errors = [];
    this.manager = new AssetManager({
      manifestUrl,
      fetchImpl,
      imageLoader,
      origin,
      budgets: assetBudget(tier, { touch }),
      fallbackFor: (assetId, lod, spec) => proceduralFallbackTemplate(assetId, lod, FOUNDRY_ASSETS[assetId] ?? spec),
    });
    this.views = new Map();
    for (const room of this.rooms) this.views.set(room.id, new RoomView(this, room));
  }

  setLayer(layer) {
    this.layer = Number.isInteger(layer) ? layer : null;
    if (this.layer === null) return;
    this.group.traverse((o) => o.layers.set(this.layer));
    for (const view of this.views.values()) view.assignLayers();
  }

  setQuality(tier, { touch = this.touch } = {}) {
    const key = `${tier}|${touch}`;
    if (this.qualityKey === key) return;
    this.qualityKey = key;
    this.tier = tier;
    this.touch = touch;
    const budget = assetBudget(tier, { touch });
    this.manager.setBudget({ maxGpuMB: budget.maxGpuMB, maxTriangles: budget.maxTriangles });
  }

  update(dt, { positions = [], camera = null, player = null, night = 0, active = true } = {}) {
    const changed = this.state.update(dt, active ? positions : []);
    this.manager.setNight(night);
    for (const room of this.rooms) {
      const view = this.views.get(room.id);
      view.update(dt, { active, camera, player, night, door: this.state.door(room.id) });
    }
    const room = player ? roomAt(player, this.rooms) : null;
    return {
      changed,
      room,
      inside: Boolean(room),
      acoustic: room ? acousticForRoom(room, player) : { inside: false, roomId: null, label: "outside" },
    };
  }

  whenAssetsReady() {
    return Promise.all([...this.views.values()].map((v) => v.loading).filter(Boolean));
  }

  roomAt(point) {
    return roomAt(point, this.rooms);
  }

  isInside(point) {
    return Boolean(this.roomAt(point));
  }

  door(roomId) {
    return this.state.door(roomId);
  }

  pressDoor(roomId, seconds = 2.6) {
    return this.state.pressDoor(roomId, seconds);
  }

  interactionAt(point, { seated = this.seated } = {}) {
    return interiorInteraction(point, {
      rooms: this.rooms,
      doorFor: (id) => this.state.door(id),
      seated,
    });
  }

  agentTarget(point) {
    return agentInteriorTarget(point, this.rooms, { doorFor: (id) => this.state.door(id), seated: this.seated });
  }

  setSeated(seated) {
    this.seated = seated ? { ...seated } : null;
    for (const view of this.views.values()) view.syncSeatColliders(this.seated);
    return this.seated;
  }

  seatPose(roomId, seatId) {
    return seatPose(roomId, seatId);
  }

  recover(saved) {
    if (!this.world?.physics) return null;
    return recoverInteriorSpawn(this.world.physics, saved, this.rooms);
  }

  statusText(roomId, date = new Date()) {
    const room = this.rooms.find((r) => r.id === roomId);
    return room ? roomHoursStatus(room, date) : null;
  }

  agentLandmarks() {
    return interiorAgentLandmarks(this.rooms);
  }

  routePath(physics, from, to, options, baseFindPath) {
    if (!physics || !from || !to || !baseFindPath) return null;
    return planInteriorPath(physics, from, to, this.rooms, baseFindPath, options ?? {});
  }

  get lamps() {
    const out = [];
    if (!this.scene) return out;
    for (const [roomId, view] of this.views) {
      if (!view.visible && !view.inside) continue;
      const room = this.rooms.find((r) => r.id === roomId);
      for (const l of room.lights) {
        const p = localToWorld(room, { x: l.x, z: l.z });
        out.push({ x: p.x, y: room.origin.y + l.y, z: p.z, power: 1.05, color: new T.Color(l.color) });
      }
    }
    return out;
  }

  diagnostics() {
    const assets = this.manager.snapshot();
    return {
      layer: this.layer,
      seated: this.seated,
      rooms: [...this.views.values()].map((view) => ({
        id: view.room.id,
        loaded: view.loaded,
        loading: Boolean(view.loading),
        visible: view.visible,
        inside: view.inside,
        culled: !view.visible,
        distance: view.distance ?? null,
        lods: [...view.loadedLods],
        fallback: view.fallback,
        props: view.propsGroup.children.length,
        lights: view.lights.length,
        door: this.state.door(view.room.id),
      })),
      assets: {
        loadedCount: assets.loadedCount,
        fallbacks: assets.fallbacks,
        gpuMB: assets.gpuMB,
        errors: assets.errors.slice(-8),
      },
      errors: [...this.errors],
    };
  }

  dispose() {
    for (const view of this.views.values()) {
      view.unloadProps();
      view.door.materials.forEach((m) => m.dispose?.());
      view.lights.forEach((l) => l.dispose?.());
    }
    this.manager.dispose();
    if (this.group.parent) this.group.parent.remove(this.group);
  }
}

export function createInteriorSystem(options) {
  return new InteriorSystem(options);
}
