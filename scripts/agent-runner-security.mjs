// filename: scripts/agent-runner-security.mjs
// Operator-local runner security: pinned deployment URLs, one-time credential
// injection, loopback-only authenticated HTTP API with separate action and
// operator tokens, strict Host/Origin/content-type checks and bounded bodies.

import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

export const RUNNER_TOKEN_MIN_LENGTH = 32;
export const RUNNER_TOKEN_MAX_LENGTH = 512;
export const MAX_ACTION_BYTES = 16_384;
export const MAX_OPERATOR_BYTES = 4_096;
export const RUNNER_OPERATOR_COMMANDS = Object.freeze([
  "status",
  "pause",
  "resume",
  "patrol_on",
  "patrol_off",
  "say_on",
  "say_off",
  "disconnect",
  "revoke",
]);

export class RunnerSecurityError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = "RunnerSecurityError";
    this.code = code;
  }
}

function secureHttpUrl(url, code) {
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) {
    return url;
  }
  throw new RunnerSecurityError(code, "URL must use https (http is allowed only on localhost).");
}

export function isLoopbackHost(host) {
  return typeof host === "string" && ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host);
}

export function normalizeTownPath(pathname) {
  const normalized = String(pathname ?? "/").replace(/index\.html$/, "");
  return normalized || "/";
}

/** Pin the browser deployment to the configured town return URL origin/path. */
export function normalizeDeployment(townUrl, auth) {
  let town;
  let returnUrl;
  let authBase;
  try {
    town = secureHttpUrl(new URL(townUrl), "town_url_insecure");
  } catch (error) {
    if (error instanceof RunnerSecurityError) throw error;
    throw new RunnerSecurityError("town_url_invalid", "Town URL must be an absolute URL.");
  }
  if (town.username || town.password || town.hash) {
    throw new RunnerSecurityError("town_url_invalid", "Town URL must not contain credentials or a fragment.");
  }
  if (typeof auth?.RETURN_URL !== "string" || !auth.RETURN_URL.trim()) {
    throw new RunnerSecurityError("deployment_mismatch", "Town config needs DISCORD_AUTH.RETURN_URL.");
  }
  try {
    returnUrl = secureHttpUrl(new URL(auth.RETURN_URL), "deployment_mismatch");
  } catch (error) {
    if (error instanceof RunnerSecurityError) throw error;
    throw new RunnerSecurityError("deployment_mismatch", "DISCORD_AUTH.RETURN_URL is invalid.");
  }
  try {
    authBase = secureHttpUrl(new URL(auth.AUTH_BASE_URL), "auth_url_insecure");
  } catch (error) {
    if (error instanceof RunnerSecurityError) throw error;
    throw new RunnerSecurityError("auth_url_insecure", "DISCORD_AUTH.AUTH_BASE_URL is invalid.");
  }
  if (
    town.origin !== returnUrl.origin ||
    normalizeTownPath(town.pathname) !== normalizeTownPath(returnUrl.pathname)
  ) {
    throw new RunnerSecurityError(
      "deployment_mismatch",
      "Town URL origin/path does not match DISCORD_AUTH.RETURN_URL.",
    );
  }
  return {
    townOrigin: town.origin,
    townPath: normalizeTownPath(town.pathname),
    townUrl: town.href,
    authOrigin: authBase.origin,
    authBaseUrl: `${authBase.origin}${authBase.pathname.replace(/\/+$/, "")}`,
  };
}

export function isTrustedDocumentUrl(value, deployment) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.origin === deployment.townOrigin &&
    normalizeTownPath(url.pathname) === deployment.townPath
  );
}

export function classifyRunnerRoute({
  url,
  method = "GET",
  isNavigation = false,
  isSubframe = false,
  deployment,
  injected = false,
}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return "block";
  }
  if (parsed.protocol === "data:" || parsed.protocol === "blob:") return "continue";
  if (isSubframe) return "block";
  if (isNavigation) {
    if (method !== "GET" || !isTrustedDocumentUrl(parsed.href, deployment)) return "block";
    return injected ? "continue" : "inject";
  }
  if (parsed.origin === deployment.townOrigin || parsed.origin === deployment.authOrigin) {
    return "continue";
  }
  return "block";
}

export function trustedDocumentResponseOk({ requestUrl, responseUrl, status, contentType }, deployment) {
  return (
    status >= 200 &&
    status < 300 &&
    isTrustedDocumentUrl(requestUrl, deployment) &&
    isTrustedDocumentUrl(responseUrl, deployment) &&
    String(contentType ?? "").toLowerCase().includes("text/html")
  );
}

export function storageKeyFor(townUrl) {
  const pathname = new URL(townUrl).pathname.replace(/index\.html$/, "");
  return `rivet:${pathname}`;
}

function scriptJson(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/** Insert the initial localStorage save once into the trusted town document. */
export function injectInitialSave(html, { storageKey, save }) {
  if (typeof html !== "string" || !html) throw new RunnerSecurityError("invalid_html");
  if (typeof storageKey !== "string" || !storageKey) {
    throw new RunnerSecurityError("invalid_storage_key");
  }
  if (!save || typeof save !== "object" || Array.isArray(save)) {
    throw new RunnerSecurityError("invalid_save");
  }
  const script =
    `<script>(function(){try{if(window.top===window)` +
    `localStorage.setItem(${scriptJson(storageKey)},${scriptJson(JSON.stringify(save))});` +
    `}catch(e){}})();</script>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${script}</head>`);
  return `${script}${html}`;
}

export function validateRunnerTokens({ actionToken, operatorToken } = {}) {
  const check = (token, label) => {
    if (typeof token !== "string" || token.length < RUNNER_TOKEN_MIN_LENGTH || token.length > RUNNER_TOKEN_MAX_LENGTH) {
      throw new RunnerSecurityError(
        "invalid_runner_token",
        `${label} token must be ${RUNNER_TOKEN_MIN_LENGTH}-${RUNNER_TOKEN_MAX_LENGTH} printable characters.`,
      );
    }
    if (!/^[\x21-\x7e]+$/.test(token)) {
      throw new RunnerSecurityError("invalid_runner_token", `${label} token must not contain whitespace.`);
    }
  };
  check(actionToken, "Action");
  check(operatorToken, "Operator");
  if (safeTokenEqual(actionToken, operatorToken)) {
    throw new RunnerSecurityError("reused_runner_token", "Action and operator tokens must be different.");
  }
  return { actionToken, operatorToken };
}

export function loadRunnerToken({ label, value, filePath }) {
  let token = typeof value === "string" ? value.trim() : "";
  if (!token && typeof filePath === "string" && filePath.trim()) {
    if (!existsSync(filePath)) {
      throw new RunnerSecurityError("missing_runner_token", `${label} token file does not exist.`);
    }
    token = readFileSync(filePath, "utf8").trim();
  }
  if (!token) {
    throw new RunnerSecurityError(
      "missing_runner_token",
      `${label} token is required (${label.toLowerCase()} token file or environment variable).`,
    );
  }
  return token;
}

export function safeTokenEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || !left || !right) return false;
  const a = createHash("sha256").update(left, "utf8").digest();
  const b = createHash("sha256").update(right, "utf8").digest();
  return timingSafeEqual(a, b);
}

function httpError(status, code) {
  const error = new Error(code);
  error.status = status;
  error.code = code;
  return error;
}

function bearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function hostHeaderAllowed(req, port) {
  const host = req.headers.host;
  if (typeof host !== "string" || !host.trim()) return false;
  const lower = host.trim().toLowerCase();
  return ["127.0.0.1", "localhost", "[::1]", "::1"].some(
    (name) => lower === `${name}:${port}` || (port === 80 && lower === name),
  );
}

function contentTypeIsJson(req) {
  const header = req.headers["content-type"];
  if (typeof header !== "string") return false;
  return header.split(";")[0].trim().toLowerCase() === "application/json";
}

async function readBoundedJson(req, maxBytes) {
  if (!contentTypeIsJson(req)) throw httpError(415, "unsupported_media_type");
  const rawLength = req.headers["content-length"];
  if (rawLength === undefined) throw httpError(411, "length_required");
  if (!/^\d+$/.test(String(rawLength))) throw httpError(400, "invalid_content_length");
  const expected = Number(rawLength);
  if (!Number.isSafeInteger(expected) || expected > maxBytes) throw httpError(413, "payload_too_large");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw httpError(413, "payload_too_large");
    chunks.push(chunk);
  }
  if (size !== expected) throw httpError(400, "invalid_content_length");
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw httpError(400, "invalid_json");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw httpError(400, "invalid_json");
  }
  return parsed;
}

/**
 * Build the authenticated loopback HTTP handler. Action/status/manifest use
 * the action token; operator control uses the separate operator token.
 */
export function createRunnerApiHandler({
  actionToken,
  operatorToken,
  host,
  getPort,
  getHealth,
  getStatus,
  executeAction,
  operator,
  manifest,
  onShutdown = null,
  onError = null,
  maxActionBytes = MAX_ACTION_BYTES,
  maxOperatorBytes = MAX_OPERATOR_BYTES,
}) {
  validateRunnerTokens({ actionToken, operatorToken });
  if (!isLoopbackHost(host)) {
    throw new RunnerSecurityError("non_loopback_api", "Runner API must bind a loopback host.");
  }
  const sendJson = (res, status, body, headers = {}) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    res.end(JSON.stringify(body));
  };
  const authorize = (req, expected, other, otherError) => {
    const token = bearerToken(req);
    if (!token) return { ok: false, status: 401, error: "missing_token" };
    if (safeTokenEqual(token, expected)) return { ok: true };
    if (other && safeTokenEqual(token, other)) {
      return { ok: false, status: 403, error: otherError };
    }
    return { ok: false, status: 401, error: "invalid_token" };
  };

  return async function handler(req, res) {
    try {
      const port = getPort();
      if (!hostHeaderAllowed(req, port)) {
        sendJson(res, 403, { ok: false, error: "host_not_allowed" });
        return;
      }
      if (req.headers.origin !== undefined) {
        sendJson(res, 403, { ok: false, error: "origin_not_allowed" });
        return;
      }
      const fetchSite = req.headers["sec-fetch-site"];
      if (fetchSite !== undefined && fetchSite !== "none") {
        sendJson(res, 403, { ok: false, error: "origin_not_allowed" });
        return;
      }
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const path = url.pathname;
      if (path === "/operator") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "method_not_allowed" });
          return;
        }
        const auth = authorize(req, operatorToken, actionToken, "operator_token_required");
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error }, auth.status === 401 ? { "www-authenticate": "Bearer" } : {});
          return;
        }
        const body = await readBoundedJson(req, maxOperatorBytes);
        const command = typeof body.command === "string" ? body.command.trim() : "";
        if (!command || command.length > 64 || !RUNNER_OPERATOR_COMMANDS.includes(command)) {
          sendJson(res, 400, { ok: false, error: "unknown_operator_command" });
          return;
        }
        const result = await operator(command);
        sendJson(res, result?.ok ? 200 : 403, result ?? { ok: false, error: "operator_failed" });
        if (result?.ok && (command === "disconnect" || command === "revoke") && onShutdown) {
          res.on("finish", () => setTimeout(() => void onShutdown(), 50));
        }
        return;
      }
      const actionAuth = authorize(req, actionToken, operatorToken, "action_token_required");
      if (!actionAuth.ok) {
        sendJson(
          res,
          actionAuth.status,
          { ok: false, error: actionAuth.error },
          actionAuth.status === 401 ? { "www-authenticate": "Bearer" } : {},
        );
        return;
      }
      if (path === "/health") {
        if (req.method !== "GET") {
          sendJson(res, 405, { ok: false, error: "method_not_allowed" });
          return;
        }
        const health = (await getHealth()) || {};
        sendJson(res, 200, {
          ok: true,
          connected: health.connected === true,
          ...(health.connected === true && health.agent ? { agent: health.agent } : {}),
        });
        return;
      }
      if (path === "/status") {
        if (req.method !== "GET") {
          sendJson(res, 405, { ok: false, error: "method_not_allowed" });
          return;
        }
        const status = await getStatus();
        if (!status) {
          sendJson(res, 503, { ok: false, connected: false, error: "not_connected" });
          return;
        }
        sendJson(res, 200, { ok: true, connected: true, status });
        return;
      }
      if (path === "/manifest") {
        if (req.method !== "GET") {
          sendJson(res, 405, { ok: false, error: "method_not_allowed" });
          return;
        }
        sendJson(res, 200, manifest);
        return;
      }
      if (path === "/action" || path === "/actions") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "method_not_allowed" });
          return;
        }
        const input = await readBoundedJson(req, maxActionBytes);
        const result = await executeAction(input);
        sendJson(res, 200, result);
        return;
      }
      sendJson(res, 404, { ok: false, error: "not_found" });
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      const code = typeof error?.code === "string" && error.status ? error.code : "internal_error";
      if (status >= 500) onError?.(error);
      if (!res.headersSent) sendJson(res, status, { ok: false, error: code });
      else res.end();
    }
  };
}
