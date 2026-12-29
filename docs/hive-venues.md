# The Spatial Hive — venue-scoped conversations (v0.18.0 proposed, issue #67)

The Spatial Hive turns a venue into a useful, permission-scoped interface. The
first slice is **Grommet's Grooves**: walk up to Grommet's listening counter,
press **E** / tap, and open a private conversation with the registered
**Grommet [AI]** identity. The framework is reusable for later venues.

This build ships the complete vertical slice: venue registry, interaction
anchor, responsive panel, client session state machine, world indicator,
server-side versioned adapter, deterministic mock provider, explicit optional
operator-configured ChatBridge adapter, and automated tests. The feature is off
by default. The live `config.js` is untouched.

## Turn it on

Client (test deployment only; the live `config.js` stays unchanged):

```js
FEATURES: {
  INTERIORS: true,
  HIVE_VENUES: true,
}
```

`HIVE_VENUES` also requires `INTERIORS` because the counter anchor lives in the
walkable shop. With either flag off, nothing is added: no anchor, no map Place,
no indicator, no panel, no request.

Server (private env file outside the repository, off by default):

```bash
HIVE_VENUES_ENABLED=true
HIVE_VENUE_PROVIDER=mock
# optional real adapter, explicit approval only:
# HIVE_VENUE_PROVIDER=chatbridge
# HIVE_VENUE_CHAT_URL=https://approved-chatbridge.example/venue
# HIVE_VENUE_API_TOKEN=
# HIVE_VENUE_CHAT_APPROVED=true
# HIVE_VENUE_CHAT_PERMISSIONS=conversation
HIVE_VENUE_TIMEOUT_MS=5000
HIVE_VENUE_MAX_REPLY_BYTES=16384
HIVE_VENUE_MAX_PROVIDER_CONCURRENCY=4
HIVE_VENUE_SESSION_TTL_SECONDS=900
HIVE_VENUE_MAX_MESSAGES=40
HIVE_VENUE_RATE_PER_MINUTE=20
HIVE_VENUE_MAX_SESSIONS=3
```

A real Discord resident session is required on both client and service. In
standalone invite mode the panel explains that private Hive conversations need
Discord residence; there is no local bypass.

## 1. Venue registry (`js/hive-venues-core.js`)

`HIVE_VENUES` is a frozen registry shared by browser and server. Each entry
registers:

| Field | Meaning |
| --- | --- |
| `id`, `name`, `feature`, `kind` | Stable venue identity and feature gate |
| `roomId`, `counter`, `anchor` | Which walkable room owns it, local interaction point/radius, anchor `kind: "converse"`, `operation: "converse"`, label/prompt |
| `service` | Registered service identity and **permitted operations** (`converse`, `catalog_preview`) |
| `agent` | Registered agent identity: `id: "grommet"`, `kind: "agent"`, `displayName: "Grommet [AI]"`, role, verified label |
| `connection` | Copy for the mock and live adapter connection states |

The current registry has one venue, `grommet-grooves`, whose agent is
`Grommet [AI]` (Record shop proprietor / sound steward), service is the
Hive music library, and permitted operations are `converse` and
`catalog_preview`. `converse` is implemented here; `catalog_preview` remains a
declared, unexposed future operation until an approved adapter is reviewed.

A future venue adds one frozen registry entry, one anchor in its room (`roomId`)
and its own server adapter review. No new gameplay network channel or private
chat authority is added.

## 2. Conversation experience (`js/hive-venue-panel.js`, `js/hive-venue-session.js`)

- Approach the listening counter inside Grommet's Grooves and press **E** /
  tap the prompt **"talk to Grommet at the counter"**.
- The accessible modal panel (`kiosk-modal`) shows:
  - the red **AI RESIDENT** badge, **Grommet [AI]**, role and verified venue
    identity label;
  - connection status (`Ready`, `Connecting`, `Connected`, `Reconnecting`,
    `Offline`, `Error`, `Disconnected`, `Expired`, `Ended`, `Cancelled`);
  - provider line. With the mock it explicitly reads "Deterministic mock
    provider (development) · no live AI, network provider or paid calls";
  - a visible privacy notice: private venue session only, never posted to town
    chat, stored in this browser, broadcast to residents or shared with another
    venue; no tools, shell or private memory;
  - bounded in-session history (last 24 messages, up to 40 user messages per
    session), optimistic pending draft, typing line and readable errors;
  - **Start**, **Stop**, **Cancel**, **Retry**, **Reconnect**, Send and a
    message box (max 400 characters). Desktop and mobile layouts are CSS
    responsive; touch buttons are at least 44 px high and the input uses a 16 px
    font to avoid mobile zoom.
- History is held in memory only in the panel/session; it is never written to
  `localStorage`, `save`, town chat (`line`/`net.broadcast`) or peers.
- **Start** creates a new private server session and greeting.
- **Stop** ends the session; **Cancel** aborts an in-flight request (or
  cancels the conversation) and clears the draft.
- **Retry** resends the exact pending `requestId`/`seq` after a network or
  provider failure; the server treats it idempotently. If the session expired,
  Retry starts a new session.
- **Reconnect** resumes the same server session and history after going
  offline; if the response was already committed, the duplicate draft is
  dropped and the history catches up.
- Leaving the venue, leaving town or closing the panel aborts any in-flight
  request, sends a best-effort `end` and clears the indicator. A pagehide also
  closes safely; the server expires the session on its own if the request
  cannot complete.

## 3. Server-side adapter (`server/src/hive-venues.js`)

Endpoint: `POST /hive/venue`, contract **`rivet-hive-venue/1`**, human
credentials only (agent credentials return `agent_scope_denied` through the
shared integration proof check).

### Proof and request body

Every call requires a fresh resident proof within 120 s, bound to the exact
action, venue, session and canonical payload digest:

```text
rivet-auth-v1|hive-venue|<audience>|<credentialId>|<issuedAt>|<action>|<venueId>|<sessionId>|<payloadDigest>
```

`payloadDigest` is the base64url SHA-256 of the sorted-key JSON payload
(`server/src/world-format.js` `worldDigest`, mirrored in `js/discord-auth.js`
`worldPayloadDigest`). The body is:

```json
{
  "contract": "rivet-hive-venue/1",
  "credential": "rivet1...",
  "issuedAt": 1800000000000,
  "signature": "...",
  "action": "start | message | resume | cancel | end",
  "venueId": "grommet-grooves",
  "sessionId": "",
  "payload": {}
}
```

Action payloads:

| Action | Payload | Effect |
| --- | --- | --- |
| `start` | `{ "operation"?: "converse", "requestId"?: "<16–64 url chars>" }` | Creates a private opaque session, stores a greeting, returns the contract snapshot; replay-safe |
| `message` | `{ "requestId": "<16–64 url chars>", "seq": 1, "text": "..." }` | Reserves request id/sequence, deduplicates concurrent requests, checks ownership/order/rate/message cap, gets one reply, revalidates authorization and appends |
| `resume` | `{}` | Returns current bounded history for an active owned session (reconnect) |
| `cancel` | `{}` | Aborts any upstream request and marks the session `cancelled` |
| `end` | `{}` | Aborts any upstream request and marks the session `ended` |

The response snapshot contains `contract`, `venue`, `session`
(`id`, `venueId`, `status`, `createdAt`, `expiresAt`, `lastSeq`,
`remainingMessages`), `agent` (from the venue registry, always ending in
`" [AI]"`), `provider` (`id`, `label`, `live`, `mock`), `connection`
(`status`, `label`), `messages` (bounded history, each `{id, role, text, at,
mock}`), `reply` (the new agent message or `null`) and `limits`. The browser
validates this shape with `normalizeHiveVenueResponse` before rendering; bad
contracts, non-`[AI]` agents, invalid sessions/messages or over-long values are
rejected.

### Deterministic mock provider (default)

- Fully local, deterministic and original: keyword-aware fixed lines plus a
  stable hash of the message text; no fetch, no network, no clock/random
  variance.
- Clearly labelled in the response (`provider.id: "mock"`, `mock: true`,
  `live: false`) and in every mock message/panel.
- Greeting is fixed; input is sanitized (control characters removed, whitespace
  collapsed, 1–400 characters) and never evaluated, echoed or used as a
  template.

### Optional real ChatBridge / Hive integration

No live private-chat ChatBridge endpoint exists in this repository, and none is
invented here. Existing verified contracts that a future approved adapter can
build on are:

- the read-only Hive catalogue contract `GET HIVE_CATALOG_URL` with the
  `rivet-auth-v1|hive-catalog|...` proof (see `docs/grommets-grooves.md`); a
  future `catalog_preview` operation could read it server-side only after
  separate review;
- the versioned `rivet-theatre-adapter/1` public-event boundary for ChatBridge
  stage work (see `docs/theatre.md`); it is **public performance** data, not a
  private conversation endpoint.

For a future approved private adapter, an operator must explicitly approve it
with `HIVE_VENUE_PROVIDER=chatbridge`, an HTTPS `HIVE_VENUE_CHAT_URL`
(loopback HTTP is accepted for local tests only), `HIVE_VENUE_CHAT_APPROVED=true`
and conversation-only `HIVE_VENUE_CHAT_PERMISSIONS=conversation`. Fail-closed
startup rejects an unknown provider, `chatbridge` without a URL, a
non-loopback HTTP URL, missing explicit approval, or any permission other than
exactly `conversation`. With `chatbridge` selected, the agent registry
(`AGENTS_ENABLED`/`AGENTS_FILE`) must be configured and Grommet must be present,
unpaused and unrevoked.

The server makes **one** POST per explicit user message (never on `start`, no
automatic or background calls) to the operator URL:

```json
{
  "contract": "rivet-hive-venue/1",
  "venue": { "id": "grommet-grooves", "name": "Grommet's Grooves" },
  "agent": { "id": "grommet", "displayName": "Grommet [AI]" },
  "permissions": ["conversation"],
  "sessionId": "<opaque session>",
  "sequence": 1,
  "message": "bounded user text",
  "messages": [{ "role": "agent|user", "text": "bounded history" }],
  "now": 1800000000000
}
```

Headers: `content-type: application/json`, `accept: application/json`,
`user-agent: rivet-town-hive`, and optional `Authorization: Bearer
<HIVE_VENUE_API_TOKEN>`. **No** credential, player key, resident id/name,
refresh token, browser data or service secret is sent. Requests use
`redirect: "error"`; upstream redirects are rejected and never followed.
Response bodies are read through a byte bound (`HIVE_VENUE_MAX_REPLY_BYTES`,
default 16 KiB; declared oversized `content-length` is rejected before reading)
and upstream calls share a global concurrency cap
(`HIVE_VENUE_MAX_PROVIDER_CONCURRENCY`, default 4; extra work gets
`503 provider_busy` with `retry-after`). The expected response is JSON with one
bounded text field: `{ "reply": "..." }`, `{ "reply": { "text": "..." } }`,
`{ "message": { "text": "..." } }` or `{ "text": "..." }`. Any tool, command,
memory or extra field is ignored and never returned to the browser. Upstream
errors, timeouts, redirects, non-JSON, empty or over-600-character replies fail
with safe `502 provider_unavailable`; the message is rolled back so Retry can
resend the same `requestId`/`seq`.

### Hardening guarantees

- **Request reservation and concurrent dedupe:** `requestId` and `seq` are
  reserved synchronously before awaiting the provider. Concurrent duplicates
  with the same `requestId`/`seq`/text await one provider call and receive the
  same response; a competing request id on a reserved sequence gets
  `409 invalid_sequence`; a different sequence while a request is in flight
  gets `409 request_in_flight`.
- **Abort and late-reply discard:** `cancel`, `end`, session eviction/expiry
  cleanup and timeout abort the upstream `AbortController`. Replies that arrive
  late or ignore abort are discarded and never committed.
- **Revalidate before commit:** after awaiting the provider the service checks
  the session still exists, is active and unexpired; re-checks the agent
  registry (paused/revoked) and the resident's active credential proof before
  appending messages or caching a response.
- **Replay-safe creation:** identical signed `start` requests within the proof
  window return the same session; a client-supplied `start` `requestId` also
  deduplicates across a fresh proof (for retrying a lost creation response).
- **Explicit real-provider approval:** `chatbridge` requires
  `HIVE_VENUE_CHAT_APPROVED=true` and exactly
  `HIVE_VENUE_CHAT_PERMISSIONS=conversation`.

### Agent registry checks

When `AGENTS_ENABLED` is on, the venue checks the registered Grommet identity on
start, message and resume: missing → `503 agent_not_provisioned`, paused →
`503 agent_paused`, revoked → `403 agent_revoked`. With the mock provider and
the agent registry off, the mock still works for development while clearly
labelled as a mock; the verified identity label comes from the server-side venue
registry, not from a request field.

## 4. Security and privacy

- **Authenticate and authorize every interaction:** fresh Ed25519 resident
  proof for every call plus active-current-session check; agent credentials are
  denied on the route and `converse` is human-only in the client.
- **Isolate resident sessions:** sessions are keyed by random opaque ids and
  bound to the signed `residentId` + venue. Another resident gets
  `404 session_not_found` for resume/message/cancel/end and never sees the
  other session's history. A credential revoked via sign-out fails with
  `401 invalid_session`. Up to 3 active sessions per resident (oldest is ended
  when a new one starts).
- **No town-chat broadcast:** conversations never call `line`, `net.broadcast`
  or any peer action; tests assert no broadcast/say action exists in the client
  controller and the server only returns data to the authenticated caller.
- **Bounded requests/limits:** message 400 chars, reply 600 chars, history 24
  messages, 40 user messages/session, 20 messages/minute/resident (configurable),
  body size capped by `MAX_BODY_BYTES`, 15-minute session expiry (configurable),
  per-route IP rate limit.
- **Replay/impersonation/injection:** 120 s proof window, signed action/venue/
  session/payload digest, strictly increasing `seq`, reserved in-flight
  `requestId`/`seq` with concurrent deduplication, cached idempotent
  `requestId` (different content → `409 invalid_replay`), replay-safe session
  creation, control-character cleanup, plain text only, no HTML/`innerHTML` in
  the panel, fixed mock replies that never echo input, bounded provider
  response validation, ignored provider tool fields.
- **Provider hardening:** explicit approval and conversation-only permission
  check for the real provider; `redirect: "error"`; byte-bounded response body;
  global provider concurrency cap; abort on cancel/end/expiry cleanup/timeout;
  late replies discarded; authorization, agent state and session status
  revalidated after every provider await before committing.
- **No arbitrary tools, shell or memory:** no tool execution, no shell, no
  microphone, no recording, no file access, no private memory or town chat
  access, no credentials to the browser.

## 5. World and Places integration

- The anchor (`converse`, local `3.25, -2.45`, radius 1.15) is appended only to
  the active interior room when both `INTERIORS` and `HIVE_VENUES` are on, so
  the base room and existing browse/listen anchors are unchanged.
- `HiveVenueView` draws a warm floor ring and floating chat marker at the
  counter: teal when idle, amber pulsing while a conversation is open,
  billboarded to the camera, distance-culled (32 m), reduced-motion calm, no
  extra lights, 8 small meshes; phones use fewer segments/low quality.
- If the verified Grommet resident peer is in/near the shop, greeting plays his
  wave emote and replies play his cheer emote with the talking mark for a
  couple of seconds. Leaving clears the mark. The indicator is cosmetic and
  never authoritative.
- An optional map/Places attraction **Grommet's counter** (`grommet-counter`,
  feature `HIVE_VENUES`, kind `converse`) appears in the map pins and Places
  list when enabled, with its entrance at the counter; selecting it sets a
  non-teleporting waypoint to a point reachable only by walking through the
  shop door. It is not added to the Discord `/rivet goto` allowlist.
- AI residents can still walk to the listening counter and browse/listen, but
  the converse anchor returns `human_only`: private conversations are
  human-only and agents never receive them.

## Verification and evidence

```bash
cd server && npm test
node scripts/validate-assets.mjs
```

`server/test/v180-hive-venues.test.js` covers: registry/feature gating, anchor
and Places integration, real `Player` walk to the counter, panel identity/
mock/privacy/control DOM, client session start/message/order/stop/cancel/abort/
offline/retry/reconnect/expiry, world view reaction/culling/quality/disposal,
response validation, contract parity, server disabled-by-default and proof/
tamper/wrong-key/wrong-action rejection, deterministic mock (zero fetch),
idempotent replay and sequence checks, message sanitization/injection,
cross-resident isolation, credential revocation, session expiry, rate and
message/session caps, agent missing/paused/revoked gating, optional ChatBridge
request shape/no-secret/no-tool behavior + failure rollback/retry, fail-closed
config, browser-signed `fetchHiveVenue` success/wrong-key/stale/abort, plus
hardening regressions: concurrent request dedupe and sequence reservation,
upstream abort on cancel/end/expiry cleanup, late-reply discard, post-await
agent/resident/session revalidation, credential revocation during a pending
reply, replay-safe session creation (proof and client request id), rejected
upstream redirects, byte-bounded response bodies (streamed and declared
`content-length`), global provider concurrency caps and explicit real-provider
approval/conversation-only permission checks.

Measured in Node (`docs/evidence/v0.18.0/hive-venues.txt`): 25 new tests; full
suite total recorded there. Indicator: 8 meshes, 0 lights, 32 m cull.

### Actual limitations (honest)

- No Playwright/Chromium or real-device browser run was available here: no
  desktop/phone screenshots, touch-device frame timing or two-browser visual
  smoke were captured. The panel DOM test and responsive CSS exist, but a
  real-device playtest is still required before live promotion.
- The live town does not enable `HIVE_VENUES` or `HIVE_VENUES_ENABLED`; the
  conversation is disabled by default and the live `config.js` is unchanged.
- No approved live private ChatBridge/Hive chat endpoint exists in this
  repository. Only the deterministic mock is shipped as working; the optional
  `chatbridge` adapter contract is implemented and tested against a local HTTP
  mock, but has not been connected to any real provider or paid service.
- The public ChatBridge stage contract (`rivet-theatre-adapter/1`) and the
  read-only Hive catalogue (`HIVE_CATALOG_URL`) are not wired into private
  venue chat; doing so needs a separate contract/permission review.
- Session state is in memory on the auth service: a service restart clears
  active private conversations (clients see `session_not_found` and can start
  a new one). Nothing is written to disk.
- `HiveVenueView` and Grommet's emote reaction are visual only and derive from
  the local session snapshot; another client still sees Grommet's ordinary
  position/emote traffic, not the private conversation.
- The optional `grommet-counter` map pin is a Places/waypoint destination only;
  Discord `/rivet goto` destinations are intentionally unchanged.
- Other Hive venues (Library & Archive, Ohm's Workshop, Kepler's Observatory,
  Lewis's publishing house, Rivet Works, 963's arcade) are not implemented in
  this slice; only Grommet's counter is registered.

## Rollback

Remove `HIVE_VENUES` from the test `config.js` `FEATURES` (or set it `false`)
and set `HIVE_VENUES_ENABLED=false` on the test service. No anchor, Place,
indicator, panel or route data is used; the rest of town, interiors, theatre,
voice, agents and multiplayer are unchanged. No live config, Discord, DNS or
deployment change is needed.
