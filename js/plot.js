// filename: js/plot.js
// Client mirror of the protected Experimental Test Plot contract. Kept
// identical to server/src/world-format.js (validated by parity tests).

export const CONSTRUCTION_PLOT = Object.freeze({
  id: "test-plot",
  title: "Experimental Test Plot",
  cellsX: 5,
  cellsZ: 5,
  cellSize: 1.6,
  maxObjects: 15,
  center: Object.freeze({ x: 0, z: -31.5 }),
  baseY: 0.3,
  primitives: Object.freeze({
    floor: Object.freeze({ label: "Floor", w: 1.55, h: 0.12, d: 1.55, color: "#8a7355" }),
    wall: Object.freeze({ label: "Wall", w: 1.55, h: 2.2, d: 0.18, color: "#b9b2a3" }),
    column: Object.freeze({ label: "Column", w: 0.2, h: 2.6, d: 0.2, color: "#5f6b70" }),
    beam: Object.freeze({ label: "Beam", w: 1.55, h: 0.18, d: 0.18, color: "#2f5a4b" }),
    bench: Object.freeze({ label: "Bench", w: 1.55, h: 0.45, d: 0.5, color: "#9a6b3f" }),
    roof: Object.freeze({ label: "Roof", w: 1.55, h: 0.12, d: 1.55, color: "#a8523c" }),
  }),
});

export const CAVERN_HATCH = Object.freeze({ x: 3.4, z: -34.2 });

export function cellCenter(cellX, cellZ) {
  const { center, cellsX, cellsZ, cellSize } = CONSTRUCTION_PLOT;
  return {
    x: center.x + (cellX - (cellsX - 1) / 2) * cellSize,
    z: center.z + (cellZ - (cellsZ - 1) / 2) * cellSize,
  };
}

export function cellLabel(cellX, cellZ) {
  return `${String.fromCharCode(65 + cellX)}${cellZ + 1}`;
}

export function primitiveBox(primitive, rotation = 0) {
  const def = CONSTRUCTION_PLOT.primitives[primitive];
  if (!def) return null;
  const rotated = rotation === 90 || rotation === 270;
  return {
    w: rotated ? def.d : def.w,
    h: def.h,
    d: rotated ? def.w : def.d,
    color: def.color,
    label: def.label,
  };
}
