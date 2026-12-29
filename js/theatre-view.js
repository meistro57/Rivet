// filename: js/theatre-view.js
// Draws The Mechanical Theatre (issue #68): the steampunk auditorium shell,
// five animated Choir performers, brass gears, velvet curtains, stained glass,
// balconies, shadow boxes, warm stage lighting, dust motes and quality/culling
// controls. Static architecture is baked into the town's own meshes; moving
// stage machinery, performers and lights live here and are culled by distance.

import * as T from "../vendor/three.js";
import { seeded } from "./cinematic-core.js";
import {
  THEATRE,
  THEATRE_CAST,
  THEATRE_CUES,
  theatreBudget,
  theatreCurtainStep,
  theatreCurtainTarget,
  theatreContains,
  theatreDistance,
  theatreLocalToWorld,
} from "./theatre-core.js";

const { x: OX, y: OY, z: OZ } = THEATRE.origin;
const H = THEATRE.halfWidth;
const INNER = H - 0.6;
const DEPTH = THEATRE.roomDepth;
const CEILING = THEATRE.ceiling;
const WALL = THEATRE.wallHeight;
const STAGE_Y = THEATRE.stageY;
const STAGE_FRONT = THEATRE.stageFrontZ;
const STAGE_BACK = THEATRE.stageBackZ;
const DOOR_HALF = THEATRE.door.width / 2;
const DOOR_TOP = THEATRE.door.height;

const BRICK = 0x8f4536;
const STONE = 0xb9b2a3;
const TEAL = 0x2d554d;
const TEAL_DARK = 0x1f3c38;
const WALNUT = 0x4a2d23;
const WOOD = 0x6b4a30;
const WOOD_LIGHT = 0x8a6336;
const BRASS = 0xc08a35;
const COPPER = 0xb5673a;
const IRON = 0x2f3438;
const SLATE = 0x39424a;
const VELVET = 0x7f2027;
const AMBER = 0xffc46a;

/** Geometry helper: a world-space box from local edges. */
function localBox(x0, x1, y0, y1, z0, z1) {
  return new T.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)).translate(
    OX + (x0 + x1) / 2,
    OY + (y0 + y1) / 2,
    OZ + (z0 + z1) / 2,
  );
}

function localGeo(geometry, x, y, z, ry = 0, rx = 0, rz = 0) {
  if (rx) geometry.rotateX(rx);
  if (ry) geometry.rotateY(ry);
  if (rz) geometry.rotateZ(rz);
  return geometry.translate(OX + x, OY + y, OZ + z);
}
/** Static architecture and collision-free decoration, merged into World's chunk meshes. */
export function theatreVenue() {
  return Object.freeze({
    clear: Object.freeze({ x: OX, z: OZ - 12.4, half: 15 }),
    build(kit) {
      const { add, lamp, sign, solid } = kit;
      const box = (x0, x1, y0, y1, z0, z1, color, mat = "matte") => add(localBox(x0, x1, y0, y1, z0, z1), color, mat);

      // ---------- Outer shell and facade ----------
      for (const s of [-1, 1]) {
        const x0 = s < 0 ? -H - 0.5 : H;
        const x1 = s < 0 ? -H : H + 0.5;
        box(x0, x1, -1.8, WALL, -DEPTH - 1.1, 0.56, BRICK);
        // Stone plinth, cornice and pilasters.
        box(x0 - 0.08 * (s < 0 ? 1 : -1), x1 + 0.08 * (s < 0 ? 1 : -1), -1.8, 0.45, -DEPTH - 0.7, 0.62, STONE);
        box(x0 - 0.1 * (s < 0 ? 1 : -1), x1 + 0.1 * (s < 0 ? 1 : -1), WALL - 0.35, WALL, -DEPTH - 0.8, 0.72, 0x24312f);
        for (const z of [-22, -17, -12, -7, -2]) {
          box(s < 0 ? x0 - 0.16 : x1 - 0.02, s < 0 ? x0 + 0.02 : x1 + 0.16, 0.2, WALL - 0.4, z - 0.35, z + 0.35, COPPER, "steel");
        }
      }
      // Front wall with the tall central doorway left open.
      box(-H - 0.5, -DOOR_HALF, -1.8, WALL, -0.3, 0.56, BRICK);
      box(DOOR_HALF, H + 0.5, -1.8, WALL, -0.3, 0.56, BRICK);
      box(-DOOR_HALF, DOOR_HALF, DOOR_TOP, WALL, -0.3, 0.56, BRICK);
      box(-DOOR_HALF, DOOR_HALF, -1.8, 0.01, -0.3, 0.06, STONE);
      box(-H - 0.5, H + 0.5, -1.8, 0.45, 0.52, 0.68, STONE);
      box(-H - 0.65, H + 0.65, WALL - 0.4, WALL + 0.05, -0.1, 0.85, 0x24312f);
      // Back wall and roof.
      box(-H - 0.5, H + 0.5, -1.8, WALL, -DEPTH - 1.1, -DEPTH, BRICK);
      box(-H - 0.9, H + 0.9, WALL, WALL + 0.32, -DEPTH - 1.35, 0.95, SLATE);
      box(-5.2, 5.2, WALL + 0.32, WALL + 0.95, -DEPTH - 1.7, 0.6, 0x424b53);
      for (const x of [-5.4, 0, 5.4]) {
        box(x - 0.2, x + 0.2, WALL + 0.95, WALL + 1.45, -DEPTH - 1.55, 0.45, 0x4d565e);
        add(localGeo(new T.ConeGeometry(0.28, 0.5, 6), x, WALL + 1.7, -DEPTH - 0.55), BRASS, "steel");
      }
      // Copper vent stacks and pipes along the roof and back.
      for (const [x, z] of [[-7.2, -21], [7.2, -6], [-7.2, -9]]) {
        add(localGeo(new T.CylinderGeometry(0.22, 0.28, 3.2, 8), x, WALL + 2.0, z), COPPER, "steel");
        add(localGeo(new T.CylinderGeometry(0.38, 0.38, 0.16, 8), x, WALL + 3.65, z), BRASS, "steel");
        add(localGeo(new T.ConeGeometry(0.34, 0.35, 8), x, WALL + 3.9, z), IRON, "steel");
      }
      // Brass doorway frame, arch and keystone.
      for (const s of [-1, 1]) {
        box(s * 1.45 - 0.14, s * 1.45 + 0.14, 0, DOOR_TOP + 0.3, 0.48, 0.76, BRASS, "steel");
        box(s * 1.45 - 0.24, s * 1.45 + 0.24, 0, 0.3, 0.4, 0.84, STONE);
        box(s * 1.45 - 0.18, s * 1.45 + 0.18, DOOR_TOP - 0.12, DOOR_TOP + 0.12, 0.46, 0.78, COPPER, "steel");
      }
      add(localGeo(new T.TorusGeometry(1.45, 0.11, 8, 24, Math.PI), 0, DOOR_TOP, 0.62), BRASS, "steel");
      box(-0.24, 0.24, DOOR_TOP + 1.15, DOOR_TOP + 1.72, 0.5, 0.8, BRASS, "steel");
      // Name board.
      box(-4.25, 4.25, 4.82, 5.95, 0.56, 0.72, 0x24312f);
      box(-4.4, 4.4, 5.98, 6.08, 0.5, 0.78, BRASS, "steel");
      box(-4.4, 4.4, 4.7, 4.78, 0.5, 0.78, BRASS, "steel");
      sign({ text: "The Mechanical Theatre", x: OX, y: OY + 5.38, z: OZ + 0.77, w: 7.5, yaw: 0 });

      // Rose window: a ring of glowing coloured petals above the sign.
      const roseY = 7.48;
      add(localGeo(new T.CircleGeometry(1.45, 20), 0, roseY, 0.6), 0x1a242a, "inside");
      const petalColors = [0xe2523a, 0xffb347, 0x3fb59a, 0x4f8fd8, 0xe6c977, 0x8d78d8];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const g = new T.CircleGeometry(0.62, 6, a, Math.PI / 6);
        g.translate(Math.cos(a + Math.PI / 12) * 0.68, Math.sin(a + Math.PI / 12) * 0.68, 0);
        add(localGeo(g, 0, roseY, 0.63), petalColors[i % petalColors.length], "inside");
      }
      add(localGeo(new T.CircleGeometry(0.28, 12), 0, roseY, 0.66), 0xfff0c2, "inside");
      add(localGeo(new T.TorusGeometry(1.42, 0.11, 8, 24), 0, roseY, 0.68), BRASS, "steel");
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI;
        add(localGeo(new T.BoxGeometry(0.07, 2.86, 0.06), 0, roseY, 0.69, 0, 0, a), 0x24312f, "steel");
      }
      // Two tall stained-glass lancets flanking the door.
      for (const s of [-1, 1]) {
        const cx = s * 5.0;
        box(cx - 0.52, cx + 0.52, 1.35, 3.75, 0.56, 0.64, 0x1a242a);
        for (let i = 0; i < 4; i++) {
          const y0 = 1.45 + i * 0.56;
          const col = petalColors[(i + (s > 0 ? 2 : 0)) % petalColors.length];
          box(cx - 0.43, cx + 0.43, y0, y0 + 0.46, 0.64, 0.68, col, "inside");
        }
        box(cx - 0.58, cx + 0.58, 1.28, 1.38, 0.54, 0.72, BRASS, "steel");
        box(cx - 0.58, cx + 0.58, 3.72, 3.82, 0.54, 0.72, BRASS, "steel");
        add(localGeo(new T.CylinderGeometry(0.52, 0.52, 0.06, 12).rotateX(Math.PI / 2), cx, 3.82, 0.62), 0x24312f, "steel");
      }
      // Front apron and two warm entrance lamps.
      box(-3.4, 3.4, -0.04, 0.018, 0.56, 2.3, 0x9a9484);
      for (const s of [-1, 1]) {
        const lx = s * 5.3;
        const lz = 1.9;
        add(localGeo(new T.CylinderGeometry(0.16, 0.24, 0.35, 8), lx, 0.18, lz), IRON, "steel");
        add(localGeo(new T.CylinderGeometry(0.07, 0.1, 3.2, 8), lx, 1.8, lz), IRON, "steel");
        add(localGeo(new T.BoxGeometry(0.46, 0.52, 0.46), lx, 3.55, lz), AMBER, "glow");
        add(localGeo(new T.ConeGeometry(0.38, 0.3, 8), lx, 3.98, lz), IRON, "steel");
        solid(OX + lx - 0.16, OX + lx + 0.16, OY, OY + 3.6, OZ + lz - 0.16, OZ + lz + 0.16);
        lamp(lx + OX, OY, lz + OZ);
      }

      // ---------- Interior shell ----------
      // Wooden auditorium floor with seams.
      box(-INNER, INNER, -0.12, 0.02, -DEPTH, -0.3, WALNUT);
      for (let z = -DEPTH + 1.0; z < -0.5; z += 1.35) {
        box(-INNER + 0.05, INNER - 0.05, 0.02, 0.024, z - 0.035, z + 0.035, 0x3a2119);
      }
      for (let x = -6.5; x <= 6.5; x += 2.6) {
        box(x - 0.03, x + 0.03, 0.02, 0.025, -STAGE_FRONT - 0.5, -0.5, 0x3d241b);
      }
      // Side and back interior wall finishes with wainscot and pilasters.
      for (const s of [-1, 1]) {
        const face = s > 0 ? INNER : -INNER;
        const inner = s > 0 ? INNER - 0.09 : -INNER + 0.09;
        box(Math.min(face, inner), Math.max(face, inner), 0.02, CEILING, -DEPTH, -0.3, TEAL_DARK);
        box(s > 0 ? INNER - 0.16 : -INNER, s > 0 ? INNER : -INNER + 0.16, 0.02, 2.25, -DEPTH, -0.3, WALNUT);
        box(s > 0 ? INNER - 0.2 : -INNER, s > 0 ? INNER : -INNER + 0.2, 2.25, 2.42, -DEPTH, -0.3, BRASS, "steel");
        for (const z of [-22.1, -18.2, -14.3, -10.4, -6.5, -2.6]) {
          box(s > 0 ? INNER - 0.28 : -INNER, s > 0 ? INNER : -INNER + 0.28, 0.02, 7.9, z - 0.2, z + 0.2, WOOD);
          box(s > 0 ? INNER - 0.34 : -INNER, s > 0 ? INNER : -INNER + 0.34, 7.6, 7.95, z - 0.28, z + 0.28, BRASS, "steel");
        }
        // Three stained glass windows above each balcony.
        for (const [i, z] of [-4.8, -8.3, -11.8].entries()) {
          const x0 = s > 0 ? INNER - 0.06 : -INNER;
          const x1 = s > 0 ? INNER : -INNER + 0.06;
          const glassColors = [[0x4f8fd8, 0xe2523a, 0xffb347], [0x3fb59a, 0xe6c977, 0x8d78d8], [0xe2523a, 0x4f8fd8, 0xffb347]];
          for (let row = 0; row < 3; row++) {
            box(x0, x1, 5.45 + row * 0.68, 6.05 + row * 0.68, z - 0.55, z + 0.55, glassColors[i][row], "inside");
          }
          box(s > 0 ? INNER - 0.12 : -INNER, s > 0 ? INNER : -INNER + 0.12, 5.35, 7.58, z - 0.64, z - 0.54, BRASS, "steel");
          box(s > 0 ? INNER - 0.12 : -INNER, s > 0 ? INNER : -INNER + 0.12, 5.35, 7.58, z + 0.54, z + 0.64, BRASS, "steel");
          box(s > 0 ? INNER - 0.12 : -INNER, s > 0 ? INNER : -INNER + 0.12, 7.52, 7.64, z - 0.64, z + 0.64, BRASS, "steel");
        }
        // Balcony floor, fascia, brackets and brass railing.
        const bx0 = s > 0 ? 5.85 : -INNER;
        const bx1 = s > 0 ? INNER : -5.85;
        box(bx0, bx1, 4.06, 4.3, -13.7, -3.3, WOOD);
        box(s > 0 ? 5.78 : -5.95, s > 0 ? 5.94 : -5.78, 4.0, 4.42, -13.7, -3.3, TEAL);
        box(s > 0 ? 5.74 : -5.98, s > 0 ? 5.82 : -5.74, 4.14, 4.26, -13.7, -3.3, BRASS, "steel");
        for (const z of [-13.2, -11.2, -9.2, -7.2, -5.2, -3.8]) {
          box(s > 0 ? 5.65 : -5.95, s > 0 ? 5.95 : -5.65, 3.5, 4.06, z - 0.12, z + 0.12, WOOD);
          add(localGeo(new T.BoxGeometry(0.08, 1.05, 0.08), s * 5.88, 4.82, z), BRASS, "steel");
        }
        box(s > 0 ? 5.82 : -5.96, s > 0 ? 5.94 : -5.82, 5.3, 5.4, -13.7, -3.3, BRASS, "steel");
        box(s > 0 ? 5.82 : -5.96, s > 0 ? 5.94 : -5.82, 4.72, 4.8, -13.7, -3.3, BRASS, "steel");
        // Amber shadow boxes with tiny silhouettes near the stage.
        for (const [i, z] of [-20.9, -18.1].entries()) {
          box(s > 0 ? INNER - 0.42 : -INNER, s > 0 ? INNER : -INNER + 0.42, 3.0, 4.35, z - 0.72, z + 0.72, WOOD);
          box(s > 0 ? INNER - 0.47 : -INNER, s > 0 ? INNER : -INNER + 0.47, 3.12, 4.22, z - 0.6, z + 0.6, 0xffc46a, "inside");
          box(s > 0 ? INNER - 0.51 : -INNER, s > 0 ? INNER : -INNER + 0.51, 3.1, 3.9, z + (i ? 0.1 : -0.2), z + (i ? 0.34 : -0.02), 0x241c19);
          add(localGeo(new T.SphereGeometry(0.11, 8, 6), s * (INNER - 0.54), 3.88, z + (i ? 0.22 : -0.12)), 0x241c19);
          box(s > 0 ? INNER - 0.48 : -INNER, s > 0 ? INNER : -INNER + 0.48, 3.0, 3.06, z - 0.74, z + 0.74, BRASS, "steel");
          box(s > 0 ? INNER - 0.48 : -INNER, s > 0 ? INNER : -INNER + 0.48, 4.3, 4.36, z - 0.74, z + 0.74, BRASS, "steel");
        }
      }
      box(-INNER, INNER, 0.02, CEILING, -DEPTH - 0.03, -DEPTH + 0.06, TEAL_DARK);
      box(-INNER, INNER, 0.02, 2.25, -DEPTH, -DEPTH + 0.16, WALNUT);
      box(-INNER, INNER, 2.25, 2.42, -DEPTH, -DEPTH + 0.2, BRASS, "steel");
      // Front interior finish either side of the door.
      box(-INNER, -DOOR_HALF - 0.2, 0.02, CEILING, -0.3, -0.18, TEAL_DARK);
      box(DOOR_HALF + 0.2, INNER, 0.02, CEILING, -0.3, -0.18, TEAL_DARK);
      box(-DOOR_HALF - 0.2, -DOOR_HALF, 0.02, CEILING, -0.36, 0.2, WOOD);
      box(DOOR_HALF, DOOR_HALF + 0.2, 0.02, CEILING, -0.36, 0.2, WOOD);
      box(-INNER, INNER, DOOR_TOP + 0.3, CEILING, -0.3, -0.18, TEAL_DARK);
      box(-INNER, INNER, 8.02, CEILING, -DEPTH, -0.3, 0x24312f);
      for (let z = -24; z <= -1.5; z += 2.8) {
        box(-INNER, INNER, 7.78, 8.02, z - 0.16, z + 0.16, WALNUT);
      }
      for (const x of [-7.6, -4.5, -1.5, 1.5, 4.5, 7.6]) {
        box(x - 0.12, x + 0.12, 7.96, 8.08, -DEPTH, -0.3, 0x3c4a4b);
      }
      // Stage: raised wooden boards, front fascia, brass strip and footlights.
      box(-INNER, INNER, 0.02, STAGE_Y, STAGE_BACK, STAGE_FRONT, WALNUT);
      box(-INNER, INNER, STAGE_Y - 0.04, STAGE_Y + 0.01, STAGE_BACK + 0.2, STAGE_FRONT - 0.12, WOOD);
      box(-INNER, INNER, 0.02, STAGE_Y + 0.02, STAGE_FRONT - 0.24, STAGE_FRONT, WOOD);
      box(-INNER, INNER, STAGE_Y - 0.16, STAGE_Y - 0.04, STAGE_FRONT - 0.28, STAGE_FRONT - 0.18, BRASS, "steel");
      for (let i = 0; i < 11; i++) {
        const x = -6.2 + i * 1.24;
        add(localGeo(new T.CylinderGeometry(0.09, 0.06, 0.14, 6), x, STAGE_Y + 0.08, STAGE_FRONT - 0.42), AMBER, "glow");
        add(localGeo(new T.BoxGeometry(0.24, 0.06, 0.18), x, STAGE_Y + 0.01, STAGE_FRONT - 0.42), BRASS, "steel");
      }
      for (let z = STAGE_BACK + 0.8; z < STAGE_FRONT - 0.3; z += 1.5) {
        box(-INNER + 0.1, INNER - 0.1, STAGE_Y, STAGE_Y + 0.006, z - 0.03, z + 0.03, 0x3a2119);
      }
      // Proscenium arch around the stage opening.
      for (const s of [-1, 1]) {
        box(s > 0 ? 6.95 : -INNER, s > 0 ? INNER : -6.95, 0.02, 7.85, STAGE_FRONT - 0.55, STAGE_FRONT + 0.25, WOOD);
        box(s > 0 ? 6.8 : -7.0, s > 0 ? 7.0 : -6.8, 0.02, 7.65, STAGE_FRONT - 0.68, STAGE_FRONT + 0.38, BRASS, "steel");
        box(s > 0 ? 6.68 : -7.08, s > 0 ? 7.08 : -6.68, 0.02, 1.1, STAGE_FRONT - 0.7, STAGE_FRONT + 0.42, TEAL);
      }
      box(-INNER, INNER, 7.15, CEILING, STAGE_FRONT - 0.6, STAGE_FRONT + 0.3, TEAL);
      box(-7.1, 7.1, 7.02, 7.24, STAGE_FRONT - 0.72, STAGE_FRONT + 0.42, BRASS, "steel");
      // Painted night-sky backdrop with a great brass wheel.
      box(-6.95, 6.95, STAGE_Y, 7.0, STAGE_BACK + 0.02, STAGE_BACK + 0.12, 0x1d3440, "inside");
      add(localGeo(new T.CircleGeometry(3.8, 28), 0, 4.25, STAGE_BACK + 0.17), 0x24465a, "inside");
      add(localGeo(new T.TorusGeometry(2.55, 0.14, 8, 32), 0, 4.35, STAGE_BACK + 0.25), BRASS, "steel");
      add(localGeo(new T.TorusGeometry(1.2, 0.1, 8, 24), 0, 4.35, STAGE_BACK + 0.27), COPPER, "steel");
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        add(localGeo(new T.BoxGeometry(0.14, 2.3, 0.12).translate(0, 0.9, 0), 0, 4.35, STAGE_BACK + 0.25, 0, 0, a), BRASS, "steel");
      }
      const starRand = seeded(6811);
      for (let i = 0; i < 34; i++) {
        const x = -6.4 + starRand() * 12.8;
        const y = STAGE_Y + 1.2 + starRand() * 5.6;
        if (Math.hypot(x, y - 4.25) < 3.7) continue;
        add(localGeo(new T.BoxGeometry(0.07, 0.07, 0.05), x, y, STAGE_BACK + 0.22), 0xffe2a0, "inside");
      }
      // Warm wall sconces.
      for (const s of [-1, 1]) for (const z of [-3.0, -7.0, -11.0, -14.0]) {
        const x = s * (INNER - 0.36);
        add(localGeo(new T.CylinderGeometry(0.12, 0.16, 0.12, 8).rotateZ(Math.PI / 2), x, 3.4, z), BRASS, "steel");
        add(localGeo(new T.BoxGeometry(0.2, 0.34, 0.22), s * (INNER - 0.52), 3.4, z), AMBER, "glow");
      }
      // Stage-manager's desk against the right wall.
      box(5.55, INNER, 0.02, 1.08, -3.45, -2.5, WALNUT);
      box(5.48, INNER - 0.08, 1.08, 1.18, -3.5, -2.45, WOOD);
      box(5.72, 7.28, 1.18, 1.34, -3.25, -2.7, TEAL);
      for (let i = 0; i < 4; i++) {
        add(localGeo(new T.CylinderGeometry(0.055, 0.055, 0.08, 8), 5.95 + i * 0.34, 1.39, -2.98), i === 3 ? 0xe2523a : BRASS, "steel");
      }
      // Small brass plaque by the door.
      box(2.0, 3.0, 1.7, 2.1, 0.0, 0.06, BRASS, "steel");
      box(2.06, 2.94, 1.76, 2.04, 0.06, 0.08, 0x24312f);
    },
  });
}

// ---------- Dynamic stage view ----------

const POSE = {
  neutral: { lean: 0, bow: 0, headTilt: 0, arm: 0.14, armOut: 0.06, hop: 0, glow: 0.25 },
  listening: { lean: -0.04, bow: 0, headTilt: 0.24, arm: 0.08, armOut: 0.08, hop: 0, glow: 0.22 },
  pleased: { lean: 0.05, bow: 0, headTilt: -0.12, arm: 0.68, armOut: 0.3, hop: 0.03, glow: 0.55 },
  curious: { lean: 0.08, bow: 0, headTilt: 0.42, arm: 0.24, armOut: 0.2, hop: 0, glow: 0.45 },
  concerned: { lean: -0.08, bow: 0, headTilt: -0.26, arm: -0.16, armOut: -0.06, hop: 0, glow: 0.2 },
  surprised: { lean: -0.12, bow: 0, headTilt: -0.32, arm: 1.45, armOut: 0.44, hop: 0.13, glow: 0.85 },
  bowing: { lean: 0, bow: 0.62, headTilt: 0.16, arm: 0.35, armOut: 0.4, hop: 0, glow: 0.3 },
  speaking: { lean: 0.12, bow: 0, headTilt: 0.06, arm: 0.55, armOut: 0.24, hop: 0.025, glow: 0.6 },
};

function makeGearGeometry(teeth, radius, thickness, detail = 8) {
  const shape = new T.Shape();
  const step = (Math.PI * 2) / teeth;
  const root = radius * 0.8;
  const hole = new T.Path();
  hole.absarc(0, 0, radius * 0.27, 0, Math.PI * 2, true);
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    const points = [
      [Math.cos(a) * root, Math.sin(a) * root],
      [Math.cos(a + step * 0.18) * radius, Math.sin(a + step * 0.18) * radius],
      [Math.cos(a + step * 0.32) * radius, Math.sin(a + step * 0.32) * radius],
      [Math.cos(a + step * 0.5) * root, Math.sin(a + step * 0.5) * root],
    ];
    for (const [x, y] of points) {
      if (i === 0 && x === points[0][0] && y === points[0][1]) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
  }
  shape.closePath();
  shape.holes.push(hole);
  const geometry = new T.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: Math.max(4, detail) });
  geometry.translate(0, 0, -thickness / 2);
  geometry.computeVertexNormals();
  return geometry;
}

// Each side is one unbroken cloth surface. The leading edges overlap when
// closed, the outer edges stay anchored, and the stack compresses at the wings.
const CURTAIN_ANCHOR = 7.18;
const CURTAIN_WIDTH = 7.24;
const CURTAIN_TOP = 7.22;
const CURTAIN_BOTTOM = STAGE_Y + 0.015;
const CURTAIN_STACK = 0.17;

export function theatreCurtainGeometry(side, folds) {
  const count = Math.max(3, Math.min(8, Math.round(folds) || 3));
  const cols = count * 8, rows = 8;
  const pos = [], colors = [], indices = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    const y = CURTAIN_BOTTOM + (CURTAIN_TOP - CURTAIN_BOTTOM) * v;
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const pleat = Math.cos(u * count * Math.PI * 2 + 0.11 * Math.sin(v * Math.PI));
      const depth = (0.16 + 0.04 * (1 - v)) * pleat;
      pos.push(-side * CURTAIN_WIDTH * u, y, depth);
      // Soft velvet highlights, with a subtly darker bottom hem.
      const shade = (0.76 + 0.24 * (pleat + 1) / 2) * (j === 0 ? 0.79 : 1);
      colors.push(shade, shade, shade);
      if (i < cols && j < rows) {
        const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
        if (side < 0) indices.push(a, b, c, b, d, c);
        else indices.push(a, c, b, b, c, d);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.userData.folds = count;
  return geometry;
}

function valanceGeometry() {
  const positions = [], indices = [];
  const columns = 72, rows = 4;
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    for (let i = 0; i <= columns; i++) {
      const u = i / columns;
      const scallop = Math.sin(u * Math.PI * 5) ** 2;
      const low = 6.65 - scallop * 0.32;
      positions.push((u * 2 - 1) * 7.24, low + (7.24 - low) * v, 0.03 + 0.13 * Math.sin(v * Math.PI) + scallop * 0.07);
      if (i < columns && j < rows) {
        const a = j * (columns + 1) + i, b = a + 1, c = a + columns + 1, d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export class TheatreView {
  constructor({ scene, world = null, touch = false, tier = "medium" } = {}) {
    this.scene = scene;
    this.world = world;
    this.touch = touch;
    this.tier = tier;
    this.budget = theatreBudget(tier, { touch });
    this.errors = [];
    this.visible = false;
    this.inside = false;
    this.culled = true;
    this.distance = Infinity;
    this.time = 0;
    this.curtainOpen = 0;
    this.cueId = "house";
    this.currentColor = new T.Color(THEATRE_CUES.house.color);
    this.currentStage = THEATRE_CUES.house.stage;
    this.currentKey = THEATRE_CUES.house.key;
    this.currentRim = THEATRE_CUES.house.rim;
    this.currentGear = THEATRE_CUES.house.gear;
    this.performers = new Map();
    this.gears = [];
    this.detailGroups = [];
    this.curtainPanels = [];
    this.currentLevel = 1;
    this.washLights = [];
    this.spotLights = [];
    this.group = new T.Group();
    this.group.name = "mechanical-theatre";
    this.group.position.set(OX, OY, OZ);
    if (scene) scene.add(this.group);
    this.#build();
    this.setQuality(tier, { touch });
  }

  #material(color, options = {}) {
    const material = new T.MeshStandardMaterial({
      color: new T.Color(color),
      roughness: options.roughness ?? 0.62,
      metalness: options.metalness ?? 0.25,
      emissive: new T.Color(options.emissive ?? 0x000000),
      emissiveIntensity: options.emissiveIntensity ?? 0,
      transparent: options.transparent === true,
      opacity: options.opacity ?? 1,
      depthWrite: options.depthWrite !== false,
      side: options.doubleSided ? T.DoubleSide : T.FrontSide,
    });
    return material;
  }

  #mesh(geometry, material, parent, x = 0, y = 0, z = 0, shadow = true) {
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  #build() {
    this.brass = this.#material(BRASS, { metalness: 0.68, roughness: 0.32 });
    this.copper = this.#material(COPPER, { metalness: 0.6, roughness: 0.4 });
    this.iron = this.#material(IRON, { metalness: 0.55, roughness: 0.45 });
    this.walnut = this.#material(WALNUT, { roughness: 0.74, metalness: 0.04 });
    this.velvet = this.#material(0x9d2636, { roughness: 0.96, metalness: 0, emissive: 0x2d070b, emissiveIntensity: 0.16, doubleSided: true });
    this.velvet.vertexColors = true;
    this.valanceMaterial = this.#material(0x691722, { roughness: 0.94, metalness: 0, emissive: 0x2d070b, emissiveIntensity: 0.14, doubleSided: true });
    this.gold = this.#material(0xd9a63a, { metalness: 0.72, roughness: 0.28 });
    this.stained = {
      amber: this.#material(AMBER, { emissive: 0xff9b3d, emissiveIntensity: 0.75, roughness: 0.24, transparent: true, opacity: 0.8 }),
      teal: this.#material(0x3fb59a, { emissive: 0x2f9d84, emissiveIntensity: 0.7, roughness: 0.24, transparent: true, opacity: 0.8 }),
      crimson: this.#material(0xe2523a, { emissive: 0xb62b1f, emissiveIntensity: 0.65, roughness: 0.24, transparent: true, opacity: 0.8 }),
      violet: this.#material(0x8d78d8, { emissive: 0x5f48b0, emissiveIntensity: 0.65, roughness: 0.24, transparent: true, opacity: 0.8 }),
    };

    this.stage = new T.Group();
    this.stage.name = "theatre-stage";
    this.group.add(this.stage);

    this.#buildCurtains();
    this.#buildGears();
    this.#buildChandelier();
    this.#buildPerformers();
    this.#buildLights();
    this.#buildMotes();
    this.#buildStainedGlassAccents();
  }

  #buildCurtains() {
    this.curtainGroup = new T.Group();
    this.curtainGroup.name = "theatre-curtains";
    this.stage.add(this.curtainGroup);
    for (const side of [-1, 1]) {
      const pivot = new T.Group();
      pivot.name = side < 0 ? "curtain-left" : "curtain-right";
      // A tiny front-to-back offset prevents coplanar overlap at the centre seam.
      pivot.position.set(side * CURTAIN_ANCHOR, 0, STAGE_FRONT - 0.33 + (side > 0 ? 0.045 : 0));
      const mesh = this.#mesh(theatreCurtainGeometry(side, this.budget.curtainFolds), this.velvet, pivot);
      mesh.name = "theatre-velvet-panel";
      this.curtainGroup.add(pivot);
      this.curtainPanels.push({ side, pivot, mesh });
    }
    this.curtainLeft = this.curtainPanels[0].pivot;
    this.curtainRight = this.curtainPanels[1].pivot;
    // Fixed, continuous scalloped valance conceals the track and top seam.
    this.valance = this.#mesh(valanceGeometry(), this.valanceMaterial, this.curtainGroup, 0, 0, STAGE_FRONT - 0.04, false);
    this.valance.name = "theatre-valance";
    const rail = this.#mesh(new T.CylinderGeometry(0.045, 0.045, 14.4, 10), this.gold, this.curtainGroup, 0, 7.02, STAGE_FRONT + 0.12, false);
    rail.rotation.z = Math.PI / 2;
    this.curtainTieBacks = [-1, 1].map((side) => {
      const tie = this.#mesh(new T.TorusGeometry(0.43, 0.045, 6, 16), this.gold, this.curtainGroup, side * 6.58, STAGE_Y + 2.5, STAGE_FRONT - 0.51, false);
      tie.rotation.x = Math.PI / 2;
      tie.visible = false;
      return tie;
    });
  }

  #buildGears() {
    const gearGroup = new T.Group();
    gearGroup.name = "theatre-gears";
    this.stage.add(gearGroup);
    this.gearGroup = gearGroup;
    const specs = [
      { x: 0, y: 5.95, z: STAGE_BACK + 0.42, r: 1.55, teeth: this.budget.gearTeeth, speed: 0.18, dir: 1, color: "brass", detail: 10 },
      { x: 2.45, y: 5.1, z: STAGE_BACK + 0.4, r: 1.02, teeth: Math.max(7, this.budget.gearTeeth - 2), speed: 0.27, dir: -1, color: "copper", detail: 8 },
      { x: -2.7, y: 4.9, z: STAGE_BACK + 0.38, r: 0.9, teeth: Math.max(7, this.budget.gearTeeth - 3), speed: 0.33, dir: -1, color: "brass", detail: 8 },
      { x: -6.9, y: 6.1, z: STAGE_FRONT - 0.35, r: 0.72, teeth: Math.max(6, this.budget.gearTeeth - 4), speed: 0.42, dir: 1, color: "copper", detail: 7 },
      { x: 6.85, y: 6.0, z: STAGE_FRONT - 0.33, r: 0.68, teeth: Math.max(6, this.budget.gearTeeth - 4), speed: 0.39, dir: -1, color: "brass", detail: 7 },
    ];
    for (const spec of specs) {
      const material = spec.color === "copper" ? this.copper : this.brass;
      const mesh = this.#mesh(makeGearGeometry(spec.teeth, spec.r, 0.16, spec.detail), material, gearGroup, spec.x, spec.y, spec.z, false);
      const hub = this.#mesh(new T.CylinderGeometry(spec.r * 0.22, spec.r * 0.22, 0.24, 8), this.iron, gearGroup, spec.x, spec.y, spec.z + 0.08, false);
      hub.rotation.x = Math.PI / 2;
      this.gears.push({ mesh, hub, speed: spec.speed, dir: spec.dir, x: spec.x });
    }
    // A spinning flywheel by the left proscenium.
    this.flywheel = new T.Group();
    this.flywheel.position.set(-5.95, STAGE_Y + 2.35, STAGE_FRONT - 0.12);
    this.flywheel.rotation.y = Math.PI / 2;
    this.stage.add(this.flywheel);
    this.#mesh(new T.TorusGeometry(0.78, 0.11, 8, 20), this.brass, this.flywheel, 0, 0, 0, false);
    for (let i = 0; i < 4; i++) {
      this.#mesh(new T.BoxGeometry(1.42, 0.08, 0.08), this.iron, this.flywheel, 0, 0, 0, false).rotation.z = (i / 4) * Math.PI;
    }
    this.#mesh(new T.CylinderGeometry(0.18, 0.18, 0.34, 10), this.copper, this.flywheel, 0, 0, 0, false).rotation.x = Math.PI / 2;
    // Connecting rods from the flywheel toward the backstage gears.
    this.rods = [];
    for (const side of [-1, 1]) {
      const rod = this.#mesh(new T.BoxGeometry(0.08, 2.6, 0.08), this.copper, this.stage, side * 5.95, STAGE_Y + 4.0, STAGE_FRONT - 0.22, false);
      this.rods.push(rod);
    }
  }

  #buildChandelier() {
    this.chandelier = new T.Group();
    this.chandelier.position.set(0, 5.85, -7.0);
    this.stage.add(this.chandelier);
    this.#mesh(new T.CylinderGeometry(0.035, 0.035, 2.0, 6), this.iron, this.chandelier, 0, 1.05, 0, false);
    this.#mesh(new T.TorusGeometry(1.05, 0.07, 8, 22).rotateX(Math.PI / 2), this.brass, this.chandelier, 0, 0, 0, false);
    this.#mesh(new T.TorusGeometry(0.58, 0.05, 6, 16).rotateX(Math.PI / 2), this.copper, this.chandelier, 0, -0.45, 0, false);
    this.chandelierMat = this.#material(0xffe0a8, { emissive: 0xffb04a, emissiveIntensity: 0.9, roughness: 0.3, metalness: 0.1 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const x = Math.cos(a) * 1.05;
      const z = Math.sin(a) * 1.05;
      this.#mesh(new T.CylinderGeometry(0.035, 0.035, 0.26, 5), this.brass, this.chandelier, x, 0.18, z, false);
      this.#mesh(new T.SphereGeometry(0.1, 7, 6), this.chandelierMat, this.chandelier, x, 0.42, z, false);
    }
    this.#mesh(new T.SphereGeometry(0.16, 8, 6), this.chandelierMat, this.chandelier, 0, -0.75, 0, false);
  }

  #buildPerformers() {
    const castGroup = new T.Group();
    castGroup.name = "theatre-choir";
    this.stage.add(castGroup);
    this.choirGroup = castGroup;
    THEATRE_CAST.forEach((cast, index) => {
      const root = new T.Group();
      root.name = `choir:${cast.id}`;
      root.position.set(cast.stage.x, STAGE_Y, cast.stage.z);
      const scale = cast.height / 1.72;
      root.scale.setScalar(scale);
      castGroup.add(root);

      const body = new T.Group();
      root.add(body);
      const bodyMat = this.#material(cast.color, { roughness: 0.55, metalness: 0.35 });
      const accentMat = this.#material(cast.accent, { roughness: 0.4, metalness: 0.5, emissive: cast.accent, emissiveIntensity: 0.35 });
      const darkMat = this.#material(0x2a2422, { roughness: 0.66, metalness: 0.4 });
      const mouthMat = this.#material(0x1a1413, { emissive: 0xffb04a, emissiveIntensity: 0.12, roughness: 0.6 });
      const eyeMat = this.#material(cast.accent, { emissive: cast.accent, emissiveIntensity: 0.8, roughness: 0.2 });

      this.#mesh(new T.CylinderGeometry(0.36, 0.42, 0.16, 8), darkMat, body, 0, 0.08, 0);
      this.#mesh(new T.CylinderGeometry(0.38, 0.42, 0.12, 8), accentMat, body, 0, 0.2, 0);
      this.#mesh(new T.CylinderGeometry(0.26, 0.42, 0.82, 8), bodyMat, body, 0, 0.68, 0);
      this.#mesh(new T.BoxGeometry(0.36, 0.3, 0.08), accentMat, body, 0, 0.92, 0.3, false);
      this.#mesh(new T.TorusGeometry(0.16, 0.04, 6, 12), this.brass, body, 0, 0.7, 0.35, false);
      this.#mesh(new T.CylinderGeometry(0.1, 0.12, 0.14, 6), darkMat, body, 0, 1.16, 0);
      const head = new T.Group();
      head.position.set(0, 1.4, 0);
      body.add(head);
      this.#mesh(new T.SphereGeometry(0.27, 10, 8), accentMat, head, 0, 0, 0);
      this.#mesh(new T.BoxGeometry(0.36, 0.18, 0.08), darkMat, head, 0, 0.05, 0.23, false);
      const eyeL = this.#mesh(new T.SphereGeometry(0.045, 6, 5), eyeMat, head, -0.09, 0.08, 0.27, false);
      const eyeR = this.#mesh(new T.SphereGeometry(0.045, 6, 5), eyeMat, head, 0.09, 0.08, 0.27, false);
      const mouth = this.#mesh(new T.BoxGeometry(0.14, 0.055, 0.04), mouthMat, head, 0, -0.07, 0.27, false);
      const detail = new T.Group();
      body.add(detail);
      if (index === 0) {
        this.#mesh(new T.CylinderGeometry(0.17, 0.17, 0.34, 8), darkMat, detail, 0, 1.82, 0);
        this.#mesh(new T.CylinderGeometry(0.3, 0.3, 0.05, 10), darkMat, detail, 0, 1.66, 0);
        this.#mesh(new T.TorusGeometry(0.18, 0.045, 6, 12), this.brass, detail, 0, 1.68, 0).rotation.x = Math.PI / 2;
      } else if (index === 1) {
        this.#mesh(new T.ConeGeometry(0.31, 0.42, 9), bodyMat, detail, 0, 1.8, 0);
        this.#mesh(new T.CylinderGeometry(0.05, 0.05, 0.22, 6), this.brass, detail, 0, 2.05, 0);
      } else if (index === 2) {
        for (const x of [-0.11, 0.11]) this.#mesh(new T.TorusGeometry(0.09, 0.025, 5, 10), this.brass, detail, x, 1.58, 0.19);
        this.#mesh(new T.CylinderGeometry(0.05, 0.08, 0.28, 6), this.copper, detail, 0.18, 1.72, 0);
      } else if (index === 3) {
        this.#mesh(new T.CylinderGeometry(0.12, 0.16, 0.4, 8), this.iron, detail, 0, 1.86, -0.12);
        this.#mesh(new T.CylinderGeometry(0.17, 0.17, 0.07, 8), this.brass, detail, 0, 2.08, -0.12);
      } else {
        this.#mesh(new T.TorusGeometry(0.2, 0.04, 6, 14), this.gold, detail, 0, 1.7, 0).rotation.x = Math.PI / 2;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          this.#mesh(new T.ConeGeometry(0.07, 0.24, 5), this.gold, detail, Math.cos(a) * 0.25, 1.82, Math.sin(a) * 0.25);
        }
      }
      this.detailGroups.push(detail);

      const armL = new T.Group();
      armL.position.set(-0.4, 1.03, 0);
      body.add(armL);
      this.#mesh(new T.SphereGeometry(0.1, 6, 5), accentMat, armL, 0, 0, 0, false);
      this.#mesh(new T.CylinderGeometry(0.055, 0.06, 0.48, 6), bodyMat, armL, 0, -0.26, 0, false);
      this.#mesh(new T.SphereGeometry(0.075, 6, 5), accentMat, armL, 0, -0.52, 0, false);
      const armR = new T.Group();
      armR.position.set(0.4, 1.03, 0);
      body.add(armR);
      this.#mesh(new T.SphereGeometry(0.1, 6, 5), accentMat, armR, 0, 0, 0, false);
      this.#mesh(new T.CylinderGeometry(0.055, 0.06, 0.48, 6), bodyMat, armR, 0, -0.26, 0, false);
      this.#mesh(new T.SphereGeometry(0.075, 6, 5), accentMat, armR, 0, -0.52, 0, false);

      this.performers.set(cast.id, {
        id: cast.id,
        cast,
        root,
        body,
        head,
        armL,
        armR,
        mouth,
        mouthMat,
        eyeMat,
        detail,
        base: { x: cast.stage.x, z: cast.stage.z, scale },
        expression: "neutral",
        speaking: false,
        active: true,
        phase: index * 1.37,
        pose: { ...POSE.neutral },
      });
    });
  }

  #buildLights() {
    const colors = THEATRE_CUES.house.color;
    const washPositions = [
      [0, 6.1, -19],
      [-4.8, 5.4, -17.5],
      [4.8, 5.4, -17.5],
    ];
    for (const [x, y, z] of washPositions) {
      const light = new T.PointLight(colors, 0, 14, 1.6);
      light.position.set(x, y, z);
      light.castShadow = false;
      light.userData.base = 1;
      this.stage.add(light);
      this.washLights.push(light);
    }
    const spotDefs = [
      { x: 0, y: 6.9, z: -10.6, angle: 0.4, penumbra: 0.5 },
      { x: -5.2, y: 6.5, z: -11.4, angle: 0.34, penumbra: 0.55 },
    ];
    for (const def of spotDefs) {
      const spot = new T.SpotLight(0xfff0c2, 0, 28, def.angle, def.penumbra, 1.2);
      spot.position.set(def.x, def.y, def.z);
      spot.castShadow = false;
      spot.target.position.set(0, STAGE_Y + 1.0, -20.5);
      this.stage.add(spot);
      this.stage.add(spot.target);
      this.spotLights.push(spot);
    }
  }

  #buildMotes() {
    const rand = seeded(6820);
    const max = 32;
    const positions = new Float32Array(max * 3);
    for (let i = 0; i < max; i++) {
      positions[i * 3] = -6.4 + rand() * 12.8;
      positions[i * 3 + 1] = STAGE_Y + 0.5 + rand() * 5.5;
      positions[i * 3 + 2] = -23.8 + rand() * 8.4;
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
    const material = new T.PointsMaterial({ color: 0xffd9a0, size: 0.07, transparent: true, opacity: 0.55, depthWrite: false, blending: T.AdditiveBlending, sizeAttenuation: true });
    this.motes = new T.Points(geometry, material);
    this.motes.frustumCulled = false;
    this.stage.add(this.motes);
  }

  #buildStainedGlassAccents() {
    // Small coloured light panels over the proscenium so cues tint the glass.
    this.accentMats = [this.stained.amber, this.stained.teal, this.stained.crimson, this.stained.violet];
    this.accentPanel = this.#mesh(new T.PlaneGeometry(2.4, 0.45), this.stained.amber, this.stage, 0, 8.04, STAGE_FRONT - 0.66, false);
  }

  setLayer(layer) {
    this.layer = Number.isInteger(layer) ? layer : null;
    if (this.layer === null) return;
    this.group.traverse((o) => o.layers.set(this.layer));
  }

  setQuality(tier, { touch = this.touch } = {}) {
    const key = `${tier}|${touch}`;
    if (this.qualityKey === key) return;
    this.qualityKey = key;
    this.tier = tier;
    this.touch = touch;
    this.budget = theatreBudget(tier, { touch });
    for (const group of this.detailGroups) group.visible = this.budget.performerDetails;
    for (const { mesh, side } of this.curtainPanels) {
      if (mesh.geometry.userData.folds !== this.budget.curtainFolds) {
        mesh.geometry.dispose();
        mesh.geometry = theatreCurtainGeometry(side, this.budget.curtainFolds);
      }
      mesh.castShadow = this.budget.shadows;
    }
    this.washLights.forEach((light, i) => {
      light.visible = i < this.budget.lights;
      light.castShadow = this.budget.shadows && i === 0;
    });
    this.spotLights.forEach((light, i) => {
      light.visible = i < this.budget.spots;
    });
    if (this.motes) {
      this.motes.visible = this.budget.particles > 0;
      this.motes.geometry.setDrawRange(0, Math.min(this.budget.particles, this.motes.geometry.attributes.position.count));
    }
    this.group.traverse((o) => o.layers.set(this.layer ?? 0));
  }

  /** Apply target lighting, expression and curtain state; returned snapshot is useful for diagnostics. */
  update(dt, { camera = null, now = 0, night = 0, active = true, inside = null, calm = false, show = null } = {}) {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    const eye = camera?.position ?? camera ?? null;
    const point = eye && Number.isFinite(eye.x) ? { x: eye.x, y: eye.y ?? 0, z: eye.z } : null;
    const distance = point ? theatreDistance(point) : Infinity;
    this.distance = distance;
    this.inside = inside === null ? Boolean(point && theatreContains(point)) : inside === true;
    this.visible = Boolean(active) && (this.inside || distance <= THEATRE.cullDistance);
    this.culled = !this.visible;
    this.group.visible = this.visible;
    if (!this.visible) {
      return this.diagnostics();
    }

    const snap = show ?? {
      status: "idle",
      cue: "house",
      speakingId: null,
      expressions: Object.fromEntries(THEATRE_CAST.map((c) => [c.id, "neutral"])),
      cast: THEATRE_CAST.map((c) => ({ id: c.id, active: true })),
    };
    const cue = THEATRE_CUES[snap.cue] ?? THEATRE_CUES.house;
    this.cueId = cue.id;
    if (calm) this.time += step * 0.35;
    else this.time += step;
    const dtCue = step === 0 ? 1 : Math.min(1, step * 4.5);
    this.currentColor.lerp(new T.Color(cue.color), dtCue);
    this.currentStage += (cue.stage - this.currentStage) * dtCue;
    this.currentKey += (cue.key - this.currentKey) * dtCue;
    this.currentRim += (cue.rim - this.currentRim) * dtCue;
    this.currentGear += (cue.gear - this.currentGear) * dtCue;
    const stageLevel = Number.isFinite(snap.stageLevel) ? Math.max(0, Math.min(1, snap.stageLevel)) : 1;
    const lightTarget = cue.id === "blackout" ? 0 : stageLevel;
    this.currentLevel += (lightTarget - this.currentLevel) * (calm ? 1 : dtCue);
    if (Math.abs(this.currentLevel - lightTarget) < 0.004) this.currentLevel = lightTarget;

    this.washLights.forEach((light, i) => {
      if (!light.visible) return;
      light.color.copy(this.currentColor);
      light.intensity = (8 + this.currentStage * 9) * (i === 0 ? 1 : 0.62) * (0.86 + 0.18 * night) * this.currentLevel;
    });
    const speaker = snap.speakingId ? this.performers.get(snap.speakingId) : null;
    this.spotLights.forEach((spot, i) => {
      if (!spot.visible) return;
      const active = cue.spots > 0;
      spot.intensity = active ? (i === 0 ? 18 : 12) * this.currentKey * this.currentLevel : 0;
      spot.color.copy(this.currentColor).lerp(new T.Color(0xfff3d0), 0.35);
      if (i === 0 && speaker) {
        spot.target.position.lerp(new T.Vector3(speaker.base.x, STAGE_Y + 1.0, speaker.base.z), step === 0 ? 1 : Math.min(1, step * 3));
      } else {
        spot.target.position.lerp(new T.Vector3(0, STAGE_Y + 0.9, -20.4), step === 0 ? 1 : Math.min(1, step * 2));
      }
    });

    // Auto follows the mock show; manual targets survive pause/stop and cast changes.
    const curtainTarget = theatreCurtainTarget(snap.status, snap.curtainOverride);
    this.curtainOpen = theatreCurtainStep(this.curtainOpen, curtainTarget, step, snap.curtainSpeed, calm);
    const curtainScale = 1 - this.curtainOpen * (1 - CURTAIN_STACK);
    for (const { pivot } of this.curtainPanels) {
      pivot.scale.x = curtainScale;
      pivot.scale.z = 1 + this.curtainOpen * 0.3;
    }
    this.curtainTieBacks.forEach((tie) => { tie.visible = this.curtainOpen > 0.88; });

    // Gears and flywheel turn with the cue; reduced motion keeps them slow.
    const gearScale = calm ? 0.35 : 1;
    for (const gear of this.gears) {
      gear.mesh.rotation.z += step * gear.speed * gear.dir * (0.35 + this.currentGear) * gearScale;
      gear.hub.rotation.z = gear.mesh.rotation.z;
    }
    this.flywheel.rotation.z += step * 0.55 * (0.3 + this.currentGear) * gearScale;
    this.rods.forEach((rod, i) => {
      rod.position.y = STAGE_Y + 4.0 + Math.sin(this.time * 2.2 + i * Math.PI) * 0.16 * gearScale;
    });
    this.chandelier.rotation.z = Math.sin(this.time * 0.5) * 0.018 * gearScale;
    this.chandelierMat.emissiveIntensity = (0.55 + this.currentStage * 0.75) * (0.8 + night * 0.4);
    this.accentMats.forEach((mat, i) => {
      mat.emissiveIntensity = 0.5 + 0.55 * this.currentStage + (cue.id === ["amber", "teal", "crimson", "violet"][i] ? 0.5 : 0);
    });

    // Performers: expression, speaking mouth, gestures and cast activity.
    const activeIds = new Set((snap.cast ?? []).filter((c) => c.active !== false).map((c) => c.id));
    if (!activeIds.size) for (const id of this.performers.keys()) activeIds.add(id);
    for (const performer of this.performers.values()) {
      const active = activeIds.has(performer.id);
      const speaking = snap.speakingId === performer.id && active;
      const expression = speaking ? "speaking" : active ? snap.expressions?.[performer.id] ?? "neutral" : "neutral";
      performer.active = active;
      performer.speaking = speaking;
      performer.expression = expression;
      const goal = POSE[expression] ?? POSE.neutral;
      const k = step === 0 ? 1 : Math.min(1, step * 7);
      for (const key of Object.keys(performer.pose)) performer.pose[key] += (goal[key] - performer.pose[key]) * k;
      const amp = calm ? 0.3 : 1;
      const energy = active ? (speaking ? 1 : 0.72) : 0.32;
      const p = performer.pose;
      const bob = Math.sin(this.time * (speaking ? 4.4 : 1.8) + performer.phase) * 0.022 * amp * energy + p.hop;
      performer.root.position.set(performer.base.x, STAGE_Y + bob, performer.base.z);
      performer.root.rotation.y = Math.sin(this.time * 0.8 + performer.phase) * 0.04 * amp;
      performer.body.rotation.x = p.bow + p.lean + (speaking ? Math.sin(this.time * 5 + performer.phase) * 0.025 * amp : 0);
      performer.head.rotation.z = p.headTilt + (speaking ? Math.sin(this.time * 3.2 + performer.phase) * 0.05 * amp : 0);
      performer.head.rotation.x = p.lean * 0.4 - p.bow * 0.35;
      const gesture = speaking ? Math.sin(this.time * 6.4 + performer.phase) * 0.22 * amp : 0;
      performer.armL.rotation.x = -p.arm - gesture;
      performer.armR.rotation.x = -p.arm + gesture;
      performer.armL.rotation.z = -p.armOut;
      performer.armR.rotation.z = p.armOut;
      const glow = p.glow * energy * (0.8 + 0.35 * Math.sin(this.time * 2.4 + performer.phase) * amp);
      performer.mouthMat.emissiveIntensity = speaking ? 1.2 + 0.7 * Math.abs(Math.sin(this.time * 9 + performer.phase)) : 0.1 + glow * 0.2;
      performer.mouth.scale.y = speaking ? 0.9 + 0.7 * Math.abs(Math.sin(this.time * 11 + performer.phase)) : 1;
      performer.eyeMat.emissiveIntensity = active ? 0.55 + glow * 0.75 : 0.16;
    }

    if (this.motes.visible) {
      this.motes.rotation.y = Math.sin(this.time * 0.24) * 0.03;
      this.motes.position.y = Math.sin(this.time * 0.6) * 0.06;
    }
    return this.diagnostics();
  }

  get lamps() {
    const out = [];
    if (!this.visible) return out;
    const house = theatreLocalToWorld({ x: 0, y: 5.85, z: -7 });
    out.push({ ...house, power: 0.9, color: new T.Color(THEATRE_CUES.house.color) });
    for (const light of [...this.washLights, ...this.spotLights]) {
      if (!light.visible || light.intensity < 0.01) continue;
      const p = theatreLocalToWorld(light.position);
      out.push({ ...p, power: light.intensity / 14, color: light.color });
    }
    return out;
  }

  diagnostics() {
    return {
      visible: this.visible,
      inside: this.inside,
      culled: this.culled,
      distance: this.distance,
      tier: this.tier,
      touch: this.touch,
      budget: { ...this.budget },
      cue: this.cueId,
      curtainOpen: Math.round(this.curtainOpen * 1000) / 1000,
      curtainPanels: this.curtainPanels.length,
      stageLevel: Math.round(this.currentLevel * 1000) / 1000,
      performers: [...this.performers.values()].map((p) => ({ id: p.id, active: p.active, speaking: p.speaking, expression: p.expression })),
      gears: this.gears.length,
      washLights: this.washLights.filter((l) => l.visible).length,
      spotLights: this.spotLights.filter((l) => l.visible).length,
      particles: this.budget.particles,
      errors: [...this.errors],
    };
  }

  dispose() {
    this.group.traverse((object) => {
      if (object.isMesh || object.isPoints) {
        object.geometry?.dispose?.();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((m) => m?.dispose?.());
      }
      if (object.isLight) object.dispose?.();
    });
    if (this.group.parent) this.group.parent.remove(this.group);
  }
}
