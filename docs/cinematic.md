# Cinematic Rivet and the Graphics Lab (v0.10.0, issue #70)

Rivet has two renderers for one town.

- **Classic** is the renderer the town has always had. It is the default and this
  work doesn't change how it looks.
- **Cinematic** is optional. It draws the same geometry, people, weather and time
  of day with better light.

The switch is under **You → Renderer**, and only appears in a town whose
`config.js` sets `FEATURES: { CINEMATIC: true }`. The choice is saved in that
browser and never sent to anyone. Two people can stand side by side using
different renderers.

## Try it

Serve the repository and open `/lab/`:

```bash
python -m http.server 8000
# http://localhost:8000/lab/
```

The Graphics Lab needs no sign-in and has no networking, so it can't reach the
live town. Drag the divider to compare the two renderers from the same camera,
drag the picture to look around, and press **Benchmark** for numbers from your
own graphics chip. There are four fixed scenes: Daytime, Golden hour, Snowy night
and the Resonance Storm.

Scripts can ask for one repeatable frame:
`/lab/?still=1&shot=storm&view=cinematic&tier=high&t=31&warm=12&ratio=1`. Every value is
checked and capped (`ratio` 0.25 to 3 and never over 4,096 pixels a side or 3840 × 2160
in all, `warm` 1 to 60 frames, `t` 0 to 600 seconds); anything else means the default.

## What it draws

Each frame, on Three.js and WebGL 2:

1. The town, into a high-range buffer with depth. The town's own materials gain
   brick courses, paving joints, grain and grime in the shader. Windows gain frames
   and rooms. No textures or outside assets are used.
2. Ambient shade, haze with sun shafts read from the existing shadow map, and
   reflections, at half size and then smoothed.
3. Everything combined, with up to twelve streetlights actually lighting the
   street, then glow, exposure and the same film curve Classic uses.

Snow, rain, leaves and dust are particles whose positions live in a texture and
are moved by the graphics chip. Nothing is read back and nothing is sent. The
weather and the clock still come from the town; the individual flakes differ
between browsers.

## Budgets

| | Desktop low | medium | high | Phone low | medium | high |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Particles | 4,096 | 16,384 | 65,536 | 2,304 | 4,096 | 9,216 |
| Lamps lighting the scene | 6 | 8 | 12 | 4 | 6 | 8 |
| Sun shaft steps | 8 | 12 | 20 | off | 8 | 10 |
| Reflection steps | 12 | 20 | 28 | off | 10 | 14 |
| Ambient shade samples | off | 8 | 14 | off | off | 6 |
| Edge smoothing | off | 4x | 4x | off | off | 2x |

The Graphics quality setting picks the tier (Auto starts at medium). `LIMITS` in
`js/cinematic-core.js` caps every number, including 3840 × 2160 pixels.

**When it can't keep up:** the resolution governor acts first. If frames still take
over 42 ms for five seconds, Cinematic drops a tier. If the lowest tier is too slow
as well, it returns to Classic with a message. Hidden tabs and pauses don't count.
Touch, screen size and browser name are never reasons to refuse; only missing GPU
features are (WebGL 2, high-range buffers, vertex textures).

**If the graphics chip resets or a shader fails,** it returns to Classic, says so,
and you stay in town.

Every change Cinematic makes to the town's lights, fog, sky and glows is undone in a
`finally`, so a throw at any point in a frame, a resize or a tier change can't leak
into Classic. `server/test/v100-cinematic-recovery.test.js` fails each step in turn
and compares everything Classic draws with.

## Reduced flashes

The existing setting and the system's reduced-motion preference both apply. In the
Resonance Storm they replace every bolt and flash with one steady glow. With
flashes on, strikes are never closer than 0.36 s, so there are fewer than three a
second for any seed; a test checks 400 seeds.

## The Resonance Storm

Four pylons in the square, arcs that climb between them, rain, and a return to
normal after a minute. It is an original scene, picture only: no physics, no
damage, nobody targeted. It runs in the lab and isn't connected to the game.

## Measurements

`docs/evidence/v0.10.0/` has before-and-after pictures from the same camera, seed
and clock, and `benchmark.json`. Reproduce with:

```bash
NODE_PATH=/path/to/node_modules node scripts/lab-benchmark.mjs --out docs/evidence/v0.10.0
```

Those timings come from a **software renderer on two CPU cores**, so only the
ratio means anything. There, at 1280 × 720, Cinematic high took 2.8 to 3.3 times
as long as Classic, medium 2.2 to 2.7 times, and low about 1.5 times. Effect buffers were about 77 MB on high and 29 MB on low.

**Not measured yet:** any real desktop GPU, any real phone, heat or battery, and a
Raspberry Pi 4. The lab's Benchmark button is there for that.

**Not evaluated yet:** WebGPU, luma.gl or the Three.js WebGPU renderer. The effects
here all fit in WebGL 2, so there was no reason to take on a second graphics API
for this slice.

## Rollback

Remove `CINEMATIC` from `FEATURES`. The switch disappears and everyone is on
Classic, whatever they had saved. No server, store or credential is involved.
