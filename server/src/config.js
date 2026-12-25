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

  return {
    host: env.HOST?.trim() || "127.0.0.1",
    port: integerEnv(env, "PORT", 8787, { min: 0, max: 65535 }),
    publicBaseUrl: normalizedBase,
    issuer,
    audience,
    townUrl,
    secureCookies,
    trustProxy: booleanEnv(env, "TRUST_PROXY", false),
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
  };
}
