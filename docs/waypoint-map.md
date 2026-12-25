# Waypoint navigation and expandable town map (Mission 003 / issue #34)

Mission 003 implements the mobile waypoint/navigation HUD fixes and the
expandable minimap acceptance feedback from issue #34; it is included in the
v0.6.0 integration candidate. It is built on the existing attraction registry
and does not change live `config.js`, auth, networking, deployment profiles or
merge state.

## Architecture

The camera-bearing logic and map rendering are separate from the shared game
loop so Mission 05 can keep working on `js/main.js`, `js/attractions.js` and
`css/style.css` without fighting this code.

| Module | Responsibility |
| --- | --- |
| `js/waypoint-guidance.js` | Pure camera-relative bearing, wraparound, behind-camera flag, arrow rotation, hint text and distance formatting. Uses a reusable output object instead of per-frame allocations. |
| `js/hud-layout.js` | Pure rectangle overlap and waypoint HUD slot selection against top HUD, minimap, cards, chat, touch controls and viewport safe areas. |
| `js/waypoint-hud.js` | Builds the HUD arrow, destination name, distance/hint text and Cancel control; applies layout and rotation. |
| `js/town-map.js` | Shared compact/expanded map geometry, north-up view transform, zoom/pan/recenter bounds, pin projection, touch hit testing and canvas drawing with a browser-independent 2D context. |
| `js/town-map-view.js` | Expanded map DOM controller: canvas sizing, pointer drag, pinch, wheel, keyboard controls, zoom/reset/recenter buttons, accessible place buttons and waypoint updates. |
| `js/main.js` | Small glue: creates the HUD/map views, opens the map dialog, pauses input, refreshes while open and restores input/focus on close. |
| `js/attractions.js` | One-line sign correction to the existing `waypointArrowDegrees` helper so it agrees with camera-relative screen rotation. Attraction data and waypoint semantics are unchanged. |
| `js/input.js` | Adds `cancel()` to clear keys, joystick state, queued jump and active drag when a modal opens. |

## Camera-relative bearing and behind-camera handling

Player camera yaw uses a forward vector `(sin(yaw), cos(yaw))`; world bearing
to an attraction is `atan2(dx, dz)` from that same reference. The relative
bearing is `normalizeDegrees((targetBearing - cameraYaw) * 180 / PI)` in
`(-180, 180]`:

- `0°` is straight ahead and the arrow points up.
- Positive relative bearing is toward the **screen left** (world `+x` appears
  left when looking along `+z`), so the CSS arrow rotation is the negated
  relative angle. This fixes the previous sign error where the arrow could
  point opposite the destination.
- Destinations behind the camera normalize to `±180°`; the arrow rotates to
  point down (still within the screen HUD, never clipped), the HUD adds the
  explicit `Behind you — turn around` hint and `data-behind="true"`, and the
  accessible label says the destination is behind you. There is no hidden
  off-screen projection or camera-frustum dependency.
- Arrival continues to be decided by `updateWaypoint` using each attraction's
  `arrivalRadius`; cancel clears the waypoint and HUD.
- The arrow shows **direct bearing**, not obstacle-aware pathfinding. It may
  point through a building; walking remains the normal physics-driven
  movement with no teleport or pathfinding.

## Readable HUD, contrast and responsive layout

The old floating panel was replaced with a taller honey-gold arrow/chevron SVG
(`#f5b62e` with a dark `#10231f` outline), destination name, distance plus
directional hint, and a clearly labeled **Cancel** button.

The earlier Cancel button appeared blank because it inherited the cream panel
foreground while also using a cream background. The new `.waypoint-cancel`
explicitly uses dark red `#9c2a0c` background with white `#fff` text
(`!important` against the inherited button colour), a light border, bold
14px text and a 44px minimum touch height.

`waypointHudLayout` measures visible obstacles at runtime (`#board`, `#hud nav`,
`#map`, `#places`, `#rivets`, `#poi-card`, `#talk`, `#keys`, `#stick`, `#acts`,
`#emotes`, `.mini-player`, `#prompt`, `#panel`, `#toasts`) and tries top
center, below top UI, and above bottom UI slots with widths down to a readable
minimum. It picks the largest non-overlapping slot inside the safe area, and
reflows on resize, waypoint show, POI/places card changes, panel open/close,
prompt changes, chat focus/defocus and emote toggling. The desktop HUD can
stay top-center between the board and nav; portrait and short landscape
viewports move it below the top HUD or above bottom touch controls. Reduced
motion is respected: the arrow uses an immediate transform, with no continuous
pulse or spin, and the existing reduced-motion rule disables transitions.

## Compact minimap and expanded map

The compact circular minimap remains in the normal gameplay HUD and still
rotates with the camera. Tapping/clicking it, or pressing Enter/Space while it
is focused, opens a modal **Town map** dialog. Places remains a separate
button and the existing Places list/selected-POI card are preserved.

The expanded map:

- Is north-up (`-z` north at the top) with a drawn `N` compass badge, readable
  full attraction names with dark/cream label pills, selected/waypoint rings,
  a dashed waypoint line from the player and a current-player heading arrow
  (`canvas rotation = PI - player yaw`).
- Uses a view model with zoom `1..3.5`, base fit scale with 18px padding, and
  pan/zoom clamping so the map bounds (`x -72..102`, `z -72..72`) keep covering
  the viewport. At zoom `1` the town fits and is centered; panned/zoomed views
  cannot expose empty space beyond the bounds.
- Supports single-pointer drag pan, two-pointer pinch zoom around the pinch
  midpoint, mouse-wheel zoom around the pointer, `+`/`-`/`0`/`R` and arrow keys
  on the focused canvas, and explicit **−**, **+**, **Reset view** and
  **Center on me** buttons. `Center on me` recenters on the player with at
  least 1.75x zoom and clamps at the world edge; `Reset view` returns to the
  full town.
- Uses a 24 CSS-pixel pin hit radius (48px touch target) in addition to a DOM
  place button list with 52px minimum rows and `aria-label` / `aria-pressed` /
  waypoint state for keyboard/touch accessibility.
- Selecting a pin or place button selects the POI and sets a waypoint (no
  teleport, no player coordinate mutation); a Cancel waypoint button is
  available in the dialog. The existing Places list and `#poi=` deep-link
  semantics are unchanged.
- Uses the existing `KioskModal` focus trap/backdrop/Escape/Close behavior.
  Opening the map exits pointer lock, calls `input.cancel()`, disables input
  and hides the proximity prompt; closing restores focus to the minimap trigger
  and re-enables input when back in town. Keyboard and joystick state therefore
  cannot move the camera or player behind the dialog.
- Uses a responsive CSS layout: map + side controls side-by-side on wide
  screens, stacked on narrow/portrait screens, with capped canvas height in
  short landscape viewports. The canvas backing store matches CSS size times a
  device-pixel-ratio cap of 2, so text stays readable without excessive mobile
  memory.

## Verification and evidence

Deterministic tests live in `server/test/pocket003-waypoint-map.test.js` and
cover:

- camera rotation, cardinal directions, wrap by ±360°, exact opposite/behind
  targets, behind hint threshold, arrival/cancel and reusable guidance output;
- HUD layout against desktop, portrait touch and short landscape obstacle sets,
  plus a cramped fallback staying inside safe bounds;
- map zoom bounds, anchor-preserving zoom, pan clamping, reset/recenter, touch
  hit-target near/miss distances, pin selection setting a waypoint without
  changing player or attraction coordinates;
- compact map camera rotation and expanded/compact renderer smoke tests with a
  fake 2D context at desktop (900x600) and mobile (320x360) sizes, asserting
  labels, compass, heading paths and dashed waypoint lines are drawn.

Run the full suite from the repository root:

```bash
cd server
node --test test/*.test.js
```

### Unperformed environment checks

This checkout runs on Android/Termux and has no Chrome/Chromium binary and no
real touch device. Therefore the following are **not claimed as run**:

- real-device Pixel/phone browser smoke for open/close, pinch, tap selection,
  focus restoration and small-viewport rendering;
- visual contrast/readability review on a physical screen;
- a fresh `scripts/benchmark.mjs` render-cost run and any FPS guarantee. The
  Three.js scene, renderer settings and per-frame 3D work were not changed;
  the new work is a 2D canvas refreshed at the existing 70ms map cadence plus
  HUD DOM updates only when values change. Run the benchmark on a
  Chrome-equipped machine before claiming measured render cost.

## Manual smoke checklist

Serve the static site (`python -m http.server 8000`) and test desktop plus
mobile/touch emulation:

1. Select a waypoint from Rivet Works; confirm the arrow is prominent with
   honey-gold fill/dark outline, points toward the target, rotates while
   turning the camera including down/behind, and distance/hint update.
2. Confirm the HUD avoids the board, nav, minimap, cards, chat, emote menu and
   touch controls in portrait and landscape; confirm Cancel is clearly legible
   and clears the waypoint; confirm Escape/focus paths still work.
3. Tap/click the minimap and press Enter on it; confirm the expanded map opens
   with readable names/pins, north marker, player heading and waypoint line.
4. Drag, pinch/wheel zoom, use +/-/Reset/Center on me; confirm bounds clamp and
   pins remain selectable at comfortable touch size. Select a pin and confirm
   it sets a waypoint without teleporting; close via Close/backdrop/Escape and
   confirm focus returns to the minimap and movement/camera controls resume.
5. Confirm Places list, POI card, `#poi=` deep links, arrivals and existing
   storefront/kiosk behavior are untouched.
