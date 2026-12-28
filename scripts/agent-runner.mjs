#!/usr/bin/env node
// filename: scripts/agent-runner.mjs
// Operator-controlled headless browser runner for a verified AI resident.
// Connects with an operator-provisioned agent secret, pins the trusted town
// origin/path from config, injects the initial session once into the trusted
// document, keeps the browser/avatar alive between actions, and exposes a
// loopback-only authenticated HTTP action API with separate action and
// operator tokens. Movement, pathfinding and deterministic patrol run in-page
// every frame; an LLM is not required for continuous motion.
//
// Node 20+ plus Playwright (with Chromium) are required. Playwright is not a
// repository dependency; install it elsewhere and point NODE_PATH at it.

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
import {
  classifyRunnerRoute,
  createRunnerApiHandler,
  injectInitialSave,
  isLoopbackHost,
  loadRunnerToken,
  normalizeDeployment,
  storageKeyFor,
  trustedDocumentResponseOk,
  validateRunnerTokens,
} from "./agent-runner-security.mjs";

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

async function requestJson(url, { method = "GET", body, headers = {}, timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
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

function operatorTokenFromArgs() {
  return loadRunnerToken({
    label: "Operator",
    value: process.env.RIVET_AGENT_OPERATOR_TOKEN,
    filePath: option("operator-token-file", process.env.RIVET_AGENT_OPERATOR_TOKEN_FILE || ""),
  });
}

// ---------- Operator control client mode ----------

if (args.includes("--control")) {
  const command = option("control", "status");
  const apiUrl = option("api-url", `http://127.0.0.1:${option("api-port", "8791")}`).replace(/\/+$/, "");
  let operatorToken;
  try {
    operatorToken = operatorTokenFromArgs();
  } catch (error) {
    console.error(`agent-runner control failed: ${error.message}`);
    process.exit(1);
  }
  try {
    const result = await requestJson(`${apiUrl}/operator`, {
      method: "POST",
      body: { command },
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    process.stdout.write(`${JSON.stringify(result.data ?? { ok: result.ok, status: result.status }, null, 2)}\n`);
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    console.error(`agent-runner control failed: ${error.name === "AbortError" ? "timeout" : error.message}`);
    process.exit(1);
  }
}

// ---------- Runner mode ----------

let actionToken;
let operatorToken;
try {
  actionToken = loadRunnerToken({
    label: "Action",
    value: process.env.RIVET_AGENT_ACTION_TOKEN,
    filePath: option("action-token-file", process.env.RIVET_AGENT_ACTION_TOKEN_FILE || ""),
  });
  operatorToken = loadRunnerToken({
    label: "Operator",
    value: process.env.RIVET_AGENT_OPERATOR_TOKEN,
    filePath: option("operator-token-file", process.env.RIVET_AGENT_OPERATOR_TOKEN_FILE || ""),
  });
  validateRunnerTokens({ actionToken, operatorToken });
} catch (error) {
  console.error(`agent-runner token error: ${error.message}`);
  process.exit(1);
}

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
let deployment;
try {
  deployment = normalizeDeployment(townUrl, auth);
} catch (error) {
  console.error(`agent-runner deployment check failed: ${error.message}`);
  process.exit(1);
}
const apiHost = option("host", "127.0.0.1");
if (!isLoopbackHost(apiHost)) {
  console.error("Runner API must bind a loopback host (127.0.0.1, localhost or ::1).");
  process.exit(1);
}
const apiPort = Number(option("api-port", process.env.RIVET_AGENT_API_PORT || "8791"));
if (!Number.isInteger(apiPort) || apiPort < 0 || apiPort > 65535) {
  console.error("--api-port must be an integer between 0 and 65535");
  process.exit(1);
}
const allowSay = flag("allow-say");
const patrol = !flag("no-patrol");
const startPaused = flag("start-paused");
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
let connected = false;
let shuttingDown = false;
let cleanupComplete = false;
let finish;
const finished = new Promise((resolveFinish) => {
  finish = resolveFinish;
});

const saveKey = storageKeyFor(deployment.townUrl);
const initialSave = {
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
  agent: { paused: startPaused, patrol },
};

async function actualConnected() {
  if (!connected || !page || page.isClosed()) return false;
  try {
    connected = await page.evaluate(
      () => Boolean(window.rivetAgent) && !document.getElementById("hud").hidden,
    );
    return connected;
  } catch {
    connected = false;
    return false;
  }
}

async function cleanupSession() {
  if (cleanupComplete) return;
  cleanupComplete = true;
  let stored = null;
  if (page && !page.isClosed()) {
    try {
      stored = await Promise.race([
        page.evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey) || "{}"), saveKey),
        sleep(1000).then(() => null),
      ]);
    } catch {
      stored = null;
    }
    try {
      await Promise.race([
        page.evaluate(() => {
          window.rivetAgent?.disconnect?.().catch?.(() => {});
        }).catch(() => {}),
        sleep(1200),
      ]);
    } catch {
      /* page may be closed or reloading */
    }
  }
  const discord = stored?.discord;
  if (discord?.refreshToken && discord.secret && discord.publicKey) {
    await revokeSession({
      auth,
      secret: discord.secret,
      publicKey: discord.publicKey,
      refreshToken: discord.refreshToken,
    }).catch(() => {});
  }
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = exitCode;
  connected = false;
  await cleanupSession();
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
      "--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,PrivateNetworkAccessRespectPreflightResults",
    ],
  });
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  page = await context.newPage();
  context.on("page", (other) => {
    if (other !== page) void other.close().catch(() => {});
  });
  page.on("pageerror", (error) => console.error(`[agent-runner] page error: ${error?.message ?? "unknown"}`));
  page.on("close", () => {
    connected = false;
    if (!shuttingDown) {
      console.error("[agent-runner] browser page closed");
      void shutdown(1);
    }
  });
  page.on("crash", () => {
    connected = false;
    console.error("[agent-runner] browser page crashed");
    if (!shuttingDown) void shutdown(1);
  });

  let injected = false;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const decision = classifyRunnerRoute({
      url: request.url(),
      method: request.method(),
      isNavigation: request.isNavigationRequest(),
      isSubframe: Boolean(request.frame() && request.frame() !== page.mainFrame()),
      deployment,
      injected,
    });
    if (decision === "block") {
      await route.abort("blockedbyclient");
      return;
    }
    if (decision === "continue") {
      await route.continue();
      return;
    }
    let response;
    try {
      response = await route.fetch();
    } catch {
      await route.abort("failed");
      return;
    }
    const finalUrl = typeof response.url === "function" ? response.url() : request.url();
    const contentType = String(response.headers()["content-type"] ?? "");
    if (
      !trustedDocumentResponseOk(
        { requestUrl: request.url(), responseUrl: finalUrl, status: response.status(), contentType },
        deployment,
      )
    ) {
      await route.abort("blockedbyclient");
      return;
    }
    let html;
    try {
      html = await response.text();
    } catch {
      await route.abort("failed");
      return;
    }
    const body = injectInitialSave(html, { storageKey: saveKey, save: initialSave });
    injected = true;
    await route.fulfill({ response, body, contentType: "text/html; charset=utf-8" });
  });

  try {
    await page.goto(deployment.townUrl, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Enter the town" }).click({ timeout: 60_000 });
    await page.waitForFunction(
      () => Boolean(window.rivetAgent) && !document.getElementById("hud").hidden,
      null,
      { timeout: 60_000 },
    );
    connected = true;
  } catch (error) {
    await sleep(100);
    const pageText = await page?.evaluate(() => document.body?.innerText?.slice(0, 400) ?? "").catch(() => "");
    console.error(`[agent-runner] page at ${page?.url?.() ?? "unknown"}: ${pageText.replace(/\s+/g, " ")}`);
    throw new Error(`agent page did not enter the trusted town: ${error.message}`);
  }

  if (allowSay) {
    if (!sayAllowed) {
      console.error("[agent-runner] say requested but this agent was not provisioned with --allow-say; staying disabled");
    } else {
      await page.evaluate(() => window.rivetAgent.setSayEnabled(true));
    }
  }
  if (!patrol) await page.evaluate(() => window.rivetAgent.setPatrol(false));
  if (startPaused) await page.evaluate(() => window.rivetAgent.pause(true));

  const runAction = async (input) => {
    if (!(await actualConnected())) return { ok: false, error: "not_connected" };
    try {
      return await page.evaluate((payload) => window.rivetAgent.execute(payload), input);
    } catch {
      connected = false;
      return { ok: false, error: "not_connected" };
    }
  };
  const readStatus = async () => {
    if (!(await actualConnected())) return null;
    try {
      return await page.evaluate(() => window.rivetAgent.status());
    } catch {
      connected = false;
      return null;
    }
  };
  const operator = async (command) => {
    if (command === "status") {
      const connectedNow = await actualConnected();
      return { ok: true, connected: connectedNow, status: connectedNow ? await readStatus() : null };
    }
    if (command === "disconnect") {
      await cleanupSession();
      await sleep(250);
      return { ok: true, disconnected: true };
    }
    if (command === "revoke") {
      const res = await requestJson(`${auth.AUTH_BASE_URL.replace(/\/+$/, "")}/agent/revoke`, {
        method: "POST",
        body: { agentId, agentSecret },
      });
      if (!res.ok) return { ok: false, error: res.data?.error || `http_${res.status}` };
      await cleanupSession();
      await sleep(250);
      return { ok: true, revoked: true, agentId };
    }
    if (!(await actualConnected())) return { ok: false, error: "not_connected" };
    if (command === "pause" || command === "resume") {
      return { ok: true, status: await page.evaluate((paused) => {
        window.rivetAgent.pause(paused);
        return window.rivetAgent.status();
      }, command === "pause") };
    }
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
    return { ok: false, error: "unknown_operator_command" };
  };

  apiServer = http.createServer(
    createRunnerApiHandler({
      actionToken,
      operatorToken,
      host: apiHost,
      getPort: () => {
        const address = apiServer.address();
        return typeof address === "object" && address ? address.port : apiPort;
      },
      getHealth: async () => {
        const connectedNow = await actualConnected();
        return {
          connected: connectedNow,
          agent: connectedNow ? { id: agentId, label } : null,
        };
      },
      getStatus: readStatus,
      executeAction: runAction,
      operator,
      manifest: AGENT_TOOL_MANIFEST,
      onShutdown: () => void shutdown(0),
      onError: (error) => console.error(`[agent-runner] api error: ${error.message}`),
    }),
  );
  await new Promise((resolveListen, rejectListen) => {
    apiServer.once("error", rejectListen);
    apiServer.listen(apiPort, apiHost, resolveListen);
  });
  const address = apiServer.address();
  const port = typeof address === "object" && address ? address.port : apiPort;
  const status = await readStatus();
  console.log(
    `[agent-runner] ${label} connected (agent=${agentId}, state=${status?.state ?? "unknown"}, patrol=${status?.patrol?.enabled ?? false}, say=${status?.sayEnabled ?? false}, paused=${status?.paused ?? false})`,
  );
  console.log(
    `[agent-runner] authenticated action API http://${apiHost}:${port} (Bearer action token; /operator needs the separate operator token)`,
  );
  console.log("[agent-runner] actions:", AGENT_ACTIONS.join(", "));
  process.once("SIGINT", () => void shutdown(0));
  process.once("SIGTERM", () => void shutdown(0));
  await finished;
} catch (error) {
  console.error(`[agent-runner] failed: ${error.message}`);
  await shutdown(1);
  await finished;
}
