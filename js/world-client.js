// filename: js/world-client.js
// Authenticated durable-world client. Polls snapshots for late join/reconnect
// and sends signed, strictly scoped world actions. Ephemeral presence remains
// separate in PresenceController.

import { randomNonce, worldRequest } from "./discord-auth.js";

export class WorldClientError extends Error {
  constructor(code) {
    super(code);
    this.name = "WorldClientError";
    this.code = code;
  }
}

/** Is `held` a later look at the mine (or the pit) than `incoming`? Both are stamped by the service's clock. */
const newer = (held, incoming) =>
  Boolean(held?.available && incoming?.available) &&
  (held.at > incoming.at || (held.at === incoming.at && held.revision > incoming.revision));

/**
 * Mining and Public Works share one bag and one sequence number. Whichever
 * view has the later sequence is authoritative, so a slow poll for one view
 * cannot desynchronise the other and make the next action stale.
 */
function syncInventory(state) {
  if (!state) return state;
  const mineYou = state.mine?.available === true ? state.mine.you : null;
  const worksYou = state.publicWorks?.available === true ? state.publicWorks.you : null;
  if (!mineYou || !worksYou) return state;
  if (!Number.isSafeInteger(mineYou.seq) || !Number.isSafeInteger(worksYou.seq)) return state;
  const source = worksYou.seq > mineYou.seq ? worksYou : mineYou;
  if (!source.bag) return state;
  const bag = { ...source.bag };
  const nextMineYou = { ...mineYou, seq: source.seq, bag };
  const nextWorksYou = { ...worksYou, seq: source.seq, bag: { ...bag } };
  if (Number.isSafeInteger(source.tokens)) {
    nextMineYou.tokens = source.tokens;
    nextWorksYou.tokens = source.tokens;
  }
  return {
    ...state,
    mine: { ...state.mine, you: nextMineYou },
    publicWorks: { ...state.publicWorks, you: nextWorksYou },
  };
}

export class WorldClient {
  constructor({
    config,
    getSession,
    onState = () => {},
    onError = () => {},
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
    pollMs = 5000,
  } = {}) {
    this.config = config;
    this.getSession = getSession;
    this.onState = onState;
    this.onError = onError;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.pollMs = pollMs;
    this.state = null;
    this.error = null;
    this.timer = null;
    this.refreshing = false;
    this.disabled = config?.WORLD?.ENABLED !== true;
  }

  get enabled() {
    if (this.disabled) return false;
    const session = this.getSession?.();
    return Boolean(session?.credential && session?.secret && session?.payload?.jti && (session.auth || this.config?.DISCORD_AUTH));
  }

  #session() {
    const session = this.getSession?.();
    if (!session?.credential || !session?.secret || !session?.payload?.jti) {
      throw new WorldClientError("invalid_session");
    }
    const auth = session.auth ?? this.config?.DISCORD_AUTH;
    if (!auth) throw new WorldClientError("not_configured");
    return { ...session, auth };
  }

  async request({ action, path, payload = {} }) {
    if (!this.enabled) throw new WorldClientError("world_disabled");
    const session = this.#session();
    try {
      const data = await worldRequest({
        auth: session.auth,
        secret: session.secret,
        credential: session.credential,
        credentialId: session.payload.jti,
        action,
        path,
        payload,
        fetchImpl: this.fetchImpl,
        now: this.now(),
      });
      this.error = null;
      return data;
    } catch (error) {
      const code = error?.code ?? "world_unavailable";
      this.error = code;
      throw new WorldClientError(code);
    }
  }

  async refreshState() {
    if (!this.enabled || this.refreshing) return this.state;
    this.refreshing = true;
    try {
      const state = await this.request({ action: "state", path: "/world/state", payload: {} });
      // A poll that set off before our last swing must not wind the mine back.
      if (newer(this.state?.mine, state.mine)) state.mine = this.state.mine;
      if (newer(this.state?.pit, state.pit)) state.pit = this.state.pit;
      if (newer(this.state?.publicWorks, state.publicWorks)) state.publicWorks = this.state.publicWorks;
      this.state = syncInventory(state);
      this.onState(this.state);
      return this.state;
    } catch (error) {
      this.onError(error);
      return null;
    } finally {
      this.refreshing = false;
    }
  }

  start() {
    if (!this.enabled || this.timer) return;
    void this.refreshState();
    this.timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void this.refreshState();
    }, this.pollMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  dispose() {
    this.stop();
    this.state = null;
  }

  #key() {
    return randomNonce(16);
  }

  async updateProfile({ look, rivets, syncEnabled = true, shareDisplayName = false, shareStats = false }) {
    const result = await this.request({
      action: "profile-update",
      path: "/world/profile",
      payload: {
        idempotencyKey: this.#key(),
        look,
        rivets,
        syncEnabled,
        shareDisplayName,
        shareStats,
      },
    });
    await this.refreshState();
    return result;
  }

  async deleteProfile() {
    const result = await this.request({
      action: "profile-delete",
      path: "/world/profile/delete",
      payload: { idempotencyKey: this.#key() },
    });
    await this.refreshState();
    return result;
  }

  async addJournal({ category, text, context = "", version = "" }) {
    const result = await this.request({
      action: "journal-add",
      path: "/world/journal",
      payload: { idempotencyKey: this.#key(), category, text, context, version },
    });
    await this.refreshState();
    return result;
  }

  async deleteJournalEntry(entryId) {
    const result = await this.request({
      action: "journal-delete",
      path: "/world/journal/delete",
      payload: { idempotencyKey: this.#key(), entryId },
    });
    await this.refreshState();
    return result;
  }

  async placeConstruction({ plotId = "test-plot", primitive, cellX, cellZ, rotation }) {
    const result = await this.request({
      action: "construction-place",
      path: "/world/construction/place",
      payload: {
        idempotencyKey: this.#key(),
        plotId,
        primitive,
        cellX,
        cellZ,
        rotation,
      },
    });
    await this.refreshState();
    return result;
  }

  async removeConstruction(objectId) {
    const result = await this.request({
      action: "construction-remove",
      path: "/world/construction/remove",
      payload: { idempotencyKey: this.#key(), objectId },
    });
    await this.refreshState();
    return result;
  }

  async undoConstruction() {
    const result = await this.request({
      action: "construction-undo",
      path: "/world/construction/undo",
      payload: { idempotencyKey: this.#key() },
    });
    await this.refreshState();
    return result;
  }

  async scenarioInteract({ scenarioId = "hidden-cavern", action, clueId = null }) {
    const payload = { idempotencyKey: this.#key(), scenarioId, action };
    if (action === "clue") payload.clueId = clueId;
    const result = await this.request({
      action: "scenario-interact",
      path: "/world/scenario/interact",
      payload,
    });
    await this.refreshState();
    return result;
  }

  /**
   * One mining action: { act: "strike", veinId, cycle }, { act: "collect", dropId },
   * { act: "trade", offerId } or { act: "blast", sealId, cycle }. If the answer
   * gets lost on the way, the same request is sent once more; the service
   * recognises it and won't pay out twice.
   */
  async mineAct(action) {
    const sequences = [this.state?.mine?.you?.seq, this.state?.publicWorks?.you?.seq]
      .filter((value) => Number.isSafeInteger(value));
    const seq = sequences.length ? Math.max(...sequences) : undefined;
    if (!Number.isSafeInteger(seq)) throw new WorldClientError(this.state?.mine?.reason ?? "world_unavailable");
    const send = { action: "mine-act", path: "/world/mine/act", payload: { ...action, seq, idempotencyKey: this.#key() } };
    let result;
    try {
      result = await this.request(send).catch((error) => {
        if (error.code !== "service_offline") throw error;
        return this.request(send);
      });
    } catch (error) {
      void this.refreshState(); // we were wrong about something, so look again
      throw error;
    }
    if (this.state && !newer(this.state.mine, result.mine)) {
      this.state = syncInventory({ ...this.state, mine: result.mine });
      this.onState(this.state);
    }
    return result.outcome;
  }

  /**
   * One Blast Pit action: { act: "throw", x, z } in tenths of a metre, or
   * { act: "refill" }. A lost answer is asked for once more with the same key,
   * and the service won't carry it out twice.
   */
  async pitAct(action) {
    const turn = this.state?.pit?.turn;
    if (!Number.isSafeInteger(turn)) throw new WorldClientError(this.state?.pit?.reason ?? "world_unavailable");
    const send = { action: "pit-act", path: "/world/pit/act", payload: { ...action, turn, idempotencyKey: this.#key() } };
    let result;
    try {
      result = await this.request(send).catch((error) => {
        if (error.code !== "service_offline") throw error;
        return this.request(send);
      });
    } catch (error) {
      void this.refreshState();
      throw error;
    }
    if (this.state && !newer(this.state.pit, result.pit)) {
      this.state = { ...this.state, pit: result.pit };
      this.onState(this.state);
    }
    return result.outcome;
  }

  /**
   * One Cooperative Public Works delivery: { projectId, material, amount,
   * acknowledge? }. It spends from the same mined bag atomically on the
   * service. A lost answer is asked for once more with the same key.
   */
  async publicWorksAct({ projectId, material, amount, acknowledge = false }) {
    const sequences = [this.state?.publicWorks?.you?.seq, this.state?.mine?.you?.seq]
      .filter((value) => Number.isSafeInteger(value));
    const seq = sequences.length ? Math.max(...sequences) : undefined;
    if (!Number.isSafeInteger(seq)) throw new WorldClientError(this.state?.publicWorks?.reason ?? "world_unavailable");
    const send = {
      action: "public-works-act",
      path: "/world/public-works/act",
      payload: {
        idempotencyKey: this.#key(),
        seq,
        act: "deliver",
        projectId,
        material,
        amount,
        acknowledge: acknowledge === true,
      },
    };
    let result;
    try {
      result = await this.request(send).catch((error) => {
        if (error.code !== "service_offline") throw error;
        return this.request(send);
      });
    } catch (error) {
      void this.refreshState();
      throw error;
    }
    if (this.state) {
      let next = this.state;
      let changed = false;
      if (result.mine && !newer(this.state.mine, result.mine)) {
        next = { ...next, mine: result.mine };
        changed = true;
      }
      if (result.publicWorks && !newer(this.state.publicWorks, result.publicWorks)) {
        next = { ...next, publicWorks: result.publicWorks };
        changed = true;
      }
      if (changed) {
        this.state = syncInventory(next);
        this.onState(this.state);
      }
    }
    return result;
  }
}
