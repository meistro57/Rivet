# Rivet — Living Roadmap

Updated **2026-12-29** · **v0.6.0** to **v0.12.0** are on main: Mission 05, football, the waypoint map, the walkable Hidden Cavern, voice, races, Grommet's First Walk, the Diggings, the see-through shopfront, the optional Cinematic renderer, Grommet's bee body, his jump and climb, and Ohm's Vortex Lab · The Classic/Cinematic switch is offered on live, with Classic as the default; the Vortex Lab is on there too; mining and durable world features stay off · **v0.13.0 — The Blast Pit** (#72, off by default) and **v0.14.0 — Whispering Creek Trail** (#73, off by default) are in review · **v0.15.0 — Asset Foundry** (#74, proposed, off by default) is in review · **v0.16.0 — Walkable interiors** (#57, proposed, off by default), **v0.17.0 — The Mechanical Theatre** (#68, proposed, off by default; mock ChatBridge only) and **v0.18.0 — The Spatial Hive** (#67, proposed, off by default; venue conversation first slice, mock provider only) and **v0.19.0 — Cooperative Public Works** (#59, proposed, off by default; shared stepped pyramid, human-only deliveries) are in review · **v0.19.1 — Meistro’s Circus Arcade** (#62, proposed, off by default) is in review

Rivet is a human-first shared town. People already meet, ride trains, chat and play on desktop and mobile. The next step is to give that town durable institutions, interactive attractions, weather and construction, then introduce clearly identified AI residents with bounded roles.

**v0.20.1 proposed — Arcade integration:** reconciles the Arcade branch with the stage manager and rendering hotfix; preserves original release notes and leaves the live flags unchanged.

**v0.20.0 — Stage manager (on main):** continuous velvet curtains, manual aperture/speed and stage dimmer, desktop side desk/mobile bottom sheet, weather shelter; local mock only. Shared director authority and live StageMind remain future work.

**v0.19.2 rendering hotfix:** Public Works/Cinematic light descriptors, creek foam shader, and football geometry warning; no live flag changes.

## The Misfits connection

[Misfits](https://github.com/meistro57/Misfits) is Mark's earlier AI-first simulation project: its README describes individual AI personalities, memory, relationships, emergent dialogue, configurable chaos and an architect who changes the environment. Rivet reverses the order: **establish real human multiplayer first, then invite AI characters into a world people already inhabit**. Explore reusable concepts or adapters after reviewing Misfits' actual code; do not assume its features are already integrated or migrate its data blindly. Human agency and consent stay central. The town itself is not an experiment on unsuspecting participants.

## The SoulSmith connection

[SoulSmith](https://github.com/meistro57/SoulSmith) is Mark's collaborative mythology engine. Its README describes seven-dice story grammar (discovery, place, intensity, rarity, presence, energy, turn), a Soulkeeper that interprets and weaves encounters, persistent canon/chronicle, phenomena and evolving relics. Borrow those design ideas for Rivet's opt-in fictional scenario director rather than importing the entire game or assuming service compatibility.

- **Worldsmith:** select bounded authored scenario templates and seed outcomes; map symbolic results to approved locations, objects, weather, NPCs and clues. Surprise discoveries include basements opening into caverns, lost rail tunnels, echoes, knots, veils, wells and awakenings.
- **Weaver:** connect multiple residents' voluntary discoveries into a cooperative mystery. No profiling humans or forcing character emotions; players choose what the story means.
- **Chronicler and canon guardian:** preserve fictional discoveries, relic states, unresolved threads and public consequences in a versioned town chronicle; check consistency before committing world mutations. Keep this separate from opt-in chat archives and private character memory.
- **Relics and clues:** persistent inventory items with safe, game-specific evolution stages; cross-venue clues can unlock new encounters without forcing a quest path. Use original or authorized assets.
- **Soulkeeper-style director:** optional in-world storyteller/guide plus operator controls, reproducible seeds, preview/rollback, scoped permissions, cost and event budgets, accessibility and opt-out. Never disclose secrets or privileged hidden state to autonomous participants. Begin with one deterministic cartridge and synthetic story events; investigate any real SoulSmith API adapter only after actual contract review and approval.

The dice and mythic lenses are fictional creative mechanics, not claims about actual people or predictions. Rivet's human-first shared world remains the foundation. Track the first prototype with #30 and #28.

## The spatial Hive — a town as an interface

**New direction (2026-12-28):** Rivet becomes a colorful, explorable 3D front door to the Hive's existing services. Buildings are useful, permission-scoped interfaces rather than decorative NPC kiosks. Human residents and provisioned AI stewards can propose improvements to their own premises. Keep the human-first game, its ordinary activities and optional AI interactions; a visit to a room is not a grant of access to its back-end service.

### Districts and services (proposed)

| Venue | Existing system to connect | First useful interaction |
| --- | --- | --- |
| Grommet's Grooves | Approved music library, Grommet's agent adapter | Walk in, open a dedicated chat, discuss music and preview authorized assets |
| **Rivet Mechanical Theatre** | ChatBridge, later StageMind | Watch a staged conversation in a Victorian clockwork auditorium |
| Library & Archive | FrontPocket, Qdrant / HiveMind | Search authorized memories and research; show source provenance, never unrestricted retrieval |
| Ohm's Workshop | Approved Hive agent / existing engineering services | Discuss a prototype and inspect approved diagrams or work orders |
| Kepler's Observatory | HiveTerra and existing simulation/research tools | Explore approved visualizations; distinguish hypotheses from evidence |
| Lewis's publishing house | Existing approved editorial workflows | Discuss drafts, review artifacts, explicitly approve publication |
| Rivet Works / Town Hall | GitHub, approved Crush job status | View issues and progress, submit reviewed proposals; no direct shell or secrets |
| 963's arcade | Approved original game cartridges and launchers | Discover and discuss experiments, play approved games |

Every integration begins with a contract review and a deterministic mock; actual service endpoints and permissions are operator-configured only after approval. Use verified resident/service identities, per-session authorization, explicit tool actions, budgets and revocation. Private conversations and memory stay private; public performances and town events are separately consented. Do not migrate memory into the world store.

### Phased roadmap

| Phase | Deliverable | Tracking and gate |
| --- | --- | --- |
| 1 — Open the doors | Reusable walkable interior, collision, entrance/exit, interaction anchors; first Grommet shop | [#57](https://github.com/meistro57/Rivet/issues/57), reviewed agent interaction #55 |
| 2A — The Mechanical Theatre | **First slice proposed in v0.17.0** on the issue #57 interior system: walkable steampunk auditorium with brass gears, stained glass, crimson curtains, balconies, amber shadow boxes, warm lighting, five animated Choir performers, a clearly labelled mock ChatBridge event stream, synchronized captions, eight seats, director start/pause/stop/cast/cue controls and the versioned `rivet-theatre-adapter/1` boundary. No live API, recording or private chat access; real-device playtest and live adapters remain future work. | [#68](https://github.com/meistro57/Rivet/issues/68), shared stage contracts with #29; in parallel with Phase 2B once rooms are ready |
| 2B — Talk to the proprietor | **First slice proposed in v0.18.0** on the issue #57 interior system: frozen reusable venue registry (service/agent identities, interaction anchor, permitted operations), Grommet's counter conversation panel with verified `Grommet [AI]` label, connection status, in-session history, Start/Stop/Cancel/Retry/Reconnect and desktop/mobile controls, world counter indicator and Grommet emote reaction, map/Places waypoint, and the authenticated versioned `rivet-hive-venue/1` server adapter with a deterministic local mock, resident isolation, expiry, rate/size bounds and replay protection. Optional real ChatBridge/Hive provider is explicit operator configuration only (no invented endpoint or automatic paid call); real-device browser playtest and one approved real connection remain future work. | [#67](https://github.com/meistro57/Rivet/issues/67), #26 isolation, #14/#48 identity |
| 3 — Resident Workshop | Human and authorized AI blueprint authoring, modular geometry, previews, inspection and a narrowly scoped GitHub PR publisher; one listening-booth renovation | [#66](https://github.com/meistro57/Rivet/issues/66), #28/#57; test-town-first |
| 4 — Live theatre | Explicitly selected ChatBridge public session, cast/director controls, truthful event-driven lamps/animation, pause/stop, captions, consented participation, private balcony panels separate from stage feed | #68, #29, #67; no raw private chat broadcast |
| 5 — StageMind & spatial research | Approved StageMind cues/projections, authorized archive search, research displays; more service-specific venues after each adapter is reviewed | #29, #67; isolated demos, source provenance and cost controls |
| 6 — Living institutions | Resident-owned revisions, collaborative building/work orders, public voluntary events and opt-in fictional Misfits stories, later additional service integrations | #60, #63, #64, #66; bounded permissions and review |

**Visual direction:** warm steampunk, teal enamel, oxidized copper, stained glass, painted tin, visible clockwork and compact shadow-box automatons. Animation is a view of actual reported session events, not an inference about private thoughts. Low-polygon procedural geometry, shared assets, readable captions, reduced motion and scalable lighting make the theatre feasible on desktop, touch and HivePocket's Raspberry Pi 4. Measure rather than assume performance.

**Construction and publication:** author versioned declarative blueprint → preview in Workshop → inspect schema, ownership, collision/exit, resource and asset budgets → explicitly submit → server creates a constrained GitHub branch/PR → automated tests and manifest validation → approved merge → static GitHub Pages publication. The current site has no build step; add a minimal validated static artifact/manifest pipeline only if needed. No unrestricted agent GitHub tokens, workflow modifications, direct writes to main, auto-merge or unreviewed live releases. Keep a last-known-good blueprint and reversible change history. Test/live keys, stores and deployment profiles remain separate.

**First success:** two authorized residents enter the Mechanical Theatre and see the same mock roundtable; one can read captions without animation or sound, leave safely, and no private data or paid service calls occur. Separately, demonstrate one Grommet shop conversation and one proposed blueprint revision before expanding to the wider Hive.

## Release sequence

Targets below are planning proposals, not delivery dates or commitments. GitHub issues remain the authoritative implementation checklists. Earlier issue titles use overlapping mission numbers; follow issue IDs and dependencies, not numbering alone.

| Stage | Target | Scope | Tracking |
| --- | --- | --- | --- |
| Foundation | v0.4.1 — released | Browser multiplayer, Discord role gate, signed credentials, bot, presence/renewal repair, responsive graphics and diagnostics | [#1](https://github.com/meistro57/Rivet/issues/1), #2, #3, #4, #17, #18, #22 |
| Circus test grounds | v0.5.0 — merged to main | Isolated test/live towns; reusable attractions, map navigation, Discord deep links, Grommet's Grooves, Rivet Works; external Hive/GitHub/test credentials still owner-supplied, integrations default inactive/draft | [#27](https://github.com/meistro57/Rivet/issues/27), #26, #23, #25 |
| Town memory, football and waypoint map | v0.6.0 — merged to main | Versioned per-town store outside web root; opt-in profiles, consent feedback journal, noticeboard; deterministic shared weather; protected test plot preview/place/remove/undo; hidden-cavern cartridge with director review/rollback/opt-out; peer-to-peer football scoring; camera-relative waypoint HUD and expandable town map; live destructive mutations disabled | #31, #34, #7, #16, #28, #30 |
| Under the town | v0.7.0 — merged to main | Walkable Hidden Cavern with a shared daily puzzle, opt-in push-to-talk proximity voice, three peer-witnessed races, sleep/reconnect fixes, Cloudflare-aware rate limits, opt-in per-feature switches (off by default in live). Real-device and live-Discord playtests still to do | #30, #10, #8 |
| The Diggings | v0.9.0 — merged to main, off on live | Cooperative human-only cavern mining on the world service: shared veins, personal loot, supply stall, two dynamite seals, operator budgets, reset and rollback. Integrated with Grommet's First Walk and the v0.8.1 auth uptime fix. Off by default on both client and service; live needs its own WORLD_ALLOW_LIVE_MINING switch, separate from construction/scenario mutations. Profile deletion keeps privacy while bounded pseudonymous guards preserve cooldowns, daily limits and replay protection | [#49](https://github.com/meistro57/Rivet/issues/49) |
| Through the shop window | v0.9.1 — merged to main | Detailed Grommet's Grooves storefront with clear glass and a furnished, look-only interior; collision unchanged | — |
| Cinematic Rivet | v0.10.0 — merged to main | Second renderer beside Classic: HDR glow, haze and sun shafts, ambient shade, wet reflections, procedural surfaces, GPU particles, step-down and fallback, plus an isolated Graphics Lab with the Resonance Storm. Classic is the default; the switch has been offered on live since 2026-12-29. Real phone, desktop GPU and Pi 4 measurements still to do; WebGPU not evaluated yet | [#70](https://github.com/meistro57/Rivet/issues/70) |
| Mission 07 — Grommet finds his feet | v0.11.0 — merged to main | Opt-in `jump` and `interact` (cavern hatch and ladder only), per-floor pathfinding, progress-based recovery and an honest blocked stop. Not provisioned on live | [#55](https://github.com/meistro57/Rivet/issues/55) |
| Grommet's bee body | v0.10.1 — merged to main | Signature procedural avatar chosen only from the verified agent identity; reusable model map for later Choir bodies | [#52](https://github.com/meistro57/Rivet/issues/52) |
| Ohm's Vortex Lab | v0.12.0 — merged to main, on live | Visual sandbox slice: glass chamber, shared levers with a lease, stylized fire tornado in both renderers, emergency stop and self-shutdown. Switched on for live 2026-12-29. Second stage (wind on props, leaves, trees and a comical Grommet tumble) not started; Grommet's part builds on #65 | [#71](https://github.com/meistro57/Rivet/issues/71) |
| The Blast Pit | v0.13.0 — in review | Fenced quarry with a shared, lasting, walkable hole. The world service orders the blasts; every browser digs the same ground from the list. Off by default on client and service, with its own `WORLD_ALLOW_LIVE_BLAST_PIT` switch. Real-device frame rates still to do; trucks and excavators later | [#72](https://github.com/meistro57/Rivet/issues/72) |
| Whispering Creek Trail | v0.14.0 — in review | Optional woodland loop beyond the east bridge: path, footbridge, overlook benches, 3D waterfall, plunge pool, stream, mist, ferns, spatial creek/falls/bird ambience and map waypoint. Both renderers share one heightfield/collider set; off by default, no server change. Real-device frame rates and photos still to do; fireflies, grotto, stepping stones and campsite are later ideas | [#73](https://github.com/meistro57/Rivet/issues/73) |
| Asset Foundry | v0.15.0 — proposed, in review | Opt-in south-east demonstration glade and reusable GLB/pipeline foundation: manifest with hashes/licenses, original LOD assets, async cache, shared PBR resources and textures, instancing, spatial chunk streaming with disposal, GPU/triangle budgets, procedural fallbacks, and a live diagnostics panel. Keeps Three.js and adds no runtime dependencies; original CC0 assets only. Real-device visual/GPU timings and Blender-side screenshots still to do | [#74](https://github.com/meistro57/Rivet/issues/74) |
| Walkable interiors — Grommet's Grooves | v0.16.0 — proposed, in review | Reusable bounded-room system with real floor/wall/ceiling and furniture collision, synchronized automatic doors, E/tap holds, record browsing and listening anchors, two Foundry seats/crates plus lanterns loaded lazily and culled by distance, warm point lights in both renderers, inside/outside spatial audio, safe reconnect spawn and normal-movement doorway access for humans and scoped AI interact residents. Off by default; only Grommet's Grooves converted so far; real-device frame rates and browser screenshots still to do | [#57](https://github.com/meistro57/Rivet/issues/57) |
| The Mechanical Theatre | v0.17.0 — proposed, in review | Opt-in walkable steampunk auditorium reusing the issue #57 interior room contract: original five-performer Choir, animated gears/curtains/flywheel, stained glass, balconies, shadow boxes, eight Foundry seats, warm stage lights, clearly labelled scripted mock ChatBridge stream with synchronized captions/expressions/cues, director start/pause/stop/cast/cue panel, versioned `rivet-theatre-adapter/1` contract, spatial ambience, distance culling and mobile quality scaling. Off by default; no live AI/network/recording/private-chat access; real-device playtest and live adapters still to do | [#68](https://github.com/meistro57/Rivet/issues/68) |
| The Spatial Hive — venue conversations | v0.18.0 — proposed, in review | Reusable venue registry and Grommet's counter private conversation: responsive panel with verified AI identity/status/history and start/stop/cancel/retry/reconnect, authenticated `rivet-hive-venue/1` server adapter with deterministic local mock, optional explicitly configured ChatBridge provider, resident session isolation, expiry, rate/message/text limits, replay and injection protections, world counter indicator, Grommet emote reaction and map/Places waypoint. Off by default (`FEATURES.HIVE_VENUES` plus `INTERIORS`; service `HIVE_VENUES_ENABLED`), live `config.js` unchanged; no invented endpoint, paid calls, tools or town-chat broadcast. Real-device/browser playtest and one approved real provider still to do | [#67](https://github.com/meistro57/Rivet/issues/67) |
| Cooperative Public Works | v0.19.0 — proposed, in review | Optional stepped pyramid construction site beyond the west houses: walkable pad/ramp, delivery station, live noticeboard, scaffolding, cranes and staged animated blocks. Atomic server-authoritative deliveries from the cavern bag with sequence/idempotency replay protection, configurable recipes, persistent milestones, optional signed acknowledgements, completion ceremony, reusable declarative manifest engine with protected geometry/collision validation and audited operator reset/rollback. Human-only now; proposed `rivet-public-works-agent/1` contract for supervised issue #63 work grants no new agent authority. Off by default (`FEATURES.PUBLIC_WORKS`; service `WORLD_PUBLIC_WORKS_ENABLED`, separate live switch), live `config.js` unchanged. Real-device browser capture and live promotion still to do | [#59](https://github.com/meistro57/Rivet/issues/59) |
| Meistro's Circus Arcade | v0.19.1 — proposed, in review | Opt-in walkable retro-futuristic arcade interior across from the Mechanical Theatre: neon signage, animated CRT cabinet screens, marquee chaser bulbs, three original CC0 Asset Foundry GLBs (`arcade_cabinet`, `pinball_table`, `arcade_stool`), configurable external HTTPS game catalog with strict allowlist/approval/creator-permission gates and future `rivet-arcade-catalog/1` Project963 partner slot, separate-tab launch with session preservation and return-to-town recovery, Meetup Lounge with opt-in Meet Here prompt, optional local friendly challenges, positional electronic audio, Places/map waypoint, Classic/Cinematic support, mobile scaling and reduced-motion calm mode. Off by default; live config unchanged | [#62](https://github.com/meistro57/Rivet/issues/62) |
| Town memory and community (remaining) | Proposed next | Cross-device profile/leaderboard polish, activity/events, voice/text bridges, live promotion decisions | #5, #6, #7, #10, #16, #19 |
| Grommet's First Walk | v0.8.0 — merged to main | Separately authenticated `Grommet [AI]` identity, operator headless browser runner, scoped local actions (look/self/map/walk_to/stop/wave/opt-in say), collision-aware pathfinding and deterministic patrol, pause/disconnect/revoke controls, OpenClaw/MCP tool manifest; no private chat, voice or unrestricted commands | [#14](https://github.com/meistro57/Rivet/issues/14), [#48](https://github.com/meistro57/Rivet/issues/48) |
| Embodied AI residents (remaining) | After isolation and access review | MCP server wrapper, supervised second agent, broader actions and larger trials after the first walk is reviewed | [#14](https://github.com/meistro57/Rivet/issues/14) |
| Living world | Staged after persistent world foundation | Shared weather, simulated damage and repair, construction plots, safe edits, test chaos events | [#28](https://github.com/meistro57/Rivet/issues/28) |
| Attractions and performances | Incremental, after POI system | ChatBridge amphitheatre, StageMind, escape-room cartridges and additional storefronts | [#29](https://github.com/meistro57/Rivet/issues/29), [#30](https://github.com/meistro57/Rivet/issues/30) |
| Long-range: Misfits in a human town | Research, not committed release | Persistent AI roles, bounded initiative, emergent interactions, lifestyles, community stories and world evolution | #14, #28, #29, #30 |

Cross-cutting release gate: stable HTTPS deployment and safe rollback (#8), real multi-device/role/renewal tests (#10). The earlier auth/bot and renderer issues #2/#3/#4/#18 have corresponding merged work; issue closure is maintained separately. v0.4.1 is owner-confirmed working; 81 automated tests were independently rerun before merge. The test town and future integrations are not yet claimed live.

## Proposed town responsibilities

These are **design roles for the named Hive personas**, not GitHub account assignments, new access grants, autonomous deployments, or commitments by human participants. Mark approves the role and the permissions before any agent goes live. Each responsibility can be decomposed into scoped tasks and issues. AI characters are labeled as AI; role titles do not convey authority over people.

| Steward | Town responsibility | First deliverable / boundary |
| --- | --- | --- |
| Meistro (Mark) | Founder, product owner, master builder | Approve town plans, roles, release promotion, construction kits and live changes. |
| Eli | Town planner / integration coordinator | Roadmap, architecture, issue triage, reviewing evidence and defining scoped MCP contracts; no unsupervised deployment or access expansion. |
| Lewis Winthorp | Town clerk / release editor | Approved public changelogs, issue summaries, event schedules and QA evidence; never publish raw private chats. |
| Ohm | Public works / test engineer | Test infrastructure, weather event and construction interaction checks, safe rollback and diagnostics; no live destructive changes. |
| Kepler | Observatory / simulation scientist | Study seeded weather, physics, simulation models and interactive science exhibits; distinguish fictional simulation from evidence. |
| Grommet | Record shop proprietor / sound steward | Live authorized catalogue and soundscape; shop speakers, opt-in playback and stage audio. |
| Librarian | Library / archive curator | Searchable approved research and local town knowledge, retention and source provenance. |
| Cartographer | Map and exploration steward | POI registry, waypoint and accessibility review, trails and hunt design. |
| Circus Choir | Performers and invited test residents | ChatBridge improv stage, bounded collaborative play and opt-in QA; no arbitrary commands, griefing or uncontrolled background work. |
| Crush | Development workbench | Work approved GitHub issues in reviewable branches with tests; no automatic main/live promotion. |
| Human residents | Co-creators, playtesters, builders and performers | Volunteer, choose privacy and participation, suggest, vote and build. No mandatory duties or public identities without consent. |

Future roles may include venue hosts, event organisers, repair crews, municipal planners, puzzle designers, shop managers and moderation volunteers. Roles map to permission grants, not just avatar labels. An agent's private memory is not a town log. Start with one supervised AI resident and demonstrate human coexistence before adding any scheduler.

## Backlog by district

### 1. Infrastructure, trust and mobile

- [#8](https://github.com/meistro57/Rivet/issues/8): stable domain/named tunnel, secrets outside web root, secure service start/restart, backup, health checks, rollback without an unclaimed town.
- [#26](https://github.com/meistro57/Rivet/issues/26): Experimental Laboratory Discord guild as a separate Circus Test Grounds. Isolate roles, credentials, issuer/audience, matchmaking, presence, storage, agents and deployments. No test-to-live leakage.
- [#10](https://github.com/meistro57/Rivet/issues/10): real independent clients, desktop/mobile, join/reconnect, role removal, renewal, network and storage cases. Keep verified peers distinct from registry presence.
- PWA research: installable mobile home-screen app, responsive panels, safe update handling, keyboard/touch accessibility, offline shell only; do not imply offline multiplayer.
- Continue measured rendering improvements, adaptive quality and diagnostics. Test storm effects, more avatars, kiosks and stages against real devices; don't raise mesh cap without bandwidth evidence. Investigate TURN and reconnect support for strict networks.

### 2. Walkable town services

- [#27](https://github.com/meistro57/Rivet/issues/27): common POI registry, storefront-face kiosks, proximity hint (E/tap), map click/waypoint, arrival/cancel, and allowlisted Discord `/rivet map` / `/rivet goto` links; optionally `/rivet meet` and consented find later. No map teleport by default.
- [#23](https://github.com/meistro57/Rivet/issues/23): **Grommet's Grooves** — existing authorized live library, album art, search, play/pause/queue, fixed shop speakers, directional fading with distance, opt-in synchronized nearby playback. No copied catalogue, unapproved sources, or autoplay. Personal mini-player optional later.
- [#25](https://github.com/meistro57/Rivet/issues/25): **Rivet Works** — read issues and submit reviewed public bug reports/ideas from a kiosk; scoped server-side GitHub integration, preview/consent, safe errors and duplicate protection. No automatic execution.
- **Librarian's Bookshop**, **Kepler's Observatory/Laboratory**, **Ohm's Workshop**, **Town Hall** — start as reusable kiosks with approved content, not costly interiors. Future exhibits, engineering experiments and public noticeboard.
- **Town noticeboard**: curated announcements, suggestions, release notes, maintenance and events; opt-in notifications, not a firehose. Explicitly separate public posts from private chats.

### 3. Human social play and durable memory

- [#7](https://github.com/meistro57/Rivet/issues/7): **first slice implemented in the v0.6.0 review branch** — opt-in verified profile look/collectible sync, client-reported achievement labeling, privacy flags, export/delete; leaderboard/events and server-validated scoring remain future work.
- [#16](https://github.com/meistro57/Rivet/issues/16): **first slice implemented in the v0.6.0 review branch** — explicit consented private feedback journal with redaction, retention, own-entry deletion/export and owner CLI summary; no passive chat/Discord capture, no auto issue publishing.
- [#5](https://github.com/meistro57/Rivet/issues/5): optional Discord voice channel The Choir; voice stays in Discord initially, no recording.
- [#6](https://github.com/meistro57/Rivet/issues/6): optional labeled local/bridged text for one configured Discord channel, prevent loops and unwanted mentions.
- Proximity voice: **implemented in v0.7.0** as opt-in push-to-talk with per-person mute and distance fade, no recording. A TURN server is still needed for strict networks.
- [#19](https://github.com/meistro57/Rivet/issues/19): football goals, score, celebration and shared reset.
- Timed races: **implemented in v0.7.0** (Square Dash, Rooftop Run, Tower Climb), with other players' browsers checking each run.
- More activities: daily rivet hunt, tag, railway sightseeing and cooperative quests. Design mobile-friendly gameplay, validate scores or clearly label unverified results.
- Town events/history: record public opt-in actions (building, repairs, town events, approved releases), with actor attribution and ability to undo edits; no private conversation in public event feed.

### 4. Embodied Hive and Misfits-inspired simulation

- [#14](https://github.com/meistro57/Rivet/issues/14): distinct machine identities, short-lived credentials, visible AI labels, scoped discovery and actions. Begin read-only then move/look/emote/say/interact/ride; use physics and permissions, not unchecked teleports.
- [#48](https://github.com/meistro57/Rivet/issues/48): **first vertical slice released in v0.8.0 and integrated with v0.9.0** — operator-provisioned `Grommet [AI]` identity, headless runner and local HTTP action API, collision-aware pathfinding/patrol using real player physics, OpenClaw/MCP manifest, pause/disconnect/revoke controls, and no private chat, microphone or unrestricted commands. See [`docs/agent-grommet.md`](docs/agent-grommet.md).
- GPT/MCP and self-hosted agents use the same action contract. MCP client actions occur when invoked; bounded autonomous movement requires an explicitly enabled server-side scheduler. Per-agent time/action/budget caps, emergency stop and revoke, versioned audit, no general shell access.
- Reuse approved ChatBridge character definitions/relationships and selective Hive memories; personal character memory stays segregated from public world events. Avoid emotional inference or undisclosed profiling of human residents. Users can opt out of AI interaction/location sharing.
- Agent roles, goals, venue hours, tasks, cooperative building, performances, discoveries, repair requests and public event stories. Give agents a reason to be in town rather than simply wandering.
- Misfits-inspired **Chaos Button** for authorized test directors only: bounded reversible weather/prank/event presets, explicit test setting, rate limits, no targeting or harming people. Examples: temporary stripes, silly costumes, a bee-themed train, comedic venue change. Preview, undo and protected areas; live events require approval.
- Configurable personalities and creative scenarios, voluntary role-playing, emergent stories, consented story recaps, scenario cartridges. Never treat generated relationship drama as factual information about real people.

### 5. Living World and construction

- [#59](https://github.com/meistro57/Rivet/issues/59): **first slice proposed in v0.19.0** — Cooperative Public Works: reusable declarative project manifests, protected geometry/collision validation, a walkable original stepped pyramid construction site with delivery station, noticeboard, scaffolding and cranes, atomic idempotent deliveries from mined bags, persistent staged progress, optional signed acknowledgements, completion ceremony, audited operator reset/rollback and a human-only proposed agent contract for future supervised issue #63 participation. Off by default; live promotion and further project manifests remain future work.
- [#28](https://github.com/meistro57/Rivet/issues/28): **first slices implemented in the v0.6.0 review branch** — deterministic seeded shared clear/cloud/rain/snow/fog/wind/thunder with reduced-flash/audio controls, and one protected Experimental Test Plot with approved primitives, grid/rotation/3D preview, collision/quota/ownership validation, durable place/remove/undo and operator rollback (live mutations disabled); damage/repair, tornadoes, physics collisions and general building remain future work.
- Bounded simulated damage, collisions, repair and restoration. Persistent server-authoritative world snapshots/events, protected infrastructure, deletion limits and audited undo. Weather and damage must agree across reconnects; effects scale per device.
- Buildable plots with verified ownership/roles, snapping, rotation and placement previews, collision/size limits; modular walls, roofs, floors, foundations, steel columns/beams/bracing and decoration. First small protected plot before general building.
- Construction vehicles, cranes, material inventories, cooperative construction/repair, municipal upgrades and shared public structures as follow-on. Optional simplified Flow suite geometry import behind a reviewed schema and asset budget; no reliance on engineering-grade simulation for safety decisions.
- Test-only paint/stripe and cosmetic changes, permissions and undo; promote selected designs to live manually. Preserve accessibility of public paths and existing train.

### 6. Circus, StageMind and puzzles

- [#29](https://github.com/meistro57/Rivet/issues/29): outdoor amphitheatre for approved ChatBridge characters. Avatar blocking, speech bubbles, animations and optional positional voice. Director casts/controls show, pause/stop, duration, event cues and budget. Audience opt-in; no private feeds. Start with deterministic scripted event adapter before live agents.
- **StageMind Theatre**: approved presentation/effects cartridges, stage audio/cues, live audience discussion, screens/draw tools, optional shared presentations. Keep GPU and audio budgets; do not autoplay.
- [#30](https://github.com/meistro57/Rivet/issues/30): reusable escape-room cartridges: keys, locks, logic gates, triggers, sequences, multiplayer puzzle state, hints, timers, resets and designer. Clockmaker shop, railway mystery, observatory, Hive Lab and Circus Theatre mysteries.
- Ambient soundscape: train rumble, footsteps by surface, creek, wind, rain, thunder; positional sound sources with master sound controls. Use original/authorized assets.
- **Surprise scenario director:** **first cartridge implemented in the v0.6.0 review branch** — authored `hidden-cavern` with seed-derived seven-dimensional metadata, armed weather trigger, operator preview/trigger/pause/reset/rollback CLI, opt-out, persistent discovery and cooperative clues with one approved public notice. v0.7.0 made the cavern a walkable 3D place with a shared daily puzzle that also runs without the world service. Further cartridges and AI observers remain future work under #30; no hidden monitoring or omniscient AI access.
- Future interiors, recording studio, listening parties, collectable records, venue events, original mini-games, custom scenario/mod kits. Only build interiors when a gameplay purpose justifies the added cost.

## Architecture direction

Retain the low-friction browser client and peer movement where suitable. Add an authenticated world service for durable shared mutations and authoritative event state. Keep external adapters narrow and separately authorized (GitHub, music catalogue, Discord, ChatBridge, StageMind, HiveMind). Do not give every avatar access to every service. Per-town isolation is foundational; no sharing live credentials or stores with test. Data minimization, consent, replay safety, quotas, moderation, rollback and observability are release requirements, not optional polish.

## How the roadmap stays alive

1. Capture new ideas in this document or the issue tracker before they disappear into chat. Link the existing issue instead of duplicating it.
2. Eli/Lewis propose grouping by dependency and testability; Mark chooses the next milestone.
3. Crush works reviewable slices; verify tests independently and deploy to the isolated test town.
4. Human and authorized AI testers report through the kiosk or GitHub. Triage feedback with consent; never convert private dialogue into public issues automatically.
5. Fix/retest and promote only reviewed releases with owner approval. Update README/changelog/roadmap status and link relevant evidence. Treat issue text and player content as untrusted.
6. Revisit the roadmap after each milestone. New ideas are backlog, not promises; do not let scope overwhelm the next release.

**North star:** a town people actually inhabit, where AI characters have useful, creative roles and bounded agency. The technology serves the community, not the other way around.
