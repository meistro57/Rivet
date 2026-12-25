// filename: server/test/mission04-helpers.js
// Shared helpers for Mission 04 integration tests.

import { hiveCatalogMessage, worksSubmitMessage } from "../src/contract.js";
import { worksSubmissionDigest } from "../src/works.js";
import { signMessage } from "./helpers.js";

export async function hiveCatalog(ctx, clientKey, loginData, body = {}, options = {}) {
  const issuedAt = options.issuedAt ?? 1_800_000_000_000;
  const signature = signMessage(
    clientKey.privateKey,
    hiveCatalogMessage(ctx.config.audience, loginData.credentialId, issuedAt),
  );
  const res = await ctx.postJson(
    "/hive/catalog",
    { credential: loginData.credential, issuedAt, signature, ...body },
    options,
  );
  const data = await res.json().catch(() => null);
  return { res, data };
}

export async function submitWorks(
  ctx,
  clientKey,
  loginData,
  { submission, idempotencyKey, issuedAt, digest, signature, ...rest } = {},
  options = {},
) {
  const at = issuedAt ?? 1_800_000_000_000;
  const finalDigest = digest ?? worksSubmissionDigest(submission);
  const finalSignature =
    signature ??
    signMessage(
      clientKey.privateKey,
      worksSubmitMessage(
        ctx.config.audience,
        loginData.credentialId,
        at,
        idempotencyKey,
        finalDigest,
      ),
    );
  const res = await ctx.postJson(
    "/works/issues",
    {
      credential: loginData.credential,
      issuedAt: at,
      signature: finalSignature,
      idempotencyKey,
      submissionDigest: finalDigest,
      submission,
      ...rest,
    },
    options,
  );
  const data = await res.json().catch(() => null);
  return { res, data };
}

export function validSubmission(overrides = {}) {
  return {
    type: "bug",
    title: "Table disappears near the market",
    description: "The market table flickers when walking past it from the square.",
    reproduction: "Walk to the market and look at the table.",
    expected: "The table stays visible.",
    actual: "It flickers for a frame.",
    includeDiagnostics: false,
    diagnostics: { version: "", preset: "", platform: "" },
    attribution: false,
    ...overrides,
  };
}

export async function startMockGitHub({
  createStatus = 201,
  listStatus = 200,
  createdNumber = 321,
  fail = false,
} = {}) {
  const state = {
    calls: [],
    createStatus,
    listStatus,
    fail,
    issues: [
      {
        number: 27,
        title: "Mission 04 — Meistro's Circus",
        state: "open",
        labels: [{ name: "mission" }, { name: "enhancement" }],
        html_url: "https://github.com/meistro57/Rivet/issues/27",
        updated_at: "2026-12-25T06:25:34Z",
      },
      {
        number: 19,
        title: "Shared football scoring",
        state: "open",
        labels: [],
        html_url: "https://github.com/meistro57/Rivet/issues/19",
        updated_at: "2026-12-20T06:25:34Z",
      },
      {
        number: 99,
        title: "A pull request should be filtered",
        state: "open",
        labels: [],
        html_url: "https://github.com/meistro57/Rivet/pull/99",
        pull_request: { url: "https://api.github.com/repos/meistro57/Rivet/pulls/99" },
      },
    ],
    created: [],
  };
  const server = await import("node:http").then(({ default: http }) => http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const url = new URL(req.url, "http://127.0.0.1");
    state.calls.push({
      method: req.method,
      path: url.pathname,
      query: url.search,
      authorization: req.headers.authorization ?? "",
      body: bodyText,
    });
    const send = (status, body) => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body));
    };
    if (state.fail) return send(502, { message: "simulated failure" });
    if (req.method === "GET" && url.pathname === "/repos/meistro57/Rivet/issues") {
      if (state.listStatus !== 200) return send(state.listStatus, { message: "list failed" });
      return send(200, state.issues);
    }
    if (req.method === "POST" && url.pathname === "/repos/meistro57/Rivet/issues") {
      if (state.createStatus !== 201) {
        return send(state.createStatus, { message: "create failed" });
      }
      const parsed = JSON.parse(bodyText || "{}");
      state.created.push(parsed);
      return send(201, {
        number: createdNumber,
        html_url: `https://github.com/meistro57/Rivet/issues/${createdNumber}`,
        title: parsed.title,
        state: "open",
      });
    }
    return send(404, { message: "not found" });
  }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    state,
    close() {
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
