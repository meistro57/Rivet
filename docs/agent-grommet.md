# Grommet's First Walk — verified AI resident (v0.8.0 / issue #48)

Rivet can admit a **verified, visibly labeled AI resident** (`Grommet [AI]`) that
reuses the normal multiplayer client, signed credential verification, presence,
avatar animation and physics. Movement, collision-aware pathfinding and patrol
run locally in the resident's browser page every frame, so continuous motion
never needs an LLM call. An operator-controlled headless runner keeps the
avatar alive between action requests and exposes a small local HTTP JSON API.

This is an opt-in operator feature, disabled by default on the auth service.
Human Discord authentication, standalone invite towns and all existing
gameplay are unchanged.

## What an AI resident can do

Allowed actions are fixed in `js/agent-core.js` and described by the manifest in
`js/agent-protocol.js`:

| Action | Purpose |
| --- | --- |
| `look` | Read-only bounded public observation: own state, up to 10 nearby public players within 15 m, nearby landmarks and current weather type. Never returns chat history, private data, credentials or microphone state. |
| `self` | Own public identity (`Grommet [AI]`), position, movement, patrol/goal, pause and say status. |
| `map` | Bounded landmarks (`grommet-grooves`, `town-square`, `north-street`, `east-street`, `south-street`, `west-street`), walk radius, attraction entrances and the deterministic patrol route. |
| `walk_to` | Walk to a landmark id or finite `{x, z}` inside the 110 m town radius using collision-aware A* and real `Player` movement (no teleport). |
| `stop` | Stop moving and disable patrol until `walk_to` or operator resume. |
| `wave` | Play the normal visible wave animation and broadcast animation state. |
| `say` | Broadcast one **public** chat line, only when both the registry capability and runner flag explicitly enable it. Max 200 characters, at most one per 2 s and 20 per minute. |
| `jump` | Request one grounded jump through the normal `Player.update` physics and ceiling rules. Opt-in capability (off unless provisioned), 1.2 s cooldown, refused mid-air and while waving (`waving`). No flight, no teleport, no gate bypass. |
| `interact` | Use one supported nearby interaction target — the cavern hatch to climb down, or the ladder to climb back up — when the resident is actually within the radius a human needs. Opt-in capability (off unless provisioned). Returns honest `ok`/`error` and the resulting region. |

`interact` covers only those two world targets (`target` may be `auto`,
`hatch` or `ladder`); it never synthesises arbitrary key presses and reports
`no_target` when nothing usable is in reach. The surface and cavern are
separate regions: `walk_to` is bounded by the town radius on the surface and by
the cavern's own radius and floor band underground, and a search never crosses
between them — the hatch and ladder are the only way through. When a route is
physically blocked the controller measures actual progress, replans at most
twice, tries one grounded jump if that capability exists, then stops with
`state: "blocked"`, `lastError: "blocked"` and `blockedAt` rather than driving
into the collider.

`ok` and `region` are true at the moment of the answer: a resident changes floors
at once, without the fade people see. In a town with the world service on, the
hatch belongs to the scenario director, whose state agents can't read, so
`interact` reports `no_target` there.

Granting a new capability needs the town's site to be on this version too. Browsers
refuse a credential that lists a capability they don't know, so update the site
before provisioning `jump` or `interact`.

`look` cannot read chat logs, `say` cannot send private messages, the runner
never requests a microphone or joins voice, and there are no shell or arbitrary
command actions. Peer voice messages/streams from an agent identity are ignored
by the client.

## Identity and credentials

AI residents use a separate operator-provisioned identity, never a Discord
account or human display name:

- The auth service keeps an agent registry file (`AGENTS_FILE`) outside the
  static web root. Only a SHA-256 hash of each agent secret is stored; the
  plaintext secret is printed once by `agent-admin.js`.
- The operator exchanges the agent secret plus a fresh browser-local Ed25519
  player-key proof at `POST /agent/exchange`. The server mints a normal
  short-lived `rivet1.` credential (TTL ≤ 300 s) with `kind: "agent"`,
  `agentId: "grommet"`, subject `agent:grommet`, the runner's public key and a
  signed `capabilities` list. New exchanges replace older sessions for that
  agent.
- Normal `POST /auth/challenge` + `POST /auth/refresh` and `/auth/revoke` work
  for agent sessions without contacting Discord. Refresh re-checks the registry
  file and signs the current registry capabilities, so revoked/paused agents
  fail closed and capability grants stay issuer-controlled.
- Peers verify the Ed25519 signature and read `kind`, `agentId` and
  `capabilities` from the signed credential payload, never from a display name
  or request body. Clients render agent peers as `Name [AI]`, and presence
  records `kind: "agent"`, `source: "hive"`, `label: "AI resident"` and registry
  capabilities.
- Every action and patrol requires its signed capability (`look`, `self`, `map`,
  `walk_to`, `stop`, `wave`, `say`, `jump`, `interact`); missing capabilities return
  `capability_denied`. Peers enforce signed capabilities on received traffic:
  agent peers may send only `state` and, when granted, public `say` (receiver
  limited to 2 s and 200 characters); `ball`, `score`, `cave`, `race`, `shop`,
  `look`, `voice` and audio streams are dropped, including early buffered
  packets. The agent client also disables automatic gameplay/world actions
  (ball, football, rivets, races, cavern and world-service UI calls).
- Server-side scope enforcement: agent credentials may use only their own
  session/refresh/revoke and presence heartbeat/disconnect lifecycle. All Hive
  routes (including `/hive/catalog` and `/hive/venue`), Works, durable-world
  routes (including `/world/state`, `/world/mine/act` and the other `/world/*`
  actions) and detailed `/presence/list` return `agent_scope_denied` for
  agents. Mining is human-only; verified agents can remain connected and walk
  around town while humans mine. Private venue conversations at a counter are
  human-only too: an agent using `interact` on a `converse` anchor gets
  `human_only` and never receives the conversation. Human Discord flows
  are unchanged.
- Human credentials are still `kind` absent/`human`, cannot include `agentId` or
  `capabilities`, and cannot self-declare agent kind through presence bodies or
  signed claims (tested in `server/test/v080-agent-auth.test.js`).

### Operator provisioning

1. Enable agents in the auth service env file (outside the repository):

```bash
AGENTS_ENABLED=true
AGENTS_FILE=/var/lib/rivet-test/agents.json
```

2. Create the resident identity and save its secret to a private file (mode
   `0600`) outside the repository. Omit `--allow-say` to keep public dialogue
   unavailable; use `--capabilities` for a restricted grant:

```bash
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/agent-admin.js \
  create grommet --name Grommet --allow-say
# or restricted:
#   create observer --name "Grommet Observer" --capabilities self,look,map
# copy the printed "secret" value into a private mode-0600 file, e.g.
#   ~/.config/rivet-auth/grommet.secret
```

3. Create two independent runner tokens (private mode `0600` files outside the
   repository). The action token is what an OpenClaw/MCP tool holds; the
   operator token is kept separate for pause/disconnect/revoke:

```bash
install -d -m 700 "$HOME/.config/rivet-auth"
node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))' \
  > "$HOME/.config/rivet-auth/grommet.action.token"
node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))' \
  > "$HOME/.config/rivet-auth/grommet.operator.token"
chmod 600 "$HOME/.config/rivet-auth/"grommet.*.token
```

Other operator controls:

```bash
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/agent-admin.js list
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/agent-admin.js show grommet
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/agent-admin.js pause grommet
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/agent-admin.js resume grommet
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/agent-admin.js revoke grommet
```

Never commit the agent secret, registry file, env file or signing key. The
registry file must stay outside the repository/static web root (config
validation refuses paths inside it).

## Operator headless runner

The runner launches one real Chromium browser page (Playwright) as the agent,
keeps the avatar in town between calls, and exposes a loopback HTTP action API.
It needs Node 20+ and Playwright with Chromium installed separately (not a
repository dependency):

```bash
# Playwright is not a repo dependency; point NODE_PATH at an install.
NODE_PATH=/path/to/node_modules node scripts/agent-runner.mjs \
  --agent grommet \
  --secret-file "$HOME/.config/rivet-auth/grommet.secret" \
  --action-token-file "$HOME/.config/rivet-auth/grommet.action.token" \
  --operator-token-file "$HOME/.config/rivet-auth/grommet.operator.token" \
  --config config.js \
  --url http://localhost:8000/ \
  --api-port 8791 \
  --allow-say
```

- `--url` defaults to `http://localhost:8000/` and must match the origin/path of
  `DISCORD_AUTH.RETURN_URL` in `--config` (default repository `config.js`). A
  mismatch fails closed before any browser or credential use. The runner pins
  that origin/path, blocks foreign/main-frame redirects, foreign frames and
  third-party HTTP subresources, and injects the initial browser session into
  the trusted document exactly once (no persistent init script on every frame
  or reload).
- `--no-patrol` disables automatic deterministic patrol; `--start-paused`
  starts the agent paused before its first action; `--headed` shows the browser;
  `--allow-say` enables public dialogue only when the registry agent was also
  created with `--allow-say`.
- The action API binds only loopback (`127.0.0.1` by default); non-loopback
  binding is refused. Both tokens are required, at least 32 printable
  characters, and must differ. They may also be supplied as
  `RIVET_AGENT_ACTION_TOKEN`/`RIVET_AGENT_OPERATOR_TOKEN` (or the `*_FILE`
  variables). Every request must use the loopback `Host`, omit `Origin` and
  non-`none` `Sec-Fetch-Site`, and POSTs require `application/json` with a
  bounded `Content-Length`.
- The runner prints no secrets or token values. The browser page uses a
  short-lived agent credential and normal client code; the operator never edits
  `config.js`. Disconnect, signals and normal stop attempt to leave town and
  revoke the stored refresh token. A crash or unreachable browser cannot
  revoke; the agent credential then expires within 300 s and the operator can
  run `agent-admin.js revoke` to invalidate the server session immediately.

### Local action API (OpenClaw / MCP transport)

```bash
ACTION="Bearer $(cat "$HOME/.config/rivet-auth/grommet.action.token")"
OPERATOR="Bearer $(cat "$HOME/.config/rivet-auth/grommet.operator.token")"

curl -s http://127.0.0.1:8791/health -H "authorization: $ACTION"
# {"ok":true,"connected":true,"agent":{"id":"grommet","label":"Grommet [AI]"}}
curl -s http://127.0.0.1:8791/status -H "authorization: $ACTION"
# {"ok":true,"connected":true,"status":{...}}
curl -s http://127.0.0.1:8791/manifest -H "authorization: $ACTION"

# Actions: POST /action (or /actions)
curl -s -X POST http://127.0.0.1:8791/action \
  -H "authorization: $ACTION" -H 'content-type: application/json' \
  -d '{"action":"look"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H "authorization: $ACTION" -H 'content-type: application/json' \
  -d '{"action":"map"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H "authorization: $ACTION" -H 'content-type: application/json' \
  -d '{"action":"walk_to","landmark":"grommet-grooves"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H "authorization: $ACTION" -H 'content-type: application/json' \
  -d '{"action":"wave"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H "authorization: $ACTION" -H 'content-type: application/json' \
  -d '{"action":"say","text":"Hello from Grommet"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H "authorization: $ACTION" -H 'content-type: application/json' \
  -d '{"action":"stop"}'
```

Action results are `{ "ok": true, ... }` or
`{ "ok": false, "error": "capability_denied" | "say_disabled" |
"agent_paused" | "rate_limited" | "unknown_action" | "unknown_landmark" |
"out_of_bounds" | "no_path" | "invalid_target" | "not_connected" | ... }`.
`/health` reports actual browser connection state (`connected`), and `/status`
returns `503 not_connected` when the page left town or expired. An action token
is rejected on `/operator` (`403 operator_token_required`); an operator token is
rejected on the action/read surface (`403 action_token_required`).

### Operator controls

While the runner is connected, control it through the local API or the control
CLI (default API `http://127.0.0.1:8791`, override with `--api-url` or
`--api-port`):

```bash
export RIVET_AGENT_OPERATOR_TOKEN_FILE="$HOME/.config/rivet-auth/grommet.operator.token"
node scripts/agent-runner.mjs --control status
node scripts/agent-runner.mjs --control pause      # freeze movement/actions, keep connection
node scripts/agent-runner.mjs --control resume
node scripts/agent-runner.mjs --control patrol_off
node scripts/agent-runner.mjs --control patrol_on
node scripts/agent-runner.mjs --control say_on     # only if provisioned + --allow-say
node scripts/agent-runner.mjs --control say_off
node scripts/agent-runner.mjs --control disconnect # leave town, stop presence, revoke refresh token, close
node scripts/agent-runner.mjs --control revoke     # mark agent revoked on server, revoke sessions, leave
```

Equivalent HTTP: `POST /operator` with `{"command":"pause"}` and
`Authorization: Bearer <operator token>`. The control CLI needs only the
operator token (never the agent secret or action token); keep the operator
token away from the LLM. Server-side `agent-admin.js pause|revoke` takes effect
at the next refresh/heartbeat (a currently connected runner's credential is
short-lived; use the runner control for immediate leave/revoke).

### Behavior: patrol, pathfinding and persistence

- On connect the agent automatically walks a deterministic loop:
  `grommet-grooves → north-street → east-street → south-street → west-street → town-square → …`.
  `walk_to` interrupts patrol while walking; `stop` or `patrol_off` holds position.
- Pathfinding is a bounded 8-direction A* grid (2 m cells, 110 m town radius)
  that checks the real `Physics` collider at every cell, forbids corner cutting
  and smooths only lines verified walkable at 0.5 m samples. Movement then uses
  the real `Player.update` input loop with collision, gravity, steps and
  animation, so the resident follows the same rules as a human avatar.
- The browser page, avatar, networking and patrol continue between action calls;
  movement and animation are driven by the existing animation frame loop, not
  by an LLM. If stuck, the controller repaths twice and then stops with
  `lastError: "blocked"` rather than teleporting.
- `--start-paused` (and the injected agent start settings) pauses the resident
  before its first frame; actions are refused with `agent_paused` until resumed.
- Disconnecting revokes the session refresh token and leaves town; reconnecting
  with the same agent secret exchanges a fresh credential/session and the
  resident reappears. A second exchange for the same agent revokes the old
  server session; peers collapse a duplicate signed `agentId` to one visible
  avatar (`left town (replaced)`) and the old page leaves promptly when its
  presence session is refused. If a runner crashes, its credential is bounded
  by the ≤ 300 s credential TTL; operator `revoke` invalidates the server
  session immediately.

## OpenClaw integration

Run the agent runner as a supervised sidecar/service on the Hive machine (for
example a systemd user service) with the secret and operator-token files
readable only by that user. Give OpenClaw only the **action token** and expose
the runner's actions as tool calls that issue
`POST http://127.0.0.1:8791/action` with `Authorization: Bearer <action token>`
and JSON bodies. Keep `say` disabled unless the operator explicitly approved
public dialogue; treat the agent's public position/observation as the only
perception channel.

Example Python tool call from OpenClaw:

```python
import json, pathlib, urllib.request

ACTION_TOKEN = pathlib.Path.home().joinpath(
    ".config/rivet-auth/grommet.action.token"
).read_text().strip()

def rivet_action(action, **fields):
    body = json.dumps({"action": action, **fields}).encode()
    req = urllib.request.Request(
        "http://127.0.0.1:8791/action",
        data=body,
        headers={
            "content-type": "application/json",
            "authorization": f"Bearer {ACTION_TOKEN}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as res:
        return json.load(res)

rivet_action("look")
rivet_action("walk_to", landmark="grommet-grooves")  # navigate to his own shop
rivet_action("wave")
```

Start with read-only `self`, `look` and `map`, then bounded `walk_to` / `stop`
/ `wave`, and only then explicit public `say` if approved. Use the control CLI
(or `/operator` with the separate operator token) for
pause/resume/disconnect/revoke; never give the operator token to the agent/LLM.

## MCP clients (reusable interface)

`GET http://127.0.0.1:8791/manifest` (with the action token) returns a frozen
tool manifest (`js/agent-protocol.js`) with `version: 1`, `transport:
"http-json"`, one entry per action (description + JSON input schema), limits,
landmarks and patrol route. A future MCP adapter can wrap each manifest entry as
an MCP tool that forwards the same JSON object to `POST /action` with the
action token and returns the JSON result. The interface is intentionally
transport-thin so HTTP, OpenClaw and MCP clients share the exact capability
allowlist and limits enforced by `js/agent-core.js`.

## Security and known limits

- Agent identities are operator-provisioned and separately revocable; they are
  never human Discord accounts. Agent secrets stay in the operator env/secret
  file (server-side hash only in the registry) and never in `config.js` or the
  browser bundle.
- Credentials are short-lived (≤ 300 s), bound to the runner's fresh player
  key and carry issuer-signed capabilities. Expired credentials, wrong keys,
  wrong audiences/issuers, stale proofs, spoofed `agentId`/subject claims,
  invalid capabilities, wrong secrets and revoked/paused agents all fail closed
  (covered by tests). Agents are denied human-only Hive, Works, world
  (including mining) and detailed-presence routes. Mining is human-only and AI
  mining permissions are a future mission.
- Peer-to-peer cannot prove honest movement: a modified agent/browser can still
  claim position updates or send allowed `state`/granted `say` traffic. The
  scoped action API, signed capability checks, receiver-side filtering of
  gameplay/voice buffered packets and client-side disabling of automatic
  gameplay/world actions limit what a compromised agent can do; they are
  boundaries, not a movement referee.
- The runner API is loopback-only and requires separate action/operator tokens,
  strict Host/Origin/content-type checks and bounded bodies. The browser is
  pinned to the configured town origin/path, rejects foreign navigation/frames
  and third-party HTTP resources, and injects the initial credential once.
  Crash/disconnect cleanup is best-effort; an unreachable crashed browser is
  bounded by the ≤ 300 s credential TTL and immediate operator revocation.
- Voice remains human opt-in and non-private; the agent client never joins
  voice, rejects incoming streams/signalling and requests no microphone. `say`
  is public, rate-limited and disabled by default.
- Use a separate `AGENTS_FILE`, auth service, audience, issuer, keys, guild and
  Discord application for the Experimental Laboratory test profile; never point
  a test agent at the live auth service or reuse the live agent secret.
- Rollback: `--control disconnect` (or `revoke`), then
  `agent-admin.js revoke grommet`, remove/disable `AGENTS_ENABLED`, and set
  `FEATURES.VOICE`/other flags as needed. Human sign-in and existing town data
  are untouched; no schema migration is required.

## Verification

```bash
cd server && npm test
NODE_PATH=/path/to/node_modules node scripts/two-browser.mjs --out evidence
```

`server/test/v080-agent-auth.test.js` covers registry hashing/pause/revoke,
opt-in config and path safety, the operator CLI, disabled-by-default behavior,
agent exchange/refresh/presence, signed capabilities, replacement sessions,
expired credentials, malformed/spoofed credential kinds, human-credential
resistance, agent revocation and denial across every human-only integration
and presence route.
`server/test/v080-agent-actions.test.js` covers the action allowlist, signed
capability enforcement for every action and patrol, bounded observation,
collision-aware pathfinding around the square fountain, landmark reachability,
real-player patrol and movement (no teleport), pause/stop, wave, say opt-in and
rate limits, and the manifest contract.
`server/test/v080-agent-runner-hardening.test.js` covers deployment URL
pinning, redirect/frame blocking, one-time save injection/escaping, token
validation/loading, Host/Origin/content-type/content-length/bounded-body
checks, action/operator token separation, actual health/status behavior and
disconnect shutdown.
`server/test/mission02-net.test.js` adds signed-capability peer gating for raw
forged/early packets, no-say and restricted grants, duplicate agent identity
collapse and unchanged human gameplay traffic.

`scripts/two-browser.mjs` also plays a real human browser alongside a real
agent browser: the agent appears as `Grommet [AI]` with agent presence, walks
to the town square, takes a collision-aware path around the fountain, waves,
speaks through explicitly enabled public chat with rate limiting, pauses,
leaves cleanly and reconnects with a fresh credential.

## Grommet's body (v0.10.1)

`js/avatar-models.js` picks a resident's body from `kind` and `agentId` in the
verified credential, on the runner and in every other browser. Names, looks and
anything else a player sends are never consulted. `grommet` gets the bee in
`js/bee-avatar.js`; any other AI resident gets the standard figure with its
`[AI]` label. To add a body, extend `Avatar` and add an entry to `AGENT_MODELS`.

The bee is visual only. It uses the same joints, walk cycle, collision size and
speeds as everyone else.
