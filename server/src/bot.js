// filename: server/src/bot.js
// Discord application gateway for Rivet. Uses signed HTTP interactions (no
// gateway connection and no privileged intents), guild-scoped command
// registration and least-privilege role checks. All replies are ephemeral;
// the bot never DMs members and never issues reusable town credentials.

import { createPublicKey, verify as cryptoVerify } from "node:crypto";
import { AuthError } from "./errors.js";
import { residentIdFor } from "./crypto.js";
import { RIVET_DESTINATIONS, destinationDeepLink, findDestination } from "./destinations.js";
import { sanitizeDisplayName } from "./util.js";

const DISCORD_ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const DISCORD_ID_PATTERN = /^\d{1,32}$/;
const DISCORD_PUBLIC_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const DISCORD_SIGNATURE_PATTERN = /^[0-9a-fA-F]{128}$/;
const EPHEMERAL_FLAG = 64;
export const INTERACTION_MAX_AGE_SECONDS = 300;

export const RIVET_COMMANDS = Object.freeze([
  {
    name: "rivet",
    type: 1,
    description: "Rivet town commands",
    options: [
      {
        type: 1,
        name: "enter",
        description: "Get the town link and how to sign in",
      },
      {
        type: 1,
        name: "who",
        description: "See verified residents currently in town",
      },
      {
        type: 1,
        name: "profile",
        description: "Check your Rivet residence status",
      },
      {
        type: 1,
        name: "invite",
        description: "Staff: share the town link or request a Rivet role grant",
        options: [
          {
            type: 6,
            name: "member",
            description: "Optional guild member to grant the configured Rivet role",
            required: false,
          },
        ],
      },
      {
        type: 1,
        name: "map",
        description: "Get allowlisted destination links for the town map",
      },
      {
        type: 1,
        name: "goto",
        description: "Get a town link that selects an allowlisted map destination",
        options: [
          {
            type: 3,
            name: "destination",
            description: "Allowlisted town destination",
            required: true,
            choices: RIVET_DESTINATIONS.map((destination) => ({
              name: destination.name,
              value: destination.id,
            })),
          },
        ],
      },
    ],
  },
]);

function discordKeyObject(publicKeyHex) {
  if (typeof publicKeyHex !== "string" || !DISCORD_PUBLIC_KEY_PATTERN.test(publicKeyHex)) {
    return null;
  }
  try {
    return createPublicKey({
      key: Buffer.concat([
        DISCORD_ED25519_SPKI_PREFIX,
        Buffer.from(publicKeyHex, "hex"),
      ]),
      format: "der",
      type: "spki",
    });
  } catch {
    return null;
  }
}

/**
 * Discord signs `timestamp + rawBody` with the application's Ed25519 key.
 * Reject malformed signatures and stale timestamps.
 */
export function verifyDiscordInteractionSignature({
  publicKey,
  signature,
  timestamp,
  body,
  now = Date.now(),
  maxAgeSeconds = INTERACTION_MAX_AGE_SECONDS,
}) {
  const key = discordKeyObject(publicKey);
  if (!key) return false;
  if (typeof signature !== "string" || !DISCORD_SIGNATURE_PATTERN.test(signature)) return false;
  if (typeof timestamp !== "string" || !/^\d{1,20}$/.test(timestamp)) return false;
  const timestampSeconds = Number(timestamp);
  if (!Number.isFinite(timestampSeconds)) return false;
  if (Math.abs(Math.floor(now / 1000) - timestampSeconds) > maxAgeSeconds) return false;
  const payload =
    typeof body === "string"
      ? Buffer.from(body, "utf8")
      : Buffer.isBuffer(body)
        ? body
        : Buffer.from(body ?? "");
  try {
    return cryptoVerify(
      null,
      Buffer.concat([Buffer.from(timestamp, "utf8"), payload]),
      key,
      Buffer.from(signature, "hex"),
    );
  } catch {
    return false;
  }
}

function escapeDiscordText(value) {
  const clean = sanitizeDisplayName(value);
  return clean.replace(/[\\*_~`|>\[\]()#]/g, (char) => `\\${char}`).replace(/@/g, "@\u200b");
}

function isDiscordId(value) {
  return typeof value === "string" && DISCORD_ID_PATTERN.test(value);
}

function normalizeRoles(roles) {
  if (!Array.isArray(roles)) return null;
  if (!roles.every(isDiscordId)) return null;
  return roles;
}

export function createDiscordRestClient({
  applicationId,
  guildId,
  roleId,
  botToken,
  apiBaseUrl,
  timeoutMs = 5000,
  fetchImpl = globalThis.fetch,
}) {
  const base = String(apiBaseUrl ?? "").replace(/\/+$/, "");

  async function request(path, { method = "GET", body } = {}) {
    if (!botToken) throw new Error("bot_token_missing");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bot ${botToken}`,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text().catch(() => "");
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      return { response, data };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async registerGuildCommands(commands = RIVET_COMMANDS) {
      if (!Array.isArray(commands) || commands.length === 0) {
        throw new Error("invalid_commands");
      }
      const names = new Set();
      for (const command of commands) {
        if (typeof command?.name !== "string" || !command.name || names.has(command.name)) {
          throw new Error("invalid_commands");
        }
        names.add(command.name);
      }
      if (!applicationId || !guildId) throw new Error("bot_not_configured");
      const { response, data } = await request(
        `/applications/${encodeURIComponent(applicationId)}/guilds/${encodeURIComponent(guildId)}/commands`,
        { method: "PUT", body: commands },
      );
      if (!response.ok) throw new Error("command_registration_failed");
      return Array.isArray(data) ? data : [];
    },

    async grantRivetRole(userId) {
      if (!isDiscordId(userId)) throw new Error("invalid_member");
      if (!guildId || !roleId) throw new Error("bot_not_configured");
      const { response } = await request(
        `/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}/roles/${encodeURIComponent(roleId)}`,
        { method: "PUT" },
      );
      return response.ok;
    },
  };
}

export class DiscordBot {
  constructor({
    config,
    presence = null,
    logger = null,
    clock = Date.now,
    fetchImpl = globalThis.fetch,
    rest = null,
  }) {
    this.config = config;
    this.presence = presence;
    this.logger = logger;
    this.clock = clock;
    this.guildId = config.discord.guildId;
    this.roleId = config.discord.roleId;
    this.audience = config.audience;
    this.townUrl = config.townUrl;
    this.publicKey = config.bot?.publicKey ?? null;
    this.staffRoleId = config.bot?.staffRoleId ?? null;
    this.staffUserIds = new Set(config.bot?.staffUserIds ?? []);
    this.roleManagementEnabled = config.bot?.roleManagementEnabled === true;
    this.rest =
      rest ??
      (config.bot?.botToken
        ? createDiscordRestClient({
            applicationId: config.bot.applicationId ?? config.discord.clientId,
            guildId: this.guildId,
            roleId: this.roleId,
            botToken: config.bot.botToken,
            apiBaseUrl: config.discord.apiBaseUrl,
            timeoutMs: config.discordTimeoutMs,
            fetchImpl,
          })
        : null);
  }

  verifyRequest({ signature, timestamp, body, now = this.clock() }) {
    return verifyDiscordInteractionSignature({
      publicKey: this.publicKey,
      signature,
      timestamp,
      body,
      now,
    });
  }

  async verifyAndHandleRequest({ signature, timestamp, body, now = this.clock() }) {
    if (!this.publicKey) throw new AuthError("bot_not_configured", 503);
    if (!this.verifyRequest({ signature, timestamp, body, now })) {
      throw new AuthError("invalid_signature", 401);
    }
    let payload;
    try {
      payload = JSON.parse(Buffer.isBuffer(body) ? body.toString("utf8") : String(body ?? ""));
    } catch {
      throw new AuthError("invalid_interaction", 400);
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new AuthError("invalid_interaction", 400);
    }
    return this.handleInteraction(payload);
  }

  async handleInteraction(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new AuthError("invalid_interaction", 400);
    }
    if (payload.type === 1) return { type: 1 };
    if (payload.type !== 2) {
      return { type: 4, data: this.#reply("Unsupported interaction.") };
    }
    const content = await this.#command(payload);
    return { type: 4, data: this.#reply(content) };
  }

  #reply(content) {
    return {
      content: String(content).slice(0, 2000),
      flags: EPHEMERAL_FLAG,
      allowed_mentions: { parse: [] },
    };
  }

  #verification(payload) {
    if (!isDiscordId(payload.guild_id) || payload.guild_id !== this.guildId) {
      return { ok: false, content: "This command only works in the town's Discord server." };
    }
    const member = payload.member;
    if (!member || typeof member !== "object" || Array.isArray(member)) {
      return { ok: false, content: "This command can only be used inside the town's Discord server." };
    }
    const userId = member.user?.id;
    if (!isDiscordId(userId)) {
      return { ok: false, content: "Discord could not verify your guild membership for this command." };
    }
    const roles = normalizeRoles(member.roles);
    if (!roles) {
      return { ok: false, content: "Discord could not verify your server roles for this command." };
    }
    if (!roles.includes(this.roleId)) {
      return { ok: false, content: "You need the Rivet role in this server to use that command." };
    }
    return {
      ok: true,
      userId,
      roles,
      displayName: sanitizeDisplayName(member.user.global_name || member.user.username || ""),
    };
  }

  #residentFor(userId) {
    return residentIdFor({
      audience: this.audience,
      guildId: this.guildId,
      discordUserId: userId,
    });
  }

  #isStaff(userId, roles) {
    if (this.staffRoleId && roles.includes(this.staffRoleId)) return true;
    return this.staffUserIds.has(userId);
  }

  async #command(payload) {
    if (payload.data?.name !== "rivet") {
      return "Unknown command. Try /rivet enter, who, profile, invite, map, or goto.";
    }
    const member = this.#verification(payload);
    if (!member.ok) return member.content;

    const subcommand = Array.isArray(payload.data.options)
      ? payload.data.options.find((option) => option?.type === 1 && typeof option.name === "string")
      : null;
    if (!subcommand) {
      return [
        "Rivet commands:",
        "• /rivet enter — open the town and sign in",
        "• /rivet who — verified residents currently in town",
        "• /rivet profile — your residence status",
        "• /rivet invite — staff access sharing",
        "• /rivet map — allowlisted destination deep links",
        "• /rivet goto — deep link to one allowlisted destination",
      ].join("\n");
    }

    switch (subcommand.name) {
      case "enter":
        return [
          `Enter the town here: ${this.townUrl}`,
          "Sign in with Discord there. The auth service checks your guild membership and Rivet role before you enter.",
        ].join("\n");
      case "who":
        return this.#who();
      case "profile":
        return this.#profile(member);
      case "invite":
        return this.#invite(subcommand, member);
      case "map":
        return this.#map();
      case "goto":
        return this.#goto(subcommand);
      default:
        return "Unknown Rivet subcommand. Try enter, who, profile, invite, map, or goto.";
    }
  }

  #map() {
    const lines = RIVET_DESTINATIONS.map((destination) => {
      const link = destinationDeepLink(this.townUrl, destination.id);
      return `• ${escapeDiscordText(destination.name)} — ${escapeDiscordText(destination.purpose)}\n  ${link}`;
    });
    return [
      "Town map destinations (links only select a waypoint after normal sign-in and role checks):",
      ...lines,
    ].join("\n");
  }

  #goto(subcommand) {
    const options = Array.isArray(subcommand.options) ? subcommand.options : [];
    const option = options.find((entry) => entry?.name === "destination" && entry.type === 3);
    const value = option?.value;
    if (typeof value !== "string" || !findDestination(value)) {
      const allowed = RIVET_DESTINATIONS.map((destination) => destination.id).join(", ");
      return `Choose an allowlisted destination: ${allowed}.`;
    }
    const link = destinationDeepLink(this.townUrl, value);
    if (!link) return "That destination is unavailable right now.";
    const destination = findDestination(value);
    return [
      `${destination.name}: ${link}`,
      "The link selects a map waypoint and does not teleport or bypass sign-in, Discord role checks, or the kiosk preview.",
    ].join("\n");
  }

  #who() {
    let summary;
    try {
      if (!this.presence || typeof this.presence.list !== "function") throw new Error("unavailable");
      const residents = this.presence.list();
      summary = { count: residents.length, residents };
    } catch {
      return "Town presence is unavailable right now. Try again shortly.";
    }
    if (summary.residents.length === 0) {
      return "Nobody is in town right now.";
    }
    const lines = summary.residents
      .slice(0, 40)
      .map((resident) => {
        const label = resident.kind === "agent" ? " (AI)" : "";
        const sessions = resident.connections > 1 ? ` — ${resident.connections} tabs` : "";
        return `• ${escapeDiscordText(resident.displayName)}${label}${sessions}`;
      });
    const extra = summary.residents.length > 40 ? `\n…and ${summary.residents.length - 40} more` : "";
    return [
      `In town now (${summary.count} resident${summary.count === 1 ? "" : "s"}):`,
      ...lines,
    ].join("\n") + extra;
  }

  #profile(member) {
    let resident;
    try {
      if (!this.presence || typeof this.presence.get !== "function") throw new Error("unavailable");
      resident = this.presence.get(this.#residentFor(member.userId));
    } catch {
      return "Town presence is unavailable right now. Try again shortly.";
    }
    const name = resident?.displayName ?? member.displayName;
    if (!resident) {
      return [
        `You are verified as ${escapeDiscordText(name)} with the Rivet role.`,
        `Not currently in town. Open ${this.townUrl} and sign in with Discord to enter.`,
      ].join("\n");
    }
    const sessions = resident.connections === 1 ? "1 active tab" : `${resident.connections} active tabs`;
    return [
      `You are verified as ${escapeDiscordText(name)} with the Rivet role.`,
      `In town now (${sessions}).`,
    ].join("\n");
  }

  async #invite(subcommand, member) {
    if (!this.#isStaff(member.userId, member.roles)) {
      return "Only town staff can use /rivet invite.";
    }
    const options = Array.isArray(subcommand.options) ? subcommand.options : [];
    const targetOption = options.find((option) => option?.name === "member" && option.type === 6);
    const targetId = targetOption?.value;
    if (targetOption && !isDiscordId(targetId)) {
      return "That member selection could not be verified. Pick a member in this Discord server.";
    }
    if (!targetId) {
      return [
        `Share the town link: ${this.townUrl}`,
        "Members sign in with Discord and need the Rivet role. This bot never issues reusable invites or bypasses role checks.",
      ].join("\n");
    }
    if (!this.roleManagementEnabled || !this.rest) {
      return [
        "Role management is disabled for this bot.",
        `A Discord admin must assign the configured Rivet role, then the member can enter at ${this.townUrl}.`,
      ].join("\n");
    }
    let granted = false;
    try {
      granted = await this.rest.grantRivetRole(targetId);
    } catch {
      granted = false;
    }
    if (!granted) {
      this.logger?.warn?.("invite_grant_failed");
      return "Could not grant the Rivet role. Check the bot's role permissions and role hierarchy.";
    }
    return `The Rivet role was granted. The member can enter at ${this.townUrl} once Discord updates their roles.`;
  }
}
