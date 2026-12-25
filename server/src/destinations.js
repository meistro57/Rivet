// filename: server/src/destinations.js
// Allowlisted in-town destinations shared by Discord navigation commands and
// documented against the client attraction registry. Never build deep links
// from arbitrary user input.

export const RIVET_DESTINATIONS = Object.freeze([
  Object.freeze({
    id: "grommet-grooves",
    name: "Grommet's Grooves",
    purpose: "Browse and listen to the authorized Hive music library from the storefront speakers.",
  }),
  Object.freeze({
    id: "rivet-works",
    name: "Rivet Works",
    purpose: "Browse Rivet issues and submit a reviewed bug report or feature idea.",
  }),
]);

export const RIVET_DESTINATION_IDS = Object.freeze(
  RIVET_DESTINATIONS.map((destination) => destination.id),
);

export function findDestination(id) {
  return RIVET_DESTINATIONS.find((destination) => destination.id === id) ?? null;
}

/**
 * Returns a role-gated town deep link (`#poi=<allowlisted-id>`). The link only
 * selects a map waypoint; it never bypasses login, Discord role checks or
 * teleports the player.
 */
export function destinationDeepLink(townUrl, id) {
  const destination = findDestination(id);
  if (!destination) return null;
  let url;
  try {
    url = new URL(townUrl);
  } catch {
    return null;
  }
  url.hash = `poi=${destination.id}`;
  return url.toString();
}
