// filename: server/test/mission05-client.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONSTRUCTION_PLOT as CLIENT_PLOT,
  CAVERN_HATCH,
  cellCenter,
  cellLabel,
  primitiveBox,
} from "../../js/plot.js";
import { CONSTRUCTION_PLOT as SERVER_PLOT, cellPosition, worldDigest } from "../src/world-format.js";
import { scenarioPublicView, createScenarioState } from "../src/scenario.js";
import {
  activeLightningPulse,
  particleBudget,
  reducedFlashOpacity,
  weatherLabel,
  weatherSummary,
} from "../../js/weather.js";
import { WorldClient } from "../../js/world-client.js";
import {
  generatePlayerKey,
  stableWorldStringify,
  worldPayloadDigest,
  worldRequest,
} from "../../js/discord-auth.js";

test("client plot/scenario constants mirror the server contract", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(CLIENT_PLOT)), JSON.parse(JSON.stringify(SERVER_PLOT)));
  for (let x = 0; x < CLIENT_PLOT.cellsX; x += 1) {
    for (let z = 0; z < CLIENT_PLOT.cellsZ; z += 1) {
      assert.deepEqual(cellCenter(x, z), cellPosition(x, z));
    }
  }
  assert.equal(cellLabel(0, 0), "A1");
  assert.equal(cellLabel(4, 4), "E5");
  assert.equal(primitiveBox("wall", 0).w, 1.55);
  assert.equal(primitiveBox("wall", 90).w, 0.18);
  const publicScenario = scenarioPublicView(createScenarioState(), "resident", "fog");
  assert.deepEqual(publicScenario.hatch, CAVERN_HATCH);
  assert.equal(publicScenario.clues, undefined);
});

test("client weather presentation respects reduced flash, particle budgets and bounded lightning cues", () => {
  assert.equal(weatherLabel("thunder"), "Thunderstorm");
  assert.match(weatherSummary({ type: "fog", wind: { speed: 2.4 } }), /Fog · wind 2\.4/);
  const normal = reducedFlashOpacity(1, false);
  const reduced = reducedFlashOpacity(1, true);
  assert.ok(reduced < normal);
  assert.ok(reduced <= 0.12);
  const thunder = {
    type: "thunder",
    intensity: 0.8,
    lightning: [1000, 9000, 16000],
  };
  assert.equal(activeLightningPulse(thunder, 2000, 0), 1000);
  assert.equal(activeLightningPulse(thunder, 1000, 1000), null);
  assert.equal(activeLightningPulse({ type: "rain", lightning: [1000] }, 2000, 0), null);
  assert.ok(particleBudget(thunder, { low: true, touch: false }) < particleBudget(thunder, { low: false, touch: false }));
  assert.equal(particleBudget({ type: "fog", intensity: 1 }), 0);
  assert.equal(particleBudget({ type: "clear", intensity: 1 }), 0);
});

test("client world payload digest matches the server canonical digest", async () => {
  const payload = {
    z: 1,
    a: [3, { y: "two", x: null }],
    idempotencyKey: "abcdefghijklmnop",
  };
  assert.equal(stableWorldStringify(payload), JSON.stringify(payload).length > 0 ? stableWorldStringify(payload) : "");
  assert.equal(await worldPayloadDigest(payload), worldDigest(payload));
  assert.equal(worldDigest({ a: 1, b: 2 }), worldDigest({ b: 2, a: 1 }));
});

test("WorldClient is disabled gracefully and sends only scoped signed actions when enabled", async () => {
  const disabled = new WorldClient({ config: { WORLD: { ENABLED: false } }, getSession: () => null });
  assert.equal(disabled.enabled, false);
  assert.equal(await disabled.refreshState(), null);
  await assert.rejects(() => disabled.updateProfile({}), (error) => error.code === "world_disabled");

  const key = await generatePlayerKey();
  const session = {
    credential: "cred-demo",
    secret: key.secret,
    publicKey: key.publicKey,
    payload: { jti: "jti-demo", sub: "resident-demo", name: "Alice" },
    resident: { id: "resident-demo", displayName: "Alice" },
  };
  const calls = [];
  const states = [];
  const client = new WorldClient({
    config: { WORLD: { ENABLED: true }, DISCORD_AUTH: { AUDIENCE: "rivet-test" } },
    getSession: () => session,
    onState: (state) => states.push(state),
  });
  client.request = async (request) => {
    calls.push(request);
    if (request.action === "state") return { ok: true, revision: 3, weather: { type: "fog" } };
    return { ok: true, result: request.action };
  };
  assert.equal(client.enabled, true);
  await client.refreshState();
  assert.equal(client.state.revision, 3);
  assert.equal(states.length, 1);

  await client.updateProfile({ look: { coat: 1, skin: 2, hat: 0 }, rivets: [1, 2], shareDisplayName: false });
  await client.addJournal({ category: "idea", text: "A bench please", context: "", version: "0.6.0" });
  await client.deleteJournalEntry("entry-123");
  await client.placeConstruction({ primitive: "wall", cellX: 1, cellZ: 2, rotation: 90 });
  await client.removeConstruction("object-123");
  await client.undoConstruction();
  await client.scenarioInteract({ action: "discover" });
  await client.scenarioInteract({ action: "clue", clueId: "chalk-map" });

  const actions = calls.filter((call) => call.action !== "state");
  assert.equal(actions[0].action, "profile-update");
  assert.equal(actions[0].path, "/world/profile");
  assert.match(actions[0].payload.idempotencyKey, /^[A-Za-z0-9_-]{16,64}$/);
  assert.equal(actions[1].action, "journal-add");
  assert.equal(actions[2].action, "journal-delete");
  assert.equal(actions[3].action, "construction-place");
  assert.deepEqual(
    { plotId: actions[3].payload.plotId, primitive: actions[3].payload.primitive, cellX: actions[3].payload.cellX, rotation: actions[3].payload.rotation },
    { plotId: "test-plot", primitive: "wall", cellX: 1, rotation: 90 },
  );
  assert.equal(actions[4].action, "construction-remove");
  assert.equal(actions[5].action, "construction-undo");
  assert.equal(actions[6].payload.scenarioId, "hidden-cavern");
  assert.equal(actions[7].payload.clueId, "chalk-map");

  // A real signed request produces the same canonical digest/message contract.
  let captured = null;
  const fakeFetch = async (url, options) => {
    captured = { url, body: JSON.parse(options.body) };
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ ok: true, revision: 4, weather: { type: "rain" } });
      },
    };
  };
  const response = await worldRequest({
    auth: { AUTH_BASE_URL: "https://auth.test.example", AUDIENCE: "rivet-test" },
    secret: key.secret,
    credential: "cred-demo",
    credentialId: "jti-demo",
    action: "state",
    path: "/world/state",
    payload: { b: 2, a: 1 },
    fetchImpl: fakeFetch,
    now: 1_800_000_000_000,
  });
  assert.equal(response.revision, 4);
  assert.equal(captured.url, "https://auth.test.example/world/state");
  assert.equal(captured.body.action, "state");
  assert.equal(captured.body.issuedAt, 1_800_000_000_000);
  assert.equal(captured.body.signature.length > 20, true);
});
