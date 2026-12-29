# Audio controls and gain staging (issue #35)

Branch: `pocket-006/audio-controls` (based on v0.6.0 `origin/main`).

## Investigation summary

- `js/sound.js` created one `AudioContext` on the explicit Enter gesture and sent
  all synthesised effects through a single fixed `0.35` gain node. Individual
  envelopes ranged from `0.12` to `0.4`, so common sounds peaked around
  `0.042–0.14` and the five-note `all` cue peaked at `0.525` when overlapping.
  There was no limiter, no separate music/effects bus and no persistent master
  or effects controls.
- Grommet's Grooves already had a separate spatial graph: media element →
  `PannerNode` (HRTF, rolloff factor `0`, smooth distance gain 3 m → 30 m) →
  consent/volume gain. Its persisted `listenVolume` defaulted to `0.7`.
- Browser audio unlock was already gesture-gated (created on Enter); Grommet
  playback additionally requires explicit listening consent and never autoplays,
  including remote shared playback.

## Implemented mixer

`js/audio-mixer.js` now owns persistent settings and a shared WebAudio graph:

```text
effects -> effectsBus -> masterBus -> limiter -> destination
music   -> musicBus   -> masterBus -> limiter -> destination
```

- Defaults: `masterVolume: 1`, `musicVolume: 0.85`, `effectsVolume: 0.9`,
  `muted: false`. Volumes clamp to `0–1`.
- Gain staging: the default effects bus is `0.9` versus the old fixed `0.35`
  (`2.57×`, about **+8.2 dB** for the same envelopes). The default music path is
  `0.85` versus the old `0.7` (about **+1.7 dB** at full near-field distance).
  Master multiplies both buses.
- Headroom: effect source envelopes were normalised so the loudest overlapping
  cue (`all`: 5 × `0.18`) sums to `0.9`, below full scale at maximum controls;
  `rivet` sums to `0.78`. A `DynamicsCompressorNode` limiter (threshold `-3 dB`,
  knee `0`, ratio `20`, attack `3 ms`, release `250 ms`) catches stacked peaks
  and full-scale media. On browsers without a compressor, master is scaled by a
  `0.75` fallback headroom.
- Gain changes use 20 ms `setTargetAtTime` smoothing, avoiding clicks/sudden
  jumps. Mute zeroes master and pauses storefront media.
- Spatial storefront audio connects through the shared music bus while keeping
  its existing distance fade (`distanceGain` 3 m full → 30 m silent), consent
  gate, origin allowlist and single-stream behavior. If no shared mixer exists
  (unit/standalone contexts), it falls back to the context destination.
- `StorefrontMusic` keeps its `volume` setting for the kiosk/UI, but in the app
  delegates actual gain to the shared music bus (`externalVolume: true`) so the
  global Music slider and Grommet volume slider control the same persisted
  setting without double attenuation.

## Controls and persistence

- The You panel → Sound section has On/Off mute, clearly labeled **Master
  volume**, **Music volume** and **Effects volume** sliders with percentages,
  and a **Play test cue** button. The cue plays an effects chime through the
  effects bus and a soft two-note pad through the music bus at current volumes.
  It reports muted/unavailable/unlock failures safely.
- Persisted under the existing `rivet:<pathname>` save: `muted`,
  `masterVolume`, `musicVolume`, `effectsVolume` (plus legacy `listenVolume`
  mirrored to `musicVolume`). Existing saves with `listenVolume` migrate to
  `musicVolume`; with the default master `1`, the old `0.7` music level is
  preserved.
- Sound remains off until the explicit Enter gesture creates the AudioContext;
  Grommet speakers remain opt-in. Sound Off mutes effects, thunder and shop
  music. No autoplay, new media sources or live config changes were added.

## Inside/outside shop acoustics (v0.16.0, opt-in interiors)

When `FEATURES.INTERIORS` is on and a listener is inside Grommet's Grooves,
the same spatial stream stays at full consent/volume gain and its low-pass
opens to 12 kHz. Outside it keeps the existing 3 m → 30 m cosine distance fade
and passes through a 1.9 kHz low-pass "shopfront" filter. Consent, Sound Off,
the music bus, allowed media origins and no-autoplay rules are unchanged; no
new stream or catalog is fetched. The pure helpers live in
`js/spatial-audio.js` (`INTERIOR_ACOUSTICS`, `interiorAcousticLevel`) and
`StorefrontMusic.tick({ inside })` forwards the room state.

## Verification

- `cd server && node --test test/pocket006-audio-controls.test.js` — 7 passed:
  settings clamp/migration/persistence, gain staging defaults, mixer bus/limiter
  wiring and fallback, effects/preview/mute routing and unlock, spatial fade
  preservation/fallback, and external music-volume delegation.
- `cd server && node --test test/*.test.js` — 140 passed, 0 failed (baseline
  before this branch: 133 passed). One unrelated `mission02-net.test.js` timeout
  occurred during a loaded run and passed on immediate rerun and the full rerun.

## Measured versus untested

- Measured/asserted in Node with fake WebAudio: bus gain values, limiter
  parameters, preview/envelope peak sums, mute behavior, distance-fade math and
  settings round-trip. These are gain-staging measurements, not acoustic
  loudness/SPL measurements.
- Untested on physical devices: actual perceived loudness, speaker/headphone
  tone, OS/media volume interaction, iOS/Android gesture quirks, real Hive
  stream playback (live integration remains disabled/fixtures) and a browser
  rendering benchmark. Perform desktop and Pixel/touch listening smoke tests
  after review.
