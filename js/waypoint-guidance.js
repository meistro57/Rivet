// filename: js/waypoint-guidance.js
// Camera-relative waypoint bearing math and HUD guidance text. Pure functions
// so bearing sign, wraparound, behind-camera and arrival behavior stay tested.

import { bearingToAttraction, distanceToAttraction, getAttraction } from "./attractions.js";

const DEGREES = 180 / Math.PI;
const RADIANS = Math.PI / 180;

export const BEHIND_ANGLE_DEGREES = 135;
export const HINT_DEADZONE_DEGREES = 18;

/** Normalize an angle to (-180, 180], keeping exact opposite at +180. */
export function normalizeDegrees(degrees) {
  if (!Number.isFinite(degrees)) return 0;
  let value = ((degrees + 180) % 360 + 360) % 360 - 180;
  if (value === -180) value = 180;
  return value;
}

/**
 * Bearing to a destination relative to the camera in degrees.
 * Positive values are to the screen left; negative values are to the right.
 */
export function relativeBearingDegrees(id, pos, cameraYaw) {
  if (!getAttraction(id) || !pos) return 0;
  return normalizeDegrees((bearingToAttraction(id, pos) - cameraYaw) * DEGREES);
}

/** Clockwise CSS rotation for an up-pointing arrow; negated because +x is left. */
export function arrowRotationDegrees(relativeDegrees) {
  return normalizeDegrees(-relativeDegrees);
}

export function waypointHint(relativeDegrees) {
  if (Math.abs(relativeDegrees) > BEHIND_ANGLE_DEGREES) return "Behind you — turn around";
  if (relativeDegrees > HINT_DEADZONE_DEGREES) return "Bear left";
  if (relativeDegrees < -HINT_DEADZONE_DEGREES) return "Bear right";
  return "Straight ahead";
}

/** Fill a reusable guidance object without allocating per HUD update. */
export function fillWaypointGuidance(out, id, pos, cameraYaw) {
  const attraction = getAttraction(id);
  if (!attraction || !pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return null;
  const relativeDegrees = relativeBearingDegrees(attraction.id, pos, cameraYaw);
  const distance = distanceToAttraction(attraction.id, pos);
  const behind = Math.abs(relativeDegrees) > BEHIND_ANGLE_DEGREES;
  out.id = attraction.id;
  out.name = attraction.name;
  out.distance = distance;
  out.meters = Number.isFinite(distance) ? Math.max(0, Math.round(distance)) : 0;
  out.distanceText = `${out.meters} m`;
  out.relativeDegrees = relativeDegrees;
  out.arrowDegrees = arrowRotationDegrees(relativeDegrees);
  out.behind = behind;
  out.arrived = distance <= attraction.arrivalRadius;
  out.hint = waypointHint(relativeDegrees);
  out.ariaLabel = `${attraction.name}, ${out.meters} metres${behind ? ", behind you" : ""}`;
  out.directBearing = true;
  return out;
}

export function waypointGuidance(id, pos, cameraYaw) {
  return fillWaypointGuidance({}, id, pos, cameraYaw);
}

export const radiansToDegrees = (radians) => radians * DEGREES;
export const degreesToRadians = (degrees) => degrees * RADIANS;
