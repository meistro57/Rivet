// filename: server/src/world-service.js
// Mission 05 durable world service: resident profiles, explicit consent-based
// feedback journal, shared weather snapshots, protected test plot construction
// and the hidden-cavern surprise scenario. Every operation is authenticated by
// the caller's current resident credential before it reaches this service.

import { AuthError } from "./errors.js";
import {
  MINE_DEFAULTS,
  MINE_GUARD_RETENTION_MS,
  applyMineAction,
  findMineReceipt,
  forgetMiner,
  mineSummary,
  publicMineState,
  resetMine,
  rollbackMine,
  validateMineAction,
} from "./mine.js";
import {
  PIT_DEFAULTS,
  applyPitAction,
  findPitReceipt,
  forgetThrower,
  pitSummary,
  publicPitState,
  resetPit,
  rollbackPit,
  validatePitAction,
} from "./pit.js";
import { RateLimiter } from "./rate-limit.js";
import {
  PUBLIC_WORKS_DEFAULTS,
  applyPublicWorksDelivery,
  findPublicWorksReceipt,
  forgetPublicWorksContributor,
  publicPublicWorksState,
  publicWorksSummary,
  resetPublicWorks,
  rollbackPublicWorks,
  validatePublicWorksAction,
} from "./public-works.js";
import { PUBLIC_WORKS_PROJECT_IDS, publicWorksById } from "../../js/public-works-core.js";
import {
  SCENARIO_CARTRIDGE,
  SCENARIO_ID,
  createScenarioState,
  deriveSevenDimensions,
  scenarioNotice,
  scenarioPreview,
  scenarioPublicView,
  scenarioTriggerMatches,
} from "./scenario.js";
import {
  CONSTRUCTION_PLOT,
  JOURNAL_CATEGORIES,
  WORLD_LIMITS,
  publicConstructionObject,
  publicConstructionState,
  sanitizeWorldText,
  validateConstructionPlace,
  validateJournalInput,
  validateProfileUpdate,
  worldDigest,
} from "./world-format.js";
import { weatherAt, weatherSeedForTown, describeWeather } from "./weather.js";
import { randomToken, sanitizeDisplayName, sha256B64url } from "./util.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function actorRef(residentId) {
  return sha256B64url(`rivet-world-actor-v1|${residentId}`).slice(0, 16);
}

function ownProfile(profile) {
  if (!profile) return null;
  return {
    displayName: profile.displayName,
    look: { ...profile.look },
    rivets: [...profile.rivets],
    achievements: profile.achievements.map((item) => ({ ...item })),
    syncEnabled: profile.syncEnabled,
    shareDisplayName: profile.shareDisplayName,
    shareStats: profile.shareStats,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

function ownJournalEntry(entry) {
  return {
    id: entry.id,
    category: entry.category,
    text: entry.text,
    context: entry.context,
    version: entry.version,
    createdAt: entry.createdAt,
    retainedUntil: entry.retainedUntil,
  };
}

function requireIdempotencyKey(payload) {
  const key = payload?.idempotencyKey;
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
    throw new AuthError("invalid_idempotency_key", 400);
  }
  return key;
}

export class WorldService {
  constructor({
    config,
    store = null,
    clock = Date.now,
    logger = null,
    presence = null,
  } = {}) {
    this.config = config;
    this.store = store;
    this.clock = clock;
    this.logger = logger;
    this.presence = presence;
    this.enabled = Boolean(store) && config?.world?.enabled !== false;
    this.weatherSegmentSeconds =
      config?.world?.weatherSegmentSeconds ?? config?.world?.weatherSegmentSeconds ?? 120;
    this.feedbackRetentionDays = config?.world?.feedbackRetentionDays ?? 180;
    this.mineRules = { ...MINE_DEFAULTS, ...config?.world?.mining };
    this.pitRules = { ...PIT_DEFAULTS, ...config?.world?.blastPit };
    this.publicWorksRules = {
      ...PUBLIC_WORKS_DEFAULTS,
      ...config?.world?.publicWorks,
      mineRules: this.mineRules,
    };
    this.mutationLimiter = new RateLimiter({
      max: config?.world?.mutationRatePerMinute ?? 60,
      windowMs: 60_000,
      clock,
    });
    this.journalLimiter = new RateLimiter({
      max: config?.world?.journalRatePerTenMinutes ?? 10,
      windowMs: 10 * 60_000,
      clock,
    });
    this.cleanupTimer = setInterval(() => {
      this.mutationLimiter.cleanup();
      this.journalLimiter.cleanup();
    }, 60_000);
    this.cleanupTimer.unref?.();
  }

  #requireStore() {
    if (!this.enabled || !this.store) throw new AuthError("world_disabled", 503);
    return this.store;
  }

  #requireTestMutation() {
    if (
      this.config?.deploymentProfile === "live" &&
      this.config?.world?.allowLiveMutations !== true
    ) {
      throw new AuthError("live_world_mutations_disabled", 403);
    }
  }

  #limit(limiter, actorId, action) {
    const result = limiter.check(`${action}|${actorId}`);
    if (!result.allowed) {
      const error = new AuthError("rate_limited", 429);
      error.retryAfter = result.retryAfterSeconds;
      throw error;
    }
  }

  weatherSnapshot(state = this.store.snapshot(), now = this.clock()) {
    const weather = weatherAt(state.weather.seed, now, {
      segmentSeconds: state.weather.segmentSeconds ?? this.weatherSegmentSeconds,
    });
    weather.label = describeWeather(weather);
    return weather;
  }

  #activeResidents() {
    try {
      return this.presence?.summary?.().count ?? 0;
    } catch {
      return 0;
    }
  }

  #maybeTriggerScenario(now = this.clock()) {
    const state = this.store.snapshot();
    if (!scenarioTriggerMatches(state.scenario, this.weatherSnapshot(state, now), {
      activeResidents: this.#activeResidents(),
    })) {
      return false;
    }
    this.adminDirectorTrigger({ weatherType: this.weatherSnapshot(state, now).type });
    this.logger?.info?.("world_scenario_auto_triggered");
    return true;
  }

  publicState(residentId) {
    const store = this.#requireStore();
    const now = this.clock();
    this.#maybeTriggerScenario(now);
    const state = store.snapshot();
    const weather = this.weatherSnapshot(state, now);
    return {
      ok: true,
      revision: state.revision,
      serverTime: now,
      weather,
      noticeboard: [...state.notices].reverse().slice(0, 20),
      construction: publicConstructionState(state.construction, residentId),
      scenario: scenarioPublicView(state.scenario, residentId, weather.type),
      mine: this.#mineView(state.mine, residentId, now),
      pit: this.#pitView(state.pit, residentId, now),
      publicWorks: this.#publicWorksView(state.publicWorks, state.mine, residentId, now),
      myProfile: ownProfile(state.profiles[residentId]),
      myJournal: state.journal
        .filter((entry) => entry.residentId === residentId)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(ownJournalEntry),
      retention: {
        feedbackDays: this.feedbackRetentionDays,
        journalCategories: JOURNAL_CATEGORIES,
        mineGuardDays: Math.round(MINE_GUARD_RETENTION_MS / DAY_MS),
      },
    };
  }

  updateProfile(residentId, residentName, payload = {}) {
    const store = this.#requireStore();
    this.#limit(this.mutationLimiter, residentId, "profile");
    const key = requireIdempotencyKey(payload);
    const update = validateProfileUpdate(payload);
    const fingerprint = worldDigest(payload);
    const result = store.idempotent(
      {
        actorId: residentId,
        key,
        fingerprint,
        audit: { action: "profile_update", actorRef: actorRef(residentId) },
      },
      (draft) => {
        const now = this.clock();
        const existing = draft.profiles[residentId];
        const rivets = [...update.rivets];
        const achievements = [];
        if (rivets.length >= WORLD_LIMITS.rivetsMax) {
          achievements.push({
            id: "golden-hard-hat",
            source: "client-reported",
            verified: false,
          });
        }
        draft.profiles[residentId] = {
          residentId,
          displayName: sanitizeDisplayName(residentName),
          look: update.look,
          rivets,
          achievements,
          syncEnabled: update.syncEnabled,
          shareDisplayName: update.shareDisplayName,
          shareStats: update.shareStats,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          revision: (existing?.revision ?? 0) + 1,
        };
        return { ok: true, profile: ownProfile(draft.profiles[residentId]) };
      },
    );
    this.logger?.info?.("world_profile_updated");
    return { ...result.result, duplicate: result.duplicate };
  }

  deleteProfile(residentId, payload = {}) {
    const store = this.#requireStore();
    this.#limit(this.mutationLimiter, residentId, "profile");
    const key = requireIdempotencyKey(payload);
    const fingerprint = worldDigest(payload);
    const result = store.idempotent(
      {
        actorId: residentId,
        key,
        fingerprint,
        audit: { action: "profile_delete", actorRef: actorRef(residentId) },
      },
      (draft) => {
        delete draft.profiles[residentId];
        const before = draft.journal.length;
        draft.journal = draft.journal.filter((entry) => entry.residentId !== residentId);
        const minerDeleted = forgetMiner(draft.mine, residentId, { now: this.clock() });
        forgetThrower(draft.pit, residentId);
        forgetPublicWorksContributor(draft.publicWorks, residentId);
        return { ok: true, deleted: true, journalDeleted: before - draft.journal.length, minerDeleted };
      },
    );
    this.logger?.info?.("world_profile_deleted");
    return { ...result.result, duplicate: result.duplicate };
  }

  addJournal(residentId, payload = {}) {
    const store = this.#requireStore();
    this.#limit(this.journalLimiter, residentId, "journal");
    const key = requireIdempotencyKey(payload);
    const input = validateJournalInput(payload);
    const fingerprint = worldDigest(payload);
    const retentionMs = this.feedbackRetentionDays * DAY_MS;
    const result = store.idempotent(
      {
        actorId: residentId,
        key,
        fingerprint,
        audit: { action: "journal_add", actorRef: actorRef(residentId), category: input.category },
      },
      (draft) => {
        const now = this.clock();
        const entry = {
          id: randomToken(12),
          residentId,
          category: input.category,
          text: input.text,
          context: input.context,
          version: input.version,
          createdAt: now,
          retainedUntil: now + retentionMs,
        };
        draft.journal.push(entry);
        return { ok: true, entry: ownJournalEntry(entry) };
      },
    );
    this.logger?.info?.("world_journal_added");
    return { ...result.result, duplicate: result.duplicate };
  }

  deleteJournalEntry(residentId, payload = {}) {
    const store = this.#requireStore();
    this.#limit(this.mutationLimiter, residentId, "journal-delete");
    const key = requireIdempotencyKey(payload);
    const entryId = payload.entryId;
    if (typeof entryId !== "string" || !/^[A-Za-z0-9_-]{4,64}$/.test(entryId)) {
      throw new AuthError("invalid_entry_id", 400);
    }
    const fingerprint = worldDigest(payload);
    const result = store.idempotent(
      {
        actorId: residentId,
        key,
        fingerprint,
        audit: { action: "journal_delete", actorRef: actorRef(residentId) },
      },
      (draft) => {
        const index = draft.journal.findIndex(
          (entry) => entry.id === entryId && entry.residentId === residentId,
        );
        if (index < 0) throw new AuthError("journal_not_found", 404);
        draft.journal.splice(index, 1);
        return { ok: true, deleted: true, entryId };
      },
    );
    this.logger?.info?.("world_journal_deleted");
    return { ...result.result, duplicate: result.duplicate };
  }

  placeConstruction(residentId, payload = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    this.#limit(this.mutationLimiter, residentId, "construction-place");
    const key = requireIdempotencyKey(payload);
    const place = validateConstructionPlace(payload);
    const fingerprint = worldDigest(payload);
    const result = store.idempotent(
      {
        actorId: residentId,
        key,
        fingerprint,
        audit: { action: "construction_place", actorRef: actorRef(residentId) },
      },
      (draft) => {
        const construction = draft.construction;
        if (construction.plotId !== CONSTRUCTION_PLOT.id) {
          construction.plotId = CONSTRUCTION_PLOT.id;
        }
        if (construction.objects.length >= CONSTRUCTION_PLOT.maxObjects) {
          throw new AuthError("plot_full", 409);
        }
        if (
          construction.objects.some(
            (object) => object.cellX === place.cellX && object.cellZ === place.cellZ,
          )
        ) {
          throw new AuthError("cell_occupied", 409);
        }
        const now = this.clock();
        const object = {
          id: randomToken(10),
          primitive: place.primitive,
          cellX: place.cellX,
          cellZ: place.cellZ,
          rotation: place.rotation,
          createdBy: residentId,
          createdAt: now,
        };
        construction.objects.push(object);
        construction.revision += 1;
        construction.history.push({
          id: randomToken(8),
          revision: construction.revision,
          action: "place",
          objectId: object.id,
          before: null,
          after: { ...object },
          actorRef: actorRef(residentId),
          at: now,
          undone: false,
        });
        return {
          ok: true,
          object: publicConstructionObject(object, residentId),
          construction: publicConstructionState(construction, residentId),
        };
      },
    );
    this.logger?.info?.("world_construction_placed");
    return { ...result.result, duplicate: result.duplicate };
  }

  removeConstruction(residentId, payload = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    this.#limit(this.mutationLimiter, residentId, "construction-remove");
    const key = requireIdempotencyKey(payload);
    const objectId = payload.objectId;
    if (typeof objectId !== "string" || !/^[A-Za-z0-9_-]{4,64}$/.test(objectId)) {
      throw new AuthError("invalid_object", 400);
    }
    const fingerprint = worldDigest(payload);
    const result = store.idempotent(
      {
        actorId: residentId,
        key,
        fingerprint,
        audit: { action: "construction_remove", actorRef: actorRef(residentId) },
      },
      (draft) => {
        const construction = draft.construction;
        const index = construction.objects.findIndex((object) => object.id === objectId);
        if (index < 0) throw new AuthError("object_not_found", 404);
        const object = construction.objects[index];
        if (object.createdBy !== residentId) throw new AuthError("not_owner", 403);
        construction.objects.splice(index, 1);
        construction.revision += 1;
        construction.history.push({
          id: randomToken(8),
          revision: construction.revision,
          action: "remove",
          objectId,
          before: { ...object },
          after: null,
          actorRef: actorRef(residentId),
          at: this.clock(),
          undone: false,
        });
        return {
          ok: true,
          removed: objectId,
          construction: publicConstructionState(construction, residentId),
        };
      },
    );
    this.logger?.info?.("world_construction_removed");
    return { ...result.result, duplicate: result.duplicate };
  }

  undoConstruction(residentId, payload = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    this.#limit(this.mutationLimiter, residentId, "construction-undo");
    const key = requireIdempotencyKey(payload);
    const fingerprint = worldDigest(payload);
    const ref = actorRef(residentId);
    const result = store.idempotent(
      {
        actorId: residentId,
        key,
        fingerprint,
        audit: { action: "construction_undo", actorRef: ref },
      },
      (draft) => {
        const construction = draft.construction;
        const history = [...construction.history]
          .filter((entry) => entry.actorRef === ref && !entry.undone && ["place", "remove"].includes(entry.action))
          .sort((a, b) => b.revision - a.revision);
        const entry = history[0];
        if (!entry) throw new AuthError("nothing_to_undo", 409);
        if (entry.action === "place") {
          const index = construction.objects.findIndex((object) => object.id === entry.objectId);
          if (index < 0) throw new AuthError("nothing_to_undo", 409);
          construction.objects.splice(index, 1);
        } else {
          const occupied = construction.objects.some(
            (object) =>
              object.cellX === entry.before.cellX && object.cellZ === entry.before.cellZ,
          );
          if (occupied) throw new AuthError("cell_occupied", 409);
          construction.objects.push({ ...entry.before });
        }
        entry.undone = true;
        construction.revision += 1;
        return {
          ok: true,
          undone: entry.id,
          construction: publicConstructionState(construction, residentId),
        };
      },
    );
    this.logger?.info?.("world_construction_undone");
    return { ...result.result, duplicate: result.duplicate };
  }

  interactScenario(residentId, payload = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    this.#limit(this.mutationLimiter, residentId, "scenario");
    const key = requireIdempotencyKey(payload);
    if (payload.scenarioId !== SCENARIO_ID) throw new AuthError("invalid_scenario", 400);
    const action = payload.action;
    if (!["discover", "clue"].includes(action)) throw new AuthError("invalid_action", 400);
    const clueIds = new Set(SCENARIO_CARTRIDGE.clues.map((clue) => clue.id));
    if (action === "clue" && !clueIds.has(payload.clueId)) {
      throw new AuthError("invalid_clue", 400);
    }
    const fingerprint = worldDigest(payload);
    const result = store.idempotent(
      {
        actorId: residentId,
        key,
        fingerprint,
        audit: { action: `scenario_${action}`, actorRef: actorRef(residentId) },
      },
      (draft) => {
        const scenario = draft.scenario;
        if (scenario.status !== "active") throw new AuthError("scenario_not_active", 409);
        const now = this.clock();
        let notice = null;
        if (action === "discover") {
          if (!scenario.discovered[residentId]) scenario.discovered[residentId] = now;
          return {
            ok: true,
            scenario: scenarioPublicView(scenario, residentId),
            alreadyDiscovered: false,
          };
        }
        if (!scenario.discovered[residentId]) throw new AuthError("scenario_not_discovered", 409);
        scenario.clues[residentId] ??= [];
        if (!scenario.clues[residentId].includes(payload.clueId)) {
          scenario.clues[residentId].push(payload.clueId);
        }
        if (!scenario.globalClues.includes(payload.clueId)) {
          scenario.globalClues.push(payload.clueId);
        }
        if (scenario.globalClues.length >= clueIds.size) {
          scenario.status = "completed";
          scenario.completedAt = now;
          notice = {
            id: randomToken(10),
            kind: "scenario",
            scenarioId: SCENARIO_ID,
            text: scenarioNotice(scenario),
            createdAt: now,
          };
          draft.notices.push(notice);
          scenario.publicNoticeId = notice.id;
          this.logger?.info?.("world_scenario_completed");
        }
        return {
          ok: true,
          scenario: scenarioPublicView(scenario, residentId),
          notice,
        };
      },
    );
    return { ...result.result, duplicate: result.duplicate };
  }

  // ---------- The cavern mine (issue #49) ----------

  /** Why the mine is shut, or null if it is open for business. */
  #mineClosed() {
    if (!this.mineRules.enabled) return "mining_disabled";
    if (this.config?.deploymentProfile === "live" && this.config?.world?.allowLiveMining !== true) {
      return "live_mining_disabled";
    }
    return null;
  }

  #mineView(mine, residentId, now) {
    const reason = this.#mineClosed();
    return reason ? { available: false, at: now, reason } : publicMineState(mine, residentId, now, this.mineRules);
  }

  mineAct(residentId, payload = {}) {
    const store = this.#requireStore();
    const closed = this.#mineClosed();
    if (closed) throw new AuthError(closed, closed === "mining_disabled" ? 503 : 403);
    this.#limit(this.mutationLimiter, residentId, "mine");
    const action = validateMineAction(payload);
    const fingerprint = worldDigest(payload);
    const now = this.clock();
    const before = store.snapshot().mine;
    const earlier = findMineReceipt(before, residentId, action.key, fingerprint);
    if (earlier) {
      return { ok: true, duplicate: true, outcome: earlier, mine: this.#mineView(before, residentId, now) };
    }
    // Only openings are audited: every swing would push the operator's own entries out of the list.
    const audit = action.act === "blast" ? { action: "mine_blast", actorRef: actorRef(residentId), sealId: action.sealId } : null;
    const result = store.update(
      (draft) => {
        const outcome = applyMineAction(draft.mine, residentId, action, fingerprint, now, this.mineRules);
        return { ok: true, duplicate: false, outcome, mine: this.#mineView(draft.mine, residentId, now) };
      },
      { audit },
    );
    if (audit) this.logger?.info?.("world_mine_seal_opened");
    return result;
  }

  adminMineReset({ wipeBags = false } = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    const now = this.clock();
    const mine = store.update(
      (draft) => {
        resetMine(draft.mine, now, { wipeBags });
        return mineSummary(draft.mine, now);
      },
      { audit: { action: wipeBags ? "mine_reset_with_bags" : "mine_reset", actorRef: "operator" } },
    );
    this.logger?.info?.("world_mine_reset");
    return { ok: true, mine };
  }

  adminMineRollback() {
    const store = this.#requireStore();
    this.#requireTestMutation();
    const now = this.clock();
    const mine = store.update(
      (draft) => {
        rollbackMine(draft.mine);
        return mineSummary(draft.mine, now);
      },
      { audit: { action: "mine_rollback", actorRef: "operator" } },
    );
    this.logger?.info?.("world_mine_rolled_back");
    return { ok: true, mine };
  }

  // ---------- The Blast Pit (issue #72) ----------

  /** Why the pit is shut, or null if it is open. */
  #pitClosed() {
    if (!this.pitRules.enabled) return "pit_disabled";
    if (this.config?.deploymentProfile === "live" && this.config?.world?.allowLiveBlastPit !== true) return "live_pit_disabled";
    return null;
  }

  #pitView(pit, residentId, now) {
    const reason = this.#pitClosed();
    return reason ? { available: false, at: now, reason } : publicPitState(pit, residentId, now, this.pitRules);
  }

  pitAct(residentId, payload = {}) {
    const store = this.#requireStore();
    const closed = this.#pitClosed();
    if (closed) throw new AuthError(closed, closed === "pit_disabled" ? 503 : 403);
    this.#limit(this.mutationLimiter, residentId, "pit");
    const action = validatePitAction(payload);
    const fingerprint = worldDigest(payload);
    const now = this.clock();
    const before = store.snapshot().pit;
    const earlier = findPitReceipt(before, residentId, action.key, fingerprint);
    if (earlier) return { ok: true, duplicate: true, outcome: earlier, pit: this.#pitView(before, residentId, now) };
    // Only refills are audited, because only they throw work away. Each can be rolled back.
    const audit = action.act === "refill" ? { action: "pit_refill", actorRef: actorRef(residentId), blasts: before.blasts.length } : null;
    const result = store.update(
      (draft) => {
        const outcome = applyPitAction(draft.pit, residentId, action, fingerprint, now, this.pitRules);
        return { ok: true, duplicate: false, outcome, pit: this.#pitView(draft.pit, residentId, now) };
      },
      { audit },
    );
    if (audit) this.logger?.info?.("world_pit_refilled");
    return result;
  }

  #adminPit(name, change) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    const now = this.clock();
    const pit = store.update(
      (draft) => {
        change(draft.pit, now);
        return pitSummary(draft.pit, now);
      },
      { audit: { action: `pit_${name}`, actorRef: "operator" } },
    );
    this.logger?.info?.(`world_pit_${name}`);
    return { ok: true, pit };
  }

  adminPitReset() {
    return this.#adminPit("reset", resetPit);
  }

  adminPitRollback() {
    return this.#adminPit("rollback", rollbackPit);
  }

  // ---------- Cooperative Public Works (issue #59) ----------

  /** Why Public Works is shut, or null if it is open. */
  #publicWorksClosed() {
    if (!this.publicWorksRules.enabled) return "public_works_disabled";
    if (this.config?.deploymentProfile === "live" && this.config?.world?.allowLivePublicWorks !== true) {
      return "live_public_works_disabled";
    }
    return null;
  }

  #publicWorksView(works, mine, residentId, now) {
    const reason = this.#publicWorksClosed();
    return publicPublicWorksState(works, mine, residentId, now, this.publicWorksRules, {
      unavailableReason: reason,
    });
  }

  publicWorksAct(residentId, payload = {}, residentName = "") {
    const store = this.#requireStore();
    const closed = this.#publicWorksClosed();
    if (closed) throw new AuthError(closed, closed === "public_works_disabled" ? 503 : 403);
    this.#limit(this.mutationLimiter, residentId, "public-works");
    const action = validatePublicWorksAction(payload, this.publicWorksRules);
    const fingerprint = worldDigest(payload);
    const now = this.clock();
    const before = store.snapshot();
    const earlier = findPublicWorksReceipt(before.publicWorks, residentId, action.key, fingerprint);
    if (earlier) {
      return {
        ok: true,
        duplicate: true,
        outcome: earlier,
        mine: this.#mineView(before.mine, residentId, now),
        publicWorks: this.#publicWorksView(before.publicWorks, before.mine, residentId, now),
      };
    }
    const result = store.update((draft) => {
      const outcome = applyPublicWorksDelivery(
        draft.publicWorks,
        draft.mine,
        residentId,
        action,
        fingerprint,
        now,
        this.publicWorksRules,
        { residentName, notices: draft.notices },
      );
      return {
        ok: true,
        duplicate: false,
        outcome,
        mine: this.#mineView(draft.mine, residentId, now),
        publicWorks: this.#publicWorksView(draft.publicWorks, draft.mine, residentId, now),
      };
    });
    if (result.outcome.completedNow) this.logger?.info?.("world_public_works_completed");
    return result;
  }

  #adminPublicWorks(name, change) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    const projectId = PUBLIC_WORKS_PROJECT_IDS[0];
    const manifest = publicWorksById(projectId);
    const now = this.clock();
    const project = store.update(
      (draft) => change(draft.publicWorks, manifest, this.publicWorksRules.requirements, now),
      { audit: { action: `public_works_${name}`, actorRef: "operator", projectId } },
    );
    this.logger?.info?.(`world_public_works_${name}`);
    const state = store.snapshot();
    return {
      ok: true,
      project,
      publicWorks: publicWorksSummary(state.publicWorks, now, this.publicWorksRules),
    };
  }

  adminPublicWorksReset() {
    return this.#adminPublicWorks("reset", resetPublicWorks);
  }

  adminPublicWorksRollback() {
    return this.#adminPublicWorks("rollback", rollbackPublicWorks);
  }

  prune(now = this.clock()) {
    const store = this.#requireStore();
    return store.pruneJournal(this.feedbackRetentionDays * DAY_MS, now);
  }

  // ---------- Operator CLI / director controls ----------

  adminStatus() {
    const store = this.#requireStore();
    const state = store.snapshot();
    const weather = this.weatherSnapshot(state);
    return {
      file: store.fileInfo(),
      revision: state.revision,
      weather,
      profiles: Object.keys(state.profiles).length,
      journalEntries: state.journal.length,
      notices: state.notices.length,
      construction: {
        revision: state.construction.revision,
        objects: state.construction.objects.length,
      },
      scenario: {
        id: state.scenario.id,
        status: state.scenario.status,
        armed: state.scenario.armed,
        discoveredCount: Object.keys(state.scenario.discovered ?? {}).length,
        globalClues: state.scenario.globalClues ?? [],
      },
      mine: { closed: this.#mineClosed(), ...mineSummary(state.mine, this.clock()) },
      pit: { closed: this.#pitClosed(), ...pitSummary(state.pit, this.clock()) },
      publicWorks: {
        closed: this.#publicWorksClosed(),
        ...publicWorksSummary(state.publicWorks, this.clock(), this.publicWorksRules),
      },
    };
  }

  adminSummary({ since = null, category = null, version = null } = {}) {
    const store = this.#requireStore();
    const state = store.snapshot();
    const entries = state.journal
      .filter((entry) => {
        if (since && entry.createdAt < since) return false;
        if (category && entry.category !== category) return false;
        if (version && entry.version !== version) return false;
        return true;
      })
      .map((entry) => ({
        id: entry.id,
        residentRef: actorRef(entry.residentId),
        category: entry.category,
        version: entry.version,
        createdAt: new Date(entry.createdAt).toISOString(),
        retainedUntil: new Date(entry.retainedUntil).toISOString(),
        text: entry.text,
        context: entry.context,
        proposedIssueTitle: entry.text.split(/\n/)[0].slice(0, 90),
        requiresOwnerReview: true,
        untrustedData: true,
      }));
    return {
      exportedAt: new Date(this.clock()).toISOString(),
      town: state.townId,
      profile: state.deploymentProfile,
      count: entries.length,
      entries,
    };
  }

  adminDirectorPreview({ scenarioId = SCENARIO_ID, seed = "preview", weatherType = "fog" } = {}) {
    this.#requireStore();
    if (scenarioId !== SCENARIO_ID) throw new AuthError("invalid_scenario", 400);
    return { ok: true, preview: scenarioPreview({ seed, now: this.clock(), weatherType }) };
  }

  adminDirectorTrigger({ scenarioId = SCENARIO_ID, seed = null, weatherType = null } = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    if (scenarioId !== SCENARIO_ID) throw new AuthError("invalid_scenario", 400);
    const now = this.clock();
    const stateBefore = store.snapshot();
    const weather = this.weatherSnapshot(stateBefore, now);
    const resolvedSeed = typeof seed === "string" && seed ? seed.slice(0, 64) : stateBefore.scenario.seed || randomToken(8);
    const result = store.update(
      (draft) => {
        const previous = JSON.parse(JSON.stringify(draft.scenario));
        delete previous.history;
        draft.scenario.history.push({ at: now, snapshot: previous });
        if (draft.scenario.history.length > WORLD_LIMITS.scenarioHistory) {
          draft.scenario.history = draft.scenario.history.slice(-WORLD_LIMITS.scenarioHistory);
        }
        draft.scenario = {
          ...createScenarioState({ seed: resolvedSeed }),
          status: "active",
          armed: false,
          dimensions: deriveSevenDimensions({
            seed: resolvedSeed,
            weatherType: weatherType ?? weather.type,
            now,
          }),
          startedAt: now,
          history: draft.scenario.history,
        };
        return draft.scenario;
      },
      { audit: { action: "director_trigger", actorRef: "operator" } },
    );
    this.logger?.info?.("world_director_triggered");
    return { ok: true, scenario: result };
  }

  adminDirectorPause({ scenarioId = SCENARIO_ID } = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    if (scenarioId !== SCENARIO_ID) throw new AuthError("invalid_scenario", 400);
    const now = this.clock();
    const result = store.update(
      (draft) => {
        if (draft.scenario.status !== "active") throw new AuthError("scenario_not_active", 409);
        const previous = JSON.parse(JSON.stringify(draft.scenario));
        delete previous.history;
        draft.scenario.history.push({ at: now, snapshot: previous });
        if (draft.scenario.history.length > WORLD_LIMITS.scenarioHistory) {
          draft.scenario.history = draft.scenario.history.slice(-WORLD_LIMITS.scenarioHistory);
        }
        draft.scenario.status = "paused";
        return draft.scenario;
      },
      { audit: { action: "director_pause", actorRef: "operator" } },
    );
    return { ok: true, scenario: result };
  }

  adminDirectorArm({ scenarioId = SCENARIO_ID, armed = true } = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    if (scenarioId !== SCENARIO_ID) throw new AuthError("invalid_scenario", 400);
    const result = store.update(
      (draft) => {
        if (draft.scenario.status !== "idle") throw new AuthError("scenario_not_idle", 409);
        draft.scenario.armed = armed === true;
        return draft.scenario;
      },
      { audit: { action: "director_arm", actorRef: "operator" } },
    );
    return { ok: true, scenario: result };
  }

  adminDirectorReset({ scenarioId = SCENARIO_ID } = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    if (scenarioId !== SCENARIO_ID) throw new AuthError("invalid_scenario", 400);
    const now = this.clock();
    const result = store.update(
      (draft) => {
        const previous = JSON.parse(JSON.stringify(draft.scenario));
        delete previous.history;
        draft.scenario.history.push({ at: now, snapshot: previous });
        if (draft.scenario.history.length > WORLD_LIMITS.scenarioHistory) {
          draft.scenario.history = draft.scenario.history.slice(-WORLD_LIMITS.scenarioHistory);
        }
        const history = draft.scenario.history;
        const seed = draft.scenario.seed;
        const next = createScenarioState({ seed });
        next.history = history;
        draft.scenario = next;
        return draft.scenario;
      },
      { audit: { action: "director_reset", actorRef: "operator" } },
    );
    this.logger?.info?.("world_director_reset");
    return { ok: true, scenario: result };
  }

  adminDirectorRollback({ scenarioId = SCENARIO_ID } = {}) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    if (scenarioId !== SCENARIO_ID) throw new AuthError("invalid_scenario", 400);
    const result = store.update(
      (draft) => {
        const history = draft.scenario.history ?? [];
        const entry = history.pop();
        if (!entry) throw new AuthError("nothing_to_rollback", 409);
        draft.scenario = { ...entry.snapshot, history };
        return draft.scenario;
      },
      { audit: { action: "director_rollback", actorRef: "operator" } },
    );
    this.logger?.info?.("world_director_rolled_back");
    return { ok: true, scenario: result };
  }

  adminRollbackConstruction(targetRevision) {
    const store = this.#requireStore();
    this.#requireTestMutation();
    const target = Number(targetRevision);
    if (!Number.isInteger(target) || target < 0) throw new AuthError("invalid_revision", 400);
    const result = store.update(
      (draft) => {
        const construction = draft.construction;
        if (target > construction.revision) throw new AuthError("invalid_revision", 400);
        const toUndo = construction.history
          .filter((entry) => entry.revision > target)
          .sort((a, b) => b.revision - a.revision);
        for (const entry of toUndo) {
          if (entry.action === "place") {
            construction.objects = construction.objects.filter((object) => object.id !== entry.objectId);
          } else if (entry.action === "remove" && entry.before) {
            const occupied = construction.objects.some(
              (object) =>
                object.cellX === entry.before.cellX && object.cellZ === entry.before.cellZ,
            );
            if (!occupied) construction.objects.push({ ...entry.before });
          }
        }
        construction.revision = target;
        construction.history = construction.history.filter((entry) => entry.revision <= target);
        return construction;
      },
      { audit: { action: "operator_construction_rollback", actorRef: "operator", targetRevision: target } },
    );
    return { ok: true, construction: result };
  }

  stop() {
    clearInterval(this.cleanupTimer);
  }
}

export { CONSTRUCTION_PLOT };
