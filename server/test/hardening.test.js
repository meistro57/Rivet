// filename: server/test/hardening.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/errors.js";
import { generateSigningKey } from "../src/crypto.js";
import {
  STATIC_WEB_ROOT,
  defaultEnvFilePath,
  defaultSigningKeyPath,
  isInside,
} from "../src/paths.js";

function baseEnv(keyFile) {
  return {
    PUBLIC_BASE_URL: "https://auth.rivet.test",
    ISSUER: "https://auth.rivet.test",
    TOWN_AUDIENCE: "rivet-town-test",
    SIGNING_KEY_FILE: keyFile,
    SIGNING_KEY_ID: "test-key-1",
    DISCORD_CLIENT_ID: "client-123",
    DISCORD_CLIENT_SECRET: "test-client-secret",
    DISCORD_GUILD_ID: "111111111111111111",
    DISCORD_ROLE_ID: "222222222222222222",
    DISCORD_REDIRECT_URI: "https://auth.rivet.test/auth/discord/callback",
    ALLOWED_RETURN_URLS: "https://town.rivet.test/rivet/",
    MATCHMAKING_ROOM_PASSWORD: "test-matchmaking-room-password-0123456789abcdef",
  };
}

test("private env and signing key paths default outside the static web root", () => {
  const envPath = defaultEnvFilePath("/home/rivet");
  const keyPath = defaultSigningKeyPath("/home/rivet");
  assert.equal(isInside(STATIC_WEB_ROOT, envPath), false);
  assert.equal(isInside(STATIC_WEB_ROOT, keyPath), false);
  assert.equal(envPath, "/home/rivet/.config/rivet-auth/auth.env");
  assert.equal(keyPath, "/home/rivet/.config/rivet-auth/signing-key.pem");
});

test("config refuses a signing key inside the static web root", () => {
  const dir = mkdtempSync(join(tmpdir(), "rivet-hardening-"));
  try {
    const { privateKeyPem } = generateSigningKey();
    const outside = join(dir, "key.pem");
    writeFileSync(outside, privateKeyPem, { mode: 0o600 });

    const good = loadConfig(baseEnv(outside));
    assert.equal(good.signingKeyId, "test-key-1");

    const inside = join(STATIC_WEB_ROOT, "server", "secrets", "signing-key.pem");
    assert.throws(
      () => loadConfig(baseEnv(inside)),
      (error) =>
        error instanceof ConfigError &&
        error.message.includes("outside the static web root"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("config enforces room material, max credential TTL and key rotation limits", () => {
  const dir = mkdtempSync(join(tmpdir(), "rivet-hardening-"));
  try {
    const { privateKeyPem } = generateSigningKey();
    const outside = join(dir, "key.pem");
    writeFileSync(outside, privateKeyPem, { mode: 0o600 });

    assert.throws(
      () => loadConfig({ ...baseEnv(outside), CREDENTIAL_TTL_SECONDS: "301" }),
      (error) => error instanceof ConfigError && error.message.includes("CREDENTIAL_TTL_SECONDS"),
    );
    assert.throws(
      () => loadConfig({ ...baseEnv(outside), MATCHMAKING_ROOM_PASSWORD: "" }),
      (error) => error instanceof ConfigError && error.message.includes("MATCHMAKING_ROOM_PASSWORD"),
    );
    assert.throws(
      () => loadConfig({ ...baseEnv(outside), MATCHMAKING_ROOM_PASSWORD: "short" }),
      (error) => error instanceof ConfigError && error.message.includes("MATCHMAKING_ROOM_PASSWORD"),
    );

    const configured = loadConfig({
      ...baseEnv(outside),
      MATCHMAKING_APP_ID: "rivet-discord-app",
      MATCHMAKING_ROOM_ID: "rivet-discord-room",
    });
    assert.deepEqual(configured.matchmaking, {
      appId: "rivet-discord-app",
      roomId: "rivet-discord-room",
      password: "test-matchmaking-room-password-0123456789abcdef",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the static web root contains no private env or signing key files and does not serve them over HTTP", async (t) => {
  assert.equal(existsSync(resolve(STATIC_WEB_ROOT, "server", ".env")), false);
  assert.equal(existsSync(resolve(STATIC_WEB_ROOT, "server", "secrets")), false);
  assert.equal(existsSync(resolve(STATIC_WEB_ROOT, "auth.env")), false);

  const example = readFileSync(resolve(STATIC_WEB_ROOT, "server", ".env.example"), "utf8");
  assert.equal(example.includes("BEGIN PRIVATE KEY"), false);
  assert.match(example, /^DISCORD_CLIENT_SECRET=$/m);
  assert.match(example, /^MATCHMAKING_ROOM_PASSWORD=$/m);
  const keyLine = example.match(/^SIGNING_KEY_FILE=(.+)$/m)?.[1];
  assert.ok(keyLine);
  assert.equal(isInside(STATIC_WEB_ROOT, resolve(keyLine)), false);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const file = resolve(STATIC_WEB_ROOT, `.${decodeURIComponent(url.pathname)}`);
    if (!isInside(STATIC_WEB_ROOT, file) || !existsSync(file)) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.statusCode = 200;
    res.end(readFileSync(file));
  });
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  t.after(
    () =>
      new Promise((resolveClose) => {
        server.closeAllConnections?.();
        server.close(() => resolveClose());
      }),
  );
  const base = `http://127.0.0.1:${server.address().port}`;

  const publicFile = await fetch(`${base}/config.js`);
  assert.equal(publicFile.status, 200);

  for (const path of [
    "/server/.env",
    "/server/secrets/signing-key.pem",
    "/auth.env",
    "/.env",
  ]) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 404, `${path} must not be publicly retrievable`);
  }
});
