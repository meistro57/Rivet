# Grommet's Grooves — Hive library storefront (Mission 04 / issue #23)

Grommet's Grooves is a storefront-face kiosk in Rivet. Since v0.9.1 it has a
furnished interior you can see through clear glass; with the opt-in `INTERIORS`
feature (v0.16.0, issue #57) the front door opens and the shop is walkable. See
[docs/interiors.md](interiors.md) for the reusable room system, collision,
door sync, lazy Foundry furniture, seating and safe reconnect behavior. Its
speakers are fixed at the shop front in the world; opted-in residents hear the
same authorized track from that position with smooth distance fade outside, or
full/open sound inside the shop. Metadata is shared between verified peers,
never audio bytes.

## Current status: clearly marked inactive by default

No authorized Hive catalog endpoint, media origin or credential was supplied
for this implementation, so the live integration is **disabled by default** and
nothing was invented:

- `config.js` is unchanged. Without `HIVE_LIBRARY.ENABLED: true`, the kiosk
  shows **"Hive library integration is inactive. Showing silent development
  fixtures — no live music is streaming."**
- The fixture catalog contains three clearly labelled silent fixtures
  (`fixture-silent-*`) with no audio files. They exercise browse/search/sort,
  play/pause/seek/stop, queue, spatial gain and shared metadata sync without
  pretending to be live music.
- The server returns `503 library_disabled` for `/hive/catalog` until enabled.

**Blocker:** owner/Grommet must confirm the canonical read-only catalog
interface, permitted media origin(s), any scoped access mechanism and legal
playback permissions. Until then, live Hive playback remains inactive.

## External configuration

Server env (see `server/.env.example`; keep outside the repo/web root):

| Variable | Purpose |
| --- | --- |
| `HIVE_LIBRARY_ENABLED` | `false` by default. Set `true` only with `HIVE_CATALOG_URL`. |
| `HIVE_CATALOG_URL` | The authorized Hive read-only catalog adapter URL (HTTPS; localhost HTTP allowed for tests). |
| `HIVE_MEDIA_ORIGINS` | Comma-separated exact origins allowed to serve `streamUrl` media. Any other origin is stripped/marked unplayable. |
| `HIVE_API_TOKEN` | Optional server-only bearer token for the catalog adapter. Never exposed to browsers, logs or `config.js`. |
| `HIVE_TIMEOUT_MS` | Upstream fetch timeout (default 5000 ms). |
| `HIVE_CACHE_TTL_SECONDS` | Brief metadata cache; default 60 s. Refresh button forces a fetch without a Rivet deployment. |

Static client `config.js` (when approved; not added to live config):

```js
HIVE_LIBRARY: {
  ENABLED: true,
  MEDIA_ORIGINS: ["https://approved-media.example"], // exact origins, no paths
  NEAR_METRES: 3,
  FAR_METRES: 30,
  UNLOAD_METRES: 38,
  VOLUME: 0.7,
},
```

## Catalog adapter contract

`GET HIVE_CATALOG_URL` with `Accept: application/json` and optional
`Authorization: Bearer <HIVE_API_TOKEN>` must return JSON containing a
`releases` array (also accepted: `items`, `tracks`, `results`, or a bare array).
The server normalizes and sanitizes every field:

```json
{
  "releases": [
    {
      "id": "stable-id",
      "title": "Release title",
      "artist": "Artist",
      "description": "Optional text",
      "artworkUrl": "https://approved-artwork.example/cover.jpg",
      "durationSeconds": 180,
      "tags": ["ambient", "new"],
      "releasedAt": "2026-01-03T00:00:00.000Z",
      "streamUrl": "https://approved-media.example/stream/stable-id"
    }
  ]
}
```

- `id` must match `[A-Za-z0-9._:-]{1,128}` and be stable; duplicates are
  dropped.
- `streamUrl` is accepted only when its origin is in `HIVE_MEDIA_ORIGINS`, uses
  HTTPS (localhost HTTP only for tests), has no embedded credentials, and is
  and marked `playable: true`; otherwise `streamUrl` is `null` and the track is
  not playable.
- `artworkUrl` must be HTTPS without credentials.
- The server does not proxy arbitrary URLs, fetch third-party protected media,
  scrape pages, copy media into the repo, or generate music.
- The client never receives `HIVE_API_TOKEN` and re-validates permitted origins.

### Authenticated endpoint

`POST /hive/catalog` requires a current resident credential and fresh proof of
possession (active current session, same rules as presence):

```text
rivet-auth-v1|hive-catalog|<audience>|<credentialId>|<issuedAt>
```

Body fields: `credential`, `issuedAt`, `signature`, optional `query`, `page`,
`pageSize` (max 50), `sort` (`newest` or `title`), `force`. Requests are rate
limited and CORS-restricted to configured town origins. Rotated/revoked
sessions cannot read the catalog (`invalid_session`).

Client-side brief caching (15 s) plus server caching (default 60 s) lets the
refresh button pick up new releases without redeploying Rivet.

## Enterable shop (v0.16.0, opt-in)

Set `FEATURES: { INTERIORS: true }` in a test site's `config.js` (live remains
unchanged) to replace the old solid shop box with a hollow shell. Walk through
the automatic front door (or press E/tap to hold it open); browse the record
bins and listening counter through the existing kiosk controls, sit in the new
Asset Foundry chairs, and walk back out. Interior hours are shown as public
information; the door does not lock by clock. See
[docs/interiors.md](interiors.md).

## Private venue conversation (v0.18.0, opt-in issue #67)

With `FEATURES: { INTERIORS: true, HIVE_VENUES: true }` and a test service
`HIVE_VENUES_ENABLED=true`, the listening counter gains a **talk to Grommet at
the counter** interaction anchor (`grommet-counter`). It opens a responsive
private conversation panel with the verified `Grommet [AI]` identity, adapter
connection status, in-session history and Start/Stop/Cancel/Retry/Reconnect
controls. The shop also gets a warm world counter indicator and a
`Grommet's counter` map/Places waypoint. The default provider is a
deterministic local mock; no endpoint is invented and nothing is posted to town
chat, saved in the browser or broadcast to peers. See
[docs/hive-venues.md](hive-venues.md) for the `rivet-hive-venue/1` contract,
limits, operator ChatBridge configuration, privacy rules and rollback.

## Spatial playback and shared shop state

- Speakers and kiosk stand are rendered deterministically at the storefront
  face in `js/world.js`; the audio source position is fixed in world coordinates
  (`-20.6, 4.05, -38.28` for Grommet's Grooves).
- `js/spatial-audio.js` uses a single media stream per listener into a WebAudio
  `PannerNode` (HRTF direction) and gain node. Panner distance attenuation is
  disabled (`rolloffFactor: 0`) so the smooth gain curve owns loudness: full at
  **3 m**, cosine fade, silent by **30 m** (configurable), gain changes smoothed
  with `setTargetAtTime`, volume clamped 0–1.
- Audio requires an explicit user gesture and opt-in hearing consent (default
  off). Nothing autoplays, including a shared track that was already playing
  when you arrive; the mini-player says "Join audio to listen" until you opt in.
- Global Sound Off (You panel), per-listener volume, and hearing consent are
  respected; leaving range beyond the unload radius (38 m) or signing out unloads
  the stream and cleans up nodes. Walking back reloads the shared state at the
  synced position.
- **Shared mode** (default) exchanges metadata only through the existing
  authenticated, gated peer mesh action `shop`:
  `{shopId, rev, trackId, playing, positionMs, updatedBy}`. No stream URLs or
  audio bytes are sent over peers; every client resolves the track locally from
  the authorized library.
- Play/pause/stop/seek commands have a 1.2 s per-client cooldown; inbound
  messages are validated, limited to 4/second per peer, rejected if unknown/
  malformed, resolved by revision with deterministic peer tie-break, and
  periodically re-synced by the last editor. Join-in-progress uses the current
  position snapshot. Personal mode stops sharing/accepting shared controls
  while keeping the same spatial storefront playback.
- Track IDs are validated by pattern; arbitrary URLs cannot enter audio playback.
  If a track is not in the locally loaded catalog it is not played.

## Owner setup and test checklist

1. Confirm the authorized Hive endpoint and media permissions with Grommet.
2. Put `HIVE_*` values in the test service env (not the repo) and enable
   `HIVE_LIBRARY` in the **test** `config.js` only after approval.
3. Run `cd server && npm test` (covers catalog normalization, cache refresh,
   empty/offline/disabled, media-origin rejection, proof/session checks and
   spatial/shared playback).
4. Browser playtest with two residents: open Grommet's Grooves, opt in, play a
   track; walk toward/away from the speakers (check 3 m full → ~30 m silence);
   verify pause/next/seek/volume/mute; have a second resident join in progress
   and confirm metadata sync without duplicate/out-of-phase streams; test
   personal mode, sign-out cleanup, offline catalog error and retry.
5. Leave the integration disabled and use silent fixtures if any external
   requirement is still unconfirmed.

## The building

`js/record-shop.js` builds the shop from code, in its own local coordinates.
`World#recordShop()` places it and passes in the shared geometry helpers.

- **Collision is unchanged.** The shop keeps the same solid box as before, so
  roof jumps, races and AI pathfinding are not affected.
- **The town layout is unchanged.** The shop stocks its shelves from its own
  seed and still uses up the numbers the old front drew from the town's.
- **Glass** is one mesh with a small shader: nearly clear face on, more sky at
  an angle. It never writes depth. `World.dry` keeps snow out of the rooms.
- **Shop lights** are emissive vertex colours, not extra light sources.
- **Art** on the sleeves is made-up shapes. No real covers are used.
