// filename: js/football-scoring.js
// Peer-to-peer shared football score state, goal-line detection and
// deterministic replay/conflict handling. There is no authoritative match
// server: every peer applies the same revision and tie-break rules, so honest
// peers converge while stale, duplicate or replayed events are rejected.

export const FOOTBALL_GAME_ID = "rivet-football";
export const FOOTBALL_ENDS = Object.freeze(["north", "south"]);
export const FOOTBALL_END_LABELS = Object.freeze({ north: "North", south: "South" });

// Matches the existing pitch built by World.#pitch(45.5, 45.5).
export const FOOTBALL_PITCH = Object.freeze({ x: 45.5, y: 0.2, z: 45.5 });
export const FOOTBALL_GOAL_SPEC = Object.freeze({
  halfLength: 8.4,
  halfWidth: 2,
  crossbarHeight: 2.3,
});
export const FOOTBALL_POLICY = Object.freeze({
  maxInboundPerSecond: 8,
  maxGoalHistory: 128,
  maxScore: 9999,
  maxSequence: 10_000_000,
});

const GOAL_ID_PATTERN = /^goal:(\d+):(north|south)$/;
const PEER_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function finitePoint(point) {
  return (
    point &&
    typeof point === "object" &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    Number.isFinite(point.z)
  );
}

function finitePitch(pitch) {
  return (
    pitch &&
    typeof pitch === "object" &&
    Number.isFinite(pitch.x) &&
    Number.isFinite(pitch.z)
  );
}

function validSequence(value) {
  return (
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= FOOTBALL_POLICY.maxSequence
  );
}

function validScore(score) {
  return (
    score &&
    typeof score === "object" &&
    !Array.isArray(score) &&
    Number.isSafeInteger(score.north) &&
    Number.isSafeInteger(score.south) &&
    score.north >= 0 &&
    score.north <= FOOTBALL_POLICY.maxScore &&
    score.south >= 0 &&
    score.south <= FOOTBALL_POLICY.maxScore
  );
}

export function footballGoalId(ballSeq, side) {
  if (!FOOTBALL_ENDS.includes(side) || !validSequence(ballSeq)) return null;
  return `goal:${ballSeq}:${side}`;
}

/**
 * Detects the ball crossing a goal mouth between the existing pitch posts and
 * under the crossbar, from the pitch side outward. Returns the side and the
 * interpolated crossing point, or null.
 */
export function detectFootballGoal(previous, current, pitch = FOOTBALL_PITCH) {
  if (!finitePoint(previous) || !finitePoint(current) || !finitePitch(pitch)) return null;
  const centerZ = pitch.z;
  const groundY = Number.isFinite(pitch.y) ? pitch.y : FOOTBALL_PITCH.y;
  for (const side of FOOTBALL_ENDS) {
    const direction = side === "south" ? 1 : -1;
    const lineZ = centerZ + direction * FOOTBALL_GOAL_SPEC.halfLength;
    const startedInside = direction === 1 ? previous.z <= lineZ : previous.z >= lineZ;
    const endedOutside = direction === 1 ? current.z > lineZ : current.z < lineZ;
    if (!startedInside || !endedOutside) continue;
    const dz = current.z - previous.z;
    if (!Number.isFinite(dz) || dz === 0) continue;
    const t = (lineZ - previous.z) / dz;
    if (t < 0 || t > 1) continue;
    const crossX = previous.x + (current.x - previous.x) * t;
    const crossY = previous.y + (current.y - previous.y) * t;
    if (Math.abs(crossX - pitch.x) >= FOOTBALL_GOAL_SPEC.halfWidth) continue;
    if (crossY < groundY || crossY >= FOOTBALL_GOAL_SPEC.crossbarHeight) continue;
    return { side, x: crossX, y: crossY, z: lineZ };
  }
  return null;
}

export function sanitizeFootballMessage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.game !== FOOTBALL_GAME_ID) return null;
  const kind =
    raw.kind === "goal" || raw.kind === "reset" || raw.kind === "sync" ? raw.kind : null;
  if (!kind) return null;
  if (!Number.isSafeInteger(raw.rev) || raw.rev < 0 || raw.rev > FOOTBALL_POLICY.maxSequence) {
    return null;
  }
  if (!validScore(raw.score)) return null;
  if (typeof raw.updatedBy !== "string" || !PEER_ID_PATTERN.test(raw.updatedBy)) return null;
  if (!validSequence(raw.ballSeq)) return null;

  const rawGoalId = raw.goalId ?? null;
  let goalId = null;
  let side = null;
  if (rawGoalId !== null) {
    if (typeof rawGoalId !== "string") return null;
    const match = rawGoalId.match(GOAL_ID_PATTERN);
    if (!match) return null;
    const seq = Number(match[1]);
    if (seq !== raw.ballSeq) return null;
    side = match[2];
    if (raw.side !== undefined && raw.side !== null && raw.side !== side) return null;
    goalId = rawGoalId;
  } else if (raw.side !== undefined && raw.side !== null) {
    return null;
  }
  if (kind === "goal" && !goalId) return null;
  if (kind === "reset" && goalId) return null;

  return {
    game: FOOTBALL_GAME_ID,
    kind,
    rev: raw.rev,
    score: { north: raw.score.north, south: raw.score.south },
    updatedBy: raw.updatedBy,
    goalId,
    side,
    ballSeq: raw.ballSeq,
  };
}

function samePayload(a, b) {
  return (
    a.rev === b.rev &&
    a.score.north === b.score.north &&
    a.score.south === b.score.south &&
    (a.goalId ?? null) === (b.goalId ?? null) &&
    (a.side ?? null) === (b.side ?? null) &&
    a.ballSeq === b.ballSeq
  );
}

export class FootballScoring {
  constructor({
    pitch = FOOTBALL_PITCH,
    peerId = "local",
    now = () => Date.now(),
    maxInboundPerSecond = FOOTBALL_POLICY.maxInboundPerSecond,
    maxGoalHistory = FOOTBALL_POLICY.maxGoalHistory,
  } = {}) {
    if (typeof peerId !== "string" || !PEER_ID_PATTERN.test(peerId)) {
      throw new Error("invalid_peer_id");
    }
    if (!finitePitch(pitch)) throw new Error("invalid_pitch");
    this.pitch = {
      x: pitch.x,
      y: Number.isFinite(pitch.y) ? pitch.y : FOOTBALL_PITCH.y,
      z: pitch.z,
    };
    this.peerId = peerId;
    this.now = now;
    this.maxInboundPerSecond = Math.max(1, Number(maxInboundPerSecond) || 1);
    this.maxGoalHistory = Math.max(1, Number(maxGoalHistory) || 1);
    this.state = {
      rev: 0,
      score: { north: 0, south: 0 },
      updatedBy: peerId,
      goalId: null,
      side: null,
      ballSeq: 0,
    };
    this.seenGoalIds = new Set();
    this.inbound = new Map();
  }

  setPeerId(peerId) {
    if (typeof peerId !== "string" || !PEER_ID_PATTERN.test(peerId)) return false;
    this.peerId = peerId;
    if (this.state.rev === 0) this.state.updatedBy = peerId;
    return true;
  }

  view() {
    return {
      rev: this.state.rev,
      score: { north: this.state.score.north, south: this.state.score.south },
      updatedBy: this.state.updatedBy,
      goalId: this.state.goalId,
      side: this.state.side,
      ballSeq: this.state.ballSeq,
    };
  }

  #message(kind) {
    return {
      game: FOOTBALL_GAME_ID,
      kind,
      rev: this.state.rev,
      score: { north: this.state.score.north, south: this.state.score.south },
      updatedBy: this.state.updatedBy,
      goalId: this.state.goalId,
      side: this.state.side,
      ballSeq: this.state.ballSeq,
    };
  }

  snapshot() {
    return this.#message("sync");
  }

  #rememberGoal(goalId) {
    if (!goalId) return;
    this.seenGoalIds.add(goalId);
    while (this.seenGoalIds.size > this.maxGoalHistory) {
      const oldest = this.seenGoalIds.values().next().value;
      this.seenGoalIds.delete(oldest);
    }
  }

  observeGoal({ side, ballSeq } = {}) {
    if (!FOOTBALL_ENDS.includes(side)) {
      return { accepted: false, reason: "invalid_side" };
    }
    if (!validSequence(ballSeq)) {
      return { accepted: false, reason: "invalid_ball_seq" };
    }
    const goalId = footballGoalId(ballSeq, side);
    if (!goalId) return { accepted: false, reason: "invalid_goal" };
    if (this.seenGoalIds.has(goalId)) {
      return { accepted: false, duplicate: true, reason: "duplicate" };
    }
    const score = {
      north: this.state.score.north,
      south: this.state.score.south,
    };
    score[side] = Math.min(FOOTBALL_POLICY.maxScore, score[side] + 1);
    this.state = {
      rev: this.state.rev + 1,
      score,
      updatedBy: this.peerId,
      goalId,
      side,
      ballSeq,
    };
    this.#rememberGoal(goalId);
    const message = this.#message("goal");
    return {
      accepted: true,
      event: "goal",
      duplicate: false,
      message,
      snapshot: this.view(),
    };
  }

  resetScore({ ballSeq = this.state.ballSeq } = {}) {
    if (!validSequence(ballSeq)) {
      return { accepted: false, reason: "invalid_ball_seq" };
    }
    this.state = {
      rev: this.state.rev + 1,
      score: { north: 0, south: 0 },
      updatedBy: this.peerId,
      goalId: null,
      side: null,
      ballSeq,
    };
    const message = this.#message("reset");
    return {
      accepted: true,
      event: "reset",
      duplicate: false,
      message,
      snapshot: this.view(),
    };
  }

  #acceptRate(fromPeerId, now) {
    const key = typeof fromPeerId === "string" && fromPeerId ? fromPeerId : "unknown";
    const stamps = (this.inbound.get(key) ?? []).filter((at) => now - at < 1000);
    if (stamps.length >= this.maxInboundPerSecond) {
      this.inbound.set(key, stamps);
      return false;
    }
    stamps.push(now);
    this.inbound.set(key, stamps);
    return true;
  }

  #apply(message, fromPeerId) {
    this.state = {
      rev: message.rev,
      score: { north: message.score.north, south: message.score.south },
      updatedBy: message.updatedBy,
      goalId: message.goalId,
      side: message.side,
      ballSeq: message.ballSeq,
    };
    if (message.goalId) this.#rememberGoal(message.goalId);
    return {
      accepted: true,
      event: message.kind,
      duplicate: false,
      message,
      fromPeerId,
      snapshot: this.view(),
    };
  }

  receive(raw, fromPeerId, { now = this.now() } = {}) {
    const message = sanitizeFootballMessage(raw);
    if (!message) return { accepted: false, reason: "invalid" };
    if (!this.#acceptRate(fromPeerId, now)) {
      return { accepted: false, reason: "rate_limited" };
    }
    if (message.kind === "goal" && this.seenGoalIds.has(message.goalId)) {
      if (
        message.rev === this.state.rev &&
        samePayload(message, this.state) &&
        message.updatedBy > this.state.updatedBy
      ) {
        this.state = { ...this.state, updatedBy: message.updatedBy };
      }
      return { accepted: false, duplicate: true, reason: "duplicate" };
    }

    const current = this.state;
    if (message.rev < current.rev) {
      return { accepted: false, reason: "stale" };
    }
    if (message.rev === current.rev) {
      if (samePayload(message, current)) {
        if (message.updatedBy > current.updatedBy) {
          this.state = { ...this.state, updatedBy: message.updatedBy };
        }
        return { accepted: false, duplicate: true, reason: "in_sync" };
      }
      if (message.updatedBy <= current.updatedBy) {
        return { accepted: false, reason: "conflict_lost" };
      }
      return this.#apply(message, fromPeerId);
    }
    return this.#apply(message, fromPeerId);
  }

  forgetPeer(peerId) {
    this.inbound.delete(peerId);
  }
}
