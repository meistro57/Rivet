// filename: server/test/pocket002-football-scoring.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  FOOTBALL_GAME_ID,
  FOOTBALL_GOAL_SPEC,
  FOOTBALL_PITCH,
  FootballScoring,
  detectFootballGoal,
  footballGoalId,
  sanitizeFootballMessage,
} from "../../js/football-scoring.js";

const PITCH = FOOTBALL_PITCH;
const NORTH_LINE = PITCH.z - FOOTBALL_GOAL_SPEC.halfLength;
const SOUTH_LINE = PITCH.z + FOOTBALL_GOAL_SPEC.halfLength;

test("goal detection finds both ends, interpolates the mouth and rejects misses", () => {
  const ballY = PITCH.y + 0.3;
  const south = detectFootballGoal(
    { x: PITCH.x, y: ballY, z: SOUTH_LINE - 0.5 },
    { x: PITCH.x, y: ballY, z: SOUTH_LINE + 0.5 },
    PITCH,
  );
  assert.equal(south.side, "south");
  assert.equal(south.z, SOUTH_LINE);
  assert.ok(Math.abs(south.x - PITCH.x) < 1e-9);

  const north = detectFootballGoal(
    { x: PITCH.x, y: ballY, z: NORTH_LINE + 0.5 },
    { x: PITCH.x, y: ballY, z: NORTH_LINE - 0.5 },
    PITCH,
  );
  assert.equal(north.side, "north");
  assert.equal(north.z, NORTH_LINE);

  // Crossing back toward the pitch is not a goal.
  assert.equal(
    detectFootballGoal(
      { x: PITCH.x, y: ballY, z: SOUTH_LINE + 0.5 },
      { x: PITCH.x, y: ballY, z: SOUTH_LINE - 0.5 },
      PITCH,
    ),
    null,
  );

  // Wide of the posts, over the crossbar, below the pitch and malformed data.
  assert.equal(
    detectFootballGoal(
      { x: PITCH.x + FOOTBALL_GOAL_SPEC.halfWidth + 0.01, y: ballY, z: SOUTH_LINE - 0.5 },
      { x: PITCH.x + FOOTBALL_GOAL_SPEC.halfWidth + 0.01, y: ballY, z: SOUTH_LINE + 0.5 },
      PITCH,
    ),
    null,
  );
  assert.equal(
    detectFootballGoal(
      { x: PITCH.x, y: FOOTBALL_GOAL_SPEC.crossbarHeight + 0.1, z: SOUTH_LINE - 0.5 },
      { x: PITCH.x, y: FOOTBALL_GOAL_SPEC.crossbarHeight + 0.1, z: SOUTH_LINE + 0.5 },
      PITCH,
    ),
    null,
  );
  assert.equal(
    detectFootballGoal(
      { x: PITCH.x, y: PITCH.y - 0.1, z: NORTH_LINE + 0.5 },
      { x: PITCH.x, y: PITCH.y - 0.1, z: NORTH_LINE - 0.5 },
      PITCH,
    ),
    null,
  );
  assert.equal(detectFootballGoal(null, { x: 0, y: 0, z: 0 }, PITCH), null);
  assert.equal(detectFootballGoal({ x: 0, y: 0, z: 0 }, null, PITCH), null);
  assert.equal(detectFootballGoal({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, null), null);

  // Interpolate at the line: a high endpoint does not hide a low crossing.
  const diagonal = detectFootballGoal(
    { x: PITCH.x, y: 1, z: SOUTH_LINE - 1 },
    { x: PITCH.x, y: 7, z: SOUTH_LINE + 4 },
    PITCH,
  );
  assert.equal(diagonal.side, "south");
  assert.ok(diagonal.y < FOOTBALL_GOAL_SPEC.crossbarHeight);
});

test("goal ids are deterministic and message sanitization fails closed", () => {
  assert.equal(footballGoalId(12, "north"), "goal:12:north");
  assert.equal(footballGoalId(12, "south"), "goal:12:south");
  assert.equal(footballGoalId(-1, "north"), null);
  assert.equal(footballGoalId(1, "east"), null);

  const valid = {
    game: FOOTBALL_GAME_ID,
    kind: "goal",
    rev: 1,
    score: { north: 1, south: 0 },
    updatedBy: "peer-a",
    goalId: "goal:4:north",
    side: "north",
    ballSeq: 4,
  };
  assert.deepEqual(sanitizeFootballMessage(valid), valid);
  assert.equal(sanitizeFootballMessage({ ...valid, game: "other" }), null);
  assert.equal(sanitizeFootballMessage({ ...valid, kind: "nope" }), null);
  assert.equal(sanitizeFootballMessage({ ...valid, rev: -1 }), null);
  assert.equal(sanitizeFootballMessage({ ...valid, score: { north: -1, south: 0 } }), null);
  assert.equal(sanitizeFootballMessage({ ...valid, updatedBy: "" }), null);
  assert.equal(sanitizeFootballMessage({ ...valid, goalId: "goal:5:north" }), null);
  assert.equal(sanitizeFootballMessage({ ...valid, side: "south" }), null);
  assert.equal(sanitizeFootballMessage({ ...valid, goalId: null, side: null }), null);
  assert.equal(
    sanitizeFootballMessage({ ...valid, kind: "reset", goalId: "goal:4:north", side: "north" }),
    null,
  );
  assert.equal(
    sanitizeFootballMessage({ ...valid, kind: "reset", goalId: null, side: null }).kind,
    "reset",
  );
});

test("local goals reject duplicate observations and stale replays across reset", () => {
  const scoring = new FootballScoring({ peerId: "peer-a", now: () => 1000 });
  const first = scoring.observeGoal({ side: "north", ballSeq: 7 });
  assert.equal(first.accepted, true);
  assert.equal(first.event, "goal");
  assert.equal(first.message.kind, "goal");
  assert.equal(first.message.goalId, "goal:7:north");
  assert.deepEqual(scoring.view().score, { north: 1, south: 0 });
  assert.equal(scoring.view().rev, 1);

  const duplicate = scoring.observeGoal({ side: "north", ballSeq: 7 });
  assert.equal(duplicate.accepted, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.reason, "duplicate");
  assert.deepEqual(scoring.view().score, { north: 1, south: 0 });
  assert.equal(scoring.view().rev, 1);

  const reset = scoring.resetScore({ ballSeq: 7 });
  assert.equal(reset.accepted, true);
  assert.equal(reset.event, "reset");
  assert.equal(reset.message.kind, "reset");
  assert.equal(reset.message.goalId, null);
  assert.deepEqual(scoring.view().score, { north: 0, south: 0 });
  assert.equal(scoring.view().rev, 2);

  const replayAfterReset = scoring.receive(first.message, "peer-b", { now: 1001 });
  assert.equal(replayAfterReset.accepted, false);
  assert.equal(replayAfterReset.duplicate, true);
  assert.deepEqual(scoring.view().score, { north: 0, south: 0 });

  const nextGoal = scoring.observeGoal({ side: "south", ballSeq: 8 });
  assert.equal(nextGoal.accepted, true);
  assert.equal(nextGoal.message.rev, 3);
  assert.deepEqual(scoring.view().score, { north: 0, south: 1 });
});

test("multi-peer conflicting observations converge deterministically and same-goal reports count once", () => {
  let now = 10_000;
  const clock = () => now;
  const a = new FootballScoring({ peerId: "peer-a", now: clock, maxInboundPerSecond: 20 });
  const b = new FootballScoring({ peerId: "peer-b", now: clock, maxInboundPerSecond: 20 });

  const goalA = a.observeGoal({ side: "north", ballSeq: 10 });
  const goalB = b.observeGoal({ side: "south", ballSeq: 10 });
  assert.equal(goalA.message.rev, 1);
  assert.equal(goalB.message.rev, 1);

  // Equal revision: higher updatedBy wins in both delivery orders.
  const atA = a.receive(goalB.message, "peer-b", { now });
  assert.equal(atA.accepted, true);
  assert.equal(atA.event, "goal");
  assert.deepEqual(a.view().score, { north: 0, south: 1 });
  const atB = b.receive(goalA.message, "peer-a", { now });
  assert.equal(atB.accepted, false);
  assert.equal(atB.reason, "conflict_lost");
  assert.deepEqual(b.view().score, { north: 0, south: 1 });
  assert.deepEqual(a.view(), b.view());

  // Two honest peers observing the same physical goal both report it once.
  const c = new FootballScoring({ peerId: "peer-c", now: clock, maxInboundPerSecond: 20 });
  const d = new FootballScoring({ peerId: "peer-d", now: clock, maxInboundPerSecond: 20 });
  const sameC = c.observeGoal({ side: "north", ballSeq: 4 });
  const sameD = d.observeGoal({ side: "north", ballSeq: 4 });
  assert.equal(sameC.message.goalId, sameD.message.goalId);
  const cReceive = c.receive(sameD.message, "peer-d", { now });
  const dReceive = d.receive(sameC.message, "peer-c", { now });
  assert.equal(cReceive.accepted, false);
  assert.equal(cReceive.duplicate, true);
  assert.equal(dReceive.accepted, false);
  assert.equal(dReceive.duplicate, true);
  assert.deepEqual(c.view(), d.view());
  assert.equal(c.view().updatedBy, "peer-d");
  assert.deepEqual(c.view().score, { north: 1, south: 0 });

  // A forged replay of an already seen goal is rejected even with a newer rev.
  const forgedReplay = c.receive(
    { ...sameD.message, updatedBy: "peer-z", rev: 99 },
    "peer-z",
    { now },
  );
  assert.equal(forgedReplay.accepted, false);
  assert.equal(forgedReplay.duplicate, true);
  assert.deepEqual(c.view().score, { north: 1, south: 0 });
});

test("late join/reconnect sync applies score state without duplicate celebration and reset rejects old events", () => {
  let now = 20_000;
  const clock = () => now;
  const host = new FootballScoring({ peerId: "peer-host", now: clock, maxInboundPerSecond: 20 });
  const goal = host.observeGoal({ side: "south", ballSeq: 12 });
  assert.equal(goal.accepted, true);

  const late = new FootballScoring({ peerId: "peer-late", now: clock, maxInboundPerSecond: 20 });
  const synced = late.receive(host.snapshot(), "peer-host", { now });
  assert.equal(synced.accepted, true);
  assert.equal(synced.event, "sync");
  assert.deepEqual(late.view().score, { north: 0, south: 1 });
  assert.equal(late.view().rev, 1);

  // The snapshot must not trigger a celebration or count the goal again.
  const replay = late.receive(goal.message, "peer-host", { now: now + 10 });
  assert.equal(replay.accepted, false);
  assert.equal(replay.duplicate, true);
  assert.deepEqual(late.view().score, { north: 0, south: 1 });

  const reset = host.resetScore({ ballSeq: 12 });
  assert.equal(reset.message.kind, "reset");
  const resetAtLate = late.receive(reset.message, "peer-host", { now: now + 20 });
  assert.equal(resetAtLate.accepted, true);
  assert.equal(resetAtLate.event, "reset");
  assert.deepEqual(late.view().score, { north: 0, south: 0 });
  assert.equal(late.view().rev, 2);

  // An unseen older goal is stale after the reset.
  const fromOther = new FootballScoring({ peerId: "peer-other", now: clock });
  const oldGoal = fromOther.observeGoal({ side: "north", ballSeq: 12 });
  assert.equal(oldGoal.message.rev, 1);
  const stale = late.receive(oldGoal.message, "peer-other", { now: now + 30 });
  assert.equal(stale.accepted, false);
  assert.equal(stale.reason, "stale");
  assert.deepEqual(late.view().score, { north: 0, south: 0 });
});

test("peer identity update is applied before play and inbound floods are rate limited", () => {
  const scoring = new FootballScoring({
    peerId: "placeholder",
    now: () => 5000,
    maxInboundPerSecond: 2,
  });
  assert.equal(scoring.setPeerId("peer-real"), true);
  assert.equal(scoring.setPeerId("bad peer id"), false);
  const goal = scoring.observeGoal({ side: "north", ballSeq: 1 });
  assert.equal(goal.message.updatedBy, "peer-real");

  const messages = [];
  for (let i = 0; i < 3; i += 1) {
    const peer = new FootballScoring({ peerId: `peer-z${i}`, now: () => 5000 });
    messages.push(peer.observeGoal({ side: "north", ballSeq: 50 + i }).message);
  }
  const flooder = new FootballScoring({
    peerId: "peer-flooded",
    now: () => 5000,
    maxInboundPerSecond: 2,
  });
  assert.equal(flooder.receive(messages[0], "flood", { now: 5000 }).accepted, true);
  assert.equal(flooder.receive(messages[1], "flood", { now: 5000 }).accepted, true);
  const limited = flooder.receive(messages[2], "flood", { now: 5000 });
  assert.equal(limited.accepted, false);
  assert.equal(limited.reason, "rate_limited");

  // Invalid messages fail closed.
  assert.deepEqual(scoring.receive({ nope: true }, "peer-x", { now: 6000 }), {
    accepted: false,
    reason: "invalid",
  });
});
