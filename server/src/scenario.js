// filename: server/src/scenario.js
// First authored surprise scenario cartridge: a hidden cavern beneath the
// Experimental Laboratory test plot. This is typed/versioned metadata plus
// bounded discovery/clue state - never arbitrary scripts or hidden monitoring.

export const SCENARIO_ID = "hidden-cavern";
export const SCENARIO_VERSION = 1;
export const SCENARIO_GRAMMAR_VERSION = "soulsmith-7d-v1";

export const SCENARIO_CARTRIDGE = Object.freeze({
  id: SCENARIO_ID,
  version: SCENARIO_VERSION,
  title: "The Hidden Cavern",
  summary: "A strange hatch appears near the test plot during unsettled weather.",
  grammarVersion: SCENARIO_GRAMMAR_VERSION,
  triggers: Object.freeze({
    weather: Object.freeze(["fog", "thunder"]),
    minResidents: 1,
    timeOfDay: null,
  }),
  discoveryText:
    "The hatch opens onto a damp chalk stair descending beneath the town. Cool air carries the smell of old rail ballast and a faint lantern glow.",
  clues: Object.freeze([
    Object.freeze({
      id: "lantern-mark",
      title: "Lantern tally",
      text: "A brass lantern mark has been scratched into the chalk beside the stair: two rings and a chevron.",
    }),
    Object.freeze({
      id: "chalk-map",
      title: "Chalk map",
      text: "A chalk map shows the old rail loop passing just above the cavern roof, with a dotted line toward the market.",
    }),
  ]),
  completionText:
    "The chalk marks line up with the old rail loop. Residents have mapped the hidden cavern beneath the test plot.",
  publicNotice:
    "A hidden cavern was discovered beneath the Experimental Laboratory test plot. Its chalk clues are now part of the town chronicle.",
});

const DISCOVERY = ["hidden hatch", "strange stair", "sealed cellar", "chalk tunnel", "old well"];
const PLACE = ["test plot", "under the basement", "beneath the market", "by the old rail loop"];
const INTENSITY = ["quiet", "uncanny", "storm-lit", "echoing"];
const RARITY = ["uncommon", "rare", "singular"];
const PRESENCE = ["solo", "companion", "small group"];
const ENERGY = ["still", "humming", "thrumming"];
const TURN = ["revelation", "warning", "invitation"];

function hashString(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function pick(list, seed, salt) {
  let value = (seed ^ Math.imul(salt + 1, 0x9e3779b9)) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d) >>> 0;
  value ^= value >>> 15;
  return list[(value >>> 0) % list.length]; // ^ leaves a signed number, and list[-2] is undefined
}

/** SoulSmith-inspired fictional seven-dimensional seeded encounter metadata. */
export function deriveSevenDimensions({ seed, weatherType = "fog", now = Date.now() } = {}) {
  const numeric = (hashString(`${SCENARIO_ID}|${seed}|${weatherType}`) ^ Math.floor(now / 60000)) >>> 0;
  return {
    version: SCENARIO_GRAMMAR_VERSION,
    discovery: pick(DISCOVERY, numeric, 1),
    place: pick(PLACE, numeric, 2),
    intensity: weatherType === "thunder" ? "storm-lit" : pick(INTENSITY, numeric, 3),
    rarity: pick(RARITY, numeric, 4),
    presence: pick(PRESENCE, numeric, 5),
    energy: pick(ENERGY, numeric, 6),
    turn: pick(TURN, numeric, 7),
  };
}

export function createScenarioState({ seed = null } = {}) {
  return {
    id: SCENARIO_ID,
    version: SCENARIO_VERSION,
    status: "idle", // idle | active | paused | completed
    armed: false,
    seed,
    dimensions: null,
    startedAt: null,
    completedAt: null,
    discovered: {}, // residentId -> timestamp
    clues: {}, // residentId -> [clueId]
    globalClues: [],
    publicNoticeId: null,
    history: [],
  };
}

export function scenarioTriggerMatches(state, weather, { activeResidents = 1 } = {}) {
  if (!state || state.status !== "idle" || state.armed !== true) return false;
  const triggers = SCENARIO_CARTRIDGE.triggers;
  if (!triggers.weather.includes(weather?.type)) return false;
  if (activeResidents < triggers.minResidents) return false;
  return true;
}

export function scenarioPreview({ seed = "preview", now = Date.now(), weatherType = "fog" } = {}) {
  return {
    id: SCENARIO_CARTRIDGE.id,
    version: SCENARIO_CARTRIDGE.version,
    title: SCENARIO_CARTRIDGE.title,
    summary: SCENARIO_CARTRIDGE.summary,
    grammarVersion: SCENARIO_GRAMMAR_VERSION,
    triggers: SCENARIO_CARTRIDGE.triggers,
    dimensions: deriveSevenDimensions({ seed, weatherType, now }),
    clueIds: SCENARIO_CARTRIDGE.clues.map((clue) => clue.id),
  };
}

/** Never expose clue solutions or hidden state before a resident discovers it. */
export function scenarioPublicView(state, residentId, weatherType = null) {
  const base = {
    id: SCENARIO_CARTRIDGE.id,
    version: SCENARIO_CARTRIDGE.version,
    status: state.status,
    armed: state.status === "idle" ? state.armed === true : false,
    discoveryRadius: 2.7,
    hatch: { x: 3.4, z: -34.2 },
  };
  if (state.status === "idle") return base;
  const discoveredByYou = Boolean(residentId && state.discovered?.[residentId]);
  const found = new Set(residentId ? state.clues?.[residentId] ?? [] : []);
  const globalClues = new Set(state.globalClues ?? []);
  const view = {
    ...base,
    startedAt: state.startedAt,
    completedAt: state.completedAt ?? null,
    discoveredByYou,
    discoveredCount: Object.keys(state.discovered ?? {}).length,
    globalClues: [...globalClues],
    dimensions: state.dimensions,
  };
  if (discoveredByYou) {
    view.discoveryText = SCENARIO_CARTRIDGE.discoveryText;
    view.clues = SCENARIO_CARTRIDGE.clues.map((clue) => ({
      id: clue.id,
      title: clue.title,
      text: globalClues.has(clue.id) || found.has(clue.id) ? clue.text : null,
      foundByYou: found.has(clue.id),
      foundGlobally: globalClues.has(clue.id),
    }));
  }
  if (state.status === "completed") {
    view.completionText = SCENARIO_CARTRIDGE.completionText;
  }
  return view;
}

export function scenarioNotice(state) {
  return SCENARIO_CARTRIDGE.publicNotice;
}
