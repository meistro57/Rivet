# The Mechanical Theatre (issue #68; v0.20.0 stage manager)

The Mechanical Theatre is an original walkable steampunk auditorium beyond the
north-east corner of town, near the rail loop and creek. It reuses the reusable
interior system from issue #57 (`js/interior-core.js` / `js/interior-view.js`)
and adds five animated Choir performers, a deterministic mock ChatBridge event
stream, synchronized captions, audience seating, director controls and a
versioned adapter boundary for future live ChatBridge and StageMind work.

The mock show is clearly labelled. There are no external AI calls, network
requests, recordings, microphones or private-conversation access.

## Turn it on

The feature is strict opt-in and needs two flags in a **test** site's
`config.js` (or `config.test.example.js`):

```js
FEATURES: { INTERIORS: true, THEATRE: true }
```

With either flag off, nothing is placed, no room collision is installed, no
attraction is added and no theatre assets are requested. The live `config.js`
is intentionally unchanged, there is no server change, and listener consent /
Sound Off rules are unchanged. `THEATRE` alone is treated as off because the
auditorium uses the interior room contract.

Walk from town towards the north-east side of the elevated line. The theatre is
at `(73, -27.5)`, facing the town; the entrance approach is `(73, -24.7)`. Walk
through the tall brass-framed door, sit in any of the eight velvet seats, and
press **E** / tap the prompt at the stage manager's desk (or at the entrance
prompt) to open the stage manager controls. The mock show waits for Start; merely entering does not start it.

## What is in the auditorium

- **Shell and room:** 17 m wide x 25 m deep hall with real floor, walls,
  ceiling and a raised stage island; local collision and anchors are installed
  through `installRoomPhysics`. The room definition is `THEATRE_INTERIOR` in
  `js/theatre-core.js`.
- **Steampunk architecture:** brick and stone exterior with a brass portal,
  rose window, flanking stained-glass lancets, copper vent stacks and slate
  roof; inside are wood floors, teal enamel walls, wainscot, brass pilasters,
  proscenium arch, glowing footlights, painted night-sky backdrop with a great
  brass wheel, side balconies with railings, stained-glass windows and amber
  shadow boxes with silhouettes.
- **Five Choir performers:** original clockwork figures (Bram, Lyra, Cog, Ember
  and Fable) built procedurally with distinct silhouettes, hats/goggles/stacks,
  glowing eyes, speaking mouths, articulated arms and expression poses. All
  five remain on stage; cast selection dims inactive performers into a rest
  pose and changes which lines the mock stream emits.
- **Animated machinery:** brass/copper gears, a flywheel, connecting rods, a
  swaying chandelier, opening/closing crimson velvet curtains and drifting dust
  motes. Animation speed follows the active lighting cue and calms under
  reduced motion.
- **Audience seating:** eight sit/stand seats in two rows of four with clear
  aisles and stand spots. Seats use dynamic `Physics` colliders that open only
  for the seated local player, exactly like Grommet's Grooves.
- **Asset Foundry integration:** new original CC0 `theatre_seat` GLB (three
  LODs, built by `scripts/build-foundry-assets.mjs`) plus existing
  `foundry_lantern` props are listed in the room's `foundry` placements. They
  load lazily through `AssetManager` only when the room is warm, instance with
  `createInstances`, fall back to procedural originals on load failure, and
  dispose when the room is far away.
- **Lighting:** four warm interior point lights plus up to three stage wash
  lights and two spotlights controlled by cues. Both renderers can read the
  theatre's `lamps` list for Cinematic `extraLamps`. Cinematic also receives
  the interior system lamps as before.

## Mock ChatBridge stream and synchronized show

`js/theatre-adapter.js` owns the versioned adapter contract and the show
controller.

**Contract version:** `rivet-theatre-adapter/1`
(`THEATRE_ADAPTER_VERSION`). An adapter must provide:

| Field | Requirement |
| --- | --- |
| `version` | Exactly `rivet-theatre-adapter/1` |
| `kind` | Non-empty bounded string (mock uses `mock-chatbridge`) |
| `live` | Boolean; `false` for the shipped mock |
| `label` | Human-readable label shown in the director panel |
| `capabilities` | Optional object; mock declares `live`, `recording` and `privateAccess` all false |
| `createStream({ castIds, cues })` | Returns `{ events, title?, duration? }` |

Normalized events are frozen, time-sorted and validated by
`normalizeTheatreEvent`:

- `show_start` at a time with a bounded title.
- `lighting` with a known cue id.
- `line` with a selected cast `speakerId`, bounded/normalized text (max 280
  characters), duration, expression and optional reactions for other selected
  cast members.
- `expression` for a selected cast member and known expression.
- `show_end`.

Invalid events are reported and dropped rather than crashing the show; an
invalid adapter yields no stream and `TheatreShow.start()` returns false with
an error. `createMockChatBridgeAdapter()` is frozen, has no fetch/network path
and generates an original deterministic script (`buildMockShow`) with a line
for every selected performer. Its label reads: `Mock ChatBridge (scripted demo
- no live AI, recording or private chat)`.

`TheatreShow` runs one clock for dialogue, expressions, lighting, captions and
speaking state. It supports:

- `start()`, `pause()`, `resume()`, `stop()` and `update(dt)`.
- `setCast(ids)` for any non-empty subset of the five Choir members; changing
  cast during a show restarts the deterministic mock with that cast.
- `setCue(id)` for manual lighting overrides, and `setCue("auto")` to follow
  the stream's lighting events again.
- `setAdapter(adapter)` to install a future validated adapter.
- `snapshot()` with immutable copies of status, time, cast state, expressions,
  speaking id, current caption (speaker, text, start/end, `mode: "mock"` or
  `"live"`), cue/override state and recent lines.

Captions and lighting are synchronized because both are driven by the same
event timeline: a line sets the caption and speaker expression for its exact
duration; the caption clears on expiry; lighting events and cast reactions are
applied at their event times. For the shipped mock,
`theatreCaptionLine()` prefixes the HUD and panel caption with
`MOCK CHATBRIDGE`, so scripted lines are never mistaken for live AI or a human
speaker. A validated live adapter would show its adapter label instead.

## Director controls

The v0.20.0 desk is a side-mounted modal on desktop and a bottom sheet on
phones so the stage remains visible. Auto follows the mock show; Close, Open
and the position slider allow independent manual curtain operation. Manual
positions survive pausing/stopping the show. Travel speed is 0.5–2×, and the
stage-light dimmer ranges from 0–100% (house and safety lights remain on).
Reset stage controls restores Auto, normal travel speed, full dimmer and
automatic cues. The actual curtain opening is shown separately from the
target. Reduced motion moves directly to the target. All of this is local
to the resident's browser; it does not grant shared director authority.

The new curtains use two connected pleated surfaces with a centre overlap,
a continuous scalloped valance and wing tiebacks. Geometry detail scales by
quality while both panels remain opaque and gap-free. Outdoor weather is
excluded by the theatre's room bounds in both Classic and Cinematic; the
screen-space weather overlay is also sheltered indoors. Stage dust motes
remain intentional.

The director panel (`js/theatre-panel.js`) opens from the theatre entrance
attraction or the stage manager's desk anchor. It provides:

- **Start / Start again**, **Pause / Resume**, **Stop**.
- **Cast selection** checkboxes for all five Choir members (at least one must
  remain checked).
- **Lighting cues:** House lights, Warm footlights, Amber spot, Crimson velvet,
  Teal enamel, Solo spotlight, Blackout, and Auto (follow the stream).
- A labelled synchronized caption box and a short recent-lines transcript.
- A permanent mock-performance notice explaining that no live AI, recording or
  private chat is used.

The panel is a `KioskModal` dialog with focus trap/Escape/backdrop close and
does not require a new network channel. Any authorized human resident can use
the controls locally; authorized AI residents cannot use the director anchor
(`interactInterior` reports `director_only` for them).

## Seating, doors and interior reuse

`THEATRE_INTERIOR` is a standard interior room definition:

- `origin (73, 0, -27.5)`, floor `0.02`, ceiling `8.2`, walk bounds inside the
  walls with the stage blocked as a solid raised island.
- Door width `2.4 m`, height `3.3 m`, hinge on the left, automatic occupancy
  opening with a `1.1 s` close delay and the existing E/tap hold. The shared
  door leaf has a theatre-specific brass/velvet/glass style in
  `js/interior-view.js`.
- Eight seats with matching `dynamic: "seat"` colliders and clear stand spots;
  sitting/standing uses the same `sitAtSeat` / `standUp` flow as Grommet's
  Grooves.
- One `director` interaction anchor at the stage manager's desk.
- Agent landmarks for the front row and stage view; normal `walk_to` pathfinding
  routes through the real door. Interior pathfinding now ignores only the
  dynamic door leaf while keeping seats as obstacles, so both humans and agents
  walk around the seats instead of through them.
- Reconnect recovery stores only `{ roomId }`; `recoverInteriorSpawn` only
  accepts rooms that are active in the current feature configuration, so a
  stale theatre save cannot teleport someone into a disabled venue.

## Spatial audio and accessibility

`theatreAudioLevels(position, { inside, playing, cue, muted })` computes bounded
0-1 ambience, machinery and music levels from the listener position, with full
levels inside the auditorium and a cosine fade outside. `sound.theatre(levels)`
synthesizes a low clockwork hum and machine wash on the effects mixer and a warm
organ pad on the music mixer, reusing its WebAudio voices each frame. It does
nothing before the shared audio context exists and respects Sound Off, master,
effects and music sliders; `sound.play("curtain")` accompanies start/stop
actions. No autoplay or consent bypass was added.

Captions appear as a HUD overlay when inside or near the theatre, use
`aria-live="polite"`, keep readable text contrast and have a persistent mock
tag. The director panel also exposes the caption and transcript as DOM text.
Reduced motion slows gears, sway and performer motion and shortens transitions.
Keyboard E/tap prompts, modal focus handling and seat/stand interactions follow
the existing interior accessibility behavior.

## Quality scaling and culling

`theatreBudget(tier, { touch })` scales:

| Setting | Low | Medium | High | High + touch |
| --- | --- | --- | --- | --- |
| Stage wash lights | 1 | 2 | 3 | 2 |
| Spotlights | 0 | 1 | 2 | 0 |
| Curtain folds (per side) | 3 | 4 | 6 | 4 |
| Dust motes | 0 | 10 | 28 | 20 |
| Performer details | off | on | on | off |
| Gears / gear teeth / segments | lower | medium | higher | lower |
| Adaptive shadows | off | off | on | off |

Gear tooth and segment detail is chosen when the view is built from the initial
quality tier; later tier changes still scale lights, spots, curtain folds,
motes, shadow flags and performer details live.

`TheatreView.update` culls the entire dynamic stage (performers, curtains,
gears, chandelier, motes and stage lights) beyond `THEATRE.cullDistance` (58 m)
unless the player is inside. Static facade and interior architecture are merged
into World's chunk meshes and keep the town's existing frustum culling. Foundry
seats/lanterns follow the interior system's warm/cull/unload distances
(26/58/74 m). Diagnostics are available from `theatreView.diagnostics()` and
`interiorSystem.diagnostics()`.

## Verification

```bash
cd server && node --test test/v170-theatre.test.js   # theatre focus
cd server && npm test                               # full suite
node scripts/validate-assets.mjs                    # manifest/GLB hashes
python3 scripts/check-theatre-weather-shaders.py    # optional Linux Mesa shader compile/link
```

`test/v170-theatre.test.js` covers feature gating and room filtering,
deterministic town/terrain preservation, five-cast/seat/cue/budget contracts,
the versioned adapter validation and mock labelling, synchronized show
start/pause/resume/stop/captions/expressions/cues/cast selection, real
`Player`/`Physics` walking through the door to every seat and the director
desk, sit/stand collider toggles, spawn recovery, lazy Foundry seat/lantern
loading and disposal, door styling, stage view performers/gears/curtains/cues/
culling/quality tiers, positional Sound Off-safe WebAudio ambience, and
coexistence with Grommet's Grooves, the trail and Asset Foundry.

## Not done / untested honestly

- No browser/Chromium GPU run or real-phone/desktop frame times were captured
  in this environment. Node tests exercise the real Three.js scene graph,
  `Physics`/`Player`, interior system, `AssetManager`/GLB loader and fake
  WebAudio graph, but a graphical Classic/Cinematic playtest, shader compile
  check and two-browser screenshot/smoke are still required before live
  promotion.
- Only the local mock ChatBridge adapter is shipped. Live ChatBridge and
  StageMind adapters, shared/multi-client director authority, live public
  sessions, casting against real approved character definitions and any
  recording/participation consent flow remain future work behind separate
  authorization and contract review.
- The mock show restarts from the beginning on cast changes and runs locally,
  not as a server-authoritative or synchronized multi-client performance.
- The theatre's current audio synth uses two noise voices and one organ
  oscillator, not per-performer voice playback or spatial convolution.
