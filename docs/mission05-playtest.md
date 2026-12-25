# Mission 05 deployment and playtest checklist

Mission 05 is integrated into the **v0.6.0 integration candidate** alongside the
peer-to-peer football scoring (#37) and waypoint/expandable map (#39)
workstreams. Live `config.js`, live service env and live deployment are
intentionally untouched.

## Reviewable slices / commits
1. Durable versioned world store + authenticated signed `/world/*` API +
   profiles/consent journal/privacy/retention/backup/admin CLI.
2. Deterministic shared weather model + client overlay/reduced flash/thunder.
3. Protected test-plot construction contract, client preview/place/remove/undo,
   server validation/quota/concurrency/rollback.
4. Hidden-cavern authored cartridge, seven-dimensional metadata, discovery/
   cooperative clues/noticeboard, director preview/trigger/pause/arm/reset/
   rollback CLI.
5. Client Town Hall/Test Plot/cavern UI, map/POI/Discord destinations, docs,
   tests, changelog/roadmap updates.

## Automated tests

```bash
cd server && npm test
```

New Mission 05 files:
- `mission05-world-foundation.test.js` — disabled/auth/tamper/rotation/wrong
  session, live mutation guard, town/profile store isolation, config path
  safety, profile/journal persistence across restart, privacy, redaction,
  export/delete, backup/restore, migration rejection, weather determinism.
- `mission05-world-mutations.test.js` — construction validation/collision/race/
  ownership/quota/undo/operator rollback, scenario preview/trigger/pause/reset/
  rollback/arm/cooperative clues/noticeboard, rate limits, restart durability.
- `mission05-client.test.js` — client/server plot+hatch parity, weather
  presentation/reduced flash/budgets/lightning, canonical digest parity, signed
  worldRequest contract and WorldClient action scopes.

Existing Mission 01–04 (including v0.4.1 renewal/presence) tests remain in the
same run.

## Browser smoke checks

- Gate/login (test profile) still works; existing map/store/audio/Works kiosks
  unaffected; TEST badge/version/changelog show v0.6.0.
- Town Hall map pin/Places entry/waypoint/prompt opens the accessible modal:
  Noticeboard shows shared weather and approved notices only; Feedback requires
  consent and lists/deletes only own entries; Profile save/export/two-step delete
  and surprise opt-out work.
- Test Plot pin/Places/prompt opens plot modal: choose primitive/rotation/cell →
  translucent 3D preview; Place persists and appears for another resident;
  occupied cell/quota errors show safely; Remove own/Undo work; other resident's
  piece shows as not removable.
- Weather overlay renders rain/snow/fog/clouds, respects Low/touch budgets,
  hidden tab, Sound Off and Reduced flashes/motion; thunder only on cues.
- When director triggers the hidden-cavern scenario (test service CLI), hatch
  appears near plot unless opted out; E/tap discovers it; cavern modal shows
  discovery text/clues; two residents cooperating on clues completes and adds
  one public notice; pause disables interaction; rollback/reset restore state.
- Desktop and mobile layouts: map/kiosk/prompt/mini-player/touch controls remain
  usable; no console/page errors; performance benchmark regression check if
  time permits (no new per-frame heavy geometry beyond fixed plot shell and up
  to 15 small boxes).

## Owner deployment checklist

- [ ] Review this PR and Mission 04 PR dependency; do not merge unreviewed.
- [ ] Create isolated test world directory/file outside repo (`0600`/`0700`) and
      set `WORLD_STATE_ENABLED=true`, `WORLD_STATE_FILE`, `DEPLOYMENT_PROFILE=test`
      in the test env; enable `WORLD.ENABLED: true` in test static config only.
- [ ] Back up before enabling/admin changes; confirm CLI refuses live profile.
- [ ] Playtest profiles/journal privacy, weather, plot preview/place/remove/undo,
      director preview/arm/trigger/pause/reset/rollback and hidden cavern with
      two authenticated test residents.
- [ ] Confirm `summary`/`export-feedback` output is private local only and no
      auto-issue publication occurs.
- [ ] Reviewed promotion later; update live only after owner approval and
      explicit decision about live-safe weather vs test-only construction.

## Blockers / remaining owner input

- Isolated test service env values (Discord test app/guild/role/keys/HTTPS) from
  Mission 04 remain an external dependency for authenticated browser playtests.
- Storage host path/volume and backup retention policy are operator choices.
- Live promotion policy for weather and any future destructive/construction
  feature needs explicit owner approval (disabled by default on live).
