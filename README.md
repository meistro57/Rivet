<div align="center">
  <img src="assets/rivet-logo.svg" alt="Rivet — A town built on trust" width="800">

  **A little 3D town for the people you choose to let in.**

  [Enter the town](https://meistro57.github.io/Rivet/) ·
  [Report an issue](https://github.com/meistro57/Rivet/issues) ·
  [Town configuration](config.js) ·
  [Living roadmap](ROADMAP.md)

  ![Platform: browser](https://img.shields.io/badge/platform-browser-315546?style=flat-square)
  ![Multiplayer: WebRTC](https://img.shields.io/badge/multiplayer-WebRTC-315546?style=flat-square)
  ![Build: none](https://img.shields.io/badge/build-none-e6ae46?style=flat-square&labelColor=244437)
  ![Access: invite only](https://img.shields.io/badge/access-invite__only-e6ae46?style=flat-square&labelColor=244437)
</div>

---

## Welcome to Rivet

Rivet is a small, explorable multiplayer world that lives in your browser. Wander through the streets, ride the elevated train, climb the rooftops, or meet friends in the square.

There are no registration forms, user accounts, dedicated game servers, or build tools. Rivet is hosted as a static site, and browsers connect directly to each other. Membership is built around signed invitations instead of a central account database.

**It's your town. You decide who comes in.**

## Around town

| Explore | Play together |
| --- | --- |
| Town square, shops and streets | Live chat and emotes |
| Rideable elevated train | Shared football |
| Climbable rooftops and water tower | Map showing other players |
| Creek, steel truss bridge and distant hills | Collect 28 golden rivets for a golden hard hat |
| Shared 20-minute day/night cycle | Desktop and mobile controls |
| The Hidden Cavern: a daily chime puzzle and a vault under the test plot | Three races with shared best times, and push-to-talk voice nearby |
| The Diggings: cavern mining with ore, a supply stall and rock seals (optional, off by default) | Work a vein together and everyone gets a share |
| Winter snow (Dec–Feb) and a lit tree in December | Invite friends and manage your invitation branch |
| Classic and Cinematic renderers, and a side-by-side [Graphics Lab](docs/cinematic.md) (Cinematic is optional, off by default) | One player can use Classic while another uses Cinematic |
| Ohm's Vortex Lab: build a tornado in a glass chamber (optional, off by default) | One person has the levers, everyone watches the same vortex |
| The Blast Pit: throw cartoon dynamite in a quarry (optional, off by default) | Everyone digs the same hole, and can walk down into it |
| Cooperative Public Works: deliver mined materials to a stepped pyramid site (optional, off by default) | Shared stages, persistent milestones and a completion ceremony |
| Storefront kiosks and map waypoints | Shared storefront audio and Discord destination links |
| Durable profiles, feedback journal and noticeboard | Shared weather, test plot construction and authored surprise events |

## Version and changelog

Click the version button beneath the town name in the in-game header to open the release notes. Maintainers: add each new release at the top of [`js/releases.js`](js/releases.js); the header and flyout update from the same source.

## Getting started

### Visit an existing town

Open the link supplied by your host, choose your name and keep your personal pass link somewhere private. You can then return to the town and invite others within the host's configured limits.

### Start your own town

1. Fork or clone this repository.
2. In `config.js`, give your town a unique `APP_ID` and set your preferred `TOWN_NAME`. Leave `FOUNDER` empty until you claim the town.
3. On GitHub, open **Settings → Pages** and choose **Deploy from a branch**.
4. Select `main` and `/ (root)`, then save. Open the Pages URL once deployment finishes.
5. Choose **Claim this town** and enter your name.
6. Press **Invite**, copy the displayed `FOUNDER: "..."` line into `config.js`, and commit. This pins the accepted founder key to your site.
7. Under **You**, copy your personal pass link and keep it somewhere private. It is the recovery link if your browser data is cleared.

> **Important:** Claiming a town and then pinning its founder key are separate steps. Until the key is published in `config.js`, the site is not locked to your founder identity. Never commit your private pass link or share it publicly.

### Run locally

With Python 3 installed, from the repository root:

```bash
git clone https://github.com/meistro57/Rivet.git
cd Rivet
python -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000).

No package installation or compilation is required. Opening `index.html` directly as a local file will not work; use the HTTP server.

## Controls

| Action | Desktop | Mobile |
| --- | --- | --- |
| Move | W A S D / arrow keys | Left stick |
| Run | Shift | Push the stick to its edge |
| Look | Click, then move the mouse (or drag) | Drag anywhere |
| Jump | Space | Jump |
| Talk | Enter | Talk |
| Emote | 1–4 | Emote |
| Map & waypoints | Click the minimap or focus it + Enter; drag/wheel/+/-/Reset/Center on me | Tap the minimap; drag, pinch or use the map controls |

## How Rivet fits together

```mermaid
flowchart TD
    Site["Static site · GitHub Pages"] --> A["Founder browser"]
    Site --> B["Guest browser"]
    Site --> C["Guest browser"]
    A <-->|WebRTC| B
    B <-->|WebRTC| C
    A <-->|WebRTC| C
    A -. encrypted introductions .-> R["Nostr matchmaking relays"]
    B -. encrypted introductions .-> R
    C -. encrypted introductions .-> R
```

- **Three.js** renders the world, avatars, physics interactions and atmosphere.
- **Trystero / WebRTC** connects players directly in a peer-to-peer mesh.
- **Nostr relays** help peers discover each other using encrypted introductions.
- **Ed25519 signatures** allow peers to verify that a pass traces back to the configured founder.

Rivet doesn't require a dedicated application server, although hosting, matchmaking relays and optional TURN infrastructure are still external network services.

## Invitations and membership

Invitations form a chain of trust. Every invite is signed by its creator, and every player's pass contains the signatures linking them back to the founder.

```text
Founder
  ├── Invited player
  │     └── Their invited player
  └── Another invited player
```

Each browser checks a new peer's pass before exchanging town data with that peer.

- An invite is intended for one visitor, who may then invite others.
- Anyone can revoke someone they invited. Revocation also removes the affected branch of the invitation tree.
- Invitation depth, expiry, maximum players and matchmaking settings can be configured per town.

### Town configuration

| Setting | Default | Purpose |
| --- | --- | --- |
| `TOWN_NAME` | `Rivet` | Visible town name |
| `FOUNDER` | Empty | Founder public key; pin it after claiming |
| `APP_ID` | `rivet-town-meistro57` | Isolates matchmaking; make this unique for your own town |
| `MAX_GENERATIONS` | 6 | Maximum invitation-chain depth |
| `INVITE_DAYS` | 14 | Unused invite expiry in days |
| `MAX_PLAYERS` | 16 | Configured multiplayer limit |
| `TURN_SERVERS` | Empty | Optional relay servers for difficult networks |
| `RELAYS` | Empty | Optional custom Nostr matchmaking relays |
| `DISCORD_AUTH` | Disabled | Optional Discord resident gate (see `docs/discord-auth.md`; off by default) |
| `ENVIRONMENT` | `live` | Set `test` (or `development`) for an isolated Experimental Laboratory deployment; shows a TEST badge |
| `HIVE_LIBRARY` | Disabled | Optional Grommet's Grooves Hive catalog/media settings (see `docs/grommets-grooves.md`); silent fixtures when off |
| `FEATURES.HIVE_VENUES` | Disabled | Optional Grommet's counter private conversation (also needs `INTERIORS` and test service `HIVE_VENUES_ENABLED=true`; see `docs/hive-venues.md`); mock-only by default |
| `FEATURES.PUBLIC_WORKS` | Disabled | Optional Cooperative Public Works stepped pyramid and material deliveries (also needs `WORLD`, `MINING` and test service `WORLD_PUBLIC_WORKS_ENABLED=true`; see `docs/public-works.md`) |
| `WORKS` | Disabled | Optional Rivet Works live GitHub submission setting (see `docs/rivet-works.md`); draft-only when off |
| `WORLD` | Disabled | Optional Mission 05 durable world memory UI (requires test service `WORLD_STATE_ENABLED`; see `docs/world-state.md`) |

See [config.js](config.js) for the settings. Anything written there is public.

### Privacy and limitations

Rivet is a small, trusted-community experiment, not a hardened identity or access-management service.

- **Public client code:** anyone can inspect or modify their local copy and explore its empty world. The signed pass system is intended to prevent unauthorized peers from joining the configured town and receiving player or chat data.
- **Invite reuse:** there is no authoritative server recording every used invite. Two people may use the same link if no online peer observed the earlier claim. Share invites privately and revoke unwanted visitors.
- **Expiry and cancellation:** invite expiry relies on the visitor's browser clock. Use cancellation for revocation and stay online long enough for another peer to receive it.
- **Network privacy:** direct WebRTC connections may expose peers' IP addresses to one another. Do not treat Rivet as an anonymous chat service.
- **Connectivity:** restrictive networks may require a TURN server. Public matchmaking relays have no guaranteed uptime.
- **Scale:** every player connects to every other player, so upload bandwidth and device performance limit practical town size.
- **Shared football score:** goals, resets and the score are agreed peer-to-peer; there is no authoritative match server. Revision rules and deterministic tie-breaks reject stale, duplicate and replayed events, but malicious, disconnected or conflicting peers can still claim goals or reset the score. Match state is in memory and clears when everyone leaves.

### Optional Discord resident mode

A self-hosted Node service for Discord OAuth, Rivet-role admission, the guild-scoped `/rivet` bot and authenticated live presence lives in [`server/`](server/). Setup, API and credential-contract documentation is in [`docs/discord-auth.md`](docs/discord-auth.md) and [`docs/discord-bot.md`](docs/discord-bot.md). Discord mode is controlled by `DISCORD_AUTH.ENABLED` in [`config.js`](config.js); standalone founder/invite mode remains available and works unchanged. When enabled, the branded **Sign in with Discord** gate admits only members of the configured Discord guild holding its **Rivet** role, issues short-lived credentials bound to a browser-generated player key, and gates peer gameplay traffic with a fresh proof-of-possession handshake. The bot uses signed HTTP interactions with no gateway intents or Administrator permission, answers `/rivet enter`, `who`, `profile` and staff-only `invite`, and reads live presence from authenticated browser heartbeats. No credentials or client-side secrets are required for the static build. Verified AI residents are an explicit operator opt-in (`AGENTS_ENABLED`), using a separate agent registry and short-lived signed `kind: "agent"` credentials; see [`docs/agent-grommet.md`](docs/agent-grommet.md). The Resident panel shows this tab's server-confirmed presence health (connecting, confirmed, retrying or expired), while the People panel lists direct credential-verified peer connections separately from the presence registry used by `/rivet who`.

### Mission 04 — Experimental Laboratory storefronts

Version 0.5.0 adds the reusable storefront interaction layer behind two new
attractions: **Grommet's Grooves** (browse the authorized Hive library and hear
opted-in spatial audio from fixed shop speakers, with metadata-only shared shop
playback) and **Rivet Works** (browse open issues, preview and consent to a
GitHub report through a narrowly scoped server-side integration). Map pins,
waypoints, arrival/cancel, nearby E/tap prompts, an accessible modal and
`#poi=<id>` deep links work for both. Discord `/rivet map` and `/rivet goto`
return only allowlisted destination links and still enforce role checks.

An isolated Experimental Laboratory test profile (`ENVIRONMENT: "test"`, separate
auth service/Discord guild/role/issuer/audience/keys/room) can be deployed from
[`config.test.example.js`](config.test.example.js). Live `config.js` is unchanged;
both external integrations default to clearly marked inactive/draft behavior
until the owner provides authorized endpoints/credentials. Setup, isolation,
rollback, promotion and playtest checklists are in
[`docs/deployment-profiles.md`](docs/deployment-profiles.md),
[`docs/grommets-grooves.md`](docs/grommets-grooves.md),
[`docs/rivet-works.md`](docs/rivet-works.md) and
[`docs/mission04-playtest.md`](docs/mission04-playtest.md).

### Mission 05 — durable world, profiles, weather, test plot and hidden cavern

Version 0.6.0 adds the first durable server-authoritative vertical slices behind
optional `WORLD_STATE_ENABLED` server config (disabled by default; live
`config.js` unchanged): a versioned atomic per-town store outside the static
root, opt-in cross-device resident profiles and privacy/export/delete controls,
an explicit consent-based private feedback journal, a curated fictional
noticeboard, deterministic seeded shared weather with reduced-flash
accessibility, a protected Experimental Test Plot with approved-kit preview/
place/remove/undo and operator rollback, and the first authored hidden-cavern
surprise scenario with opt-out and director controls. Town Hall and the Test
Plot are new map/POI destinations with kiosk UIs. Construction/scenario
mutations are refused on the live profile by default; see
[`docs/world-state.md`](docs/world-state.md) and
[`docs/mission05-playtest.md`](docs/mission05-playtest.md). The v0.6.0
candidate also integrates the shared football scoring and waypoint/navigation
workstreams below.

### Mission 06 — Grommet's First Walk (v0.8.0 / issue #48)

Version 0.8.0 adds the first verified, visibly labeled AI resident: **Grommet
[AI]**. An operator provisions a separate agent identity in the auth service's
`AGENTS_FILE` registry (secret hashes only), enables `AGENTS_ENABLED`, and runs
the headless browser runner (`scripts/agent-runner.mjs`) on the Hive machine.
Grommet reuses the normal multiplayer client, credential verification,
presence, avatar animation, physics and collision-aware pathfinding. Credentials
carry issuer-signed capabilities, peers and the auth service enforce agent scope,
and the runner exposes only a token-authenticated loopback action API. Movement
and a deterministic patrol between Grommet's Grooves, the town square and the
surrounding streets run locally each frame; continuous model inference is not
required. A scoped loopback HTTP action API exposes `look`, `self`, `map`,
`walk_to`, `stop`, `wave` and explicitly enabled, rate-limited public `say`,
with connect, pause, resume, disconnect and revoke operator controls. Agents
never read private chat, record microphones, join voice or issue unrestricted
commands. Setup, OpenClaw/MCP integration and rollback are in
[`docs/agent-grommet.md`](docs/agent-grommet.md).

### Stage manager (v0.20.0)

At the Mechanical Theatre, press E or tap the stage manager’s desk to open a
responsive director console without darkening the stage. Continuous crimson
velvet curtains can be opened, closed or positioned manually. Set travel speed,
dim the stage lights, choose lighting cues and start the mock show deliberately.
Outdoor snow and weather overlays stay outside the auditorium. See
[the theatre guide](docs/theatre.md); no new service or provider setup is needed.

### Rendering hotfix (v0.19.2)

The all-venues combination no longer sends malformed Public Works lamp coordinates
into Cinematic; the creek water shader separates foam coverage from coloured
illumination. Neither fix changes feature flags or service-side permissions.
For the isolated regression commands, see [rendering hotfix verification](docs/render-hotfix.md).

### Meistro's Circus Arcade (v0.20.1 integration, proposed)

Set `FEATURES: { ARCADE: true }` in a test `config.js` to open an original
walkable retro-futuristic arcade pavilion on the south-east side of the East
Bridge boulevard: neon signage, animated CRT cabinet screens, marquee chaser
bulbs, original CC0 Asset Foundry cabinets, pinball tables and lounge stools,
a local multiplayer Meetup Lounge, optional friendly challenges, positional
electronic audio and a dedicated Places/map waypoint. Interactive cabinets open
a touch-friendly configurable game catalog with local placeholders by default;
external HTTPS listings require operator approval, creator permission and an
allowlisted origin, open in a separate browser tab with explicit notice and
preserve the Rivet session. `rivet-arcade-catalog/1` prepares for future
creator-approved Project963 integration without shipping any external assets or
requests. No server change or live config edit is needed. See
[docs/arcade.md](docs/arcade.md).

### Cooperative Public Works (v0.19.0, proposed)

Set `FEATURES: { CAVERN: true, MINING: true, PUBLIC_WORKS: true }` with
`WORLD: { ENABLED: true }` in a test `config.js` and
`WORLD_PUBLIC_WORKS_ENABLED=true` on a test service to open the construction
site beyond the west houses. Deliver mined coal, copper, iron, gold and crystal
at the material delivery station and watch the shared stepped pyramid rise
through four stages. Deliveries are atomic, idempotent transfers from the
existing cavern bag, bound to the mining sequence and signed resident proof;
everyone sees the same progress, milestones and optional signed
acknowledgements persist across restarts, new blocks animate in, and completion
lights a short ceremony. A reusable declarative manifest engine covers future
monuments, bridges, towers and shops; operator-only audited reset and rollback
are in `world-admin.js`. Contributions are human-only today: the proposed
`rivet-public-works-agent/1` contract for issue #63 records supervised Grommet
participation without granting new agent mutation, mining or inventory
authority. Off by default; the live `config.js` is unchanged. See
[docs/public-works.md](docs/public-works.md).

### The Spatial Hive — venue conversations (v0.18.0, proposed)

Set `FEATURES: { INTERIORS: true, HIVE_VENUES: true }` in a test `config.js`
and `HIVE_VENUES_ENABLED=true` on a test service to open a private conversation
with **Grommet [AI]** at the listening counter inside Grommet's Grooves.
A reusable frozen venue registry registers the venue, service identity,
interaction anchor, permitted operations and the AI identity. The responsive
panel shows verified identity and connection status, in-session history and
Start, Stop, Cancel, Retry and Reconnect controls; messages are never posted to
town chat, saved in the browser or broadcast to peers. The `rivet-hive-venue/1`
server endpoint authenticates every call with a resident proof bound to the
action, venue, session and payload, isolates each resident's sessions, expires
them and enforces bounded history, message, rate and size limits. The default
provider is a clearly labelled deterministic local mock; a real
ChatBridge/Hive adapter is explicit operator configuration only (approved URL,
explicit `HIVE_VENUE_CHAT_APPROVED=true`, conversation-only permissions, no
invented endpoint, automatic paid call, redirect following, tools or shell
access), with replay-safe session creation, reserved/deduplicated concurrent
requests, aborted and discarded late upstream replies, bounded response bodies
and a global provider concurrency cap. The counter gets a warm
world indicator and Grommet waves or cheers when his verified resident is
nearby; leaving the venue ends the session safely. Off by default; no live
`config.js` change. See [docs/hive-venues.md](docs/hive-venues.md).

### The Mechanical Theatre (v0.17.0, proposed)

Set `FEATURES: { INTERIORS: true, THEATRE: true }` in a test `config.js` to open
an original walkable steampunk auditorium beyond the north-east side of town:
brass gears, velvet curtains, stained glass, balconies, shadow boxes, warm
lighting and a clockwork stage with five animated Choir performers. A clearly
labelled **mock** ChatBridge stream drives original dialogue, expressions,
synchronized captions and stage lighting from one clock; director controls at
the stage manager's desk or entrance offer start, pause, stop, cast selection
and lighting cues. Seats use new original Asset Foundry `theatre_seat` props,
with spatial theatre audio, distance culling and mobile quality scaling.
`rivet-theatre-adapter/1` is the versioned boundary for future approved live
ChatBridge/StageMind adapters; this build makes no external AI calls, network
requests, recordings or private-chat access. No server change or live config
edit is needed. See [docs/theatre.md](docs/theatre.md).

### Walkable interiors — Grommet's Grooves (v0.16.0, proposed)

Turning on `FEATURES: { INTERIORS: true }` opens the existing Grommet's Grooves
shopfront: walk through the swinging door to browse the record bins, use the
listening counter, sit in the new Foundry chairs, and walk out again. The room
definition, collision, doors, anchors, lazy Foundry props, warm lights, culling,
inside/outside audio and safe reconnect spawn are reusable for future shops,
the library, Ohm's workshop, the Mechanical Theatre and basements. It needs no
server change; listening still needs consent and Sound Off still applies. See
[docs/interiors.md](docs/interiors.md).

### Asset Foundry (v0.15.0, proposed)

An opt-in demonstration glade beyond the south-east of town for the original
GLB/glTF asset pipeline: rocks, trees, a timber pavilion, benches and lanterns
with automatic LODs, shared resources, instancing, spatial chunk streaming,
budgets, procedural fallbacks and a live diagnostics panel. Set
`FEATURES: { ASSET_FOUNDRY: true }` in `config.js` to build it; it needs no
server. See [docs/asset-foundry.md](docs/asset-foundry.md).

### The Blast Pit (v0.13.0)

A quarry beyond the south-west corner of town where thrown cartoon dynamite digs a
real, shared, lasting hole. Set `FEATURES: { BLAST_PIT: true }` in `config.js` and
`WORLD_BLAST_PIT_ENABLED=true` on the town service; the live town has its own extra
switch. See [docs/blast-pit.md](docs/blast-pit.md).

### Whispering Creek Trail (v0.14.0)

A quiet woodland walk north from the east bridge to a waterfall, plunge pool and
overlook, with a new footbridge forming a creek-side loop. Set
`FEATURES: { TRAIL: true }` in `config.js` to build it. It needs no server.
See [docs/trail.md](docs/trail.md).

### Ohm's Vortex Lab (v0.12.0)

A walk-up glass chamber beyond the north-west corner of town. Set
`FEATURES: { VORTEX_LAB: true }` in `config.js` to build it. It needs no server.
See [docs/vortex-lab.md](docs/vortex-lab.md).

### Cinematic Rivet (v0.10.0)

An optional second renderer with real light glow, haze, reflections and particle
weather, chosen per browser under **You**. Set `FEATURES: { CINEMATIC: true }` in
`config.js` to offer it; Classic stays the default. `/lab/` compares the two side
by side without signing in. See [docs/cinematic.md](docs/cinematic.md).

### Through the shop window (v0.9.1)

Version 0.9.1 rebuilds the Grommet's Grooves storefront with a detailed facade,
clear glass and a furnished interior you can see but not enter. Collision and
the rest of the town are unchanged. See
[`docs/grommets-grooves.md`](docs/grommets-grooves.md#the-building).

### Mission 07 — The Diggings (v0.9.0 / issue #49)

Version 0.9.0 integrates the cooperative Hidden Cavern mine with the v0.8.0
Grommet's First Walk release and the v0.8.1 auth uptime hotfix. Two humans can
work shared veins, trade ore for cartoon dynamite, open rock seals and keep
their bag across devices while a verified Grommet remains connected and walks
around town. Mining is human-only: agent credentials cannot call
`/world/mine/act` or read `/world/state`, and peers reject its cave traffic.
Mining is off by default on both client and service; live commissioning uses a
separate `WORLD_ALLOW_LIVE_MINING` switch that does not enable unrelated
construction/scenario mutations. Profile deletion still removes the bag and
private journal, while a small pseudonymous, bounded, 30-day mining guard keeps
replay protection, cooldowns and daily limits across delete/recreate,
reconnects, capacity eviction and rollback. Setup, limits and evidence are in
[`docs/cavern-mining.md`](docs/cavern-mining.md) and
[`docs/evidence/v0.9.0`](docs/evidence/v0.9.0).

### Waypoint navigation and expandable map

The v0.6.0 candidate includes a prominent camera-relative honey-gold waypoint
arrow with behind-camera guidance, distance/hint text, a high-contrast Cancel
button and responsive placement that avoids HUD, minimap, cards and touch
controls. The compact minimap now opens an accessible north-up town map with
player heading, labeled POI pins, waypoint selection without teleporting,
zoom/pan/pinch, reset/recenter controls and input/focus blocking while open.
Waypoint arrows show direct bearing rather than obstacle-aware routing. Behavior,
tests and the unperformed real-device/benchmark checks are documented in
[`docs/waypoint-map.md`](docs/waypoint-map.md).

### Shared football scoring

The v0.6.0 candidate also includes peer-to-peer shared football scoring with
goal detection at both ends, HUD score display, celebrations, deterministic
duplicate/replay handling, late-join sync and a shared match reset. Goals,
resets and the score are agreed peer-to-peer with no authoritative match
server.

### Graphics settings and diagnostics

Open **You** in town to choose persisted **Auto**, **Low**, **Medium** or **High** graphics quality and toggle the optional performance diagnostics overlay (FPS, draw calls, triangles, render scale and active preset). Auto adapts resolution within bounded hysteresis and recovers when frames improve; Low lowers shadow-map cost first, while High keeps the full visual detail.

A reproducible fixed-camera benchmark lives in `bench/` and runs from deployment-free static files: open `/bench/index.html?scene=square&peers=16` or run `node scripts/benchmark.mjs --suite core` with headless Chrome. Methodology and measured before/after draw calls, triangles and culling are documented in [`docs/benchmarks.md`](docs/benchmarks.md).

## Project map

| File | Responsibility |
| --- | --- |
| [`index.html`](index.html) and [`css/style.css`](css/style.css) | Browser interface and controls |
| [`config.js`](config.js) | Town settings |
| [`js/main.js`](js/main.js) | Entry gate, Discord resident flow, live presence heartbeat, panels, chat and game loop |
| [`js/invite.js`](js/invite.js) | Signed invitations, passes and cancellations |
| [`js/discord-auth.js`](js/discord-auth.js) | Browser Discord auth client, player keys, credential verification and presence heartbeats |
| [`js/resident-session.js`](js/resident-session.js) | Local Discord session lifecycle, key attachment and peer-refusal policy |
| [`js/presence.js`](js/presence.js) | Presence heartbeat health, bounded recovery and safe diagnostics |
| [`js/quality.js`](js/quality.js) | Graphics presets and adaptive resolution governor |
| [`js/attractions.js`](js/attractions.js) / [`js/kiosk-modal.js`](js/kiosk-modal.js) | Reusable attraction registry, waypoint/PoI logic and accessible modal |
| [`js/waypoint-guidance.js`](js/waypoint-guidance.js) / [`js/hud-layout.js`](js/hud-layout.js) / [`js/waypoint-hud.js`](js/waypoint-hud.js) | Camera-relative waypoint guidance, responsive HUD placement and HUD controls |
| [`js/town-map.js`](js/town-map.js) / [`js/town-map-view.js`](js/town-map-view.js) | Compact and expandable town map rendering, zoom/pan/recenter and pin selection |
| [`js/grommet-kiosk.js`](js/grommet-kiosk.js) / [`js/storefront-music.js`](js/storefront-music.js) / [`js/spatial-audio.js`](js/spatial-audio.js) | Grommet's Grooves UI, shared metadata playback, spatial distance audio |
| [`js/hive-library.js`](js/hive-library.js) | Authorized Hive catalog client and clearly marked silent fixtures |
| [`js/hive-venues-core.js`](js/hive-venues-core.js) / [`js/hive-venue-session.js`](js/hive-venue-session.js) / [`js/hive-venue-panel.js`](js/hive-venue-panel.js) / [`js/hive-venue-view.js`](js/hive-venue-view.js) | Spatial Hive venue registry, private session controller, responsive panel and world counter indicator |
| [`server/src/hive-venues.js`](server/src/hive-venues.js) + [`docs/hive-venues.md`](docs/hive-venues.md) | Versioned `rivet-hive-venue/1` private venue adapter, deterministic mock, optional operator ChatBridge provider and security/limits contract |
| [`js/public-works-core.js`](js/public-works-core.js) / [`js/public-works-view.js`](js/public-works-view.js) / [`js/public-works-panel.js`](js/public-works-panel.js) + [`docs/public-works.md`](docs/public-works.md) | Cooperative Public Works declarative project engine, construction site/pyramid view and delivery/noticeboard panel; rules in `server/src/public-works.js` |
| [`js/works-kiosk.js`](js/works-kiosk.js) / [`js/works-submission.js`](js/works-submission.js) | Rivet Works UI, preview/validation and proof digest helpers |
| [`js/shared-playback.js`](js/shared-playback.js) / [`js/environment.js`](js/environment.js) | Metadata-only shop playback state and deployment profile helpers |
| [`js/world-client.js`](js/world-client.js) / [`js/weather.js`](js/weather.js) / [`js/plot.js`](js/plot.js) | Signed durable-world client, shared weather overlay and plot contract |
| [`js/world-kiosk.js`](js/world-kiosk.js) / [`js/scenario-client.js`](js/scenario-client.js) | Town Hall, Test Plot and hidden-cavern UI views |
| [`js/mine-core.js`](js/mine-core.js) / [`js/mine.js`](js/mine.js) / [`js/mine-kiosk.js`](js/mine-kiosk.js) + [`docs/cavern-mining.md`](docs/cavern-mining.md) | The Diggings: layout, drawing, bag and stall. The rules are in `server/src/mine.js` |
| [`js/pit-core.js`](js/pit-core.js) / [`js/blast-pit.js`](js/blast-pit.js) / [`js/pit-panel.js`](js/pit-panel.js) + [`docs/blast-pit.md`](docs/blast-pit.md) | The Blast Pit: digging maths, quarry and explosions, throwing desk. The rules are in `server/src/pit.js` |
| [`js/net.js`](js/net.js) | Peer-to-peer networking, Discord PoP handshake and legacy invite path |
| [`js/agent-core.js`](js/agent-core.js) / [`js/agent-protocol.js`](js/agent-protocol.js) | Verified AI resident action API, collision-aware pathfinding/patrol and tool manifest |
| [`js/world.js`](js/world.js) | Town, sky and weather |
| [`js/train.js`](js/train.js) | Railway, timetable and train cars |
| [`js/player.js`](js/player.js) / [`js/physics.js`](js/physics.js) | Movement, camera and collision |
| [`js/avatar.js`](js/avatar.js), [`js/ball.js`](js/ball.js), [`js/football-scoring.js`](js/football-scoring.js), [`js/input.js`](js/input.js), [`js/sound.js`](js/sound.js), [`js/audio-mixer.js`](js/audio-mixer.js) | Avatars, football, shared scoring, input, sound effects and audio mixer/volume settings |
| [`bench/`](bench/) + [`scripts/benchmark.mjs`](scripts/benchmark.mjs) | Fixed-camera rendering benchmark and measured results |
| [`vendor/`](vendor/) | Bundled dependencies |
| [`fonts/`](fonts/) | Locally hosted Barlow fonts |
| [`assets/rivet-logo.svg`](assets/rivet-logo.svg) | Scalable project logo |
| [`server/`](server/) + [`docs/discord-auth.md`](docs/discord-auth.md) + [`docs/discord-bot.md`](docs/discord-bot.md) | Self-hosted Discord authentication, bot gateway, live presence and browser/peer contract |
| [`server/src/agents.js`](server/src/agents.js) + [`server/scripts/agent-admin.js`](server/scripts/agent-admin.js) | Operator-provisioned AI resident registry CLI (secret hashes, pause/revoke) |
| [`scripts/agent-runner.mjs`](scripts/agent-runner.mjs) + [`docs/agent-grommet.md`](docs/agent-grommet.md) | Operator headless browser runner, local action API, OpenClaw/MCP integration and security limits |
| [`docs/deployment-profiles.md`](docs/deployment-profiles.md) + [`docs/mission04-playtest.md`](docs/mission04-playtest.md) | Isolated Experimental Laboratory profile setup, rollback, promotion and playtest checklist |
| [`docs/grommets-grooves.md`](docs/grommets-grooves.md) + [`docs/rivet-works.md`](docs/rivet-works.md) | Hive music adapter/spatial audio and GitHub Works integration contracts |
| [`docs/world-state.md`](docs/world-state.md) + [`docs/mission05-playtest.md`](docs/mission05-playtest.md) | Durable store/API contracts, operator CLI, weather/plot/scenario setup and rollback |
| [`docs/waypoint-map.md`](docs/waypoint-map.md) | Waypoint bearing/HUD behavior, expandable map controls, responsive layouts and verification notes |
| [`docs/audio-controls.md`](docs/audio-controls.md) | Persistent master/music/effects controls, gain staging, limiter, preview cue and measured/untested cases |

Third-party libraries include Three.js, Trystero and noble-ed25519. The UI uses Barlow fonts. See [vendor/LICENSES.txt](vendor/LICENSES.txt) for their notices.

## Ideas and feedback

Found a bug, have an idea for the town, or want to discuss a feature? Open an [issue](https://github.com/meistro57/Rivet/issues).

---

<div align="center">

**Small town. Real connections. One rivet at a time.**

Made by [Meistro](https://github.com/meistro57).

</div>
