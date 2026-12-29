// filename: server/src/world-store.js
// Versioned per-town durable world store. Choice: an atomic JSON snapshot file
// outside the static web root (zero dependencies, Node >=20.6). Writes use a
// temp file + fsync + atomic rename; mutations are serialized synchronously in
// one service process. Migrations back up the previous file first. Ephemeral
// presence/auth sessions remain in their own in-memory stores.

import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  copyFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { AuthError } from "./errors.js";
import { createMineState } from "./mine.js";
import { createPitState } from "./pit.js";
import { createPublicWorksState } from "./public-works.js";
import { createScenarioState } from "./scenario.js";
import { weatherSeedForTown } from "./weather.js";
import {
  CONSTRUCTION_PLOT,
  WORLD_LIMITS,
  WORLD_SCHEMA_VERSION,
  stableStringify,
} from "./world-format.js";

export const WORLD_STORE_VERSION = WORLD_SCHEMA_VERSION;

function freshState({ townId, deploymentProfile, now }) {
  return {
    schemaVersion: WORLD_SCHEMA_VERSION,
    townId,
    deploymentProfile,
    createdAt: now,
    updatedAt: now,
    revision: 0,
    weather: {
      seed: weatherSeedForTown(townId),
      segmentSeconds: 120,
      updatedAt: now,
    },
    profiles: {},
    journal: [],
    notices: [],
    construction: {
      plotId: CONSTRUCTION_PLOT.id,
      revision: 0,
      objects: [],
      history: [],
    },
    scenario: createScenarioState(),
    mine: createMineState(),
    pit: createPitState(),
    publicWorks: createPublicWorksState(),
    audit: [],
    idempotency: {},
  };
}

const MIGRATIONS = {
  // Future schema migrations: 1 -> 2 functions here, each returning next state.
};

function migrateState(raw, { townId, deploymentProfile, now }) {
  let state = raw;
  let version = Number(state?.schemaVersion);
  if (!Number.isInteger(version) || version < 1) throw new Error("invalid_schema_version");
  if (version > WORLD_SCHEMA_VERSION) throw new Error("unsupported_schema_version");
  const migrationsApplied = [];
  while (version < WORLD_SCHEMA_VERSION) {
    const migrate = MIGRATIONS[version];
    if (typeof migrate !== "function") throw new Error("missing_migration");
    state = migrate(state, { now });
    state.schemaVersion = version + 1;
    version += 1;
    migrationsApplied.push(version);
  }
  if (state.townId !== townId) throw new Error("wrong_town_store");
  if (state.deploymentProfile !== deploymentProfile) throw new Error("wrong_profile_store");
  state.profiles ??= {};
  state.journal ??= [];
  state.notices ??= [];
  state.audit ??= [];
  state.idempotency ??= {};
  state.construction ??= { plotId: CONSTRUCTION_PLOT.id, revision: 0, objects: [], history: [] };
  state.construction.objects ??= [];
  state.construction.history ??= [];
  state.scenario ??= createScenarioState();
  // Added in v0.9.0 without a schema bump: older services carry the key along untouched.
  state.mine = { ...createMineState(), ...state.mine };
  // Added in v0.13.0 the same way.
  state.pit = { ...createPitState(), ...state.pit };
  // Added in v0.19.0 the same way; cooperative public works are opt-in.
  state.publicWorks = { ...createPublicWorksState(), ...state.publicWorks };
  state.publicWorks.projects ??= {};
  state.publicWorks.receipts ??= [];
  state.publicWorks.history ??= [];
  return { state, migrationsApplied };
}

function validateLoaded(raw, context) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("invalid_store_file");
  const { state, migrationsApplied } = migrateState(raw, context);
  return { state, migrationsApplied };
}

export class WorldStore {
  constructor({
    filePath,
    townId,
    deploymentProfile = "live",
    clock = Date.now,
    maxJournalEntries = WORLD_LIMITS.journalList,
    logger = null,
  } = {}) {
    if (!filePath) throw new Error("filePath required");
    this.filePath = resolve(filePath);
    this.townId = String(townId ?? "");
    this.deploymentProfile = deploymentProfile;
    this.clock = clock;
    this.maxJournalEntries = maxJournalEntries;
    this.logger = logger;
    this.backups = [];
    mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });
    this.state = this.#loadOrCreate();
  }

  #loadOrCreate() {
    const now = this.clock();
    if (!existsSync(this.filePath)) {
      const state = freshState({ townId: this.townId, deploymentProfile: this.deploymentProfile, now });
      this.#write(state);
      this.logger?.info?.("world_store_created");
      return state;
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(this.filePath, "utf8"));
    } catch {
      throw new Error("invalid_store_file");
    }
    const { state, migrationsApplied } = validateLoaded(raw, {
      townId: this.townId,
      deploymentProfile: this.deploymentProfile,
      now,
    });
    if (migrationsApplied.length) {
      this.#backupFile(`pre-migration-v${raw.schemaVersion}`);
      state.updatedAt = now;
      this.#write(state);
      this.logger?.info?.(`world_store_migrated:${migrationsApplied.at(-1)}`);
    }
    this.logger?.info?.("world_store_loaded");
    return state;
  }

  #backupFile(label) {
    const stamp = new Date(this.clock()).toISOString().replace(/[:.]/g, "-");
    const dest = `${this.filePath}.${label}-${stamp}.bak`;
    copyFileSync(this.filePath, dest);
    this.backups.push(dest);
    return dest;
  }

  #write(state) {
    const tmp = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
    const payload = `${JSON.stringify(state, null, 2)}\n`;
    const fd = openSync(tmp, "w", 0o600);
    try {
      writeFileSync(fd, payload, "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.filePath);
  }

  #prune(state) {
    const now = this.clock();
    const cutoff = now - WORLD_LIMITS.idempotencyTtlMs;
    for (const [key, record] of Object.entries(state.idempotency)) {
      if (!record || record.expiresAt <= now) delete state.idempotency[key];
    }
    if (Object.keys(state.idempotency).length > WORLD_LIMITS.idempotencyList) {
      const sorted = Object.entries(state.idempotency).sort(
        (a, b) => (a[1].createdAt ?? 0) - (b[1].createdAt ?? 0),
      );
      while (sorted.length > WORLD_LIMITS.idempotencyList) {
        delete state.idempotency[sorted.shift()[0]];
      }
    }
    if (state.journal.length > this.maxJournalEntries) {
      state.journal = state.journal
        .sort((a, b) => a.createdAt - b.createdAt)
        .slice(-this.maxJournalEntries);
    }
    if (state.notices.length > WORLD_LIMITS.noticeList) {
      state.notices = state.notices.slice(-WORLD_LIMITS.noticeList);
    }
    if (state.audit.length > WORLD_LIMITS.auditList) {
      state.audit = state.audit.slice(-WORLD_LIMITS.auditList);
    }
    if (state.construction.history.length > WORLD_LIMITS.constructionHistory) {
      state.construction.history = state.construction.history.slice(-WORLD_LIMITS.constructionHistory);
    }
    if (state.scenario?.history?.length > WORLD_LIMITS.scenarioHistory) {
      state.scenario.history = state.scenario.history.slice(-WORLD_LIMITS.scenarioHistory);
    }
    if (state.publicWorks?.receipts?.length > 512) {
      state.publicWorks.receipts = state.publicWorks.receipts.slice(-512);
    }
    if (state.publicWorks?.history?.length > 5) {
      state.publicWorks.history = state.publicWorks.history.slice(-5);
    }
    void cutoff;
  }

  /** Return an isolated snapshot; callers never receive the live object. */
  snapshot() {
    return JSON.parse(JSON.stringify(this.state));
  }

  /** Serialized synchronous mutation with atomic persistence. */
  update(mutator, { audit = null } = {}) {
    const draft = JSON.parse(JSON.stringify(this.state));
    const beforeRevision = draft.revision;
    const result = mutator(draft);
    if (result === false) return false;
    const now = this.clock();
    draft.updatedAt = now;
    if (draft.revision === beforeRevision) draft.revision += 1;
    if (audit) {
      draft.audit.push({
        id: `audit-${draft.revision}-${draft.audit.length}`,
        at: now,
        revision: draft.revision,
        ...audit,
      });
    }
    this.#prune(draft);
    this.#write(draft);
    this.state = draft;
    return result;
  }

  /** Runs an idempotent mutation. Same key + fingerprint returns the stored result. */
  idempotent({ actorId, key, fingerprint, ttlMs = WORLD_LIMITS.idempotencyTtlMs, audit = null }, action) {
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
      throw new AuthError("invalid_idempotency_key", 400);
    }
    const scope = `${actorId}|${key}`;
    const existing = this.state.idempotency[scope];
    if (existing && existing.expiresAt > this.clock()) {
      if (existing.fingerprint !== fingerprint) throw new AuthError("idempotency_conflict", 409);
      return { result: JSON.parse(JSON.stringify(existing.result)), duplicate: true };
    }
    const result = this.update((draft) => {
      const now = this.clock();
      const startedRevision = draft.revision;
      const value = action(draft);
      if (value === false) return false;
      const stored = JSON.parse(JSON.stringify(value));
      draft.idempotency[scope] = {
        fingerprint,
        result: stored,
        createdAt: now,
        expiresAt: now + ttlMs,
        revision: startedRevision + 1,
      };
      return stored;
    }, { audit });
    if (result === false) throw new AuthError("action_failed", 400);
    return { result, duplicate: false };
  }

  pruneJournal(retentionMs, now = this.clock()) {
    if (!Number.isFinite(retentionMs) || retentionMs <= 0) return 0;
    // Runs every 30 s. Don't rewrite the file and bump the revision for nothing.
    if (!this.state.journal.some((entry) => entry.retainedUntil <= now)) return 0;
    return this.update((draft) => {
      const before = draft.journal.length;
      draft.journal = draft.journal.filter((entry) => entry.retainedUntil > now);
      return before - draft.journal.length;
    });
  }

  createBackup(destPath) {
    const dest = resolve(destPath);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    writeFileSync(dest, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
    return dest;
  }

  restoreFrom(sourcePath) {
    const source = resolve(sourcePath);
    const raw = JSON.parse(readFileSync(source, "utf8"));
    const { state } = validateLoaded(raw, {
      townId: this.townId,
      deploymentProfile: this.deploymentProfile,
      now: this.clock(),
    });
    if (existsSync(this.filePath)) this.#backupFile("pre-restore");
    this.#write(state);
    this.state = state;
    return this.snapshot();
  }

  fileInfo() {
    const stats = existsSync(this.filePath) ? statSync(this.filePath) : null;
    return {
      path: this.filePath,
      exists: Boolean(stats),
      bytes: stats?.size ?? 0,
      mtime: stats ? new Date(stats.mtimeMs).toISOString() : null,
      revision: this.state.revision,
      schemaVersion: this.state.schemaVersion,
      townId: this.state.townId,
      profile: this.state.deploymentProfile,
    };
  }

  removeBackup(path) {
    try {
      unlinkSync(resolve(path));
      return true;
    } catch {
      return false;
    }
  }
}

export { stableStringify };
