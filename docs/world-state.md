# Durable world state, resident memory, weather, test plot and first scenario (Mission 05 / issue #31)

Mission 05 adds the first durable, server-authoritative vertical slice for
Rivet's shared world while keeping live `config.js`, existing Discord auth,
presence privacy and gameplay intact.

## Storage dependency choice

**Chosen store:** a per-town versioned JSON snapshot file outside the static web
root, written atomically (temp file + `fsync` + rename) with schema migrations
and pre-migration/pre-restore backups. This avoids adding any npm dependency and
works on the existing Node >=20.6 service runtime. It is intentionally bounded
(profiles, journal entries, notices, audit, idempotency records, construction
history and scenario history are capped/pruned). A SQLite adapter can replace
the `WorldStore` class later if dataset size warrants it; the service API and
schema contract are separate from the storage implementation.

- Store file: `WORLD_STATE_FILE` required when `WORLD_STATE_ENABLED=true`.
  Config validation refuses paths inside the static web root/repository.
- Town isolation: the file records `townId` (configured `TOWN_AUDIENCE`) and
  `deploymentProfile`; loading a store with a different town/profile fails
  closed (`wrong_town_store` / `wrong_profile_store`). Test and live must use
  separate files, envs, audiences, guilds, keys and sites.
- Schema: `schemaVersion: 1` with `townId`, `deploymentProfile`, timestamps,
  `revision`, `weather`, `profiles`, `journal`, `notices`, `construction`,
  `scenario`, `mine` (veins/seals/bags plus bounded pseudonymous guards) and
  `audit` with bounded `idempotency`. Future migrations run in order
  and back up the previous file before writing.
- Backup/restore: operator CLI `backup --out <path>` and
  `restore --from <path> --confirm`, with town/profile validation and an
  automatic pre-restore backup.
- Presence/auth sessions remain in their existing ephemeral in-memory stores;
  durable world state is distinct and holds no refresh tokens, player keys,
  room passwords, chat transcripts or raw Discord ids.

## Authenticated API and proof contract

All world actions use `POST` with a current resident credential, fresh
proof-of-possession and an active current session (rotated/revoked/expired
credentials fail). The proof binds the action and a canonical sorted-key JSON
payload digest:

```text
rivet-auth-v1|world|<audience>|<credentialId>|<issuedAt>|<action>|<payloadDigest>
```

Payload digest is base64url SHA-256 of the canonical sorted-key JSON payload.
Mutating actions include a 16–64 char base64url `idempotencyKey`; repeating the
same resident/key/fingerprint returns the stored result (`duplicate: true`) and
a different payload with the same key returns `409 idempotency_conflict`.
Requests are CORS-restricted to configured town origins and rate limited per
route plus per-resident fixed windows. `idempotency` records expire (default
10 minutes) and are bounded.

| Route | Action | Scope |
| --- | --- | --- |
| `POST /world/state` | `state` | Own profile/journal + shared weather, noticeboard, construction and public scenario view |
| `POST /world/profile` | `profile-update` | Save own opt-in profile (look, collectible ids, privacy flags) |
| `POST /world/profile/delete` | `profile-delete` | Delete own profile, private journal entries and mining bag; bounded pseudonymous mining guard remains |
| `POST /world/journal` | `journal-add` | Submit explicit consented private feedback |
| `POST /world/journal/delete` | `journal-delete` | Delete own journal entry |
| `POST /world/construction/place` | `construction-place` | Place approved primitive on protected test plot |
| `POST /world/construction/remove` | `construction-remove` | Remove own object |
| `POST /world/construction/undo` | `construction-undo` | Undo own last placement/removal |
| `POST /world/scenario/interact` | `scenario-interact` | Discover the hidden hatch / submit allowlisted cooperative clues |
| `POST /world/mine/act` | `mine-act` | Cavern mining, off by default; see [`cavern-mining.md`](cavern-mining.md) |
| `POST /world/pit/act` | `pit-act` | Blast Pit throws and refills, off by default; see [`blast-pit.md`](blast-pit.md) |

`GET /world` is not exposed; weather/state is fetched through the signed state
route so private self data cannot leak. When `WORLD_STATE_ENABLED=false`
(default) the service returns `503 world_disabled`; client kiosks show a clear
inactive state and existing gameplay works unchanged.

## Resident profile and consolidation/privacy

- Client save remains local by default. Saving a profile is an explicit opt-in
  through **Town Hall → Profile & privacy**.
- Stored fields: opaque resident id (from the verified credential `sub`),
  sanitized display name, look indices, collectible id list (0–27), derived
  `golden-hard-hat` achievement marked `source: "client-reported"`,
  `verified: false`, privacy flags (`syncEnabled`, `shareDisplayName`,
  `shareStats`) and timestamps. Raw Discord ids, chat, tokens, refresh tokens,
  IPs and location are never stored.
- Returning residents syncing the same verified identity can load look and
  collectible union across browsers. Collectible progress is explicitly
  labeled client-reported, not cheat-proof/competitive scoring. Standalone
  invite mode remains local-only.
- On enter, if the stored profile has `syncEnabled`, the client merges the
  saved look/collectibles into the local save. Export shows the exact private
  JSON (profile, journal, retention). Delete requires a second confirmation
  and removes profile + own private journal entries + mining bag from the
  durable store; public world objects remain world state (operator rollback
  handles them). Mining keeps only a small hashed enforcement guard (sequence,
  UTC day/strike count, cooldown, last activity, expiry) for 30 days, capped at
  5,000 entries, with no raw resident id, name, bag, loot, tokens or receipts;
  see [`cavern-mining.md`](cavern-mining.md).
- `GET /world/state` returns only the caller's own profile/journal; no public
  profile/leaderboard endpoint exists yet. Two residents cannot read or delete
  each other's records (covered by tests).

## Consent-based town feedback journal (issue #16 slice)

- Only explicit feedback submitted in Town Hall with the consent checkbox is
  stored; there is no passive capture of chat, Discord, voice, DMs or presence.
  Existing local chat is unchanged.
- Categories: `bug`, `idea`, `question`; text ≤1000 chars, optional context
  ≤300, optional app version ≤24. Control characters stripped; accidental
  credential-like material (`#pass=`, `#invite=`, `rivet1` credentials, bearer
  tokens, GitHub/OpenAI-like tokens, JWT shapes, refreshToken/password
  assignments) is redacted to `[redacted]` before storage.
- Retention: default 180 days for explicit feedback (`WORLD_FEEDBACK_RETENTION_DAYS`),
  pruned on cleanup/CLI; each entry carries `retainedUntil`.
- Rate limits: default 10 entries per 10 minutes per resident plus per-route
  limits (`WORLD_JOURNAL_RATE_PER_TEN_MINUTES`). Residents can list/delete only
  their own entries.
- Owner review/export: `server/scripts/world-admin.js summary --since ... --category ... --version ...`
  (or `export-feedback --out <file>`, mode `0600`) produces a private local
  export with pseudonymous `residentRef`, raw explicit text marked untrusted
  and `proposedIssueTitle` marked `requiresOwnerReview: true`. Nothing is
  auto-published to GitHub; owner review is required. Public noticeboard only
  contains server-authored approved fictional world notices.

## Shared weather (issue #28 Phase A slice)

- Deterministic `weatherAt(seed, now, { segmentSeconds })` supports clear,
  clouds, rain, snow, fog, wind and thunderstorm; each segment has intensity,
  wind speed/direction and 2–4 bounded lightning timestamps separated by ≥5 s.
- Seed is persisted per town in the durable store (derived from town id by
  default); every client computes/receives the same state for the same time,
  so late joins, reconnects and service restarts agree. `WORLD_WEATHER_SEGMENT_SECONDS`
  defaults to 120.
- Client `js/weather.js` renders a capped 2D overlay (fewer particles on touch
  or Low quality; zero fog particles), respects document hidden, and uses
  reduced lightning opacity when **You → Weather flashes → Reduced** is chosen
  or the OS `prefers-reduced-motion` matches. Sound Off mutes synthesized
  thunder; no autoplay and no paid/weather service calls.

## Protected Experimental Test Plot (issue #28 Phase C slice)

- One fixed plot (`test-plot`, 5×5 cells, 1.6 m cell size, max 15 objects)
  outside the live mutation path. Approved primitives only: `floor`, `wall`,
  `column`, `beam`, `bench`, `roof` with fixed dimensions/colors; no scripts,
  uploads or arbitrary geometry.
- `js/plot.js` mirrors the server contract (parity-tested). Client grid selects
  cell + primitive + 90° rotation and renders a translucent 3D ghost preview
  via `World.setConstructionPreview`; confirmation sends the signed place
  action. Server validates plot/primitive/cell/rotation, occupancy, quota and
  ownership; successful state renders real boxes for every client.
- Remove is owner-only; undo reverts the caller's last place/remove if still
  applicable; concurrent placements in one cell have a single winner. Durable
  objects survive service restart. Operator CLI can roll back plot revision:
  `world-admin.js plot rollback --revision <n> --confirm`.
- **Live destructive mutations are refused** (`WORLD_ALLOW_LIVE_MUTATIONS=false`
  by default; `live_world_mutations_disabled`). Use the isolated test profile.
  Mining has its own separate `WORLD_ALLOW_LIVE_MINING` gate, also off by
  default, which does not enable construction or scenarios; see
  [`cavern-mining.md`](cavern-mining.md).

## Hidden-cavern surprise scenario (issue #30 first cartridge)

- Authored typed cartridge `hidden-cavern` v1 under the test plot. Trigger
  metadata: armed, weather in (`fog`, `thunder`), minimum active residents 1.
  The exact twist is not announced; the Experimental Laboratory inherently
  includes surprise fictional world events and residents can opt out in
  **Town Hall → Profile & privacy → Surprise events** (hides hatch/prompt in
  the client).
- Server director controls (operator CLI only, test/development profiles only,
  confirmation flags):
  - `director preview [--seed s] [--weather type]`
  - `director trigger --confirm [--seed s]`
  - `director pause --confirm`
  - `director arm` / `director arm --disarm`
  - `director reset --confirm`
  - `director rollback --confirm`
- `SoulSmith`-inspired seven-dimensional seeded metadata (`discovery, place,
  intensity, rarity, presence, energy, turn`) is derived deterministically and
  stored as typed fiction metadata; there is no SoulSmith service coupling,
  uncontrolled generation, AI autonomy or hidden monitoring.
- Public state exposes only `status`, armed flag (when idle), hatch location
  (only needed to interact), discovery count and, if the caller discovered it,
  discovery text + clue list. Clue text is hidden until found globally/by the
  caller; clue solutions/IDs are not exposed before discovery. Server enforces
  active status, discovery-before-clue, allowlisted clue ids, idempotency and
  rate limits.
- Residents discover the hatch by walking near it and pressing E/tapping;
  cooperative clues (`lantern-mark`, `chalk-map`) are shared across residents;
  collecting all writes one server-authored public noticeboard entry. State
  persists across restart. No external AI gateway exists yet; the service API
  is a clean scoped action boundary for future #14 work.

## Operator setup and rollback

1. Generate/keep a private test env file outside the repo with
   `WORLD_STATE_ENABLED=true`, `WORLD_STATE_FILE=/var/lib/rivet-test/world.json`
   (outside static root, mode `0600` directory), `DEPLOYMENT_PROFILE=test`,
   distinct audience/issuer/guild/role/keys/rooms. Do not change live config.
2. Enable `WORLD: { ENABLED: true }` in the test static config only. Start the
   isolated test service and verify `/ready` profile/audience; the client
   polls signed `/world/state`.
3. Health/check/administration:

   ```bash
   node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/world-admin.js status
   ... world-admin.js backup --out /var/backups/rivet-test/world.json
   ... world-admin.js director preview --seed demo
   ... world-admin.js director trigger --confirm --seed demo
   ... world-admin.js director rollback --confirm
   ... world-admin.js plot rollback --revision 0 --confirm
   ... world-admin.js summary --category idea
   ... world-admin.js prune
   ```

4. Rollback: stop the test service; restore a backup with `restore --from ...
   --confirm` (or revert the test config/disable `WORLD_STATE_ENABLED`); live
   service/config/store are untouched. The CLI refuses the live profile. Never
   run `world-admin.js` against a world file while another service or CLI
   writer is active: the atomic JSON store serializes within one process only.
   Cooperative Public Works reset/rollback follow the same backup and
   single-writer procedure in [`docs/public-works.md`](public-works.md).

## Limitations / remaining tasks

- Live profile keeps destructive world mutations disabled; promoting any
  construction/scenario to live requires an explicit owner decision and
  review.
- Profiles/achievements are client-reported; no server-validated competitive
  leaderboard yet. No `/rivet leaderboard` or `/rivet event` command yet.
- No public profile sharing endpoint, no private moderator dashboard UI; owner
  summary/export is via local CLI. No GitHub auto-proposal publishing.
- Weather is stylized rendering over the existing world (no real weather data,
  no tornadoes yet); construction objects are non-colliding visual pieces in
  this first slice, not a general physics/building engine; cavern is a
  discovery/clue vertical slice rather than a full 3D interior puzzle room.
- Single-process atomic JSON store; horizontal scaling would need shared
  storage. Service crash between temp write and rename leaves old snapshot
  intact (atomic rename), and a leftover temp file can be discarded.
- Tests cover auth/tamper/rotation/expiry, replay/idempotency, concurrency,
  restart/migration/backup/restore, retention/privacy/redaction, rate limits,
  cross-town/profile isolation, construction validation/quota/undo/rollback,
  scenario preview/trigger/pause/arm/reset/rollback/cooperative clues, weather
  determinism and client/server parity. Browser smoke covers new POIs/kiosks.
