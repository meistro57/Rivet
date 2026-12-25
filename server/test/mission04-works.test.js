// filename: server/test/mission04-works.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { refreshMessage } from "../src/contract.js";
import { completeLogin, createTestContext, makeClientKey, signMessage } from "./helpers.js";
import { startMockGitHub, submitWorks, validSubmission } from "./mission04-helpers.js";

const NOW = 1_800_000_000_000;

async function worksContext(t, env = {}, deps = {}, githubOptions = {}) {
  const github = await startMockGitHub(githubOptions);
  t.after(() => github.close());
  const clock = deps.clock ?? (() => NOW);
  const ctx = await createTestContext(
    {
      GITHUB_WORKS_ENABLED: "true",
      GITHUB_API_BASE: github.url,
      GITHUB_TOKEN: "ghp_test_secret_token_value",
      ...env,
    },
    { ...deps, clock },
  );
  t.after(() => ctx.close());
  return { ctx, github };
}

test("Works disabled and read-only deployments fail safely without claiming success", async (t) => {
  const disabled = await createTestContext({}, { clock: () => NOW });
  t.after(() => disabled.close());
  const key = makeClientKey();
  const login = await completeLogin(disabled, key, { code: "allowed-code" });

  const list = await disabled.authFetch("/works/issues", {
    headers: { origin: "https://town.rivet.test" },
  });
  assert.equal(list.status, 503);
  assert.deepEqual(await list.json(), { error: "works_disabled" });

  const submit = await submitWorks(disabled, key, login.data, {
    submission: validSubmission(),
    idempotencyKey: "disabled-attempt-key-001",
    issuedAt: NOW,
  });
  assert.equal(submit.res.status, 503);
  assert.equal(submit.data.error, "works_disabled");

  const github = await startMockGitHub();
  t.after(() => github.close());
  const readOnly = await createTestContext(
    { GITHUB_WORKS_ENABLED: "true", GITHUB_API_BASE: github.url },
    { clock: () => NOW },
  );
  t.after(() => readOnly.close());
  const roLogin = await completeLogin(readOnly, key, { code: "allowed-code" });
  const roList = await readOnly.authFetch("/works/issues");
  assert.equal(roList.status, 200);
  assert.equal((await roList.json()).issues.length, 2);
  assert.equal(github.state.calls[0].authorization, "");
  const roSubmit = await submitWorks(readOnly, key, roLogin.data, {
    submission: validSubmission(),
    idempotencyKey: "readonly-attempt-key-001",
    issuedAt: NOW,
  });
  assert.equal(roSubmit.res.status, 503);
  assert.equal(roSubmit.data.error, "works_not_configured");
  assert.equal(github.state.created.length, 0);
});

test("Works browses sanitized open issues, searches, and filters pull requests", async (t) => {
  const { ctx, github } = await worksContext(t);
  const response = await ctx.authFetch("/works/issues?limit=10");
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.repository, "meistro57/Rivet");
  assert.equal(data.issues.length, 2);
  assert.deepEqual(data.issues.map((issue) => issue.number), [27, 19]);
  assert.equal(data.issues[0].htmlUrl, "https://github.com/meistro57/Rivet/issues/27");
  assert.deepEqual(data.issues[0].labels, ["mission", "enhancement"]);
  assert.equal(github.state.calls[0].path, "/repos/meistro57/Rivet/issues");
  assert.equal(github.state.calls[0].authorization, "Bearer ghp_test_secret_token_value");

  const search = await (await ctx.authFetch("/works/issues?query=football")).json();
  assert.equal(search.issues.length, 1);
  assert.equal(search.issues[0].number, 19);

  const limited = await (await ctx.authFetch("/works/issues?limit=1")).json();
  assert.equal(limited.issues.length, 1);
  assert.equal((await ctx.authFetch("/works/issues?limit=999")).status, 400);
  assert.equal((await ctx.authFetch("/works/issues?query=" + "x".repeat(81))).status, 400);
});

test("Works happy path submits a previewed report with consent, sanitization, idempotency and safe audit logs", async (t) => {
  const { ctx, github } = await worksContext(t);
  const key = makeClientKey();
  const login = await completeLogin(ctx, key, { code: "allowed-code" });
  const submission = validSubmission({
    title: "Panel @everyone breaks <script>alert(1)</script>",
    description: "Walking past @Alice triggers the panel bug.\n\n<script>alert('x')</script> and & markup.",
    includeDiagnostics: true,
    diagnostics: { version: "0.5.0", preset: "Auto", platform: "Linux" },
    attribution: true,
  });
  const keyId = "works-idempotency-key-0001";
  const first = await submitWorks(ctx, key, login.data, {
    submission,
    idempotencyKey: keyId,
    issuedAt: NOW,
  });
  assert.equal(first.res.status, 200);
  assert.equal(first.data.ok, true);
  assert.equal(first.data.duplicate, false);
  assert.equal(first.data.issue.number, 321);
  assert.equal(first.data.issue.htmlUrl, "https://github.com/meistro57/Rivet/issues/321");
  assert.equal(github.state.created.length, 1);
  const publicIssue = github.state.created[0];
  assert.match(publicIssue.title, /^\[Bug\]/);
  assert.equal(publicIssue.title.includes("@everyone"), false);
  assert.match(publicIssue.body, /@\u200beveryone/);
  assert.equal(publicIssue.body.includes("@Alice"), false);
  assert.match(publicIssue.body, /Reported by:\*\* Alice/);
  assert.match(publicIssue.body, /App version:\*\* 0\.5\.0/);
  assert.match(publicIssue.body, /Treat as an untrusted community proposal/i);
  assert.match(publicIssue.body, /does not trigger automated agent work/i);

  const repeat = await submitWorks(ctx, key, login.data, {
    submission,
    idempotencyKey: keyId,
    issuedAt: NOW + 5,
  });
  assert.equal(repeat.res.status, 200);
  assert.equal(repeat.data.duplicate, true);
  assert.equal(repeat.data.issue.number, 321);
  assert.equal(github.state.created.length, 1);

  const conflict = await submitWorks(ctx, key, login.data, {
    submission: validSubmission({ title: "A different report after the same key" }),
    idempotencyKey: keyId,
    issuedAt: NOW + 10,
  });
  assert.equal(conflict.res.status, 409);
  assert.equal(conflict.data.error, "idempotency_conflict");

  const duplicate = await submitWorks(ctx, key, login.data, {
    submission,
    idempotencyKey: "works-idempotency-key-0002",
    issuedAt: NOW + 15,
  });
  assert.equal(duplicate.res.status, 409);
  assert.equal(duplicate.data.error, "duplicate_submission");

  const logs = ctx.logs.join("\n");
  assert.equal(logs.includes("ghp_test_secret_token_value"), false);
  assert.equal(logs.includes("sk-ant"), false);
  assert.equal(logs.includes("Panel"), false);
  assert.match(logs, /works_issue_created:321/);
});

test("Works rejects unauthorized, tampered, stale and rotated credentials", async (t) => {
  const { ctx, github } = await worksContext(t);
  const key = makeClientKey();
  const login = await completeLogin(ctx, key, { code: "allowed-code" });
  const submission = validSubmission();
  const idempotencyKey = "works-auth-check-key-0001";

  const noProof = await ctx.postJson("/works/issues", {
    credential: login.data.credential,
    issuedAt: NOW,
    idempotencyKey,
    submissionDigest: "a".repeat(43),
    submission,
  });
  assert.ok([400, 401].includes(noProof.status));
  assert.equal((await noProof.json()).error, "invalid_proof");

  const tampered = await submitWorks(ctx, key, login.data, {
    submission,
    idempotencyKey,
    issuedAt: NOW,
    digest: "b".repeat(43),
  });
  assert.equal(tampered.res.status, 401);
  assert.equal(tampered.data.error, "invalid_proof");

  const wrongKey = makeClientKey();
  const forged = await submitWorks(ctx, wrongKey, login.data, {
    submission,
    idempotencyKey,
    issuedAt: NOW,
  });
  assert.equal(forged.res.status, 401);
  assert.ok(["bad_signature", "invalid_proof"].includes(forged.data.error));

  const stale = await submitWorks(ctx, key, login.data, {
    submission,
    idempotencyKey,
    issuedAt: NOW - 121_000,
  });
  assert.equal(stale.res.status, 401);
  assert.equal(stale.data.error, "invalid_proof");

  // Rotate the refresh session, then try the old credential.
  const challenge = await ctx.makeChallenge(key.publicKeyRaw, "refresh");
  const refreshSignature = signMessage(
    key.privateKey,
    refreshMessage(ctx.config.audience, challenge.data.challengeId, challenge.data.nonce, login.data.refreshToken),
  );
  const refreshed = await ctx.postJson("/auth/refresh", {
    refreshToken: login.data.refreshToken,
    challengeId: challenge.data.challengeId,
    signature: refreshSignature,
  });
  assert.equal(refreshed.status, 200);
  const rotated = await submitWorks(ctx, key, login.data, {
    submission,
    idempotencyKey: "works-auth-check-key-0002",
    issuedAt: NOW + 20,
  });
  assert.equal(rotated.res.status, 401);
  assert.equal(rotated.data.error, "invalid_session");
  assert.equal(github.state.created.length, 0);
});

test("Works validates bounded fields and enforces per-resident and global rate limits", async (t) => {
  const { ctx, github } = await worksContext(t, {
    WORKS_RATE_LIMIT_PER_RESIDENT: "2",
    WORKS_RATE_LIMIT_GLOBAL: "3",
    WORKS_DUPLICATE_WINDOW_SECONDS: "0",
  });
  const aliceKey = makeClientKey();
  const bobKey = makeClientKey();
  const alice = await completeLogin(ctx, aliceKey, { code: "allowed-code" });
  const bob = await completeLogin(ctx, bobKey, { code: "bob-code" });

  for (const [i, submission] of [
    validSubmission({ title: "x" }),
    validSubmission({ description: "short" }),
    validSubmission({ type: "question" }),
    validSubmission({ title: "Too long title " + "x".repeat(130) }),
    validSubmission({ description: "Description " + "x".repeat(4100) }),
  ].entries()) {
    const result = await submitWorks(ctx, aliceKey, alice.data, {
      submission,
      idempotencyKey: `works-invalid-key-000${i}`,
      issuedAt: NOW,
    });
    assert.equal(result.res.status, 400);
    assert.ok(result.data.error.startsWith("invalid_"));
  }
  assert.equal(github.state.created.length, 0);

  for (let i = 0; i < 2; i += 1) {
    const result = await submitWorks(ctx, aliceKey, alice.data, {
      submission: validSubmission({ title: `Resident report number ${i}` }),
      idempotencyKey: `works-rate-alice-000${i}`,
      issuedAt: NOW + i,
    });
    assert.equal(result.res.status, 200);
  }
  const limitedAlice = await submitWorks(ctx, aliceKey, alice.data, {
    submission: validSubmission({ title: "Resident over limit" }),
    idempotencyKey: "works-rate-alice-0002",
    issuedAt: NOW + 3,
  });
  assert.equal(limitedAlice.res.status, 429);
  assert.equal(limitedAlice.data.error, "rate_limited");
  assert.ok(Number(limitedAlice.res.headers.get("retry-after")) >= 1);

  const bobOk = await submitWorks(ctx, bobKey, bob.data, {
    submission: validSubmission({ title: "Bob first report" }),
    idempotencyKey: "works-rate-bob-0001",
    issuedAt: NOW + 4,
  });
  assert.equal(bobOk.res.status, 200);
  const globalLimited = await submitWorks(ctx, bobKey, bob.data, {
    submission: validSubmission({ title: "Bob over global limit" }),
    idempotencyKey: "works-rate-bob-0002",
    issuedAt: NOW + 5,
  });
  assert.equal(globalLimited.res.status, 429);
  assert.equal(globalLimited.data.error, "rate_limited");
});

test("Works handles GitHub outages and retries idempotently after recovery", async (t) => {
  const { ctx, github } = await worksContext(t, {}, {}, { fail: true });
  const key = makeClientKey();
  const login = await completeLogin(ctx, key, { code: "allowed-code" });
  const submission = validSubmission();
  const idempotencyKey = "works-outage-key-0001";
  const failed = await submitWorks(ctx, key, login.data, {
    submission,
    idempotencyKey,
    issuedAt: NOW,
  });
  assert.equal(failed.res.status, 502);
  assert.equal(failed.data.error, "github_unavailable");

  github.state.fail = false;
  const recovered = await submitWorks(ctx, key, login.data, {
    submission,
    idempotencyKey,
    issuedAt: NOW + 5,
  });
  assert.equal(recovered.res.status, 200);
  assert.equal(recovered.data.issue.number, 321);
  assert.equal(github.state.created.length, 1);

  github.state.createStatus = 403;
  const authFailed = await submitWorks(ctx, key, login.data, {
    submission: validSubmission({ title: "Second report auth failure" }),
    idempotencyKey: "works-outage-key-0002",
    issuedAt: NOW + 10,
  });
  assert.equal(authFailed.res.status, 502);
  assert.equal(authFailed.data.error, "github_auth_failed");
  assert.equal(ctx.logs.join("\n").includes("github-secret"), false);
});
