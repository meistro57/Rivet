# Walkable interiors — Grommet's Grooves (v0.16.0 proposed, issue #57)

Rivet's first enterable town interior is the existing Grommet's Grooves record
shop. It is still the same see-through shopfront from v0.9.1; with the opt-in
`INTERIORS` feature enabled, its solid-box collision is replaced by a hollow
shell, its front door swings, and its floor, shelves, bins, listening counter,
display windows and new Foundry furniture become real, walkable space.

The room definition and runtime are generic. Future shops, the library, Ohm's
workshop, the Mechanical Theatre, player-owned buildings and secret basements
can reuse the same bounded-room contract without a new movement or network
system.

## Turn it on

Add `FEATURES: { INTERIORS: true }` to a **test** site's `config.js` (or use
`config.test.example.js`). No server change, auth change, credential, new
service or paid dependency is needed. With `INTERIORS` off, the building keeps
its previous solid box collision, the door leaf is static and nothing new is
fetched. The live `config.js` is intentionally unchanged.

Walk to Grommet's Grooves at the north side of town. The approach prompt says
**open the Grommet's Grooves door**; pressing **E** / tapping holds the door
open, and simply walking up also opens it automatically. Walk through the
doorway, browse the bins or listening counter, sit in a window/counter chair,
and walk back out.

## Reusable room contract (`js/interior-core.js`)

A room is a plain frozen object. `GROMMET_GROOVES_INTERIOR` is the first entry
in `INTERIOR_ROOMS`; additional definitions can live beside it or be passed to
`InteriorState`, `installRoomPhysics`, `interiorInteraction`, `planInteriorPath`,
`recoverInteriorSpawn` and `createInteriorSystem` as an array/map.

| Field | Purpose |
| --- | --- |
| `id`, `name`, `feature`, `kind` | Stable room/region identity and feature gate |
| `origin { x, y, z, yaw }`, `floorY`, `ceilingY` | World placement/local transform; all collision and anchors are local metres |
| `interiorBounds`, `walkBounds`, `centerLocal` | Playable floor volume, navigation grid bounds and culling centre |
| `exteriorSpawn`, `interiorSpawn`, `approach`, `insideNode` | Safe pavement/interior spawns, exterior approach point and doorway inside node |
| `colliders[]` | Simplified local boxes: walls, floor, ceiling (`ceiling: true`), furniture and props; `dynamic: "door"` / `"seat"` become toggleable `Physics.door()` handles |
| `door` | Door centre/hinge/width/height, open radius, interior/exterior interaction radii, open/close timing, close delay and its dynamic box |
| `anchors[]` | Local interaction points: `browse`, `listen` (future kinds are just data) with radius, label and accessible prompt |
| `seats[]` | Seat centre, clear stand spot, facing yaw, matching collider id and label |
| `foundry[]` | Asset Foundry asset id, local placement, yaw and scale (lazy loaded by the view) |
| `lights[]` | Warm local point-light positions, colours, intensities and ranges |
| `hours` | Public listing hours/status; informational only, doors remain usable at all hours |
| `cullDistance`, `warmDistance`, `unloadDistance` | Distance culling, lazy-load trigger and disposal hysteresis |
| `agentLandmarks[]` | Interior landmarks exposed to authorized AI residents through normal `walk_to` |

`installRoomPhysics(physics, room)` turns the collider list into real
`Physics` boxes and returns a map of dynamic handles (`door`, seat colliders,
etc.). `World` calls it for Grommet's Grooves only when `interiors: true`.
Collision never depends on cosmetic mesh detail.

For a future room: add its definition, place its static interior geometry (or
venue), call `installRoomPhysics` when its feature is on, add its agent
landmarks/pathfinding through `planInteriorPath`, and the existing interior view
handles its door leaf, Foundry props, warm lights and culling. No new door
channel or gameplay server is needed.

## Doors and synchronization

- The door leaf is a real animated Three.js group hinged on the left side of
  the opening. It swings inward over ~0.42 s and closes in ~0.55 s, with a
  soft door sound and the existing surface layer.
- Open/close state comes from **occupancy**: any local or remote verified
  player position within the door radius (`2.2 m`, same floor height) opens it.
  Every client already receives those positions over the existing verified
  `state` channel, so both clients derive the same open/close state without a
  new network action, server, or AI authority. A short close delay (0.9 s)
  avoids flapping when someone steps across the threshold.
- The doorway collision is a dynamic box. It blocks when closed or nearly
  closed, becomes passable once the leaf is sufficiently open, and blocks again
  on the way closed. E/tap near the door holds it open for 2.6 s for visitors
  who prefer an explicit control.
- This is peer-derived synchronization, not a lock server: a modified client
  can lie about its own position like any other shared town state. The door is
  not an access-control boundary; it is an ordinary movement door.

## Collision and accessibility

- Real floor (top at `y = 0.16`), side walls, front wall segments around the
  doorway/windows, solid back/upper building, ceiling slab and the preserved
  roof collision (still `7.29` high for existing roof routes).
- Existing furniture colliders cover the two left bins, centre bin, listening
  counter, back shelves, hi-fi stacks, plant, and both window displays. New
  Foundry props (two chairs, one record crate, two lanterns) also have simple
  colliders. Aisles were widened so the real `Player` radius (0.34 m) and AI
  body radius (0.42 m) can reach the listening counter and counter chair.
- Ceilings use `Physics.ceilingBox()`: they stop upward movement/heads and the
  camera without pushing someone sideways when a jump reaches the slab.
- Automatic door + E/tap hold, big standard prompt button, keyboard `E` and
  touch tap all work. Interior anchors expose clear labels; the music kiosk
  also shows the public hours/status line. Hours are informational only; the
  door does not lock by clock or timezone.
- Seating: walk to a chair anchor, press E/tap to sit (camera lowers, movement
  pauses, the local chair's collider opens for that seat anchor), press E/tap
  again to stand at the reserved clear spot and restore the collider. Sitting
  never crosses a room boundary or bypasses the doorway.

## Grommet's Grooves contents

- **Record browsing:** the left/centre record bins and front new-arrivals bin
  each open the existing authorized Grommet's Grooves music/catalog kiosk. No
  new catalog or media fetch was added.
- **Listening counter:** the counter anchor opens the same kiosk; existing
  consent, mute, volume, shared playback, filters/search and session rules are
  unchanged. The kiosk displays the shop's public hours/status.
- **Asset Foundry furniture:** two original CC0 GLB pieces were added to the
  Foundry pipeline — `listening_chair` (window and counter chairs) and
  `record_crate` (back-of-shop crate) — plus existing `foundry_lantern` props.
  They load lazily through `AssetManager` only when the room is warm; failures
  fall back to original procedural chair/crate/lantern shapes.
- **Lighting:** two warm `PointLight`s plus the existing emissive interior
  material brighten the shop in Classic. Main adds their positions to
  Cinematic's `extraLamps` with warm colour, so both renderers light the room.
  Props use shared `MeshStandardMaterial` PBR materials and cast/receive
  shadows.
- **Culling and lazy loading:** `InteriorSystem` only requests Foundry props
  when the player is inside or within `warmDistance` (25 m); props and lights
  hide beyond `cullDistance` (30 m) and props are disposed/released beyond
  `unloadDistance` (48 m). The static shell remains in the town's existing
  chunked/frustum-culled mesh system, and the door leaf stays available at the
  frontage. Diagnostics are exposed by `interiorSystem.diagnostics()`.
- **Spatial audio:** inside the room, the same stream is full volume with the
  low-pass opened to 12 kHz (`insideGain: 1`). Outside, it keeps the existing
  3 m → 30 m cosine distance fade and passes through a 1.9 kHz low-pass
  "shopfront" filter. No autoplay, new stream or consent bypass: listening
  still requires explicit consent, Sound Off/effects/music rules and the
  existing allowed media origins. `StorefrontMusic.tick({ inside })` forwards
  the acoustic state; `InteriorState.acoustic()` reports inside/outside.

## Humans, AI residents and reconnect recovery

- **Humans** enter and exit using ordinary movement through the real doorway;
  no noclip or interior teleport is used. E/tap anchors open the kiosk or seat.
- **Authorized AI residents** use the normal `walk_to` action with interior
  landmarks (e.g. `grommet-grooves-listening-counter`, `grommet-grooves-record-bins`,
  `grommet-grooves-window-chair`). Main injects an interior-aware planner, so
  the same collision-aware route walks through the real door. The existing
  opt-in `interact` capability can target interior kinds (`door`, `browse`,
  `listen`, `seat`, `stand`); agents without `interact` are still denied. Agents
  send only their normal verified `state`, never a door authority message. A
  door opens from their normal shared position just as it does for a human.
- **Safe spawn/reconnect:** while inside, the local save stores only
  `save.interior = { roomId }`. On entering town, `recoverInteriorSpawn`
  validates the remembered room's interior spawn against real physics
  (collision-free, inside bounds, on the floor). If valid, the resident appears
  safely inside; if the room is unknown/disabled or the interior spawn is
  blocked, recovery falls back to the room's pavement spawn, then to normal town
  spawn. Leaving the room clears the saved room id; with `INTERIORS` off stale
  room state is cleared and the old solid building remains.

## Verification and measurements

Run:

```bash
cd server && npm test                               # full suite
cd server && node --test test/v160-interiors.test.js # interiors focus
node scripts/validate-assets.mjs                    # manifest/GLBs hashes
```

`test/v160-interiors.test.js` covers opt-in gating, generic room reuse, shell/
furniture/ceiling/roof collision and no-leak pushes, real `Player` walking to
every anchor and out through the door, synchronized door open/hold/close, seat
sit/stand and collider toggles, inside/outside spatial audio gain/filter and
consent/mute, lazy Foundry prop loading/instancing/culling/disposal and warm
lights, fallback furniture on failed asset loads, safe spawn recovery including
blocked-spawn pavement fallback, authorized AI walking in/using `interact` and
walking out, capability denial, and coexistence with the forest trail and Asset
Foundry venues.

Measured in Node (`docs/evidence/v0.16.0/interiors.txt`): the shop shell/furniture
uses 22 static collider boxes + 3 dynamic boxes (door + two chairs), the room
has 2 anchors, 2 seats, 3 browse/listen/seat Foundry groups (5 placements),
2 warm point lights, and the Asset Foundry manifest now has 8 original assets ×
3 LODs (24 GLBs, 591.0 KB, 5,470 triangles across all LODs). Full regression:
384 tests passing (v0.16.0 interiors measurements; v0.17.0 adds the Mechanical
Theatre on the same room contract).

## Not done / untested honestly

- No browser/Chromium or real GPU was available here: no Classic/Cinematic
  screenshots, real-phone/desktop frame times, shader compile checks or
  two-client browser smoke were captured. Tests drive real Three.js classes,
  the real `Player`/`Physics`, the real agent controller and the Node WebAudio
  fakes; a graphical browser playtest is still required before live promotion.
- Only Grommet's Grooves is installed by the `INTERIORS` flag alone. The
  Mechanical Theatre (v0.17.0, issue #68) adds a second room definition
  (`THEATRE_INTERIOR`) and reuses this same room/door/seat/anchor/view contract
  when both `INTERIORS` and `THEATRE` are enabled. Other buildings, the library,
  Ohm's workshop, player-owned buildings and basements still need their own
  definitions, geometry, colliders and assets.
- The static interior shell is still merged into town chunk meshes (frustum
  culled as before); distance culling/lazy loading applies to the new Foundry
  furniture, warm lights and door animation. Future rooms can move their whole
  interior into the cull group if their static geometry is not shared.
- Public hours are display-only and based on the browser's local clock; doors
  do not lock. There is no server-authoritative door state or access control.
- A seated resident's chair collider is opened only on their own client; remote
  clients keep the chair solid, which is cosmetic/non-authoritative.
- No new catalog search UI was added beyond the existing Grommet's Grooves
  kiosk and fixture/live integration gates. Live Hive library remains disabled
  unless the owner configures it separately.

## Rollback

Set `FEATURES.INTERIORS` to `false` or remove it. World returns to the previous
solid shop collision and static door leaf; `InteriorSystem` is not created and
no interior assets are fetched. The added Foundry chair/crate files are static
CC0 assets and can remain or be removed with the PR. No server or live service
restart is required.
