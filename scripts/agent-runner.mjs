#!/usr/bin/env node
// filename: scripts/agent-runner.mjs
// Operator-controlled headless browser runner for a verified AI resident.
// Connects with an operator-provisioned agent secret, keeps the browser/avatar
// alive between actions, and exposes a scoped local HTTP action API. Movement,
// pathfinding and deterministic patrol run in-page every frame; an LLM is not
// required for continuous motion.
//
// Node 20+ plus Playwright (with Chromium) are required. Playwright is not a
// repository dependency; install it elsewhere and point NODE_PATH at it:
//   NODE_PATH=/path/to/node_modules node scripts/agent-runner.mjs --agent grommet --secret-file ~/.config/rivet-auth/grommet.secret --url http://localhost:8000/ --allow-say

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AGENT_ACTIONS, agentDisplayName } from "../js/agent-core.js";
import { AGENT_TOOL_MANIFEST } from "../js/agent-protocol.js";
import {
  createAgentSession,
  generatePlayerKey,
  revokeSession,
  validateDiscordConfig,
} from "../js/discord-auth.js";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  if (index >= 0 && args[index + 1] !== undefined && !args[index + 1].startsWith("--")) {
    return args[index + 1];
  }
  const prefix = `--${name}=`;
  const hit = args.find((entry) => entry.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
};
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const round = (value) => Math.round(value * 100) / 100;

async function requestJson(url, { method = "GET", body, timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text().catch(() => "");
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Operator control client mode ----------

if (args.includes("--control")) {
  const command = option("control");
  if (!command) {
    console.error("Usage: --control <status|pause|resume|disconnect|revoke|patrol_on|patrol_off|say_on|say_off>");
    process.exit(1);
  }
  const apiUrl = option("api-url", `http://127.0.0.1:${option("api-port", "8791")}`).replace(/\/+$/, "");
  try {
    const result = command === "status"
      ? await requestJson(`${apiUrl}/status`)
      : await requestJson(`${apiUrl}/operator`, { method: "POST", body: { command } });
    process.stdout.write(`${JSON.stringify(result.data ?? { ok: result.ok, status: result.status }, null, 2)}\n`);
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    console.error(`agent-runner control failed: ${error.name === "AbortError" ? "timeout" : error.message}`);
    process.exit(1);
  }
}

// ---------- Runner mode ----------

const agentId = option("agent", process.env.RIVET_AGENT_ID || "");
if (!agentId) {
  console.error("Missing --agent <id> (or RIVET_AGENT_ID).");
  process.exit(1);
}
const secretFile = option("secret-file", process.env.RIVET_AGENT_SECRET_FILE || "");
const agentSecret = process.env.RIVET_AGENT_SECRET || (secretFile ? readFileSync(secretFile, "utf8").trim() : "");
if (!agentSecret) {
  console.error("Missing agent secret: use --secret-file <path> or RIVET_AGENT_SECRET.");
  process.exit(1);
}

const configPath = resolve(option("config", resolve(ROOT, "config.js")));
let townConfig;
try {
  townConfig = (await import(pathToFileURL(configPath).href)).default;
} catch (error) {
  console.error(`Could not load town config ${configPath}: ${error.message}`);
  process.exit(1);
}
const auth = townConfig.DISCORD_AUTH;
const configProblem = validateDiscordConfig(auth);
if (configProblem) {
  console.error(`Town config cannot admit an AI resident: ${configProblem}`);
  process.exit(1);
}

const townUrl = option("url", "http://localhost:8000/");
let savableUrl;
try {
  savableUrl = new URL(townUrl);
} catch {
  console.error("--url must be an absolute town URL, e.g. http://localhost:8000/");
  process.exit(1);
}
const apiHost = option("host", "127.0.0.1");
const apiPort = Number(option("api-port", process.env.RIVET_AGENT_API_PORT || "8791"));
if (!Number.isInteger(apiPort) || apiPort < 0 || apiPort > 65535) {
  console.error("--api-port must be an integer between 0 and 65535");
  process.exit(1);
}
const loopback = ["127.0.0.1", "localhost", "::1"].includes(apiHost);
if (!loopback && !flag("allow-remote-api")) {
  console.error("Refusing to expose the unauthenticated action API on a non-loopback host without --allow-remote-api.");
  process.exit(1);
}
const allowSay = flag("allow-say");
const patrol = !flag("no-patrol");
const headed = flag("headed");

let chromium;
try {
  const require = createRequire(import.meta.url);
  ({ chromium } = require("playwright"));
} catch {
  console.error("Playwright is required. Install Playwright + Chromium and point NODE_PATH at node_modules.");
  process.exit(1);
}

// Operator-provisioned session bound to a fresh browser player key.
const key = await generatePlayerKey();
let session;
try {
  session = await createAgentSession({
    auth,
    agentId,
    agentSecret,
    secret: key.secret,
    publicKey: key.publicKey,
  });
} catch (error) {
  console.error(`Agent sign-in failed: ${error.code || error.message}`);
  process.exit(1);
}
const sayAllowed = session.capabilities.includes("say");
const label = agentDisplayName(session.resident.displayName);

let browser;
let page;
let apiServer;
let shuttingDown = false;
let finish;
const finished = new Promise((resolveFinish) => {
  finish = resolveFinish;
});

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = exitCode;
  try {
    if (apiServer) {
      apiServer.close();
      apiServer.closeAllConnections?.();
    }
  } catch {
    /* already closed */
  }
  try {
    await browser?.close();
  } catch {
    /* already closed */
  }
  finish();
}

try {
  browser = await chromium.launch({
    headless: !headed,
    args: [
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--autoplay-policy=no-user-gesture-required",
      "--disable-features=WebRtcHideLocalIpsWithMdns",
    ],
  });
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  page = await context.newPage();
  page.on("pageerror", () => console.error("[agent-runner] page error"));
  page.on("crash", () => {
    console.error("[agent-runner] browser page crashed");
    void shutdown(1);
  });

  const saveKey = "rivet:" + savableUrl.pathname.replace(/index\.html$/, "");
  const saved = {
    discord: {
      secret: key.secret,
      publicKey: key.publicKey,
      refreshToken: session.refreshToken,
      resident: {
        id: session.resident.id,
        displayName: session.resident.displayName,
      },
    },
    look: { coat: 4, skin: 2, hat: 1 },
    rivets: [],
  };
  await page.addInitScript(
    ({ storageKey, data }) => localStorage.setItem(storageKey, data),
    { storageKey: saveKey, data: JSON.stringify(saved) },
  );
  await page.goto(townUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Enter the town" }).click({ timeout: 60_000 });
  await page.waitForFunction(
    () => Boolean(window.rivetAgent) && !document.getElementById("hud").hidden,
    null,
    { timeout: 60_000 },
  );

  if (allowSay) {
    if (!sayAllowed) {
      console.error("[agent-runner] say requested but this agent was not provisioned with --allow-say; staying disabled");
    } else {
      await page.evaluate(() => window.rivetAgent.setSayEnabled(true));
    }
  }
  if (!patrol) await page.evaluate(() => window.rivetAgent.setPatrol(false));

  const runAction = (input) => page.evaluate((payload) => window.rivetAgent.execute(payload), input);
  const readStatus = () => page.evaluate(() => window.rivetAgent.status());
  const operator = async (command) => {
    if (command === "status") return { ok: true, status: await readStatus() };
    if (command === "pause") return { ok: true, status: await page.evaluate(() => {
      window.rivetAgent.pause(true);
      return window.rivetAgent.status();
    }) };
    if (command === "resume") return { ok: true, status: await page.evaluate(() => {
      window.rivetAgent.pause(false);
      return window.rivetAgent.status();
    }) };
    if (command === "patrol_on" || command === "patrol_off") {
      const enabled = command === "patrol_on";
      return { ok: true, status: await page.evaluate((value) => {
        window.rivetAgent.setPatrol(value);
        return window.rivetAgent.status();
      }, enabled) };
    }
    if (command === "say_on" || command === "say_off") {
      const enabled = command === "say_on";
      if (enabled && (!allowSay || !sayAllowed)) {
        return { ok: false, error: "say_not_enabled" };
      }
      return { ok: true, status: await page.evaluate((value) => {
        window.rivetAgent.setSayEnabled(value);
        return window.rivetAgent.status();
      }, enabled) };
    }
    if (command === "disconnect") {
      // Capture the latest rotated refresh token, then leave town cleanly.
      const stored = await page
        .evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey) || "{}"), saveKey)
        .catch(() => ({}));
      await page.evaluate(() => { window.rivetAgent.disconnect().catch(() => {}); }).catch(() => {});
      if (stored?.discord?.refreshToken && stored.discord.secret && stored.discord.publicKey) {
        await revokeSession({
          auth,
          secret: stored.discord.secret,
          publicKey: stored.discord.publicKey,
          refreshToken: stored.discord.refreshToken,
        }).catch(() => {});
      }
      await sleep(250);
      return { ok: true, disconnected: true };
    }
    if (command === "revoke") {
      const res = await requestJson(`${auth.AUTH_BASE_URL.replace(/\/+$/, "")}/agent/revoke`, {
        method: "POST",
        body: { agentId, agentSecret },
      });
      if (!res.ok) return { ok: false, error: res.data?.error || `http_${res.status}` };
      await page.evaluate(() => { window.rivetAgent.disconnect().catch(() => {}); }).catch(() => {});
      await sleep(250);
      return { ok: true, revoked: true, agentId };
    }
    return { ok: false, error: "unknown_operator_command" };
  };

  const sendJson = (res, status, body) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.end(JSON.stringify(body));
  };
  const readJson = async (req) => {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 32_768) throw new Error("payload_too_large");
      chunks.push(chunk);
    }
    if (!chunks.length) return {};
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid_json");
    return parsed;
  };

  apiServer = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, { ok: true, agent: { id: agentId, label }, connected: true });
        return;
      }
      if (req.method === "GET" && url.pathname === "/status") {
        sendJson(res, 200, await readStatus());
        return;
      }
      if (req.method === "GET" && url.pathname === "/manifest") {
        sendJson(res, 200, AGENT_TOOL_MANIFEST);
        return;
      }
      if (req.method === "POST" && (url.pathname === "/action" || url.pathname === "/actions")) {
        let input;
        try {
          input = await readJson(req);
        } catch (error) {
          sendJson(res, 400, { ok: false, error: error.message || "invalid_json" });
          return;
        }
        sendJson(res, 200, await runAction(input));
        return;
      }
      if (req.method === "POST" && url.pathname === "/operator") {
        let body;
        try {
          body = await readJson(req);
        } catch (error) {
          sendJson(res, 400, { ok: false, error: error.message || "invalid_json" });
          return;
        }
        const command = typeof body.command === "string" ? body.command : "";
        const result = await operator(command);
        sendJson(res, result.ok ? 200 : 403, result);
        if (command === "disconnect" || (command === "revoke" && result.ok)) {
          res.on("finish", () => setTimeout(() => void shutdown(0), 50));
        }
        return;
      }
      sendJson(res, 404, { ok: false, error: "not_found" });
    } catch (error) {
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: "internal_error" });
      else res.end();
      console.error(`[agent-runner] request failed: ${error.message}`);
    }
  });
  await new Promise((resolveListen, rejectListen) => {
    apiServer.once("error", rejectListen);
    apiServer.listen(apiPort, apiHost, resolveListen);
  });
  const address = apiServer.address();
  const port = typeof address === "object" && address ? address.port : apiPort;
  const status = await readStatus();
  console.log(
    `[agent-runner] ${label} connected (agent=${agentId}, state=${status.state}, patrol=${status.patrol.enabled}, say=${status.sayEnabled})`,
  );
  console.log(`[agent-runner] action API http://${apiHost}:${port} (POST /action, POST /operator, GET /status, GET /manifest)`);
  console.log("[agent-runner] actions:", AGENT_ACTIONS.join(", "));
  process.once("SIGINT", () => void shutdown(0));
  process.once("SIGTERM", () => void shutdown(0));
  await finished;
} catch (error) {
  console.error(`[agent-runner] failed: ${error.message}`);
  await shutdown(1);
  await finished;
}
