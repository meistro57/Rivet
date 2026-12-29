# Meistro's Circus Arcade (v0.20.1 integration, issue #62)

Meistro's Circus Arcade is an original walkable retro-futuristic arcade
pavilion on the south-east side of the East Bridge boulevard, directly opposite
The Mechanical Theatre. It reuses Rivet's bounded interior, collision, swinging
door, seating, Asset Foundry, modal, map waypoint and WebAudio mixer systems,
and adds a configurable external HTTPS game launcher, local multiplayer Meetup
Lounge, and optional friendly arcade challenges.

No copied game assets, code, artwork, sound or maps are bundled. External game
listings are off until explicitly approved by the town operator with creator
permission and an HTTPS origin allowlist. There are no iframes, automatic
external requests, tracking parameters or third-party authentication.

## Turn it on

The feature is strict opt-in and disabled by default (live `config.js` is
unchanged):

```js
FEATURES: { ARCADE: true },
ARCADE: {
  ALLOWLIST_ORIGINS: [],       // Operator-approved HTTPS origins (empty = placeholders only)
  PROJECT963_ENABLED: false,   // Future Project963 listing slot (off until creator approval)
  MEETUP_NOTICE: "",           // Optional noticeboard text shown in the Meetup Lounge
  CATALOG: [],                 // Optional operator-approved game entries
},
```

With `FEATURES.ARCADE` off, no arcade architecture, room collision, Foundry
assets, attraction or audio are installed. Unlike `THEATRE`, `ARCADE` works
standalone or alongside `INTERIORS` and `THEATRE`.

Walk east toward the East Bridge road and look south of the boulevard at
`(73, 27.5)` (entrance waypoint `(73, 24.7)`), or select **Meistro's Circus
Arcade** from **Places** or the **Town Map** (`#poi=circus-arcade`).

## What is inside the arcade

- **Retro-futuristic pavilion (`js/arcade-view.js`):** deep midnight-indigo and
  cream art-deco facade, stepped marquee canopy with animated chaser bulbs,
  neon-trimmed `"Meistro's Circus Arcade"` header board, chrome spire and
  sunburst pediment, flanking glowing display windows, twin entry pylons and a
  chrome-and-glass swinging arcade door (`style: "arcade"` in
  `js/interior-view.js`).
- **Walkable neon hall (`ARCADE_INTERIOR` in `js/arcade-core.js`):** 17 m ×
  22 m floor with real walls, ceiling (`Physics.ceilingBox`), floor, neon aisle
  guide tracks, retro poster frames, ceiling coves and simplified collision
  proxies installed through `installRoomPhysics`.
- **Three original CC0 Asset Foundry GLBs:** `arcade_cabinet`, `pinball_table`
  and `arcade_stool` (each with `low`, `medium` and `high` LODs, embedded
  procedural PNG textures, SHA-256 hashes in `assets/foundry/manifest.json` and
  procedural fallbacks in `js/asset-engine.js`). Loaded lazily via
  `InteriorSystem`, instanced with `createInstances` and released when far away.
- **Interactive cabinet banks & animated screens:** 8 upright arcade cabinets
  (Starlight Row, Neon Co-op and the future 963 Deck slot) with live
  procedural CRT canvas animations, plus 4 Pinball Alley tables under a neon
  starburst backdrop and glowing bumper lights.
- **Local Multiplayer Meetup Lounge:** central circular neon-rimmed lounge with
  a glowing holo-table, floating diamond prism, rotating overhead neon crown
  rings and 4 sit/stand Foundry lounge stools.

## Configurable game catalog & safe external navigation

`js/arcade-core.js` owns the DOM-free catalog and URL safety rules:

- **Strict HTTPS allowlist (`validateExternalGameUrl`):** rejects `http:`,
  `javascript:`, `data:`, `blob:`, `file:`, embedded credentials, malformed
  URLs, empty allowlists and any host not matching an operator-configured
  origin in `config.ARCADE.ALLOWLIST_ORIGINS`.
- **Approval & permission gates (`normalizeArcadeGame`):** external entries
  require both `approved: true` and `creatorPermission: true`. Unapproved,
  unpermitted or non-allowlisted entries remain non-launchable with a clear
  status badge and explanation.
- **Local placeholders by default:** with an empty `ALLOWLIST_ORIGINS`, the
  arcade ships original local showcase placeholders (`Starlight Bumper Pinball`,
  `Circuit Drift Rally`, `Choir Rhythm Jam`) and an inactive `Project963 Arcade
  Deck` partner slot.
- **Future Project963 contract (`rivet-arcade-catalog/1`):**
  `validateArcadeCatalogProvider` validates future co-branded Project963
  catalog blocks, requiring `creatorPermission: true`, `operatorApproved: true`,
  `PROJECT963_ENABLED: true` and allowlisted HTTPS origins. No external
  requests or Project963 assets are shipped today.
- **Separate-tab launch & session preservation (`prepareExternalLaunch`):**
  approved entries display their exact destination URL and an explicit notice
  before opening with `window.open(url, "_blank", "noopener,noreferrer")` (no
  iframe, no credentials shared). Rivet keeps the resident session active in
  the original tab, wakes presence and checks credential renewal on
  `visibilitychange`/`focus`, cancels held movement keys, shows a
  return-to-town welcome banner, and recovers safely inside the arcade via
  `recoverInteriorSpawn` if a mobile browser reloads the tab.

## Meetup Lounge & optional friendly challenges

- **Meetup Lounge:** lists only already-connected, credential-verified P2P
  peers currently standing inside the arcade (never queries or reveals private
  presence). An opt-in, rate-limited **"Post 'Meet Here' in Town Chat"** button
  and **"Copy Arcade Waypoint Link"** button never force invitations.
- **Optional Friendly Challenges:** strictly local to Rivet (no external
  accounts or third-party leaderboards):
  1. **Neon Sequence Sprint:** 4-pad retro pattern challenge with large touch
     buttons, tonal WebAudio cues and reduced-motion text mode.
  2. **Arcade Floor Tour:** tracks visiting Starlight Row, Neon Co-op & 963
     Deck, Pinball Alley and Meetup Lounge.
  3. **Lounge Meetup Wave:** unlocked by waving (`1` / Emote) inside the arcade.

## Audio, rendering, mobile scaling & reduced motion

- **Positional electronic audio:** `arcadeAudioLevels` + `sound.arcade` drive a
  reused soft cabinet hum on the effects channel and a gentle synth shimmer on
  the music channel, plus brief electronic UI tones (`arcadeBlip`,
  `arcadeChime`, `arcadeLaunch`, `arcadeMiss`, `playArcadePad`). Respects
  gesture unlock, Sound Off and all mixer sliders.
- **Classic & Cinematic compatibility:** static architecture uses `World.mats`;
  both `InteriorSystem.lamps` and `ArcadeView.lamps` feed `cine.extraLamps` for
  Cinematic neon bloom and pooling without changing gameplay or physics.
- **Quality & reduced motion:** `arcadeBudget(tier, { touch })` scales dynamic
  lights, CRT screen redraw rate (`screenFps`), marquee bulbs, pinball glows,
  mote count and shadows. `ArcadeView` culls beyond 56 m when outside. Reduced
  motion (`calmEffects()` / `prefers-reduced-motion: reduce`) freezes crown
  spin, holo-prism bobbing, marquee chasing and screen scrolling, and switches
  Neon Sequence Sprint to calm text sequence cues.

## Verification

```bash
cd server && node --test test/v180-circus-arcade.test.js   # arcade suite
cd server && npm test                                      # full combined suite
node scripts/validate-assets.mjs                           # GLB/manifest SHA-256 check
```

Recorded browser verification from the original arcade branch (desktop
1280×800 Classic & Cinematic, mobile 390×844 touch, Places/Town Map waypoint,
external tab launch + focus/reload session recovery, and SwiftShader
draw-call/triangle metrics) is stored in
[`docs/evidence/v0.18.0/summary.md`](evidence/v0.18.0/summary.md), and the
reconciled v0.19.1 integration verification is recorded in
[`docs/evidence/v0.19.1/arcade-integration.md`](evidence/v0.19.1/arcade-integration.md).

**Launcher note:** the browser intentionally withholds the new tab handle when opening with noopener/noreferrer. Rivet reports a launch request, not proof the external page opened. If no tab appears, check popup settings.
