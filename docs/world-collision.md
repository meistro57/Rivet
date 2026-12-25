# World collision audit (issue #38)

Branch: `pocket-005/world-collision` (based on v0.6.0 `origin/main`).

## Observed defects and fixes

- Station back railings, elevated water-tower catwalk railings, bridge railings
  and house fence panels already registered collision boxes and were verified
  from walkable sides, diagonals, slow frames and openings.
- Stair handrails on both station stairs and all four water-tower stair flights
  were visual-only (`#bar`) and allowed residents to walk through the sides and
  fall. Each stair now registers two sloped `Physics.ramp` rail barriers (one
  per side) using the existing grid-based collision system: 16 extra primitives
  total, no per-frame mesh intersection.
- The Experimental Test Plot perimeter fence was visual-only. It now registers
  perimeter bounds with a south entry gate aligned to the plot sign/entrance;
  gate posts/rails are visually split so the hatch and plot floor stay reachable.
- Solid attraction stands and the Test Plot stand base were visual-only; their
  base boxes now register collision bounds.

## Intentionally preserved openings/non-solid objects

- Station roof-jump railing gaps, stair ends, water-tower catwalk arrival side
  and stair gate, and both bridge ends remain open.
- Moving trains remain dynamic/boardable through the existing player/train
  code; no static collider was added to train cars.
- Railway track/ties, braces, signs, awnings, bench backrests/legs and the low
  hidden hatch frame remain non-blocking decorative or walkable geometry.
- Jumping height and player radius/corner-sliding behavior are unchanged.

## Verification

- `cd server && node --test test/pocket005-world-collision.test.js` — 9 passed:
  station transformed railings/openings, diagonal/low-frame/jump behavior,
  station stair climb/handrails, elevated water-tower stair handrails, catwalk
  rails/openings, bridge rails/ends, plot fence/gate/hatch path, solid stands,
  and stopped-train boarding.
- `cd server && node --test test/*.test.js` — 133 passed, 0 failed.

## Not tested in this environment

- Physical desktop/touch browser smoke and on-device mobile performance in
  Termux; no browser benchmark run. Additions reuse existing `Physics` grid
  boxes/ramps and merged geometry batching, with only 25 extra collision
  primitives (16 stair-rail ramps, 5 fence bounds, 4 stand bases).
