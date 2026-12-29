// filename: js/arcade-core.js
// Meistro's Circus Arcade (issue #62): walkable retro-futuristic room layout,
// configurable game catalog & strict HTTPS allowlist validator, versioned
// future Project963 catalog contract, meetup lobby & friendly challenge rules,
// mobile quality budgets and positional electronic audio math. DOM-free so
// World, ArcadeView, ArcadePanel, AI residents and Node tests share one source.

export const ARCADE_CATALOG_VERSION = "rivet-arcade-catalog/1";
export const MAX_CATALOG_ENTRIES = 48;
export const MAX_URL_LENGTH = 512;

export const ARCADE = Object.freeze({
  id: "circus-arcade",
  name: "Meistro's Circus Arcade",
  feature: "ARCADE",
  kind: "arcade",
  color: "#c83e8c",
  // Directly across the East Bridge boulevard from The Mechanical Theatre (73, -27.5).
  origin: Object.freeze({ x: 73, y: 0, z: 27.5, yaw: Math.PI }),
  halfWidth: 8.5,
  roomDepth: 22,
  ceiling: 6.8,
  wallHeight: 7.8,
  door: Object.freeze({ x: 0, width: 2.6, height: 3.2 }),
  entrance: Object.freeze({ x: 73, y: 0, z: 24.7 }),
  approach: Object.freeze({ x: 0, z: 1.7 }),
  promptRadius: 3.8,
  arrivalRadius: 3.6,
  cullDistance: 56,
  warmDistance: 26,
  unloadDistance: 72,
});

export const ARCADE_AUDIO = Object.freeze({
  nearMetres: 8,
  farMetres: 52,
  insideGain: 1,
  outsideGain: 0.35,
  smoothSeconds: 0.22,
});

export const ARCADE_STATIONS = Object.freeze([
  Object.freeze({ id: "all", label: "All Games", short: "All" }),
  Object.freeze({ id: "starlight", label: "Starlight Row", short: "Starlight" }),
  Object.freeze({ id: "coop", label: "Neon Co-op", short: "Co-op" }),
  Object.freeze({ id: "pinball", label: "Pinball Alley", short: "Pinball" }),
  Object.freeze({ id: "project963", label: "963 Deck", short: "963 Deck" }),
]);
export const ARCADE_STATION_IDS = Object.freeze(ARCADE_STATIONS.map((s) => s.id));

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Quality tiers for the arcade view; touch devices scale down cleanly. */
export function arcadeBudget(tier = "medium", { touch = false } = {}) {
  const table = {
    low: { lights: 2, animatedScreens: 4, screenFps: 3, marqueeBulbs: 8, pinballGlows: 4, particles: 0, shadows: false },
    medium: { lights: 3, animatedScreens: 8, screenFps: 6, marqueeBulbs: 14, pinballGlows: 8, particles: 18, shadows: false },
    high: { lights: 4, animatedScreens: 8, screenFps: 10, marqueeBulbs: 20, pinballGlows: 12, particles: 36, shadows: true },
  };
  const valid = Object.prototype.hasOwnProperty.call(table, tier);
  const base = valid ? table[tier] : table.medium;
  const scale = touch ? 0.65 : 1;
  return Object.freeze({
    tier: valid ? tier : "medium",
    lights: touch ? Math.max(2, base.lights - 1) : base.lights,
    animatedScreens: touch ? Math.min(4, base.animatedScreens) : base.animatedScreens,
    screenFps: Math.max(2, Math.round(base.screenFps * (touch ? 0.6 : 1))),
    marqueeBulbs: Math.max(6, Math.round(base.marqueeBulbs * scale)),
    pinballGlows: Math.max(4, Math.round(base.pinballGlows * scale)),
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

export function arcadeLocal(point) {
  return worldToLocal(ARCADE_INTERIOR, point);
}

export function arcadeLocalToWorld(local) {
  return localToWorld(ARCADE_INTERIOR, local);
}

export function arcadeContains(point) {
  if (!point) return false;
  const l = arcadeLocal(point);
  const b = ARCADE_INTERIOR.interiorBounds;
  return l.x >= b.x0 && l.x <= b.x1 && l.z >= b.z0 && l.z <= b.z1 && l.y >= ARCADE_INTERIOR.floorY - 0.6 && l.y <= ARCADE_INTERIOR.ceilingY + 0.2;
}

export function arcadeDistance(point) {
  if (!point) return Infinity;
  const center = arcadeLocalToWorld(ARCADE_INTERIOR.centerLocal);
  return Math.hypot((point.x ?? 0) - center.x, (point.z ?? 0) - center.z);
}

const box = (id, x0, x1, y0, y1, z0, z1, extra = {}) => Object.freeze({
  id,
  x0: Math.min(x0, x1), x1: Math.max(x0, x1),
  y0: Math.min(y0, y1), y1: Math.max(y0, y1),
  z0: Math.min(z0, z1), z1: Math.max(z0, z1),
  ...extra,
});

// ---------- Cabinet, Pinball & Lounge Layout ----------

export const ARCADE_CABINETS = Object.freeze([
  // West wall: Starlight Classics & Speedrun bank (facing +x toward center).
  Object.freeze({ id: "cab-starlight-1", x: -6.75, z: -5.6, yaw: Math.PI / 2, station: "starlight", label: "Starlight Row", accent: 0x38e8ff, theme: "grid" }),
  Object.freeze({ id: "cab-starlight-2", x: -6.75, z: -8.2, yaw: Math.PI / 2, station: "starlight", label: "Starlight Row", accent: 0xff5cb8, theme: "rally" }),
  Object.freeze({ id: "cab-starlight-3", x: -6.75, z: -10.8, yaw: Math.PI / 2, station: "starlight", label: "Starlight Row", accent: 0xffc766, theme: "orbit" }),
  Object.freeze({ id: "cab-starlight-4", x: -6.75, z: -13.4, yaw: Math.PI / 2, station: "starlight", label: "Starlight Row", accent: 0x38f2b2, theme: "pulse" }),
  // East wall: Neon Co-op & Future Project963 Deck (facing -x toward center).
  Object.freeze({ id: "cab-coop-1", x: 6.75, z: -5.6, yaw: -Math.PI / 2, station: "coop", label: "Neon Co-op", accent: 0x38f2b2, theme: "rhythm" }),
  Object.freeze({ id: "cab-coop-2", x: 6.75, z: -8.2, yaw: -Math.PI / 2, station: "coop", label: "Neon Co-op", accent: 0xff5cb8, theme: "versus" }),
  Object.freeze({ id: "cab-963-1", x: 6.75, z: -10.8, yaw: -Math.PI / 2, station: "project963", label: "963 Deck", accent: 0xffc766, theme: "deck" }),
  Object.freeze({ id: "cab-963-2", x: 6.75, z: -13.4, yaw: -Math.PI / 2, station: "project963", label: "963 Deck", accent: 0x38e8ff, theme: "deck" }),
]);

export const ARCADE_PINBALLS = Object.freeze([
  Object.freeze({ id: "pinball-1", x: -4.65, z: -19.6, yaw: 0, label: "Starlight Pinball", accent: 0x38e8ff }),
  Object.freeze({ id: "pinball-2", x: -1.55, z: -19.6, yaw: 0, label: "Circus Comet Pinball", accent: 0xff5cb8 }),
  Object.freeze({ id: "pinball-3", x: 1.55, z: -19.6, yaw: 0, label: "Rivet Bumper Pinball", accent: 0xffc766 }),
  Object.freeze({ id: "pinball-4", x: 4.65, z: -19.6, yaw: 0, label: "Neon Ring Pinball", accent: 0x38f2b2 }),
]);

export const ARCADE_SEATS = Object.freeze([
  Object.freeze({
    id: "lounge-north",
    collider: "stool-lounge-north",
    label: "north lounge stool",
    seat: Object.freeze({ x: 0, z: -7.9 }),
    stand: Object.freeze({ x: 0, z: -6.95 }),
    yaw: Math.PI,
    standYaw: Math.PI,
  }),
  Object.freeze({
    id: "lounge-south",
    collider: "stool-lounge-south",
    label: "south lounge stool",
    seat: Object.freeze({ x: 0, z: -11.3 }),
    stand: Object.freeze({ x: 0, z: -12.25 }),
    yaw: 0,
    standYaw: 0,
  }),
  Object.freeze({
    id: "lounge-west",
    collider: "stool-lounge-west",
    label: "west lounge stool",
    seat: Object.freeze({ x: -1.7, z: -9.6 }),
    stand: Object.freeze({ x: -2.65, z: -9.6 }),
    yaw: Math.PI / 2,
    standYaw: Math.PI / 2,
  }),
  Object.freeze({
    id: "lounge-east",
    collider: "stool-lounge-east",
    label: "east lounge stool",
    seat: Object.freeze({ x: 1.7, z: -9.6 }),
    stand: Object.freeze({ x: 2.65, z: -9.6 }),
    yaw: -Math.PI / 2,
    standYaw: -Math.PI / 2,
  }),
]);

export const ARCADE_FLOOR_ZONES = Object.freeze([
  Object.freeze({ id: "starlight", name: "Starlight Row", x: -5.4, z: -9.5, radius: 3.4 }),
  Object.freeze({ id: "coop", name: "Neon Co-op & 963 Deck", x: 5.4, z: -9.5, radius: 3.4 }),
  Object.freeze({ id: "pinball", name: "Pinball Alley", x: 0, z: -17.6, radius: 5.2 }),
  Object.freeze({ id: "lounge", name: "Meetup Lounge", x: 0, z: -9.6, radius: 3.1 }),
]);

// ---------- Walkable room definition (reuses js/interior-core.js) ----------

const HALF = ARCADE.halfWidth;
const INNER = HALF - 0.6;
const DEPTH = ARCADE.roomDepth;
const CEILING = ARCADE.ceiling;
const WALL = ARCADE.wallHeight;
const DOOR_HALF = ARCADE.door.width / 2;
const DOOR_TOP = ARCADE.door.height;

export const ARCADE_INTERIOR = Object.freeze({
  id: ARCADE.id,
  attractionId: ARCADE.id,
  name: ARCADE.name,
  feature: ARCADE.feature,
  kind: ARCADE.kind,
  origin: ARCADE.origin,
  floorY: 0.02,
  ceilingY: CEILING,
  halfWidth: HALF,
  roomDepth: DEPTH,
  interiorBounds: Object.freeze({ x0: -INNER, x1: INNER, z0: -(DEPTH - 0.15), z1: -0.25 }),
  walkBounds: Object.freeze({ x0: -(INNER - 0.5), x1: INNER - 0.5, z0: -(DEPTH - 0.65), z1: -0.55 }),
  centerLocal: Object.freeze({ x: 0, z: -11.0 }),
  exteriorSpawn: Object.freeze({ x: 0, z: 2.8, yaw: Math.PI }),
  interiorSpawn: Object.freeze({ x: 0, z: -3.4, yaw: Math.PI }),
  approach: ARCADE.approach,
  insideNode: Object.freeze({ x: 0, z: -1.6 }),
  cullDistance: ARCADE.cullDistance,
  warmDistance: ARCADE.warmDistance,
  unloadDistance: ARCADE.unloadDistance,
  hours: Object.freeze({ openMinute: 0, closeMinute: 24 * 60, label: "Open 24 hours · Circus Neon Lounge" }),
  door: Object.freeze({
    x: 0,
    x0: -DOOR_HALF,
    x1: DOOR_HALF,
    hingeX: -DOOR_HALF,
    width: ARCADE.door.width,
    height: DOOR_TOP,
    style: "arcade",
    noun: "arcade",
    openRadius: 2.7,
    interactRadius: 3.7,
    insideInteractRadius: 2.0,
    closeDelay: 1.0,
    openSeconds: 0.45,
    closeSeconds: 0.6,
    collider: box("door", -DOOR_HALF, DOOR_HALF, 0.02, DOOR_TOP + 0.02, -0.08, 0.08, { dynamic: "door" }),
  }),
  lights: Object.freeze([
    Object.freeze({ x: 0, y: 5.5, z: -9.6, color: 0x62d9ff, intensity: 11, distance: 16 }),
    Object.freeze({ x: -5.2, y: 4.5, z: -9.5, color: 0xff62b6, intensity: 9, distance: 12 }),
    Object.freeze({ x: 5.2, y: 4.5, z: -9.5, color: 0xffc86a, intensity: 9, distance: 12 }),
    Object.freeze({ x: 0, y: 4.6, z: -17.8, color: 0x4ef0c2, intensity: 10, distance: 13 }),
  ]),
  colliders: Object.freeze([
    // Outer shell in arcade-local metres.
    box("front-left", -HALF, -DOOR_HALF, 0, WALL, -0.3, 0.08),
    box("front-right", DOOR_HALF, HALF, 0, WALL, -0.3, 0.08),
    box("front-lintel", -DOOR_HALF, DOOR_HALF, DOOR_TOP, WALL, -0.3, 0.08),
    box("side-left", -HALF, -INNER, 0, WALL, -DEPTH - 0.4, 0),
    box("side-right", INNER, HALF, 0, WALL, -DEPTH - 0.4, 0),
    box("back", -HALF, HALF, 0, WALL, -DEPTH - 0.6, -DEPTH),
    box("ceiling", -HALF, HALF, CEILING, WALL + 0.2, -DEPTH - 0.4, 0, { ceiling: true }),
    box("floor", -HALF, HALF, -0.2, 0.02, -DEPTH - 0.4, 0),
    // Directory & Meetup Noticeboard kiosk near the front-right entry.
    box("directory-kiosk", 5.2, 6.25, 0, 2.0, -3.55, -2.45),
    // Central Meetup Lounge holo-table.
    box("lounge-table", -0.82, 0.82, 0, 0.92, -10.42, -8.78),
    // Arcade cabinets along both side walls.
    ...ARCADE_CABINETS.map((cab) =>
      box(cab.id, cab.x - 0.48, cab.x + 0.48, 0, 1.95, cab.z - 0.46, cab.z + 0.46),
    ),
    // Pinball tables along the back wall.
    ...ARCADE_PINBALLS.map((pin) =>
      box(pin.id, pin.x - 0.48, pin.x + 0.48, 0, 1.85, pin.z - 0.76, pin.z + 0.76),
    ),
    // Dynamic seat colliders for the 4 lounge stools.
    ...ARCADE_SEATS.map((seat) =>
      box(seat.collider, seat.seat.x - 0.34, seat.seat.x + 0.34, 0, 0.9, seat.seat.z - 0.34, seat.seat.z + 0.34, {
        dynamic: "seat",
        seat: seat.id,
      }),
    ),
  ]),
  seats: ARCADE_SEATS,
  anchors: Object.freeze([
    Object.freeze({
      id: "arcade-directory",
      kind: "arcade",
      station: "all",
      tab: "catalog",
      x: 4.35,
      z: -3.0,
      radius: 1.4,
      label: "browse the arcade directory and game catalog",
      action: "arcade",
    }),
    Object.freeze({
      id: "starlight-cabinets",
      kind: "arcade",
      station: "starlight",
      tab: "catalog",
      x: -5.35,
      z: -6.9,
      radius: 1.55,
      label: "browse the Starlight Row cabinets",
      action: "arcade",
    }),
    Object.freeze({
      id: "starlight-speedrun",
      kind: "arcade",
      station: "starlight",
      tab: "catalog",
      x: -5.35,
      z: -12.1,
      radius: 1.55,
      label: "browse the Starlight classics cabinets",
      action: "arcade",
    }),
    Object.freeze({
      id: "coop-cabinets",
      kind: "arcade",
      station: "coop",
      tab: "catalog",
      x: 5.35,
      z: -6.9,
      radius: 1.55,
      label: "browse the Neon Co-op cabinets",
      action: "arcade",
    }),
    Object.freeze({
      id: "project963-deck",
      kind: "arcade",
      station: "project963",
      tab: "catalog",
      x: 5.35,
      z: -12.1,
      radius: 1.55,
      label: "inspect the Project963 Arcade Deck slot",
      action: "arcade",
    }),
    Object.freeze({
      id: "pinball-alley",
      kind: "arcade",
      station: "pinball",
      tab: "catalog",
      x: -1.55,
      z: -17.6,
      radius: 1.85,
      label: "browse Pinball Alley games",
      action: "arcade",
    }),
    Object.freeze({
      id: "challenge-board",
      kind: "arcade",
      station: "all",
      tab: "challenges",
      x: 2.55,
      z: -17.6,
      radius: 1.65,
      label: "try the friendly arcade challenges",
      action: "arcade",
    }),
    Object.freeze({
      id: "meetup-lounge",
      kind: "arcade",
      station: "all",
      tab: "meetup",
      x: 0,
      z: -6.0,
      radius: 1.4,
      label: "open the arcade meetup board",
      action: "arcade",
    }),
  ]),
  foundry: Object.freeze([
    ...ARCADE_CABINETS.map((cab) => Object.freeze({ assetId: "arcade_cabinet", x: cab.x, z: cab.z, yaw: cab.yaw, scale: 1 })),
    ...ARCADE_PINBALLS.map((pin) => Object.freeze({ assetId: "pinball_table", x: pin.x, z: pin.z, yaw: pin.yaw, scale: 1 })),
    ...ARCADE_SEATS.map((seat) => Object.freeze({ assetId: "arcade_stool", x: seat.seat.x, z: seat.seat.z, yaw: seat.yaw, scale: 1 })),
  ]),
  agentLandmarks: Object.freeze([
    Object.freeze({ id: "circus-arcade-lounge", name: "Meistro's Circus Arcade meetup lounge", kind: "seat", x: 0, z: -6.95 }),
    Object.freeze({ id: "circus-arcade-pinball", name: "Meistro's Circus Arcade Pinball Alley", kind: "view", x: -1.55, z: -17.6 }),
  ]),
});

// ---------- Safe External URL & Configurable Catalog ----------

function cleanText(value, maxLen = 140) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

/** Normalize operator-configured allowlist origins to strict HTTPS origins. */
export function normalizeAllowlistOrigins(list) {
  if (!Array.isArray(list)) return [];
  const out = new Set();
  for (const item of list) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 256 || /\s/.test(trimmed)) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:") continue;
      if (parsed.username || parsed.password) continue;
      out.add(parsed.origin);
    } catch {
      /* ignore malformed allowlist entry */
    }
  }
  return [...out];
}

/**
 * Validate a candidate external game URL strictly against the operator's HTTPS
 * allowlist. Rejects non-HTTPS, credentials, malformed URLs and non-allowlisted
 * origins. Never performs network requests.
 */
export function validateExternalGameUrl(rawUrl, allowlistOrigins = []) {
  if (typeof rawUrl !== "string") return { ok: false, reason: "missing_url" };
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return { ok: false, reason: "invalid_url" };
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) return { ok: false, reason: "invalid_url" };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (parsed.protocol !== "https:") return { ok: false, reason: "https_required" };
  if (parsed.username || parsed.password) return { ok: false, reason: "credentials_forbidden" };
  const allowed = normalizeAllowlistOrigins(allowlistOrigins);
  if (!allowed.length) return { ok: false, reason: "allowlist_empty" };
  if (!allowed.includes(parsed.origin)) return { ok: false, reason: "origin_not_allowed" };
  return { ok: true, href: parsed.href, origin: parsed.origin, host: parsed.host };
}

/** Built-in original local placeholders (no copied assets, no external URLs). */
export const DEFAULT_ARCADE_PLACEHOLDERS = Object.freeze([
  Object.freeze({
    id: "placeholder-starlight-pinball",
    title: "Starlight Bumper Pinball",
    subtitle: "Original local cabinet showcase",
    station: "pinball",
    category: "Pinball",
    kind: "placeholder",
    modes: Object.freeze(["Solo showcase", "Local table rules"]),
    instructions: "Walk up to Pinball Alley along the back wall to admire the neon tables, or try the built-in Neon Sequence Sprint under Challenges. External pinball games appear here only after operator approval.",
    creator: "Meistro's Circus (Rivet original)",
    provider: "local-placeholder",
  }),
  Object.freeze({
    id: "placeholder-circuit-drift",
    title: "Circuit Drift Rally",
    subtitle: "Original local cabinet showcase",
    station: "starlight",
    category: "Arcade",
    kind: "placeholder",
    modes: Object.freeze(["Solo showcase", "Time-attack preview"]),
    instructions: "Controls preview: steer with Arrow keys or touch pads, boost on straightaways. This placeholder cabinet waits for operator-approved HTTPS arcade games.",
    creator: "Meistro's Circus (Rivet original)",
    provider: "local-placeholder",
  }),
  Object.freeze({
    id: "placeholder-choir-rhythm",
    title: "Choir Rhythm Jam",
    subtitle: "Original local co-op showcase",
    station: "coop",
    category: "Co-op",
    kind: "placeholder",
    modes: Object.freeze(["2–4 player meetup", "Pass-and-play preview"]),
    instructions: "Gather friends in the central Meetup Lounge stools, use the Meet Here board, and launch operator-approved multiplayer web games together in separate tabs.",
    creator: "Meistro's Circus (Rivet original)",
    provider: "local-placeholder",
  }),
  Object.freeze({
    id: "placeholder-project963-deck",
    title: "Project963 Arcade Deck",
    subtitle: "Future partner integration slot (inactive)",
    station: "project963",
    category: "Partner",
    kind: "partner",
    modes: Object.freeze(["External HTTPS tab", "Operator-gated"]),
    instructions: "Reserved for future Project963 public arcade listings once creator permission and operator allowlist confirmation are granted. No external assets, branding or requests are loaded.",
    creator: "Future partner slot (unlisted)",
    provider: "project963",
    approved: false,
    creatorPermission: false,
  }),
]);

/**
 * Validate a future catalog provider descriptor (e.g. Project963 adapter).
 * Pure contract validation; never makes network calls or imports external code.
 */
export function validateArcadeCatalogProvider(provider) {
  const errors = [];
  if (!provider || typeof provider !== "object") return { ok: false, errors: ["Provider must be an object"] };
  if (provider.version !== ARCADE_CATALOG_VERSION) errors.push(`Provider version must be ${ARCADE_CATALOG_VERSION}`);
  if (!cleanText(provider.id, 48)) errors.push("Provider id is required");
  if (!cleanText(provider.label, 80)) errors.push("Provider label is required");
  if (provider.creatorPermission !== true) errors.push("Provider requires explicit creatorPermission: true");
  if (provider.operatorApproved !== true) errors.push("Provider requires explicit operatorApproved: true");
  if (!Array.isArray(provider.games)) errors.push("Provider games must be an array");
  return { ok: errors.length === 0, errors };
}

/** Normalize one catalog entry and determine whether it is safely launchable. */
export function normalizeArcadeGame(raw, { allowlistOrigins = [], project963Enabled = false } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const id = cleanText(raw.id, 64).toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const title = cleanText(raw.title, 72);
  if (!id || !title) return null;
  const station = ARCADE_STATION_IDS.includes(raw.station) && raw.station !== "all" ? raw.station : "starlight";
  const category = cleanText(raw.category, 32) || "Arcade";
  const subtitle = cleanText(raw.subtitle, 96) || "Arcade cabinet";
  const creator = cleanText(raw.creator, 80) || "Operator catalog";
  const provider = cleanText(raw.provider, 48) || "operator";
  const instructions = cleanText(raw.instructions, 320) || "Open the approved game in a separate tab. Your Rivet session stays active in this tab.";
  const modes = Array.isArray(raw.modes)
    ? raw.modes.map((m) => cleanText(m, 36)).filter(Boolean).slice(0, 4)
    : ["Browser game"];
  const kind = raw.kind === "placeholder" ? "placeholder" : raw.kind === "partner" ? "partner" : "external";

  if (kind === "placeholder") {
    return Object.freeze({
      id,
      title,
      subtitle,
      station,
      category,
      kind,
      modes: Object.freeze(modes.length ? modes : ["Local showcase"]),
      instructions,
      creator,
      provider,
      approved: false,
      creatorPermission: false,
      launchable: false,
      isPlaceholder: true,
      status: "placeholder",
      statusLabel: "Local placeholder",
      unavailableReason: "Example local placeholder. External games activate only after operator approval.",
      url: null,
      host: null,
    });
  }

  const approved = raw.approved === true;
  const creatorPermission = raw.creatorPermission === true || raw.permissionConfirmed === true;
  const partnerBlocked = provider === "project963" && project963Enabled !== true;

  let status = "ready";
  let statusLabel = "Approved HTTPS";
  let unavailableReason = null;
  let validUrl = null;

  if (partnerBlocked) {
    status = "partner_disabled";
    statusLabel = "Partner slot off";
    unavailableReason = "Project963 arcade listing is disabled until creator permission and operator activation.";
  } else if (!approved) {
    status = "pending_approval";
    statusLabel = "Awaiting approval";
    unavailableReason = "Pending operator approval before this external listing can open.";
  } else if (!creatorPermission) {
    status = "permission_required";
    statusLabel = "Permission needed";
    unavailableReason = "Creator permission must be confirmed before listing this external game.";
  } else {
    const check = validateExternalGameUrl(raw.url, allowlistOrigins);
    if (!check.ok) {
      status = check.reason;
      statusLabel = "Unavailable";
      const reasons = {
        missing_url: "No approved destination URL is configured yet.",
        invalid_url: "The configured URL is malformed.",
        https_required: "Only HTTPS destinations are permitted.",
        credentials_forbidden: "URLs with embedded credentials are never allowed.",
        allowlist_empty: "No external origins are allowlisted in this town's config.",
        origin_not_allowed: "This game's host is not in the operator's approved HTTPS allowlist.",
      };
      unavailableReason = reasons[check.reason] ?? "External destination is unavailable.";
    } else {
      validUrl = check;
    }
  }

  return Object.freeze({
    id,
    title,
    subtitle,
    station,
    category,
    kind,
    modes: Object.freeze(modes.length ? modes : ["External HTTPS"]),
    instructions,
    creator,
    provider,
    approved,
    creatorPermission,
    launchable: Boolean(validUrl),
    isPlaceholder: false,
    status,
    statusLabel,
    unavailableReason,
    url: validUrl?.href ?? null,
    host: validUrl?.host ?? null,
  });
}

/** Build the deterministic, validated catalog from optional town config. */
export function buildArcadeCatalog(arcadeConfig = {}) {
  const cfg = arcadeConfig && typeof arcadeConfig === "object" ? arcadeConfig : {};
  const allowlistOrigins = normalizeAllowlistOrigins(cfg.ALLOWLIST_ORIGINS ?? []);
  const project963Enabled = cfg.PROJECT963_ENABLED === true;
  const opts = { allowlistOrigins, project963Enabled };
  const byId = new Map();

  // Operator-supplied catalog entries first (if valid).
  const custom = Array.isArray(cfg.CATALOG) ? cfg.CATALOG : [];
  for (const raw of custom) {
    if (byId.size >= MAX_CATALOG_ENTRIES) break;
    const entry = normalizeArcadeGame(raw, opts);
    if (entry && !byId.has(entry.id)) byId.set(entry.id, entry);
  }

  // Optional future Project963 validated provider block.
  const providerResult = cfg.PROJECT963 ? validateArcadeCatalogProvider(cfg.PROJECT963) : { ok: false, errors: [] };
  if (project963Enabled && providerResult.ok) {
    for (const raw of cfg.PROJECT963.games) {
      if (byId.size >= MAX_CATALOG_ENTRIES) break;
      const entry = normalizeArcadeGame(
        {
          ...raw,
          kind: "partner",
          station: raw.station ?? "project963",
          provider: "project963",
          approved: raw.approved !== false && cfg.PROJECT963.operatorApproved === true,
          creatorPermission: raw.creatorPermission !== false && cfg.PROJECT963.creatorPermission === true,
        },
        opts,
      );
      if (entry && !byId.has(entry.id)) byId.set(entry.id, entry);
    }
  }

  // Keep built-in local placeholders when not replaced by operator entries.
  const hasPartnerSlot = [...byId.values()].some((g) => g.station === "project963" && g.launchable);
  for (const raw of DEFAULT_ARCADE_PLACEHOLDERS) {
    if (byId.size >= MAX_CATALOG_ENTRIES) break;
    if (raw.id === "placeholder-project963-deck" && hasPartnerSlot) continue;
    const entry = normalizeArcadeGame(raw, opts);
    if (entry && !byId.has(entry.id)) byId.set(entry.id, entry);
  }

  const games = Object.freeze([...byId.values()]);
  return Object.freeze({
    version: ARCADE_CATALOG_VERSION,
    allowlistOrigins: Object.freeze(allowlistOrigins),
    project963Enabled,
    games,
    launchableCount: games.filter((g) => g.launchable).length,
    placeholderCount: games.filter((g) => g.isPlaceholder).length,
    meetupNotice: cleanText(cfg.MEETUP_NOTICE, 180) || "Drop by the central Neon Lounge to group up, wave, or pick an approved game together.",
  });
}

/** Explicit launch safety notice & safe window.open arguments. */
export function prepareExternalLaunch(game, allowlistOrigins = []) {
  if (!game || !game.launchable || !game.url) {
    return { ok: false, reason: game?.status ?? "unavailable", notice: game?.unavailableReason ?? "This game cannot be launched externally." };
  }
  const check = validateExternalGameUrl(game.url, allowlistOrigins);
  if (!check.ok) {
    return { ok: false, reason: check.reason, notice: "This destination is no longer on the approved HTTPS allowlist." };
  }
  return {
    ok: true,
    url: check.href,
    host: check.host,
    target: "_blank",
    features: "noopener,noreferrer",
    notice: `Opens ${check.host} in a separate browser tab. Your Rivet session stays preserved here — no Rivet credentials or account data are shared. Switch back to this tab anytime to return to Meistro's Circus Arcade.`,
  };
}

/** Request an isolated external tab; noopener deliberately withholds its handle.
 * A null handle says nothing about whether the browser opened the destination.
 */
export function requestExternalArcadeTab(plan, openTab) {
  if (!plan?.ok || typeof openTab !== "function") return { ok: false, reason: "launch_failed" };
  try {
    openTab(plan.url, "_blank", "noopener,noreferrer");
    return { ok: true, requested: true };
  } catch {
    return { ok: false, reason: "launch_failed", message: "Could not request the external tab right now." };
  }
}

// ---------- Meetup Lobby & Optional Friendly Challenges ----------

/** Summarize nearby verified peers currently inside the arcade (never reads private presence). */
export function arcadeMeetupSummary({ players = [], notice = "" } = {}) {
  const inside = [];
  for (const p of Array.isArray(players) ? players : []) {
    if (!p || !p.pos) continue;
    if (!arcadeContains(p.pos)) continue;
    const name = cleanText(p.name, 40) || "Resident";
    inside.push(name);
  }
  return Object.freeze({
    count: inside.length,
    names: Object.freeze(inside.slice(0, 16)),
    notice: cleanText(notice, 180) || "Meet friends in the Neon Lounge. Entering the arcade never forces invitations or shares private presence.",
  });
}

/** Safe, manual, opt-in public town chat prompt for "Meet here" (no mass mentions). */
export function buildMeetHereMessage(note = "") {
  const extra = cleanText(note, 70).replace(/@(everyone|here)/gi, "");
  return extra
    ? `Hanging out at Meistro's Circus Arcade — ${extra} (#poi=${ARCADE.id})`
    : `Hanging out at Meistro's Circus Arcade — drop by the Neon Lounge! (#poi=${ARCADE.id})`;
}

export const NEON_PADS = Object.freeze([
  Object.freeze({ id: 0, name: "Cyan", color: "#38e8ff", freq: 523.25 }),
  Object.freeze({ id: 1, name: "Magenta", color: "#ff5cb8", freq: 659.25 }),
  Object.freeze({ id: 2, name: "Gold", color: "#ffc766", freq: 783.99 }),
  Object.freeze({ id: 3, name: "Mint", color: "#38f2b2", freq: 1046.5 }),
]);

/** Deterministic friendly pattern generator for the optional Neon Sequence Sprint. */
export function createNeonChallenge(seed = 6201) {
  let state = (seed | 0) || 6201;
  const nextPad = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % NEON_PADS.length);
  };
  let sequence = [];
  let cursor = 0;
  let score = 0;
  let best = 0;
  let status = "idle"; // idle | ready | failed

  return {
    start(savedBest = 0) {
      best = Math.max(best, Number.isFinite(savedBest) ? Math.max(0, Math.floor(savedBest)) : 0);
      sequence = [nextPad(), nextPad(), nextPad()];
      cursor = 0;
      score = 0;
      status = "ready";
      return this.snapshot();
    },
    press(padId) {
      if (status !== "ready") return { ok: false, outcome: "inactive", state: this.snapshot() };
      const expected = sequence[cursor];
      if (padId !== expected) {
        status = "failed";
        return { ok: false, outcome: "miss", expected, state: this.snapshot() };
      }
      cursor += 1;
      if (cursor >= sequence.length) {
        score += 1;
        if (score > best) best = score;
        sequence = [...sequence, nextPad()];
        cursor = 0;
        return { ok: true, outcome: "round_clear", state: this.snapshot() };
      }
      return { ok: true, outcome: "step", state: this.snapshot() };
    },
    reset() {
      sequence = [];
      cursor = 0;
      score = 0;
      status = "idle";
      return this.snapshot();
    },
    snapshot() {
      return Object.freeze({
        status,
        score,
        best,
        round: sequence.length ? sequence.length - 2 : 0,
        cursor,
        sequence: Object.freeze([...sequence]),
      });
    },
  };
}

/** Detect which floor zone a player is standing in (for the optional Cabinet Tour). */
export function arcadeZoneAt(point) {
  if (!point || !arcadeContains(point)) return null;
  const local = arcadeLocal(point);
  let best = null;
  let bestDist = Infinity;
  for (const zone of ARCADE_FLOOR_ZONES) {
    const d = Math.hypot(local.x - zone.x, local.z - zone.z);
    if (d <= zone.radius && d < bestDist) {
      best = zone;
      bestDist = d;
    }
  }
  return best;
}

// ---------- Positional Electronic Audio ----------

function distanceGain(distance) {
  if (!Number.isFinite(distance)) return 0;
  const { nearMetres: near, farMetres: far } = ARCADE_AUDIO;
  if (distance <= near) return 1;
  if (distance >= far) return 0;
  const t = (distance - near) / (far - near);
  return 0.5 * (1 + Math.cos(Math.PI * t));
}

/**
 * Positional arcade ambience levels for the shared WebAudio mixer. Full inside
 * the arcade, smoothly cosine-faded outside, silent when muted.
 */
export function arcadeAudioLevels(position, { inside = false, muted = false, calm = false } = {}) {
  const distance = arcadeDistance(position);
  if (muted) return { ambience: 0, synth: 0, pulse: 0, inside: Boolean(inside), distance };
  const gain = inside ? ARCADE_AUDIO.insideGain : distanceGain(distance) * ARCADE_AUDIO.outsideGain;
  const level = clamp(gain, 0, 1);
  return {
    ambience: level * 0.24,
    synth: level * (calm ? 0.14 : 0.26),
    pulse: level * (calm ? 0.06 : 0.18),
    inside: Boolean(inside),
    distance,
  };
}
