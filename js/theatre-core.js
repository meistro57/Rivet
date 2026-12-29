// filename: js/theatre-core.js
// The Mechanical Theatre (issue #68): where the auditorium stands, its walkable
// room definition, the five Choir performers, lighting cues, quality budgets
// and spatial audio rules. No graphics or DOM here, so Node tests, the
// renderer view, the director panel and future adapters share one description.

export const THEATRE = Object.freeze({
  id: "mechanical-theatre",
  name: "The Mechanical Theatre",
  feature: "THEATRE",
  kind: "theatre",
  color: "#b68a35",
  origin: Object.freeze({ x: 73, y: 0, z: -27.5, yaw: 0 }),
  halfWidth: 8.5,
  roomDepth: 25,
  ceiling: 8.2,
  wallHeight: 9.2,
  stageY: 1.05,
  stageFrontZ: -15.2,
  stageBackZ: -24.8,
  door: Object.freeze({ x: 0, width: 2.4, height: 3.3 }),
  entrance: Object.freeze({ x: 73, y: 0, z: -24.7 }),
  approach: Object.freeze({ x: 0, z: 1.7 }),
  promptRadius: 4,
  arrivalRadius: 3.6,
  cullDistance: 58,
  warmDistance: 26,
  unloadDistance: 74,
});

export const THEATRE_CAST = Object.freeze([
  Object.freeze({
    id: "bram",
    name: "Bram",
    role: "Bellows Baritone",
    color: 0xb5673a,
    accent: 0xe0a52e,
    height: 1.82,
    stage: Object.freeze({ x: -5.2, z: -21.0 }),
  }),
  Object.freeze({
    id: "lyra",
    name: "Lyra",
    role: "Clockwork Soprano",
    color: 0xc9a24a,
    accent: 0x2f6f5c,
    height: 1.58,
    stage: Object.freeze({ x: -2.6, z: -20.3 }),
  }),
  Object.freeze({
    id: "cog",
    name: "Cog",
    role: "Gearbox Alto",
    color: 0x5f7480,
    accent: 0xd9c8a4,
    height: 1.66,
    stage: Object.freeze({ x: 0, z: -20.0 }),
  }),
  Object.freeze({
    id: "ember",
    name: "Ember",
    role: "Boiler Tenor",
    color: 0xa8523c,
    accent: 0xffb347,
    height: 1.74,
    stage: Object.freeze({ x: 2.6, z: -20.3 }),
  }),
  Object.freeze({
    id: "fable",
    name: "Fable",
    role: "Music-box Descant",
    color: 0x4f8f9a,
    accent: 0xe6c977,
    height: 1.5,
    stage: Object.freeze({ x: 5.2, z: -21.0 }),
  }),
]);
export const THEATRE_CAST_IDS = Object.freeze(THEATRE_CAST.map((c) => c.id));

export const THEATRE_EXPRESSIONS = Object.freeze([
  "neutral",
  "speaking",
  "pleased",
  "curious",
  "concerned",
  "surprised",
  "bowing",
  "listening",
]);

export const THEATRE_CUES = Object.freeze({
  house: Object.freeze({ id: "house", label: "House lights", color: 0xffd6a0, stage: 0.85, key: 1.0, rim: 0.35, spots: 0, gear: 0.35 }),
  warm: Object.freeze({ id: "warm", label: "Warm footlights", color: 0xffb35c, stage: 1.0, key: 1.15, rim: 0.5, spots: 0, gear: 0.55 }),
  amber: Object.freeze({ id: "amber", label: "Amber spot", color: 0xff9b3d, stage: 1.05, key: 1.25, rim: 0.55, spots: 1, gear: 0.7 }),
  crimson: Object.freeze({ id: "crimson", label: "Crimson velvet", color: 0xe2523a, stage: 0.95, key: 1.05, rim: 0.65, spots: 1, gear: 0.8 }),
  teal: Object.freeze({ id: "teal", label: "Teal enamel", color: 0x3fb59a, stage: 0.9, key: 1.0, rim: 0.6, spots: 1, gear: 0.65 }),
  spotlight: Object.freeze({ id: "spotlight", label: "Solo spotlight", color: 0xfff0c2, stage: 1.2, key: 1.45, rim: 0.4, spots: 2, gear: 0.8 }),
  blackout: Object.freeze({ id: "blackout", label: "Blackout", color: 0x1b232b, stage: 0.15, key: 0.15, rim: 0.05, spots: 0, gear: 0.15 }),
});
export const THEATRE_CUE_IDS = Object.freeze(Object.keys(THEATRE_CUES));
export const DEFAULT_CUE = "house";

// Manual curtain movement and light level are local director controls, not
// adapter events or permissions. null means the curtain follows show status.
export const CURTAIN_SPEED = Object.freeze({ min: 0.5, max: 2, initial: 1 });
export function theatreCurtainTarget(status, override = null) {
  return typeof override === "number" && Number.isFinite(override)
    ? clamp(override, 0, 1) : (status === "playing" || status === "paused" ? 1 : 0);
}

export function theatreCurtainStep(current, target, dt, speed = 1, calm = false) {
  const from = clamp(Number.isFinite(current) ? current : 0, 0, 1);
  const to = clamp(Number.isFinite(target) ? target : 0, 0, 1);
  if (calm || Math.abs(to - from) < 0.004) return to;
  const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
  const rate = clamp(Number.isFinite(speed) ? speed : 1, CURTAIN_SPEED.min, CURTAIN_SPEED.max);
  // Ease out, but retain a minimum motor speed so the panels actually meet.
  const move = Math.min(Math.abs(to - from), step * rate * Math.max(0.22, Math.abs(to - from) * 2.6));
  return from + Math.sign(to - from) * move;
}

export const THEATRE_AUDIO = Object.freeze({
  nearMetres: 10,
  farMetres: 70,
  insideGain: 1,
  outsideGain: 0.42,
  smoothSeconds: 0.2,
});

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Quality tiers for the theatre view; touch devices scale down. */
export function theatreBudget(tier = "medium", { touch = false } = {}) {
  const base = {
    low: { gearTeeth: 8, gearSegments: 10, lights: 1, spots: 0, curtainFolds: 4, performerDetails: false, particles: 0, shadows: false },
    medium: { gearTeeth: 10, gearSegments: 14, lights: 2, spots: 1, curtainFolds: 6, performerDetails: true, particles: 14, shadows: false },
    high: { gearTeeth: 12, gearSegments: 20, lights: 3, spots: 2, curtainFolds: 8, performerDetails: true, particles: 28, shadows: true },
  }[tier] ?? { gearTeeth: 10, gearSegments: 14, lights: 2, spots: 1, curtainFolds: 6, performerDetails: true, particles: 14, shadows: false };
  const scale = touch ? 0.7 : 1;
  return Object.freeze({
    tier: Object.prototype.hasOwnProperty.call({ low: 1, medium: 1, high: 1 }, tier) ? tier : "medium",
    gearTeeth: Math.max(6, Math.round(base.gearTeeth * scale)),
    gearSegments: Math.max(8, Math.round(base.gearSegments * scale)),
    lights: touch ? Math.max(1, base.lights - 1) : base.lights,
    spots: touch ? 0 : base.spots,
    curtainFolds: Math.max(3, Math.round(base.curtainFolds * scale)),
    performerDetails: base.performerDetails && !touch,
    particles: Math.round(base.particles * scale),
    shadows: base.shadows && !touch,
  });
}

// ---------- Local coordinates ----------

function localToWorld(room, local) {
  const { x: ox, y: oy, z: oz, yaw } = room.origin;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    x: ox + local.x * c + local.z * s,
    y: oy + (local.y ?? 0),
    z: oz - local.x * s + local.z * c,
  };
}

function worldToLocal(room, point) {
  const { x: ox, z: oz, yaw } = room.origin;
  const dx = point.x - ox;
  const dz = point.z - oz;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: c * dx - s * dz, y: (point.y ?? room.origin.y) - room.origin.y, z: s * dx + c * dz };
}

export function theatreLocal(point) {
  return worldToLocal(THEATRE_INTERIOR, point);
}

export function theatreLocalToWorld(local) {
  return localToWorld(THEATRE_INTERIOR, local);
}

export function theatreContains(point) {
  if (!point) return false;
  const l = theatreLocal(point);
  const b = THEATRE_INTERIOR.interiorBounds;
  return l.x >= b.x0 && l.x <= b.x1 && l.z >= b.z0 && l.z <= b.z1 && l.y >= THEATRE_INTERIOR.floorY - 0.6 && l.y <= THEATRE_INTERIOR.ceilingY + 0.2;
}

export function theatreDistance(point) {
  if (!point) return Infinity;
  const center = theatreLocalToWorld(THEATRE_INTERIOR.centerLocal);
  return Math.hypot((point.x ?? 0) - center.x, (point.z ?? 0) - center.z);
}

const box = (id, x0, x1, y0, y1, z0, z1, extra = {}) => Object.freeze({
  id,
  x0: Math.min(x0, x1), x1: Math.max(x0, x1),
  y0: Math.min(y0, y1), y1: Math.max(y0, y1),
  z0: Math.min(z0, z1), z1: Math.max(z0, z1),
  ...extra,
});

// ---------- Seating ----------

/** Two rows of four velvet seats, each with a clear stand spot behind it. */
function buildSeats() {
  const rows = [
    { id: "front", label: "front row", z: -11.8, standZ: -10.35 },
    { id: "middle", label: "middle row", z: -7.8, standZ: -6.35 },
  ];
  const columns = [
    { id: "left-aisle", label: "left aisle", x: -4.4 },
    { id: "left-centre", label: "left centre", x: -1.5 },
    { id: "right-centre", label: "right centre", x: 1.5 },
    { id: "right-aisle", label: "right aisle", x: 4.4 },
  ];
  const seats = [];
  for (const row of rows) {
    for (const col of columns) {
      seats.push(Object.freeze({
        id: `${row.id}-${col.id}`,
        collider: `seat-${row.id}-${col.id}`,
        label: `${row.label}, ${col.label}`,
        seat: Object.freeze({ x: col.x, z: row.z }),
        stand: Object.freeze({ x: col.x, z: row.standZ }),
        yaw: Math.PI,
        standYaw: Math.PI,
      }));
    }
  }
  return Object.freeze(seats);
}

export const THEATRE_SEATS = buildSeats();

// ---------- Walkable room definition (reuses js/interior-core.js) ----------

const HALF = THEATRE.halfWidth;
const INNER = HALF - 0.6;
const DEPTH = THEATRE.roomDepth;
const CEILING = THEATRE.ceiling;
const WALL = THEATRE.wallHeight;
const DOOR_HALF = THEATRE.door.width / 2;
const DOOR_TOP = THEATRE.door.height;

export const THEATRE_INTERIOR = Object.freeze({
  id: THEATRE.id,
  attractionId: THEATRE.id,
  name: THEATRE.name,
  feature: THEATRE.feature,
  kind: THEATRE.kind,
  origin: THEATRE.origin,
  floorY: 0.02,
  ceilingY: CEILING,
  halfWidth: HALF,
  roomDepth: DEPTH,
  interiorBounds: Object.freeze({ x0: -INNER, x1: INNER, z0: -(DEPTH - 0.15), z1: -0.25 }),
  walkBounds: Object.freeze({ x0: -(INNER - 0.5), x1: INNER - 0.5, z0: -(DEPTH - 0.5), z1: -0.55 }),
  centerLocal: Object.freeze({ x: 0, z: -12.4 }),
  exteriorSpawn: Object.freeze({ x: 0, z: 2.8, yaw: Math.PI }),
  interiorSpawn: Object.freeze({ x: 0, z: -2.2, yaw: Math.PI }),
  approach: THEATRE.approach,
  insideNode: Object.freeze({ x: 0, z: -1.6 }),
  cullDistance: THEATRE.cullDistance,
  warmDistance: THEATRE.warmDistance,
  unloadDistance: THEATRE.unloadDistance,
  hours: Object.freeze({ openMinute: 10 * 60, closeMinute: 23 * 60, label: "Lobby open daily 10:00-23:00" }),
  door: Object.freeze({
    x: 0,
    x0: -DOOR_HALF,
    x1: DOOR_HALF,
    hingeX: -DOOR_HALF,
    width: THEATRE.door.width,
    height: DOOR_TOP,
    style: "theatre",
    noun: "theatre",
    openRadius: 2.7,
    interactRadius: 3.7,
    insideInteractRadius: 2.0,
    closeDelay: 1.1,
    openSeconds: 0.55,
    closeSeconds: 0.7,
    collider: box("door", -DOOR_HALF, DOOR_HALF, 0.02, DOOR_TOP + 0.02, -0.08, 0.08, { dynamic: "door" }),
  }),
  lights: Object.freeze([
    Object.freeze({ x: 0, y: 6.5, z: -7.0, color: 0xffc78a, intensity: 12, distance: 17 }),
    Object.freeze({ x: -5.2, y: 5.6, z: -4.6, color: 0xffb872, intensity: 8, distance: 11 }),
    Object.freeze({ x: 5.2, y: 5.6, z: -4.6, color: 0xffb872, intensity: 8, distance: 11 }),
    Object.freeze({ x: 0, y: 4.4, z: -18.2, color: 0xffb066, intensity: 9, distance: 12 }),
  ]),
  colliders: Object.freeze([
    // Outer shell, in theatre-local metres.
    box("front-left", -HALF, -DOOR_HALF, 0, WALL, -0.3, 0.06),
    box("front-right", DOOR_HALF, HALF, 0, WALL, -0.3, 0.06),
    box("front-lintel", -DOOR_HALF, DOOR_HALF, DOOR_TOP, WALL, -0.3, 0.06),
    box("side-left", -HALF, -INNER, 0, WALL, -DEPTH - 0.4, 0),
    box("side-right", INNER, HALF, 0, WALL, -DEPTH - 0.4, 0),
    box("back", -HALF, HALF, 0, WALL, -DEPTH - 0.6, -DEPTH),
    box("ceiling", -HALF, HALF, CEILING, WALL + 0.2, -DEPTH - 0.4, 0, { ceiling: true }),
    box("floor", -HALF, HALF, -0.2, 0.02, -DEPTH - 0.4, 0),
    // Raised stage island: look and listen from the auditorium, not walk on it.
    box("stage", -INNER, INNER, 0, THEATRE.stageY + 0.2, THEATRE.stageBackZ, THEATRE.stageFrontZ),
    // Stage manager's desk against the right wall by the entrance.
    box("stage-manager-desk", 5.55, INNER, 0, 1.25, -3.45, -2.5),
    // Foundry lanterns on the stage corners.
    box("stage-lantern-l1", -6.62, -6.18, THEATRE.stageY, THEATRE.stageY + 2.5, -16.52, -16.08),
    box("stage-lantern-l2", 6.18, 6.62, THEATRE.stageY, THEATRE.stageY + 2.5, -16.52, -16.08),
    box("stage-lantern-r1", -6.62, -6.18, THEATRE.stageY, THEATRE.stageY + 2.5, -23.42, -22.98),
    box("stage-lantern-r2", 6.18, 6.62, THEATRE.stageY, THEATRE.stageY + 2.5, -23.42, -22.98),
    ...THEATRE_SEATS.map((seat) => box(seat.collider, seat.seat.x - 0.42, seat.seat.x + 0.42, 0, 0.95, seat.seat.z - 0.38, seat.seat.z + 0.38, { dynamic: "seat", seat: seat.id })),
  ]),
  seats: THEATRE_SEATS,
  anchors: Object.freeze([
    Object.freeze({
      id: "stage-managers-desk",
      kind: "director",
      x: 4.85,
      z: -2.95,
      radius: 1.25,
      label: "work the stage manager's desk",
      action: "director",
    }),
  ]),
  foundry: Object.freeze([
    ...THEATRE_SEATS.map((seat) => Object.freeze({ assetId: "theatre_seat", x: seat.seat.x, z: seat.seat.z, yaw: Math.PI, scale: 1 })),
    Object.freeze({ assetId: "foundry_lantern", x: -6.4, z: -16.3, y: THEATRE.stageY, yaw: 0, scale: 0.85 }),
    Object.freeze({ assetId: "foundry_lantern", x: 6.4, z: -16.3, y: THEATRE.stageY, yaw: 0, scale: 0.85 }),
    Object.freeze({ assetId: "foundry_lantern", x: -6.4, z: -23.2, y: THEATRE.stageY, yaw: 0, scale: 0.85 }),
    Object.freeze({ assetId: "foundry_lantern", x: 6.4, z: -23.2, y: THEATRE.stageY, yaw: 0, scale: 0.85 }),
  ]),
  agentLandmarks: Object.freeze([
    Object.freeze({ id: "mechanical-theatre-front-row", name: "Mechanical Theatre front row", kind: "seat", x: -1.5, z: -10.35 }),
    Object.freeze({ id: "mechanical-theatre-stage-view", name: "Mechanical Theatre stage view", kind: "view", x: 0, z: -14.2 }),
  ]),
});

// ---------- Audio ----------

function distanceGain(distance) {
  if (!Number.isFinite(distance)) return 0;
  const near = THEATRE_AUDIO.nearMetres;
  const far = THEATRE_AUDIO.farMetres;
  if (distance <= near) return 1;
  if (distance >= far) return 0;
  const t = (distance - near) / (far - near);
  return 0.5 * (1 + Math.cos(Math.PI * t));
}

/**
 * Theatre ambience levels for the WebAudio mixer. Inside the auditorium the
 * mechanical hum and music are full; outside they fade with distance through
 * the frontage. Nothing plays until the shared audio context exists and Sound
 * Off / mixer sliders allow it.
 */
export function theatreAudioLevels(position, { inside = false, playing = false, cue = DEFAULT_CUE, muted = false } = {}) {
  if (muted) return { ambience: 0, machinery: 0, music: 0, inside: Boolean(inside), distance: theatreDistance(position) };
  const c = THEATRE_CUES[cue] ?? THEATRE_CUES[DEFAULT_CUE];
  const distance = theatreDistance(position);
  const gain = inside ? THEATRE_AUDIO.insideGain : distanceGain(distance) * THEATRE_AUDIO.outsideGain;
  const level = clamp(gain, 0, 1);
  const gear = clamp(c.gear, 0, 1);
  return {
    ambience: level * (0.18 + 0.12 * gear),
    machinery: level * (0.12 + 0.32 * gear),
    music: level * (playing ? 0.32 + 0.34 * clamp(c.stage / 1.2, 0, 1) : 0.07),
    inside: Boolean(inside),
    distance,
  };
}

/** Caption text with the mock label, so no one mistakes a scripted show for live AI. */
export function theatreCaptionLine(snapshot) {
  if (!snapshot) return null;
  const tag = snapshot.mock === false ? snapshot.adapter?.label ?? "LIVE THEATRE" : "MOCK CHATBRIDGE";
  if (!snapshot.caption) {
    const running = snapshot.status === "playing" || snapshot.status === "paused";
    const open = theatreCurtainTarget(snapshot.status, snapshot.curtainOverride);
    return { tag, speaker: "", text: running ? "The mock Choir is between lines." :
      (open > 0 ? "Stage ready. Work the stage manager’s desk to start the mock show." : "The curtain is down. Work the stage manager's desk to start the mock show.") };
  }
  const cast = THEATRE_CAST.find((c) => c.id === snapshot.caption.speakerId);
  return { tag, speaker: cast?.name ?? snapshot.caption.speaker ?? "Choir", text: snapshot.caption.text };
}
