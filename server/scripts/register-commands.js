// filename: server/scripts/register-commands.js
// Idempotently register the bot's guild-scoped slash commands using a bot
// token from the operator's private environment. Never commit the token.

import { loadConfig } from "../src/config.js";
import { createDiscordRestClient } from "../src/bot.js";

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  console.error(`[rivet-bot] configuration error: ${error.message}`);
  process.exit(1);
}

if (!config.bot.botToken) {
  console.error("[rivet-bot] DISCORD_BOT_TOKEN is required to register commands");
  process.exit(1);
}

const rest = createDiscordRestClient({
  applicationId: config.bot.applicationId,
  guildId: config.discord.guildId,
  roleId: config.discord.roleId,
  botToken: config.bot.botToken,
  apiBaseUrl: config.discord.apiBaseUrl,
  timeoutMs: config.discordTimeoutMs,
});

try {
  const commands = await rest.registerGuildCommands();
  console.log(`[rivet-bot] registered ${commands.length} guild command(s) for the configured guild`);
} catch (error) {
  console.error(`[rivet-bot] command registration failed: ${error.message}`);
  process.exit(1);
}
