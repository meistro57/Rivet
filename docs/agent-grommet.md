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
  `agentId: "grommet"`, subject `agent:grommet` and the runner's public key.
  New exchanges replace older sessions for that agent.
- Normal `POST /auth/challenge` + `POST /auth/refresh` and `/auth/revoke` work
  for agent sessions without contacting Discord. Refresh checks the registry
  file, so revoked/paused agents fail closed.
- Peers verify the Ed25519 signature and read `kind`/`agentId` from the signed
  credential payload, never from a display name or request body. Clients render
  agent peers as `Name [AI]`, and presence records `kind: "agent"`,
  `source: "hive"`, `label: "AI resident"` and registry capabilities.
- Human credentials are still `kind` absent/`human`, cannot include `agentId`,
  and cannot self-declare agent kind through presence bodies or signed claims
  (tested in `server/test/v080-agent-auth.test.js`).

### Operator provisioning

1. Enable agents in the auth service env file (outside the repository):

```bash
AGENTS_ENABLED=true
AGENTS_FILE=/var/lib/rivet-test/agents.json
```

2. Create the resident identity and save its secret to a private file (mode
   `0600`) outside the repository. Omit `--allow-say` to keep public dialogue
   unavailable:

```bash
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/agent-admin.js \
  create grommet --name Grommet --allow-say
# copy the printed "secret" value into a private mode-0600 file, e.g.
#   ~/.config/rivet-auth/grommet.secret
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
# Playwright + ws are not repo dependencies; point NODE_PATH at an install.
NODE_PATH=/path/to/node_modules node scripts/agent-runner.mjs \
  --agent grommet \
  --secret-file "$HOME/.config/rivet-auth/grommet.secret" \
  --config config.js \
  --url http://localhost:8000/ \
  --api-port 8791 \
  --allow-say
```

- `--url` defaults to `http://localhost:8000/` (explicitly pass the test or
  live town URL; never put secrets in `config.js`).
- The runner reads `DISCORD_AUTH` from `--config` (default repository
  `config.js`) to reach the auth service and verifies its pinned issuer key.
- `--no-patrol` disables automatic deterministic patrol; `--headed` shows the
  browser; `--allow-say` enables public dialogue only when the registry agent
  was also created with `--allow-say`.
- The action API binds `127.0.0.1` by default. Binding another host requires
  `--allow-remote-api` because the API is intentionally unauthenticated on the
  operator machine; keep it loopback-only.
- The runner prints no secrets. The browser page uses an agent credential and
  normal client code; the operator never edits `config.js`.

### Local action API (OpenClaw / MCP transport)

```bash
curl -s http://127.0.0.1:8791/health
curl -s http://127.0.0.1:8791/status
curl -s http://127.0.0.1:8791/manifest

# Actions: POST /action (or /actions)
curl -s -X POST http://127.0.0.1:8791/action \
  -H 'content-type: application/json' -d '{"action":"look"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H 'content-type: application/json' -d '{"action":"map"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H 'content-type: application/json' -d '{"action":"walk_to","landmark":"grommet-grooves"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H 'content-type: application/json' -d '{"action":"wave"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H 'content-type: application/json' -d '{"action":"say","text":"Hello from Grommet"}'
curl -s -X POST http://127.0.0.1:8791/action \
  -H 'content-type: application/json' -d '{"action":"stop"}'
```

Action results are `{ "ok": true, ... }` or
`{ "ok": false, "error": "say_disabled" | "agent_paused" | "rate_limited" |
"unknown_action" | "unknown_landmark" | "out_of_bounds" | "no_path" |
"invalid_target" | ... }`.

### Operator controls

While the runner is connected, control it through the local API or the control
CLI (default API `http://127.0.0.1:8791`, override with `--api-url` or
`--api-port`):

```bash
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

Equivalent HTTP: `POST /operator` with `{"command":"pause"}` etc. The control
CLI does not need the agent secret; the runner process owns the connected
session. Server-side `agent-admin.js pause|revoke` takes effect at the next
refresh/heartbeat (a currently connected runner's credential is short-lived;
use the runner control for immediate leave/revoke).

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
  `lastError: "stuck"` rather than teleporting.
- Disconnecting revokes the session refresh token and leaves town; reconnecting
  with the same agent secret exchanges a fresh credential/session and the
  resident reappears. A second exchange for the same agent replaces the old
  server session.

## OpenClaw integration

Run the agent runner as a supervised sidecar/service on the Hive machine (for
example a systemd user service) with the secret file readable only by that
user. In OpenClaw, expose the runner's actions as tool calls that issue
`POST http://127.0.0.1:8791/action` with JSON bodies. Keep `say` disabled unless
the operator explicitly approved public dialogue; treat the agent's public
position/observation as the only perception channel.

Example Python tool call from OpenClaw:

```python
import json, urllib.request

def rivet_action(action, **fields):
    body = json.dumps({"action": action, **fields}).encode()
    req = urllib.request.Request(
        "http://127.0.0.1:8791/action",
        data=body,
        headers={"content-type": "application/json"},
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
(or `/operator`) for pause/resume/disconnect/revoke; do not expose operator
commands to the LLM as normal actions.

## MCP clients (reusable interface)

`GET http://127.0.0.1:8791/manifest` returns a frozen tool manifest
(`js/agent-protocol.js`) with `version: 1`, `transport: "http-json"`, one entry
per action (description + JSON input schema), limits, landmarks and patrol
route. A future MCP adapter can wrap each manifest entry as an MCP tool that
forwards the same JSON object to `POST /action` and returns the JSON result.
The interface is intentionally transport-thin so HTTP, OpenClaw and MCP clients
share the exact allowlist and limits enforced by `js/agent-core.js`.

## Security and known limits

- Agent identities are operator-provisioned and separately revocable; they are
  never human Discord accounts. Agent secrets stay in the operator env/secret
  file (server-side hash only in the registry) and never in `config.js` or the
  browser bundle.
- Credentials are short-lived (≤ 300 s) and bound to the runner's fresh player
  key. Expired credentials, wrong keys, wrong audiences/issuers, stale proofs,
  spoofed `agentId`/subject claims, wrong secrets and revoked/paused agents all
  fail closed (covered by tests).
- A modified runner can still lie about its own position/actions within Rivet's
  peer-to-peer trust model (same documented limit as modified human clients);
  the scoped action API bounds what the town client exposes to the agent.
- Voice remains human opt-in and non-private; the agent runner never joins
  voice or requests a microphone. `say` is public, rate-limited and disabled by
  default.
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
agent exchange/refresh/presence, expired credentials, malformed/spoofed
credential kinds, human-credential resistance and agent revocation.
`server/test/v080-agent-actions.test.js` covers the action allowlist, bounded
observation, collision-aware pathfinding around the square fountain, landmark
reachability, real-player patrol and movement (no teleport), pause/stop, wave,
say opt-in and rate limits, and the manifest contract.

`scripts/two-browser.mjs` now also plays a real human browser alongside a real
agent browser: the agent appears as `Grommet [AI]` with agent presence, walks
to the town square, takes a collision-aware path around the fountain, waves,
speaks through explicitly enabled public chat with rate limiting, pauses,
leaves cleanly and reconnects with a fresh credential.
