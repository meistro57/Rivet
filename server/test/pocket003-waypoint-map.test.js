// filename: server/test/pocket003-waypoint-map.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  ATTRACTIONS,
  cancelWaypoint,
  createNavigationState,
  getAttraction,
  selectAttraction,
  setWaypoint,
  updateWaypoint,
  waypointArrowDegrees,
} from "../../js/attractions.js";
import {
  BEHIND_ANGLE_DEGREES,
  arrowRotationDegrees,
  fillWaypointGuidance,
  normalizeDegrees,
  relativeBearingDegrees,
  waypointGuidance,
  waypointHint,
} from "../../js/waypoint-guidance.js";
import { rectsOverlap, waypointHudLayout } from "../../js/hud-layout.js";
import {
  EXPANDED_MAX_ZOOM,
  EXPANDED_MIN_ZOOM,
  MAP_TOUCH_RADIUS,
  RECENTER_ZOOM,
  TOWN_MAP_BOUNDS,
  clampExpandedView,
  compactMapPoint,
  compactMapPins,
  createMapView,
  drawCompactMap,
  drawExpandedMap,
  expandedMapPins,
  fitMapScale,
  mapScale,
  panExpandedView,
  pickMapPin,
  recenterExpandedView,
  resetExpandedView,
  screenToWorld,
  worldToScreen,
  zoomExpandedView,
} from "../../js/town-map.js";

const near = (a, b, epsilon = 1e-6) => Math.abs(a - b) <= epsilon;
const makeRect = (name, left, top, right, bottom) => ({ name, left, top, right, bottom });
const SAFE = { top: 12, right: 14, bottom: 14, left: 14 };

function assertInsideSafe(layout, viewport, safe = SAFE) {
  assert.ok(layout.left >= safe.left - 0.6, `${layout.placement} left ${layout.left}`);
  assert.ok(layout.right <= viewport.width - safe.right + 0.6, `${layout.placement} right ${layout.right}`);
  assert.ok(layout.top >= safe.top - 0.6, `${layout.placement} top ${layout.top}`);
  assert.ok(layout.bottom <= viewport.height - safe.bottom + 0.6, `${layout.placement} bottom ${layout.bottom}`);
}

function assertNoOverlap(layout, obstacles) {
  for (const obstacle of obstacles) {
    assert.equal(rectsOverlap(layout, obstacle), false, `${layout.placement}-${layout.horizontal} overlaps ${obstacle.name}`);
  }
}

function fakeContext() {
  const calls = {
    fillText: [],
    arcs: [],
    lines: [],
    lineDashes: [],
    fills: 0,
    strokes: 0,
    saves: 0,
    restores: 0,
  };
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    save() { calls.saves += 1; },
    restore() { calls.restores += 1; },
    setTransform() {},
    translate() {},
    rotate() {},
    scale() {},
    clearRect() {},
    fillRect() {},
    beginPath() {},
    moveTo(x, y) { calls.lines.push([x, y]); },
    lineTo(x, y) { calls.lines.push([x, y]); },
    closePath() {},
    arc(x, y, radius) { calls.arcs.push({ x, y, radius }); },
    roundRect() {},
    fill() { calls.fills += 1; },
    stroke() { calls.strokes += 1; },
    fillText(text, x, y) { calls.fillText.push({ text, x, y }); },
    strokeText() {},
    setLineDash(dash) { calls.lineDashes.push([...dash]); },
    measureText(text) { return { width: String(text).length * 8 }; },
  };
  return { ctx, calls };
}

test("waypoint bearing math is camera-relative, cardinal, wrapped, behind-aware and arrival/cancel safe", () => {
  const works = getAttraction("rivet-works");
  const directNorth = { x: works.entrance.x, z: works.entrance.z + 10 };
  const directSouth = { x: works.entrance.x, z: works.entrance.z - 10 };
  const directWest = { x: works.entrance.x - 10, z: works.entrance.z };

  assert.equal(normalizeDegrees(0), 0);
  assert.equal(normalizeDegrees(360), 0);
  assert.equal(normalizeDegrees(-360), 0);
  assert.equal(normalizeDegrees(540), 180);
  assert.equal(normalizeDegrees(190), -170);
  assert.equal(normalizeDegrees(-190), 170);
  assert.equal(normalizeDegrees(Infinity), 0);

  const ahead = waypointGuidance("rivet-works", directNorth, Math.PI);
  assert.ok(near(ahead.relativeDegrees, 0));
  assert.ok(near(ahead.arrowDegrees, 0));
  assert.equal(ahead.behind, false);
  assert.equal(ahead.hint, "Straight ahead");
  assert.equal(ahead.meters, 10);
  assert.equal(ahead.directBearing, true);
  assert.equal(ahead.arrived, false);

  const behind = waypointGuidance("rivet-works", directNorth, 0);
  assert.equal(behind.behind, true);
  assert.equal(Math.abs(behind.relativeDegrees), 180);
  assert.equal(Math.abs(behind.arrowDegrees), 180);
  assert.match(behind.hint, /behind/i);
  assert.match(behind.ariaLabel, /behind you/i);

  const targetSouth = waypointGuidance("rivet-works", directSouth, Math.PI);
  assert.equal(targetSouth.behind, true);
  assert.equal(Math.abs(targetSouth.relativeDegrees), 180);

  // Looking south (+z), world +x is to the screen left.
  const left = waypointGuidance("rivet-works", directWest, 0);
  assert.ok(near(left.relativeDegrees, 90));
  assert.ok(near(left.arrowDegrees, -90));
  assert.equal(left.hint, "Bear left");

  // Looking north (-z), the same +x target is to the screen right.
  const right = waypointGuidance("rivet-works", directWest, Math.PI);
  assert.ok(near(right.relativeDegrees, -90));
  assert.ok(near(right.arrowDegrees, 90));
  assert.equal(right.hint, "Bear right");

  // Camera rotations by full turns cannot flip the bearing.
  assert.ok(near(relativeBearingDegrees("rivet-works", directWest, Math.PI), relativeBearingDegrees("rivet-works", directWest, Math.PI + Math.PI * 2)));
  assert.ok(near(relativeBearingDegrees("rivet-works", directWest, Math.PI), relativeBearingDegrees("rivet-works", directWest, Math.PI - Math.PI * 2)));

  // The legacy exported arrow helper now agrees with the camera-relative sign.
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 3, (7 * Math.PI) / 3]) {
    const guidance = waypointGuidance("rivet-works", directWest, yaw);
    assert.ok(near(guidance.arrowDegrees, waypointArrowDegrees("rivet-works", directWest, yaw)));
    assert.ok(guidance.arrowDegrees >= -180 && guidance.arrowDegrees <= 180);
    assert.ok(near(arrowRotationDegrees(guidance.relativeDegrees), guidance.arrowDegrees));
  }

  assert.equal(waypointHint(BEHIND_ANGLE_DEGREES + 1), "Behind you — turn around");
  assert.equal(waypointHint(BEHIND_ANGLE_DEGREES - 1), "Bear left");
  assert.equal(waypointHint(-(BEHIND_ANGLE_DEGREES + 1)), "Behind you — turn around");
  assert.equal(waypointHint(-(BEHIND_ANGLE_DEGREES - 1)), "Bear right");

  const arrived = waypointGuidance("rivet-works", { x: works.entrance.x, z: works.entrance.z }, Math.PI);
  assert.equal(arrived.arrived, true);
  assert.equal(arrived.meters, 0);

  const nav = createNavigationState();
  setWaypoint(nav, "rivet-works");
  const fillTarget = {};
  const filled = fillWaypointGuidance(fillTarget, nav.waypointId, directNorth, Math.PI);
  assert.equal(filled, fillTarget);
  const distanceBefore = filled.distance;
  fillWaypointGuidance(fillTarget, nav.waypointId, { x: works.entrance.x - 4.5, z: works.entrance.z }, Math.PI);
  assert.notEqual(filled.distance, distanceBefore);

  const travel = updateWaypoint(nav, directNorth);
  assert.equal(travel.arrived, undefined);
  assert.ok(travel.distance > works.arrivalRadius);
  const arrival = updateWaypoint(nav, { x: works.entrance.x, z: works.entrance.z });
  assert.equal(arrival.arrived.id, "rivet-works");
  assert.equal(nav.waypointId, null);

  setWaypoint(nav, "rivet-works");
  assert.equal(cancelWaypoint(nav), true);
  assert.equal(nav.waypointId, null);
  assert.equal(cancelWaypoint(nav), false);
  assert.equal(waypointGuidance("unknown", directNorth, Math.PI), null);
});

test("responsive waypoint HUD placement avoids top HUD, minimap, cards and mobile controls", () => {
  const desktop = {
    width: 1280,
    height: 720,
    panel: { maxWidth: 340, minWidth: 180, height: 72 },
    obstacles: [
      makeRect("board", 14, 12, 214, 110),
      makeRect("hud-nav", 1060, 12, 1266, 56),
      makeRect("minimap", 1138, 68, 1266, 196),
      makeRect("places", 1194, 200, 1266, 230),
      makeRect("rivets", 1150, 236, 1266, 262),
      makeRect("poi-card", 1026, 236, 1266, 352),
      makeRect("talk", 14, 650, 374, 706),
      makeRect("keys", 470, 684, 810, 706),
    ],
  };
  const desktopLayout = waypointHudLayout({
    viewport: desktop,
    safe: SAFE,
    panel: desktop.panel,
    obstacles: desktop.obstacles,
  });
  assert.equal(desktopLayout.placement, "top-center");
  assert.equal(desktopLayout.collides, false);
  assertNoOverlap(desktopLayout, desktop.obstacles);
  assertInsideSafe(desktopLayout, desktop);

  const portrait = {
    width: 390,
    height: 844,
    panel: { maxWidth: 340, minWidth: 180, height: 72 },
    obstacles: [
      makeRect("board", 14, 12, 206, 131),
      makeRect("hud-nav", 212, 12, 376, 56),
      makeRect("minimap", 284, 68, 376, 160),
      makeRect("places", 318, 164, 376, 194),
      makeRect("rivets", 300, 200, 376, 226),
      makeRect("prompt", 60, 604, 330, 648),
      makeRect("mini-player", 70, 674, 320, 720),
      makeRect("stick", 24, 706, 148, 830),
      makeRect("acts", 278, 730, 376, 830),
    ],
  };
  const portraitLayout = waypointHudLayout({
    viewport: portrait,
    safe: SAFE,
    panel: portrait.panel,
    obstacles: portrait.obstacles,
  });
  assert.equal(portraitLayout.collides, false);
  assertNoOverlap(portraitLayout, portrait.obstacles);
  assertInsideSafe(portraitLayout, portrait);

  const smallLandscape = {
    width: 667,
    height: 375,
    panel: { maxWidth: 340, minWidth: 180, height: 72 },
    obstacles: [
      makeRect("board", 14, 12, 190, 120),
      makeRect("hud-nav", 452, 12, 653, 56),
      makeRect("minimap", 567, 68, 653, 152),
      makeRect("places", 600, 115, 653, 143),
      makeRect("rivets", 530, 56, 653, 82),
      makeRect("prompt", 205, 140, 462, 184),
      makeRect("mini-player", 210, 180, 457, 224),
      makeRect("talk", 14, 190, 220, 300),
      makeRect("stick", 24, 237, 148, 361),
      makeRect("acts", 565, 283, 653, 361),
    ],
  };
  const landscapeLayout = waypointHudLayout({
    viewport: smallLandscape,
    safe: SAFE,
    panel: smallLandscape.panel,
    obstacles: smallLandscape.obstacles,
  });
  assert.equal(landscapeLayout.collides, false);
  assertNoOverlap(landscapeLayout, smallLandscape.obstacles);
  assertInsideSafe(landscapeLayout, smallLandscape);

  // Tight viewport with no free slot still stays inside the safe area and reports collisions.
  const cramped = {
    width: 260,
    height: 280,
    panel: { maxWidth: 340, minWidth: 180, height: 72 },
    obstacles: [makeRect("hud", 0, 0, 260, 280)],
  };
  const crampedLayout = waypointHudLayout({
    viewport: cramped,
    safe: SAFE,
    panel: cramped.panel,
    obstacles: cramped.obstacles,
  });
  assert.equal(crampedLayout.collides, true);
  assertInsideSafe(crampedLayout, cramped);
  assert.ok(crampedLayout.width <= 260 - SAFE.left - SAFE.right);
});

test("expanded map view math supports zoom bounds, panning, reset, recenter and touch pin targets", () => {
  const width = 900;
  const height = 600;
  const fit = fitMapScale(width, height, TOWN_MAP_BOUNDS);
  assert.ok(fit > 0);
  const view = createMapView(TOWN_MAP_BOUNDS);
  assert.equal(view.zoom, EXPANDED_MIN_ZOOM);
  assert.equal(view.centerX, (TOWN_MAP_BOUNDS.minX + TOWN_MAP_BOUNDS.maxX) / 2);
  assert.equal(view.centerZ, (TOWN_MAP_BOUNDS.minZ + TOWN_MAP_BOUNDS.maxZ) / 2);
  assert.equal(mapScale(width, height, view), fit);

  const screen = worldToScreen(10, -20, view, width, height);
  const world = screenToWorld(screen.x, screen.y, view, width, height);
  assert.ok(near(world.x, 10));
  assert.ok(near(world.z, -20));

  // Zooming around an anchor keeps the world point under that anchor fixed.
  view.centerX = 20;
  view.centerZ = 0;
  view.zoom = 1.5;
  clampExpandedView(view, width, height);
  const anchor = { x: 610, y: 380 };
  const before = screenToWorld(anchor.x, anchor.y, view, width, height);
  zoomExpandedView(view, 1.4, anchor.x, anchor.y, width, height);
  const after = screenToWorld(anchor.x, anchor.y, view, width, height);
  assert.ok(near(before.x, after.x, 1e-6));
  assert.ok(near(before.z, after.z, 1e-6));
  zoomExpandedView(view, 1000, width / 2, height / 2, width, height);
  assert.equal(view.zoom, EXPANDED_MAX_ZOOM);
  zoomExpandedView(view, 0.0001, width / 2, height / 2, width, height);
  assert.equal(view.zoom, EXPANDED_MIN_ZOOM);
  assert.equal(view.centerX, (TOWN_MAP_BOUNDS.minX + TOWN_MAP_BOUNDS.maxX) / 2);

  // Panning clamps so the map bounds keep covering the viewport at high zoom.
  view.zoom = 2;
  panExpandedView(view, 100000, 100000, width, height);
  const scale = mapScale(width, height, view);
  const halfWidth = width / (2 * scale);
  const halfHeight = height / (2 * scale);
  assert.ok(view.centerX >= TOWN_MAP_BOUNDS.minX + halfWidth - 1e-6);
  assert.ok(view.centerX <= TOWN_MAP_BOUNDS.maxX - halfWidth + 1e-6);
  assert.ok(view.centerZ >= TOWN_MAP_BOUNDS.minZ + halfHeight - 1e-6);
  assert.ok(view.centerZ <= TOWN_MAP_BOUNDS.maxZ - halfHeight + 1e-6);
  panExpandedView(view, -100000, -100000, width, height);
  assert.ok(view.centerX <= TOWN_MAP_BOUNDS.maxX - halfWidth + 1e-6);
  assert.ok(view.centerZ <= TOWN_MAP_BOUNDS.maxZ - halfHeight + 1e-6);

  resetExpandedView(view);
  assert.equal(view.zoom, EXPANDED_MIN_ZOOM);
  assert.equal(view.centerX, (TOWN_MAP_BOUNDS.minX + TOWN_MAP_BOUNDS.maxX) / 2);
  assert.equal(view.centerZ, (TOWN_MAP_BOUNDS.minZ + TOWN_MAP_BOUNDS.maxZ) / 2);

  recenterExpandedView(view, { x: 0, z: 12 }, width, height);
  assert.ok(view.zoom >= RECENTER_ZOOM);
  assert.ok(near(view.centerX, 0, 1e-6));
  assert.ok(near(view.centerZ, 12, 1e-6));
  const playerScreen = worldToScreen(0, 12, view, width, height);
  assert.ok(near(playerScreen.x, width / 2, 1e-6));
  assert.ok(near(playerScreen.y, height / 2, 1e-6));

  // A recenter near the world edge is clamped but still keeps the player visible.
  recenterExpandedView(view, { x: 102, z: 72 }, width, height);
  const edgeScreen = worldToScreen(102, 72, view, width, height);
  assert.ok(edgeScreen.x >= 0 && edgeScreen.x <= width);
  assert.ok(edgeScreen.y >= 0 && edgeScreen.y <= height);

  resetExpandedView(view);
  const mobilePins = expandedMapPins(ATTRACTIONS, view, 320, 360);
  for (const pin of mobilePins) {
    assert.ok(pin.x >= 0 && pin.x <= 320);
    assert.ok(pin.y >= 0 && pin.y <= 360);
  }
  const desktopPins = expandedMapPins(ATTRACTIONS, createMapView(TOWN_MAP_BOUNDS), 900, 600);
  const target = desktopPins.find((pin) => pin.id === "rivet-works");
  assert.ok(target);
  assert.equal(pickMapPin(desktopPins, target.x, target.y), "rivet-works");
  const offset = 20;
  const touchNear = Math.hypot(offset, 13);
  assert.ok(touchNear < MAP_TOUCH_RADIUS);
  assert.equal(pickMapPin(desktopPins, target.x + offset, target.y + 13), "rivet-works");
  assert.equal(pickMapPin(desktopPins, target.x + MAP_TOUCH_RADIUS + 2, target.y), null);

  // Selecting a map pin updates navigation and never teleports the player or moves the POI.
  const nav = createNavigationState();
  const playerPos = { x: 0, z: 15 };
  const beforeEntrance = { ...getAttraction("rivet-works").entrance };
  const pin = desktopPins.find((item) => item.id === "rivet-works");
  const selected = pickMapPin(desktopPins, pin.x + 12, pin.y - 9);
  assert.equal(selected, "rivet-works");
  assert.equal(selectAttraction(nav, selected), true);
  assert.equal(setWaypoint(nav, selected), true);
  assert.equal(nav.selectedId, "rivet-works");
  assert.equal(nav.waypointId, "rivet-works");
  assert.deepEqual(playerPos, { x: 0, z: 15 });
  assert.deepEqual(getAttraction("rivet-works").entrance, beforeEntrance);
  assert.equal(cancelWaypoint(nav), true);
  assert.equal(nav.waypointId, null);
});

test("compact minimap rotates with the camera and keeps map pins finite for both desktop and mobile smoke sizes", () => {
  const player = { x: 0, z: 0 };
  const center = compactMapPoint(0, 0, { x: 0, z: 0 }, Math.PI);
  assert.equal(center.x, 120);
  assert.equal(center.y, 120);

  const northTarget = compactMapPoint(0, -10, player, Math.PI);
  assert.ok(northTarget.x === 120 && northTarget.y < 120);
  const southFacingNorthTarget = compactMapPoint(0, -10, player, 0);
  assert.ok(southFacingNorthTarget.x === 120 && southFacingNorthTarget.y > 120);
  const eastTarget = compactMapPoint(10, 0, player, Math.PI);
  assert.ok(eastTarget.x > 120 && eastTarget.y === 120);

  const pins = compactMapPins(ATTRACTIONS, player, Math.PI);
  assert.equal(pins.length, ATTRACTIONS.length);
  for (const pin of pins) {
    assert.ok(Number.isFinite(pin.x) && Number.isFinite(pin.y));
    assert.ok(pin.id);
  }

  const { ctx, calls } = fakeContext();
  const nav = createNavigationState();
  setWaypoint(nav, "rivet-works");
  const compactPins = [];
  drawCompactMap(ctx, {
    size: 240,
    scale: 1.75,
    player: { pos: player, yaw: Math.PI },
    cameraYaw: Math.PI,
    nav,
    winter: true,
    trainCars: [{ x: 10, z: 20 }],
    others: [{ x: -10, z: 5 }],
    attractions: ATTRACTIONS,
    pins: compactPins,
  });
  assert.equal(compactPins.length, ATTRACTIONS.length);
  assert.ok(calls.fillText.some((entry) => entry.text === "G"));
  assert.ok(calls.fillText.some((entry) => entry.text === "R"));
  assert.ok(calls.lineDashes.some((dash) => dash.length === 2 && dash[0] === 4 && dash[1] === 4));
  assert.ok(calls.strokes > 0);
});

test("expanded map renderer paints readable names, heading, north marker and waypoint line at desktop and mobile sizes", () => {
  for (const [width, height, winter] of [[900, 600, false], [320, 360, true]]) {
    const { ctx, calls } = fakeContext();
    const nav = createNavigationState();
    selectAttraction(nav, "rivet-works");
    setWaypoint(nav, "rivet-works");
    const pins = [];
    drawExpandedMap(ctx, {
      width,
      height,
      bounds: TOWN_MAP_BOUNDS,
      view: createMapView(TOWN_MAP_BOUNDS),
      player: { pos: { x: 0, z: 15 }, yaw: Math.PI },
      nav,
      winter,
      trainCars: [{ x: 10, z: 20 }],
      others: [{ x: -10, z: 5 }],
      attractions: ATTRACTIONS,
      pins,
    });
    assert.equal(pins.length, ATTRACTIONS.length);
    const labels = calls.fillText.map((entry) => entry.text);
    assert.ok(labels.includes("Grommet's Grooves"));
    assert.ok(labels.includes("Rivet Works"));
    assert.ok(labels.includes("N"));
    assert.ok(calls.lineDashes.some((dash) => dash.length === 2 && dash[0] === 8 && dash[1] === 6));
    assert.ok(calls.arcs.some((arc) => arc.x > 0 && arc.x < width && arc.y > 0 && arc.y < height));
    assert.ok(calls.saves >= 2 && calls.restores >= 2);
    assert.ok(calls.lines.length >= 8);
  }
});
