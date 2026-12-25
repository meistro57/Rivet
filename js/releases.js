// filename: js/releases.js
// Add releases newest first. The header version and the flyout share this list.
export const RELEASES = [
  {
    version: "0.6.0",
    date: "2026-12-25",
    title: "The town that remembers — v0.6.0 release candidate",
    changes: [
      "Added a versioned per-town atomic JSON durable world store outside the web root with migrations, backups/restore, retention, idempotency, audit records and operator CLI.",
      "Added signed proof-bound /world APIs for opt-in verified resident profiles (client-reported collectibles clearly labeled), export/delete/privacy controls, and an explicit consent-based private feedback journal with secret redaction.",
      "Added deterministic seeded shared weather (clear, clouds, rain, snow, fog, wind, thunder/lightning) with late-join/restart consistency, capped client rendering, reduced-flash accessibility and muted thunder.",
      "Added the first protected Experimental Test Plot with approved primitives, 5x5 snapping, rotation, 3D placement preview, collision/quota validation, durable place/remove/undo and operator revision rollback; live destructive mutations stay disabled.",
      "Added the first authored hidden-cavern surprise scenario with seed-derived seven-dimensional metadata, opt-out, director preview/trigger/arm/pause/reset/rollback CLI, persistent discovery, cooperative clues and one approved noticeboard entry.",
      "Added Town Hall and Test Plot map/POI/storefront destinations and kiosk UIs, Mission 05 docs/playtest checklist and regression tests while preserving Mission 04 and v0.4.1 behavior.",
      "Added peer-to-peer shared football scoring with goal detection at both ends, HUD score display, celebrations, deterministic duplicate/replay handling, late-join sync and shared match reset; no authoritative match server.",
      "Replaced the tiny waypoint triangle with a prominent honey-gold outlined arrow, camera-relative bearing and behind-camera guidance, distance/hint text, and a high-contrast Cancel button.",
      "Added responsive HUD placement that avoids the top HUD, minimap, cards, chat, emotes and touch controls across desktop, portrait and landscape viewports.",
      "Made the compact minimap open an accessible north-up town map with player heading, labeled POI pins, waypoint selection without teleporting, zoom/pan/pinch/recenter, and input/focus blocking while open.",
      "Added deterministic bearing, wraparound, behind-target, HUD layout, map bounds, hit-target and renderer regression tests; documented direct-bearing routing and unperformed device checks.",
    ],
  },
  {
    version: "0.5.0",
    date: "2026-12-25",
    title: "Meistro's Circus — test town and storefront kiosks",
    changes: [
      "Added explicit test/live deployment profiles with a TEST HUD badge, isolated config example, server profile reporting, cross-profile isolation tests and test-only local reset controls; live config remains unchanged.",
      "Added a reusable attraction registry with storefront signs/speakers, map pins, Places list, waypoint directions, arrival/cancel, E/tap proximity prompts, an accessible focus-trapped kiosk modal and #poi deep links.",
      "Added Discord /rivet map and /rivet goto commands returning allowlisted destination deep links that still require guild, role and sign-in checks.",
      "Added Grommet's Grooves: authorized Hive catalog adapter with resident proof, brief cache, media-origin allowlist, touch-friendly browse/search/playback, opt-in gesture-unlocked spatial storefront audio with smooth 3 m to 30 m fade, persistent mini-player, shared metadata-only shop playback with cooldowns/sync/conflict handling and cleanup; disabled mode uses clearly marked silent fixtures.",
      "Added Rivet Works: open issue browse/search, preview-and-consent bug/feature/feedback reports with optional diagnostics and attribution, server-side narrowly scoped GitHub issue submission with proof, validation, mention/markup protection, rate limits, idempotency, duplicate suppression, safe audit logs and draft fallback.",
      "Added deployment, Hive and Works setup docs, owner playtest checklist and comprehensive Mission 04 regression tests while preserving v0.4.1 auth, presence and invite behavior.",
    ],
  },
  {
    version: "0.4.1",
    date: "2026-12-24",
    title: "Presence health and recovery hotfix",
    changes: [
      "Fixed the /rivet who discrepancy by preserving browser key material on refreshed Discord sessions so post-renewal presence heartbeats keep signing.",
      "Added visible own-presence status (connecting, confirmed, retrying, expired) and safe error categories in the Resident panel.",
      "Added bounded heartbeat retry/backoff, monotonic proofs, visibility/online/renewal recovery, stale-response protection and keepalive disconnect ordering.",
      "Clarified that the People panel lists direct credential-verified peer connections, separate from server-confirmed presence used by /rivet who.",
      "Required active current sessions for presence heartbeats and detailed reads so rotated or revoked credentials cannot re-register.",
      "Added two-resident, outdated-client, multi-tab, background-throttle, renewal/revocation, TTL and recovery regression tests.",
    ],
  },
  {
    version: "0.4.0",
    date: "2026-12-24",
    title: "Rendering optimization and adaptive quality",
    changes: [
      "Batched avatar mesh parts per animated joint while preserving skins, hats, emotes and disposal.",
      "Instanced Christmas tree lights and merged compatible train car meshes while keeping cars dynamic, lit, shadowed and collidable.",
      "Chunked static town meshes on a 64m grid for better frustum culling and measured triangle reductions.",
      "Added persisted Auto, Low, Medium and High graphics presets with lower shadow cost first on Low.",
      "Replaced the one-way pixel-ratio governor with bounded hysteresis and recovery that ignores hidden tabs, throttling and stable 30fps caps.",
      "Added an optional diagnostics overlay showing FPS, draw calls, triangles, render scale and active preset, plus a reproducible fixed-camera benchmark harness.",
    ],
  },
  {
    version: "0.3.1",
    date: "2026-12-24",
    title: "Peer refusal and session hotfix",
    changes: [
      "Isolated Discord peer refusals to the refusing connection so a remote peer can never sign out a resident or clear local credentials.",
      "Rate-limited peer refusal notices and cleared pending/renewal state for the refused connection only.",
      "Wired trusted local credential expiry and refresh/revoke outcomes to the resident session lifecycle.",
      "Added regression tests for unauthenticated and authenticated refusals, delayed handshakes, one bad peer alongside a valid peer, own credential expiry, role removal, and legacy invite mode.",
      "Kept live Discord configuration, bot integration, presence heartbeats, and legacy invite semantics intact.",
    ],
  },
  {
    version: "0.3.0",
    date: "2026-12-24",
    title: "Discord bot and live presence",
    changes: [
      "Added guild-scoped Discord bot commands: /rivet enter, who, profile, and staff-only invite.",
      "Added authenticated live resident presence with heartbeats, TTL expiry, multi-tab tracking, and disconnect cleanup.",
      "Added optional role management constrained to the configured Rivet role, off by default.",
      "Prepared resident records for future AI and MCP gateways without enabling autonomous access.",
      "Added bot setup docs and idempotent guild command registration.",
    ],
  },
  {
    version: "0.2.1",
    date: "2026-12-24",
    title: "Discord resident live test",
    changes: [
      "Enabled Discord sign-in and Rivet-role admission for the live test.",
      "Pinned the authentication service's public issuer key.",
      "Legacy invite access is disabled while Discord mode is enabled.",
      "Test service uses a temporary HTTPS tunnel; live guild verification is underway.",
    ],
  },
  {
    version: "0.2.0",
    date: "2026-12-24",
    title: "Discord foundations",
    changes: [
      "Added the version button and in-town changelog.",
      "Added the optional Discord sign-in and Rivet-role admission service.",
      "Added signed resident credentials, peer authentication, and credential renewal.",
      "Kept standalone invitations as the default while Discord deployment is tested.",
      "Refreshed project branding, documentation, and setup guidance.",
    ],
  },
  {
    version: "0.1.0",
    date: null,
    title: "The original town",
    changes: [
      "Explorable 3D town, elevated train, rooftops, creek, and hills.",
      "Peer-to-peer invitations, chat, emotes, map, and shared football.",
      "28 collectible golden rivets, golden hard hat, shared day/night cycle, and seasonal weather.",
    ],
  },
];
export const APP_VERSION = RELEASES[0].version;
