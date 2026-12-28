#!/usr/bin/env node
// filename: server/scripts/agent-admin.js
// Operator-only CLI for Rivet's AI resident registry. Run with an env file
// outside the repository, e.g.:
//   node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/agent-admin.js create grommet --name Grommet --allow-say
// Agent secrets are printed once at creation and never stored in plaintext.

import { loadConfig } from "../src/config.js";
import {
  AGENT_DEFAULT_CAPABILITIES,
  AGENT_ID_PATTERN,
  AgentRegistry,
} from "../src/agents.js";

const args = process.argv.slice(2);
const command = args[0] ?? "list";
const positional = args.slice(1).filter((arg) => !arg.startsWith("--"));
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  console.error(`agent-admin configuration error: ${error.message}`);
  process.exit(1);
}
if (!config.agents?.enabled || !config.agents.filePath) {
  console.error("AGENTS_ENABLED=true and AGENTS_FILE are required for agent-admin.");
  process.exit(1);
}

const registry = new AgentRegistry({ filePath: config.agents.filePath });
const output = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

try {
  if (command === "list") {
    output({ agents: registry.list() });
  } else if (command === "show") {
    const id = positional[0];
    const agent = registry.get(id);
    if (!agent) throw Object.assign(new Error("agent_not_found"), { code: "agent_not_found" });
    output({ agent });
  } else if (command === "create") {
    const id = positional[0];
    if (!id || !AGENT_ID_PATTERN.test(id)) {
      console.error("Usage: agent-admin.js create <agent-id> --name <Display Name> [--capabilities look,self,...] [--allow-say]");
      process.exit(1);
    }
    const requested = option("capabilities");
    const capabilities = requested
      ? requested.split(",").map((cap) => cap.trim()).filter(Boolean)
      : [...AGENT_DEFAULT_CAPABILITIES];
    if (flag("allow-say") && !capabilities.includes("say")) capabilities.push("say");
    const created = registry.create({
      id,
      displayName: option("name", id),
      capabilities,
    });
    output({
      agent: created.agent,
      secret: created.secret,
      note: "Save this secret in a private mode-0600 file now; it is not stored in plaintext.",
    });
  } else if (command === "pause") {
    output({ agent: registry.setPaused(positional[0], true) });
  } else if (command === "resume") {
    output({ agent: registry.setPaused(positional[0], false) });
  } else if (command === "revoke") {
    output({ agent: registry.revoke(positional[0]) });
  } else {
    console.error(
      "Usage: agent-admin.js <list|show|create|pause|resume|revoke> [agent-id] [--name Name] [--capabilities list] [--allow-say]",
    );
    process.exit(1);
  }
} catch (error) {
  console.error(`agent-admin ${command} failed: ${error.code || error.message}`);
  process.exit(1);
}
