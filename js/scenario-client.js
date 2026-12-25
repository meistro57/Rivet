// filename: js/scenario-client.js
// Client-visible authored scenario labels (no hidden solution logic).

export const SCENARIO_CARTRIDGE = Object.freeze({
  id: "hidden-cavern",
  version: 1,
  title: "The Hidden Cavern",
  clues: Object.freeze([
    Object.freeze({ id: "lantern-mark", title: "Lantern tally" }),
    Object.freeze({ id: "chalk-map", title: "Chalk map" }),
  ]),
});
