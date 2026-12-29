# Ohm's Vortex Lab (v0.12.0, issue #71)

A glass chamber with a tornado in it, on its own platform beyond the north-west
corner of town. Walk up either ramp to the console and press E (or tap) to take the
levers.

**It is a toy.** The dials run from 0 to 10 and mean "more". They aren't speeds,
mixtures, temperatures or pressures, and nothing here models combustion. "Pretend
propane" sets how big a light show looks. The lab can't push anyone, damage anything
or change the town's weather.

## Turn it on

```js
FEATURES: { VORTEX_LAB: true }
```

Off means not built: no platform, no map pin, and every tree in town exactly where it
was. It needs no server, account or world service. Try it in the test town first.

## Controls

| Control | Does |
| --- | --- |
| Start / Stop | Winds the vortex up and down |
| Swirl, Lift, Turbulence, Particles, Mist | 0 to 10 each |
| Clockwise / Anticlockwise | Slows, stops and winds up the other way |
| Pretend propane, Ignite / Put it out | Turns it into a fire tornado. Ignite needs a running vortex and some propane |
| Mist colour | Five tints |
| Emergency stop | Back to rest at once, and locked for three seconds. Always in view, however far the desk is scrolled |
| Step away (Esc) | Gives up the levers |

The physical levers, gauges and warning light on the 3D console follow the real
settings, so people standing about can see what's going on.

## Sharing it

There's no server deciding, as with the town's football and races. Every browser
applies the rules in `js/vortex-core.js`.

- **One holder.** Holding lasts 12 seconds and renews every 4 while the desk is open.
  If two people reach together, the lower connection id gets it on every screen.
- **Stepping away** leaves it running for 90 seconds, then it winds down.
- **Dropping out** (closed tab, lost connection, removed from town) shuts it down.
- **Emergency stop** works for anyone at the console, whoever has the levers.
- Only settings are sent, at most about eight messages a second while dragging. The
  bits flying round differ slightly between screens.
- A message counts only if we saw its sender standing at the console, it speaks for
  the sender alone, it comes in turn, and every value is valid. Odd ones are dropped
  whole. Agents can't operate it.

As elsewhere in Rivet, a modified client can lie about its own position. The worst it
can do here is hold or stop the toy.

## Drawing it

The cloud and flame are one ray-marched volume clipped to the chamber, using a small
seeded 3D noise texture. The particles are placed by the graphics chip from the
shared settings. `vortexBudget()` caps both by quality: 14 to 42 steps and 1,500 to
14,000 particles on desktop, roughly half that on phones, whatever the levers say. It
isn't drawn from far away or underground.

**Reduced flashes** turns it slowly, stops the flicker, and
makes it catch over a few seconds instead of with a whoosh.

## Not in this slice

The follow-up notes on #71 ask for a second, separately switched stage: wind that
sways trees, tumbles props and carries Grommet off for a laugh. None of that is here.
It touches agent movement, so it should follow #65 (v0.11.0), which this branch already includes.

Not measured: a real phone or desktop graphics chip.

## Rollback

Remove `VORTEX_LAB` from `FEATURES`. Nothing is stored anywhere.
