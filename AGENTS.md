# AGENTS.md

Repository guidance for AI coding agents working on Rivet.

## What this repository is

Rivet is a small, explorable, browser-based multiplayer town. The client is a
static site deployed from `main` via GitHub Pages; there is no build step, no
bundler, and no root `package.json`. Three.js (`vendor/three.js`), Trystero
(`vendor/trystero.js`) and noble-ed25519 (`vendor/ed25519.js`) are vendored,
and fonts/images are local. Do not add CDNs or external asset URLs.

There are two ways to enter the town:

- **Standalone invite mode** (`DISCORD_AUTH.ENABLED: false`): browser-local
  Ed25519 passes form a signed invitation chain; state is in `localStorage`.
- **Discord resident mode** (`DISCORD_AUTH.ENABLED: true`): a self-hosted Node
  service under `server/` handles Discord OAuth, Rivet-role admission,
  short-lived signed credentials, presence, the Discord bot, and optional
  durable-world/Hive/Works APIs. Browsers connect peer-to-peer over WebRTC;
  the service is not a game server.

There is no authoritative gameplay server. Shared gameplay state (football,
races, cavern puzzle, weather, shop playback) is peer-hosted and must be
deterministic, bounded, validate against real player/physics state, and rate
limit per sender. Modified clients can always lie about their own state; this
is a documented limit, not a bug to paper over.

## Commands

### Run the static client

```bash
python -m http.server 8000
# then open http://localhost:8000
```

Opening `index.html` as a `file://` URL does not work.

### Automated tests

All tests live under `server/test/`, including tests that import browser
modules from `js/` (pure logic modules are DOM-free so Node can import them).
There is no root test script.

```bash
cd server && npm test                    # node --test test/*.test.js
cd server && node --test test/v070-cavern-races.test.js   # one file
```

Node `>=20.6`, ESM (`server/package.json` has `"type": "module"`), no npm
dependencies. Use `node:test` and `node:assert/strict`. `server/test/helpers.js`
provides `createTestContext()`: a real HTTP auth service, temporary signing
key, programmable mock Discord API and temp dir cleanup. Tests that construct
`World` headlessly install a canvas/document stub via `globalThis.document`
(see `server/test/v070-cavern-races.test.js` and
`pocket005-world-collision.test.js`). Tests use the real `Player`/`Physics`
walking code for cavern and race courses; geometry or collision changes must
keep those passing.

### Run the auth service

Configuration is fail-closed in `server/src/config.js`: errors name the
environment variable, never its value. Private files (env, signing key, world
store, agent registry) must stay outside the repository root, which is the
static web root (`server/src/paths.js` `STATIC_WEB_ROOT` / `isInside`).

```bash
node --env-file="$HOME/.config/rivet-auth/auth.env" server/index.js
node server/scripts/generate-signing-key.js "$HOME/.config/rivet-auth/signing-key.pem"
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/register-commands.js
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/world-admin.js status
```

Copy `server/.env.example` to a private file outside the repo (mode `0600`).
Never commit `.env`, `server/.env`, `auth.env`, `*.pem`, `server/secrets/`, or
any real Discord/GitHub/Hive credentials. `config.js` is public; anything in it
is visible to every visitor.

Endpoints and proof contracts (credentials `rivet1.<payload>.<sig>`, proofs
`rivet-auth-v1|...|`) are defined in `server/src/contract.js` and mirrored in
`js/discord-auth.js`. Keep both sides in sync and add parity/regression tests
for any contract change. Similarly, `js/plot.js` mirrors
`server/src/world-format.js`.

### Browser / benchmark scripts

```bash
# Fixed-camera headless renderer benchmark (needs Google Chrome/Chromium or CHROME_BIN)
node scripts/benchmark.mjs --suite core --samples 8 --out bench/results/out.json

# Two real Playwright browsers against local auth/world service and local relay.
# Playwright and ws are NOT repo dependencies; install them anywhere and point NODE_PATH at them.
NODE_PATH=/path/to/node_modules node scripts/two-browser.mjs --out evidence

# Operator headless AI resident runner (Playwright/Chromium required, not a repo dependency).
# Needs AGENTS_ENABLED=true + AGENTS_FILE outside the repo and an agent created by server/scripts/agent-admin.js.
NODE_PATH=/path/to/node_modules node scripts/agent-runner.mjs --agent grommet \
  --secret-file "$HOME/.config/rivet-auth/grommet.secret" \
  --action-token-file "$HOME/.config/rivet-auth/grommet.action.token" \
  --operator-token-file "$HOME/.config/rivet-auth/grommet.operator.token" \
  --url http://localhost:8000/ --api-port 8791
RIVET_AGENT_OPERATOR_TOKEN_FILE="$HOME/.config/rivet-auth/grommet.operator.token" \
  node scripts/agent-runner.mjs --control status   # pause|resume|disconnect|revoke|...
```

`scripts/two-browser.mjs` never contacts the live town, reads `config.js`
without changing it, and asserts its hash is unchanged. The benchmark harness
does not load the cavern/race/voice modules today; extend it before making
performance claims about new content.

## Layout

| Path | Responsibility |
| --- | --- |
| `index.html`, `css/style.css` | Static UI shell and HUD/panel markup |
| `config.js` | Live town's public client settings (committed as configured) |
| `config.test.example.js` | Isolated Experimental Laboratory test profile example |
| `js/main.js` | Large glue module: gate, scene setup, networking handlers, panels, chat, game loop |
| `js/world.js`, `train.js`, `player.js`, `physics.js`, `avatar.js`, `ball.js` | Procedural town geometry/physics, movement, avatars, football |
| `js/avatar-models.js`, `bee-avatar.js` | Which body a verified identity gets, and Grommet's bee. Add future Choir bodies to `AGENT_MODELS` |
| `js/*-core.js` | DOM-free rules: cavern, races, football scoring, agent actions, etc. |
| `js/discord-auth.js`, `net.js`, `invite.js`, `presence.js`, `resident-session.js` | Auth client, P2P handshake/credential gating, invite chain, presence, lifecycle decisions |
| `js/world-client.js`, `weather.js`, `plot.js`, `attractions.js`, `town-map*.js`, `waypoint-*.js`, `hud-layout.js` | Optional world service client, shared weather, attractions/navigation/map |
| `js/grommet-kiosk.js`, `hive-library.js`, `works-kiosk.js`, `storefront-music.js`, `spatial-audio.js`, `shared-playback.js` | Storefront kiosks, Hive/Works UI, audio |
| `js/cavern-core.js`/`cavern.js`, `race-core.js`/`race.js`, `voice.js`, `audio-mixer.js`, `quality.js`, `environment.js`, `releases.js` | Cavern, races, voice, audio, graphics, deployment profiles, changelog |
| `js/cinematic-core.js`, `cinematic.js`, `cinematic-shaders.js`, `resonance-storm.js` | Optional Cinematic renderer: DOM-free budgets/mood/storm rules, WebGL 2 pipeline, GLSL, lab-only storm scene |
| `lab/` | Isolated Graphics Lab page (no auth, no network); `scripts/lab-benchmark.mjs` records it |
| `js/vortex-core.js`, `vortex-lab.js`, `vortex-panel.js` | Ohm's Vortex Lab: DOM-free controls/lease rules, building and tornado, control desk |
| `js/pit-core.js`, `blast-pit.js`, `pit-panel.js` | The Blast Pit: deterministic digging and aiming, quarry and explosions, throwing desk. Rules in `server/src/pit.js` |
| `js/trail-core.js`, `whispering-trail.js` | Whispering Creek Trail: DOM-free path/waterfall rules, heightfield, water, mist, foliage and audio distances |
| `js/asset-core.js`, `glb.js`, `asset-engine.js`, `foundry-core.js`, `foundry.js`, `asset-panel.js` | Asset Foundry: manifest/budget/LOD rules, self-contained GLB reader, async cache/instancing/chunk streaming, demo layout/venue, diagnostics panel |
| `js/interior-core.js`, `interior-view.js` | Reusable walkable interiors: room/door/collider/anchor/path/spawn rules plus swinging door, lazy Foundry furniture, warm lights and distance culling |
| `js/theatre-core.js`, `theatre-adapter.js`, `theatre-view.js`, `theatre-panel.js` | The Mechanical Theatre: theatre room/cast/cues/budgets/audio rules, versioned mock ChatBridge adapter and synchronized show controller, stage/venue view, director panel |
| `js/hive-venues-core.js`, `hive-venue-session.js`, `hive-venue-panel.js`, `hive-venue-view.js` | Spatial Hive venue registry and contract, in-memory private session state machine, responsive conversation panel, world counter indicator |
| `js/public-works-core.js`, `public-works-view.js`, `public-works-panel.js` | Cooperative Public Works: declarative project manifests/recipes/stages, geometry/collision validation, construction site and animated pyramid view, delivery/noticeboard panel |
| `server/src/public-works.js` + `docs/public-works.md` | Server-authoritative atomic material deliveries from mined bags, shared milestones, acknowledgements, reset/rollback and future agent contract boundary |
| `js/arcade-core.js`, `arcade-view.js`, `arcade-panel.js` | Meistro's Circus Arcade: retro-futuristic room/catalog/HTTPS-allowlist/Project963-contract/meetup/challenge/audio rules, animated neon venue view, touch-friendly launcher & meetup panel |
| `assets/foundry/`, `scripts/build-foundry-assets.mjs`, `scripts/validate-assets.mjs` | Original CC0 GLBs and manifest, offline asset builder, manifest/hash/GLB validator |
| `js/near-blend.js` | See-through blending that Cinematic won't haze over; use it for new translucent effects |
| `js/agent-core.js`, `agent-protocol.js` | Verified AI resident action API, pathfinding/patrol, tool manifest |
| `server/src/app.js` | HTTP handler/routes via `createAuthService(config, deps)`; injectable deps for tests |
| `server/src/crypto.js`, `contract.js`, `store.js`, `presence.js`, `bot.js` | Credentials/keys, proof messages, in-memory sessions, presence registry, Discord bot |
| `server/src/agents.js` | Operator-provisioned AI agent registry (secret hashes, pause/revoke) |
| `server/src/world-*.js`, `scenario.js`, `weather.js` | Optional durable world store/service and scenario director |
| `server/src/works.js`, `hive.js`, `hive-venues.js`, `config.js`, `paths.js` | Integrations, venue-scoped Hive adapter and fail-closed env parsing |
| `server/test/*.test.js` | Full regression suite (server + DOM-free client modules) |
| `server/scripts/agent-admin.js`, `world-admin.js`, ... | Operator-only CLIs |
| `scripts/agent-runner.mjs`, `two-browser.mjs`, `benchmark.mjs`, `build-foundry-assets.mjs`, `validate-assets.mjs` | Headless agent runner, browser/benchmark and Asset Foundry offline tooling |
| `docs/*.md` | Feature contracts, operator/playtest/rollback guides; `docs/evidence/` holds recorded runs |
| `bench/` | Static benchmark page/scenes and measured JSON results |
| `ROADMAP.md`, `README.md` | Living roadmap and user/maintainer docs |

## Conventions and gotchas

- **File headers:** every `.js`/`.mjs` file starts with
  `// filename: <path>` followed by a short comment explaining intent. Match
  this when adding files.
- **Style:** ESM imports/exports, 2-space indentation, double quotes,
  semicolons. No linter/formatter config exists; do not add one unasked.
- **Pure logic separate from rendering:** put rules in a DOM-free module (often
  `*-core.js`) so `server/test` can import it directly. `js/main.js` is the
  integration/glue layer and should stay as small as practical.
- **Interiors:** feature `INTERIORS`; room definitions live in
  `js/interior-core.js` (and `js/theatre-core.js` for the opt-in `THEATRE`
  room, which also needs `INTERIORS`), collision is installed by
  `installRoomPhysics`, and doors derive open/close from shared verified player
  positions (no new channel or agent authority). Doors/seat colliders use
  `Physics.door()` dynamic boxes; ceilings use `Physics.ceilingBox()` so jumping
  into a low slab clamps the head rather than pushing sideways. Keep cosmetic
  interior props lazy and culled, and validate spawns with
  `recoverInteriorSpawn` before teleporting on reconnect.
- **Theatre:** keep the mock ChatBridge show clearly labelled and local. No
  external AI calls, network requests, recording or private-conversation access
  without separate authorization. Future live adapters must use the versioned
  `rivet-theatre-adapter/1` contract; the director panel's mock notice must stay
  visible.
- **Hive venues:** feature `HIVE_VENUES` (also requires `INTERIORS`); server
  `HIVE_VENUES_ENABLED` defaults false, with `HIVE_VENUE_PROVIDER=mock` by
  default. The frozen venue registry in `js/hive-venues-core.js` owns
  service/agent identities, anchor, operations and the
  `rivet-hive-venue/1` contract; mirror any proof changes in
  `server/src/contract.js` and `js/discord-auth.js`. Every interaction is
  authenticated with the venue proof bound to action/venue/session/payload
  digest, human-only and resident-isolated. Private history stays in memory in
  the panel/server session: never broadcast it to town chat, write it to
  `localStorage`, record it, query private memory, expose credentials, run
  tools or call an invented/paid endpoint. Start makes zero upstream calls; a
  real ChatBridge adapter is explicit operator configuration only
  (`HIVE_VENUE_PROVIDER=chatbridge`, an approved `HIVE_VENUE_CHAT_URL`,
  `HIVE_VENUE_CHAT_APPROVED=true` and conversation-only
  `HIVE_VENUE_CHAT_PERMISSIONS=conversation`; fail-closed, bounded reply body,
  redirects rejected, global provider concurrency capped, ignored tool fields).
  Request ids/sequences are reserved before provider awaits with concurrent
  dedupe, session creation is replay-safe, cancellation/expiry/termination
  aborts upstream calls and discards late replies, and authorization/agent
  state is revalidated before committing. Leaving the venue/panel must safely
  end the session. Keep the mock notice visible.
- **Asset pipeline:** only original or verified redistributable assets belong in
  `assets/`; record rights/hashes in the manifest and run
  `node scripts/validate-assets.mjs`. Runtime asset loading stays same-origin,
  uncompressed core glTF 2.0 with procedural fallbacks; no remote URLs, CDNs or
  decoder packages. Keep collision on simple proxies, never on cosmetic meshes.
- **Procedural world:** `js/world.js` builds everything from code with a fixed
  seeded PRNG (`seeded(1871)`) so every browser sees the same town. Do not use
  unseeded randomness for shared layout/rules. `World` accepts
  `{ touch, month }` so tests/benchmarks can fix season/time.
- **Contracts drift risk:** duplicate constants live in several places
  (`plot.js` vs `world-format.js`, `pit-core.js` vs `server/src/pit.js`, `contract.js` vs `discord-auth.js`,
  `releases.js` version vs `server/package.json`, and the agent capability list in
  `agent-core.js`, `server/src/agents.js` and `discord-auth.js`). Update both and run tests.
- **Identity is from signed data only:** never trust a display name, query
  parameter, or request body field for identity/role/kind. Server derives kind
  and ids from the verified credential; client derives labels from verified
  credential payloads. Agent credentials are `kind: "agent"` with an `agentId`,
  distinct `agent:<id>` subject and signed `capabilities`, issued only via the
  operator-provisioned gateway; humans cannot self-declare `kind: "agent"`.
  Server integration routes and `/presence/list` are human-only; peers accept
  from agents only `state` and granted public `say`; controller actions/patrol
  require their signed capability. The runner API is loopback-only with
  separate action/operator Bearer tokens, strict Host/Origin/content-type
  checks and a pinned town origin/path; never send credentials to foreign
  frames, redirects or pages.
- **Cooperative Public Works:** feature `PUBLIC_WORKS` (off by default); server
  `WORLD_PUBLIC_WORKS_ENABLED` (needs `WORLD_STATE_ENABLED`), with a separate
  `WORLD_ALLOW_LIVE_PUBLIC_WORKS` live switch. Manifests live in
  `js/public-works-core.js` and server rules in `server/src/public-works.js`.
  Deliveries reuse the mining bag through `spendMineResource`, are atomic in
  `WorldStore.update`, carry the resident's mining `seq` plus an idempotency
  key, and are bounded human-only proofs (`agent_scope_denied` for agents).
  Optional acknowledgements use signed credential names; never store raw
  resident ids in public works state. Reset/rollback are test-profile operator
  actions via `world-admin.js public-works ... --confirm`. The proposed
  `rivet-public-works-agent/1` contract (issue #63) is documentation/validation
  only and grants no new agent mining, mutation or inventory authority.
- **Geometries for new places:** run manifest, placement and collider checks
  (`validatePublicWorksManifest`, `validatePublicWorksPlacement`,
  `publicWorksColliderProblems`) and keep protected geometry clear of roads,
  the railway, terrain edits and interaction spots; `World` venues use `clear`
  only unless a tested `dig` field is required.
- **Feature flags:** `featureEnabled(config, name)` is strict opt-in
  (`config.FEATURES?.[name] === true`); missing means off. `config.js` currently
  explicitly enables `CAVERN`, `RACES`, `VOICE` for live. New features should
  default off and be explicitly enabled (`THEATRE` and `HIVE_VENUES` also require `INTERIORS`).
  Operator server features
  (`WORLD_STATE_ENABLED`, `HIVE_LIBRARY_ENABLED`, `HIVE_VENUES_ENABLED`, `WORLD_PUBLIC_WORKS_ENABLED`, `GITHUB_WORKS_ENABLED`,
  `AGENTS_ENABLED`) also default false.
- **Two renderers:** Classic must keep working untouched. `CinematicRenderer.attach()`
  may swap materials and add its particle mesh, and `detach()` must restore every
  one; `render()` gives back any light, fog or opacity it borrows. New surface
  materials belong in `World.mats` so Cinematic can enrich them. Effects are
  cosmetic: never read them back into gameplay, physics or network state.
- **Optional places:** add to `OPTIONAL_ATTRACTIONS` with a `feature`, and give
  `World` a venue (`{ clear, build(kit) }`, or `clearAt(x, z)` for a shape like the
  trail). `openAttractions()` must run before the world and map are built. A venue's
  trees still consume the seeded random numbers, so the rest of town never moves.
- **Ground that changes:** a venue may own a square of terrain (`dig`, on the 2.8 m
  ground grid). Drawing, collision and any score must read the same field. Share the
  list of actions, never the shape, and dig in integers so every browser agrees.
- **Test/live isolation:** deployment profiles (`ENVIRONMENT` client,
  `DEPLOYMENT_PROFILE` server) must use distinct audience/issuer/keys/rooms/
  guilds/role and separate world/agent files. Test profiles must not reuse the
  live audience (`rivet-town-meistro57`); `townSalt()` separates cavern
  puzzles. Do not edit the live `config.js` or live service env for test
  playtests; copy `config.test.example.js` into the test deployment root.
- **Live promotion:** merging to `main` publishes the static site. Do not merge,
  deploy, or restart live services without explicit owner review. Owner runs
  manual steps (Discord apps/roles, DNS/tunnels, Pages, keys, service env).
- **Sessions are in-memory:** restarting the auth service clears OAuth/session
  state and presence, so residents sign in again. `WorldStore` is the optional
  durable piece and requires `WORLD_STATE_FILE` outside the static root;
  destructive world mutations are refused on the live profile by default.
- **Ids and keys:** player keys are raw 32-byte Ed25519 keys encoded base64url;
  browser uses `vendor/ed25519.js`, server uses Node `crypto` with raw-key DER
  conversion. Credentials never exceed 300 seconds TTL; browser renews before
  expiry. Presence proofs use `issuedAt` within 120 s and monotonic
  `issuedAt` tombstone checks.
- **Release notes:** add each release newest-first at the top of
  `js/releases.js`; `APP_VERSION` is derived from `RELEASES[0].version`. Also
  bump `server/package.json`, and update `README.md`/`ROADMAP.md` and relevant
  `docs/*.md` for behavior/operator changes. Keep `config.js` out of feature PRs
  unless a live opt-in is explicitly approved.
- **Agent/determinism/security:** AI residents are visibly labeled `Name [AI]`.
  Agent credentials stay server/operator-private, separate from human Discord
  accounts; scoped actions are allowlisted, `say` is explicitly opt-in and
  rate-limited, and agents must never access private chat, microphones, or
  arbitrary commands. Existing human auth must keep working unchanged.
