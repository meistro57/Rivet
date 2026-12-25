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
      this.state = state;
      this.onState(state);
      return state;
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
}
