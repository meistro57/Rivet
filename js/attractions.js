// filename: js/attractions.js
// Stable world attraction registry and non-teleporting waypoint logic shared
// by map pins, proximity prompts, kiosk routing and Discord deep links.

import { CONSTRUCTION_PLOT } from "./plot.js";
import { PIT_STAND, PLATFORM } from "./pit-core.js";
import { LAB, STAND } from "./vortex-core.js";
import { TRAIL } from "./trail-core.js";
import { FOUNDRY } from "./foundry-core.js";
import { THEATRE } from "./theatre-core.js";
import { ARCADE } from "./arcade-core.js";
import { HIVE_VENUES } from "./hive-venues-core.js";
import { PUBLIC_WORKS, publicWorksAttraction } from "./public-works-core.js";
import { GROMMET_GROOVES_INTERIOR, localToWorld } from "./interior-core.js";

const GROM_VENUE = HIVE_VENUES["grommet-grooves"];
const GROM_COUNTER = localToWorld(GROMMET_GROOVES_INTERIOR, {
  x: GROM_VENUE.anchor.x,
  z: GROM_VENUE.anchor.z,
});

const TOWN_ATTRACTIONS = Object.freeze([
  Object.freeze({
    id: "grommet-grooves",
    name: "Grommet's Grooves",
    purpose: "Browse the Hive library and hear the shop speakers.",
    kind: "music",
    color: "#c8452c",
    entrance: Object.freeze({ x: -20.6, y: 0.15, z: -35.5 }),
    front: Object.freeze({ x: -20.6, z: -38.42 }),
    speaker: Object.freeze({ x: -20.6, y: 4.05, z: -38.28 }),
    facing: 0,
    signY: 4.75,
    promptRadius: 3.2,
    arrivalRadius: 2.6,
  }),
  Object.freeze({
    id: "rivet-works",
    name: "Rivet Works",
    purpose: "Browse issues and submit a reviewed report or idea.",
    kind: "works",
    color: "#31597a",
    entrance: Object.freeze({ x: 11.3, y: 0.15, z: 35.5 }),
    front: Object.freeze({ x: 11.3, z: 38.42 }),
    speaker: Object.freeze({ x: 11.3, y: 4.05, z: 38.28 }),
    facing: Math.PI,
    signY: 4.75,
    promptRadius: 3.2,
    arrivalRadius: 2.6,
  }),
  Object.freeze({
    id: "town-hall",
    name: "Town Hall",
    purpose: "Noticeboard, consented feedback journal and resident profile controls.",
    kind: "community",
    color: "#2f6f5c",
    entrance: Object.freeze({ x: 11.3, y: 0.15, z: -35.5 }),
    front: Object.freeze({ x: 11.3, z: -38.42 }),
    speaker: Object.freeze({ x: 11.3, y: 4.05, z: -38.28 }),
    facing: 0,
    signY: 4.75,
    promptRadius: 3.4,
    arrivalRadius: 2.6,
  }),
  Object.freeze({
    id: "test-plot",
    name: "Experimental Test Plot",
    purpose: "Build with the approved kit on a protected experimental plot.",
    kind: "plot",
    color: "#a8523c",
    entrance: Object.freeze({ x: CONSTRUCTION_PLOT.center.x, y: 0.15, z: CONSTRUCTION_PLOT.center.z + 5.2 }),
    front: Object.freeze({ x: CONSTRUCTION_PLOT.center.x, z: CONSTRUCTION_PLOT.center.z + 4.4 }),
    speaker: Object.freeze({ x: CONSTRUCTION_PLOT.center.x, y: 2.2, z: CONSTRUCTION_PLOT.center.z + 4.4 }),
    facing: 0,
    signY: 2.7,
    promptRadius: 3.6,
    arrivalRadius: 2.8,
  }),
]);

/** Places that only exist when their feature is switched on. */
export const OPTIONAL_ATTRACTIONS = Object.freeze([
  Object.freeze({
    id: "vortex-lab",
    feature: "VORTEX_LAB",
    name: "Ohm's Vortex Lab",
    purpose: "Work the levers and build a tornado in a glass chamber.",
    prompt: "work the controls at Ohm's Vortex Lab",
    kind: "lab",
    color: "#5d5aa8",
    entrance: Object.freeze({ x: STAND.x, y: LAB.floor, z: STAND.z }),
    arrivalRadius: 3,
  }),
  Object.freeze({
    id: "blast-pit",
    feature: "BLAST_PIT",
    name: "The Blast Pit",
    purpose: "Throw cartoon dynamite in a hole and make it a bigger hole.",
    prompt: "throw dynamite in the Blast Pit",
    kind: "pit",
    color: "#a4552b",
    entrance: Object.freeze({ x: PIT_STAND.x, y: PLATFORM.floor, z: PIT_STAND.z }),
    arrivalRadius: 3,
  }),
  Object.freeze({
    id: TRAIL.id,
    feature: TRAIL.feature,
    name: TRAIL.name,
    purpose: "Follow the creek through the woods to a waterfall, pool and overlook.",
    prompt: "read the Whispering Creek Trail guide",
    kind: "trail",
    color: TRAIL.color,
    entrance: Object.freeze({ ...TRAIL.trailhead }),
    arrivalRadius: 3.4,
    mapPoints: Object.freeze([Object.freeze({ ...TRAIL.overlook }), Object.freeze({ ...TRAIL.waterfall })]),
  }),
  Object.freeze({
    id: FOUNDRY.id,
    feature: FOUNDRY.feature,
    name: FOUNDRY.name,
    purpose: "See original wooden and stone assets with live LOD and streaming diagnostics.",
    prompt: "open the Asset Foundry diagnostics",
    kind: FOUNDRY.kind,
    color: FOUNDRY.color,
    entrance: Object.freeze({ ...FOUNDRY.entrance }),
    arrivalRadius: FOUNDRY.arrivalRadius,
  }),
  Object.freeze({
    id: THEATRE.id,
    feature: THEATRE.feature,
    name: THEATRE.name,
    purpose: "Step into the steampunk auditorium and watch the mock Choir performance.",
    prompt: "open the Mechanical Theatre director controls",
    kind: THEATRE.kind,
    color: THEATRE.color,
    entrance: Object.freeze({ ...THEATRE.entrance }),
    arrivalRadius: THEATRE.arrivalRadius,
  }),
  publicWorksAttraction(PUBLIC_WORKS),
  Object.freeze({
    id: "grommet-counter",
    feature: "HIVE_VENUES",
    name: "Grommet's counter",
    purpose: "Open a private venue conversation with Grommet [AI] about the approved music library.",
    prompt: "talk to Grommet at the counter",
    kind: "converse",
    venueId: "grommet-grooves",
    color: "#2f6f5c",
    entrance: Object.freeze({
      x: GROM_COUNTER.x,
      y: GROMMET_GROOVES_INTERIOR.origin.y + GROMMET_GROOVES_INTERIOR.floorY,
      z: GROM_COUNTER.z,
    }),
    promptRadius: 3.2,
    arrivalRadius: 1.5,
  }),
  Object.freeze({
    id: ARCADE.id,
    feature: ARCADE.feature,
    name: ARCADE.name,
    purpose: "Step into the retro-futuristic arcade, browse approved games and meet up with friends.",
    prompt: "open Meistro's Circus Arcade catalog",
    kind: ARCADE.kind,
    color: ARCADE.color,
    entrance: Object.freeze({ ...ARCADE.entrance }),
    arrivalRadius: ARCADE.arrivalRadius,
  }),
]);

/** Everywhere that's open in this town. Live: read it when you need it. */
export let ATTRACTIONS = TOWN_ATTRACTIONS;
/** Opens the optional places `isOn(feature)` allows. Call before building the world or the map. */
export function openAttractions(isOn) {
  const extra = OPTIONAL_ATTRACTIONS.filter((a) => isOn(a.feature));
  ATTRACTIONS = extra.length ? Object.freeze([...TOWN_ATTRACTIONS, ...extra]) : TOWN_ATTRACTIONS;
  return extra;
}

export const ATTRACTION_IDS = Object.freeze(TOWN_ATTRACTIONS.map((a) => a.id));

export function getAttraction(id) {
  return ATTRACTIONS.find((a) => a.id === id) ?? null;
}

export function distanceToAttraction(id, pos) {
  const attraction = getAttraction(id);
  if (!attraction || !pos) return Infinity;
  return Math.hypot(attraction.entrance.x - pos.x, attraction.entrance.z - pos.z);
}

export function nearestAttraction(pos, { radius = Infinity, ignoreId = null } = {}) {
  let best = null;
  let bestDistance = radius;
  for (const attraction of ATTRACTIONS) {
    if (attraction.id === ignoreId) continue;
    const distance = distanceToAttraction(attraction.id, pos);
    if (distance <= bestDistance) {
      best = attraction;
      bestDistance = distance;
    }
  }
  return best ? { attraction: best, distance: bestDistance } : null;
}

export const promptAttraction = (pos) => {
  const hit = nearestAttraction(pos, { radius: 3.2 });
  return hit ? hit.attraction : null;
};

export function createNavigationState() {
  return { selectedId: null, waypointId: null };
}

export function selectAttraction(nav, id) {
  if (!getAttraction(id)) {
    nav.selectedId = null;
    return false;
  }
  nav.selectedId = id;
  return true;
}

export function setWaypoint(nav, id) {
  if (!getAttraction(id)) return false;
  nav.selectedId = id;
  nav.waypointId = id;
  return true;
}

export function cancelWaypoint(nav) {
  const had = nav.waypointId !== null;
  nav.waypointId = null;
  return had;
}

export function updateWaypoint(nav, pos) {
  if (!nav.waypointId) return null;
  const attraction = getAttraction(nav.waypointId);
  if (!attraction) {
    nav.waypointId = null;
    return null;
  }
  const distance = distanceToAttraction(attraction.id, pos);
  if (distance <= attraction.arrivalRadius) {
    nav.waypointId = null;
    return { arrived: attraction, distance };
  }
  return { attraction, distance };
}

/** Clockwise heading from the player to an attraction, in radians from +z. */
export function bearingToAttraction(id, pos) {
  const attraction = getAttraction(id);
  if (!attraction || !pos) return 0;
  return Math.atan2(attraction.entrance.x - pos.x, attraction.entrance.z - pos.z);
}

/** Clockwise CSS arrow rotation in degrees, relative to camera yaw. */
export function waypointArrowDegrees(id, pos, cameraYaw) {
  const target = bearingToAttraction(id, pos);
  let degrees = (-(target - cameraYaw) * 180) / Math.PI;
  degrees = ((degrees + 180) % 360 + 360) % 360 - 180;
  return degrees === -180 ? 180 : degrees;
}

export function parseDestinationHash(hash) {
  if (typeof hash !== "string" || !hash.startsWith("#")) return null;
  const params = new URLSearchParams(hash.slice(1));
  const id = params.get("poi");
  return id && getAttraction(id) ? id : null;
}
