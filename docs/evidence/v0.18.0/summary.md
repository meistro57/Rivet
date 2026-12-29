# v0.18.0 — Meistro's Circus Arcade Verification Evidence (Issue #62)

Recorded **2026-12-29** on branch `feat/62-circus-arcade` against Chromium headless WebGL (SwiftShader) and Node v26.

## Automated Regression Suite & Asset Validation

- `cd server && npm test`: **393 passed, 0 failed** (including 9 new end-to-end Arcade tests in `server/test/v180-circus-arcade.test.js`).
- `node scripts/validate-assets.mjs`: **11 assets, 3 LODs each, 833.3 KB, 7582 triangles** — all SHA-256 hashes, byte sizes, tri/vertex counts and embedded PNGs verified (`arcade_cabinet`, `pinball_table`, `arcade_stool`).
- Live `config.js` hash: **unchanged** (`ARCADE` remains off by default).

## Browser Checks (Desktop 1280×800 & Mobile 390×844 Touch)

| Check | Result |
| --- | --- |
| Appears in **Places** list (scrollable `#poi-card`) and **Town Map** with pin & waypoint | Pass |
| Safe reload/reconnect spawn recovery restores player inside `circus-arcade` | Pass |
| Swinging chrome-and-glass arcade door opens on approach and blocks while closed | Pass |
| Lazy Foundry GLB loading (`arcade_cabinet`, `pinball_table`, `arcade_stool`) & culling | Pass |
| Classic & Cinematic rendering compatibility (neon bloom, extraLamps, animated screens) | Pass |
| External HTTPS game launch uses `window.open(url, "_blank", "noopener,noreferrer")` | Pass |
| Focus/visibility return keeps Rivet session active and displays return-to-town banner | Pass |
| Escape key closes modal cleanly and restores keyboard input | Pass |
| Mobile 390×844 touch layout: zero horizontal overflow, tab height 44 px, launch button 70 px | Pass |

## Measured Rendering Metrics (Chromium Headless SwiftShader)

Software SwiftShader CPU rendering is much slower than hardware GPUs, so draw calls and triangle counts are the primary cross-device comparison metrics:

| Scene / Renderer | Viewport | Draw Calls | Triangles | Preset / Notes |
| --- | --- | --- | --- | --- |
| Desktop Classic — Arcade Interior | 1280×800 | 148 | 159,982 | Auto (scale 1.00×), 8 animated cabinet screens + 4 pinball tables + 4 lounge stools |
| Desktop Cinematic — Arcade Interior | 1280×800 | 151 | 163,738 | Auto · Cinematic medium (scale 0.65×), neon bloom + extraLamps active |
| Desktop Cinematic — Arcade Exterior Entrance | 1280×800 | 166 | 171,332 | Auto · Cinematic medium, marquee chaser bulbs + swinging door open |
| Mobile Touch Classic — Arcade Interior | 390×844 | 122 | 154,854 | Auto (touch budget scaled lights, screen FPS and particles) |

## Captured Screenshots

- `desktop-town-map.png` — Expanded north-up Town Map showing Meistro's Circus Arcade pin across from The Mechanical Theatre.
- `desktop-classic-interior.png` — Desktop Classic view inside the arcade (animated CRT screens, Pinball Alley marquee & starburst, Meetup Lounge stools & holo-prism).
- `desktop-cinematic-interior.png` — Desktop Cinematic view with neon bloom and lighting pools.
- `desktop-cinematic-exterior.png` — Desktop Cinematic exterior entrance with glowing marquee chaser bulbs and swinging arcade door.
- `desktop-arcade-catalog.png` — Game Catalog modal showing approved HTTPS listing, pending approval, local placeholders and inactive Project963 partner slot.
- `desktop-arcade-return.png` — Return-to-town session-active banner and optional friendly challenges tab.
- `mobile-interior.png` — Mobile portrait (390×844) interior view with touch controls.
- `mobile-arcade-catalog.png` — Mobile portrait (390×844) touch-friendly Arcade Launcher modal.
