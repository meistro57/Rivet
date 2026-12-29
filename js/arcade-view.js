// filename: js/arcade-view.js
// Draws Meistro's Circus Arcade (issue #62): the retro-futuristic pavilion
// shell, neon signage, animated CRT cabinet screens, marquee chaser bulbs,
// pinball playfield bumper glows, overhead floating neon ring, meetup lounge
// holo-prism, floating neon motes, quality scaling and Classic/Cinematic lights.

import * as T from "../vendor/three.js";
import { seeded } from "./cinematic-core.js";
import {
  ARCADE,
  ARCADE_CABINETS,
  ARCADE_PINBALLS,
  arcadeBudget,
  arcadeContains,
  arcadeDistance,
  arcadeLocalToWorld,
} from "./arcade-core.js";

const { x: OX, y: OY, z: OZ, yaw: OYAW } = ARCADE.origin;
const H = ARCADE.halfWidth;
const INNER = H - 0.6;
const DEPTH = ARCADE.roomDepth;
const CEILING = ARCADE.ceiling;
const WALL = ARCADE.wallHeight;
const DOOR_HALF = ARCADE.door.width / 2;
const DOOR_TOP = ARCADE.door.height;

// Retro-futuristic Meistro's Circus palette.
const INDIGO = 0x1b203d;
const INDIGO_DARK = 0x12162b;
const PLUM = 0x2d1e4a;
const CREAM = 0xede3cd;
const CHROME = 0xc5d2df;
const BRASS = 0xd9a63a;
const IRON = 0x28303b;
const CYAN = 0x38e8ff;
const MAGENTA = 0xff4ea8;
const GOLD = 0xffc766;
const MINT = 0x38f2b2;

/** Transform a local-space box into world space respecting ARCADE.origin.yaw. */
function localBox(x0, x1, y0, y1, z0, z1) {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const cz = (z0 + z1) / 2;
  const p = arcadeLocalToWorld({ x: cx, y: cy, z: cz });
  const w = Math.abs(x1 - x0);
  const h = Math.abs(y1 - y0);
  const d = Math.abs(z1 - z0);
  const g = new T.BoxGeometry(w, h, d);
  if (OYAW) g.rotateY(OYAW);
  return g.translate(p.x, p.y, p.z);
}

function localGeo(geometry, x, y, z, ry = 0, rx = 0, rz = 0) {
  if (rx) geometry.rotateX(rx);
  if (rz) geometry.rotateZ(rz);
  if (ry || OYAW) geometry.rotateY(ry + OYAW);
  const p = arcadeLocalToWorld({ x, y, z });
  return geometry.translate(p.x, p.y, p.z);
}

function localSign(text, x, y, z, w, localYaw = 0) {
  const p = arcadeLocalToWorld({ x, y, z });
  return { text, x: p.x, y: p.y, z: p.z, w, yaw: localYaw + OYAW };
}

/** Static retro-futuristic architecture, merged into World's static chunk meshes. */
export function arcadeVenue() {
  return Object.freeze({
    clear: Object.freeze({ x: OX, z: OZ + 10.5, half: 14.5 }),
    build(kit) {
      const { add, lamp, sign, solid } = kit;
      const box = (x0, x1, y0, y1, z0, z1, color, mat = "matte") => add(localBox(x0, x1, y0, y1, z0, z1), color, mat);

      // ---------- Outer retro-futuristic pavilion shell ----------
      for (const s of [-1, 1]) {
        const x0 = s < 0 ? -H - 0.45 : H;
        const x1 = s < 0 ? -H : H + 0.45;
        box(x0, x1, -1.5, WALL, -DEPTH - 0.9, 0.56, INDIGO);
        // Cream art-deco base plinth and upper frieze band.
        box(x0 - 0.08 * (s < 0 ? 1 : -1), x1 + 0.08 * (s < 0 ? 1 : -1), -1.5, 0.5, -DEPTH - 0.6, 0.64, CREAM);
        box(x0 - 0.09 * (s < 0 ? 1 : -1), x1 + 0.09 * (s < 0 ? 1 : -1), WALL - 0.6, WALL - 0.15, -DEPTH - 0.7, 0.7, PLUM);
        // Brushed chrome pilasters & vertical neon stripes along exterior sides.
        for (const [i, z] of [-19.5, -15.0, -10.5, -6.0, -1.8].entries()) {
          box(s < 0 ? x0 - 0.16 : x1 - 0.02, s < 0 ? x0 + 0.02 : x1 + 0.16, 0.45, WALL - 0.3, z - 0.28, z + 0.28, CHROME, "steel");
          box(s < 0 ? x0 - 0.2 : x1 + 0.02, s < 0 ? x0 - 0.14 : x1 + 0.2, 1.0, WALL - 0.9, z - 0.07, z + 0.07, i % 2 ? MAGENTA : CYAN, "inside");
        }
      }

      // Front facade wall with wide doorway opening.
      box(-H - 0.45, -DOOR_HALF, -1.5, WALL, -0.3, 0.56, INDIGO);
      box(DOOR_HALF, H + 0.45, -1.5, WALL, -0.3, 0.56, INDIGO);
      box(-DOOR_HALF, DOOR_HALF, DOOR_TOP, WALL, -0.3, 0.56, INDIGO);
      box(-DOOR_HALF, DOOR_HALF, -1.5, 0.015, -0.3, 0.08, CREAM);
      box(-H - 0.45, H + 0.45, -1.5, 0.48, 0.52, 0.68, CREAM);
      box(-H - 0.6, H + 0.6, WALL - 0.42, WALL + 0.08, -0.1, 0.85, CHROME, "steel");
      // Horizontal neon ribbon across front facade.
      box(-H - 0.4, H + 0.4, 4.46, 4.58, 0.56, 0.72, CYAN, "inside");
      box(-H - 0.4, H + 0.4, 6.24, 6.36, 0.56, 0.72, MAGENTA, "inside");

      // Back wall and stepped retro-futuristic monitor roof with chrome spire.
      box(-H - 0.45, H + 0.45, -1.5, WALL, -DEPTH - 0.9, -DEPTH, INDIGO);
      box(-H - 0.75, H + 0.75, WALL, WALL + 0.34, -DEPTH - 1.15, 0.92, IRON, "steel");
      // Stepped clerestory roof monitor with glowing neon strip.
      box(-5.8, 5.8, WALL + 0.34, WALL + 1.05, -DEPTH + 1.4, -1.4, PLUM);
      box(-5.9, 5.9, WALL + 0.58, WALL + 0.82, -DEPTH + 1.25, -1.25, CYAN, "inside");
      box(-6.05, 6.05, WALL + 1.05, WALL + 1.28, -DEPTH + 1.1, -1.1, CHROME, "steel");
      // Art-deco sunburst pediment & chrome antenna spire above entrance.
      box(-3.6, 3.6, WALL + 0.08, WALL + 1.15, 0.25, 0.74, PLUM);
      box(-2.2, 2.2, WALL + 1.15, WALL + 1.85, 0.28, 0.72, INDIGO);
      add(localGeo(new T.TorusGeometry(1.15, 0.09, 8, 22, Math.PI), 0, WALL + 0.22, 0.76), GOLD, "steel");
      add(localGeo(new T.CylinderGeometry(0.05, 0.16, 2.2, 8), 0, WALL + 2.9, 0.5), CHROME, "steel");
      add(localGeo(new T.SphereGeometry(0.24, 10, 8), 0, WALL + 4.05, 0.5), MAGENTA, "glow");
      for (const s of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          const x = s * (1.8 + i * 1.6);
          add(localGeo(new T.ConeGeometry(0.22, 0.55, 6), x, WALL + 0.58, 0.65), i % 2 ? GOLD : CHROME, "steel");
        }
      }

      // Grand stepped marquee canopy over the entrance.
      box(-4.8, 4.8, 3.45, 4.22, 0.56, 2.15, PLUM);
      box(-4.95, 4.95, 4.22, 4.34, 0.5, 2.28, CHROME, "steel");
      box(-4.95, 4.95, 3.36, 3.46, 0.5, 2.28, GOLD, "steel");
      box(-4.65, 4.65, 3.32, 3.38, 0.7, 2.0, GOLD, "inside");

      // Neon-trimmed header board & main exterior title sign.
      box(-4.6, 4.6, 4.74, 5.92, 0.56, 0.76, INDIGO_DARK);
      box(-4.72, 4.72, 5.92, 6.02, 0.52, 0.82, CYAN, "inside");
      box(-4.72, 4.72, 4.64, 4.74, 0.52, 0.82, MAGENTA, "inside");
      sign(localSign("Meistro's Circus Arcade", 0, 5.33, 0.81, 8.2, 0));

      // Chrome-and-neon doorway portal frame.
      for (const s of [-1, 1]) {
        box(s * (DOOR_HALF + 0.16) - 0.14, s * (DOOR_HALF + 0.16) + 0.14, 0, DOOR_TOP + 0.2, 0.45, 0.78, CHROME, "steel");
        box(s * (DOOR_HALF + 0.34) - 0.05, s * (DOOR_HALF + 0.34) + 0.05, 0.35, DOOR_TOP + 0.15, 0.66, 0.8, CYAN, "inside");
      }
      box(-DOOR_HALF - 0.28, DOOR_HALF + 0.28, DOOR_TOP + 0.14, DOOR_TOP + 0.32, 0.45, 0.82, CHROME, "steel");

      // Flanking glowing retro display windows left & right of entrance.
      for (const s of [-1, 1]) {
        const cx = s * 5.2;
        box(cx - 1.55, cx + 1.55, 1.0, 3.2, 0.54, 0.62, INDIGO_DARK);
        box(cx - 1.42, cx + 1.42, 1.12, 3.08, 0.62, 0.66, s < 0 ? 0x1e5c78 : 0x62245a, "inside");
        // Stylized arcade silhouette shapes inside window display.
        box(cx - 0.9, cx - 0.35, 1.2, 2.35, 0.66, 0.69, CYAN, "inside");
        box(cx - 0.15, cx + 0.45, 1.2, 2.65, 0.66, 0.69, MAGENTA, "inside");
        box(cx + 0.62, cx + 1.15, 1.2, 2.15, 0.66, 0.69, GOLD, "inside");
        // Chrome window frame & neon border.
        box(cx - 1.64, cx + 1.64, 0.94, 1.04, 0.52, 0.74, CHROME, "steel");
        box(cx - 1.64, cx + 1.64, 3.16, 3.26, 0.52, 0.74, CHROME, "steel");
        box(cx - 1.64, cx - 1.52, 0.94, 3.26, 0.52, 0.74, s < 0 ? CYAN : MAGENTA, "inside");
        box(cx + 1.52, cx + 1.64, 0.94, 3.26, 0.52, 0.74, s < 0 ? CYAN : MAGENTA, "inside");
      }

      // Star-patterned terrazzo entrance apron & twin neon entry pylons.
      box(-5.2, 5.2, -0.04, 0.02, 0.56, 2.65, 0x262d4d);
      box(-1.6, 1.6, 0.015, 0.026, 0.6, 2.55, 0x352559);
      box(-1.7, 1.7, 0.018, 0.028, 2.52, 2.64, CYAN, "inside");
      for (const s of [-1, 1]) {
        const lx = s * 4.65;
        const lz = 2.05;
        add(localGeo(new T.CylinderGeometry(0.18, 0.28, 0.36, 8), lx, 0.18, lz), CHROME, "steel");
        add(localGeo(new T.CylinderGeometry(0.08, 0.11, 2.9, 8), lx, 1.65, lz), INDIGO, "steel");
        add(localGeo(new T.TorusGeometry(0.24, 0.045, 6, 14), lx, 2.6, lz, 0, Math.PI / 2), s < 0 ? CYAN : MAGENTA, "inside");
        add(localGeo(new T.SphereGeometry(0.26, 10, 8), lx, 3.3, lz), s < 0 ? CYAN : GOLD, "glow");
        add(localGeo(new T.ConeGeometry(0.32, 0.28, 8), lx, 3.68, lz), CHROME, "steel");
        const lp = arcadeLocalToWorld({ x: lx, y: 0, z: lz });
        solid(lp.x - 0.2, lp.x + 0.2, OY, OY + 3.5, lp.z - 0.2, lp.z + 0.2);
        lamp(lp.x, OY, lp.z);
      }

      // ---------- Interior retro-futuristic arcade hall ----------
      // Midnight terrazzo floor with neon aisle guide strips.
      box(-INNER, INNER, -0.12, 0.02, -DEPTH, -0.3, INDIGO_DARK);
      // Subtle floor grid seams.
      for (let z = -DEPTH + 1.5; z < -1.0; z += 2.4) {
        box(-INNER + 0.1, INNER - 0.1, 0.02, 0.024, z - 0.03, z + 0.03, 0x22294a);
      }
      for (const x of [-4.2, -1.8, 1.8, 4.2]) {
        box(x - 0.035, x + 0.035, 0.02, 0.025, -DEPTH + 1.0, -1.0, x === -4.2 || x === 4.2 ? 0x1d4a66 : 0x22294a);
      }
      // Illuminated neon floor guide tracks along both cabinet aisles.
      for (const [x, col] of [[-4.1, CYAN], [4.1, MAGENTA]]) {
        box(x - 0.045, x + 0.045, 0.021, 0.028, -15.4, -3.4, col, "inside");
      }
      // Back pinball alley carpet runner.
      box(-6.0, 6.0, 0.021, 0.03, -18.5, -16.4, PLUM);
      box(-6.05, 6.05, 0.023, 0.032, -16.42, -16.32, MINT, "inside");
      // Central Meetup Lounge circular neon-rimmed carpet (x = 0, z = -9.6).
      add(localGeo(new T.CylinderGeometry(2.85, 2.88, 0.02, 24), 0, 0.024, -9.6), PLUM);
      add(localGeo(new T.TorusGeometry(2.84, 0.045, 6, 32), 0, 0.038, -9.6, 0, Math.PI / 2), CYAN, "inside");
      add(localGeo(new T.TorusGeometry(2.35, 0.03, 6, 28), 0, 0.036, -9.6, 0, Math.PI / 2), GOLD, "inside");

      // Central Meetup Lounge holo-table pedestal & octagonal top.
      add(localGeo(new T.CylinderGeometry(0.45, 0.54, 0.08, 10), 0, 0.06, -9.6), CHROME, "steel");
      add(localGeo(new T.CylinderGeometry(0.18, 0.24, 0.72, 10), 0, 0.44, -9.6), INDIGO, "steel");
      add(localGeo(new T.CylinderGeometry(0.82, 0.78, 0.1, 8), 0, 0.84, -9.6), PLUM);
      add(localGeo(new T.TorusGeometry(0.81, 0.035, 6, 16), 0, 0.88, -9.6, 0, Math.PI / 2), CYAN, "inside");
      add(localGeo(new T.CylinderGeometry(0.42, 0.42, 0.02, 8), 0, 0.9, -9.6), CYAN, "inside");

      // Side & back interior wall finishes, pilasters, neon rails and retro poster panels.
      for (const s of [-1, 1]) {
        const face = s > 0 ? INNER : -INNER;
        const inner = s > 0 ? INNER - 0.1 : -INNER + 0.1;
        box(Math.min(face, inner), Math.max(face, inner), 0.02, CEILING, -DEPTH, -0.3, INDIGO);
        // Dark plum lower wainscot and glowing horizontal neon trim rails.
        box(s > 0 ? INNER - 0.16 : -INNER, s > 0 ? INNER : -INNER + 0.16, 0.02, 2.25, -DEPTH, -0.3, PLUM);
        box(s > 0 ? INNER - 0.2 : -INNER, s > 0 ? INNER : -INNER + 0.2, 2.26, 2.34, -DEPTH + 0.4, -0.6, s < 0 ? CYAN : MAGENTA, "inside");
        box(s > 0 ? INNER - 0.2 : -INNER, s > 0 ? INNER : -INNER + 0.2, CEILING - 0.48, CEILING - 0.38, -DEPTH + 0.4, -0.6, s < 0 ? MAGENTA : GOLD, "inside");
        // Chrome pilasters along side walls.
        for (const z of [-19.5, -16.0, -12.5, -9.0, -5.5, -2.2]) {
          box(s > 0 ? INNER - 0.24 : -INNER, s > 0 ? INNER : -INNER + 0.24, 0.02, CEILING - 0.15, z - 0.16, z + 0.16, CHROME, "steel");
        }
        // Retro geometric wall art / neon poster plaques above the cabinets.
        for (const [i, z] of [-6.9, -12.1].entries()) {
          const px0 = s > 0 ? INNER - 0.18 : -INNER + 0.12;
          const px1 = s > 0 ? INNER - 0.12 : -INNER + 0.18;
          box(px0, px1, 2.75, 4.75, z - 1.15, z + 1.15, INDIGO_DARK);
          box(s > 0 ? INNER - 0.21 : -INNER + 0.16, s > 0 ? INNER - 0.16 : -INNER + 0.21, 2.85, 4.65, z - 1.02, z + 1.02, i === 0 ? (s < 0 ? 0x206888 : 0x22685a) : (s < 0 ? 0x6a285f : 0x705024), "inside");
          box(s > 0 ? INNER - 0.23 : -INNER + 0.18, s > 0 ? INNER - 0.18 : -INNER + 0.23, 3.45, 4.05, z - 0.65, z + 0.65, i === 0 ? GOLD : CYAN, "inside");
        }
      }

      // Back wall (Pinball Alley feature backdrop with giant retro bumper emblem).
      box(-INNER, INNER, 0.02, CEILING, -DEPTH - 0.04, -DEPTH + 0.08, INDIGO);
      box(-INNER, INNER, 0.02, 2.35, -DEPTH, -DEPTH + 0.18, PLUM);
      box(-INNER + 0.3, INNER - 0.3, 2.35, 2.45, -DEPTH + 0.14, -DEPTH + 0.24, MINT, "inside");
      box(-INNER + 0.3, INNER - 0.3, CEILING - 0.45, CEILING - 0.34, -DEPTH + 0.14, -DEPTH + 0.24, CYAN, "inside");
      // Giant decorative chrome-and-neon pinball starburst centerpiece on back wall.
      add(localGeo(new T.TorusGeometry(1.55, 0.085, 8, 32), 0, 3.85, -DEPTH + 0.26), MAGENTA, "inside");
      add(localGeo(new T.TorusGeometry(1.05, 0.065, 8, 24), 0, 3.85, -DEPTH + 0.28), CYAN, "inside");
      add(localGeo(new T.TorusGeometry(0.55, 0.055, 6, 18), 0, 3.85, -DEPTH + 0.3), GOLD, "inside");
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        add(localGeo(new T.BoxGeometry(0.075, 1.4, 0.055).translate(0, 0.65, 0), 0, 3.85, -DEPTH + 0.24, 0, 0, a), CHROME, "steel");
      }
      // Crisp neon-framed header plaque above Pinball Alley.
      box(-3.2, 3.2, 5.56, 6.26, -DEPTH + 0.08, -DEPTH + 0.24, INDIGO_DARK);
      box(-3.28, 3.28, 6.26, 6.33, -DEPTH + 0.08, -DEPTH + 0.28, CYAN, "inside");
      box(-3.28, 3.28, 5.5, 5.57, -DEPTH + 0.08, -DEPTH + 0.28, MAGENTA, "inside");

      // Front interior wall finish flanking the door.
      box(-INNER, -DOOR_HALF - 0.16, 0.02, CEILING, -0.3, -0.18, INDIGO);
      box(DOOR_HALF + 0.16, INNER, 0.02, CEILING, -0.3, -0.18, INDIGO);
      box(-INNER, INNER, DOOR_TOP + 0.16, CEILING, -0.3, -0.18, INDIGO);
      box(-DOOR_HALF - 0.2, -DOOR_HALF, 0.02, CEILING, -0.34, 0.16, CHROME, "steel");
      box(DOOR_HALF, DOOR_HALF + 0.2, 0.02, CEILING, -0.34, 0.16, CHROME, "steel");

      // Ceiling & illuminated coffer beams.
      box(-INNER, INNER, CEILING - 0.12, CEILING + 0.04, -DEPTH, -0.3, INDIGO_DARK);
      for (let z = -DEPTH + 2.0; z <= -2.0; z += 3.2) {
        box(-INNER, INNER, CEILING - 0.36, CEILING - 0.12, z - 0.18, z + 0.18, PLUM);
        box(-INNER + 1.4, INNER - 1.4, CEILING - 0.4, CEILING - 0.34, z - 0.05, z + 0.05, Math.abs(Math.round(z)) % 2 ? CYAN : MAGENTA, "inside");
      }

      // Front-right Directory & Meetup Noticeboard Kiosk (x = 5.7, z = -3.0).
      box(5.25, 6.2, 0.02, 1.08, -3.5, -2.5, INDIGO);
      box(5.2, 6.25, 1.08, 1.18, -3.55, -2.45, CHROME, "steel");
      box(5.32, 6.12, 1.18, 1.98, -3.45, -2.55, PLUM);
      box(5.28, 5.34, 1.28, 1.88, -3.35, -2.65, CYAN, "inside");
      box(5.36, 6.08, 1.28, 1.88, -2.55, -2.49, GOLD, "inside");
      box(5.22, 6.22, 1.98, 2.06, -3.5, -2.5, MAGENTA, "inside");

      // Interior zone signage (rendered cleanly via World's shared sign atlas).
      sign(localSign("PINBALL ALLEY", 0, 5.91, -DEPTH + 0.3, 5.6, 0));
      sign(localSign("STARLIGHT ROW", -INNER + 0.28, 5.25, -9.5, 5.2, Math.PI / 2));
      sign(localSign("NEON CO-OP · 963 DECK", INNER - 0.28, 5.25, -9.5, 6.0, -Math.PI / 2));
      sign(localSign("ARCADE DIRECTORY", 5.72, 2.38, -2.46, 2.6, 0));
    },
  });
}

// ---------- Animated Procedural CRT Screen Textures ----------

const SCREEN_THEMES = ["grid", "rally", "orbit", "rhythm"];

function drawArcadeScreen(ctx, theme, phase, calm) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const t = calm ? 1.2 : phase;

  // Deep CRT backdrop.
  ctx.fillStyle = "#080d22";
  ctx.fillRect(0, 0, w, h);

  if (theme === "grid") {
    // Retro-futuristic horizon synth grid & stars.
    ctx.fillStyle = "#1a0e36";
    ctx.fillRect(0, 0, w, h * 0.48);
    // Sun disc.
    ctx.fillStyle = "#ff5cb8";
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.42, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffc766";
    ctx.fillRect(w * 0.5 - 16, h * 0.34, 32, 6);
    // Perspective grid lines.
    ctx.strokeStyle = "#38e8ff";
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 6; i++) {
      const y = h * 0.48 + ((i * 10 + (t * 24) % 10) / 60) * (h * 0.52);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + i * 7, h * 0.48);
      ctx.lineTo(w * 0.5 + i * 28, h);
      ctx.stroke();
    }
  } else if (theme === "rally") {
    // Wireframe neon race track & speed chevrons.
    ctx.strokeStyle = "#ff5cb8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.25);
    ctx.lineTo(w * 0.08, h);
    ctx.moveTo(w * 0.64, h * 0.25);
    ctx.lineTo(w * 0.92, h);
    ctx.stroke();
    ctx.fillStyle = "#ffc766";
    const shift = (t * 30) % 24;
    for (let i = 0; i < 4; i++) {
      const y = h * 0.3 + i * 18 + shift * 0.5;
      ctx.fillRect(w * 0.48, y % h, 5, 9);
    }
    const carX = w * 0.5 + Math.sin(t * 2.1) * 18;
    ctx.fillStyle = "#38e8ff";
    ctx.fillRect(carX - 10, h - 22, 20, 12);
    ctx.fillStyle = "#fff3d6";
    ctx.fillRect(carX - 6, h - 20, 12, 5);
  } else if (theme === "orbit") {
    // Orbital rings & neon pulse star.
    ctx.strokeStyle = "#38f2b2";
    ctx.lineWidth = 1.5;
    for (const r of [14, 24, 34]) {
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "#ffc766";
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, 6, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 3; i++) {
      const a = t * (1.2 + i * 0.5) + i * 2.1;
      const r = 14 + i * 10;
      ctx.fillStyle = ["#38e8ff", "#ff5cb8", "#38f2b2"][i];
      ctx.beginPath();
      ctx.arc(w * 0.5 + Math.cos(a) * r, h * 0.5 + Math.sin(a) * r, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Neon equalizer & retro co-op standby display.
    const cols = 8;
    const barW = (w - 20) / cols;
    const palette = ["#38e8ff", "#ff5cb8", "#ffc766", "#38f2b2"];
    for (let i = 0; i < cols; i++) {
      const level = 0.25 + 0.65 * Math.abs(Math.sin(t * 2.4 + i * 0.75));
      const bh = Math.round(level * (h - 28));
      ctx.fillStyle = palette[i % palette.length];
      ctx.fillRect(10 + i * barW + 2, h - 10 - bh, barW - 4, bh);
    }
    ctx.fillStyle = "#fff3d6";
    ctx.fillRect(12, 8, w - 24, 3);
  }

  // Subtle CRT scanline frame border.
  ctx.strokeStyle = "#38e8ff88";
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, w - 4, h - 4);
}

// ---------- Dynamic Arcade View ----------

export class ArcadeView {
  constructor({ scene, world = null, touch = false, tier = "medium" } = {}) {
    this.scene = scene;
    this.world = world;
    this.touch = touch;
    this.tier = tier;
    this.budget = arcadeBudget(tier, { touch });
    this.visible = false;
    this.inside = false;
    this.culled = true;
    this.distance = Infinity;
    this.time = 0;
    this.screenAccum = 0;
    this.layer = null;
    this.errors = [];
    this.screenCanvases = [];
    this.screenMeshes = [];
    this.marqueeBulbs = [];
    this.pinballGlows = [];
    this.accentLights = [];
    this.disposables = [];

    this.group = new T.Group();
    this.group.name = "circus-arcade";
    this.group.position.set(OX, OY, OZ);
    this.group.rotation.y = OYAW;
    if (scene) scene.add(this.group);

    this.#build();
    this.setQuality(tier, { touch });
  }

  #track(obj) {
    this.disposables.push(obj);
    return obj;
  }

  #material(color, options = {}) {
    return this.#track(new T.MeshStandardMaterial({
      color: new T.Color(color),
      roughness: options.roughness ?? 0.35,
      metalness: options.metalness ?? 0.2,
      emissive: new T.Color(options.emissive ?? 0x000000),
      emissiveIntensity: options.emissiveIntensity ?? 0,
      transparent: options.transparent === true,
      opacity: options.opacity ?? 1,
      depthWrite: options.depthWrite !== false,
      side: options.doubleSided ? T.DoubleSide : T.FrontSide,
    }));
  }

  #build() {
    this.#buildScreens();
    this.#buildMarqueeBulbs();
    this.#buildPinballGlows();
    this.#buildLoungeCenterpiece();
    this.#buildLights();
    this.#buildMotes();
  }

  #buildScreens() {
    // Four lightweight shared 128x96 canvas textures mapped onto all 8 cabinet CRTs.
    const materials = [];
    for (const theme of SCREEN_THEMES) {
      let texture = null;
      let ctx = null;
      if (typeof document !== "undefined" && typeof document.createElement === "function") {
        const canvas = document.createElement("canvas");
        canvas.width = 128;
        canvas.height = 96;
        ctx = canvas.getContext?.("2d") ?? null;
        if (ctx) {
          drawArcadeScreen(ctx, theme, 0, false);
          texture = this.#track(new T.CanvasTexture(canvas));
          texture.colorSpace = T.SRGBColorSpace;
          texture.minFilter = T.LinearFilter;
          texture.magFilter = T.LinearFilter;
        }
      }
      const mat = this.#track(new T.MeshBasicMaterial({
        color: 0xffffff,
        map: texture,
      }));
      if (!texture) mat.color.setHex(theme === "grid" ? CYAN : theme === "rally" ? MAGENTA : theme === "orbit" ? MINT : GOLD);
      this.screenCanvases.push({ theme, ctx, texture, mat });
      materials.push(mat);
    }

    const screenGeo = this.#track(new T.PlaneGeometry(0.56, 0.44));
    ARCADE_CABINETS.forEach((cab, index) => {
      const mat = materials[index % materials.length];
      const holder = new T.Group();
      holder.position.set(cab.x, 0.02, cab.z);
      holder.rotation.y = cab.yaw;
      const mesh = new T.Mesh(screenGeo, mat);
      mesh.position.set(0, 1.34, 0.215);
      mesh.rotation.x = -0.22;
      mesh.name = `arcade-screen:${cab.id}`;
      holder.add(mesh);
      this.group.add(holder);
      this.screenMeshes.push({ mesh, index, accent: cab.accent });
    });
  }

  #buildMarqueeBulbs() {
    const bulbGeo = this.#track(new T.SphereGeometry(0.08, 7, 6));
    const total = 20;
    const palette = [GOLD, CYAN, MAGENTA];
    for (let i = 0; i < total; i++) {
      const t = i / (total - 1);
      const x = -4.55 + t * 9.1;
      const color = palette[i % palette.length];
      const mat = this.#material(color, { emissive: color, emissiveIntensity: 0.9, roughness: 0.2 });
      const mesh = new T.Mesh(bulbGeo, mat);
      mesh.position.set(x, 3.84, 2.2);
      mesh.name = `arcade-bulb:${i}`;
      this.group.add(mesh);
      this.marqueeBulbs.push({ mesh, mat, index: i, color });
    }
  }

  #buildPinballGlows() {
    const domeGeo = this.#track(new T.CylinderGeometry(0.09, 0.1, 0.08, 8));
    const backGeo = this.#track(new T.PlaneGeometry(0.66, 0.56));
    let idx = 0;
    for (const pin of ARCADE_PINBALLS) {
      const backMat = this.#material(pin.accent, {
        emissive: pin.accent,
        emissiveIntensity: 0.85,
        roughness: 0.25,
        transparent: true,
        opacity: 0.82,
      });
      const back = new T.Mesh(backGeo, backMat);
      back.position.set(pin.x, 1.48, pin.z - 0.41);
      this.group.add(back);
      this.pinballGlows.push({ mesh: back, mat: backMat, index: idx++, base: 0.85, phase: idx * 0.9 });

      for (const [bx, bz] of [[-0.14, -0.18], [0.14, -0.18]]) {
        const bMat = this.#material(GOLD, { emissive: pin.accent, emissiveIntensity: 0.95, roughness: 0.2 });
        const dome = new T.Mesh(domeGeo, bMat);
        dome.position.set(pin.x + bx, 1.2, pin.z + bz);
        this.group.add(dome);
        this.pinballGlows.push({ mesh: dome, mat: bMat, index: idx++, base: 1.0, phase: idx * 1.1 });
      }
    }
  }

  #buildLoungeCenterpiece() {
    // Overhead floating twin neon rings above the Meetup Lounge.
    this.neonCrown = new T.Group();
    this.neonCrown.position.set(0, 4.75, -9.6);
    this.group.add(this.neonCrown);
    this.outerRingMat = this.#material(CYAN, { emissive: CYAN, emissiveIntensity: 1.1, roughness: 0.2 });
    this.innerRingMat = this.#material(MAGENTA, { emissive: MAGENTA, emissiveIntensity: 1.0, roughness: 0.2 });
    const outerRing = new T.Mesh(this.#track(new T.TorusGeometry(2.25, 0.065, 8, 32)), this.outerRingMat);
    outerRing.rotation.x = Math.PI / 2;
    const innerRing = new T.Mesh(this.#track(new T.TorusGeometry(1.45, 0.055, 8, 28)), this.innerRingMat);
    innerRing.rotation.x = Math.PI / 2;
    innerRing.position.y = -0.32;
    this.neonCrown.add(outerRing, innerRing);

    // Floating translucent holographic diamond prism over the Meetup Lounge table.
    this.holoPrismMat = this.#material(CYAN, {
      emissive: CYAN,
      emissiveIntensity: 1.15,
      roughness: 0.15,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.holoPrism = new T.Mesh(this.#track(new T.OctahedronGeometry(0.28, 0)), this.holoPrismMat);
    this.holoPrism.position.set(0, 1.52, -9.6);
    this.group.add(this.holoPrism);
  }

  #buildLights() {
    const defs = [
      { x: 0, y: 4.5, z: -9.6, color: CYAN, intensity: 9, distance: 13 },
      { x: -4.8, y: 3.4, z: -9.5, color: MAGENTA, intensity: 7, distance: 10 },
      { x: 4.8, y: 3.4, z: -9.5, color: GOLD, intensity: 7, distance: 10 },
      { x: 0, y: 3.6, z: -18.2, color: MINT, intensity: 8, distance: 11 },
    ];
    for (const def of defs) {
      const light = new T.PointLight(def.color, def.intensity, def.distance, 1.7);
      light.position.set(def.x, def.y, def.z);
      light.castShadow = false;
      light.userData.base = def.intensity;
      this.group.add(light);
      this.accentLights.push(light);
    }
  }

  #buildMotes() {
    const rand = seeded(6220);
    const max = 36;
    const positions = new Float32Array(max * 3);
    for (let i = 0; i < max; i++) {
      positions[i * 3] = -6.5 + rand() * 13.0;
      positions[i * 3 + 1] = 1.6 + rand() * 4.4;
      positions[i * 3 + 2] = -20.2 + rand() * 18.0;
    }
    const geometry = this.#track(new T.BufferGeometry());
    geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
    const material = this.#track(new T.PointsMaterial({
      color: 0x62e8ff,
      size: 0.08,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: T.AdditiveBlending,
      sizeAttenuation: true,
    }));
    this.motes = new T.Points(geometry, material);
    this.motes.frustumCulled = false;
    this.group.add(this.motes);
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
    this.budget = arcadeBudget(tier, { touch });
    this.accentLights.forEach((light, i) => {
      light.visible = i < this.budget.lights;
      light.castShadow = this.budget.shadows && i === 0;
    });
    this.marqueeBulbs.forEach((b, i) => {
      b.mesh.visible = i < this.budget.marqueeBulbs;
    });
    this.pinballGlows.forEach((p, i) => {
      p.mesh.visible = i < this.budget.pinballGlows;
    });
    if (this.motes) {
      this.motes.visible = this.budget.particles > 0;
      this.motes.geometry.setDrawRange(0, Math.min(this.budget.particles, this.motes.geometry.attributes.position.count));
    }
    if (this.layer !== null) this.group.traverse((o) => o.layers.set(this.layer));
  }

  update(dt, { camera = null, night = 0, active = true, inside = null, calm = false } = {}) {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    const eye = camera?.position ?? camera ?? null;
    const point = eye && Number.isFinite(eye.x) ? { x: eye.x, y: eye.y ?? 0, z: eye.z } : null;
    const distance = point ? arcadeDistance(point) : Infinity;
    this.distance = distance;
    this.inside = inside === null ? Boolean(point && arcadeContains(point)) : inside === true;
    this.visible = Boolean(active) && (this.inside || distance <= ARCADE.cullDistance);
    this.culled = !this.visible;
    this.group.visible = this.visible;
    if (!this.visible) return this.diagnostics();

    const nightBoost = 0.85 + 0.35 * Math.min(1, Math.max(0, night));
    this.time += calm ? step * 0.25 : step;

    // Animated CRT cabinet screens (throttled by budget.screenFps; static crisp frame in calm mode).
    const interval = 1 / Math.max(1, this.budget.screenFps);
    this.screenAccum += step;
    if (this.screenAccum >= interval || step === 0) {
      this.screenAccum = 0;
      for (const entry of this.screenCanvases) {
        if (!entry.ctx || !entry.texture) continue;
        drawArcadeScreen(entry.ctx, entry.theme, this.time, calm);
        entry.texture.needsUpdate = true;
      }
    }

    // Marquee chaser bulbs (steady glow under reduced motion).
    const chaseIndex = Math.floor(this.time * 5.5);
    for (const bulb of this.marqueeBulbs) {
      if (!bulb.mesh.visible) continue;
      if (calm) {
        bulb.mat.emissiveIntensity = 0.85 * nightBoost;
      } else {
        const lit = (bulb.index + chaseIndex) % 3 === 0;
        bulb.mat.emissiveIntensity = (lit ? 1.55 : 0.45) * nightBoost;
      }
    }

    // Pinball playfield bumper glows.
    for (const p of this.pinballGlows) {
      if (!p.mesh.visible) continue;
      const pulse = calm ? 0.9 : 0.65 + 0.55 * Math.abs(Math.sin(this.time * 2.8 + p.phase));
      p.mat.emissiveIntensity = p.base * pulse * nightBoost;
    }

    // Overhead neon crown & holo-prism.
    if (this.neonCrown) {
      if (!calm) this.neonCrown.rotation.y += step * 0.35;
      this.outerRingMat.emissiveIntensity = (calm ? 1.0 : 0.95 + 0.25 * Math.sin(this.time * 1.9)) * nightBoost;
      this.innerRingMat.emissiveIntensity = (calm ? 0.9 : 0.85 + 0.25 * Math.cos(this.time * 2.3)) * nightBoost;
    }
    if (this.holoPrism) {
      if (!calm) {
        this.holoPrism.rotation.y += step * 0.95;
        this.holoPrism.position.y = 1.52 + Math.sin(this.time * 2.2) * 0.08;
      } else {
        this.holoPrism.position.y = 1.52;
      }
    }

    // Accent point lights.
    this.accentLights.forEach((light, i) => {
      if (!light.visible) return;
      const base = light.userData.base ?? 8;
      const wave = calm ? 1 : 0.92 + 0.12 * Math.sin(this.time * 1.6 + i * 1.4);
      light.intensity = base * wave * nightBoost;
    });

    if (this.motes?.visible && !calm) {
      this.motes.rotation.y = Math.sin(this.time * 0.2) * 0.04;
      this.motes.position.y = Math.sin(this.time * 0.55) * 0.08;
    }
    return this.diagnostics();
  }

  get lamps() {
    const out = [];
    if (!this.visible) return out;
    for (const light of this.accentLights) {
      if (!light.visible) continue;
      const p = arcadeLocalToWorld({ x: light.position.x, y: light.position.y, z: light.position.z });
      out.push({ x: p.x, y: p.y, z: p.z, power: 1.15, color: light.color.clone() });
    }
    return out;
  }

  diagnostics() {
    return {
      visible: this.visible,
      inside: this.inside,
      culled: this.culled,
      distance: this.distance,
      tier: this.budget.tier,
      touch: this.touch,
      lights: this.accentLights.filter((l) => l.visible).length,
      screens: this.screenMeshes.length,
      screenFps: this.budget.screenFps,
      marqueeBulbs: this.marqueeBulbs.filter((b) => b.mesh.visible).length,
      pinballGlows: this.pinballGlows.filter((p) => p.mesh.visible).length,
      particles: this.motes?.visible ? this.budget.particles : 0,
      errors: [...this.errors],
    };
  }

  dispose() {
    for (const item of this.disposables) item?.dispose?.();
    this.disposables.length = 0;
    for (const light of this.accentLights) light.dispose?.();
    if (this.group.parent) this.group.parent.remove(this.group);
  }
}
