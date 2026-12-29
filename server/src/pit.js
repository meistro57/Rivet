// filename: server/src/pit.js
// The rules of the Blast Pit (issue #72): who may throw, where a stick may land
// and when it goes off. Pure functions over the `pit` part of the world store.
// It's cartoon dynamite: a landing spot and a timer, nothing about real blasting.
//
// The service keeps a list of blasts in the order they go off, never a shape.
// Every browser digs the same crater from the same list (js/pit-core.js), so
// there's one small thing to store, send, undo and agree on.
//
//   - `turn` counts refills, so a throw aimed at the last pit never lands in this one.
//   - Receipts outlive the two minutes a signed request stays good for, so a
//     repeated request is answered again, never carried out again.
//   - Names are never kept. Pacing uses a short hash that's dropped within minutes.

import { AuthError } from "./errors.js";
import { sha256B64url } from "./util.js";

/** Tenths of a metre from the middle of the pit. Must match js/pit-core.js. */
export const PIT_REACH = 98;
export const PIT_FUSE_MS = 4000;
/** Two sticks never go off closer together than this, so it can't flicker. */
export const PIT_GAP_MS = 500;
export const PIT_LIVE_MAX = 4;
export const PIT_BLASTS_MAX = 160;
/** How long a blast is still reported as fresh, for screens that hear late. */
export const PIT_FRESH_MS = 10_000;
/** How long someone else's digging keeps the refill lever shut. */
export const PIT_REFILL_WAIT_MS = 20_000;
export const PIT_RECEIPT_MS = 5 * 60_000;

export const PIT_DEFAULTS = Object.freeze({ enabled: false, cooldownMs: 3000, maxBlasts: PIT_BLASTS_MAX });

const HISTORY = 5;
const RECEIPTS_MAX = 1200; // more than the pace above allows in PIT_RECEIPT_MS
const copy = (value) => JSON.parse(JSON.stringify(value));
const refuse = (code, status = 409) => {
  throw new AuthError(code, status);
};
const refOf = (residentId) => sha256B64url(`rivet-pit-v1|${residentId}`).slice(0, 16);
const receiptId = (residentId, key) => sha256B64url(`rivet-pit-v1|${residentId}|${key}`).slice(0, 22);

export function createPitState() {
  // Each blast is [x, z, boomAt].
  return { revision: 0, turn: 1, blasts: [], lastBy: null, next: {}, receipts: [], history: [] };
}

const SHAPES = { throw: ["x", "z"], refill: [] };

/** Refuses anything that isn't exactly a throw into the pit or a pull on the refill lever. */
export function validatePitAction(raw) {
  const { idempotencyKey, act, turn } = raw ?? {};
  if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(idempotencyKey)) refuse("invalid_idempotency_key", 400);
  if (typeof act !== "string" || !Object.hasOwn(SHAPES, act)) refuse("invalid_action", 400);
  if (Object.keys(raw).some((k) => !["idempotencyKey", "act", "turn", ...SHAPES[act]].includes(k))) refuse("invalid_payload", 400);
  if (!Number.isSafeInteger(turn) || turn < 1) refuse("invalid_turn", 400);
  if (act === "throw") {
    const { x, z } = raw;
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z) || Math.abs(x) > PIT_REACH || Math.abs(z) > PIT_REACH || x * x + z * z > PIT_REACH * PIT_REACH) refuse("outside_pit", 400);
  }
  return { act, turn, key: idempotencyKey, x: raw.x, z: raw.z };
}

/** The stored outcome of a request already carried out, or null. */
export function findPitReceipt(pit, residentId, key, fingerprint) {
  const id = receiptId(residentId, key);
  const receipt = pit.receipts.find((r) => r.id === id);
  if (!receipt) return null;
  if (receipt.fingerprint !== fingerprint) refuse("idempotency_conflict");
  return copy(receipt.outcome);
}

const liveCount = (pit, now) => pit.blasts.reduce((n, [, , at]) => n + (at > now ? 1 : 0), 0);

function throwStick(pit, ref, { x, z }, now, rules) {
  if ((pit.next[ref] ?? 0) > now) refuse("pit_cooldown");
  if (pit.blasts.length >= Math.min(rules.maxBlasts, PIT_BLASTS_MAX)) refuse("pit_worked_out");
  if (liveCount(pit, now) >= PIT_LIVE_MAX) refuse("pit_crowded");
  const boomAt = Math.max(now + PIT_FUSE_MS, (pit.blasts.at(-1)?.[2] ?? 0) + PIT_GAP_MS);
  pit.blasts.push([x, z, boomAt]);
  pit.next[ref] = now + rules.cooldownMs;
  pit.lastBy = ref;
  return { act: "throw", n: pit.blasts.length - 1, x, z, boomAt };
}

function refill(pit, ref, now) {
  if (!pit.blasts.length) refuse("pit_already_full");
  if (liveCount(pit, now)) refuse("pit_live");
  if (pit.lastBy && pit.lastBy !== ref && now - pit.blasts.at(-1)[2] < PIT_REFILL_WAIT_MS) refuse("pit_busy");
  const blasts = pit.blasts.length;
  startOver(pit, now, []);
  return { act: "refill", blasts };
}

/** Puts the current pit aside and starts the next turn with `blasts`. */
function startOver(pit, now, blasts) {
  if (pit.blasts.length) pit.history = [...pit.history, { at: now, blasts: pit.blasts }].slice(-HISTORY);
  Object.assign(pit, { blasts, turn: pit.turn + 1, lastBy: null });
}

/** Carries out one action on a draft of the state. Throws without touching the store if it isn't allowed. */
export function applyPitAction(pit, residentId, action, fingerprint, now, rules) {
  if (action.turn !== pit.turn) refuse("pit_changed");
  const ref = refOf(residentId);
  for (const [who, at] of Object.entries(pit.next)) if (at <= now) delete pit.next[who];
  pit.receipts = pit.receipts.filter((r) => r.at > now - PIT_RECEIPT_MS);
  if (pit.receipts.length >= RECEIPTS_MAX) refuse("pit_crowded");
  const outcome = action.act === "throw" ? throwStick(pit, ref, action, now, rules) : refill(pit, ref, now);
  pit.receipts.push({ id: receiptId(residentId, action.key), fingerprint, at: now, outcome });
  pit.revision += 1;
  return outcome;
}

/** Drops the short-lived pacing marks. Nothing else in the pit says who anyone is. */
export function forgetThrower(pit, residentId) {
  const ref = refOf(residentId);
  const known = Object.hasOwn(pit.next, ref) || pit.lastBy === ref;
  delete pit.next[ref];
  if (pit.lastBy === ref) pit.lastBy = null;
  return known;
}

export function publicPitState(pit, residentId, now, rules) {
  const settled = pit.blasts.filter(([, , at]) => at <= now - PIT_FRESH_MS).length;
  return {
    available: true,
    at: now,
    revision: pit.revision,
    turn: pit.turn,
    // Settled blasts as x, z, x, z...; then the ones still burning or only just gone off.
    dug: pit.blasts.slice(0, settled).flatMap(([x, z]) => [x, z]),
    fresh: pit.blasts.slice(settled).map(([x, z, boomAt]) => ({ x, z, boomAt })),
    readyAt: pit.next[refOf(residentId)] ?? 0,
    rules: { cooldownMs: rules.cooldownMs, maxBlasts: Math.min(rules.maxBlasts, PIT_BLASTS_MAX), fuseMs: PIT_FUSE_MS },
  };
}

// ---------- Operator controls ----------

export function resetPit(pit, now) {
  startOver(pit, now, []);
  pit.revision += 1;
}

/** Brings back the pit as it was before the last refill. Can be repeated a few times. */
export function rollbackPit(pit) {
  const last = pit.history.pop();
  if (!last) refuse("nothing_to_rollback");
  Object.assign(pit, { blasts: last.blasts, turn: pit.turn + 1, lastBy: null });
  pit.revision += 1;
}

export function pitSummary(pit, now) {
  return { revision: pit.revision, turn: pit.turn, blasts: pit.blasts.length, live: liveCount(pit, now), snapshots: pit.history.length };
}
