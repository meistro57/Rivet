// filename: js/town-map.js
// Modular town-map rendering and view math shared by the compact minimap and
// the expandable north-up map dialog. No DOM globals, so Node tests can drive
// transforms, bounds, hit targets and render calls with a fake 2D context.

import { ATTRACTIONS } from "./attractions.js";

export let TOWN_MAP_BOUNDS = Object.freeze({ minX: -72, maxX: 102, minZ: -72, maxZ: 72 });
/** Widens the map to take in places outside the usual edge. */
export function includeOnMap(places, margin = 14) {
  const b = { ...TOWN_MAP_BOUNDS };
  for (const { x, z } of places) {
    b.minX = Math.min(b.minX, x - margin);
    b.maxX = Math.max(b.maxX, x + margin);
    b.minZ = Math.min(b.minZ, z - margin);
    b.maxZ = Math.max(b.maxZ, z + margin);
  }
  TOWN_MAP_BOUNDS = Object.freeze(b);
}
export const EXPANDED_MIN_ZOOM = 1;
export const EXPANDED_MAX_ZOOM = 3.5;
export const RECENTER_ZOOM = 1.75;
export const MAP_PADDING = 18;
export const MAP_PIN_RADIUS = 11;
export const MAP_TOUCH_RADIUS = 24;
export const COMPACT_MAP_SIZE = 240;
export const COMPACT_MAP_SCALE = 1.75;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const mapBackground = (winter) => (winter ? "#dfe8ea" : "#8aa765");

export function createMapView(bounds = TOWN_MAP_BOUNDS) {
  return {
    centerX: (bounds.minX + bounds.maxX) / 2,
    centerZ: (bounds.minZ + bounds.maxZ) / 2,
    zoom: EXPANDED_MIN_ZOOM,
  };
}

export function fitMapScale(width, height, bounds = TOWN_MAP_BOUNDS, padding = MAP_PADDING) {
  const usableWidth = Math.max(1, width - padding * 2);
  const usableHeight = Math.max(1, height - padding * 2);
  return Math.min(
    usableWidth / (bounds.maxX - bounds.minX),
    usableHeight / (bounds.maxZ - bounds.minZ),
  );
}

export function mapScale(width, height, view, bounds = TOWN_MAP_BOUNDS, padding = MAP_PADDING) {
  return fitMapScale(width, height, bounds, padding) * clamp(view.zoom, EXPANDED_MIN_ZOOM, EXPANDED_MAX_ZOOM);
}

export function worldToScreen(x, z, view, width, height, bounds = TOWN_MAP_BOUNDS, padding = MAP_PADDING, out = {}) {
  const scale = mapScale(width, height, view, bounds, padding);
  out.x = width / 2 + (x - view.centerX) * scale;
  out.y = height / 2 + (z - view.centerZ) * scale;
  return out;
}

export function screenToWorld(screenX, screenY, view, width, height, bounds = TOWN_MAP_BOUNDS, padding = MAP_PADDING, out = {}) {
  const scale = mapScale(width, height, view, bounds, padding);
  out.x = view.centerX + (screenX - width / 2) / scale;
  out.z = view.centerZ + (screenY - height / 2) / scale;
  return out;
}

export function clampExpandedView(view, width, height, bounds = TOWN_MAP_BOUNDS, padding = MAP_PADDING) {
  view.zoom = clamp(view.zoom, EXPANDED_MIN_ZOOM, EXPANDED_MAX_ZOOM);
  view.centerX = Number.isFinite(view.centerX) ? view.centerX : (bounds.minX + bounds.maxX) / 2;
  view.centerZ = Number.isFinite(view.centerZ) ? view.centerZ : (bounds.minZ + bounds.maxZ) / 2;
  const scale = mapScale(width, height, view, bounds, padding);
  const halfWidth = width / (2 * scale);
  const halfHeight = height / (2 * scale);
  const minX = bounds.minX + halfWidth;
  const maxX = bounds.maxX - halfWidth;
  const minZ = bounds.minZ + halfHeight;
  const maxZ = bounds.maxZ - halfHeight;
  view.centerX = minX > maxX ? (bounds.minX + bounds.maxX) / 2 : clamp(view.centerX, minX, maxX);
  view.centerZ = minZ > maxZ ? (bounds.minZ + bounds.maxZ) / 2 : clamp(view.centerZ, minZ, maxZ);
  return view;
}

export function zoomExpandedView(view, factor, anchorX, anchorY, width, height, bounds = TOWN_MAP_BOUNDS, padding = MAP_PADDING) {
  if (!Number.isFinite(factor) || factor <= 0) return view;
  const before = screenToWorld(anchorX, anchorY, view, width, height, bounds, padding);
  view.zoom = clamp(view.zoom * factor, EXPANDED_MIN_ZOOM, EXPANDED_MAX_ZOOM);
  const scale = mapScale(width, height, view, bounds, padding);
  view.centerX = before.x - (anchorX - width / 2) / scale;
  view.centerZ = before.z - (anchorY - height / 2) / scale;
  return clampExpandedView(view, width, height, bounds, padding);
}

export function panExpandedView(view, deltaX, deltaY, width, height, bounds = TOWN_MAP_BOUNDS, padding = MAP_PADDING) {
  const scale = mapScale(width, height, view, bounds, padding);
  view.centerX -= deltaX / scale;
  view.centerZ -= deltaY / scale;
  return clampExpandedView(view, width, height, bounds, padding);
}

export function resetExpandedView(view, bounds = TOWN_MAP_BOUNDS) {
  view.zoom = EXPANDED_MIN_ZOOM;
  view.centerX = (bounds.minX + bounds.maxX) / 2;
  view.centerZ = (bounds.minZ + bounds.maxZ) / 2;
  return view;
}

export function recenterExpandedView(view, pos, width, height, bounds = TOWN_MAP_BOUNDS, padding = MAP_PADDING) {
  view.zoom = Math.max(view.zoom, RECENTER_ZOOM);
  view.centerX = pos?.x ?? (bounds.minX + bounds.maxX) / 2;
  view.centerZ = pos?.z ?? (bounds.minZ + bounds.maxZ) / 2;
  return clampExpandedView(view, width, height, bounds, padding);
}

export function compactMapPoint(x, z, playerPos, cameraYaw, size = COMPACT_MAP_SIZE, scale = COMPACT_MAP_SCALE, out = {}) {
  const theta = cameraYaw - Math.PI;
  const dx = x - playerPos.x;
  const dz = z - playerPos.z;
  const rx = dx * Math.cos(theta) - dz * Math.sin(theta);
  const rz = dx * Math.sin(theta) + dz * Math.cos(theta);
  out.x = size / 2 + rx * scale;
  out.y = size / 2 + rz * scale;
  return out;
}

function fillPins(pins, attractions, update) {
  for (let index = 0; index < attractions.length; index++) {
    const attraction = attractions[index];
    let pin = pins[index];
    if (!pin) {
      pin = { id: attraction.id, name: attraction.name, color: attraction.color, x: 0, y: 0 };
      pins[index] = pin;
    }
    pin.id = attraction.id;
    pin.name = attraction.name;
    pin.color = attraction.color;
    update(attraction, pin);
  }
  pins.length = attractions.length;
  return pins;
}

export function compactMapPins(
  attractions = ATTRACTIONS,
  playerPos,
  cameraYaw,
  size = COMPACT_MAP_SIZE,
  scale = COMPACT_MAP_SCALE,
  pins = [],
) {
  return fillPins(pins, attractions, (attraction, pin) => {
    compactMapPoint(attraction.entrance.x, attraction.entrance.z, playerPos, cameraYaw, size, scale, pin);
  });
}

export function expandedMapPins(
  attractions = ATTRACTIONS,
  view,
  width,
  height,
  bounds = TOWN_MAP_BOUNDS,
  padding = MAP_PADDING,
  pins = [],
) {
  return fillPins(pins, attractions, (attraction, pin) => {
    worldToScreen(attraction.entrance.x, attraction.entrance.z, view, width, height, bounds, padding, pin);
  });
}

export function pickMapPin(pins, x, y, radius = MAP_TOUCH_RADIUS) {
  let best = null;
  let bestDistance = radius;
  for (const pin of pins) {
    const distance = Math.hypot(pin.x - x, pin.y - y);
    if (distance <= bestDistance) {
      best = pin;
      bestDistance = distance;
    }
  }
  return best?.id ?? null;
}

function paintTownGeometry(ctx, state) {
  const winter = state.winter === true;
  const r = (x, z, w, d, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x - w / 2, z - d / 2, w, d);
  };
  r(90, 0, 10, 300, "#5f9db0");
  r(0, 0, 134, 134, "#5a5d63");
  r(0, 0, 9, 240, "#5a5d63");
  r(0, 0, 240, 9, "#5a5d63");
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    r(x * 30.75, z * 45.75, 51.5, 22.5, "#b9b2a3");
    r(x * 45.75, z * 30.75, 22.5, 51.5, "#b9b2a3");
  }
  r(0, 0, 51, 51, "#c9bfa9");
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    r(x * 14.5, z * 14.5, 17, 17, winter ? "#eef3f4" : "#8aa765");
    r(x * 20.7, z * 45.75, 28, 14.5, "#a3604a");
    r(z * 45.75, x * 20.7, 14.5, 28, "#a3604a");
  }
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = "#2f5a4b";
  ctx.beginPath();
  ctx.roundRect(-62, -62, 124, 124, 14);
  ctx.stroke();
  const dot = (x, z, size, color) => {
    ctx.beginPath();
    ctx.arc(x, z, size, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  dot(45, -45, 5, "#b84a30");
  for (const car of state.trainCars ?? []) dot(car.x, car.z, 3.4, "#e6a92f");
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1;
  for (const other of state.others ?? []) {
    if (!other) continue;
    dot(other.x, other.z, 3.4, "#c23f18");
    ctx.stroke();
  }
}

export function drawCompactMap(ctx, state) {
  const size = state.size ?? COMPACT_MAP_SIZE;
  const scale = state.scale ?? COMPACT_MAP_SCALE;
  const player = state.player;
  const cameraYaw = state.cameraYaw ?? 0;
  const attractions = state.attractions ?? ATTRACTIONS;
  const pins = state.pins ?? [];
  const nav = state.nav ?? {};

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = mapBackground(state.winter);
  ctx.fillRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2);
  ctx.rotate(cameraYaw - Math.PI);
  ctx.scale(scale, scale);
  ctx.translate(-player.pos.x, -player.pos.z);
  paintTownGeometry(ctx, state);
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  compactMapPins(attractions, player.pos, cameraYaw, size, scale, pins);
  if (nav.waypointId) {
    const pin = pins.find((item) => item.id === nav.waypointId);
    if (pin) {
      ctx.strokeStyle = "#e6a92f";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(size / 2, size / 2);
      ctx.lineTo(pin.x, pin.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  for (const attraction of attractions) {
    const pin = pins.find((item) => item.id === attraction.id);
    if (!pin) continue;
    const selected = nav.selectedId === attraction.id;
    const waypoint = nav.waypointId === attraction.id;
    ctx.beginPath();
    ctx.arc(pin.x, pin.y, selected ? 8 : 6, 0, Math.PI * 2);
    ctx.fillStyle = attraction.color;
    ctx.fill();
    ctx.lineWidth = selected || waypoint ? 3 : 2;
    ctx.strokeStyle = selected || waypoint ? "#fff3d6" : "#16332c";
    ctx.stroke();
    ctx.fillStyle = "#fff3d6";
    ctx.font = "700 8px Barlow, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(attraction.name.slice(0, 1), pin.x, pin.y + 0.5);
  }
  ctx.setTransform(1, 0, 0, 1, size / 2, size / 2);
  ctx.rotate(cameraYaw - player.yaw);
  ctx.beginPath();
  ctx.moveTo(0, -13);
  ctx.lineTo(9, 9);
  ctx.lineTo(0, 4);
  ctx.lineTo(-9, 9);
  ctx.closePath();
  ctx.fillStyle = "#16332c";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fill();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return pins;
}

function clampScreenPoint(point, width, height, margin) {
  point.x = clamp(point.x, margin, Math.max(margin, width - margin));
  point.y = clamp(point.y, margin, Math.max(margin, height - margin));
  return point;
}

function drawNorthBadge(ctx) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(24, 24, 14, 0, Math.PI * 2);
  ctx.fillStyle = "#10231fe6";
  ctx.fill();
  ctx.strokeStyle = "#e6a92f";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "#fff3d6";
  ctx.font = "700 16px Barlow Condensed, Barlow, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("N", 24, 24.5);
  ctx.beginPath();
  ctx.moveTo(24, 5);
  ctx.lineTo(29, 12);
  ctx.lineTo(19, 12);
  ctx.closePath();
  ctx.fillStyle = "#e6a92f";
  ctx.fill();
  ctx.restore();
}

function drawExpandedPin(ctx, pin, attraction, nav, width, height) {
  const selected = nav.selectedId === attraction.id;
  const waypoint = nav.waypointId === attraction.id;
  const radius = selected || waypoint ? MAP_PIN_RADIUS + 3 : MAP_PIN_RADIUS;
  ctx.beginPath();
  ctx.arc(pin.x, pin.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = attraction.color;
  ctx.fill();
  ctx.lineWidth = selected || waypoint ? 4 : 3;
  ctx.strokeStyle = selected || waypoint ? "#fff3d6" : "#16332c";
  ctx.stroke();
  ctx.fillStyle = "#fff3d6";
  ctx.font = "700 13px Barlow, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(attraction.name.slice(0, 1), pin.x, pin.y + 0.5);

  ctx.font = "700 15px Barlow Condensed, Barlow, sans-serif";
  ctx.textBaseline = "middle";
  const label = attraction.name;
  const textWidth = ctx.measureText(label).width;
  const labelLeft = clamp(
    pin.x + radius + 10 + textWidth <= width - 8
      ? pin.x + radius + 10
      : pin.x - radius - 10 - textWidth,
    8,
    Math.max(8, width - 8 - textWidth),
  );
  const labelTop = clamp(pin.y - 12, 8, Math.max(8, height - 28));
  ctx.fillStyle = waypoint ? "#e6a92f" : selected ? "#fff3d6" : "#10231fd9";
  ctx.beginPath();
  ctx.roundRect(labelLeft - 6, labelTop, textWidth + 12, 24, 6);
  ctx.fill();
  ctx.fillStyle = waypoint || selected ? "#10231f" : "#fff3d6";
  ctx.textAlign = "left";
  ctx.fillText(label, labelLeft, labelTop + 12.5);
}

function drawPlayerHeading(ctx, player, point) {
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(Math.PI - player.yaw);
  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.lineTo(11, 11);
  ctx.lineTo(0, 6);
  ctx.lineTo(-11, 11);
  ctx.closePath();
  ctx.fillStyle = "#fff3d6";
  ctx.strokeStyle = "#10231f";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

export function drawExpandedMap(ctx, state) {
  const width = state.width;
  const height = state.height;
  const bounds = state.bounds ?? TOWN_MAP_BOUNDS;
  const padding = state.padding ?? MAP_PADDING;
  const view = state.view;
  const player = state.player;
  const attractions = state.attractions ?? ATTRACTIONS;
  const pins = state.pins ?? [];
  const nav = state.nav ?? {};

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = mapBackground(state.winter);
  ctx.fillRect(0, 0, width, height);

  const scale = mapScale(width, height, view, bounds, padding);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(scale, scale);
  ctx.translate(-view.centerX, -view.centerZ);
  paintTownGeometry(ctx, state);
  ctx.restore();

  expandedMapPins(attractions, view, width, height, bounds, padding, pins);
  const playerPoint = clampScreenPoint(worldToScreen(player.pos.x, player.pos.z, view, width, height, bounds, padding), width, height, 18);

  if (nav.waypointId) {
    const pin = pins.find((item) => item.id === nav.waypointId);
    if (pin) {
      ctx.strokeStyle = "#e6a92f";
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(playerPoint.x, playerPoint.y);
      ctx.lineTo(pin.x, pin.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  for (const attraction of attractions) {
    const pin = pins.find((item) => item.id === attraction.id);
    if (pin) drawExpandedPin(ctx, pin, attraction, nav, width, height);
  }
  drawPlayerHeading(ctx, player, playerPoint);
  drawNorthBadge(ctx);
  return pins;
}
