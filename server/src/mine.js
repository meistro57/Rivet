// filename: server/src/mine.js
// The rules of the cavern mine (issue #49): shared veins and rock seals, and
// each resident's own bag. Pure functions over the `mine` part of the world
// store, so every outcome is decided here and nowhere else. All of it is game
// fiction: tokens and timers, nothing about real materials.
//
// Two things keep replays from paying out twice:
//   - `seq`: every action names the resident's next sequence number, so an old
//     request can never be applied again, however long ago it was sent.
//   - `cycle`: veins and seals count their lives, so a swing aimed at the last
//     one never lands on the next.
// Mining keeps its own short list of receipts instead of using the store's
// shared idempotency records: a few busy miners would push everyone else's out.

import { AuthError } from "./errors.js";
import { sha256B64url } from "./util.js";

export const MINE_MATERIALS = Object.freeze(["coal", "copper", "iron", "gold", "crystal"]);

const vein = (id, material, hits, seal = null) => Object.freeze({ id, material, hits, seal });
export const MINE_VEINS = Object.freeze([
  vein("coal-1", "coal", 3),
  vein("coal-2", "coal", 3),
  vein("copper-1", "copper", 4),
  vein("copper-2", "copper", 4),
  vein("iron-1", "iron", 5),
  vein("iron-2", "iron", 5, "crosscut"),
  vein("iron-3", "iron", 5, "crosscut"),
  vein("gold-1", "gold", 6, "crosscut"),
  vein("gold-2", "gold", 6, "gallery"),
  vein("crystal-1", "crystal", 8, "gallery"),
  vein("crystal-2", "crystal", 8, "gallery"),
]);

export const MINE_SEALS = Object.freeze([
  Object.freeze({ id: "crosscut", loot: Object.freeze({ material: "gold", amount: 2 }) }),
  Object.freeze({ id: "gallery", loot: Object.freeze({ material: "crystal", amount: 2 }) }),
]);

/** What the supply stall takes for one stick of cartoon dynamite. */
export const MINE_OFFERS = Object.freeze([
  Object.freeze({ id: "metal", cost: Object.freeze({ copper: 4, iron: 2 }) }),
  Object.freeze({ id: "coal", cost: Object.freeze({ coal: 10 }) }),
  Object.freeze({ id: "gold", cost: Object.freeze({ gold: 2 }) }),
]);

export const MINE_DEFAULTS = Object.freeze({
  enabled: false,
  strikeCooldownMs: 1500,
  dailyStrikes: 240,
  respawnMs: 15 * 60_000,
  sealOpenMs: 12 * 60 * 60_000,
  bagLimit: 60,
  tokenLimit: 3,
  fuseMs: 6000,
});

const RECEIPTS = 8;
const HISTORY = 5;
const MINERS_MAX = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Deleted and evicted miners leave only a small pseudonymous enforcement
// record: no bag, loot, tokens, receipts, display name or raw resident id.
export const MINE_GUARD_RETENTION_MS = 30 * DAY_MS;
export const MINE_GUARDS_MAX = 5000;

const VEIN = new Map(MINE_VEINS.map((v) => [v.id, v]));
const SEAL = new Map(MINE_SEALS.map((s) => [s.id, s]));
const OFFER = new Map(MINE_OFFERS.map((o) => [o.id, o]));
const copy = (value) => JSON.parse(JSON.stringify(value));
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);
const emptyBag = () => Object.fromEntries(MINE_MATERIALS.map((m) => [m, 0]));
const bagTotal = (bag) => MINE_MATERIALS.reduce((n, m) => n + bag[m], 0);
const refuse = (code, status = 409) => {
  throw new AuthError(code, status);
};

export function createMineState() {
  return { revision: 0, veins: {}, seals: {}, miners: {}, guards: {}, history: [] };
}

const guardsOf = (mine) => (mine.guards ??= {});
const guardKey = (residentId) => sha256B64url(`rivet-mine-guard-v1|${residentId}`).slice(0, 24);

function guardNow(mine, residentId, now) {
  const key = guardKey(residentId);
  const guard = mine.guards?.[key];
  if (!guard || !Number.isFinite(guard.expiresAt) || guard.expiresAt <= now) return { key, guard: null };
  return { key, guard };
}

function pruneGuards(mine, now) {
  const guards = guardsOf(mine);
  for (const [key, guard] of Object.entries(guards)) {
    if (!guard || typeof guard !== "object" || !Number.isFinite(guard.expiresAt) || guard.expiresAt <= now) {
      delete guards[key];
    }
  }
  const keys = Object.keys(guards);
  if (keys.length <= MINE_GUARDS_MAX) return;
  keys.sort((a, b) => (guards[a].updatedAt ?? 0) - (guards[b].updatedAt ?? 0));
  for (const key of keys.slice(0, keys.length - MINE_GUARDS_MAX)) delete guards[key];
}

// ---------- Reading the state as of now ----------
// Veins grow back and seals close by the clock, so nothing has to run on a timer.

function veinNow(mine, id, now) {
  const v = mine.veins[id] ?? { cycle: 1, hits: 0, by: {}, readyAt: 0 };
  return v.readyAt && v.readyAt <= now ? { ...v, hits: 0, by: {}, readyAt: 0 } : v;
}

function sealNow(mine, id, now) {
  const s = mine.seals[id] ?? { cycle: 1, opensAt: 0, closesAt: 0 };
  if (!s.opensAt || s.closesAt <= now) return { cycle: s.cycle, opensAt: 0, closesAt: 0, status: "closed" };
  return { ...s, status: now < s.opensAt ? "lit" : "open" };
}

function minerNow(mine, residentId, now) {
  const { guard } = guardNow(mine, residentId, now);
  const stored = Object.hasOwn(mine.miners, residentId) ? mine.miners[residentId] : null;
  const today = dayOf(now);
  const base = stored ?? {
    seq: 0,
    bag: emptyBag(),
    tokens: 0,
    day: guard?.day ?? today,
    strikes: guard?.strikes ?? 0,
    nextStrikeAt: guard?.nextStrikeAt ?? 0,
    lastAt: guard?.lastAt ?? now,
    drops: [],
    receipts: [],
  };
  const latestDay = [base.day, guard?.day].filter((day) => typeof day === "string").sort().at(-1) ?? today;
  const strikes = Math.max(
    base.day === latestDay ? base.strikes ?? 0 : 0,
    guard?.day === latestDay ? guard.strikes ?? 0 : 0,
  );
  return {
    ...base,
    seq: Math.max(base.seq ?? 0, guard?.seq ?? 0),
    strikes: latestDay === today ? strikes : 0,
    day: today,
    nextStrikeAt: Math.max(base.nextStrikeAt ?? 0, guard?.nextStrikeAt ?? 0),
    lastAt: Math.max(base.lastAt ?? 0, guard?.lastAt ?? 0),
    drops: (base.drops ?? []).filter((d) => d.expiresAt > now),
  };
}

// ---------- Actions ----------

const SHAPES = {
  strike: ["veinId", "cycle"],
  collect: ["dropId"],
  trade: ["offerId"],
  blast: ["sealId", "cycle"],
};

/** Refuses anything that isn't exactly one of the four actions. */
export function validateMineAction(raw) {
  const { idempotencyKey, seq, act } = raw ?? {};
  if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(idempotencyKey)) refuse("invalid_idempotency_key", 400);
  if (typeof act !== "string" || !Object.hasOwn(SHAPES, act)) refuse("invalid_action", 400);
  if (!Number.isSafeInteger(seq) || seq < 0) refuse("invalid_sequence", 400);
  const fields = SHAPES[act];
  if (Object.keys(raw).some((k) => !["idempotencyKey", "seq", "act", ...fields].includes(k))) refuse("invalid_payload", 400);
  if (fields.includes("cycle") && (!Number.isSafeInteger(raw.cycle) || raw.cycle < 1)) refuse("invalid_cycle", 400);
  if (act === "strike" && !VEIN.has(raw.veinId)) refuse("invalid_vein", 400);
  if (act === "blast" && !SEAL.has(raw.sealId)) refuse("invalid_seal", 400);
  if (act === "trade" && !OFFER.has(raw.offerId)) refuse("invalid_offer", 400);
  if (act === "collect" && (typeof raw.dropId !== "string" || !/^[a-z0-9-]{3,40}$/.test(raw.dropId))) refuse("invalid_drop", 400);
  return { act, seq, key: idempotencyKey, veinId: raw.veinId, sealId: raw.sealId, offerId: raw.offerId, dropId: raw.dropId, cycle: raw.cycle };
}

/** The stored outcome of a request already carried out, or null. */
export function findMineReceipt(mine, residentId, key, fingerprint) {
  const miner = Object.hasOwn(mine.miners, residentId) ? mine.miners[residentId] : null;
  const receipt = miner?.receipts.find((r) => r.key === key);
  if (!receipt) return null;
  if (receipt.fingerprint !== fingerprint) refuse("idempotency_conflict");
  return copy(receipt.outcome);
}

function strike(mine, miner, residentId, { veinId, cycle }, now, rules) {
  const def = VEIN.get(veinId);
  if (now < miner.nextStrikeAt) refuse("mine_cooldown");
  if (miner.strikes >= rules.dailyStrikes) refuse("mine_day_done");
  if (def.seal && sealNow(mine, def.seal, now).status !== "open") refuse("seal_closed");
  const v = copy(veinNow(mine, veinId, now));
  if (v.cycle !== cycle) refuse("vein_changed");
  if (v.readyAt) refuse("vein_resting");
  v.hits += 1;
  v.by[residentId] = (v.by[residentId] ?? 0) + 1;
  miner.strikes += 1;
  miner.nextStrikeAt = now + rules.strikeCooldownMs;
  const broke = v.hits >= def.hits;
  if (broke) {
    // Everyone who swung gets their own pile: a piece per swing, and one more for teamwork.
    const team = Object.entries(v.by);
    v.readyAt = now + rules.respawnMs;
    for (const [who, hits] of team) {
      const other = who === residentId ? miner : (mine.miners[who] &&= minerNow(mine, who, now));
      other?.drops.push({
        id: `${veinId}-${cycle}`,
        from: veinId,
        material: def.material,
        amount: hits + (team.length > 1 ? 1 : 0),
        readyAt: now,
        expiresAt: v.readyAt,
      });
    }
    v.by = {};
    v.cycle += 1;
  }
  mine.veins[veinId] = v;
  return { act: "strike", veinId, hits: v.hits, needed: def.hits, broke };
}

function collect(miner, { dropId }, now, rules) {
  const drop = miner.drops.find((d) => d.id === dropId);
  if (!drop) refuse("drop_gone", 404);
  if (drop.readyAt > now) refuse("drop_not_ready");
  if (bagTotal(miner.bag) + drop.amount > rules.bagLimit) refuse("bag_full");
  miner.bag[drop.material] += drop.amount;
  miner.drops = miner.drops.filter((d) => d !== drop);
  return { act: "collect", material: drop.material, amount: drop.amount };
}

function trade(miner, { offerId }, rules) {
  const { cost } = OFFER.get(offerId);
  if (miner.tokens >= rules.tokenLimit) refuse("token_limit");
  if (Object.entries(cost).some(([m, n]) => miner.bag[m] < n)) refuse("cannot_afford");
  for (const [m, n] of Object.entries(cost)) miner.bag[m] -= n;
  miner.tokens += 1;
  return { act: "trade", offerId, tokens: miner.tokens };
}

function blast(mine, miner, { sealId, cycle }, now, rules) {
  const s = sealNow(mine, sealId, now);
  // Looked at before the token, so losing the race to light it costs nothing.
  if (s.status !== "closed") refuse("seal_busy");
  if (s.cycle !== cycle) refuse("seal_changed");
  if (miner.tokens < 1) refuse("no_dynamite");
  miner.tokens -= 1;
  const opensAt = now + rules.fuseMs;
  const closesAt = opensAt + rules.sealOpenMs;
  mine.seals[sealId] = { cycle: cycle + 1, opensAt, closesAt };
  const { material, amount } = SEAL.get(sealId).loot;
  miner.drops.push({ id: `${sealId}-${cycle}`, from: sealId, material, amount, readyAt: opensAt, expiresAt: closesAt });
  return { act: "blast", sealId, opensAt };
}

/** Carries out one action on a draft of the state. Throws without touching the store if it isn't allowed. */
export function applyMineAction(mine, residentId, action, fingerprint, now, rules) {
  pruneGuards(mine, now);
  const miner = copy(minerNow(mine, residentId, now));
  if (action.seq !== miner.seq) refuse("stale_action");
  const outcome =
    action.act === "strike" ? strike(mine, miner, residentId, action, now, rules)
    : action.act === "collect" ? collect(miner, action, now, rules)
    : action.act === "trade" ? trade(miner, action, rules)
    : blast(mine, miner, action, now, rules);
  miner.seq += 1;
  miner.lastAt = now;
  miner.receipts = [...miner.receipts, { key: action.key, fingerprint, outcome }].slice(-RECEIPTS);
  mine.miners[residentId] = miner;
  if (mine.guards) delete mine.guards[guardKey(residentId)];
  mine.revision += 1;
  const ids = Object.keys(mine.miners);
  if (ids.length > MINERS_MAX) {
    ids.sort((a, b) => mine.miners[a].lastAt - mine.miners[b].lastAt);
    for (const id of ids.slice(0, ids.length - MINERS_MAX)) forgetMiner(mine, id, { now });
  }
  return outcome;
}

/** Removes the resident's bag and activity traces, keeping only a small pseudonymous guard. */
export function forgetMiner(mine, residentId, { now = Date.now(), retainGuard = true } = {}) {
  const known = Object.hasOwn(mine.miners, residentId);
  if (known && retainGuard) {
    const { guard } = guardNow(mine, residentId, now);
    const m = minerNow(mine, residentId, now);
    const guards = guardsOf(mine);
    guards[guardKey(residentId)] = {
      seq: Math.max(m.seq, guard?.seq ?? 0),
      day: m.day,
      strikes: guard?.day === m.day ? Math.max(m.strikes, guard.strikes ?? 0) : m.strikes,
      nextStrikeAt: Math.max(m.nextStrikeAt, guard?.nextStrikeAt ?? 0),
      lastAt: Math.max(m.lastAt, guard?.lastAt ?? 0),
      updatedAt: now,
      expiresAt: now + MINE_GUARD_RETENTION_MS,
    };
    pruneGuards(mine, now);
  }
  delete mine.miners[residentId];
  for (const v of Object.values(mine.veins)) delete v.by[residentId];
  for (const h of mine.history) {
    if (h.miners) delete h.miners[residentId];
    for (const v of Object.values(h.veins)) delete v.by[residentId];
  }
  return known;
}

// ---------- Shared inventory access ----------
// Cooperative projects spend mined materials from this same bag, atomically
// inside the world store's update. The resident's sequence number advances so
// an old delivery request can never be applied twice.

export function minerSnapshot(mine, residentId, now = Date.now()) {
  const miner = minerNow(mine, residentId, now);
  return { seq: miner.seq, bag: { ...miner.bag }, tokens: miner.tokens };
}

export function spendMineResource(mine, residentId, { material, amount, seq }, now, rules) {
  if (!MINE_MATERIALS.includes(material)) refuse("invalid_material", 400);
  if (!Number.isSafeInteger(amount) || amount < 1) refuse("invalid_amount", 400);
  pruneGuards(mine, now);
  const miner = copy(minerNow(mine, residentId, now));
  if (seq !== miner.seq) refuse("stale_action");
  if (miner.bag[material] < amount) refuse("insufficient_inventory");
  miner.bag[material] -= amount;
  miner.seq += 1;
  miner.lastAt = now;
  mine.miners[residentId] = miner;
  if (mine.guards) delete mine.guards[guardKey(residentId)];
  mine.revision += 1;
  return { material, amount, bag: { ...miner.bag }, seq: miner.seq };
}

// ---------- What a resident is shown ----------

export function publicMineState(mine, residentId, now, rules) {
  const you = minerNow(mine, residentId, now);
  return {
    available: true,
    at: now,
    revision: mine.revision,
    veins: MINE_VEINS.map(({ id }) => {
      const { cycle, hits, readyAt } = veinNow(mine, id, now);
      return { id, cycle, hits, readyAt };
    }),
    seals: MINE_SEALS.map(({ id }) => {
      const { cycle, status, opensAt, closesAt } = sealNow(mine, id, now);
      return { id, cycle, status, opensAt, closesAt };
    }),
    you: {
      seq: you.seq,
      bag: { ...you.bag },
      tokens: you.tokens,
      drops: you.drops.map((d) => ({ ...d })),
      strikesLeft: Math.max(0, rules.dailyStrikes - you.strikes),
    },
    rules: { strikeCooldownMs: rules.strikeCooldownMs, bagLimit: rules.bagLimit, tokenLimit: rules.tokenLimit },
  };
}

// ---------- Operator controls ----------
// Cycles and sequence numbers only ever go up, even when the clock on
// everything else is wound back, so a reset can't make an old request valid.

function eachPlace(mine, next) {
  for (const { id } of MINE_VEINS) mine.veins[id] = { hits: 0, by: {}, readyAt: 0, ...next.veins?.[id], cycle: (mine.veins[id]?.cycle ?? 1) + 1 };
  for (const { id } of MINE_SEALS) mine.seals[id] = { opensAt: 0, closesAt: 0, ...next.seals?.[id], cycle: (mine.seals[id]?.cycle ?? 1) + 1 };
}

export function resetMine(mine, now, { wipeBags = false } = {}) {
  const miners = wipeBags ? copy(mine.miners) : null;
  for (const m of Object.values(miners ?? {})) m.receipts = [];
  mine.history = [...mine.history, { at: now, veins: copy(mine.veins), seals: copy(mine.seals), miners }].slice(-HISTORY);
  eachPlace(mine, {});
  if (wipeBags) {
    for (const m of Object.values(mine.miners)) Object.assign(m, { seq: m.seq + 1, bag: emptyBag(), tokens: 0, drops: [], receipts: [] });
  }
  mine.revision += 1;
}

export function rollbackMine(mine) {
  const last = mine.history.pop();
  if (!last) refuse("nothing_to_rollback");
  eachPlace(mine, last);
  for (const [id, old] of Object.entries(last.miners ?? {})) {
    mine.miners[id] = { ...old, seq: Math.max(old.seq, mine.miners[id]?.seq ?? 0) + 1 };
  }
  mine.revision += 1;
}

export function mineSummary(mine, now) {
  return {
    revision: mine.revision,
    miners: Object.keys(mine.miners).length,
    seals: Object.fromEntries(MINE_SEALS.map(({ id }) => [id, sealNow(mine, id, now).status])),
    resting: MINE_VEINS.filter(({ id }) => veinNow(mine, id, now).readyAt).map(({ id }) => id),
    snapshots: mine.history.length,
    guards: Object.keys(mine.guards ?? {}).length,
  };
}
