// filename: server/test/helpers.js
// Shared test harness: real HTTP auth service, programmable mock Discord API,
// and small Ed25519 helpers using Node's crypto (raw keys match noble-ed25519).

import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuthService } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { b64urlEncode } from "../src/util.js";
import { exchangeMessage, refreshMessage, revokeMessage } from "../src/contract.js";

export const TOWN_ORIGIN = "https://town.rivet.test";
export const TOWN_RETURN = `${TOWN_ORIGIN}/rivet/`;

export function makeClientKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return {
    privateKey,
    publicKeyRaw: b64urlEncode(der.subarray(der.length - 32)),
  };
}

export function signMessage(privateKey, message) {
  return cryptoSign(null, Buffer.from(message, "utf8"), privateKey).toString("base64url");
}

export async function startHttpServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return {
    server,
    url: `http://127.0.0.1:${address.port}`,
    close() {
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

export async function startMockDiscord({ guildId, roleId }) {
  const state = {
    guildId,
    roleId,
    memberGuildId: guildId,
    roles: [roleId],
    delayMs: 0,
    failTokenStatus: 0,
    failMemberStatus: 0,
    expiresInSeconds: 3600,
    pending: false,
    codes: new Map(),
    tokens: new Map(),
    refreshTokens: new Map(),
    tokenCounter: 0,
    calls: { token: 0, me: 0, member: 0 },
  };

  function registerUser({
    code = "allowed-code",
    userId = "100000000000000001",
    username = "alice",
    globalName = "Alice",
    refreshToken = "discord-refresh-1",
  }) {
    state.tokenCounter += 1;
    const accessToken = `discord-access-${state.tokenCounter}`;
    const entry = { userId, username, globalName, accessToken, refreshToken };
    state.codes.set(code, entry);
    state.tokens.set(accessToken, entry);
    if (refreshToken) state.refreshTokens.set(refreshToken, entry);
  }

  async function readBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (state.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    const send = (status, body) => {
      if (res.destroyed) return;
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body));
    };

    if (req.method === "POST" && url.pathname === "/oauth2/token") {
      state.calls.token += 1;
      if (state.failTokenStatus) return send(state.failTokenStatus, { error: "forced_failure" });
      const form = new URLSearchParams(await readBody(req));
      const grantType = form.get("grant_type");
      if (grantType === "authorization_code") {
        const entry = state.codes.get(form.get("code"));
        if (!entry) return send(400, { error: "invalid_grant" });
        state.codes.delete(form.get("code"));
        return send(200, {
          access_token: entry.accessToken,
          token_type: "Bearer",
          expires_in: state.expiresInSeconds,
          refresh_token: entry.refreshToken,
          scope: "identify guilds.members.read",
        });
      }
      if (grantType === "refresh_token") {
        const entry = state.refreshTokens.get(form.get("refresh_token"));
        if (!entry) return send(400, { error: "invalid_grant" });
        state.tokenCounter += 1;
        entry.accessToken = `discord-access-${state.tokenCounter}`;
        state.tokens.set(entry.accessToken, entry);
        return send(200, {
          access_token: entry.accessToken,
          token_type: "Bearer",
          expires_in: state.expiresInSeconds,
          refresh_token: entry.refreshToken,
          scope: "identify guilds.members.read",
        });
      }
      return send(400, { error: "unsupported_grant_type" });
    }

    const auth = String(req.headers.authorization ?? "");
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    const entry = state.tokens.get(token);

    if (req.method === "GET" && url.pathname === "/api/users/@me") {
      state.calls.me += 1;
      if (!entry) return send(401, { message: "401: Unauthorized" });
      return send(200, {
        id: entry.userId,
        username: entry.username,
        global_name: entry.globalName,
      });
    }

    const memberMatch = url.pathname.match(/^\/api\/users\/@me\/guilds\/([^/]+)\/member$/);
    if (req.method === "GET" && memberMatch) {
      state.calls.member += 1;
      if (!entry) return send(401, { message: "401: Unauthorized" });
      if (state.failMemberStatus) return send(state.failMemberStatus, { message: "forced_failure" });
      if (memberMatch[1] !== state.memberGuildId) return send(404, { message: "Unknown Guild" });
      return send(200, {
        user: { id: entry.userId, username: entry.username },
        roles: [...state.roles],
        pending: state.pending === true,
      });
    }

    send(404, { error: "not_found" });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}`;

  registerUser({ code: "allowed-code", userId: "100000000000000001", username: "alice", globalName: "Alice", refreshToken: "discord-refresh-1" });
  registerUser({ code: "bob-code", userId: "100000000000000002", username: "bob", globalName: "Bob", refreshToken: "discord-refresh-2" });

  return {
    url,
    state,
    registerUser,
    close() {
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

export async function createTestContext(envOverrides = {}, deps = {}) {
  const dir = mkdtempSync(join(tmpdir(), "rivet-auth-test-"));
  const { privateKeyPem } = (() => {
    const { privateKey } = generateKeyPairSync("ed25519");
    return { privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }).toString() };
  })();
  const keyFile = join(dir, "signing-key.pem");
  writeFileSync(keyFile, privateKeyPem, { mode: 0o600 });

  const guildId = "111111111111111111";
  const roleId = "222222222222222222";
  const mock = await startMockDiscord({ guildId, roleId });

  const env = {
    PUBLIC_BASE_URL: "https://auth.rivet.test",
    ISSUER: "https://auth.rivet.test",
    TOWN_AUDIENCE: "rivet-town-test",
    DISCORD_CLIENT_ID: "client-123",
    DISCORD_CLIENT_SECRET: "super-secret-client-value",
    DISCORD_GUILD_ID: guildId,
    DISCORD_ROLE_ID: roleId,
    DISCORD_REDIRECT_URI: "https://auth.rivet.test/auth/discord/callback",
    DISCORD_AUTHORIZE_URL: `${mock.url}/oauth2/authorize`,
    DISCORD_TOKEN_URL: `${mock.url}/oauth2/token`,
    DISCORD_API_BASE: `${mock.url}/api`,
    ALLOWED_RETURN_URLS: TOWN_RETURN,
    SIGNING_KEY_FILE: keyFile,
    SIGNING_KEY_ID: "test-key-1",
    MATCHMAKING_ROOM_PASSWORD: "test-matchmaking-room-password-0123456789abcdef",
    DISCORD_TIMEOUT_MS: "2000",
    RATE_LIMIT_MAX: "100",
    ...envOverrides,
  };

  const config = loadConfig(env);
  const logs = [];
  const logger = {
    info: (line) => logs.push(line),
    warn: (line) => logs.push(line),
    error: (line) => logs.push(line),
  };
  const clock = deps.clock ?? Date.now;
  const service = createAuthService(config, { ...deps, logger, clock });
  const authServer = await startHttpServer(service.handler);

  async function authFetch(path, options = {}) {
    return fetch(`${authServer.url}${path}`, { redirect: "manual", ...options });
  }

  async function postJson(path, body, { origin = TOWN_ORIGIN, headers = {} } = {}) {
    return authFetch(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(origin === null ? {} : { origin }),
        ...headers,
      },
      body: JSON.stringify(body),
    });
  }

  async function startOAuth({ playerPublicKey, returnUrl = TOWN_RETURN, headers = {} } = {}) {
    const params = new URLSearchParams();
    if (playerPublicKey !== undefined) params.set("player_pub", playerPublicKey);
    if (returnUrl !== undefined) params.set("return", returnUrl);
    const res = await authFetch(`/auth/discord/start?${params.toString()}`, { headers });
    const location = res.headers.get("location");
    const setCookies =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : [res.headers.get("set-cookie")].filter(Boolean);
    const cookie = setCookies
      .map((value) => value.split(";")[0])
      .find((value) => value.startsWith("rivet_oauth="));
    const state = location ? new URL(location).searchParams.get("state") : null;
    return {
      res,
      location,
      authorizeUrl: location ? new URL(location) : null,
      state,
      cookie,
      setCookies,
    };
  }

  async function callback({ state, cookie, code, error } = {}) {
    const params = new URLSearchParams();
    if (state !== undefined) params.set("state", state);
    if (code !== undefined) params.set("code", code);
    if (error !== undefined) params.set("error", error);
    const headers = {};
    if (cookie !== undefined) headers.cookie = cookie;
    const res = await authFetch(`/auth/discord/callback?${params.toString()}`, { headers });
    return { res, location: res.headers.get("location") };
  }

  async function exchange(ticket, clientKey, options = {}) {
    const signature = signMessage(
      clientKey.privateKey,
      exchangeMessage(config.audience, ticket),
    );
    const res = await postJson("/auth/exchange", { ticket, signature }, options);
    const data = await res.json().catch(() => null);
    return { res, data };
  }

  async function makeChallenge(playerPublicKey, purpose, options = {}) {
    const res = await postJson("/auth/challenge", { playerPublicKey, purpose }, options);
    const data = await res.json().catch(() => null);
    return { res, data };
  }

  async function refresh({ refreshToken, challengeId, nonce }, clientKey, options = {}) {
    const signature = signMessage(
      clientKey.privateKey,
      refreshMessage(config.audience, challengeId, nonce, refreshToken),
    );
    const res = await postJson(
      "/auth/refresh",
      { refreshToken, challengeId, signature },
      options,
    );
    const data = await res.json().catch(() => null);
    return { res, data };
  }

  async function revoke({ refreshToken, challengeId, nonce }, clientKey, options = {}) {
    const signature = signMessage(
      clientKey.privateKey,
      revokeMessage(config.audience, challengeId, nonce, refreshToken),
    );
    const res = await postJson(
      "/auth/revoke",
      { refreshToken, challengeId, signature },
      options,
    );
    const data = await res.json().catch(() => null);
    return { res, data };
  }

  function parseFragment(location) {
    const url = new URL(location);
    return { url, fragment: new URLSearchParams(url.hash.slice(1)) };
  }

  return {
    config,
    mock,
    service,
    authServer,
    logs,
    env,
    keyFile,
    authFetch,
    postJson,
    startOAuth,
    callback,
    exchange,
    makeChallenge,
    refresh,
    revoke,
    parseFragment,
    async close() {
      service.stop();
      await authServer.close();
      await mock.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function completeLogin(ctx, clientKey, { code = "allowed-code", returnUrl } = {}) {
  const start = await ctx.startOAuth({ playerPublicKey: clientKey.publicKeyRaw, returnUrl });
  if (start.res.status !== 302) throw new Error(`start failed: ${start.res.status}`);
  const cb = await ctx.callback({ state: start.state, cookie: start.cookie, code });
  if (cb.res.status !== 302) throw new Error(`callback failed: ${cb.res.status}`);
  const { fragment } = ctx.parseFragment(cb.location);
  const ticket = fragment.get("rivet_auth");
  if (!ticket) throw new Error(`no ticket: ${cb.location}`);
  const exchanged = await ctx.exchange(ticket, clientKey);
  if (exchanged.res.status !== 200) throw new Error(`exchange failed: ${exchanged.res.status}`);
  return { start, cb, ticket, ...exchanged };
}
