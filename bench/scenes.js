// filename: bench/scenes.js
// Fixed benchmark cameras, peer placements and device-style render profiles.
// Keep these unchanged between baseline and optimized runs.

export const BENCH_SCENES = [
  {
    id: "square",
    description: "Town square and big tree",
    position: [0, 7, 27],
    target: [0, 3.5, 0],
    focus: [0, 2, 0],
  },
  {
    id: "street",
    description: "Beam Street shop fronts",
    position: [20, 4.2, 72],
    target: [-5, 4, 42],
    focus: [-5, 2, 42],
  },
  {
    id: "edge",
    description: "East edge looking back across town",
    position: [114, 8, 74],
    target: [45, 3, 38],
    focus: [45, 2, 38],
  },
  {
    id: "overview",
    description: "High overview of the whole town",
    position: [0, 88, 128],
    target: [0, 0, 0],
    focus: [0, 0, 0],
  },
];

export const BENCH_PEERS = [1, 4, 16];

export const PEER_SPOTS = [
  [3, 0.2, 6],
  [-4, 0.2, 8],
  [5, 0.2, 12],
  [-7, 0.2, 14],
  [8, 0.2, 18],
  [-10, 0.2, 20],
  [12, 0.2, 4],
  [-12, 0.2, 5],
  [2, 0.2, 20],
  [-2, 0.2, 22],
  [15, 0.2, 12],
  [-15, 0.2, 12],
  [18, 0.2, 22],
  [-18, 0.2, 22],
  [0, 0.2, 17],
  [6, 0.2, 24],
];

export const PEER_LOOKS = [
  { coat: 0, skin: 0, hat: 0 },
  { coat: 1, skin: 1, hat: 1 },
  { coat: 2, skin: 2, hat: 2 },
  { coat: 3, skin: 3, hat: 3 },
];

export const DEVICE_PROFILES = {
  low: { id: "low", pixelRatio: 0.75, shadowMapSize: 512, snowScale: 0.5 },
  medium: { id: "medium", pixelRatio: 1, shadowMapSize: 1024, snowScale: 0.75 },
  high: { id: "high", pixelRatio: 2, shadowMapSize: 2048, snowScale: 1 },
};

export const BENCH_CONSTANTS = {
  width: 1280,
  height: 720,
  fov: 58,
  worldTime: 600, // noon (day = 0.5 in a 1200s town day)
  trainTime: 22,
  month: 11, // always include the December tree and snow
};
