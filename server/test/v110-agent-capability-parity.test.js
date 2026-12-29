// filename: server/test/v110-agent-capability-parity.test.js
// The capability list lives in three places: the controller, the server registry
// and the credential check every browser runs. If they disagree, granting a new
// capability signs the resident out of town, so keep all three in step.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestContext } from "./helpers.js";
import { AGENT_ACTIONS as SERVER_ACTIONS } from "../src/agents.js";
import { AGENT_ACTIONS } from "../../js/agent-core.js";
import { AGENT_CAPABILITIES, createAgentSession, generatePlayerKey, refreshSession, verifyCredential } from "../../js/discord-auth.js";
import { AGENT_TOOL_MANIFEST } from "../../js/agent-protocol.js";

test("controller, server, credential check and manifest list the same capabilities", () => {
  assert.deepEqual([...AGENT_CAPABILITIES], [...AGENT_ACTIONS]);
  assert.deepEqual([...SERVER_ACTIONS], [...AGENT_ACTIONS]);
  assert.deepEqual(AGENT_TOOL_MANIFEST.actions.map((tool) => tool.name), [...AGENT_ACTIONS]);
});

test("a resident granted every capability signs in, renews and is accepted by other browsers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rivet-agent-parity-"));
  const ctx = await createTestContext({ AGENTS_ENABLED: "true", AGENTS_FILE: join(dir, "agents.json"), RATE_LIMIT_MAX: "1000" });
  try {
    const { secret } = ctx.service.agents.create({ id: "grommet", displayName: "Grommet", capabilities: [...SERVER_ACTIONS] });
    const auth = { AUTH_BASE_URL: ctx.authServer.url, ISSUER: ctx.config.issuer, AUDIENCE: ctx.config.audience, ISSUER_KEY_ID: ctx.config.signingKeyId, ISSUER_PUBLIC_KEY: ctx.config.signingKey.publicKeyRaw };
    const key = await generatePlayerKey();
    const session = await createAgentSession({ auth, agentId: "grommet", agentSecret: secret, secret: key.secret, publicKey: key.publicKey });
    assert.deepEqual([...session.capabilities].sort(), [...AGENT_ACTIONS].sort());
    const renewed = await refreshSession({ auth, secret: key.secret, publicKey: key.publicKey, refreshToken: session.refreshToken });
    // What another player's browser does when he walks in.
    const seen = await verifyCredential(renewed.credential, { issuer: auth.ISSUER, audience: auth.AUDIENCE, keyId: auth.ISSUER_KEY_ID, publicKey: auth.ISSUER_PUBLIC_KEY, expectedPlayerPublicKey: key.publicKey });
    assert.ok(seen.capabilities.includes("jump") && seen.capabilities.includes("interact"));
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
