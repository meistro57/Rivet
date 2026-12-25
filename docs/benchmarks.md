# Rivet rendering benchmark (v0.4.0)

This benchmark was established before the v0.4.0 renderer optimizations and
re-run on the same fixed scenes after them. It measures renderer geometry work
and culling without changing gameplay, networking, Discord authentication or
collision physics.

## How to reproduce

Serve the repository root with any static server (for example
`python -m http.server 8000`) and either open
`/bench/index.html?scene=square&peers=16` in a browser, or run the headless
runner with Chrome/Chromium installed:

```bash
node scripts/benchmark.mjs --suite core --samples 8 \
  --out bench/results/after-v0.4.0-core.json
node scripts/benchmark.mjs --suite devices --scene square --peers 16 --samples 4 \
  --out bench/results/after-v0.4.0-devices.json
node scripts/benchmark.mjs --suite single --scene edge --peers 16 --no-shadows \
  --samples 8 --out bench/results/after-v0.4.0-culling.json
```

The harness uses `bench/scenes.js` to hold everything reproducible:

- Fixed cameras: `square`, `street`, `edge` (east edge looking back) and
  `overview`.
- Peer counts: 1, 4 and 16 deterministic avatars, including name labels and
  mixed hats/gilded hard hats.
- Fixed December world (`month: 11`), noon lighting (`worldTime: 600`) and
  train position (`trainTime: 22`).
- 1280x720 render target, 3 warmup frames, `samples` measured frames.
- `renderer.info.render.calls` and `.triangles`, total `sceneTriangles`, derived
  culled triangles, scene object/mesh counts and frame timing.
- Benchmark device profiles: Low (pixel ratio 0.75, 512 shadow map), Medium
  (1.0, 1024 shadow map), High (2.0, 2048 shadow map).

Timing in the JSON was collected under headless Chrome with software SwiftShader
(`--use-angle=swiftshader`) in this environment. It is useful as a repeatable
relative check, **not** as a real-GPU FPS claim. No browser GPU was available for
FPS validation here.

## Core scene results (shadows on, ratio 1, 2048 shadow map)

Raw JSON: `bench/results/before-v0.3.1-core.json` and
`bench/results/after-v0.4.0-core.json`. Baseline was current `main` at v0.3.1
(`abd89c9`) with only the benchmark harness and fixed-month constructor option
added; optimized results are v0.4.0.

| Scene | Peers | Calls before | Calls after | Calls change | Triangles before | Triangles after | Triangles change |
| --- | ---: | ---: | ---: | --- | ---: | ---: | --- |
| square | 1 | 176 | 101 | -75 (-42.6%) | 240,910 | 178,838 | -62,072 (-25.8%) |
| square | 4 | 269 | 142 | -127 (-47.2%) | 248,964 | 186,892 | -62,072 (-24.9%) |
| square | 16 | 550 | 267 | -283 (-51.5%) | 272,736 | 210,664 | -62,072 (-22.8%) |
| street | 1 | 168 | 119 | -49 (-29.2%) | 242,050 | 186,408 | -55,642 (-23.0%) |
| street | 4 | 261 | 160 | -101 (-38.7%) | 250,104 | 194,462 | -55,642 (-22.2%) |
| street | 16 | 633 | 326 | -307 (-48.5%) | 281,512 | 225,870 | -55,642 (-19.8%) |
| edge | 1 | 248 | 163 | -85 (-34.3%) | 243,748 | 203,764 | -39,984 (-16.4%) |
| edge | 4 | 311 | 192 | -119 (-38.3%) | 249,074 | 209,090 | -39,984 (-16.1%) |
| edge | 16 | 578 | 314 | -264 (-45.7%) | 271,182 | 231,198 | -39,984 (-14.7%) |
| overview | 1 | 267 | 168 | -99 (-37.1%) | 245,504 | 199,680 | -45,824 (-18.7%) |
| overview | 4 | 360 | 209 | -151 (-41.9%) | 253,558 | 207,734 | -45,824 (-18.1%) |
| overview | 16 | 732 | 375 | -357 (-48.8%) | 284,966 | 239,142 | -45,824 (-16.1%) |

Scene object counts dropped from 639 to 413 at 16 peers (and from 294 to 197 at
1 peer) after avatar and train batching. `sceneTriangles` stayed identical
(173,580 at 16 peers), confirming the same visible town content is present.

## Frustum culling comparison (shadows off, same cameras, 16 peers)

Disabling shadows isolates main-camera frustum culling. Raw JSON:
`bench/results/before-v0.3.1-culling.json` and
`bench/results/after-v0.4.0-culling.json`.

| Scene | Calls before | Calls after | Rendered triangles before | Rendered triangles after | Culled triangles before | Culled triangles after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| square | 307 | 149 | 161,048 | 136,904 | 12,532 | 36,676 |
| edge | 485 | 252 | 172,818 | 165,786 | 762 | 7,794 |
| overview | 489 | 256 | 173,278 | 165,010 | 302 | 8,570 |

The 64 m static chunks add draw calls across the whole town but only the chunks
inside the camera frustum are submitted, so per-camera calls still fall after
the avatar/train/bulb batching and culled triangles rise on every tested camera.

## Device-style profiles (square, 16 peers, shadows on)

Raw JSON: `bench/results/before-v0.3.1-devices.json` and
`bench/results/after-v0.4.0-devices.json`.

| Profile | Pixel ratio cap | Shadow map | Calls before/after | Triangles before/after |
| --- | ---: | ---: | --- | --- |
| Low | 0.75 | 512 | 550 / 267 | 272,736 / 210,664 |
| Medium | 1.0 | 1024 | 550 / 267 | 272,736 / 210,664 |
| High | 2.0 | 2048 | 550 / 267 | 272,736 / 210,664 |

These benchmark profiles set representative renderer pixel ratios and shadow
map sizes to check resolution-independent geometry counts. In-game presets use
the bounded settings in `js/quality.js` (Low: 512 shadow map and lower pixel
ratio cap; Medium: 1024; High: full detail with 2048 on desktop). The preset
tests also cover touch/mobile caps. High preserves the full-resolution visual
appearance; the benchmark High profile uses pixel ratio 2 to exercise the
upper bound.

## Screenshot comparison

Fixed `square` scene, 16 peers, 1280x720, High settings:

- Before: `bench/results/before/square-16.png`
- After: `bench/results/after/square-16.png`

Visual comparison shows the same layout, materials, hats, train, tree and
lighting. A pixel diff had a mean absolute channel difference of under 0.2/255;
the only visible differences above 8/255 were 0.49% of pixels, matching the
random snow particle positions (snow is generated with `Math.random()` in both
builds). High-quality visual appearance is preserved.
