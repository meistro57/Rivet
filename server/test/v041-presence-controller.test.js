// filename: server/test/v041-presence-controller.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { attachResidentKey } from "../../js/resident-session.js";
import {
  PRESENCE_STATUS,
  PresenceController,
  describePresenceStatus,
  presenceErrorCategory,
  presenceStatusDetail,
} from "../../js/presence.js";

const START = 1_800_000_000_000;

function codedError(code, status = 0) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  return error;
}

function fakeClock(start = START) {
  let now = start;
  return {
    now: () => now,
    advance(ms) {
      now += ms;
    },
    set(value) {
      now = value;
    },
  };
}

function fakeScheduler(clock) {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, at: clock.now() + ms, ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    delays() {
      return [...timers.values()].map((timer) => timer.ms);
    },
    size() {
      return timers.size;
    },
    async runNext() {
      if (!timers.size) return false;
      const [id, timer] = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      timers.delete(id);
      timer.fn();
      await flush();
      return true;
    },
  };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitFor(check, message = "condition", timeoutMs = 1000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.fail(`timed out waiting for ${message}`);
}

function makeSession({ credential = "cred-A", jti = "jti-A", secret = "browser-secret-A" } = {}) {
  return {
    credential,
    payload: { jti, pub: "player-pub-A", exp: Math.floor((START + 300_000) / 1000) },
    secret,
    publicKey: "player-pub-A",
    resident: { id: "resident-A", displayName: "Alice" },
  };
}

function makeController(overrides = {}) {
  const clock = overrides.clock ?? fakeClock();
  const scheduler = overrides.scheduler ?? fakeScheduler(clock);
  const heartbeatCalls = [];
  const disconnectCalls = [];
  const updates = [];
  const logs = [];
  const controller = new PresenceController({
    presenceId: "tab-presence-123456",
    getSession: overrides.getSession ?? (() => makeSession()),
    getAuth: () => ({ AUDIENCE: "rivet-town-test" }),
    now: clock.now,
    setTimer: scheduler.setTimer,
    clearTimer: scheduler.clearTimer,
    sendHeartbeat:
      overrides.sendHeartbeat ??
      (async (args) => {
        heartbeatCalls.push(args);
        return { ok: true, ttlSeconds: 45, expiresAt: new Date(clock.now() + 45_000).toISOString() };
      }),
    sendDisconnect:
      overrides.sendDisconnect ??
      (async (args) => {
        disconnectCalls.push(args);
        return { ok: true, disconnected: true };
      }),
    onUpdate: (snapshot) => updates.push(snapshot),
    logger: (snapshot) => logs.push(snapshot),
  });
  return { controller, clock, scheduler, heartbeatCalls, disconnectCalls, updates, logs };
}

test("attachResidentKey keeps refreshed credentials bound to browser key material", () => {
  const refreshed = { credential: "cred-2", payload: { jti: "jti-2" }, resident: { id: "sub" } };
  assert.equal("secret" in refreshed, false);
  const remembered = attachResidentKey(refreshed, { secret: "browser-secret", publicKey: "browser-pub" });
  assert.equal(remembered.secret, "browser-secret");
  assert.equal(remembered.publicKey, "browser-pub");
  assert.equal(remembered.credential, "cred-2");
  assert.throws(
    () => attachResidentKey(refreshed, { secret: "", publicKey: "browser-pub" }),
    (error) => error.code === "invalid_player_key",
  );
});

test("presence status labels and safe error categories contain no secrets", () => {
  assert.equal(presenceErrorCategory(codedError("service_offline")), "network");
  assert.equal(presenceErrorCategory(codedError("rate_limited", 429)), "rate_limited");
  assert.equal(presenceErrorCategory(codedError("invalid_session", 401)), "session");
  assert.equal(presenceErrorCategory(codedError("invalid_presence_proof", 401)), "proof");
  assert.equal(presenceErrorCategory(codedError("credential_expired", 401)), "credential");
  assert.equal(presenceErrorCategory(codedError("invalid_player_key")), "key");
  assert.equal(presenceErrorCategory(codedError("bad_response", 500)), "service");
  assert.match(describePresenceStatus({ status: PRESENCE_STATUS.CONFIRMED }), /^Confirmed$/);
  assert.equal(
    describePresenceStatus({ status: PRESENCE_STATUS.RETRYING, errorCategory: "network" }),
    "Retrying (network)",
  );
  assert.equal(
    describePresenceStatus({ status: PRESENCE_STATUS.EXPIRED, errorCategory: "credential" }),
    "Expired (credential)",
  );
  assert.match(presenceStatusDetail({ status: PRESENCE_STATUS.CONNECTING }), /Contacting/);
  assert.match(presenceStatusDetail({ status: PRESENCE_STATUS.CONFIRMED }), /Server-confirmed/);
  assert.match(presenceStatusDetail({ status: PRESENCE_STATUS.RETRYING, retryAttempt: 2 }), /Attempt 2/);
  assert.match(presenceStatusDetail({ status: PRESENCE_STATUS.EXPIRED }), /expired/);
});

test("presence controller retries with bounded backoff, monotonic timestamps and safe snapshots", async () => {
  const clock = fakeClock();
  const scheduler = fakeScheduler(clock);
  const calls = [];
  const { controller, updates, logs, disconnectCalls } = makeController({
    clock,
    scheduler,
    sendHeartbeat: async (args) => {
      calls.push(args);
      if (calls.length <= 5) throw codedError("service_offline");
      return { ok: true, ttlSeconds: 45, expiresAt: new Date(clock.now() + 45_000).toISOString() };
    },
  });

  await controller.start();
  assert.equal(controller.snapshot().status, PRESENCE_STATUS.RETRYING);
  assert.equal(controller.snapshot().errorCategory, "network");
  assert.equal(controller.snapshot().retryAttempt, 1);
  assert.deepEqual(scheduler.delays(), [2000]);

  const expectedDelays = [4000, 8000, 15000, 15000];
  for (let i = 0; i < 4; i++) {
    await scheduler.runNext();
    await waitFor(() => controller.snapshot().retryAttempt === i + 2, "retry attempt");
    assert.equal(controller.snapshot().status, PRESENCE_STATUS.RETRYING);
    assert.deepEqual(scheduler.delays(), [expectedDelays[i]]);
  }
  await scheduler.runNext();
  await waitFor(() => controller.snapshot().status === PRESENCE_STATUS.CONFIRMED, "confirmed");
  assert.equal(controller.snapshot().errorCategory, null);
  assert.equal(controller.snapshot().retryAttempt, 0);
  assert.deepEqual(scheduler.delays(), [15000]);

  assert.equal(calls.length, 6);
  for (let i = 1; i < calls.length; i++) {
    assert.ok(calls[i].now > calls[i - 1].now, "issuedAt must strictly increase");
  }
  assert.equal(new Set(calls.map((call) => call.now)).size, calls.length);

  const serialized = JSON.stringify({ updates, logs, snapshot: controller.snapshot() });
  for (const secret of ["browser-secret-A", "cred-A", "jti-A", "tab-presence-123456"]) {
    assert.equal(serialized.includes(secret), false);
  }

  await controller.stop();
  assert.equal(controller.snapshot().status, PRESENCE_STATUS.IDLE);
  assert.equal(disconnectCalls.length, 1);
  assert.ok(disconnectCalls[0].now > calls.at(-1).now);
  assert.equal(scheduler.size(), 0);
  assert.ok(updates.some((update) => update.status === PRESENCE_STATUS.CONNECTING));
  assert.ok(updates.some((update) => update.status === PRESENCE_STATUS.RETRYING));
  assert.ok(updates.some((update) => update.status === PRESENCE_STATUS.CONFIRMED));
});

test("presence recovers immediately after background throttling via wake", async () => {
  const clock = fakeClock();
  const scheduler = fakeScheduler(clock);
  const calls = [];
  const { controller } = makeController({
    clock,
    scheduler,
    sendHeartbeat: async (args) => {
      calls.push(args);
      return { ok: true, ttlSeconds: 45, expiresAt: new Date(clock.now() + 45_000).toISOString() };
    },
  });

  await controller.start();
  assert.equal(controller.snapshot().status, PRESENCE_STATUS.CONFIRMED);
  const first = calls[0].now;

  // Simulate a hidden/throttled tab: no timer callback ran for longer than TTL.
  clock.advance(60_000);
  assert.equal(scheduler.size(), 1);
  const wake = controller.wake();
  assert.equal(controller.snapshot().status, PRESENCE_STATUS.CONNECTING);
  await wake;
  await waitFor(() => controller.snapshot().status === PRESENCE_STATUS.CONFIRMED, "recovered");
  assert.equal(calls.length, 2);
  assert.ok(calls[1].now > first);
  assert.equal(controller.snapshot().lastConfirmedAt, clock.now());
  await controller.stop();
});

test("presence refresh races serialize and recover with the new credential", async () => {
  const clock = fakeClock();
  const scheduler = fakeScheduler(clock);
  let session = makeSession({ credential: "old-cred", jti: "old-jti" });
  let rejectFirst;
  const calls = [];
  const { controller, updates } = makeController({
    clock,
    scheduler,
    getSession: () => session,
    sendHeartbeat: (args) => {
      calls.push(args);
      if (calls.length === 1) {
        return new Promise((resolve, reject) => {
          rejectFirst = reject;
        });
      }
      return Promise.resolve({
        ok: true,
        ttlSeconds: 45,
        expiresAt: new Date(clock.now() + 45_000).toISOString(),
      });
    },
  });

  const first = controller.start();
  await waitFor(() => calls.length === 1, "first heartbeat");
  session = makeSession({ credential: "new-cred", jti: "new-jti", secret: "browser-secret-B" });
  controller.wake();
  assert.equal(calls.length, 1, "wake is serialized behind in-flight heartbeat");

  rejectFirst(codedError("invalid_session", 401));
  await first;
  await waitFor(() => controller.snapshot().status === PRESENCE_STATUS.CONFIRMED, "recovered new credential");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].credential, "old-cred");
  assert.equal(calls[1].credential, "new-cred");
  assert.equal(calls[1].secret, "browser-secret-B");
  assert.equal(controller.snapshot().errorCategory, null);
  assert.equal(updates.some((update) => update.status === PRESENCE_STATUS.EXPIRED), false);
  assert.deepEqual(scheduler.delays(), [15000]);
  await controller.stop();
});

test("presence expiry is visible and recovered by renewal wake", async () => {
  const clock = fakeClock();
  const scheduler = fakeScheduler(clock);
  let session = makeSession({ credential: "expired-cred", jti: "expired-jti" });
  let expire = true;
  const { controller } = makeController({
    clock,
    scheduler,
    getSession: () => session,
    sendHeartbeat: async () => {
      if (expire) throw codedError("credential_expired", 401);
      return { ok: true, ttlSeconds: 45, expiresAt: new Date(clock.now() + 45_000).toISOString() };
    },
  });

  await controller.start();
  assert.equal(controller.snapshot().status, PRESENCE_STATUS.EXPIRED);
  assert.equal(controller.snapshot().errorCategory, "credential");
  assert.deepEqual(scheduler.delays(), [15000]);

  expire = false;
  session = makeSession({ credential: "renewed-cred", jti: "renewed-jti" });
  await controller.wake();
  await waitFor(() => controller.snapshot().status === PRESENCE_STATUS.CONFIRMED, "renewed");
  await controller.stop();
});

test("stale heartbeat responses and disconnect ordering cannot resurrect or race presence", async () => {
  const clock = fakeClock();
  const scheduler = fakeScheduler(clock);
  let deferred;
  const calls = [];
  const disconnects = [];
  const updates = [];
  const { controller } = makeController({
    clock,
    scheduler,
    sendHeartbeat: (args) => {
      calls.push(args);
      if (calls.length !== 2) {
        return Promise.resolve({
          ok: true,
          ttlSeconds: 45,
          expiresAt: new Date(clock.now() + 45_000).toISOString(),
        });
      }
      return new Promise((resolve) => {
        deferred = resolve;
      });
    },
    sendDisconnect: async (args) => {
      disconnects.push(args);
      return { ok: true };
    },
  });
  const originalUpdate = controller.onUpdate;
  controller.onUpdate = (snapshot) => {
    updates.push(snapshot.status);
    originalUpdate(snapshot);
  };

  await controller.start();
  assert.equal(controller.snapshot().status, PRESENCE_STATUS.CONFIRMED);
  clock.advance(1000);
  const wake = controller.wake();
  await waitFor(() => calls.length === 2, "second heartbeat in flight");

  await controller.stop();
  assert.equal(disconnects.length, 1);
  assert.ok(disconnects[0].now > calls[1].now);
  deferred({
    ok: true,
    ttlSeconds: 45,
    expiresAt: new Date(clock.now() + 45_000).toISOString(),
  });
  await wake;
  await flush();
  assert.equal(controller.snapshot().status, PRESENCE_STATUS.IDLE);
  assert.equal(controller.snapshot().active, false);
  assert.equal(updates.at(-1), PRESENCE_STATUS.IDLE);
  assert.equal(scheduler.size(), 0);

  // Restarting the same controller keeps issuedAt above the disconnect tombstone.
  await controller.start();
  assert.equal(calls.length, 3);
  assert.ok(calls[2].now > disconnects[0].now);
  await controller.stop();
});

test("stopping before any confirmed heartbeat does not send a disconnect", async () => {
  const clock = fakeClock();
  const scheduler = fakeScheduler(clock);
  let resolveHeartbeat;
  const disconnects = [];
  const { controller } = makeController({
    clock,
    scheduler,
    sendHeartbeat: () =>
      new Promise((resolve) => {
        resolveHeartbeat = resolve;
      }),
    sendDisconnect: async (args) => {
      disconnects.push(args);
      return { ok: true };
    },
  });
  const started = controller.start();
  await waitFor(() => typeof resolveHeartbeat === "function", "heartbeat started");
  await controller.stop();
  assert.equal(disconnects.length, 0);
  resolveHeartbeat({ ok: true, ttlSeconds: 45, expiresAt: new Date(clock.now() + 45_000).toISOString() });
  await started;
  await flush();
  assert.equal(controller.snapshot().status, PRESENCE_STATUS.IDLE);
});
