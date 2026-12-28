# The Diggings: cavern mining (v0.9.0, issue #49)

v0.9.0 integrates this branch with v0.8.0 Grommet's First Walk (verified AI
resident identity, signed capabilities, runner, patrol and security hardening)
and the v0.8.1 auth uptime hotfix. Mining remains human-only: verified AI
residents can stay connected and walk around town while humans mine, but all
durable-world routes (including `/world/mine/act`) return `agent_scope_denied`
for agents and they never start automatic mining clients or world polling. AI
mining permissions are a future mission.

An optional branch of the Hidden Cavern, off the landing and on the far side from the crystal puzzle. Swing at veins, pick up the ore, trade it for cartoon dynamite and open two cracked rock seals. All of it is game fiction: tokens, timers and slide whistles.

**It is off by default, in both places it can be switched on.** With `MINING` off, the cavern has exactly the same shape, collision and drawing as v0.7.0.

## Switching it on (test town)

1. `config.js` of the test site (`config.test.example.js` already has it):

   ```js
   WORLD: { ENABLED: true },
   FEATURES: { CAVERN: true, MINING: true, RACES: true, VOICE: true },
   ```

2. The test service's env file: `WORLD_STATE_ENABLED=true`, `WORLD_STATE_FILE=...` and `WORLD_MINING_ENABLED=true`. Then restart it.

The live profile has its own separate `WORLD_ALLOW_LIVE_MINING=true` switch. It is off by default, enables only mining, and does not turn on construction or scenario mutations (`WORLD_ALLOW_LIVE_MUTATIONS` stays separate and off until the owner commissions it). Without it, live mining stays shut with `live_mining_disabled` even if `WORLD_ALLOW_LIVE_MUTATIONS` is set.

If the site has mining on but the service doesn't, or can't be reached, the mine can be walked but not worked. The sign says CLOSED and every vein says why. Nothing is faked locally.

## Budgets

| Service setting | Default | Meaning |
| --- | --- | --- |
| `WORLD_MINING_STRIKE_COOLDOWN_MS` | 1500 | Rest between swings, per resident |
| `WORLD_MINING_DAILY_STRIKES` | 240 | Swings per resident per UTC day |
| `WORLD_MINING_RESPAWN_MINUTES` | 15 | How long a worked-out vein rests, and how long its loot waits |
| `WORLD_MINING_SEAL_OPEN_MINUTES` | 720 | How long a seal stays open |
| `WORLD_MINING_BAG_LIMIT` | 60 | Pieces of ore in a bag |

Up to 3 sticks of dynamite can be carried. Vein strengths, seal loot and trades are in `server/src/mine.js`.

**Rate limits.** `RATE_LIMIT_MAX` (60 a minute by default) counts per visitor address, and steady mining uses up to 40. Behind a Cloudflare tunnel, set `TRUST_PROXY=cloudflare`, or the whole town shares one allowance and two miners will hit it.

## How it works

- **The service decides.** The browser says what it wants to do. `server/src/mine.js` decides what happens and stores it with the rest of the town.
- **Sharing a vein.** Everyone who swung gets their own pile: a piece per swing, plus one for teamwork. Only the owner can see or take a pile.
- **Two people at once.** Actions are applied one at a time. The second person to finish a vein or light a seal is told, and keeps their dynamite.
- **Replays.** Each action carries the resident's next sequence number, so an old request can never be applied again. The last 8 answers are kept, so a lost reply can be asked for again safely. Mining doesn't use the store's shared list of 500 idempotency records, because a busy mine would push construction and profile records out.
- **Delete, recreate and eviction.** Deleting a profile still removes the profile, private feedback, mining bag, loot, tokens, receipts, veins' swing credit and rollback history traces. To stop delete/recreate or capacity eviction from resetting limits or replaying an already-accepted action, the mine keeps one small pseudonymous guard per departed resident, keyed by a one-way hash of the resident id. It stores only the next sequence number, UTC day, strike count, cooldown timestamp, last activity and expiry. It never stores the raw resident id, display name, bag, loot, tokens or receipts. Guards expire after 30 days and at most 5,000 are kept (oldest pruned first); expired guards are pruned on the next mining action. `GET /world/state` reports `retention.mineGuardDays`. A returned resident starts with an empty bag and must fetch the current sequence and wait out any retained cooldown/daily limit.
- **Late arrivals and reconnects** read the same state as everyone else. Players nearby nudge each other's browsers to look again; the nudge carries no facts and is rate limited.
- **Seals** hold from the outside only. If one closes while you're behind it, you can walk out.
- **The countdown** shows only to people in the Diggings. Nobody is hurt or moved.
- **Reduced flashes** (under You, or the device's reduced-motion setting) removes the flash and camera shake and thins the debris. Sound Off mutes it all.

`POST /world/mine/act`, proof action `mine-act`. Payload: `idempotencyKey`, `seq`, `act` and that act's fields (`strike`: `veinId`, `cycle`; `collect`: `dropId`; `trade`: `offerId`; `blast`: `sealId`, `cycle`). Anything extra is refused.

## What is stored

Under `mine` in the world store: vein and seal state, per resident their bag, sticks, waiting loot, today's swing count and last 8 answers, plus the bounded hashed enforcement guards described above. **Town Hall → Profile & privacy** includes the bag in the export, and deleting the profile deletes it, snapshots included. There is no schema change: v0.8.1 loads the file and leaves the new key alone.

## Operator controls

Test and development profiles only:

```bash
world-admin.js status
world-admin.js mine reset --confirm               # veins and seals back to new, bags kept
world-admin.js mine reset --confirm --wipe-bags   # bags emptied too
world-admin.js mine rollback --confirm            # undo the last reset (5 are kept)
```

**Stop the service first, and start it again afterwards.** The service reads the store once, at start-up, so a change made while it is running is not seen and is overwritten by its next save. This is true of every `world-admin` command that writes.

Rolling back a `--wipe-bags` reset restores the old bags and drops anything collected since.

## Turning it off

- Client: remove `MINING` from `FEATURES`. The branch disappears.
- Service: `WORLD_MINING_ENABLED=false` and restart. Bags are kept.
- Whole release: revert the merge. The store needs no change.

## Known limits

- The service doesn't know where anyone is standing. A modified browser could mine without walking there. It still can't beat the cooldown, the daily limit, a closed seal or the replay checks.
- Other players see cracks appear within about 5 seconds, not instantly.
- Not tested on a real phone or a real Cloudflare tunnel. The automated run uses an emulated phone screen.
- Mining is human-only and AI mining permissions are a future mission. Verified Grommet can remain connected and patrolling while humans mine, and is denied `/world/mine/act` and `/world/state` with `agent_scope_denied`.

## Checking it

```bash
cd server && npm test
NODE_PATH=/path/to/node_modules node scripts/two-browser.mjs --out evidence
```

Results: [`docs/evidence/v0.9.0`](evidence/v0.9.0) (v0.8.0 baseline remains in [`docs/evidence/v0.8.0`](evidence/v0.8.0)).
