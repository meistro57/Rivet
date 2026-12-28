// filename: js/mine-core.js
// The Diggings: an optional branch of the Hidden Cavern, off the landing and on
// the far side from the crystal puzzle. Where things are, and what you can do
// from where you stand. No graphics and no rules: the world service decides
// what a swing earns (server/src/mine.js), and tests keep the two lists in step.

import { CAVERN_SHAPES, toLocal } from "./cavern-core.js";

const room = (id, x, z, r, h) => Object.freeze({ id, x, z, r, h });
const tunnel = (id, x0, z0, x1, z1, r, h) => Object.freeze({ id, x0, z0, x1, z1, r, h });

const DIGGINGS = room("diggings", 20, 4, 7, 6);
const POCKET = room("pocket", 40, -1, 5, 5);
const GALLERY = room("gallery", 27, 25, 6, 6.5);

export const MINE_SHAPES = Object.freeze([
  tunnel("mine-cut", 4, -1, 13.5, 2, 2.1, 4.2),
  DIGGINGS,
  tunnel("crosscut", 26, 2.5, 35.5, 0, 2, 4),
  POCKET,
  tunnel("drift", 22, 10, 25, 19.5, 2, 4),
  GALLERY,
]);
export const CAVERN_WITH_MINE = Object.freeze([...CAVERN_SHAPES, ...MINE_SHAPES]);

/** Prompts always name the material, so colour is never the only cue. */
export const MATERIALS = Object.freeze({
  coal: Object.freeze({ name: "Coal", color: "#4a4f5c", glow: "#8d97ad" }),
  copper: Object.freeze({ name: "Copper", color: "#d9713a", glow: "#ff9a5c" }),
  iron: Object.freeze({ name: "Iron", color: "#a9b4bd", glow: "#dbe6ee" }),
  gold: Object.freeze({ name: "Gold", color: "#ffc23a", glow: "#ffdf7a" }),
  crystal: Object.freeze({ name: "Crystal", color: "#a68bff", glow: "#cfc0ff" }),
});

const vein = (id, material, hits, seal, at, degrees) => {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const out = at.r - 0.9;
  return Object.freeze({
    id, material, hits, seal,
    x: at.x + c * out,
    z: at.z + s * out,
    // Loot lands a step towards the middle of the room.
    drop: Object.freeze({ x: at.x + c * (out - 1.7), z: at.z + s * (out - 1.7) }),
    yaw: Math.atan2(-c, -s),
  });
};
export const VEINS = Object.freeze([
  vein("coal-1", "coal", 3, null, DIGGINGS, 128),
  vein("coal-2", "coal", 3, null, DIGGINGS, 232),
  vein("copper-1", "copper", 4, null, DIGGINGS, 160),
  vein("copper-2", "copper", 4, null, DIGGINGS, 310),
  vein("iron-1", "iron", 5, null, DIGGINGS, 271),
  vein("iron-2", "iron", 5, "crosscut", POCKET, 290),
  vein("iron-3", "iron", 5, "crosscut", POCKET, 70),
  vein("gold-1", "gold", 6, "crosscut", POCKET, 0),
  vein("gold-2", "gold", 6, "gallery", GALLERY, 330),
  vein("crystal-1", "crystal", 8, "gallery", GALLERY, 60),
  vein("crystal-2", "crystal", 8, "gallery", GALLERY, 140),
]);

/** A cracked wall across a tunnel. `dx, dz` points inwards, the way it opens. */
const seal = (id, name, s, along) => {
  const t = MINE_SHAPES.find((m) => m.id === s);
  const len = Math.hypot(t.x1 - t.x0, t.z1 - t.z0);
  return Object.freeze({
    id, name,
    x: t.x0 + (t.x1 - t.x0) * along,
    z: t.z0 + (t.z1 - t.z0) * along,
    dx: (t.x1 - t.x0) / len,
    dz: (t.z1 - t.z0) / len,
  });
};
export const SEALS = Object.freeze([
  seal("crosscut", "crosscut", "crosscut", 0.42),
  seal("gallery", "gallery drift", "drift", 0.42),
]);

export const STALL = Object.freeze({ x: 23.8, z: 7.4, yaw: Math.PI + 0.85 });
export const MINE_SIGN = Object.freeze({ x: 5.4, z: -0.55 });
/** The painted ring around a lit seal. Nobody is hurt inside it; it just says where the show is. */
export const BLAST_RADIUS = 4.5;

export const OFFERS = Object.freeze([
  Object.freeze({ id: "metal", cost: Object.freeze({ copper: 4, iron: 2 }) }),
  Object.freeze({ id: "coal", cost: Object.freeze({ coal: 10 }) }),
  Object.freeze({ id: "gold", cost: Object.freeze({ gold: 2 }) }),
]);

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const find = (list, id) => list?.find((x) => x.id === id);

export const bagCount = (bag = {}) => Object.keys(MATERIALS).reduce((n, m) => n + (bag[m] || 0), 0);

/** "closed", "lit" or "open", as of `now` on the service's clock. Closed when in doubt. */
export function sealStatus(view, id, now) {
  const s = view?.available ? find(view.seals, id) : null;
  if (!s || !s.opensAt || now >= s.closesAt) return "closed";
  return now < s.opensAt ? "lit" : "open";
}

/** A vein as of `now`: grown back once its rest is over. */
export function veinStatus(view, id, now) {
  const v = view?.available ? find(view.veins, id) : null;
  if (!v) return { cycle: 1, hits: 0, resting: false, readyAt: 0 };
  const resting = v.readyAt > now;
  return { cycle: v.cycle, hits: v.readyAt && !resting ? 0 : v.hits, resting, readyAt: v.readyAt };
}

export function dropPlace(drop) {
  return find(VEINS, drop.from)?.drop ?? find(SEALS, drop.from) ?? null;
}

/** Walls for cavernPhysics(): each holds from the outside only, so nobody can be shut in. */
export const sealBarriers = (isOpen) =>
  SEALS.map((s) => ({ x: s.x, z: s.z, dx: s.dx, dz: s.dz, closed: () => !isOpen(s.id) }));

/** The nearest thing you can use in the Diggings, or null. `pos` is in world space. */
export function mineInteraction(pos, view, now) {
  const p = toLocal(pos);
  if (p.x < 8) return null;
  if (view?.available) {
    const drop = view.you.drops.find((d) => {
      const at = dropPlace(d);
      return at && d.readyAt <= now && d.expiresAt > now && dist(at, p) <= 1.9;
    });
    if (drop) return { kind: "drop", drop };
  }
  if (dist(STALL, p) <= 3) return { kind: "stall" };
  let best = null;
  let reach = 2.5;
  for (const v of VEINS) {
    const d = dist(v, p);
    if (d > reach) continue;
    reach = d;
    best = { kind: "vein", vein: v, ...veinStatus(view, v.id, now) };
  }
  if (best) return best;
  for (const s of SEALS) {
    const inwards = (p.x - s.x) * s.dx + (p.z - s.z) * s.dz;
    const status = sealStatus(view, s.id, now);
    if (inwards < 0.4 && dist(s, p) <= 2.6 && status !== "open") return { kind: "seal", seal: s, status };
  }
  return null;
}

/** Words for the prompt button, or null when there is nothing to press. */
export function minePrompt(spot, view, now) {
  if (!spot) return null;
  if (!view?.available) return "see why the mine is shut";
  if (spot.kind === "drop") return `pick up ${spot.drop.amount} ${MATERIALS[spot.drop.material].name.toLowerCase()}`;
  if (spot.kind === "stall") return "trade at the mining supply stall";
  if (spot.kind === "seal") {
    if (spot.status === "lit") return null;
    return view.you.tokens > 0 ? `light the dynamite at the ${spot.seal.name}` : "inspect the cracked rock";
  }
  const name = MATERIALS[spot.vein.material].name.toLowerCase();
  if (spot.resting) return `check the worked-out ${name} vein (${Math.max(1, Math.ceil((spot.readyAt - now) / 60_000))} min)`;
  return `mine the ${name} vein (${spot.hits}/${spot.vein.hits})`;
}

const QUIPS = ["Everybody look casual", "Whose idea was this?", "It says 'ages 4 and up'", "Hats on, please", "Think happy thoughts", "Fingers in ears!"];
/** The countdown line for a lit seal, or null once it has gone off. */
export function fuseText(opensAt, now) {
  const left = Math.ceil((opensAt - now) / 1000);
  return left > 0 ? { left, quip: QUIPS[Math.max(0, QUIPS.length - left)] } : null;
}
