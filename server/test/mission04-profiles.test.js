// filename: server/test/mission04-profiles.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/errors.js";
import { RIVET_DESTINATIONS, destinationDeepLink } from "../src/destinations.js";
import { RIVET_COMMANDS } from "../src/bot.js";
import { deploymentProfile, testProfileConfigProblems } from "../../js/environment.js";
import { createTestContext, completeLogin, makeClientKey } from "./helpers.js";
import { heartbeatPresence, commandInteraction, interactionContent } from "./mission03-helpers.js";

test("test and live profiles are explicit and cross-environment credentials and guild commands are rejected", async (t) => {
  const testKey = makeClientKey();
  const NOW = 1_800_000_000_000;
  const testCtx = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "test",
      TOWN_AUDIENCE: "rivet-experimental-laboratory",
      ISSUER: "https://auth.test.rivet.test",
      PUBLIC_BASE_URL: "https://auth.test.rivet.test",
      ALLOWED_RETURN_URLS: "https://test.rivet.test/,https://town.rivet.test/rivet/",
      TOWN_URL: "https://test.rivet.test/",
      DISCORD_GUILD_ID: "911111111111111111",
      DISCORD_STAFF_ROLE_ID: "933333333333333333",
      DISCORD_STAFF_USER_IDS: "",
    },
    { clock: () => NOW },
  );
  testCtx.mock.state.guildId = "911111111111111111";
  testCtx.mock.state.memberGuildId = "911111111111111111";
  const liveCtx = await createTestContext(
    {
      DEPLOYMENT_PROFILE: "live",
      TOWN_AUDIENCE: "rivet-town-meistro57",
      ISSUER: "https://auth.live.rivet.test",
      PUBLIC_BASE_URL: "https://auth.live.rivet.test",
      ALLOWED_RETURN_URLS: "https://meistro57.github.io/Rivet/,https://town.rivet.test/rivet/",
      TOWN_URL: "https://meistro57.github.io/Rivet/",
      DISCORD_GUILD_ID: "711111111111111111",
      DISCORD_STAFF_ROLE_ID: "733333333333333333",
      DISCORD_STAFF_USER_IDS: "",
    },
    { clock: () => NOW },
  );
  liveCtx.mock.state.guildId = "711111111111111111";
  liveCtx.mock.state.memberGuildId = "711111111111111111";
  t.after(async () => {
    await testCtx.close();
    await liveCtx.close();
  });

  assert.equal(testCtx.config.deploymentProfile, "test");
  assert.equal(liveCtx.config.deploymentProfile, "live");
  const testReady = await (await fetch(`${testCtx.authServer.url}/ready`)).json();
  const liveReady = await (await fetch(`${liveCtx.authServer.url}/ready`)).json();
  assert.equal(testReady.profile, "test");
  assert.equal(liveReady.profile, "live");
  assert.notEqual(testReady.audience, liveReady.audience);

  const testLogin = await completeLogin(testCtx, testKey, {
    code: "allowed-code",
    returnUrl: "https://test.rivet.test/",
  });
  const issuedAt = NOW;
  const testHeartbeat = await heartbeatPresence(testCtx, testKey, testLogin.data, "tab-test-123456", issuedAt);
  assert.equal(testHeartbeat.res.status, 200);

  // Same credential and proof sent to the live profile must fail closed.
  const crossHeartbeat = await heartbeatPresence(liveCtx, testKey, testLogin.data, "tab-test-123456", issuedAt);
  assert.equal(crossHeartbeat.res.status, 401);
  assert.ok(["bad_signature", "unknown_key", "wrong_issuer", "wrong_audience"].includes(crossHeartbeat.data.error));
  assert.equal(liveCtx.service.presence.summary().count, 0);

  // Matchmaking room material is distinct per profile.
  assert.notEqual(testLogin.data.matchmaking.appId, `${liveCtx.config.audience}-discord`);
  assert.equal(testLogin.data.matchmaking.appId, "rivet-experimental-laboratory-discord");

  // A bot command valid in the test guild is refused by the live bot (and vice versa).
  const testGuildCommand = commandInteraction({
    guildId: testCtx.config.discord.guildId,
    roleId: testCtx.config.discord.roleId,
    subcommand: "map",
  });
  const inTest = await testCtx.service.bot.handleInteraction(testGuildCommand);
  assert.match(interactionContent(inTest), new RegExp(`#poi=${RIVET_DESTINATIONS[0].id}`));

  const liveResult = await liveCtx.service.bot.handleInteraction(testGuildCommand);
  assert.match(interactionContent(liveResult), /only works in the town's Discord server/i);
  assert.equal(JSON.stringify(liveResult).includes(testCtx.config.townUrl), false);
});

test("deployment profile validation and GitHub repository scoping fail closed", () => {
  assert.equal(deploymentProfile({}).id, "live");
  assert.equal(deploymentProfile({ ENVIRONMENT: "test" }).isTest, true);
  assert.equal(deploymentProfile({ ENVIRONMENT: "development" }).isTest, true);
  assert.equal(deploymentProfile({ ENVIRONMENT: "bogus" }).id, "live");
  assert.match(testProfileConfigProblems({ ENVIRONMENT: "test", DISCORD_AUTH: { ENABLED: true, AUDIENCE: "rivet-town-meistro57", ISSUER: "https://x" } }).join(" "), /live town audience/i);

  const dir = mkdtempSync(join(tmpdir(), "rivet-profile-test-"));
  const { privateKey } = generateKeyPairSync("ed25519");
  const keyFile = join(dir, "key.pem");
  writeFileSync(keyFile, privateKey.export({ format: "pem", type: "pkcs8" }).toString(), { mode: 0o600 });
  try {
  const base = {
    PUBLIC_BASE_URL: "https://auth.test.example",
    TOWN_AUDIENCE: "rivet-test-audience",
    SIGNING_KEY_FILE: keyFile,
    SIGNING_KEY_ID: "kid","ALLOWED_RETURN_URLS": "https://test.example/",
    DISCORD_CLIENT_ID: "client",
    DISCORD_CLIENT_SECRET: "secret",
    DISCORD_GUILD_ID: "123",
    DISCORD_ROLE_ID: "456",
    DISCORD_REDIRECT_URI: "https://auth.test.example/auth/discord/callback",
    MATCHMAKING_ROOM_PASSWORD: "x".repeat(40),
  };
  assert.throws(() => loadConfig({ ...base, DEPLOYMENT_PROFILE: "staging" }), ConfigError);
  assert.throws(
    () => loadConfig({ ...base, GITHUB_REPOSITORY: "attacker/Rivet" }),
    /GITHUB_REPOSITORY must be meistro57\/Rivet/,
  );
  assert.throws(
    () => loadConfig({ ...base, HIVE_LIBRARY_ENABLED: "true" }),
    /HIVE_CATALOG_URL/,
  );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Discord map and goto commands return only allowlisted deep links and keep role checks", async (t) => {
  const ctx = await createTestContext({
    ALLOWED_RETURN_URLS: "https://test.example/lab/",
    TOWN_URL: "https://test.example/lab/",
  });
  t.after(() => ctx.close());

  const map = RIVET_COMMANDS[0].options.find((option) => option.name === "map");
  const goto = RIVET_COMMANDS[0].options.find((option) => option.name === "goto");
  assert.ok(map);
  assert.ok(goto);
  const choices = goto.options.find((option) => option.name === "destination").choices;
  assert.deepEqual(choices.map((choice) => choice.value), RIVET_DESTINATIONS.map((item) => item.id));

  const base = {
    guildId: ctx.config.discord.guildId,
    roleId: ctx.config.discord.roleId,
  };
  const list = await ctx.service.bot.handleInteraction(
    commandInteraction({ ...base, subcommand: "map" }),
  );
  const listContent = interactionContent(list);
  for (const destination of RIVET_DESTINATIONS) {
    const link = destinationDeepLink(ctx.config.townUrl, destination.id);
    assert.ok(listContent.includes(link));
    assert.ok(link.startsWith("https://test.example/lab/#poi="));
  }
  assert.equal(list.data.flags, 64);
  assert.deepEqual(list.data.allowed_mentions, { parse: [] });

  for (const destination of RIVET_DESTINATIONS) {
    const result = await ctx.service.bot.handleInteraction(
      commandInteraction({
        ...base,
        subcommand: "goto",
        options: [{ type: 3, name: "destination", value: destination.id }],
      }),
    );
    const content = interactionContent(result);
    assert.ok(content.includes(destinationDeepLink(ctx.config.townUrl, destination.id)));
    assert.match(content, /does not teleport or bypass sign-in/i);
  }

  const injected = await ctx.service.bot.handleInteraction(
    commandInteraction({
      ...base,
      subcommand: "goto",
      options: [{ type: 3, name: "destination", value: "https://evil.example/" }],
    }),
  );
  assert.equal(interactionContent(injected).includes("evil.example"), false);
  assert.match(interactionContent(injected), /allowlisted destination/i);

  const missingRole = await ctx.service.bot.handleInteraction(
    commandInteraction({ ...base, roles: ["777777777777777777"], subcommand: "map" }),
  );
  assert.match(interactionContent(missingRole), /Rivet role/i);
  assert.equal(interactionContent(missingRole).includes("#poi="), false);

  const wrongGuild = await ctx.service.bot.handleInteraction(
    commandInteraction({
      guildId: "999999999999999999",
      roleId: ctx.config.discord.roleId,
      subcommand: "goto",
      options: [{ type: 3, name: "destination", value: "rivet-works" }],
    }),
  );
  assert.match(interactionContent(wrongGuild), /only works in the town's Discord server/i);
  assert.equal(interactionContent(wrongGuild).includes("#poi="), false);
});
