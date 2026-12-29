# Whispering Creek Trail (v0.14.0, issue #73)

A quiet woodland escape from town, north of the east bridge. The path follows the
creek through the forest to a waterfall, plunge pool and overlook, with a small
timber footbridge making a creek-side walking loop. It is a scenic place, not a
puzzle and not a score.

## Turn it on

Add `FEATURES: { TRAIL: true }` to the site's `config.js`. No server change or
credential is needed. With `TRAIL` off nothing is built, no tree moves and the town
map stays its usual size.

## The walk

- Start at the trailhead sign just north of the east road, at the east end of the
  existing bridge. The town map has a **Whispering Creek Trail** pin; selecting it
  sets an ordinary waypoint with distance and bearing.
- Follow the east-bank path north. A spur meets the new footbridge over the creek;
  cross to the west bank, follow that path south to the old bridge, and cross back
  to return to the trailhead. The east path carries on to the overlook benches.
- The waterfall drops into the plunge pool from a rocky shelf about 3 m above the
  water. A short outlet stream runs from the pool back into the town's creek.
- The trailhead, footbridge, bends, overlook and two benches are reachable by
  keyboard and the existing touch stick/buttons. No new input is required.

## Ground and collision

- `TrailField` in `js/trail-core.js` owns one square of ground aligned to whole
  2.8 m town squares (`x 78.4..114.8`, `z -98.0..-53.2`). The town's own ground mesh
  leaves that square out; the trail draws the same triangles at 0.7 m spacing and
  the walker stands on the same heightfield.
- The outer edge of the square meets the town's 2.8 m ground line exactly. The
  stream leaves at the south edge into the existing creek.
- Everything is deterministic: pure arithmetic and a fixed seed. Every browser
  sees and collides with the same path, pool, stream, rocks, benches, signs,
  footbridge and extra trees.
- The footbridge has a sloped west ramp, a solid deck, piers and railings on both
  sides. The overlook is inside the existing world bound; the pool is shallow
  enough to wade, and boulders at the falls foot keep walkers off the cliff face.
- Existing town features are untouched: the old bridge, creek, rail loop, houses,
  stations, fountain, market, pitch and playground stay where they were. Only trees
  inside the trail corridor, pool/bridge/overlook clearings and falls pocket are
  cleared; the seeded tree sequence still takes the same random numbers.

## Look and sound

- **Classic and Cinematic** draw the same meshes and colliders. The ground joins the
  town's shared `matte` material so Cinematic can enrich it without changing shape.
- Pool ripples, outlet/upstream flow, the layered waterfall curtain, foam and
  animated GPU mist use one small set of shaders. Mist and water use near blending
  so Cinematic haze stays behind them.
- Instanced ferns sway in a vertex shader; extra pines/broadleaves and boulders are
  merged into the town's static chunk meshes. A few additive sun shafts are shown
  only in Cinematic at the high tier.
- The audio is synthesized: creek trickle, waterfall rush/rumble, leaf wind and
  occasional birdsong, all through the existing effects mixer (so Master, Effects
  and Sound Off work). Levels are positional via pure distance fades; nothing opens
  until the normal entry gesture has started audio.
- **Reduced motion** (the existing Reduced flashes/reduced-motion setting) slows the
  water to a calm drift and cuts fern sway. **Low** quality reduces mist, ferns and
  waterfall layers; touch devices use smaller budgets. The performance governor and
  visibility culling remain in charge; the wet effects stop drawing beyond 190 m.

## Budgets

| Detailed piece | Low | Medium | High | Touch cap |
| --- | --- | --- | --- | --- |
| Mist points | 18 | 36 | 64 | 0.65x |
| Instanced ferns | 90 | 160 | 225 | 0.65x |
| Waterfall layers | 1 | 2 | 3 | 3 |
| Sun shafts | off | off | Cinematic only | off |

Ground heightfield: 3,445 vertices / 6,656 triangles in one mesh. All path, rock,
sign, bench, bridge and pool forest geometry is merged into the town's existing
chunk meshes rather than adding per-object draw calls. Measurements from the Node
harness are recorded in `docs/evidence/v0.14.0/trail-geometry.txt`.

## Rollback

Remove `TRAIL` from `FEATURES` (or set it to `false`). The town rebuilds without the
trail, uses its original ground mesh and keeps its usual trees and map bounds.

## Not done / untested

- No real phone, tablet or desktop GPU frame-rate trace was possible in the
  offline work environment; no day/night screenshots were captured here. The
  automated suite covers geometry, physics walks, budgets and audio distance, not
  pixels or speakers.
- Fireflies at dusk, a hidden grotto path, seasonal colour variants, creek
  stepping stones, fishing and a campsite remain follow-on ideas from #73.
