// filename: server/src/config.js
// Environment parsing and fail-closed validation. Error messages name the
// variable, never its value.

import { resolve } from "node:path";
import { ConfigError } from "./errors.js";
import {
  isRawEd25519PublicKey,
  loadSigningKeyFromFile,
} from "./crypto.js";
import { STATIC_WEB_ROOT, isInside } from "./paths.js";
import { publicWorksById } from "../../js/public-works-core.js";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function required(env, name) {
  const value = env[name];
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${name} is required`);
  }
  return value.trim();
}

function integerEnv(env, name, fallback, { min, max }) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d+$/.test(String(raw).trim())) throw new ConfigError(`${name} must be an integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be between ${min} and ${max}`);
  }
  return value;
}

function booleanEnv(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = String(raw).trim().toLowerCase();
  if (["1", "true", "yes"].includes(value)) return true;
  if (["0", "false", "no"].includes(value)) return false;
  throw new ConfigError(`${name} must be true or false`);
}

function parseUrl(value, name, { allowPath = true, allowQuery = true, allowHash = false } = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`${name} must be an absolute URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(`${name} must use http or https`);
  }
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new ConfigError(`${name} must use https outside localhost`);
  }
  if (url.username || url.password) throw new ConfigError(`${name} must not contain credentials`);
  if (!allowPath && url.pathname !== "/" && url.pathname !== "") {
    throw new ConfigError(`${name} must not contain a path`);
  }
  if (!allowQuery && url.search) throw new ConfigError(`${name} must not contain a query`);
  if (!allowHash && url.hash) throw new ConfigError(`${name} must not contain a fragment`);
  return url;
}

function originSet(raw, name) {
  const origins = new Set();
  for (const entry of String(raw ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)) {
    const parsed = parseUrl(entry, `${name} entry`, { allowPath: false, allowQuery: false, allowHash: false });
    origins.add(parsed.origin);
  }
  return origins;
}

function parsePublicWorksRequirements(raw, name) {
  const result = {};
  if (!raw) return result;
  const seen = new Set();
  for (const entry of String(raw).split(",").map((value) => value.trim()).filter(Boolean)) {
    const match = entry.match(/^([a-z][a-z0-9-]+)\/([a-z][a-z0-9-]+)\/([a-z]+):(\d+)$/);
    if (!match) {
      throw new ConfigError(`${name} must be comma-separated project/stage/material:count entries`);
    }
    const [, projectId, stageId, material, countRaw] = match;
    const manifest = publicWorksById(projectId);
    if (!manifest) throw new ConfigError(`${name} contains an unknown project`);
    const stage = manifest.stages.find((item) => item.id === stageId);
    if (!stage) throw new ConfigError(`${name} contains an unknown stage`);
    if (!stage.materials[material]) throw new ConfigError(`${name} contains an unknown material for that stage`);
    const count = Number(countRaw);
    if (!Number.isInteger(count) || count < 1 || count > 10_000) {
      throw new ConfigError(`${name} contains an invalid material count`);
    }
    const key = `${projectId}/${stageId}/${material}`;
    if (seen.has(key)) throw new ConfigError(`${name} contains a duplicate requirement`);
    seen.add(key);
    result[projectId] ??= {};
    result[projectId][stageId] ??= {};
    result[projectId][stageId][material] = count;
  }
  return result;
}

function parsePreviousKeys(raw, activeKid, verificationKeys) {
  if (!raw) return;
  for (const entry of raw.split(",")) {
    const item = entry.trim();
    if (!item) continue;
    const index = item.indexOf(":");
    if (index <= 0) throw new ConfigError("PREVIOUS_VERIFY_KEYS must be kid:publicKey entries");
    const kid = item.slice(0, index).trim();
    const publicKey = item.slice(index + 1).trim();
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(kid) || kid === activeKid) {
      throw new ConfigError("PREVIOUS_VERIFY_KEYS contains an invalid or duplicate key id");
    }
    if (!isRawEd25519PublicKey(publicKey)) {
      throw new ConfigError("PREVIOUS_VERIFY_KEYS contains an invalid Ed25519 public key");
    }
    if (verificationKeys.has(kid)) {
      throw new ConfigError("PREVIOUS_VERIFY_KEYS contains a duplicate key id");
    }
    verificationKeys.set(kid, publicKey);
  }
}

export function loadConfig(env = process.env) {
  const deploymentProfile = (env.DEPLOYMENT_PROFILE || "live").trim().toLowerCase();
  if (!["live", "test", "development"].includes(deploymentProfile)) {
    throw new ConfigError("DEPLOYMENT_PROFILE must be live, test, or development");
  }
  const publicBaseUrl = required(env, "PUBLIC_BASE_URL");
  const publicUrl = parseUrl(publicBaseUrl, "PUBLIC_BASE_URL", {
    allowQuery: false,
    allowHash: false,
  });
  const normalizedBase = `${publicUrl.origin}${publicUrl.pathname.replace(/\/+$/, "")}`;

  const issuer = (env.ISSUER || normalizedBase).trim();
  parseUrl(issuer, "ISSUER", { allowQuery: false, allowHash: false });
  if (issuer.includes("|")) throw new ConfigError("ISSUER must not contain |");

  const audience = required(env, "TOWN_AUDIENCE");
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(audience)) {
    throw new ConfigError("TOWN_AUDIENCE must contain only letters, digits, . _ : -");
  }

  const signingKeyFile = required(env, "SIGNING_KEY_FILE");
  if (isInside(STATIC_WEB_ROOT, resolve(signingKeyFile))) {
    throw new ConfigError("SIGNING_KEY_FILE must be outside the static web root");
  }
  const signingKeyId = required(env, "SIGNING_KEY_ID");
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(signingKeyId)) {
    throw new ConfigError("SIGNING_KEY_ID must contain only letters, digits, . _ -");
  }
  let signingKey;
  try {
    signingKey = loadSigningKeyFromFile(signingKeyFile);
  } catch {
    throw new ConfigError("SIGNING_KEY_FILE could not be loaded as an Ed25519 private key");
  }
  const verificationKeys = new Map([[signingKeyId, signingKey.publicKeyRaw]]);
  parsePreviousKeys(env.PREVIOUS_VERIFY_KEYS, signingKeyId, verificationKeys);

  const allowedReturnUrls = required(env, "ALLOWED_RETURN_URLS")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (allowedReturnUrls.length === 0) {
    throw new ConfigError("ALLOWED_RETURN_URLS must list at least one exact return URL");
  }
  const allowedOrigins = new Set();
  for (const returnUrl of allowedReturnUrls) {
    const parsed = parseUrl(returnUrl, "ALLOWED_RETURN_URLS entry", {
      allowPath: true,
      allowQuery: true,
      allowHash: false,
    });
    allowedOrigins.add(parsed.origin);
  }
  const townUrl = env.TOWN_URL?.trim() || allowedReturnUrls[0];
  parseUrl(townUrl, "TOWN_URL", { allowPath: true, allowQuery: true, allowHash: false });
  if (!allowedReturnUrls.includes(townUrl)) {
    throw new ConfigError("TOWN_URL must exactly match an ALLOWED_RETURN_URLS entry");
  }

  const clientId = required(env, "DISCORD_CLIENT_ID");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(clientId)) {
    throw new ConfigError("DISCORD_CLIENT_ID is invalid");
  }
  const clientSecret = required(env, "DISCORD_CLIENT_SECRET");
  if (clientSecret.length > 512) throw new ConfigError("DISCORD_CLIENT_SECRET is too long");
  const guildId = required(env, "DISCORD_GUILD_ID");
  const roleId = required(env, "DISCORD_ROLE_ID");
  if (!/^\d{1,32}$/.test(guildId)) throw new ConfigError("DISCORD_GUILD_ID must be a numeric id");
  if (!/^\d{1,32}$/.test(roleId)) throw new ConfigError("DISCORD_ROLE_ID must be a numeric id");

  const redirectUri = required(env, "DISCORD_REDIRECT_URI");
  parseUrl(redirectUri, "DISCORD_REDIRECT_URI", { allowQuery: false, allowHash: false });

  const authorizeUrl = (env.DISCORD_AUTHORIZE_URL || "https://discord.com/oauth2/authorize").trim();
  const tokenUrl = (env.DISCORD_TOKEN_URL || "https://discord.com/api/oauth2/token").trim();
  const apiBaseUrl = (env.DISCORD_API_BASE || "https://discord.com/api/v10").trim().replace(/\/+$/, "");
  parseUrl(authorizeUrl, "DISCORD_AUTHORIZE_URL", { allowQuery: true, allowHash: false });
  parseUrl(tokenUrl, "DISCORD_TOKEN_URL", { allowQuery: false, allowHash: false });
  parseUrl(apiBaseUrl, "DISCORD_API_BASE", { allowQuery: false, allowHash: false });

  const matchmakingRoomPassword = required(env, "MATCHMAKING_ROOM_PASSWORD");
  if (!/^[\x21-\x7e]{32,512}$/.test(matchmakingRoomPassword)) {
    throw new ConfigError("MATCHMAKING_ROOM_PASSWORD must be 32-512 printable ASCII characters");
  }
  const matchmakingAppId = (env.MATCHMAKING_APP_ID || `${audience}-discord`).trim();
  const matchmakingRoomId = (env.MATCHMAKING_ROOM_ID || "rivet-discord-town").trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(matchmakingAppId)) {
    throw new ConfigError("MATCHMAKING_APP_ID must contain only letters, digits, . _ : -");
  }
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(matchmakingRoomId)) {
    throw new ConfigError("MATCHMAKING_ROOM_ID must contain only letters, digits, . _ : -");
  }

  const credentialTtlSeconds = integerEnv(env, "CREDENTIAL_TTL_SECONDS", 300, { min: 5, max: 300 });
  const sessionTtlSeconds = integerEnv(env, "SESSION_TTL_SECONDS", 8 * 60 * 60, {
    min: 60,
    max: 30 * 24 * 60 * 60,
  });
  const stateTtlSeconds = integerEnv(env, "STATE_TTL_SECONDS", 300, { min: 10, max: 900 });
  const ticketTtlSeconds = integerEnv(env, "TICKET_TTL_SECONDS", 60, { min: 5, max: 300 });
  const challengeTtlSeconds = integerEnv(env, "CHALLENGE_TTL_SECONDS", 60, { min: 5, max: 300 });
  const presenceTtlSeconds = integerEnv(env, "PRESENCE_TTL_SECONDS", 45, { min: 10, max: 300 });
  const discordTimeoutMs = integerEnv(env, "DISCORD_TIMEOUT_MS", 5000, { min: 20, max: 30000 });
  const maxBodyBytes = integerEnv(env, "MAX_BODY_BYTES", 16384, { min: 256, max: 1024 * 1024 });
  const rateLimitMax = integerEnv(env, "RATE_LIMIT_MAX", 60, { min: 1, max: 100000 });
  const rateLimitWindowSeconds = integerEnv(env, "RATE_LIMIT_WINDOW_SECONDS", 60, {
    min: 1,
    max: 3600,
  });

  // Mission 05 durable world state. Optional and disabled by default; the
  // snapshot file must live outside the static web root.
  const worldEnabled = booleanEnv(env, "WORLD_STATE_ENABLED", false);
  const worldFileRaw = env.WORLD_STATE_FILE?.trim() || "";
  if (worldFileRaw && isInside(STATIC_WEB_ROOT, resolve(worldFileRaw))) {
    throw new ConfigError("WORLD_STATE_FILE must be outside the static web root");
  }
  if (worldEnabled && !worldFileRaw) {
    throw new ConfigError("WORLD_STATE_ENABLED requires WORLD_STATE_FILE");
  }
  const worldAllowLiveMutations = booleanEnv(env, "WORLD_ALLOW_LIVE_MUTATIONS", false);
  const worldAllowLiveMining = booleanEnv(env, "WORLD_ALLOW_LIVE_MINING", false);
  const weatherSegmentSeconds = integerEnv(env, "WORLD_WEATHER_SEGMENT_SECONDS", 120, {
    min: 10,
    max: 3600,
  });
  const feedbackRetentionDays = integerEnv(env, "WORLD_FEEDBACK_RETENTION_DAYS", 180, {
    min: 1,
    max: 3650,
  });
  const worldMutationRatePerMinute = integerEnv(env, "WORLD_MUTATION_RATE_PER_MINUTE", 60, {
    min: 1,
    max: 10000,
  });
  const worldJournalRatePerTenMinutes = integerEnv(env, "WORLD_JOURNAL_RATE_PER_TEN_MINUTES", 10, {
    min: 1,
    max: 1000,
  });

  // Cavern mining (issue #49). Needs the world store, and is off until asked for.
  const miningEnabled = booleanEnv(env, "WORLD_MINING_ENABLED", false);
  if (miningEnabled && !worldEnabled) {
    throw new ConfigError("WORLD_MINING_ENABLED requires WORLD_STATE_ENABLED");
  }
  const mining = {
    enabled: miningEnabled,
    strikeCooldownMs: integerEnv(env, "WORLD_MINING_STRIKE_COOLDOWN_MS", 1500, { min: 500, max: 60_000 }),
    dailyStrikes: integerEnv(env, "WORLD_MINING_DAILY_STRIKES", 240, { min: 1, max: 10_000 }),
    respawnMs: integerEnv(env, "WORLD_MINING_RESPAWN_MINUTES", 15, { min: 1, max: 1440 }) * 60_000,
    sealOpenMs: integerEnv(env, "WORLD_MINING_SEAL_OPEN_MINUTES", 720, { min: 1, max: 10_080 }) * 60_000,
    bagLimit: integerEnv(env, "WORLD_MINING_BAG_LIMIT", 60, { min: 20, max: 1000 }),
  };

  // The Blast Pit (issue #72). Needs the world store, and is off until asked for.
  const worldAllowLiveBlastPit = booleanEnv(env, "WORLD_ALLOW_LIVE_BLAST_PIT", false);
  const blastPitEnabled = booleanEnv(env, "WORLD_BLAST_PIT_ENABLED", false);
  if (blastPitEnabled && !worldEnabled) {
    throw new ConfigError("WORLD_BLAST_PIT_ENABLED requires WORLD_STATE_ENABLED");
  }
  const blastPit = {
    enabled: blastPitEnabled,
    cooldownMs: integerEnv(env, "WORLD_BLAST_PIT_COOLDOWN_MS", 3000, { min: 1000, max: 60_000 }),
    maxBlasts: integerEnv(env, "WORLD_BLAST_PIT_MAX_BLASTS", 160, { min: 5, max: 160 }),
  };

  // Cooperative Public Works (issue #59). Needs the world store, off by default.
  const worldAllowLivePublicWorks = booleanEnv(env, "WORLD_ALLOW_LIVE_PUBLIC_WORKS", false);
  const publicWorksEnabled = booleanEnv(env, "WORLD_PUBLIC_WORKS_ENABLED", false);
  if (publicWorksEnabled && !worldEnabled) {
    throw new ConfigError("WORLD_PUBLIC_WORKS_ENABLED requires WORLD_STATE_ENABLED");
  }
  const publicWorksRequirements = parsePublicWorksRequirements(
    env.WORLD_PUBLIC_WORKS_REQUIREMENTS?.trim() || "",
    "WORLD_PUBLIC_WORKS_REQUIREMENTS",
  );

  const https = publicUrl.protocol === "https:";
  const secureCookies = booleanEnv(env, "COOKIE_SECURE", https);
  if (https && !secureCookies) {
    throw new ConfigError("COOKIE_SECURE cannot be false when PUBLIC_BASE_URL uses https");
  }

  const tlsCertFile = env.TLS_CERT_FILE?.trim() || "";
  const tlsKeyFile = env.TLS_KEY_FILE?.trim() || "";
  if (Boolean(tlsCertFile) !== Boolean(tlsKeyFile)) {
    throw new ConfigError("TLS_CERT_FILE and TLS_KEY_FILE must be set together");
  }

  const discordPublicKey = env.DISCORD_PUBLIC_KEY?.trim() || "";
  if (discordPublicKey && !/^[0-9a-fA-F]{64}$/.test(discordPublicKey)) {
    throw new ConfigError("DISCORD_PUBLIC_KEY must be a 64-character hex Ed25519 public key");
  }
  const botToken = env.DISCORD_BOT_TOKEN?.trim() || "";
  if (botToken.length > 512) throw new ConfigError("DISCORD_BOT_TOKEN is too long");
  if (botToken && /\s/.test(botToken)) throw new ConfigError("DISCORD_BOT_TOKEN is invalid");
  const applicationId = (env.DISCORD_APPLICATION_ID || clientId).trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(applicationId)) {
    throw new ConfigError("DISCORD_APPLICATION_ID is invalid");
  }
  const staffRoleId = env.DISCORD_STAFF_ROLE_ID?.trim() || "";
  if (staffRoleId && !/^\d{1,32}$/.test(staffRoleId)) {
    throw new ConfigError("DISCORD_STAFF_ROLE_ID must be a numeric id");
  }
  const staffUserIds = (env.DISCORD_STAFF_USER_IDS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  for (const id of staffUserIds) {
    if (!/^\d{1,32}$/.test(id)) {
      throw new ConfigError("DISCORD_STAFF_USER_IDS must contain comma-separated numeric ids");
    }
  }
  if (new Set(staffUserIds).size !== staffUserIds.length) {
    throw new ConfigError("DISCORD_STAFF_USER_IDS must not contain duplicate ids");
  }
  const roleManagementEnabled = booleanEnv(env, "DISCORD_ROLE_MANAGEMENT_ENABLED", false);
  if (roleManagementEnabled && !botToken) {
    throw new ConfigError("DISCORD_ROLE_MANAGEMENT_ENABLED requires DISCORD_BOT_TOKEN");
  }

  // Mission 04 optional integrations. Disabled by default; no endpoints or
  // credentials are invented. See docs/grommets-grooves.md and docs/rivet-works.md.
  const worksEnabled = booleanEnv(env, "GITHUB_WORKS_ENABLED", false);
  const worksRepository = (env.GITHUB_REPOSITORY || "meistro57/Rivet").trim();
  if (worksRepository !== "meistro57/Rivet") {
    throw new ConfigError("GITHUB_REPOSITORY must be meistro57/Rivet");
  }
  const worksToken = env.GITHUB_TOKEN?.trim() || "";
  if (worksToken.length > 512 || /\s/.test(worksToken)) {
    throw new ConfigError("GITHUB_TOKEN is invalid");
  }
  const worksApiBaseUrl = (env.GITHUB_API_BASE || "https://api.github.com").trim().replace(/\/+$/, "");
  parseUrl(worksApiBaseUrl, "GITHUB_API_BASE", { allowQuery: false, allowHash: false });
  const worksTimeoutMs = integerEnv(env, "GITHUB_TIMEOUT_MS", 5000, { min: 50, max: 30000 });
  const worksRateLimitPerResident = integerEnv(env, "WORKS_RATE_LIMIT_PER_RESIDENT", 5, {
    min: 1,
    max: 1000,
  });
  const worksRateLimitGlobal = integerEnv(env, "WORKS_RATE_LIMIT_GLOBAL", 30, {
    min: 1,
    max: 100000,
  });
  const worksRateWindowSeconds = integerEnv(env, "WORKS_RATE_WINDOW_SECONDS", 600, {
    min: 1,
    max: 86400,
  });
  const worksIdempotencyTtlSeconds = integerEnv(env, "WORKS_IDEMPOTENCY_TTL_SECONDS", 600, {
    min: 10,
    max: 86400,
  });
  const worksDuplicateWindowSeconds = integerEnv(env, "WORKS_DUPLICATE_WINDOW_SECONDS", 60, {
    min: 0,
    max: 86400,
  });

  const hiveEnabled = booleanEnv(env, "HIVE_LIBRARY_ENABLED", false);
  const hiveCatalogUrl = env.HIVE_CATALOG_URL?.trim() || "";
  if (hiveCatalogUrl) {
    parseUrl(hiveCatalogUrl, "HIVE_CATALOG_URL", { allowQuery: false, allowHash: false });
  }
  if (hiveEnabled && !hiveCatalogUrl) {
    throw new ConfigError("HIVE_LIBRARY_ENABLED requires HIVE_CATALOG_URL");
  }
  const hiveMediaOrigins = originSet(env.HIVE_MEDIA_ORIGINS, "HIVE_MEDIA_ORIGINS");
  const hiveApiToken = env.HIVE_API_TOKEN?.trim() || "";
  if (hiveApiToken.length > 512 || /\s/.test(hiveApiToken)) {
    throw new ConfigError("HIVE_API_TOKEN is invalid");
  }
  const hiveTimeoutMs = integerEnv(env, "HIVE_TIMEOUT_MS", 5000, { min: 50, max: 30000 });
  const hiveCacheTtlSeconds = integerEnv(env, "HIVE_CACHE_TTL_SECONDS", 60, {
    min: 0,
    max: 3600,
  });

  // v0.18.0 venue-scoped private Hive conversations (issue #67). Off by default.
  // The mock provider is deterministic and local; a real ChatBridge adapter
  // needs both an explicit provider choice and an operator-supplied HTTPS URL.
  const hiveVenuesEnabled = booleanEnv(env, "HIVE_VENUES_ENABLED", false);
  const hiveVenueProvider = (env.HIVE_VENUE_PROVIDER || "mock").trim().toLowerCase();
  if (!["mock", "chatbridge"].includes(hiveVenueProvider)) {
    throw new ConfigError("HIVE_VENUE_PROVIDER must be mock or chatbridge");
  }
  const hiveVenueChatUrl = env.HIVE_VENUE_CHAT_URL?.trim() || "";
  if (hiveVenueChatUrl) {
    parseUrl(hiveVenueChatUrl, "HIVE_VENUE_CHAT_URL", { allowQuery: false, allowHash: false });
  }
  if (hiveVenueProvider === "chatbridge" && !hiveVenueChatUrl) {
    throw new ConfigError("HIVE_VENUE_PROVIDER=chatbridge requires HIVE_VENUE_CHAT_URL");
  }
  const hiveVenueApiToken = env.HIVE_VENUE_API_TOKEN?.trim() || "";
  if (hiveVenueApiToken.length > 512 || /\s/.test(hiveVenueApiToken)) {
    throw new ConfigError("HIVE_VENUE_API_TOKEN is invalid");
  }
  const hiveVenueChatApproved = booleanEnv(env, "HIVE_VENUE_CHAT_APPROVED", false);
  const hiveVenueChatPermissions = [
    ...new Set(
      String(env.HIVE_VENUE_CHAT_PERMISSIONS ?? "")
        .split(",")
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  if (hiveVenueChatPermissions.some((value) => !/^[a-z][a-z0-9_-]{0,31}$/.test(value))) {
    throw new ConfigError("HIVE_VENUE_CHAT_PERMISSIONS is invalid");
  }
  if (hiveVenueProvider === "chatbridge") {
    if (!hiveVenueChatApproved) {
      throw new ConfigError(
        "HIVE_VENUE_PROVIDER=chatbridge requires explicit HIVE_VENUE_CHAT_APPROVED=true",
      );
    }
    if (
      hiveVenueChatPermissions.length !== 1 ||
      hiveVenueChatPermissions[0] !== "conversation"
    ) {
      throw new ConfigError("HIVE_VENUE_CHAT_PERMISSIONS must be conversation only");
    }
  }
  const hiveVenueTimeoutMs = integerEnv(env, "HIVE_VENUE_TIMEOUT_MS", 5000, { min: 50, max: 30000 });
  const hiveVenueMaxReplyBytes = integerEnv(env, "HIVE_VENUE_MAX_REPLY_BYTES", 16384, {
    min: 256,
    max: 65536,
  });
  const hiveVenueMaxProviderConcurrency = integerEnv(env, "HIVE_VENUE_MAX_PROVIDER_CONCURRENCY", 4, {
    min: 1,
    max: 100,
  });
  const hiveVenueSessionTtlSeconds = integerEnv(env, "HIVE_VENUE_SESSION_TTL_SECONDS", 900, {
    min: 30,
    max: 3600,
  });
  const hiveVenueMaxMessages = integerEnv(env, "HIVE_VENUE_MAX_MESSAGES", 40, { min: 4, max: 200 });
  const hiveVenueRatePerMinute = integerEnv(env, "HIVE_VENUE_RATE_PER_MINUTE", 20, { min: 1, max: 120 });
  const hiveVenueMaxSessions = integerEnv(env, "HIVE_VENUE_MAX_SESSIONS", 3, { min: 1, max: 10 });

  // v0.8.0 operator-provisioned AI residents. Disabled by default; the agent
  // registry file must live outside the static web root.
  const agentsEnabled = booleanEnv(env, "AGENTS_ENABLED", false);
  const agentsFileRaw = env.AGENTS_FILE?.trim() || "";
  if (agentsFileRaw && isInside(STATIC_WEB_ROOT, resolve(agentsFileRaw))) {
    throw new ConfigError("AGENTS_FILE must be outside the static web root");
  }
  if (agentsEnabled && !agentsFileRaw) {
    throw new ConfigError("AGENTS_ENABLED requires AGENTS_FILE");
  }

  return {
    deploymentProfile,
    host: env.HOST?.trim() || "127.0.0.1",
    port: integerEnv(env, "PORT", 8787, { min: 0, max: 65535 }),
    publicBaseUrl: normalizedBase,
    issuer,
    audience,
    townUrl,
    secureCookies,
    // "cloudflare" reads CF-Connecting-IP, which Cloudflare always overwrites.
    trustProxy: /^\s*cloudflare\s*$/i.test(env.TRUST_PROXY ?? "") ? "cloudflare" : booleanEnv(env, "TRUST_PROXY", false),
    maxBodyBytes,
    credentialTtlSeconds,
    sessionTtlSeconds,
    stateTtlSeconds,
    ticketTtlSeconds,
    challengeTtlSeconds,
    presenceTtlSeconds,
    discordTimeoutMs,
    rateLimit: { max: rateLimitMax, windowMs: rateLimitWindowSeconds * 1000 },
    signingKeyId,
    signingKey,
    verificationKeys,
    allowedReturnUrls,
    allowedReturnUrlSet: new Set(allowedReturnUrls),
    allowedOrigins,
    matchmaking: {
      appId: matchmakingAppId,
      roomId: matchmakingRoomId,
      password: matchmakingRoomPassword,
    },
    discord: {
      clientId,
      clientSecret,
      guildId,
      roleId,
      redirectUri,
      authorizeUrl,
      tokenUrl,
      apiBaseUrl,
    },
    bot: {
      publicKey: discordPublicKey || null,
      botToken,
      applicationId,
      staffRoleId: staffRoleId || null,
      staffUserIds,
      roleManagementEnabled,
    },
    tls: tlsCertFile ? { certFile: tlsCertFile, keyFile: tlsKeyFile } : null,
    works: {
      enabled: worksEnabled,
      repository: worksRepository,
      token: worksToken || null,
      apiBaseUrl: worksApiBaseUrl,
      timeoutMs: worksTimeoutMs,
      rateLimitPerResident: worksRateLimitPerResident,
      rateLimitGlobal: worksRateLimitGlobal,
      rateWindowMs: worksRateWindowSeconds * 1000,
      idempotencyTtlMs: worksIdempotencyTtlSeconds * 1000,
      duplicateWindowMs: worksDuplicateWindowSeconds * 1000,
    },
    hive: {
      enabled: hiveEnabled,
      catalogUrl: hiveCatalogUrl || null,
      mediaOrigins: hiveMediaOrigins,
      apiToken: hiveApiToken || null,
      timeoutMs: hiveTimeoutMs,
      cacheTtlMs: hiveCacheTtlSeconds * 1000,
    },
    hiveVenues: {
      enabled: hiveVenuesEnabled,
      provider: hiveVenueProvider,
      chatUrl: hiveVenueChatUrl || null,
      apiToken: hiveVenueApiToken || null,
      chatApproved: hiveVenueChatApproved,
      chatPermissions: hiveVenueChatPermissions,
      timeoutMs: hiveVenueTimeoutMs,
      maxReplyBytes: hiveVenueMaxReplyBytes,
      maxProviderConcurrency: hiveVenueMaxProviderConcurrency,
      sessionTtlMs: hiveVenueSessionTtlSeconds * 1000,
      maxMessagesPerSession: hiveVenueMaxMessages,
      ratePerMinute: hiveVenueRatePerMinute,
      maxSessionsPerResident: hiveVenueMaxSessions,
    },
    world: {
      enabled: worldEnabled,
      filePath: worldFileRaw ? resolve(worldFileRaw) : null,
      allowLiveMutations: worldAllowLiveMutations,
      allowLiveMining: worldAllowLiveMining,
      allowLiveBlastPit: worldAllowLiveBlastPit,
      allowLivePublicWorks: worldAllowLivePublicWorks,
      weatherSegmentSeconds,
      feedbackRetentionDays,
      mutationRatePerMinute: worldMutationRatePerMinute,
      journalRatePerTenMinutes: worldJournalRatePerTenMinutes,
      mining,
      blastPit,
      publicWorks: {
        enabled: publicWorksEnabled,
        requirements: publicWorksRequirements,
      },
    },
    agents: {
      enabled: agentsEnabled,
      filePath: agentsFileRaw ? resolve(agentsFileRaw) : null,
    },
  };
}
