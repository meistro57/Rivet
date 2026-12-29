// filename: server/src/app.js
// HTTP request handler for the Rivet Discord authentication service.

import { cloudflareVisitor } from "./proxy.js";
import {
  OAUTH_COOKIE_NAME,
  agentExchangeMessage,
  exchangeMessage,
  hiveCatalogMessage,
  hiveVenueMessage,
  presenceDisconnectMessage,
  presenceHeartbeatMessage,
  presenceListMessage,
  refreshMessage,
  revokeMessage,
  worldMessage,
  worksSubmitMessage,
} from "./contract.js";
import { AgentRegistry } from "./agents.js";
import {
  isEd25519Signature,
  isRawEd25519PublicKey,
  issueCredential,
  residentIdFor,
  verifyCredential,
  verifyEd25519,
} from "./crypto.js";
import { DiscordClient } from "./discord.js";
import { DiscordBot } from "./bot.js";
import { AuthError } from "./errors.js";
import { HiveLibraryService } from "./hive.js";
import { HiveVenueService } from "./hive-venues.js";
import { HIVE_VENUE_CONTRACT_VERSION } from "../../js/hive-venues-core.js";
import { PresenceRegistry } from "./presence.js";
import { RateLimiter } from "./rate-limit.js";
import { MemoryStore } from "./store.js";
import {
  b64urlEncode,
  parseCookies,
  randomToken,
  sanitizeDisplayName,
  sha256,
  sha256B64url,
} from "./util.js";
import { WORKS_LIMITS, WorksService, worksSubmissionDigest } from "./works.js";
import { worldDigest } from "./world-format.js";
import { WorldService } from "./world-service.js";
import { WorldStore } from "./world-store.js";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

const REDIRECT_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const API_ROUTES = new Set([
  "/auth/exchange",
  "/auth/challenge",
  "/auth/refresh",
  "/auth/revoke",
  "/agent/exchange",
  "/agent/revoke",
  "/presence/heartbeat",
  "/presence/disconnect",
  "/presence/list",
  "/hive/catalog",
  "/hive/venue",
  "/works/issues",
  "/world/state",
  "/world/profile",
  "/world/profile/delete",
  "/world/journal",
  "/world/journal/delete",
  "/world/construction/place",
  "/world/construction/remove",
  "/world/construction/undo",
  "/world/scenario/interact",
  "/world/mine/act",
  "/world/pit/act",
  "/world/public-works/act",
]);
const PRESENCE_PROOF_WINDOW_MS = 120_000;

export function createLogger() {
  return {
    info: (line) => console.log(`[rivet-auth] ${line}`),
    warn: (line) => console.warn(`[rivet-auth] ${line}`),
    error: (line) => console.error(`[rivet-auth] ${line}`),
  };
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireString(value, code, { max = 512, pattern } = {}) {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    throw new AuthError(code, 400);
  }
  if (pattern && !pattern.test(value)) throw new AuthError(code, 400);
  return value;
}

function callbackErrorCode(error) {
  if (!(error instanceof AuthError)) return "server_error";
  if (error.code === "guild_required") return "guild_required";
  if (error.code === "role_required") return "role_required";
  if (error.code === "membership_pending") return "membership_pending";
  if (error.code === "oauth_failed" || error.code === "invalid_session") return "oauth_failed";
  if (error.code === "reauth_required") return "oauth_failed";
  if (error.code === "auth_unavailable") return "auth_unavailable";
  return "server_error";
}

export function createAuthService(config, deps = {}) {
  const clock = deps.clock ?? Date.now;
  const logger = deps.logger ?? createLogger();
  const store = new MemoryStore({ clock });
  const limiter = new RateLimiter({
    max: config.rateLimit.max,
    windowMs: config.rateLimit.windowMs,
    clock,
  });
  const discord =
    deps.discord ??
    new DiscordClient({
      clientId: config.discord.clientId,
      clientSecret: config.discord.clientSecret,
      guildId: config.discord.guildId,
      roleId: config.discord.roleId,
      authorizeUrl: config.discord.authorizeUrl,
      tokenUrl: config.discord.tokenUrl,
      apiBaseUrl: config.discord.apiBaseUrl,
      redirectUri: config.discord.redirectUri,
      timeoutMs: config.discordTimeoutMs,
      fetchImpl: deps.fetch,
      clock,
    });
  const agents =
    deps.agents ??
    (config.agents?.enabled
      ? new AgentRegistry({ filePath: config.agents.filePath, clock })
      : null);
  const presence =
    deps.presence ??
    new PresenceRegistry({
      ttlMs: (config.presenceTtlSeconds ?? 45) * 1000,
      clock,
      allowAgents: agents !== null,
    });
  const bot =
    deps.bot ??
    new DiscordBot({
      config,
      presence,
      logger,
      clock,
      fetchImpl: deps.fetch,
      rest: deps.discordRest,
    });
  const hive =
    deps.hive ??
    new HiveLibraryService({
      enabled: config.hive?.enabled === true,
      catalogUrl: config.hive?.catalogUrl ?? null,
      mediaOrigins: config.hive?.mediaOrigins ?? new Set(),
      apiToken: config.hive?.apiToken ?? null,
      timeoutMs: config.hive?.timeoutMs ?? 5000,
      cacheTtlMs: config.hive?.cacheTtlMs ?? 60_000,
      fetchImpl: deps.fetch,
      clock,
      logger,
    });
  const hiveVenues =
    deps.hiveVenues ??
    new HiveVenueService({
      enabled: config.hiveVenues?.enabled === true,
      provider: config.hiveVenues?.provider ?? "mock",
      chatUrl: config.hiveVenues?.chatUrl ?? null,
      apiToken: config.hiveVenues?.apiToken ?? null,
      approved: config.hiveVenues?.chatApproved === true,
      permissions: config.hiveVenues?.chatPermissions ?? [],
      timeoutMs: config.hiveVenues?.timeoutMs ?? 5000,
      maxReplyBytes: config.hiveVenues?.maxReplyBytes ?? 16384,
      maxProviderConcurrency: config.hiveVenues?.maxProviderConcurrency ?? 4,
      sessionTtlMs: config.hiveVenues?.sessionTtlMs ?? 15 * 60 * 1000,
      maxMessagesPerSession: config.hiveVenues?.maxMessagesPerSession ?? 40,
      ratePerMinute: config.hiveVenues?.ratePerMinute ?? 20,
      maxSessionsPerResident: config.hiveVenues?.maxSessionsPerResident ?? 3,
      agents,
      fetchImpl: deps.fetch,
      clock,
      logger,
    });
  const works =
    deps.works ??
    new WorksService({
      enabled: config.works?.enabled === true,
      repository: config.works?.repository,
      token: config.works?.token ?? null,
      apiBaseUrl: config.works?.apiBaseUrl,
      timeoutMs: config.works?.timeoutMs ?? 5000,
      rateLimitPerResident: config.works?.rateLimitPerResident,
      rateLimitGlobal: config.works?.rateLimitGlobal,
      rateWindowMs: config.works?.rateWindowMs,
      idempotencyTtlMs: config.works?.idempotencyTtlMs,
      duplicateWindowMs: config.works?.duplicateWindowMs,
      fetchImpl: deps.fetch,
      clock,
      logger,
    });

  const worldStore =
    deps.worldStore ??
    (config.world?.enabled
      ? new WorldStore({
          filePath: config.world.filePath,
          townId: config.audience,
          deploymentProfile: config.deploymentProfile,
          clock,
          logger,
        })
      : null);
  const world =
    deps.worldService ??
    new WorldService({
      config,
      store: worldStore,
      clock,
      logger,
      presence,
    });

  const cleanupTimer = setInterval(() => {
    store.cleanup();
    limiter.cleanup();
    presence.cleanup();
    hiveVenues.cleanup();
    works.cleanup();
    if (config.world?.enabled) world.prune?.();
  }, 30_000);
  cleanupTimer.unref?.();

  function sendJson(res, status, body) {
    res.statusCode = status;
    for (const [name, value] of Object.entries(JSON_HEADERS)) res.setHeader(name, value);
    res.end(JSON.stringify(body));
  }

  function sendRedirect(res, location, cookies = []) {
    res.statusCode = 302;
    for (const [name, value] of Object.entries(REDIRECT_HEADERS)) res.setHeader(name, value);
    res.setHeader("location", location);
    if (cookies.length) res.setHeader("set-cookie", cookies);
    res.end();
  }

  function clientIp(req) {
    if (config.trustProxy === "cloudflare") {
      // Anyone can send this header, so it only counts from cloudflared itself,
      // which connects over loopback. Everyone else is their own socket address.
      return cloudflareVisitor(req.socket.remoteAddress, req.headers["cf-connecting-ip"]) ?? req.socket.remoteAddress ?? "unknown";
    } else if (config.trustProxy) {
      const forwarded = req.headers["x-forwarded-for"];
      if (typeof forwarded === "string" && forwarded.trim()) {
        return forwarded.split(",")[0].trim().slice(0, 128);
      }
    }
    return req.socket.remoteAddress ?? "unknown";
  }

  function enforceRateLimit(req, route) {
    const result = limiter.check(`${route}|${clientIp(req)}`);
    if (!result.allowed) {
      const error = new AuthError("rate_limited", 429);
      error.retryAfter = result.retryAfterSeconds;
      throw error;
    }
  }

  async function readJson(req) {
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    if (!contentType.startsWith("application/json")) {
      throw new AuthError("unsupported_media_type", 415);
    }
    if (Number(req.headers["content-length"] ?? 0) > config.maxBodyBytes) {
      throw new AuthError("payload_too_large", 413);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > config.maxBodyBytes) {
        req.resume();
        throw new AuthError("payload_too_large", 413);
      }
      chunks.push(chunk);
    }
    let parsed;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new AuthError("invalid_json", 400);
    }
    if (!isObject(parsed)) throw new AuthError("invalid_json", 400);
    return parsed;
  }

  async function readRawBody(req) {
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    if (!contentType.startsWith("application/json")) {
      throw new AuthError("unsupported_media_type", 415);
    }
    if (Number(req.headers["content-length"] ?? 0) > config.maxBodyBytes) {
      throw new AuthError("payload_too_large", 413);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > config.maxBodyBytes) {
        req.resume();
        throw new AuthError("payload_too_large", 413);
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  function apiCors(req, res) {
    const origin = req.headers.origin;
    if (origin !== undefined && !config.allowedOrigins.has(origin)) return false;
    if (origin) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("access-control-max-age", "300");
      res.setHeader("vary", "Origin");
    }
    return true;
  }

  function publicCors(res) {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "GET, OPTIONS");
  }

  function bindingCookie(binding) {
    return [
      `${OAUTH_COOKIE_NAME}=${binding}`,
      "Path=/auth/discord",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${config.stateTtlSeconds}`,
      config.secureCookies ? "Secure" : null,
    ]
      .filter(Boolean)
      .join("; ");
  }

  function clearBindingCookie() {
    return [
      `${OAUTH_COOKIE_NAME}=`,
      "Path=/auth/discord",
      "HttpOnly",
      "SameSite=Lax",
      "Max-Age=0",
      config.secureCookies ? "Secure" : null,
    ]
      .filter(Boolean)
      .join("; ");
  }

  function redirectError(res, returnUrl, code) {
    sendRedirect(res, `${returnUrl}#rivet_auth_error=${encodeURIComponent(code)}`, [
      clearBindingCookie(),
    ]);
  }

  function issueForSession(session) {
    return issueCredential({
      signingKey: config.signingKey,
      signingKeyId: config.signingKeyId,
      issuer: config.issuer,
      audience: config.audience,
      subject: session.residentId,
      displayName: session.displayName,
      playerPublicKey: session.playerPublicKey,
      ttlSeconds: config.credentialTtlSeconds,
      now: clock(),
      kind: session.kind === "agent" ? "agent" : "human",
      agentId: session.agentId ?? null,
      capabilities: session.kind === "agent" ? [...(session.capabilities ?? [])] : [],
    });
  }

  function sessionResponse(session, issued, refreshToken) {
    const response = {
      credential: issued.credential,
      credentialId: issued.credentialId,
      credentialExpiresAt: issued.expiresAt,
      refreshToken,
      sessionExpiresAt: new Date(session.expiresAt).toISOString(),
      resident: { id: session.residentId, displayName: session.displayName },
      matchmaking: {
        appId: config.matchmaking.appId,
        roomId: config.matchmaking.roomId,
        password: config.matchmaking.password,
      },
      issuer: config.issuer,
      audience: config.audience,
    };
    if (session.kind === "agent") {
      response.kind = "agent";
      response.agent = {
        id: session.agentId,
        displayName: session.displayName,
        capabilities: [...(session.capabilities ?? [])],
      };
    }
    return response;
  }

  async function verifyMembership({ discordTokens: initialTokens, discordUserId, revoke }) {
    const now = clock();
    let discordTokens = { ...(initialTokens ?? {}) };
    if (!discordTokens.accessToken || discordTokens.accessTokenExpiresAt <= now + 30_000) {
      if (!discordTokens.refreshToken) {
        revoke();
        throw new AuthError("reauth_required", 401);
      }
      try {
        const refreshed = await discord.refreshAccessToken({
          refreshToken: discordTokens.refreshToken,
        });
        discordTokens = {
          ...discordTokens,
          accessToken: refreshed.accessToken,
          accessTokenExpiresAt: refreshed.accessTokenExpiresAt,
          refreshToken: refreshed.refreshToken ?? discordTokens.refreshToken,
        };
      } catch (error) {
        if (error instanceof AuthError && error.code === "reauth_required") revoke();
        throw error;
      }
    }

    let member;
    try {
      member = await discord.fetchMember(discordTokens.accessToken);
    } catch (error) {
      if (
        error instanceof AuthError &&
        ["role_required", "guild_required", "oauth_failed"].includes(error.code)
      ) {
        revoke();
        if (error.code === "oauth_failed") throw new AuthError("reauth_required", 401);
      }
      throw error;
    }

    if (member.user?.id && member.user.id !== discordUserId) {
      revoke();
      throw new AuthError("invalid_session", 401);
    }
    if (discord.isPending(member)) {
      revoke();
      throw new AuthError("membership_pending", 403);
    }
    if (!discord.hasRole(member)) {
      revoke();
      throw new AuthError("role_required", 403);
    }
    return discordTokens;
  }

  async function revalidateSession(session, refreshToken) {
    return verifyMembership({
      discordTokens: session.discord,
      discordUserId: session.discordUserId,
      revoke: () => store.revokeSession(refreshToken, session.playerPublicKey),
    });
  }

  async function handleStart(req, res, url) {
    enforceRateLimit(req, "start");
    const playerPublicKey = url.searchParams.get("player_pub");
    if (!isRawEd25519PublicKey(playerPublicKey)) {
      throw new AuthError("invalid_player_key", 400);
    }
    const requestedReturn = url.searchParams.get("return");
    const returnUrl =
      requestedReturn === null || requestedReturn === ""
        ? config.allowedReturnUrls[0]
        : requestedReturn;
    if (!config.allowedReturnUrlSet.has(returnUrl)) {
      throw new AuthError("invalid_return_url", 400);
    }

    const state = randomToken(32);
    const binding = randomToken(32);
    const codeVerifier = randomToken(32);
    const codeChallenge = b64urlEncode(sha256(codeVerifier));
    const now = clock();

    store.putOAuthState({
      stateHash: sha256B64url(state),
      bindingHash: sha256B64url(binding),
      playerPublicKey,
      returnUrl,
      redirectUri: config.discord.redirectUri,
      codeVerifier,
      expiresAt: now + config.stateTtlSeconds * 1000,
    });

    const authorizeUrl = discord.authorizationUrl({ state, codeChallenge });
    sendRedirect(res, authorizeUrl, [bindingCookie(binding)]);
  }

  async function handleCallback(req, res, url) {
    enforceRateLimit(req, "callback");
    const state = url.searchParams.get("state");
    if (!state || state.length > 256) throw new AuthError("invalid_state", 400);
    const cookies = parseCookies(req.headers.cookie);
    const binding = cookies.get(OAUTH_COOKIE_NAME) ?? "";
    const record = store.consumeOAuthState(state, binding);
    if (!record) throw new AuthError("invalid_state", 400);

    const oauthError = url.searchParams.get("error");
    if (oauthError) {
      redirectError(res, record.returnUrl, oauthError === "access_denied" ? "discord_denied" : "oauth_failed");
      return;
    }
    const code = url.searchParams.get("code");
    if (!code || code.length > 512) {
      redirectError(res, record.returnUrl, "invalid_request");
      return;
    }

    try {
      const tokens = await discord.exchangeCode({
        code,
        redirectUri: record.redirectUri,
        codeVerifier: record.codeVerifier,
      });
      const user = await discord.fetchMe(tokens.accessToken);
      const verifiedTokens = await verifyMembership({
        discordTokens: tokens,
        discordUserId: user.id,
        revoke: () => {},
      });

      const displayName = sanitizeDisplayName(user.global_name || user.username || "");
      const residentId = residentIdFor({
        audience: config.audience,
        guildId: config.discord.guildId,
        discordUserId: user.id,
      });
      const ticket = randomToken(32);
      store.putTicket({
        ticketHash: sha256B64url(ticket),
        playerPublicKey: record.playerPublicKey,
        residentId,
        discordUserId: user.id,
        displayName,
        discordTokens: verifiedTokens,
        expiresAt: clock() + config.ticketTtlSeconds * 1000,
      });
      sendRedirect(res, `${record.returnUrl}#rivet_auth=${encodeURIComponent(ticket)}`, [
        clearBindingCookie(),
      ]);
    } catch (error) {
      const codeName = callbackErrorCode(error);
      logger.warn(`callback_rejected:${codeName}`);
      redirectError(res, record.returnUrl, codeName);
    }
  }

  async function handleExchange(req, res) {
    enforceRateLimit(req, "exchange");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    const ticket = requireString(body.ticket, "invalid_ticket", {
      max: 256,
      pattern: /^[A-Za-z0-9_-]+$/,
    });
    const signature = requireString(body.signature, "invalid_proof", { max: 256 });
    if (!isEd25519Signature(signature)) throw new AuthError("invalid_proof", 401);

    const record = store.consumeTicket(ticket);
    if (!record) throw new AuthError("invalid_ticket", 401);
    const message = exchangeMessage(config.audience, ticket);
    if (!verifyEd25519(record.playerPublicKey, message, signature)) {
      throw new AuthError("invalid_proof", 401);
    }

    const discordTokens = await verifyMembership({
      discordTokens: record.discordTokens,
      discordUserId: record.discordUserId,
      revoke: () => {},
    });

    const now = clock();
    const refreshToken = randomToken(32);
    const session = {
      id: randomToken(16),
      playerPublicKey: record.playerPublicKey,
      residentId: record.residentId,
      discordUserId: record.discordUserId,
      displayName: record.displayName,
      guildId: config.discord.guildId,
      roleId: config.discord.roleId,
      discord: discordTokens,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + config.sessionTtlSeconds * 1000,
      currentCredentialId: null,
    };
    const issued = issueForSession(session);
    session.currentCredentialId = issued.credentialId;
    store.createSession(refreshToken, session);

    sendJson(res, 200, sessionResponse(session, issued, refreshToken));
  }

  async function handleChallenge(req, res) {
    enforceRateLimit(req, "challenge");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    const playerPublicKey = requireString(body.playerPublicKey, "invalid_player_key", {
      max: 128,
      pattern: /^[A-Za-z0-9_-]+$/,
    });
    if (!isRawEd25519PublicKey(playerPublicKey)) throw new AuthError("invalid_player_key", 400);
    const purpose = body.purpose;
    if (purpose !== "refresh" && purpose !== "revoke") {
      throw new AuthError("invalid_purpose", 400);
    }
    const challengeId = randomToken(16);
    const nonce = randomToken(24);
    const expiresAt = clock() + config.challengeTtlSeconds * 1000;
    store.putChallenge({
      challengeId,
      playerPublicKey,
      purpose,
      nonce,
      expiresAt,
    });
    sendJson(res, 200, {
      challengeId,
      nonce,
      purpose,
      expiresAt: new Date(expiresAt).toISOString(),
    });
  }

  async function handleRefresh(req, res) {
    enforceRateLimit(req, "refresh");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    const refreshToken = requireString(body.refreshToken, "invalid_session", {
      max: 256,
      pattern: /^[A-Za-z0-9_-]+$/,
    });
    const challengeId = requireString(body.challengeId, "invalid_challenge", {
      max: 256,
      pattern: /^[A-Za-z0-9_-]+$/,
    });
    const signature = requireString(body.signature, "invalid_proof", { max: 256 });
    if (!isEd25519Signature(signature)) throw new AuthError("invalid_proof", 401);

    const session = store.getSession(refreshToken);
    if (!session) throw new AuthError("invalid_session", 401);
    const challenge = store.consumeChallenge(challengeId);
    if (!challenge || challenge.purpose !== "refresh") {
      throw new AuthError("invalid_challenge", 400);
    }
    if (challenge.playerPublicKey !== session.playerPublicKey) {
      throw new AuthError("invalid_proof", 401);
    }
    const message = refreshMessage(config.audience, challengeId, challenge.nonce, refreshToken);
    if (!verifyEd25519(session.playerPublicKey, message, signature)) {
      throw new AuthError("invalid_proof", 401);
    }

    let discordTokens = session.discord;
    let capabilities = session.capabilities;
    if (session.kind === "agent") {
      if (!agents) {
        store.revokeSession(refreshToken, session.playerPublicKey);
        throw new AuthError("agent_access_disabled", 403);
      }
      try {
        const active = agents.requireActive(session.agentId);
        capabilities = [...active.capabilities];
        session.capabilities = capabilities;
      } catch (error) {
        store.revokeSession(refreshToken, session.playerPublicKey);
        throw error;
      }
    } else {
      discordTokens = await revalidateSession(session, refreshToken);
    }
    const nextRefreshToken = randomToken(32);
    const issued = issueForSession(session);
    const updated = store.rotateSession(refreshToken, nextRefreshToken, {
      discord: discordTokens,
      capabilities,
      updatedAt: clock(),
      currentCredentialId: issued.credentialId,
    });
    if (!updated) throw new AuthError("invalid_session", 401);
    sendJson(res, 200, sessionResponse(updated, issued, nextRefreshToken));
  }

  async function handleRevoke(req, res) {
    enforceRateLimit(req, "revoke");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    const refreshToken = requireString(body.refreshToken, "invalid_session", {
      max: 256,
      pattern: /^[A-Za-z0-9_-]+$/,
    });
    const challengeId = requireString(body.challengeId, "invalid_challenge", {
      max: 256,
      pattern: /^[A-Za-z0-9_-]+$/,
    });
    const signature = requireString(body.signature, "invalid_proof", { max: 256 });
    if (!isEd25519Signature(signature)) throw new AuthError("invalid_proof", 401);
    const challenge = store.consumeChallenge(challengeId);
    if (!challenge || challenge.purpose !== "revoke") {
      throw new AuthError("invalid_challenge", 400);
    }
    const message = revokeMessage(config.audience, challengeId, challenge.nonce, refreshToken);
    if (!verifyEd25519(challenge.playerPublicKey, message, signature)) {
      throw new AuthError("invalid_proof", 401);
    }
    const session = store.getSession(refreshToken);
    if (session) {
      if (session.playerPublicKey !== challenge.playerPublicKey) {
        throw new AuthError("invalid_proof", 401);
      }
      store.revokeSession(refreshToken, challenge.playerPublicKey);
    }
    sendJson(res, 200, { ok: true });
  }

  function requireAgentAccess(payload) {
    if (payload.kind !== "agent") return null;
    if (!agents) throw new AuthError("agent_access_disabled", 403);
    return agents.requireActive(payload.agentId);
  }

  async function handleAgentExchange(req, res) {
    enforceRateLimit(req, "agent-exchange");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    if (!agents) throw new AuthError("agent_access_disabled", 403);
    const body = await readJson(req);
    const agentId = requireString(body.agentId, "invalid_agent_id", {
      max: 64,
      pattern: /^[a-z][a-z0-9._-]{1,31}$/,
    });
    const agentSecret = requireString(body.agentSecret, "invalid_agent_credentials", {
      max: 256,
      pattern: /^[A-Za-z0-9_-]{20,256}$/,
    });
    const playerPublicKey = requireString(body.playerPublicKey, "invalid_player_key", {
      max: 128,
      pattern: /^[A-Za-z0-9_-]+$/,
    });
    if (!isRawEd25519PublicKey(playerPublicKey)) throw new AuthError("invalid_player_key", 400);
    if (!Number.isSafeInteger(body.issuedAt) || body.issuedAt <= 0) {
      throw new AuthError("invalid_proof", 401);
    }
    const signature = requireString(body.signature, "invalid_proof", { max: 256 });
    if (!isEd25519Signature(signature)) throw new AuthError("invalid_proof", 401);
    const now = clock();
    if (Math.abs(now - body.issuedAt) > PRESENCE_PROOF_WINDOW_MS) {
      throw new AuthError("invalid_proof", 401);
    }
    const agent = agents.verify(agentId, agentSecret);
    if (!agent) throw new AuthError("invalid_agent_credentials", 401);
    if (agent.revoked) throw new AuthError("agent_revoked", 403);
    if (agent.paused) throw new AuthError("agent_paused", 403);
    const message = agentExchangeMessage(
      config.audience,
      agentId,
      playerPublicKey,
      body.issuedAt,
    );
    if (!verifyEd25519(playerPublicKey, message, signature)) {
      throw new AuthError("invalid_proof", 401);
    }
    const refreshToken = randomToken(32);
    const session = {
      id: randomToken(16),
      kind: "agent",
      agentId,
      capabilities: [...agent.capabilities],
      playerPublicKey,
      residentId: `agent:${agentId}`,
      discordUserId: null,
      displayName: agent.displayName,
      guildId: null,
      roleId: null,
      discord: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + config.sessionTtlSeconds * 1000,
      currentCredentialId: null,
    };
    const issued = issueForSession(session);
    session.currentCredentialId = issued.credentialId;
    // A new agent connection replaces older sessions for the same identity.
    store.revokeSessionsForAgent(agentId);
    store.createSession(refreshToken, session);
    sendJson(res, 200, sessionResponse(session, issued, refreshToken));
  }

  async function handleAgentRevoke(req, res) {
    enforceRateLimit(req, "agent-revoke");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    if (!agents) throw new AuthError("agent_access_disabled", 403);
    const body = await readJson(req);
    const agentId = requireString(body.agentId, "invalid_agent_id", {
      max: 64,
      pattern: /^[a-z][a-z0-9._-]{1,31}$/,
    });
    const agentSecret = requireString(body.agentSecret, "invalid_agent_credentials", {
      max: 256,
      pattern: /^[A-Za-z0-9_-]{20,256}$/,
    });
    const agent = agents.verify(agentId, agentSecret);
    if (!agent) throw new AuthError("invalid_agent_credentials", 401);
    agents.revoke(agentId);
    store.revokeSessionsForAgent(agentId);
    sendJson(res, 200, { ok: true, revoked: true, agentId });
  }

  function verifyPresenceAuth(body, purpose) {
    const credential = requireString(body.credential, "invalid_credential", { max: 4096 });
    const needsPresenceId = purpose !== "list";
    const presenceId = needsPresenceId
      ? requireString(body.presenceId, "invalid_presence_id", {
          max: 128,
          pattern: /^[A-Za-z0-9_-]{8,128}$/,
        })
      : null;
    const issuedAt = body.issuedAt;
    if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0) {
      throw new AuthError("invalid_proof", 401);
    }
    const signature = requireString(body.signature, "invalid_proof", { max: 256 });
    if (!isEd25519Signature(signature)) throw new AuthError("invalid_proof", 401);
    const now = clock();
    if (Math.abs(now - issuedAt) > PRESENCE_PROOF_WINDOW_MS) {
      throw new AuthError("invalid_proof", 401);
    }
    let payload;
    try {
      payload = verifyCredential(credential, {
        issuer: config.issuer,
        audience: config.audience,
        publicKeys: config.verificationKeys,
        now,
        maxTtlSeconds: 300,
      });
    } catch (error) {
      if (error instanceof AuthError) throw error;
      throw new AuthError("invalid_credential", 401);
    }
    let message;
    if (purpose === "heartbeat") {
      message = presenceHeartbeatMessage(config.audience, payload.jti, presenceId, issuedAt);
    } else if (purpose === "disconnect") {
      message = presenceDisconnectMessage(config.audience, payload.jti, presenceId, issuedAt);
    } else {
      message = presenceListMessage(config.audience, payload.jti, issuedAt);
    }
    if (!verifyEd25519(payload.pub, message, signature)) {
      throw new AuthError("invalid_proof", 401);
    }
    requireAgentAccess(payload);
    // Heartbeats and detailed reads must belong to the active current session:
    // rotated-out or revoked credentials cannot re-register or inspect presence.
    // Disconnect stays cleanup-only with an unexpired credential so a tab can
    // still remove its own presence after a renewal or sign-out race.
    if (
      (purpose === "heartbeat" || purpose === "list") &&
      !store.hasActiveCredential({
        credentialId: payload.jti,
        residentId: payload.sub,
        playerPublicKey: payload.pub,
      })
    ) {
      throw new AuthError("invalid_session", 401);
    }
    return { payload, presenceId, issuedAt, now };
  }

  function verifyIntegrationProof(body, messageFor) {
    const credential = requireString(body.credential, "invalid_credential", { max: 4096 });
    const issuedAt = body.issuedAt;
    if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0) {
      throw new AuthError("invalid_proof", 401);
    }
    const signature = requireString(body.signature, "invalid_proof", { max: 256 });
    if (!isEd25519Signature(signature)) throw new AuthError("invalid_proof", 401);
    const now = clock();
    if (Math.abs(now - issuedAt) > PRESENCE_PROOF_WINDOW_MS) {
      throw new AuthError("invalid_proof", 401);
    }
    let payload;
    try {
      payload = verifyCredential(credential, {
        issuer: config.issuer,
        audience: config.audience,
        publicKeys: config.verificationKeys,
        now,
        maxTtlSeconds: 300,
      });
    } catch (error) {
      if (error instanceof AuthError) throw error;
      throw new AuthError("invalid_credential", 401);
    }
    if (payload.kind === "agent") {
      throw new AuthError("agent_scope_denied", 403);
    }
    const message = messageFor(payload);
    if (!verifyEd25519(payload.pub, message, signature)) {
      throw new AuthError("invalid_proof", 401);
    }
    if (
      !store.hasActiveCredential({
        credentialId: payload.jti,
        residentId: payload.sub,
        playerPublicKey: payload.pub,
      })
    ) {
      throw new AuthError("invalid_session", 401);
    }
    return payload;
  }

  function verifyWorldRequest(body, expectedAction) {
    if (body.action !== expectedAction) throw new AuthError("invalid_action", 400);
    if (body.payload !== undefined && !isObject(body.payload)) {
      throw new AuthError("invalid_payload", 400);
    }
    const payloadObject = body.payload ?? {};
    const digest = worldDigest(payloadObject);
    const credentialPayload = verifyIntegrationProof(body, (credentialPayload) =>
      worldMessage(
        config.audience,
        credentialPayload.jti,
        body.issuedAt,
        expectedAction,
        digest,
      ),
    );
    return { credentialPayload, payload: payloadObject };
  }

  async function handleWorld(req, res, action, fn) {
    enforceRateLimit(req, `world-${action}`);
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    const { credentialPayload, payload } = verifyWorldRequest(body, action);
    const result = fn(credentialPayload, payload);
    sendJson(res, 200, result);
  }

  async function handleHiveCatalog(req, res) {
    enforceRateLimit(req, "hive-catalog");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    verifyIntegrationProof(body, (payload) =>
      hiveCatalogMessage(config.audience, payload.jti, body.issuedAt),
    );
    const query = typeof body.query === "string" ? body.query : "";
    const page = Number.isInteger(body.page) ? body.page : 1;
    const pageSize = Number.isInteger(body.pageSize) ? body.pageSize : 12;
    const sort = body.sort === "title" ? "title" : "newest";
    const result = await hive.list({
      query,
      page,
      pageSize,
      sort,
      force: body.force === true,
    });
    sendJson(res, 200, result);
  }

  async function handleHiveVenue(req, res) {
    enforceRateLimit(req, "hive-venue");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    if (body.contract !== HIVE_VENUE_CONTRACT_VERSION) throw new AuthError("invalid_contract", 400);
    const action = requireString(body.action, "invalid_action", { max: 32 });
    const venueId = requireString(body.venueId, "unknown_venue", { max: 128 });
    const sessionId = body.sessionId === undefined || body.sessionId === "" ? "" : requireString(body.sessionId, "invalid_payload", { max: 64 });
    if (body.payload !== undefined && !isObject(body.payload)) {
      throw new AuthError("invalid_payload", 400);
    }
    const payload = body.payload ?? {};
    const digest = worldDigest(payload);
    const credentialPayload = verifyIntegrationProof(body, (credential) =>
      hiveVenueMessage(
        config.audience,
        credential.jti,
        body.issuedAt,
        action,
        venueId,
        sessionId,
        digest,
      ),
    );
    const result = await hiveVenues.handle({
      action,
      venueId,
      sessionId,
      payload,
      residentId: credentialPayload.sub,
      credentialId: credentialPayload.jti,
      issuedAt: body.issuedAt,
      authorize: () => {
        if (typeof credentialPayload.exp === "number" && credentialPayload.exp * 1000 <= clock()) {
          return false;
        }
        return store.hasActiveCredential({
          credentialId: credentialPayload.jti,
          residentId: credentialPayload.sub,
          playerPublicKey: credentialPayload.pub,
        });
      },
    });
    sendJson(res, 200, result);
  }

  async function handleWorksList(req, res, url) {
    enforceRateLimit(req, "works-list");
    const query = url.searchParams.get("query") ?? "";
    if (query.length > WORKS_LIMITS.query) throw new AuthError("invalid_query", 400);
    const limitParam = url.searchParams.get("limit");
    const limit = limitParam === null ? 10 : Number(limitParam);
    if (!Number.isInteger(limit) || limit < 1 || limit > WORKS_LIMITS.issues) {
      throw new AuthError("invalid_limit", 400);
    }
    const result = await works.listIssues({ query, limit });
    sendJson(res, 200, result);
  }

  async function handleWorksSubmit(req, res) {
    enforceRateLimit(req, "works-submit");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    const idempotencyKey = requireString(body.idempotencyKey, "invalid_idempotency_key", {
      max: 64,
      pattern: /^[A-Za-z0-9_-]{16,64}$/,
    });
    const submissionDigest = requireString(body.submissionDigest, "invalid_submission", {
      max: 64,
      pattern: /^[A-Za-z0-9_-]{43}$/,
    });
    const payload = verifyIntegrationProof(body, (credentialPayload) =>
      worksSubmitMessage(
        config.audience,
        credentialPayload.jti,
        body.issuedAt,
        idempotencyKey,
        submissionDigest,
      ),
    );
    if (!body.submission || typeof body.submission !== "object" || Array.isArray(body.submission)) {
      throw new AuthError("invalid_submission", 400);
    }
    if (worksSubmissionDigest(body.submission) !== submissionDigest) {
      throw new AuthError("invalid_proof", 401);
    }
    const result = await works.submit({
      residentId: payload.sub,
      residentName: payload.name,
      submission: body.submission,
      idempotencyKey,
    });
    sendJson(res, 200, result);
  }

  async function handlePresenceHeartbeat(req, res) {
    enforceRateLimit(req, "presence-heartbeat");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    const { payload, presenceId, issuedAt } = verifyPresenceAuth(body, "heartbeat");
    const agent = payload.kind === "agent" ? agents?.requireActive(payload.agentId) : null;
    const record = presence.heartbeat({
      residentId: payload.sub,
      displayName: payload.name,
      credentialId: payload.jti,
      credentialExpiresAt: payload.exp * 1000,
      presenceId,
      issuedAt,
      kind: agent ? "agent" : "human",
      source: agent ? "hive" : "browser",
      capabilities: agent?.capabilities ?? [],
      label: agent ? "AI resident" : "",
    });
    sendJson(res, 200, {
      ok: true,
      resident: { id: payload.sub, displayName: payload.name },
      expiresAt: record.connection.expiresAt,
      ttlSeconds: config.presenceTtlSeconds,
    });
  }

  async function handlePresenceDisconnect(req, res) {
    enforceRateLimit(req, "presence-disconnect");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    const { payload, presenceId, issuedAt } = verifyPresenceAuth(body, "disconnect");
    const disconnected = presence.disconnect({
      residentId: payload.sub,
      presenceId,
      issuedAt,
    });
    sendJson(res, 200, { ok: true, disconnected });
  }

  async function handlePresenceList(req, res) {
    enforceRateLimit(req, "presence-list");
    if (req.method !== "POST") throw new AuthError("method_not_allowed", 405);
    const body = await readJson(req);
    const { payload } = verifyPresenceAuth(body, "list");
    if (payload.kind === "agent") throw new AuthError("agent_scope_denied", 403);
    const summary = presence.summary();
    sendJson(res, 200, {
      ok: true,
      count: summary.count,
      connections: summary.connections,
      ttlSeconds: config.presenceTtlSeconds,
      residents: summary.residents,
    });
  }

  async function handleDiscordInteraction(req, res) {
    if (!config.bot?.publicKey) throw new AuthError("bot_not_configured", 503);
    const body = await readRawBody(req);
    const signature = req.headers["x-signature-ed25519"];
    const timestamp = req.headers["x-signature-timestamp"];
    if (typeof signature !== "string" || typeof timestamp !== "string") {
      throw new AuthError("invalid_signature", 401);
    }
    const response = await bot.verifyAndHandleRequest({
      signature,
      timestamp,
      body,
      now: clock(),
    });
    sendJson(res, 200, response);
  }

  async function handler(req, res) {
    const url = new URL(req.url ?? "/", "http://rivet.internal");
    const path = url.pathname;
    res.on("finish", () => logger.info(`${req.method} ${path.slice(0, 80)} ${res.statusCode}`));

    try {
      if (path === "/health" && req.method === "GET") {
        publicCors(res);
        sendJson(res, 200, { ok: true, service: "rivet-auth", time: new Date(clock()).toISOString() });
        return;
      }
      if (path === "/ready" && req.method === "GET") {
        publicCors(res);
        sendJson(res, 200, {
          ok: true,
          ready: true,
          profile: config.deploymentProfile,
          issuer: config.issuer,
          audience: config.audience,
        });
        return;
      }
      if (path === "/auth/keys" && req.method === "GET") {
        publicCors(res);
        sendJson(res, 200, {
          issuer: config.issuer,
          audience: config.audience,
          keys: [...config.verificationKeys.entries()].map(([kid, publicKey]) => ({
            kid,
            alg: "Ed25519",
            publicKey,
          })),
        });
        return;
      }
      if (path === "/presence" && req.method === "GET") {
        publicCors(res);
        const summary = presence.summary();
        sendJson(res, 200, {
          ok: true,
          count: summary.count,
          ttlSeconds: config.presenceTtlSeconds,
        });
        return;
      }
      if (
        (path === "/health" || path === "/ready" || path === "/auth/keys" || path === "/presence") &&
        req.method === "OPTIONS"
      ) {
        publicCors(res);
        res.statusCode = 204;
        res.end();
        return;
      }
      if (path === "/discord/interactions" && req.method === "POST") {
        await handleDiscordInteraction(req, res);
        return;
      }
      if (path === "/works/issues" && req.method === "GET") {
        if (!apiCors(req, res)) {
          sendJson(res, 403, { error: "origin_not_allowed" });
          return;
        }
        await handleWorksList(req, res, url);
        return;
      }
      if (path === "/auth/discord/start" && req.method === "GET") {
        await handleStart(req, res, url);
        return;
      }
      if (path === "/auth/discord/callback" && req.method === "GET") {
        await handleCallback(req, res, url);
        return;
      }
      if (API_ROUTES.has(path)) {
        if (!apiCors(req, res)) {
          sendJson(res, 403, { error: "origin_not_allowed" });
          return;
        }
        if (req.method === "OPTIONS") {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (path === "/auth/exchange") await handleExchange(req, res);
        else if (path === "/auth/challenge") await handleChallenge(req, res);
        else if (path === "/auth/refresh") await handleRefresh(req, res);
        else if (path === "/auth/revoke") await handleRevoke(req, res);
        else if (path === "/agent/exchange") await handleAgentExchange(req, res);
        else if (path === "/agent/revoke") await handleAgentRevoke(req, res);
        else if (path === "/presence/heartbeat") await handlePresenceHeartbeat(req, res);
        else if (path === "/presence/disconnect") await handlePresenceDisconnect(req, res);
        else if (path === "/presence/list") await handlePresenceList(req, res);
        else if (path === "/hive/catalog") await handleHiveCatalog(req, res);
        else if (path === "/hive/venue") await handleHiveVenue(req, res);
        else if (path === "/works/issues") await handleWorksSubmit(req, res);
        else if (path === "/world/state") {
          await handleWorld(req, res, "state", (credential) => world.publicState(credential.sub));
        } else if (path === "/world/profile") {
          await handleWorld(req, res, "profile-update", (credential, payload) =>
            world.updateProfile(credential.sub, credential.name, payload),
          );
        } else if (path === "/world/profile/delete") {
          await handleWorld(req, res, "profile-delete", (credential, payload) =>
            world.deleteProfile(credential.sub, payload),
          );
        } else if (path === "/world/journal") {
          await handleWorld(req, res, "journal-add", (credential, payload) =>
            world.addJournal(credential.sub, payload),
          );
        } else if (path === "/world/journal/delete") {
          await handleWorld(req, res, "journal-delete", (credential, payload) =>
            world.deleteJournalEntry(credential.sub, payload),
          );
        } else if (path === "/world/construction/place") {
          await handleWorld(req, res, "construction-place", (credential, payload) =>
            world.placeConstruction(credential.sub, payload),
          );
        } else if (path === "/world/construction/remove") {
          await handleWorld(req, res, "construction-remove", (credential, payload) =>
            world.removeConstruction(credential.sub, payload),
          );
        } else if (path === "/world/construction/undo") {
          await handleWorld(req, res, "construction-undo", (credential, payload) =>
            world.undoConstruction(credential.sub, payload),
          );
        } else if (path === "/world/scenario/interact") {
          await handleWorld(req, res, "scenario-interact", (credential, payload) =>
            world.interactScenario(credential.sub, payload),
          );
        } else if (path === "/world/mine/act") {
          await handleWorld(req, res, "mine-act", (credential, payload) => world.mineAct(credential.sub, payload));
        } else if (path === "/world/pit/act") {
          await handleWorld(req, res, "pit-act", (credential, payload) => world.pitAct(credential.sub, payload));
        } else if (path === "/world/public-works/act") {
          await handleWorld(req, res, "public-works-act", (credential, payload) =>
            world.publicWorksAct(credential.sub, payload, credential.name),
          );
        }
        return;
      }
      sendJson(res, 404, { error: "not_found" });
    } catch (error) {
      if (!(error instanceof AuthError)) {
        logger.error("internal_error");
      }
      const safe = error instanceof AuthError ? error : new AuthError("internal_error", 500);
      if (safe.retryAfter) res.setHeader("retry-after", String(safe.retryAfter));
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, safe.status, { error: safe.code });
    }
  }

  return {
    handler,
    store,
    limiter,
    discord,
    bot,
    presence,
    agents,
    hive,
    hiveVenues,
    works,
    world,
    worldStore,
    config,
    stop() {
      clearInterval(cleanupTimer);
      world.stop?.();
    },
  };
}
