// filename: server/test/v080-agent-auth.test.js
// Operator-provisioned AI resident identity, session issuance/refresh,
// revocation/pause, presence, spoofing resistance and CLI checks.

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPrivateKey } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestContext, makeClientKey, signMessage, TOWN_ORIGIN } from "./helpers.js";
import {
  agentExchangeMessage,
  presenceHeartbeatMessage,
  presenceListMessage,
} from "../src/contract.js";
import { signEd25519, verifyCredential } from "../src/crypto.js";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/errors.js";
import { STATIC_WEB_ROOT } from "../src/paths.js";
import { AGENT_DEFAULT_CAPABILITIES, AgentRegistry } from "../src/agents.js";
import { b64urlEncode } from "../src/util.js";
import {
  createAgentSession,
  generatePlayerKey,
  listPresence,
  refreshSession,
  sendPresenceHeartbeat,
  verifyCredential as verifyCredentialClient,
} from "../../js/discord-auth.js";

function authFor(ctx) {
  return {
    AUTH_BASE_URL: ctx.authServer.url,
    ISSUER: ctx.config.issuer,
    AUDIENCE: ctx.config.audience,
    ISSUER_KEY_ID: ctx.config.signingKeyId,
    ISSUER_PUBLIC_KEY: ctx.config.signingKey.publicKeyRaw,
  };
}

async function withAgents(env = {}, deps = {}) {
  const dir = mkdtempSync(join(tmpdir(), "rivet-agent-test-"));
  const ctx = await createTestContext(
    { AGENTS_ENABLED: "true", AGENTS_FILE: join(dir, "agents.json"), RATE_LIMIT_MAX: "1000", ...env },
    deps,
  );
  const cleanup = ctx.close.bind(ctx);
  ctx.close = async () => {
    await cleanup();
    rmSync(dir, { recursive: true, force: true });
  };
  return { ctx, dir };
}

test("agent registry stores only secret hashes and enforces pause/revoke", () => {
  const dir = mkdtempSync(join(tmpdir(), "rivet-agent-registry-"));
  try {
    const file = join(dir, "agents.json");
    const registry = new AgentRegistry({ filePath: file, clock: () => 1_800_000_000_000 });
    assert.deepEqual(registry.list(), []);
    const created = registry.create({
      id: "grommet",
      displayName: "Grommet",
      capabilities: [...AGENT_DEFAULT_CAPABILITIES, "say"],
    });
    assert.match(created.secret, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(created.agent.displayName, "Grommet");
    assert.ok(created.agent.capabilities.includes("say"));
    const stored = readFileSync(file, "utf8");
    assert.equal(stored.includes(created.secret), false);
    assert.match(stored, /secretHash/);
    assert.equal(JSON.stringify(registry.list()).includes(created.secret), false);
    assert.equal(registry.verify("grommet", created.secret)?.displayName, "Grommet");
    assert.equal(registry.verify("grommet", "wrong-secret-value-0123456789abcdef"), null);
    assert.throws(
      () => registry.create({ id: "grommet", displayName: "Duplicate" }),
      (error) => error.code === "agent_exists",
    );
    assert.throws(
      () => registry.create({ id: "Bad Id", displayName: "Bad" }),
      (error) => error.code === "invalid_agent_id",
    );

    const defaultAgent = registry.create({ id: "helper", displayName: "Helper" });
    assert.equal(defaultAgent.agent.capabilities.includes("say"), false);

    registry.setPaused("grommet", true);
    assert.throws(() => registry.requireActive("grommet"), (error) => error.code === "agent_paused");
    assert.throws(
      () => registry.create({ id: "extra", displayName: "Extra", capabilities: ["launch-missiles"] }),
      (error) => error.code === "invalid_agent_capabilities",
    );
    registry.setPaused("grommet", false);
    assert.equal(registry.requireActive("grommet").paused, false);
    registry.revoke("grommet");
    assert.throws(() => registry.requireActive("grommet"), (error) => error.code === "agent_revoked");
    assert.equal(registry.verify("grommet", created.secret)?.revoked, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("agent config is opt-in and refuses registry files inside the static web root", async () => {
  const { ctx } = await withAgents();
  try {
    const base = { ...ctx.env };
    delete base.AGENTS_ENABLED;
    delete base.AGENTS_FILE;
    const disabled = loadConfig(base);
    assert.deepEqual(disabled.agents, { enabled: false, filePath: null });
    assert.throws(
      () => loadConfig({ ...base, AGENTS_ENABLED: "true" }),
      (error) => error instanceof ConfigError && /AGENTS_FILE/.test(error.message),
    );
    assert.throws(
      () => loadConfig({ ...base, AGENTS_ENABLED: "true", AGENTS_FILE: join(STATIC_WEB_ROOT, "agents.json") }),
      (error) => error instanceof ConfigError && /AGENTS_FILE/.test(error.message),
    );
  } finally {
    await ctx.close();
  }
});

test("operator CLI creates, lists, pauses, resumes and revokes an agent without exposing hashes", async () => {
  const { ctx, dir } = await withAgents();
  try {
    const file = join(dir, "cli-agents.json");
    const script = fileURLToPath(new URL("../scripts/agent-admin.js", import.meta.url));
    const env = { ...process.env, ...ctx.env, AGENTS_ENABLED: "true", AGENTS_FILE: file };
    const run = (...args) =>
      JSON.parse(execFileSync(process.execPath, [script, ...args], { env, encoding: "utf8" }));
    const created = run("create", "grommet", "--name", "Grommet", "--allow-say");
    assert.equal(created.agent.id, "grommet");
    assert.equal(created.agent.displayName, "Grommet");
    assert.ok(created.agent.capabilities.includes("say"));
    assert.match(created.secret, /^[A-Za-z0-9_-]{43}$/);
    const stored = readFileSync(file, "utf8");
    assert.equal(stored.includes(created.secret), false);
    const listed = run("list");
    assert.equal(listed.agents.length, 1);
    assert.equal(JSON.stringify(listed).includes(created.secret), false);
    assert.equal(run("pause", "grommet").agent.paused, true);
    assert.equal(run("resume", "grommet").agent.paused, false);
    assert.equal(run("revoke", "grommet").agent.revoked, true);
  } finally {
    await ctx.close();
  }
});

test("agents are disabled by default and expose no exchange route behavior", async (t) => {
  const ctx = await createTestContext({ RATE_LIMIT_MAX: "1000" });
  t.after(() => ctx.close());
  assert.equal(ctx.service.agents, null);
  const key = await generatePlayerKey();
  const res = await fetch(`${ctx.authServer.url}/agent/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: TOWN_ORIGIN },
    body: JSON.stringify({
      agentId: "grommet",
      agentSecret: "a".repeat(43),
      playerPublicKey: key.publicKey,
      issuedAt: Date.now(),
      signature: "a".repeat(86),
    }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "agent_access_disabled");
});

test("agent exchange issues a distinct signed agent identity and refreshes without Discord", async () => {
  let now = 1_800_000_000_000;
  const { ctx } = await withAgents({}, { clock: () => now });
  try {
    const secret = ctx.service.agents.create({
      id: "grommet",
      displayName: "Grommet",
      capabilities: [...AGENT_DEFAULT_CAPABILITIES, "say"],
    }).secret;
    const auth = authFor(ctx);
    const key = await generatePlayerKey();
    const session = await createAgentSession({
      auth,
      agentId: "grommet",
      agentSecret: secret,
      secret: key.secret,
      publicKey: key.publicKey,
      now,
    });
    assert.equal(session.kind, "agent");
    assert.equal(session.agentId, "grommet");
    assert.equal(session.resident.id, "agent:grommet");
    assert.equal(session.resident.displayName, "Grommet");
    assert.deepEqual(session.capabilities, [...AGENT_DEFAULT_CAPABILITIES, "say"]);
    assert.equal(session.payload.kind, "agent");
    assert.equal(session.payload.agentId, "grommet");
    assert.equal(session.payload.name, "Grommet");
    assert.deepEqual(session.payload.capabilities, [...AGENT_DEFAULT_CAPABILITIES, "say"]);

    // Server and browser credential verifiers agree on the signed kind/id.
    const serverPayload = verifyCredential(session.credential, {
      issuer: ctx.config.issuer,
      audience: ctx.config.audience,
      publicKeys: ctx.config.verificationKeys,
      now,
      expectedPlayerPublicKey: key.publicKey,
    });
    assert.equal(serverPayload.kind, "agent");
    assert.equal(serverPayload.agentId, "grommet");
    const clientPayload = await verifyCredentialClient(session.credential, {
      issuer: auth.ISSUER,
      audience: auth.AUDIENCE,
      keyId: auth.ISSUER_KEY_ID,
      publicKey: auth.ISSUER_PUBLIC_KEY,
      expectedPlayerPublicKey: key.publicKey,
      now,
    });
    assert.equal(clientPayload.kind, "agent");

    // Presence attributes the kind/source/capabilities from the credential and registry.
    const heartbeat = await sendPresenceHeartbeat({
      auth,
      secret: key.secret,
      credential: session.credential,
      credentialId: session.payload.jti,
      presenceId: "agent-tab-123456",
      now,
    });
    assert.equal(heartbeat.ok, true);
    const aggregate = await (await ctx.authFetch("/presence")).json();
    assert.equal(aggregate.count, 1);
    await assert.rejects(
      () => listPresence({
        auth,
        secret: key.secret,
        credential: session.credential,
        credentialId: session.payload.jti,
        now: now + 10,
      }),
      (error) => error.code === "agent_scope_denied",
    );

    // Normal refresh rotates the token and keeps the agent identity.
    now += 100_000;
    const refreshed = await refreshSession({
      auth,
      secret: key.secret,
      publicKey: key.publicKey,
      refreshToken: session.refreshToken,
      now,
    });
    assert.equal(refreshed.kind, "agent");
    assert.equal(refreshed.agentId, "grommet");
    assert.equal(refreshed.payload.kind, "agent");
    assert.notEqual(refreshed.refreshToken, session.refreshToken);
    await assert.rejects(
      () => refreshSession({
        auth,
        secret: key.secret,
        publicKey: key.publicKey,
        refreshToken: session.refreshToken,
        now,
      }),
      (error) => error.code === "invalid_session",
    );

    // A rotated-out credential can no longer heartbeat presence.
    await assert.rejects(
      () => sendPresenceHeartbeat({
        auth,
        secret: key.secret,
        credential: session.credential,
        credentialId: session.payload.jti,
        presenceId: "agent-tab-999999",
        now: now + 10,
      }),
      (error) => error.code === "invalid_session",
    );

    // A second agent connection replaces the prior session; the old refresh
    // token and credential stop working immediately.
    const replacementKey = await generatePlayerKey();
    const replacement = await createAgentSession({
      auth,
      agentId: "grommet",
      agentSecret: secret,
      secret: replacementKey.secret,
      publicKey: replacementKey.publicKey,
      now: now + 20,
    });
    assert.equal(replacement.kind, "agent");
    await assert.rejects(
      () => refreshSession({
        auth,
        secret: key.secret,
        publicKey: key.publicKey,
        refreshToken: refreshed.refreshToken,
        now: now + 30,
      }),
      (error) => error.code === "invalid_session",
    );
    await assert.rejects(
      () => sendPresenceHeartbeat({
        auth,
        secret: key.secret,
        credential: refreshed.credential,
        credentialId: refreshed.payload.jti,
        presenceId: "agent-tab-replaced",
        now: now + 30,
      }),
      (error) => error.code === "invalid_session",
    );
  } finally {
    await ctx.close();
  }
});

test("expired agent credentials are rejected and refreshed credentials restore access", async () => {
  let now = 1_800_000_000_000;
  const { ctx } = await withAgents({}, { clock: () => now });
  try {
    const secret = ctx.service.agents.create({ id: "grommet", displayName: "Grommet" }).secret;
    const auth = authFor(ctx);
    const key = await generatePlayerKey();
    const session = await createAgentSession({
      auth,
      agentId: "grommet",
      agentSecret: secret,
      secret: key.secret,
      publicKey: key.publicKey,
      now,
    });
    now += 301_000;
    await assert.rejects(
      () => sendPresenceHeartbeat({
        auth,
        secret: key.secret,
        credential: session.credential,
        credentialId: session.payload.jti,
        presenceId: "agent-tab-expired",
        now,
      }),
      (error) => error.code === "credential_expired",
    );
    await assert.rejects(
      () => verifyCredentialClient(session.credential, {
        issuer: auth.ISSUER,
        audience: auth.AUDIENCE,
        keyId: auth.ISSUER_KEY_ID,
        publicKey: auth.ISSUER_PUBLIC_KEY,
        expectedPlayerPublicKey: key.publicKey,
        now,
      }),
      (error) => error.code === "credential_expired",
    );
    const refreshed = await refreshSession({
      auth,
      secret: key.secret,
      publicKey: key.publicKey,
      refreshToken: session.refreshToken,
      now,
    });
    assert.equal(refreshed.kind, "agent");
    const heartbeat = await sendPresenceHeartbeat({
      auth,
      secret: key.secret,
      credential: refreshed.credential,
      credentialId: refreshed.payload.jti,
      presenceId: "agent-tab-expired",
      now: now + 10,
    });
    assert.equal(heartbeat.ok, true);
  } finally {
    await ctx.close();
  }
});

test("agent exchange fails closed for bad secrets, stale proofs, bad keys and spoofed ids", async () => {
  const { ctx } = await withAgents();
  try {
    const good = ctx.service.agents.create({ id: "grommet", displayName: "Grommet" }).secret;
    ctx.service.agents.create({ id: "other", displayName: "Other" });
    const key = makeClientKey();
    const now = Date.now();
    const sign = (secretKey, agentId, issuedAt = now, playerKey = key.publicKeyRaw) =>
      signMessage(secretKey, agentExchangeMessage(ctx.config.audience, agentId, playerKey, issuedAt));
    const post = (body) => ctx.postJson("/agent/exchange", {
      agentId: "grommet",
      agentSecret: good,
      playerPublicKey: key.publicKeyRaw,
      issuedAt: now,
      signature: sign(key.privateKey, "grommet"),
      ...body,
    });

    assert.equal((await post({})).status, 200);
    const wrongSecret = await post({ agentSecret: "b".repeat(43) });
    assert.equal(wrongSecret.status, 401);
    assert.equal((await wrongSecret.json()).error, "invalid_agent_credentials");

    const stale = await post({
      issuedAt: now - 121_000,
      signature: sign(key.privateKey, "grommet", now - 121_000),
    });
    assert.equal(stale.status, 401);
    assert.equal((await stale.json()).error, "invalid_proof");

    const otherKey = makeClientKey();
    const wrongSigner = await post({ signature: sign(otherKey.privateKey, "grommet") });
    assert.equal(wrongSigner.status, 401);
    assert.equal((await wrongSigner.json()).error, "invalid_proof");

    const crossAgent = await post({
      agentId: "other",
      signature: sign(key.privateKey, "other"),
    });
    assert.equal(crossAgent.status, 401);
    assert.equal((await crossAgent.json()).error, "invalid_agent_credentials");

    const badKey = await post({
      playerPublicKey: "not-a-key",
      signature: sign(key.privateKey, "grommet"),
    });
    assert.equal(badKey.status, 400);
    assert.equal((await badKey.json()).error, "invalid_player_key");

    ctx.service.agents.setPaused("grommet", true);
    const paused = await post({});
    assert.equal(paused.status, 403);
    assert.equal((await paused.json()).error, "agent_paused");
    ctx.service.agents.setPaused("grommet", false);

    const revoked = await ctx.postJson("/agent/revoke", { agentId: "grommet", agentSecret: good });
    assert.equal(revoked.status, 200);
    const afterRevoke = await post({});
    assert.equal(afterRevoke.status, 403);
    assert.equal((await afterRevoke.json()).error, "agent_revoked");
  } finally {
    await ctx.close();
  }
});

test("middleware rejects crafted credential kinds and agent id subject spoofing", async () => {
  const { ctx } = await withAgents();
  try {
    const now = Date.now();
    const key = makeClientKey();
    const base = {
      v: 1,
      iss: ctx.config.issuer,
      aud: ctx.config.audience,
      sub: "agent:grommet",
      name: "Grommet",
      pub: key.publicKeyRaw,
      iat: Math.floor(now / 1000),
      exp: Math.floor(now / 1000) + 120,
      jti: "jti-agent-test",
      kid: ctx.config.signingKeyId,
    };
    const craft = (payload) => {
      const encoded = b64urlEncode(JSON.stringify(payload));
      return `rivet1.${encoded}.${signEd25519(ctx.config.signingKey.privateKey, `rivet1.${encoded}`)}`;
    };
    const serverCheck = (credential) =>
      verifyCredential(credential, {
        issuer: ctx.config.issuer,
        audience: ctx.config.audience,
        publicKeys: ctx.config.verificationKeys,
        now,
      });
    const clientCheck = (credential) =>
      verifyCredentialClient(credential, {
        issuer: ctx.config.issuer,
        audience: ctx.config.audience,
        keyId: ctx.config.signingKeyId,
        publicKey: ctx.config.signingKey.publicKeyRaw,
        now,
      });
    const cases = [
      [{ ...base, kind: "robot" }, "invalid_credential_kind"],
      [{ ...base, kind: "agent", agentId: "Bad Id" }, "invalid_agent_id"],
      [{ ...base, kind: "agent", agentId: "other" }, "invalid_subject"],
      [{ ...base, kind: "human", agentId: "grommet" }, "invalid_credential_kind"],
      [{ ...base, kind: "agent", agentId: "grommet", sub: "resident-human" }, "invalid_subject"],
      [{ ...base, kind: "agent", agentId: "grommet", capabilities: ["look", "launch"] }, "invalid_capabilities"],
      [{ ...base, kind: "agent", agentId: "grommet", capabilities: ["look", "look"] }, "invalid_capabilities"],
      [{ ...base, kind: "agent", agentId: "grommet" }, "invalid_capabilities"],
      [{ ...base, kind: "human", capabilities: ["look"] }, "invalid_credential_kind"],
    ];
    for (const [payload, code] of cases) {
      const credential = craft(payload);
      assert.throws(() => serverCheck(credential), (error) => error.code === code);
      await assert.rejects(() => clientCheck(credential), (error) => error.code === code);
    }
    const good = craft({ ...base, kind: "agent", agentId: "grommet", capabilities: ["look", "self"] });
    assert.equal(serverCheck(good).agentId, "grommet");
    assert.deepEqual(serverCheck(good).capabilities, ["look", "self"]);
    assert.equal((await clientCheck(good)).kind, "agent");
    assert.deepEqual((await clientCheck(good)).capabilities, ["look", "self"]);
  } finally {
    await ctx.close();
  }
});


test("agents cannot call human-only Hive, Works, world or detailed presence routes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rivet-agent-scope-"));
  const { ctx } = await withAgents({
    WORLD_STATE_ENABLED: "true",
    WORLD_STATE_FILE: join(dir, "world.json"),
  });
  try {
    const secret = ctx.service.agents.create({ id: "grommet", displayName: "Grommet", capabilities: ["self"] }).secret;
    const auth = authFor(ctx);
    const key = await generatePlayerKey();
    const session = await createAgentSession({
      auth,
      agentId: "grommet",
      agentSecret: secret,
      secret: key.secret,
      publicKey: key.publicKey,
    });
    const now = Date.now();
    const privateKey = createPrivateKey({
      key: Buffer.concat([
        Buffer.from("302e020100300506032b657004220420", "hex"),
        Buffer.from(key.secret, "base64url"),
      ]),
      format: "der",
      type: "pkcs8",
    });
    const signature = signMessage(privateKey, "agent-scope-probe");
    const routes = [
      ["/world/state", "state"],
      ["/world/profile", "profile-update"],
      ["/world/profile/delete", "profile-delete"],
      ["/world/journal", "journal-add"],
      ["/world/journal/delete", "journal-delete"],
      ["/world/construction/place", "construction-place"],
      ["/world/construction/remove", "construction-remove"],
      ["/world/construction/undo", "construction-undo"],
      ["/world/scenario/interact", "scenario-interact"],
      ["/world/mine/act", "mine-act"],
      ["/world/pit/act", "pit-act"],
      ["/world/public-works/act", "public-works-act"],
    ];
    for (const [path, action] of routes) {
      const res = await ctx.postJson(path, {
        credential: session.credential,
        issuedAt: now,
        signature,
        action,
        payload: {},
      });
      assert.equal(res.status, 403, `${path} denies agents`);
      assert.equal((await res.json()).error, "agent_scope_denied", `${path} error code`);
    }
    const hive = await ctx.postJson("/hive/catalog", {
      credential: session.credential,
      issuedAt: now,
      signature,
      query: "",
    });
    assert.equal(hive.status, 403);
    assert.equal((await hive.json()).error, "agent_scope_denied");
    const works = await ctx.postJson("/works/issues", {
      credential: session.credential,
      issuedAt: now,
      signature,
      idempotencyKey: "a".repeat(16),
      submissionDigest: "b".repeat(43),
      submission: {},
    });
    assert.equal(works.status, 403);
    assert.equal((await works.json()).error, "agent_scope_denied");
    const listSignature = signMessage(
      privateKey,
      presenceListMessage(ctx.config.audience, session.payload.jti, now),
    );
    const presenceList = await ctx.postJson("/presence/list", {
      credential: session.credential,
      issuedAt: now,
      signature: listSignature,
    });
    assert.equal(presenceList.status, 403);
    assert.equal((await presenceList.json()).error, "agent_scope_denied");

    // The agent's own lifecycle remains allowed.
    const heartbeat = await sendPresenceHeartbeat({
      auth,
      secret: key.secret,
      credential: session.credential,
      credentialId: session.payload.jti,
      presenceId: "agent-scope-heartbeat",
      now,
    });
    assert.equal(heartbeat.ok, true);
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("human credentials cannot self-declare agent kind through presence bodies or signed claims", async () => {
  let now = 1_800_000_000_000;
  const { ctx } = await withAgents({}, { clock: () => now });
  try {
    const aliceKey = makeClientKey();
    const start = await ctx.startOAuth({ playerPublicKey: aliceKey.publicKeyRaw });
    const cb = await ctx.callback({ state: start.state, cookie: start.cookie, code: "allowed-code" });
    const ticket = ctx.parseFragment(cb.location).fragment.get("rivet_auth");
    const exchanged = await ctx.exchange(ticket, aliceKey);
    assert.equal(exchanged.res.status, 200);
    assert.equal(exchanged.data.kind, undefined);
    const credential = exchanged.data.credential;
    const payload = serverPayloadForTest(credential);
    assert.equal(payload.kind, undefined);
    assert.notEqual(payload.sub.startsWith("agent:"), true);

    const human = signMessage(
      aliceKey.privateKey,
      presenceHeartbeatMessage(
        ctx.config.audience,
        exchanged.data.credentialId,
        "human-tab-123456",
        now,
      ),
    );
    const res = await ctx.postJson("/presence/heartbeat", {
      credential,
      presenceId: "human-tab-123456",
      issuedAt: now,
      signature: human,
      kind: "agent",
      agentId: "grommet",
      residentId: "agent:grommet",
    });
    assert.equal(res.status, 200);
    const listed = ctx.service.presence.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].kind, "human");
    assert.equal(listed[0].displayName, "Alice");

    // Revoking an agent requires its own secret; a human's key/credential cannot.
    ctx.service.agents.create({ id: "grommet", displayName: "Grommet" });
    const badRevoke = await ctx.postJson("/agent/revoke", {
      agentId: "grommet",
      agentSecret: "c".repeat(43),
    });
    assert.equal(badRevoke.status, 401);
    assert.equal(ctx.service.agents.get("grommet").revoked, false);
  } finally {
    await ctx.close();
  }
});

test("agent revoke endpoint and client revoke stop refresh and presence", async () => {
  let now = 1_800_000_000_000;
  const { ctx } = await withAgents({}, { clock: () => now });
  try {
    const secret = ctx.service.agents.create({ id: "grommet", displayName: "Grommet" }).secret;
    const auth = authFor(ctx);
    const key = await generatePlayerKey();
    const session = await createAgentSession({
      auth,
      agentId: "grommet",
      agentSecret: secret,
      secret: key.secret,
      publicKey: key.publicKey,
      now,
    });
    const pausedKey = await generatePlayerKey();
    const pausedResult = await (async () => {
      // Create a second agent and pause it after session issuance.
      const second = ctx.service.agents.create({ id: "pausetest", displayName: "Pause Test" });
      const pausedSession = await createAgentSession({
        auth,
        agentId: "pausetest",
        agentSecret: second.secret,
        secret: pausedKey.secret,
        publicKey: pausedKey.publicKey,
        now,
      });
      ctx.service.agents.setPaused("pausetest", true);
      await assert.rejects(
        () => refreshSession({
          auth,
          secret: pausedKey.secret,
          publicKey: pausedKey.publicKey,
          refreshToken: pausedSession.refreshToken,
          now: now + 10,
        }),
        (error) => error.code === "agent_paused",
      );
      await assert.rejects(
        () => sendPresenceHeartbeat({
          auth,
          secret: pausedKey.secret,
          credential: pausedSession.credential,
          credentialId: pausedSession.payload.jti,
          presenceId: "agent-tab-paused",
          now: now + 20,
        }),
        (error) => error.code === "agent_paused",
      );
      return true;
    })();
    assert.equal(pausedResult, true);

    const result = await ctx.postJson("/agent/revoke", { agentId: "grommet", agentSecret: secret });
    assert.equal(result.status, 200);
    assert.equal(ctx.service.agents.get("grommet").revoked, true);
    await assert.rejects(
      () => refreshSession({
        auth,
        secret: key.secret,
        publicKey: key.publicKey,
        refreshToken: session.refreshToken,
        now: now + 10,
      }),
      (error) => error.code === "invalid_session",
    );
    await assert.rejects(
      () => createAgentSession({
        auth,
        agentId: "grommet",
        agentSecret: secret,
        secret: key.secret,
        publicKey: key.publicKey,
        now: now + 10,
      }),
      (error) => error.code === "agent_revoked",
    );
  } finally {
    await ctx.close();
  }
});

function serverPayloadForTest(credential) {
  const payload = credential.split(".")[1];
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
}
