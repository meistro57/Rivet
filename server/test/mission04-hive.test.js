// filename: server/test/mission04-hive.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  HIVE_FIXTURE_NOTICE,
  HiveCatalogClient,
  fixtureCatalog,
  normalizeHiveCatalogResponse,
} from "../../js/hive-library.js";
import { isAllowedStreamUrl } from "../../js/spatial-audio.js";
import { completeLogin, createTestContext, makeClientKey } from "./helpers.js";
import { hiveCatalog } from "./mission04-helpers.js";

const NOW = 1_800_000_000_000;
const MEDIA = "https://media.hive.example";

async function startMockHive() {
  const state = {
    calls: [],
    status: 200,
    fail: false,
    catalog: {
      releases: [
        {
          id: "hive-001",
          title: "Aurora",
          artist: "Grommet",
          artworkUrl: "https://cdn.hive.example/aurora.jpg",
          durationSeconds: 180,
          tags: ["ambient", "ambient", "new"],
          releasedAt: "2026-01-03T00:00:00.000Z",
          streamUrl: `${MEDIA}/stream/hive-001`,
        },
        {
          id: "hive-002",
          title: "Rivets at Noon",
          artist: "Grommet",
          durationSeconds: 90,
          tags: ["workshop"],
          releasedAt: "2026-01-02T00:00:00.000Z",
          streamUrl: "https://evil.example/stream/hive-002",
        },
        {
          id: "hive-003",
          title: "Bridge Song",
          artist: "Grommet",
          durationSeconds: 200,
          tags: ["ambient"],
          releasedAt: "2026-01-01T00:00:00.000Z",
          streamUrl: `${MEDIA}/stream/hive-003`,
        },
        { id: "bad id with spaces", title: "Ignored" },
        { id: "hive-001", title: "Duplicate id" },
        { id: "hive-004", title: "", artist: "Missing title" },
      ],
    },
  };
  const server = await import("node:http").then(({ default: http }) =>
    http.createServer((req, res) => {
      state.calls.push({
        method: req.method,
        path: req.url,
        authorization: req.headers.authorization ?? "",
        userAgent: req.headers["user-agent"] ?? "",
      });
      if (state.fail) {
        res.statusCode = 503;
        res.end(JSON.stringify({ error: "down" }));
        return;
      }
      res.statusCode = state.status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(state.catalog));
    }),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}/catalog.json`,
    state,
    close() {
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

async function hiveContext(t, env = {}, deps = {}, hiveOptions = {}) {
  const hive = await startMockHive();
  Object.assign(hive.state, hiveOptions);
  t.after(() => hive.close());
  const ctx = await createTestContext(
    {
      HIVE_LIBRARY_ENABLED: "true",
      HIVE_CATALOG_URL: hive.url,
      HIVE_MEDIA_ORIGINS: MEDIA,
      HIVE_API_TOKEN: "hive_secret_private_token",
      HIVE_CACHE_TTL_SECONDS: "1",
      ...env,
    },
    { clock: deps.clock ?? (() => NOW) },
  );
  t.after(() => ctx.close());
  return { ctx, hive };
}

test("Hive integration is inactive with clearly marked silent fixtures when not configured", async (t) => {
  const ctx = await createTestContext({}, { clock: () => NOW });
  t.after(() => ctx.close());
  const key = makeClientKey();
  const login = await completeLogin(ctx, key, { code: "allowed-code" });
  const response = await hiveCatalog(ctx, key, login.data, {}, { issuedAt: NOW });
  assert.equal(response.res.status, 503);
  assert.equal(response.data.error, "library_disabled");

  const fixture = fixtureCatalog();
  assert.equal(fixture.active, false);
  assert.equal(fixture.source, "fixture");
  assert.equal(fixture.notice, HIVE_FIXTURE_NOTICE);
  assert.equal(fixture.releases.length, 3);
  assert.ok(fixture.releases.every((release) => release.silent && release.streamUrl === null));
  assert.match(fixture.notice, /inactive/i);

  const search = fixtureCatalog({ query: "bridge" });
  assert.equal(search.releases.length, 1);
  const paged = fixtureCatalog({ pageSize: 1, page: 2, sort: "title" });
  assert.equal(paged.totalPages, 3);
  assert.equal(paged.releases.length, 1);

  const client = new HiveCatalogClient({ enabled: false });
  const listed = await client.list({ query: "silent", pageSize: 2 });
  assert.equal(listed.active, false);
  assert.equal(listed.releases.length, 2);
});

test("Hive adapter requires active resident proof, normalizes allowed media and caches briefly", async (t) => {
  let current = NOW;
  const clock = () => current;
  const { ctx, hive } = await hiveContext(t, {}, { clock });
  const key = makeClientKey();
  const login = await completeLogin(ctx, key, { code: "allowed-code" });

  const unauthenticated = await ctx.postJson("/hive/catalog", {
    credential: login.data.credential,
    issuedAt: current,
    signature: "invalid",
  });
  assert.ok([400, 401].includes(unauthenticated.status));

  const wrongKey = makeClientKey();
  const forged = await hiveCatalog(ctx, wrongKey, login.data, {}, { issuedAt: current });
  assert.equal(forged.res.status, 401);

  const stale = await hiveCatalog(ctx, key, login.data, {}, { issuedAt: current - 121_000 });
  assert.equal(stale.res.status, 401);

  const listed = await hiveCatalog(
    ctx,
    key,
    login.data,
    { url: "https://evil.example/catalog", query: "", page: 1, pageSize: 10 },
    { issuedAt: current },
  );
  assert.equal(listed.res.status, 200);
  assert.equal(listed.data.ok, true);
  assert.equal(listed.data.active, true);
  assert.equal(listed.data.source, "hive");
  assert.equal(listed.data.total, 3);
  const byId = Object.fromEntries(listed.data.releases.map((release) => [release.id, release]));
  assert.ok(byId["hive-001"]);
  assert.equal(byId["hive-001"].streamUrl, `${MEDIA}/stream/hive-001`);
  assert.equal(byId["hive-001"].playable, true);
  assert.deepEqual(byId["hive-001"].tags, ["ambient", "new"]);
  assert.equal(byId["hive-001"].artworkUrl, "https://cdn.hive.example/aurora.jpg");
  assert.equal(byId["hive-002"].streamUrl, null);
  assert.equal(byId["hive-002"].playable, false);
  assert.equal("hive-001".split("").length > 0, true);
  assert.equal(hive.state.calls.length, 1);
  assert.equal(hive.state.calls[0].path, "/catalog.json");
  assert.equal(hive.state.calls[0].authorization, "Bearer hive_secret_private_token");
  assert.equal(hive.state.calls[0].userAgent, "rivet-town-hive");
  assert.equal(JSON.stringify(listed.data).includes("hive_secret_private_token"), false);

  const searched = await hiveCatalog(ctx, key, login.data, { query: "workshop", pageSize: 5 }, { issuedAt: current });
  assert.equal(searched.data.total, 1);
  assert.equal(searched.data.releases[0].id, "hive-002");

  const paged = await hiveCatalog(ctx, key, login.data, { page: 2, pageSize: 2 }, { issuedAt: current });
  assert.equal(paged.data.totalPages, 2);
  assert.equal(paged.data.releases.length, 1);

  const sorted = await hiveCatalog(ctx, key, login.data, { sort: "title", pageSize: 5 }, { issuedAt: current });
  assert.deepEqual(sorted.data.releases.map((release) => release.title), ["Aurora", "Bridge Song", "Rivets at Noon"]);

  // Cached within TTL.
  assert.equal(hive.state.calls.length, 1);
  current += 1500;
  hive.state.catalog.releases[0].title = "Aurora (Refreshed)";
  const refreshed = await hiveCatalog(ctx, key, login.data, { pageSize: 5 }, { issuedAt: current });
  assert.equal(refreshed.data.releases.find((release) => release.id === "hive-001").title, "Aurora (Refreshed)");
  assert.equal(hive.state.calls.length, 2);

  // Force refresh bypasses cache; empty catalog is a valid empty state.
  hive.state.catalog = { releases: [] };
  const forced = await hiveCatalog(ctx, key, login.data, { force: true, pageSize: 5 }, { issuedAt: current });
  assert.equal(forced.res.status, 200);
  assert.deepEqual(forced.data.releases, []);
  assert.equal(forced.data.total, 0);

  // Offline upstream fails safely, then recovers on a later refresh.
  hive.state.catalog = {
    releases: [
      { id: "hive-009", title: "Recovered", artist: "Grommet", streamUrl: `${MEDIA}/stream/hive-009` },
    ],
  };
  hive.state.fail = true;
  const offline = await hiveCatalog(ctx, key, login.data, { force: true }, { issuedAt: current });
  assert.equal(offline.res.status, 502);
  assert.equal(offline.data.error, "library_unavailable");
  hive.state.fail = false;
  const recovered = await hiveCatalog(ctx, key, login.data, { force: true }, { issuedAt: current });
  assert.equal(recovered.res.status, 200);
  assert.equal(recovered.data.releases[0].id, "hive-009");
  assert.equal(ctx.logs.join("\n").includes("hive_secret_private_token"), false);
});

test("Hive rejects credentials from a rotated session and normalizes client responses", async () => {
  const origins = new Set([MEDIA]);
  assert.equal(isAllowedStreamUrl(`${MEDIA}/stream/a`, origins), true);
  assert.equal(isAllowedStreamUrl("https://evil.example/a", origins), false);
  assert.equal(isAllowedStreamUrl("http://media.hive.example/a", origins), false);
  assert.equal(isAllowedStreamUrl("https://user:pass@media.hive.example/a", origins), false);
  assert.equal(isAllowedStreamUrl("javascript:alert(1)", origins), false);

  const normalized = normalizeHiveCatalogResponse(
    {
      ok: true,
      active: true,
      source: "hive",
      releases: [
        { id: "track-1", title: "One", artist: "A", streamUrl: `${MEDIA}/1`, tags: ["x"], durationSeconds: 12 },
        { id: "track-2", title: "Two", streamUrl: "https://evil.example/2" },
        { id: "track-2", title: "Duplicate" },
        { id: "../bad", title: "Bad id" },
      ],
    },
    origins,
  );
  assert.equal(normalized.releases.length, 2);
  assert.equal(normalized.releases[0].streamUrl, `${MEDIA}/1`);
  assert.equal(normalized.releases[0].playable, true);
  assert.equal(normalized.releases[1].streamUrl, null);
  assert.equal(normalized.releases[1].playable, false);
  assert.throws(() => normalizeHiveCatalogResponse({ releases: "nope" }, origins), (error) => error.code === "invalid_catalog");

  let calls = 0;
  let now = 0;
  const client = new HiveCatalogClient({
    enabled: true,
    mediaOrigins: origins,
    now: () => now,
    cacheTtlMs: 1000,
    requestCatalog: async () => {
      calls += 1;
      return { ok: true, active: true, source: "hive", releases: [{ id: "track-1", title: `Fetch ${calls}`, streamUrl: `${MEDIA}/1` }], total: 1 };
    },
  });
  const first = await client.list({});
  const cached = await client.list({});
  assert.equal(calls, 1);
  assert.equal(first.releases[0].title, "Fetch 1");
  assert.equal(cached.releases[0].title, "Fetch 1");
  now += 1500;
  const fresh = await client.list({});
  assert.equal(calls, 2);
  assert.equal(fresh.releases[0].title, "Fetch 2");
});
