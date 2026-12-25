// filename: server/test/v070-cavern-races.test.js
// Walks the real Player and Physics code through the cavern and every race
// course, so an unreachable room or an impossible jump fails the build.
import test from "node:test";
import assert from "node:assert/strict";
import {
  ARRIVAL, CAVERN_ORIGIN, CHIMES, CavernPuzzle, GATE_Z, HEART, LADDER, MURALS,
  cavernDay, cavernDistance, cavernHeadroom, cavernInteraction, cavernPhysics,
  chimeSequence, isUnderground, mergeHeartProgress, muralText, plausibleCavernAct, toWorld,
} from "../../js/cavern-core.js";
import { COURSES, COUNTDOWN_MS, RaceBoard, RaceRun, RaceWitness, cleanBests, fastestPossibleMs, formatTime, nearStart, validTime } from "../../js/race-core.js";
import { Player } from "../../js/player.js";
import { Physics } from "../../js/physics.js";
import { deploymentProfile, featureEnabled, townSalt } from "../../js/environment.js";
import liveConfig from "../../config.js";
import testConfig from "../../config.test.example.js";
import * as T from "../../vendor/three.js";

const NOON = Date.UTC(2026, 11, 25, 12);
const DT = 1 / 60;
const noTrain = { cars: [], carAt: () => -1, toLocal: () => ({ x: 0, z: 0 }), toWorld: () => ({ x: 0, z: 0 }) };

/** The real town's collision, built headless with a stand-in for canvas. */
async function townPhysics() {
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === "measureText" ? () => ({ width: 100 }) : k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => ((t[k] = v), true) });
  globalThis.document ??= { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
  const { World } = await import("../../js/world.js");
  return new World(new T.Scene(), { touch: false, month: 6 }).physics;
}

/** Steers a player at a point. Runs flat out, jumps when `jump(player)` says so. */
function runTo(player, to, { jump = () => false, reach = 0.8, limit = 30, each = () => {} } = {}) {
  for (let t = 0; t < limit; t += DT) {
    const dx = to.x - player.pos.x;
    const dz = to.z - player.pos.z;
    if (Math.hypot(dx, dz) < reach) return t;
    player.cam.yaw = Math.atan2(dx, dz);
    player.update(DT, { x: 0, y: 1, run: true, jump: player.grounded && jump(player) });
    each(player);
  }
  assert.fail(`stuck at ${JSON.stringify(player.pos)} on the way to ${JSON.stringify(to)}`);
}

function cavernPlayer(open = () => true) {
  const physics = new Physics(() => 0);
  physics.under = cavernPhysics(open);
  const player = new Player(physics, noTrain);
  const p = toWorld(ARRIVAL);
  player.teleport(p.x, p.y, p.z, ARRIVAL.yaw);
  return player;
}
const at = (x, z) => ({ x: x + CAVERN_ORIGIN.x, z: z + CAVERN_ORIGIN.z });

test("every room can be walked to, and the player never leaves the cavern", () => {
  const player = cavernPlayer();
  const inside = (p) => {
    assert.ok(isUnderground(p.pos.y), "stayed underground");
    assert.ok(cavernDistance(p.pos.x - CAVERN_ORIGIN.x, p.pos.z - CAVERN_ORIGIN.z) < -0.5, "stayed off the walls");
  };
  for (const [x, z] of [[0, -14], [0, -25], [-10, -25], [-20, -21], [-28, -18.5], [-20, -21], [-10, -25], [10, -27], [20, -31], [31, -35], [20, -31], [10, -27], [0, -34], [0, -46], [HEART.x, HEART.z + 1.5], [0, -34], [0, -14], [LADDER.x, LADDER.z - 1]])
    runTo(player, at(x, z), { each: inside });
});

test("pushing at the walls from random spots never escapes", () => {
  const player = cavernPlayer();
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 60; i++) {
    player.cam.yaw = rand() * Math.PI * 2;
    for (let f = 0; f < 90; f++) {
      player.update(DT, { x: 0, y: 1, run: true, jump: rand() < 0.05 });
      const d = cavernDistance(player.pos.x - CAVERN_ORIGIN.x, player.pos.z - CAVERN_ORIGIN.z);
      assert.ok(d < -0.5 && player.pos.y > -42.5 && player.pos.y < -30, `escaped: ${d} ${player.pos.y}`);
    }
  }
});

test("the gate blocks the vault until it opens, and never traps anyone inside", () => {
  let open = false;
  const player = cavernPlayer(() => open);
  player.teleport(...Object.values(toWorld({ x: 0, z: -36 })), Math.PI);
  for (let i = 0; i < 240; i++) player.update(DT, { x: 0, y: 1, run: true, jump: false });
  assert.ok(player.pos.z - CAVERN_ORIGIN.z > GATE_Z, "held at the gate");
  open = true;
  runTo(player, at(0, -50));
  open = false;
  runTo(player, at(0, -36));
});

test("everything usable is on open floor, within reach, with headroom", () => {
  for (const c of CHIMES) assert.ok(cavernDistance(c.x, c.z) < -2, c.name);
  assert.ok(cavernHeadroom(ARRIVAL.x, ARRIVAL.z) > 3.5);
  CHIMES.forEach((c, index) => assert.deepEqual(cavernInteraction({ ...at(c.x, c.z + 1.4) }), { kind: "chime", index }));
  for (const m of MURALS) assert.equal(cavernInteraction(at(m.x * 0.94, m.z)).mural?.id, m.id);
  assert.equal(cavernInteraction(at(HEART.x, HEART.z)), null);
  assert.equal(cavernInteraction(at(HEART.x, HEART.z), { open: true }).kind, "heart");
  assert.equal(cavernInteraction(at(HEART.x, HEART.z), { open: true, taken: true }), null);
  assert.equal(cavernInteraction(at(LADDER.x, LADDER.z)).kind, "ladder");
});

test("the sequence is the same for everyone, changes daily and the two murals cover it", () => {
  assert.deepEqual(chimeSequence("2026-12-25"), chimeSequence("2026-12-25"));
  const seen = new Set();
  for (let d = 0; d < 60; d++) {
    const s = chimeSequence(cavernDay(NOON + d * 864e5));
    assert.equal(s.length, 5);
    s.forEach((n, i) => assert.ok(n >= 0 && n < 4 && n !== s[i - 1]));
    seen.add(s.join(""));
  }
  assert.ok(seen.size > 40, "varies from day to day");
  assert.deepEqual(MURALS.map((m) => [m.from, m.to]), [[0, 3], [3, 5]]);
  assert.match(muralText(MURALS[0], chimeSequence("2026-12-25")), /^The first 3 chimes: /);
});

test("the puzzle: right notes advance, a wrong one resets, five in order opens it", () => {
  const p = new CavernPuzzle({ now: () => NOON });
  const wrong = [0, 1, 2, 3].find((n) => n !== p.answer[1] && n !== p.answer[0]);
  assert.equal(p.strike(p.answer[0]), "right");
  assert.equal(p.strike(wrong), "wrong");
  assert.equal(p.progress.length, 0);
  assert.deepEqual(p.answer.map((n) => p.strike(n)), ["right", "right", "right", "right", "solved"]);
  assert.equal(p.strike(0), "play");
  assert.equal(p.strike(9), null);
  assert.equal(new CavernPuzzle({ now: () => NOON, saved: p.toJSON() }).open, true);
  assert.equal(new CavernPuzzle({ now: () => NOON + 864e5, saved: p.toJSON() }).open, false);
});

test("two players can solve it together, and a late arrival catches up", () => {
  const now = () => NOON;
  const [a, b, c] = [1, 2, 3].map(() => new CavernPuzzle({ now }));
  a.answer.forEach((note, i) => {
    const [me, them] = i % 2 ? [b, a] : [a, b];
    me.strike(note, i % 2 ? "b" : "a");
    const got = them.receive(JSON.parse(JSON.stringify(me.message("strike", note))));
    assert.equal(got.note, note);
    assert.equal(got.solved, i === 4);
  });
  assert.ok(a.open && b.open);
  assert.equal(c.receive(a.message()).solved, true);
});

test("a faked or broken message can't open the gate or wreck the state", () => {
  const p = new CavernPuzzle({ now: () => NOON });
  const base = p.message("strike", 0);
  const bad = [...p.answer];
  bad[4] = (bad[4] + 1) % 4;
  for (const m of [null, 5, {}, { ...base, open: true }, { ...base, progress: bad, open: true, rev: 5 }, { ...base, day: "2020-01-01" }, { ...base, rev: 1e9 }, { ...base, rev: -1 }, { ...base, progress: "x" }, { ...base, by: 7 }])
    assert.equal(p.receive(m), null);
  const sparse = new Array(p.answer.length);
  assert.equal(p.receive({ ...p.message("sync"), progress: sparse, open: true, rev: 1 }), null);
  assert.equal(p.open, false);
  p.answer.forEach((n) => p.strike(n));
  p.receive({ ...base, rev: 4000, by: "z" });
  assert.equal(p.open, true, "an open gate can't be closed by a peer");
});

test("a new day closes the gate", () => {
  let t = NOON;
  const p = new CavernPuzzle({ now: () => t });
  p.answer.forEach((n) => p.strike(n));
  t += 864e5;
  assert.equal(p.rollover(), true);
  assert.equal(p.open, false);
});

test("every race course can be finished with the real movement and collision", async (t) => {
  const physics = await townPhysics();
  const jumps = {
    // Leg index -> when to jump. Everything else is run flat.
    "rooftop-run": {
      1: (p) => p.pos.z > -57.6, // platform edge to the first roof
      2: (p) => false,
      3: () => true, // up two steps of roof
      4: (p) => p.pos.z < -52, // roof back to the platform
      6: (p) => p.pos.z > -57.6,
      7: () => true,
    },
  };
  for (const course of COURSES) {
    await t.test(course.name, () => {
      const player = new Player(physics, noTrain);
      player.teleport(course.start.x, course.start.y, course.start.z, course.start.yaw);
      const run = new RaceRun();
      let now = 0;
      assert.equal(run.begin(course.id, now), true);
      now = COUNTDOWN_MS;
      assert.equal(run.update(player.pos, now), "go");
      let done = false;
      course.checks.forEach((check, leg) => {
        let result = null;
        for (let i = 0; i < 40 / DT && !result; i++) {
          player.cam.yaw = Math.atan2(check.x - player.pos.x, check.z - player.pos.z);
          const jump = player.grounded && Boolean(jumps[course.id]?.[leg]?.(player));
          player.update(DT, { x: 0, y: 1, run: true, jump });
          now += DT * 1000;
          result = run.update(player.pos, now);
        }
        assert.ok(result, `stuck on leg ${leg + 1} at ${JSON.stringify(player.pos)}`);
        done = result === "finish";
      });
      assert.ok(done);
      assert.ok(validTime(course.id, run.lastMs), `a clean run of ${run.lastMs} ms must be accepted`);
      t.diagnostic(`${course.name}: ${formatTime(run.lastMs)}, floor ${formatTime(fastestPossibleMs(course))}`);
    });
  }
});

test("race rules: countdown, order, group start pads, timeouts and time limits", () => {
  const c = COURSES[0];
  const run = new RaceRun();
  assert.equal(nearStart(c.start)?.id, c.id);
  assert.equal(nearStart({ x: 0, y: 0, z: 0 }), null);
  run.begin(c.id, 0);
  assert.equal(run.begin(c.id, 0), false);
  assert.equal(run.secondsToGo(100), 3);
  assert.equal(run.update(c.checks[0], 1000), null, "nothing counts before the start");
  assert.equal(run.update(c.start, 3000), "go");
  assert.equal(run.update(c.checks[3], 4000), null, "checkpoints must be taken in order");
  assert.equal(run.update(c.checks[0], 5000), "check");
  assert.equal(run.update(c.start, 3000 + 5 * 60_000 + 1), "timeout");
  assert.equal(run.active, false);
});

test("the board keeps each player's best and ignores impossible times", () => {
  const board = new RaceBoard();
  const id = COURSES[0].id;
  const floor = fastestPossibleMs(COURSES[0]);
  assert.equal(validTime(id, floor - 1), false);
  assert.equal(validTime(id, 40_000.5), false);
  assert.equal(validTime("nope", 40_000), false);
  assert.equal(board.record(id, "a", "Ann", 60_000), true);
  assert.equal(board.record(id, "a", "Ann", 61_000), false);
  assert.equal(board.record(id, "b", "Bob", 50_000), true);
  assert.equal(board.record(id, "c", "Cheat", 1), false);
  assert.deepEqual(board.top(id).map((r) => r.name), ["Bob", "Ann"]);
  assert.deepEqual(cleanBests({ [id]: 50_000, "tower-climb": 3, junk: 1 }), { [id]: 50_000 });
  assert.equal(formatTime(62_349), "1:02.3");
  assert.equal(formatTime(NaN), "—");
});

// ---------- Integrity and abuse ----------

/** Plays a course back as the position packets a browser would send. */
function packets(course, { speed = 7, stepMs = 83, skip = -1, start = course.start } = {}) {
  const out = [];
  let from = start;
  let at = COUNTDOWN_MS;
  course.checks.forEach((to, i) => {
    if (i === skip) return;
    const steps = Math.max(1, Math.ceil((Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) / speed) * 1000 / stepMs));
    for (let s = 1; s <= steps; s++) out.push([{ x: from.x + ((to.x - from.x) * s) / steps, y: from.y + ((to.y - from.y) * s) / steps, z: from.z + ((to.z - from.z) * s) / steps }, (at += stepMs)]);
    from = to;
  });
  return out;
}
function judge(course, list, { claim = null, begin = course.start } = {}) {
  const w = new RaceWitness();
  w.begin(course.id, begin, 0);
  for (const [pos, at] of list) w.see(pos, at);
  const end = list.at(-1)[1];
  return w.finish(course.id, claim ?? end - COUNTDOWN_MS, end);
}

test("race integrity: watchers believe an honest run and reject every kind of cheat", () => {
  for (const c of COURSES) {
    assert.equal(judge(c, packets(c)), true, `${c.id}: honest run`);
    assert.equal(judge(c, packets(c, { stepMs: 250 })), true, `${c.id}: honest run on a poor connection`);
    assert.equal(judge(c, packets(c, { skip: 2 })), false, `${c.id}: missed a gate`);
    assert.equal(judge(c, packets(c, { speed: 25 })), false, `${c.id}: speed hack`);
    assert.equal(judge(c, packets(c), { claim: fastestPossibleMs(c) }), false, `${c.id}: claimed a better time than they ran`);
    assert.equal(judge(c, packets(c), { begin: c.checks[1] }), false, `${c.id}: didn't start at the line`);
    assert.equal(judge(c, c.checks.map((p, i) => [p, COUNTDOWN_MS + 100 * i])), false, `${c.id}: teleported between gates`);
  }
  const w = new RaceWitness();
  assert.equal(w.finish(COURSES[0].id, 40_000, 40_000), false, "finish with no start");
});

test("race integrity: leaving the pad during the countdown is a false start", () => {
  const c = COURSES[0];
  const w = new RaceWitness();
  w.begin(c.id, c.start, 0);
  w.see({ x: c.start.x + 12, y: 0, z: c.start.z }, 1000);
  assert.equal(w.course, null);
});

test("a watched time outranks a bigger claim nobody saw", () => {
  const board = new RaceBoard();
  const id = COURSES[0].id;
  const floor = fastestPossibleMs(COURSES[0]);
  board.record(id, "liar", "Liar", floor, false);
  board.record(id, "ann", "Ann", 40_000, true);
  assert.deepEqual(board.top(id).map((r) => r.name), ["Ann", "Liar"]);
  assert.equal(board.record(id, "liar", "Liar", 45_000, true), true, "being seen replaces the claim");
  assert.equal(board.record(id, "liar", "Liar", floor, false), false);
});

test("race integrity: witnesses reject off-pad starts and padded claimed times", () => {
  const c = COURSES[0];
  assert.equal(new RaceWitness().begin(c.id, { ...c.start, x: c.start.x + 4.2 }, 0), false, "started ahead on the pad");
  assert.equal(new RaceWitness().begin(c.id, { ...c.start, y: c.start.y + 2 }, 0), false, "started above the pad");
  const list = packets(c, { speed: 7 });
  const end = list.at(-1)[1];
  const elapsed = end - COUNTDOWN_MS;
  const witness = () => {
    const w = new RaceWitness();
    w.begin(c.id, c.start, 0);
    for (const [pos, at] of list) w.see(pos, at);
    return w;
  };
  assert.equal(witness().finish(c.id, elapsed - 2500, end), false, "claimed 2.5 s faster than witnessed");
  assert.equal(witness().finish(c.id, elapsed - 700, end), true, "small jitter is tolerated");
});

test("heart progress from another tab is merged forward and never rewound", () => {
  assert.deepEqual(mergeHeartProgress({ heartDay: "2026-12-25", hearts: 2 }, { heartDay: "2026-12-24", hearts: 9 }), {
    heartDay: "2026-12-25",
    hearts: 9,
  });
  assert.deepEqual(mergeHeartProgress({ heartDay: "2026-12-24", hearts: 2 }, { heartDay: "2026-12-25", hearts: 1 }), {
    heartDay: "2026-12-25",
    hearts: 2,
  });
  assert.deepEqual(mergeHeartProgress({}, { hearts: 1 }), { heartDay: undefined, hearts: 1 });
});

test("cavern rewards: one heart a day, and turning the clock back never pays twice", () => {
  let t = NOON;
  const p = new CavernPuzzle({ now: () => t });
  assert.equal(p.canTakeHeart(undefined), false, "not while the gate is shut");
  p.answer.forEach((n) => p.strike(n));
  assert.equal(p.canTakeHeart(undefined), true);
  const taken = p.day;
  assert.equal(p.canTakeHeart(taken), false, "not twice in a day");
  assert.equal(new CavernPuzzle({ now: () => t, saved: p.toJSON() }).canTakeHeart(taken), false, "not after a reload");
  t -= 864e5;
  const back = new CavernPuzzle({ now: () => t });
  back.answer.forEach((n) => back.strike(n));
  assert.equal(back.canTakeHeart(taken), false, "not by winding the clock back");
  t += 2 * 864e5;
  back.rollover();
  back.answer.forEach((n) => back.strike(n));
  assert.equal(back.canTakeHeart(taken), true, "but tomorrow is fine");
});

test("crystals and the vault only respond to people who are standing there", () => {
  const spot = (c, dy = 0) => ({ ...at(c.x, c.z + 1.4), y: CAVERN_ORIGIN.y + dy });
  CHIMES.forEach((c, note) => {
    assert.equal(plausibleCavernAct({ k: "strike", note }, spot(c)), true);
    assert.equal(plausibleCavernAct({ k: "strike", note }, { ...spot(c), y: 0.2 }), false, "from the street above");
    assert.equal(plausibleCavernAct({ k: "strike", note }, spot(LADDER)), false, "from the ladder");
  });
  assert.equal(plausibleCavernAct({ k: "heart" }, spot(HEART)), true);
  assert.equal(plausibleCavernAct({ k: "heart" }, spot(CHIMES[0])), false);
  assert.equal(plausibleCavernAct({ k: "strike", note: 99 }, spot(CHIMES[0])), false);
  assert.equal(plausibleCavernAct({ k: "strike", note: 0 }, undefined), false);
});

test("a late snapshot can catch you up but never wipe progress", () => {
  const p = new CavernPuzzle({ now: () => NOON });
  p.strike(p.answer[0]);
  p.strike(p.answer[1]);
  p.receive({ ...new CavernPuzzle({ now: () => NOON }).message("sync"), rev: 900, by: "z" });
  assert.equal(p.progress.length, 2);
});

// ---------- Test/live isolation ----------

test("test and live towns have different puzzles, and one's solution won't open the other", () => {
  assert.equal(deploymentProfile(liveConfig).id, "live");
  assert.equal(deploymentProfile(testConfig).id, "test");
  assert.notEqual(townSalt(liveConfig), townSalt(testConfig));
  let same = 0;
  for (let d = 0; d < 40; d++) {
    const now = () => NOON + d * 864e5;
    const test = new CavernPuzzle({ now, town: townSalt(testConfig) });
    const live = new CavernPuzzle({ now, town: townSalt(liveConfig) });
    if (test.answer.join() === live.answer.join()) {
      same++;
      continue;
    }
    test.answer.forEach((n) => test.strike(n));
    assert.equal(live.receive(test.message()), null);
    assert.equal(live.open, false);
  }
  assert.ok(same <= 2, "only by coincidence");
});

test("each new feature is opt-in and can be switched off independently", () => {
  assert.equal(featureEnabled({}, "VOICE"), false);
  // Operator configuration can opt in; an unconfigured live town must still be off.
  const { FEATURES: configuredFeatures, ...unconfiguredLive } = liveConfig;
  for (const name of ["CAVERN", "RACES", "VOICE"]) {
    assert.equal(featureEnabled(unconfiguredLive, name), false);
    assert.equal(featureEnabled(liveConfig, name), configuredFeatures?.[name] === true);
  }
  assert.equal(featureEnabled(testConfig, "CAVERN"), true);
  assert.equal(featureEnabled({ FEATURES: { VOICE: true } }, "VOICE"), true);
  assert.equal(featureEnabled({ FEATURES: { VOICE: false } }, "VOICE"), false);
});
