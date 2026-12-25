// filename: server/test/mission03-bot.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/errors.js";
import { DiscordBot, createDiscordRestClient, RIVET_COMMANDS } from "../src/bot.js";
import {
  TOWN_RETURN,
  completeLogin,
  createTestContext,
  makeClientKey,
} from "./helpers.js";
import {
  commandInteraction,
  heartbeatPresence,
  interactionContent,
  makeDiscordKey,
  postInteraction,
} from "./mission03-helpers.js";

const STAFF_ROLE = "333333333333333333";
const STAFF_USER = "400000000000000004";
const TARGET_USER = "500000000000000005";

function makeMockRest() {
  const calls = [];
  return {
    calls,
    grantResult: true,
    async grantRivetRole(userId) {
      calls.push(userId);
      return this.grantResult;
    },
  };
}

async function makeBotContext(t, { roleManagement = true, ttl = "30" } = {}) {
  const discordKey = makeDiscordKey();
  let now = 1_800_000_000_000;
  const rest = makeMockRest();
  const ctx = await createTestContext(
    {
      DISCORD_PUBLIC_KEY: discordKey.publicKeyHex,
      DISCORD_STAFF_ROLE_ID: STAFF_ROLE,
      DISCORD_STAFF_USER_IDS: STAFF_USER,
      DISCORD_BOT_TOKEN: "bot-token-test",
      DISCORD_ROLE_MANAGEMENT_ENABLED: roleManagement ? "true" : "false",
      PRESENCE_TTL_SECONDS: ttl,
      RATE_LIMIT_MAX: "1000",
    },
    { clock: () => now, discordRest: rest },
  );
  t.after(() => ctx.close());
  return {
    ctx,
    discordKey,
    rest,
    get now() {
      return now;
    },
    advance(ms) {
      now += ms;
    },
  };
}

function rivetMember(ctx, overrides = {}) {
  return commandInteraction({
    guildId: ctx.config.discord.guildId,
    roleId: ctx.config.discord.roleId,
    ...overrides,
  });
}

test("Discord interaction signatures, ping and stale timestamp verification", async (t) => {
  const bot = await makeBotContext(t);
  const { ctx, discordKey, now } = bot;
  const timestamp = Math.floor(now / 1000);

  const ping = await postInteraction(ctx, discordKey, { type: 1 }, { timestamp });
  assert.equal(ping.response.status, 200);
  assert.deepEqual(ping.data, { type: 1 });

  const badSignature = await postInteraction(
    ctx,
    discordKey,
    { type: 1 },
    { timestamp, signature: "00".repeat(64) },
  );
  assert.equal(badSignature.response.status, 401);
  assert.equal(badSignature.data.error, "invalid_signature");

  const stale = await postInteraction(
    ctx,
    discordKey,
    { type: 1 },
    { timestamp: timestamp - 301 },
  );
  assert.equal(stale.response.status, 401);
  assert.equal(stale.data.error, "invalid_signature");

  const wrongKey = makeDiscordKey();
  const other = await postInteraction(ctx, wrongKey, { type: 1 }, { timestamp });
  assert.equal(other.response.status, 401);
  assert.equal(other.data.error, "invalid_signature");
});

test("bot rejects wrong guild, direct messages, malformed roles and missing Rivet role", async (t) => {
  const { ctx } = await makeBotContext(t);
  const wrongGuild = await ctx.service.bot.handleInteraction(
    rivetMember(ctx, { guildId: "999999999999999999", subcommand: "enter" }),
  );
  assert.match(interactionContent(wrongGuild), /only works in the town's Discord server/i);
  assert.equal(JSON.stringify(wrongGuild).includes(ctx.config.townUrl), false);

  const directMessage = await ctx.service.bot.handleInteraction({
    type: 2,
    data: { name: "rivet", options: [{ type: 1, name: "enter" }] },
  });
  assert.match(interactionContent(directMessage), /town's Discord server/i);

  const malformedRoles = await ctx.service.bot.handleInteraction(
    rivetMember(ctx, { roles: ["not-a-number"], subcommand: "who" }),
  );
  assert.match(interactionContent(malformedRoles), /could not verify your server roles/i);

  const missingRole = await ctx.service.bot.handleInteraction(
    rivetMember(ctx, { roles: ["777777777777777777"], subcommand: "profile" }),
  );
  const content = interactionContent(missingRole);
  assert.match(content, /Rivet role/i);
  assert.equal(missingRole.type, 4);
  assert.equal(missingRole.data.flags, 64);
  assert.deepEqual(missingRole.data.allowed_mentions, { parse: [] });
});

test("enter and profile reply with safe public status and no credentials or raw ids", async (t) => {
  const bot = await makeBotContext(t);
  const { ctx, now } = bot;
  const enter = await postInteraction(
    ctx,
    bot.discordKey,
    rivetMember(ctx, { subcommand: "enter" }),
    { timestamp: Math.floor(now / 1000) },
  );
  assert.equal(enter.response.status, 200);
  const enterContent = interactionContent(enter.data);
  assert.match(enterContent, new RegExp(TOWN_RETURN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(enterContent, /Sign in with Discord/i);
  assert.equal(enterContent.includes("rivet1."), false);
  assert.equal(enterContent.includes(ctx.config.matchmaking.password), false);
  assert.equal(enterContent.includes("100000000000000001"), false);

  const key = makeClientKey();
  const login = await completeLogin(ctx, key);
  const offline = await ctx.service.bot.handleInteraction(
    rivetMember(ctx, { subcommand: "profile", userId: "100000000000000001", username: "alice", globalName: "Alice" }),
  );
  const offlineContent = interactionContent(offline);
  assert.match(offlineContent, /Not currently in town/i);
  assert.match(offlineContent, /Rivet role/i);
  assert.equal(offlineContent.includes("100000000000000001"), false);

  await heartbeatPresence(ctx, key, login.data, "alice-tab-abcdef", now);
  const profile = await ctx.service.bot.handleInteraction(
    rivetMember(ctx, { subcommand: "profile", userId: "100000000000000001", username: "alice", globalName: "Alice" }),
  );
  const profileContent = interactionContent(profile);
  assert.match(profileContent, /Alice/);
  assert.match(profileContent, /In town now \(1 active tab\)/);
  assert.equal(profileContent.includes("100000000000000001"), false);
});

test("who reports truthful empty, live multi-tab and expired presence status", async (t) => {
  const bot = await makeBotContext(t);
  const { ctx, now } = bot;
  const who = () =>
    ctx.service.bot.handleInteraction(
      rivetMember(ctx, { subcommand: "who", userId: "400000000000000004" }),
    );

  assert.match(interactionContent(await who()), /Nobody is in town right now/i);

  const aliceKey = makeClientKey();
  const bobKey = makeClientKey();
  const alice = await completeLogin(ctx, aliceKey, { code: "allowed-code" });
  const bob = await completeLogin(ctx, bobKey, { code: "bob-code" });
  await heartbeatPresence(ctx, aliceKey, alice.data, "alice-tab-1-abcdef", now);
  await heartbeatPresence(ctx, aliceKey, alice.data, "alice-tab-2-abcdef", now + 1);
  await heartbeatPresence(ctx, bobKey, bob.data, "bob-tab-1-abcdef", now + 2);

  const live = interactionContent(await who());
  assert.match(live, /In town now \(2 residents\)/);
  assert.equal((live.match(/Alice/g) ?? []).length, 1);
  assert.match(live, /Alice — 2 tabs/);
  assert.match(live, /Bob/);
  assert.equal(live.includes("100000000000000001"), false);
  assert.equal(live.includes(alice.data.resident.id), false);
  assert.equal(live.includes(ctx.config.matchmaking.password), false);

  bot.advance(31_000);
  assert.match(interactionContent(await who()), /Nobody is in town right now/i);

  const unavailableBot = new DiscordBot({
    config: ctx.config,
    presence: {
      list() {
        throw new Error("offline");
      },
      get() {
        throw new Error("offline");
      },
    },
  });
  assert.match(
    interactionContent(
      await unavailableBot.handleInteraction(
        rivetMember(ctx, { subcommand: "who" }),
      ),
    ),
    /presence is unavailable/i,
  );
});

test("invite is staff-only, never bypasses roles, and grants only the configured role when enabled", async (t) => {
  const bot = await makeBotContext(t);
  const { ctx, rest } = bot;
  const base = {
    guildId: ctx.config.discord.guildId,
    roleId: ctx.config.discord.roleId,
    subcommand: "invite",
  };

  const nonStaff = await ctx.service.bot.handleInteraction(
    commandInteraction({ ...base, roles: [ctx.config.discord.roleId], userId: "100000000000000001" }),
  );
  assert.match(interactionContent(nonStaff), /Only town staff/i);
  assert.equal(rest.calls.length, 0);

  const nonStaffWithTarget = await ctx.service.bot.handleInteraction(
    commandInteraction({
      ...base,
      roles: [ctx.config.discord.roleId],
      userId: "100000000000000001",
      options: [{ type: 6, name: "member", value: TARGET_USER }],
    }),
  );
  assert.match(interactionContent(nonStaffWithTarget), /Only town staff/i);
  assert.equal(rest.calls.length, 0);

  const wrongGuildStaff = await ctx.service.bot.handleInteraction(
    commandInteraction({
      ...base,
      guildId: "999999999999999999",
      roles: [ctx.config.discord.roleId, STAFF_ROLE],
      userId: STAFF_USER,
      options: [{ type: 6, name: "member", value: TARGET_USER }],
    }),
  );
  assert.match(interactionContent(wrongGuildStaff), /only works in the town's Discord server/i);
  assert.equal(rest.calls.length, 0);

  const staffRoleShare = await ctx.service.bot.handleInteraction(
    commandInteraction({
      ...base,
      roles: [ctx.config.discord.roleId, STAFF_ROLE],
      userId: "100000000000000001",
    }),
  );
  const shareContent = interactionContent(staffRoleShare);
  assert.match(shareContent, new RegExp(TOWN_RETURN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(shareContent, /Rivet role/i);
  assert.equal(shareContent.includes("rivet1."), false);
  assert.equal(shareContent.includes(ctx.config.matchmaking.password), false);

  const badTarget = await ctx.service.bot.handleInteraction(
    commandInteraction({
      ...base,
      roles: [ctx.config.discord.roleId, STAFF_ROLE],
      userId: STAFF_USER,
      options: [{ type: 6, name: "member", value: "not-an-id" }],
    }),
  );
  assert.match(interactionContent(badTarget), /could not be verified/i);
  assert.equal(rest.calls.length, 0);

  const granted = await ctx.service.bot.handleInteraction(
    commandInteraction({
      ...base,
      roles: [ctx.config.discord.roleId],
      userId: STAFF_USER,
      options: [{ type: 6, name: "member", value: TARGET_USER }],
    }),
  );
  assert.match(interactionContent(granted), /Rivet role was granted/i);
  assert.deepEqual(rest.calls, [TARGET_USER]);

  rest.grantResult = false;
  const failedGrant = await ctx.service.bot.handleInteraction(
    commandInteraction({
      ...base,
      roles: [ctx.config.discord.roleId],
      userId: STAFF_USER,
      options: [{ type: 6, name: "member", value: TARGET_USER }],
    }),
  );
  assert.match(interactionContent(failedGrant), /Could not grant the Rivet role/i);
});

test("invite role management disabled never calls role grants", async (t) => {
  const bot = await makeBotContext(t, { roleManagement: false });
  const { ctx, rest } = bot;
  const disabledBot = new DiscordBot({
    config: {
      ...ctx.config,
      bot: { ...ctx.config.bot, roleManagementEnabled: false },
    },
    presence: ctx.service.presence,
    rest,
  });
  const response = await disabledBot.handleInteraction(
    commandInteraction({
      guildId: ctx.config.discord.guildId,
      roleId: ctx.config.discord.roleId,
      roles: [ctx.config.discord.roleId, STAFF_ROLE],
      userId: STAFF_USER,
      subcommand: "invite",
      options: [{ type: 6, name: "member", value: TARGET_USER }],
    }),
  );
  assert.match(interactionContent(response), /Role management is disabled/i);
  assert.equal(rest.calls.length, 0);
});

test("bot replies safely when presence is offline and for unknown commands", async (t) => {
  const { ctx } = await makeBotContext(t);
  const unknown = await ctx.service.bot.handleInteraction({
    type: 2,
    guild_id: ctx.config.discord.guildId,
    member: {
      roles: [ctx.config.discord.roleId],
      user: { id: "100000000000000001", username: "alice" },
    },
    data: { name: "other-command" },
  });
  assert.match(interactionContent(unknown), /Unknown command/i);

  const unsupported = await ctx.service.bot.handleInteraction({ type: 3 });
  assert.equal(unsupported.type, 4);
  assert.match(interactionContent(unsupported), /Unsupported interaction/i);
});

test("guild command registration is idempotent and role grants stay constrained to configured ids", async (t) => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method, headers: options.headers, body: options.body });
    if (options.method === "PUT" && url.includes("/commands")) {
      return new Response(JSON.stringify([{ name: "rivet" }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(null, { status: 204 });
  };
  const rest = createDiscordRestClient({
    applicationId: "app-123",
    guildId: "111111111111111111",
    roleId: "222222222222222222",
    botToken: "super-secret-bot-token",
    apiBaseUrl: "https://discord.test/api/v10",
    fetchImpl,
  });

  const first = await rest.registerGuildCommands();
  const second = await rest.registerGuildCommands();
  assert.deepEqual(first, [{ name: "rivet" }]);
  assert.deepEqual(second, [{ name: "rivet" }]);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.method, "PUT");
    assert.equal(
      call.url,
      "https://discord.test/api/v10/applications/app-123/guilds/111111111111111111/commands",
    );
    assert.equal(call.headers.authorization, "Bot super-secret-bot-token");
    const body = JSON.parse(call.body);
    assert.deepEqual(body, RIVET_COMMANDS);
    assert.equal(new Set(body.map((command) => command.name)).size, body.length);
  }
  await assert.rejects(
    () => rest.registerGuildCommands([{ name: "rivet" }, { name: "rivet" }]),
    /invalid_commands/,
  );
  assert.equal(calls.length, 2);

  await assert.rejects(() => rest.grantRivetRole("not-an-id"), /invalid_member/);
  assert.equal(calls.length, 2);
  const granted = await rest.grantRivetRole(TARGET_USER);
  assert.equal(granted, true);
  assert.equal(calls.length, 3);
  const roleCall = calls.at(-1);
  assert.equal(roleCall.method, "PUT");
  assert.equal(
    roleCall.url,
    `https://discord.test/api/v10/guilds/111111111111111111/members/${TARGET_USER}/roles/222222222222222222`,
  );
  assert.equal(roleCall.headers.authorization, "Bot super-secret-bot-token");
});

test("Mission 03 configuration validation stays fail-closed", async (t) => {
  const { ctx } = await makeBotContext(t);
  const env = ctx.env;
  assert.throws(
    () => loadConfig({ ...env, DISCORD_PUBLIC_KEY: "not-hex" }),
    (error) => error instanceof ConfigError && error.message.includes("DISCORD_PUBLIC_KEY"),
  );
  assert.throws(
    () => loadConfig({ ...env, TOWN_URL: "https://other.example/town" }),
    (error) => error instanceof ConfigError && error.message.includes("TOWN_URL"),
  );
  assert.throws(
    () => loadConfig({ ...env, DISCORD_STAFF_ROLE_ID: "role-name" }),
    (error) => error instanceof ConfigError && error.message.includes("DISCORD_STAFF_ROLE_ID"),
  );
  assert.throws(
    () => loadConfig({ ...env, DISCORD_STAFF_USER_IDS: STAFF_USER + ",bad" }),
    (error) => error instanceof ConfigError && error.message.includes("DISCORD_STAFF_USER_IDS"),
  );
  assert.throws(
    () => loadConfig({ ...env, DISCORD_STAFF_USER_IDS: `${STAFF_USER},${STAFF_USER}` }),
    (error) => error instanceof ConfigError && error.message.includes("DISCORD_STAFF_USER_IDS"),
  );
  assert.throws(
    () =>
      loadConfig({
        ...env,
        DISCORD_ROLE_MANAGEMENT_ENABLED: "true",
        DISCORD_BOT_TOKEN: "",
      }),
    (error) => error instanceof ConfigError && error.message.includes("DISCORD_BOT_TOKEN"),
  );
  assert.equal(loadConfig(env).townUrl, TOWN_RETURN);
  assert.equal(loadConfig(env).presenceTtlSeconds, 30);
});
