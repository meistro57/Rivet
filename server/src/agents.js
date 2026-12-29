// filename: server/src/agents.js
// Operator-provisioned AI resident identities. Agent secrets are stored only
// as hashes; the plaintext token is returned once at creation. Paused and
// revoked agents fail closed for new exchanges, refreshes and presence.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { AuthError } from "./errors.js";
import { randomToken, sameHash, sanitizeDisplayName, sha256B64url } from "./util.js";

export const AGENT_ID_PATTERN = /^[a-z][a-z0-9._-]{1,31}$/;
export const AGENT_ACTIONS = Object.freeze([
  "look",
  "self",
  "map",
  "walk_to",
  "stop",
  "wave",
  "say",
  "jump",
  "interact",
]);
// Every capability that changes what the resident can do in the world or say
// must be granted explicitly by the operator; jump and interact are new, so
// they are opt-in alongside say.
export const AGENT_OPT_IN_ACTIONS = Object.freeze(["say", "jump", "interact"]);
export const AGENT_DEFAULT_CAPABILITIES = Object.freeze(
  AGENT_ACTIONS.filter((action) => !AGENT_OPT_IN_ACTIONS.includes(action)),
);
const SECRET_PATTERN = /^[A-Za-z0-9_-]{20,256}$/;
const REGISTRY_VERSION = 1;

function publicAgent(agent) {
  return {
    id: agent.id,
    displayName: agent.displayName,
    capabilities: [...(agent.capabilities ?? [])],
    createdAt: agent.createdAt,
    paused: agent.paused === true,
    revoked: agent.revoked === true,
    revokedAt: agent.revokedAt ?? null,
  };
}

function normalizeCapabilities(raw) {
  const caps = Array.isArray(raw) ? raw : AGENT_DEFAULT_CAPABILITIES;
  if (!caps.every((cap) => typeof cap === "string" && AGENT_ACTIONS.includes(cap))) {
    throw new AuthError("invalid_agent_capabilities", 400);
  }
  return [...new Set(caps)];
}

export class AgentRegistry {
  constructor({ filePath, clock = Date.now } = {}) {
    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new Error("filePath is required");
    }
    this.filePath = filePath;
    this.clock = clock;
  }

  #empty() {
    return {
      version: REGISTRY_VERSION,
      updatedAt: new Date(this.clock()).toISOString(),
      agents: {},
    };
  }

  #read() {
    if (!existsSync(this.filePath)) return this.#empty();
    let data;
    try {
      data = JSON.parse(readFileSync(this.filePath, "utf8"));
    } catch {
      throw new AuthError("agent_registry_unreadable", 500);
    }
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      data.version !== REGISTRY_VERSION ||
      !data.agents ||
      typeof data.agents !== "object" ||
      Array.isArray(data.agents)
    ) {
      throw new AuthError("agent_registry_unreadable", 500);
    }
    return data;
  }

  #write(data) {
    data.version = REGISTRY_VERSION;
    data.updatedAt = new Date(this.clock()).toISOString();
    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = `${this.filePath}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(temp, this.filePath);
  }

  #requireId(id) {
    if (typeof id !== "string" || !AGENT_ID_PATTERN.test(id)) {
      throw new AuthError("invalid_agent_id", 400);
    }
    return id;
  }

  #raw(id) {
    if (typeof id !== "string" || !AGENT_ID_PATTERN.test(id)) return null;
    const agent = this.#read().agents[id];
    return agent && typeof agent === "object" && !Array.isArray(agent) ? agent : null;
  }

  list() {
    const data = this.#read();
    return Object.values(data.agents)
      .filter((agent) => agent && typeof agent === "object")
      .map(publicAgent)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  get(id) {
    const agent = this.#raw(id);
    return agent ? publicAgent(agent) : null;
  }

  create({ id, displayName, capabilities, secret } = {}) {
    this.#requireId(id);
    const data = this.#read();
    if (data.agents[id]) throw new AuthError("agent_exists", 409);
    const capabilitiesClean = normalizeCapabilities(capabilities);
    const plaintext = secret === undefined ? randomToken(32) : String(secret);
    if (!SECRET_PATTERN.test(plaintext)) throw new AuthError("invalid_agent_secret", 400);
    const now = this.clock();
    const agent = {
      id,
      displayName: sanitizeDisplayName(displayName || id),
      secretHash: sha256B64url(plaintext),
      capabilities: capabilitiesClean,
      createdAt: new Date(now).toISOString(),
      paused: false,
      revoked: false,
      revokedAt: null,
    };
    data.agents[id] = agent;
    this.#write(data);
    return { agent: publicAgent(agent), secret: plaintext };
  }

  verify(id, secret) {
    if (typeof id !== "string" || !AGENT_ID_PATTERN.test(id)) return null;
    if (typeof secret !== "string" || !SECRET_PATTERN.test(secret)) return null;
    const agent = this.#raw(id);
    if (!agent || typeof agent.secretHash !== "string") return null;
    return sameHash(sha256B64url(secret), agent.secretHash) ? publicAgent(agent) : null;
  }

  requireActive(id) {
    if (typeof id !== "string" || !AGENT_ID_PATTERN.test(id)) {
      throw new AuthError("agent_not_found", 403);
    }
    const agent = this.#raw(id);
    if (!agent) throw new AuthError("agent_not_found", 403);
    if (agent.revoked === true) throw new AuthError("agent_revoked", 403);
    if (agent.paused === true) throw new AuthError("agent_paused", 403);
    return publicAgent(agent);
  }

  setPaused(id, paused) {
    this.#requireId(id);
    const data = this.#read();
    const agent = data.agents[id];
    if (!agent) throw new AuthError("agent_not_found", 404);
    if (agent.revoked === true) throw new AuthError("agent_revoked", 409);
    agent.paused = paused === true;
    this.#write(data);
    return publicAgent(agent);
  }

  revoke(id) {
    this.#requireId(id);
    const data = this.#read();
    const agent = data.agents[id];
    if (!agent) throw new AuthError("agent_not_found", 404);
    agent.revoked = true;
    agent.revokedAt = new Date(this.clock()).toISOString();
    this.#write(data);
    return publicAgent(agent);
  }
}
