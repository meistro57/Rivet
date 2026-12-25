// filename: server/src/world-format.js
// Bound constants, canonical payload digests, privacy redaction and validated
// shapes for Mission 05 durable world state.

import { AuthError } from "./errors.js";
import { b64urlEncode, sha256 } from "./util.js";

export const WORLD_SCHEMA_VERSION = 1;
export const WORLD_LIMITS = Object.freeze({
  journalText: 1000,
  journalContext: 300,
  journalList: 200,
  noticeList: 50,
  auditList: 500,
  idempotencyList: 500,
  idempotencyTtlMs: 10 * 60 * 1000,
  profileLookMax: 16,
  rivetsMax: 28,
  constructionHistory: 200,
  scenarioHistory: 20,
});

export const JOURNAL_CATEGORIES = Object.freeze(["bug", "idea", "question"]);
export const ACHIEVEMENTS = Object.freeze(["golden-hard-hat"]);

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

export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item === undefined ? null : item)).join(",")}]`;
  }
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

export function worldDigest(payload) {
  return b64urlEncode(sha256(Buffer.from(stableStringify(payload ?? {}), "utf8")));
}

export function sanitizeWorldText(value, { maxLength, multiline = true, field = "text" } = {}) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new AuthError(`invalid_${field}`, 400);
  if (value.length > maxLength * 8 + 200) throw new AuthError(`invalid_${field}`, 400);
  let text = value.replace(/\r\n?/g, "\n");
  if (multiline) {
    text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  } else {
    text = text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ");
  }
  text = text.trim();
  if (text.length > maxLength) throw new AuthError(`invalid_${field}`, 400);
  return text;
}

const SECRET_PATTERNS = [
  /#pass=[A-Za-z0-9._-]+/gi,
  /#invite=[A-Za-z0-9._-]+/gi,
  /rivet1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /(?:refreshToken|access_token|client_secret|password)\s*[:=]\s*\S+/gi,
];

/** Redact accidental credential-like material before storing private feedback. */
export function redactSensitiveText(text) {
  let output = String(text ?? "");
  for (const pattern of SECRET_PATTERNS) output = output.replace(pattern, "[redacted]");
  return output;
}

export function validateLook(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AuthError("invalid_look", 400);
  const coat = Number(raw.coat);
  const skin = Number(raw.skin);
  const hat = Number(raw.hat);
  if (![coat, skin, hat].every((value) => Number.isInteger(value) && value >= 0 && value < WORLD_LIMITS.profileLookMax)) {
    throw new AuthError("invalid_look", 400);
  }
  return { coat, skin, hat };
}

export function validateRivets(raw) {
  if (!Array.isArray(raw) || raw.length > WORLD_LIMITS.rivetsMax) {
    throw new AuthError("invalid_rivets", 400);
  }
  const out = [];
  for (const value of raw) {
    if (!Number.isInteger(value) || value < 0 || value >= WORLD_LIMITS.rivetsMax) {
      throw new AuthError("invalid_rivets", 400);
    }
    if (!out.includes(value)) out.push(value);
  }
  out.sort((a, b) => a - b);
  return out;
}

export function validateProfileUpdate(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AuthError("invalid_profile", 400);
  const look = validateLook(raw.look);
  const rivets = validateRivets(raw.rivets ?? []);
  const syncEnabled = raw.syncEnabled !== false;
  const shareDisplayName = raw.shareDisplayName === true;
  const shareStats = raw.shareStats === true;
  return { look, rivets, syncEnabled, shareDisplayName, shareStats };
}

export function validateJournalInput(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AuthError("invalid_journal", 400);
  if (!JOURNAL_CATEGORIES.includes(raw.category)) throw new AuthError("invalid_category", 400);
  const text = redactSensitiveText(
    sanitizeWorldText(raw.text, { maxLength: WORLD_LIMITS.journalText, field: "journal_text" }),
  );
  if (text.length < 2) throw new AuthError("invalid_journal_text", 400);
  const context = redactSensitiveText(
    sanitizeWorldText(raw.context ?? "", { maxLength: WORLD_LIMITS.journalContext, field: "journal_context" }),
  );
  const version = sanitizeWorldText(raw.version ?? "", { maxLength: 24, multiline: false, field: "version" });
  return { category: raw.category, text, context, version };
}

export function validateConstructionPlace(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AuthError("invalid_construction", 400);
  const plotId = raw.plotId;
  if (plotId !== CONSTRUCTION_PLOT.id) throw new AuthError("invalid_plot", 400);
  const primitive = raw.primitive;
  if (typeof primitive !== "string" || !Object.prototype.hasOwnProperty.call(CONSTRUCTION_PLOT.primitives, primitive)) {
    throw new AuthError("invalid_primitive", 400);
  }
  const cellX = Number(raw.cellX);
  const cellZ = Number(raw.cellZ);
  if (
    !Number.isInteger(cellX) ||
    !Number.isInteger(cellZ) ||
    cellX < 0 ||
    cellX >= CONSTRUCTION_PLOT.cellsX ||
    cellZ < 0 ||
    cellZ >= CONSTRUCTION_PLOT.cellsZ
  ) {
    throw new AuthError("invalid_cell", 400);
  }
  const rotation = Number(raw.rotation ?? 0);
  if (![0, 90, 180, 270].includes(rotation)) throw new AuthError("invalid_rotation", 400);
  return { plotId, primitive, cellX, cellZ, rotation };
}

export function publicConstructionObject(object, viewerResidentId = null) {
  return {
    id: object.id,
    primitive: object.primitive,
    cellX: object.cellX,
    cellZ: object.cellZ,
    rotation: object.rotation,
    createdAt: object.createdAt,
    mine: viewerResidentId !== null && object.createdBy === viewerResidentId,
  };
}

export function publicConstructionState(construction, viewerResidentId = null) {
  return {
    plot: {
      id: CONSTRUCTION_PLOT.id,
      title: CONSTRUCTION_PLOT.title,
      cellsX: CONSTRUCTION_PLOT.cellsX,
      cellsZ: CONSTRUCTION_PLOT.cellsZ,
      cellSize: CONSTRUCTION_PLOT.cellSize,
      maxObjects: CONSTRUCTION_PLOT.maxObjects,
      center: CONSTRUCTION_PLOT.center,
      primitives: CONSTRUCTION_PLOT.primitives,
    },
    revision: construction.revision,
    objects: construction.objects.map((object) => publicConstructionObject(object, viewerResidentId)),
  };
}

export function cellPosition(cellX, cellZ) {
  const { center, cellsX, cellsZ, cellSize } = CONSTRUCTION_PLOT;
  return {
    x: center.x + (cellX - (cellsX - 1) / 2) * cellSize,
    z: center.z + (cellZ - (cellsZ - 1) / 2) * cellSize,
  };
}
