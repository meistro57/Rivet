// filename: server/test/v080-agent-runner-hardening.test.js
// Runner origin pinning, one-time credential injection, token separation,
// Host/Origin/content-type checks and bounded operator/action requests.

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifyRunnerRoute,
  createRunnerApiHandler,
  injectInitialSave,
  loadRunnerToken,
  normalizeDeployment,
  storageKeyFor,
  trustedDocumentResponseOk,
  validateRunnerTokens,
} from "../../scripts/agent-runner-security.mjs";

const AUTH = {
  AUTH_BASE_URL: "https://auth.example.com",
  RETURN_URL: "https://town.example.com/Rivet/",
};
const ACTION_TOKEN = "A".repeat(43);
const OPERATOR_TOKEN = "B".repeat(43);

test("runner deployment pinning rejects wrong origins, paths and insecure URLs", () => {
  const deployment = normalizeDeployment("https://town.example.com/Rivet/", AUTH);
  assert.equal(deployment.townOrigin, "https://town.example.com");
  assert.equal(deployment.townPath, "/Rivet/");
  assert.equal(deployment.authOrigin, "https://auth.example.com");
  assert.equal(storageKeyFor("https://town.example.com/Rivet/index.html"), "rivet:/Rivet/");
  assert.throws(
    () => normalizeDeployment("https://evil.example.com/Rivet/", AUTH),
    (error) => error.code === "deployment_mismatch",
  );
  assert.throws(
    () => normalizeDeployment("https://town.example.com/Other/", AUTH),
    (error) => error.code === "deployment_mismatch",
  );
  assert.throws(
    () => normalizeDeployment("http://town.example.com/Rivet/", AUTH),
    (error) => error.code === "town_url_insecure",
  );
  assert.throws(
    () => normalizeDeployment("https://town.example.com/Rivet/", { ...AUTH, RETURN_URL: "" }),
    (error) => error.code === "deployment_mismatch",
  );
  assert.equal(storageKeyFor("http://localhost:8000/"), "rivet:/");
});

test("runner route decisions pin the main document, block foreign frames and inject once", () => {
  const deployment = normalizeDeployment("https://town.example.com/Rivet/", AUTH);
  const classify = (input) => classifyRunnerRoute({ deployment, ...input });
  assert.equal(classify({ url: "https://town.example.com/Rivet/", isNavigation: true }), "inject");
  assert.equal(
    classify({ url: "https://town.example.com/Rivet/", isNavigation: true, injected: true }),
    "continue",
  );
  assert.equal(classify({ url: "https://town.example.com/Rivet/index.html", isNavigation: true }), "inject");
  assert.equal(
    classify({ url: "https://evil.example/Rivet/", isNavigation: true }),
    "block",
  );
  assert.equal(
    classify({ url: "https://town.example.com/Rivet/", method: "POST", isNavigation: true }),
    "block",
  );
  assert.equal(
    classify({ url: "https://town.example.com/Rivet/", isSubframe: true }),
    "block",
  );
  assert.equal(classify({ url: "https://town.example.com/js/main.js" }), "continue");
  assert.equal(classify({ url: "https://auth.example.com/auth/refresh" }), "continue");
  assert.equal(classify({ url: "https://exfil.example/collect" }), "block");
  assert.equal(classify({ url: "data:image/svg+xml,<svg/>" }), "continue");

  assert.equal(
    trustedDocumentResponseOk(
      {
        requestUrl: "https://town.example.com/Rivet/",
        responseUrl: "https://town.example.com/Rivet/",
        status: 200,
        contentType: "text/html; charset=utf-8",
      },
      deployment,
    ),
    true,
  );
  for (const bad of [
    { responseUrl: "https://evil.example/Rivet/", status: 200, contentType: "text/html" },
    { responseUrl: "https://town.example.com/Rivet/", status: 302, contentType: "text/html" },
    { responseUrl: "https://town.example.com/Rivet/", status: 200, contentType: "application/json" },
  ]) {
    assert.equal(
      trustedDocumentResponseOk(
        { requestUrl: "https://town.example.com/Rivet/", ...bad },
        deployment,
      ),
      false,
    );
  }
});

test("initial save injection is escaped and intended for one trusted document", () => {
  const html =
    '<!DOCTYPE html><html><head><title>Rivet</title></head><body><canvas id="view"></canvas></body></html>';
  const save = {
    discord: {
      secret: "player-secret",
      publicKey: "public-key",
      refreshToken: "refresh-token",
      resident: { id: "agent:grommet", displayName: "</script><script>evil()</script>" },
    },
    agent: { paused: true, patrol: false },
  };
  const injected = injectInitialSave(html, { storageKey: "rivet:/Rivet/", save });
  assert.ok(injected.indexOf("<script>") < injected.indexOf("</head>"));
  assert.ok(injected.includes('localStorage.setItem("rivet:/Rivet/"'));
  assert.ok(injected.includes("player-secret"));
  assert.ok(injected.includes('\\"paused\\":true'));
  assert.equal(injected.includes("</script><script>evil()"), false);
  assert.equal((injected.match(/<\/script>/g) ?? []).length, 1);
  const second = injectInitialSave(html, { storageKey: "rivet:/Rivet/", save });
  assert.equal(second, injected, "pure helper is deterministic; the runner injects only once per load");
});

test("runner tokens are strong, distinct and loadable from a private file", () => {
  assert.deepEqual(validateRunnerTokens({ actionToken: ACTION_TOKEN, operatorToken: OPERATOR_TOKEN }), {
    actionToken: ACTION_TOKEN,
    operatorToken: OPERATOR_TOKEN,
  });
  assert.throws(
    () => validateRunnerTokens({ actionToken: "short", operatorToken: OPERATOR_TOKEN }),
    (error) => error.code === "invalid_runner_token",
  );
  assert.throws(
    () => validateRunnerTokens({ actionToken: `${"A".repeat(31)} `, operatorToken: OPERATOR_TOKEN }),
    (error) => error.code === "invalid_runner_token",
  );
  assert.throws(
    () => validateRunnerTokens({ actionToken: ACTION_TOKEN, operatorToken: ACTION_TOKEN }),
    (error) => error.code === "reused_runner_token",
  );
  const dir = mkdtempSync(join(tmpdir(), "rivet-runner-token-"));
  try {
    const file = join(dir, "action.token");
    writeFileSync(file, `${ACTION_TOKEN}\n`, { mode: 0o600 });
    assert.equal(
      loadRunnerToken({ label: "Action", filePath: file }),
      ACTION_TOKEN,
    );
    assert.equal(
      loadRunnerToken({ label: "Action", value: ` ${OPERATOR_TOKEN} `, filePath: file }),
      OPERATOR_TOKEN,
    );
    assert.throws(
      () => loadRunnerToken({ label: "Action", filePath: join(dir, "missing.token") }),
      (error) => error.code === "missing_runner_token",
    );
    assert.throws(
      () => loadRunnerToken({ label: "Action" }),
      (error) => error.code === "missing_runner_token",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function startApi(overrides = {}) {
  const state = {
    connected: true,
    actions: [],
    commands: [],
    shutdowns: 0,
  };
  let port = 0;
  let server;
  const manifest = { version: 1, actions: [{ name: "self" }] };
  const handler = createRunnerApiHandler({
    actionToken: ACTION_TOKEN,
    operatorToken: OPERATOR_TOKEN,
    host: "127.0.0.1",
    getPort: () => port,
    getHealth: async () => ({
      connected: state.connected,
      agent: state.connected ? { id: "grommet", label: "Grommet [AI]" } : null,
    }),
    getStatus: async () => (state.connected ? { state: "patrol", paused: false } : null),
    executeAction: async (input) => {
      state.actions.push(input);
      return { ok: true, echo: input };
    },
    operator: async (command) => {
      state.commands.push(command);
      if (command === "status") {
        return { ok: true, connected: state.connected, status: state.connected ? { state: "patrol" } : null };
      }
      if (command === "pause" || command === "resume") {
        return { ok: true, status: { paused: command === "pause" } };
      }
      if (command === "disconnect") return { ok: true, disconnected: true };
      if (command === "revoke") return { ok: true, revoked: true };
      return { ok: false, error: "unknown_operator_command" };
    },
    manifest,
    onShutdown: () => {
      state.shutdowns += 1;
    },
    maxActionBytes: 256,
    maxOperatorBytes: 128,
    ...overrides,
  });
  server = http.createServer(handler);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      resolve({
        state,
        port,
        manifest,
        call: ({ method = "GET", path = "/health", headers = {}, body } = {}) =>
          new Promise((resolveCall, rejectCall) => {
            const req = http.request(
              { host: "127.0.0.1", port, method, path, headers },
              (res) => {
                const chunks = [];
                res.on("data", (chunk) => chunks.push(chunk));
                res.on("end", () => {
                  const text = Buffer.concat(chunks).toString("utf8");
                  let data = null;
                  try {
                    data = text ? JSON.parse(text) : null;
                  } catch {
                    data = null;
                  }
                  resolveCall({ status: res.statusCode, headers: res.headers, data, text });
                });
              },
            );
            req.on("error", rejectCall);
            if (body !== undefined) req.write(body);
            req.end();
          }),
        close: () =>
          new Promise((resolveClose) => {
            server.closeAllConnections?.();
            server.close(() => resolveClose());
          }),
      });
    });
  });
}

const jsonPost = (path, body, token, extra = {}) => {
  const text = JSON.stringify(body);
  return {
    method: "POST",
    path,
    headers: {
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(text)),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...extra,
    },
    body: text,
  };
};

test("runner API requires tokens, separates action/operator authority and checks Host/Origin/content-type", async (t) => {
  const api = await startApi();
  t.after(() => api.close());

  for (const req of [
    { path: "/health" },
    { path: "/status" },
    { path: "/manifest" },
    jsonPost("/action", { action: "self" }, null),
    jsonPost("/operator", { command: "status" }, null),
  ]) {
    const res = await api.call(req);
    assert.equal(res.status, 401, `${req.path} requires a token`);
    assert.equal(res.data.error, "missing_token");
  }
  const wrong = await api.call({
    method: "GET",
    path: "/health",
    headers: { authorization: `Bearer ${"C".repeat(43)}` },
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.error, "invalid_token");

  const operatorRouteWithAction = await api.call(
    jsonPost("/operator", { command: "pause" }, ACTION_TOKEN),
  );
  assert.equal(operatorRouteWithAction.status, 403);
  assert.equal(operatorRouteWithAction.data.error, "operator_token_required");
  assert.equal(api.state.commands.length, 0, "action token cannot invoke operator");

  const actionWithOperator = await api.call(jsonPost("/action", { action: "self" }, OPERATOR_TOKEN));
  assert.equal(actionWithOperator.status, 403);
  assert.equal(actionWithOperator.data.error, "action_token_required");
  assert.equal(api.state.actions.length, 0, "operator token is not an action credential");

  const evilOrigin = await api.call({
    method: "GET",
    path: "/health",
    headers: {
      authorization: `Bearer ${ACTION_TOKEN}`,
      origin: "https://evil.example",
    },
  });
  assert.equal(evilOrigin.status, 403);
  assert.equal(evilOrigin.data.error, "origin_not_allowed");

  const crossSite = await api.call({
    method: "GET",
    path: "/health",
    headers: {
      authorization: `Bearer ${ACTION_TOKEN}`,
      "sec-fetch-site": "cross-site",
    },
  });
  assert.equal(crossSite.status, 403);
  assert.equal(crossSite.data.error, "origin_not_allowed");

  const wrongHost = await api.call({
    method: "GET",
    path: "/health",
    headers: {
      authorization: `Bearer ${ACTION_TOKEN}`,
      host: "evil.example",
    },
  });
  assert.equal(wrongHost.status, 403);
  assert.equal(wrongHost.data.error, "host_not_allowed");

  const wrongType = await api.call({
    method: "POST",
    path: "/action",
    headers: {
      authorization: `Bearer ${ACTION_TOKEN}`,
      "content-type": "text/plain",
      "content-length": "2",
    },
    body: "{}",
  });
  assert.equal(wrongType.status, 415);
  assert.equal(wrongType.data.error, "unsupported_media_type");

  const noLength = await api.call({
    method: "POST",
    path: "/action",
    headers: {
      authorization: `Bearer ${ACTION_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ action: "self" }),
  });
  assert.equal(noLength.status, 411);
  assert.equal(noLength.data.error, "length_required");

  const tooLarge = await api.call(
    jsonPost("/action", { action: "self", padding: "x".repeat(300) }, ACTION_TOKEN),
  );
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.data.error, "payload_too_large");

  const badJson = await api.call({
    method: "POST",
    path: "/action",
    headers: {
      authorization: `Bearer ${ACTION_TOKEN}`,
      "content-type": "application/json",
      "content-length": "3",
    },
    body: "{x}",
  });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.data.error, "invalid_json");

  const arrayJson = await api.call({
    method: "POST",
    path: "/action",
    headers: {
      authorization: `Bearer ${ACTION_TOKEN}`,
      "content-type": "application/json",
      "content-length": "2",
    },
    body: "[]",
  });
  assert.equal(arrayJson.status, 400);
  assert.equal(arrayJson.data.error, "invalid_json");

  const wrongMethod = await api.call({
    method: "GET",
    path: "/action",
    headers: { authorization: `Bearer ${ACTION_TOKEN}` },
  });
  assert.equal(wrongMethod.status, 405);

  const unknown = await api.call({
    method: "GET",
    path: "/nope",
    headers: { authorization: `Bearer ${ACTION_TOKEN}` },
  });
  assert.equal(unknown.status, 404);

  const oversizedOperator = await api.call(
    jsonPost("/operator", { command: "status", padding: "x".repeat(200) }, OPERATOR_TOKEN),
  );
  assert.equal(oversizedOperator.status, 413);

  const unknownCommand = await api.call(jsonPost("/operator", { command: "launch" }, OPERATOR_TOKEN));
  assert.equal(unknownCommand.status, 400);
  assert.equal(unknownCommand.data.error, "unknown_operator_command");
});

test("runner API serves actual connection health, scoped actions and operator controls", async (t) => {
  const api = await startApi();
  t.after(() => api.close());
  const auth = (token) => ({ authorization: `Bearer ${token}` });

  let health = await api.call({ method: "GET", path: "/health", headers: auth(ACTION_TOKEN) });
  assert.equal(health.status, 200);
  assert.deepEqual(health.data, {
    ok: true,
    connected: true,
    agent: { id: "grommet", label: "Grommet [AI]" },
  });

  const status = await api.call({ method: "GET", path: "/status", headers: auth(ACTION_TOKEN) });
  assert.equal(status.status, 200);
  assert.equal(status.data.ok, true);
  assert.equal(status.data.connected, true);
  assert.deepEqual(status.data.status, { state: "patrol", paused: false });

  const manifest = await api.call({ method: "GET", path: "/manifest", headers: auth(ACTION_TOKEN) });
  assert.equal(manifest.status, 200);
  assert.deepEqual(manifest.data, api.manifest);

  const action = await api.call(jsonPost("/action", { action: "wave" }, ACTION_TOKEN));
  assert.equal(action.status, 200);
  assert.deepEqual(action.data, { ok: true, echo: { action: "wave" } });
  assert.deepEqual(api.state.actions, [{ action: "wave" }]);

  const paused = await api.call(jsonPost("/operator", { command: "pause" }, OPERATOR_TOKEN));
  assert.equal(paused.status, 200);
  assert.deepEqual(paused.data.status, { paused: true });
  const operatorStatus = await api.call(jsonPost("/operator", { command: "status" }, OPERATOR_TOKEN));
  assert.equal(operatorStatus.data.ok, true);
  assert.equal(operatorStatus.data.connected, true);

  const revoked = await api.call(jsonPost("/operator", { command: "revoke" }, OPERATOR_TOKEN));
  assert.equal(revoked.status, 200);
  assert.equal(revoked.data.revoked, true);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(api.state.shutdowns, 1, "revoke requests runner shutdown after response");

  const disconnected = await api.call(jsonPost("/operator", { command: "disconnect" }, OPERATOR_TOKEN));
  assert.equal(disconnected.status, 200);
  assert.equal(disconnected.data.disconnected, true);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(api.state.shutdowns, 2, "disconnect requests runner shutdown after response");

  api.state.connected = false;
  health = await api.call({ method: "GET", path: "/health", headers: auth(ACTION_TOKEN) });
  assert.deepEqual(health.data, { ok: true, connected: false });
  const unavailable = await api.call({ method: "GET", path: "/status", headers: auth(ACTION_TOKEN) });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.data.error, "not_connected");
});

test("runner API refuses non-loopback binding and weak token reuse", () => {
  const base = {
    actionToken: ACTION_TOKEN,
    operatorToken: OPERATOR_TOKEN,
    getPort: () => 8791,
    getHealth: async () => ({ connected: false }),
    getStatus: async () => null,
    executeAction: async () => ({ ok: true }),
    operator: async () => ({ ok: true }),
    manifest: {},
  };
  assert.throws(
    () => createRunnerApiHandler({ ...base, host: "0.0.0.0" }),
    (error) => error.code === "non_loopback_api",
  );
  assert.throws(
    () => createRunnerApiHandler({ ...base, host: "127.0.0.1", operatorToken: ACTION_TOKEN }),
    (error) => error.code === "reused_runner_token",
  );
});
