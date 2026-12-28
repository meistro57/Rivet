# Rivet Discord bot and live presence (Mission 03)

This document covers the Discord application gateway, guild-scoped slash
commands, authenticated live resident presence, and the resident-presence
interface reserved for future AI/MCP residents (epic #14). It builds on the
authentication service and credential contract in
[`discord-auth.md`](discord-auth.md).

> **Status:** agent presence is **opt-in and disabled by default**
> (`AGENTS_ENABLED=false`). When an operator enables the agent registry and
> provisions a separately revoked identity, the v0.8.0 verified-resident
> gateway accepts `kind: "agent"` credentials with explicit `source` and
> capability lists; see [`agent-grommet.md`](agent-grommet.md). Human browser
> credentials and existing `/rivet` commands are unchanged.

## Architecture and least privilege

The bot is part of the zero-dependency Node service in `server/` so commands can
check the same guild/role configuration and read live presence without sharing
tokens over another network link.

- **Transport:** Discord sends signed HTTP interactions to
  `POST /discord/interactions`. There is **no gateway WebSocket**, no gateway
  intents, no message-content intent, and no Server Members intent.
- **Endpoint verification:** every request must carry a valid
  `X-Signature-Ed25519` signature over `X-Signature-Timestamp + raw body` using
  `DISCORD_PUBLIC_KEY`. Invalid signatures and timestamps older/newer than five
  minutes are rejected with `401 invalid_signature`.
- **Guild scope:** commands are registered only in `DISCORD_GUILD_ID` (never
  globally). Every command checks `interaction.guild_id === DISCORD_GUILD_ID`,
  that the interaction includes a guild member, that roles are well-formed
  numeric ids, and that the member has `DISCORD_ROLE_ID` (the **Rivet** role).
- **Least privilege:** the bot does not need Administrator. Command replies use
  only interaction responses and are always ephemeral (`flags: 64`) with
  `allowed_mentions: { parse: [] }`; the bot never DMs members or mentions
  everyone.
- **No credential bypass:** `/rivet enter` only replies with the configured
  public `TOWN_URL`. Users still complete normal Discord OAuth and role checks.
  No reusable invite, room password, refresh token, or resident credential is
  ever sent by the bot.
- **Optional role management:** disabled by default. When explicitly enabled,
  the only mutation is adding `DISCORD_ROLE_ID` to a guild member in
  `DISCORD_GUILD_ID`. It requires a bot token with Manage Roles and the bot's
  role must sit above the Rivet role in Discord's role hierarchy.

## Discord developer setup

Keep all tokens and IDs in the operator's private env file outside the
repository/static web root (for example `~/.config/rivet-auth/auth.env`, mode
`0600`). Never commit them.

1. In the Discord Developer Portal, use the same application/client as the
   OAuth auth service (or create the application first and reuse its client id
   and secret for the auth service).
2. Under **Bot**, add a bot user and copy the token into `DISCORD_BOT_TOKEN`.
   Under **General Information**, copy the **Public Key** into
   `DISCORD_PUBLIC_KEY` (64 hex characters). `DISCORD_APPLICATION_ID` defaults to
   `DISCORD_CLIENT_ID`; set it only if they differ.
3. Under **OAuth2**, keep the auth-service redirect URL (`DISCORD_REDIRECT_URI`)
   and existing scopes (`identify guilds.members.read`). No `bot` gateway
   permission is required for slash commands; only add the bot with the
   `applications.commands` scope to the guild, plus Manage Roles if you opt
   into role management.
4. Under **General Information → Interactions Endpoint URL**, set
   `https://<your-auth-host>/discord/interactions` (must be HTTPS). Discord sends
   a PING to verify the endpoint once `DISCORD_PUBLIC_KEY` and the service are
   deployed.
5. Enable Developer Mode in your Discord server, then copy the guild id into
   `DISCORD_GUILD_ID` and the numeric **Rivet** role id into `DISCORD_ROLE_ID`.
6. For `/rivet invite`, authorize staff separately from the Rivet role:
   - `DISCORD_STAFF_ROLE_ID`: a numeric role id (for example a Moderator role), and/or
   - `DISCORD_STAFF_USER_IDS`: comma-separated numeric user ids for initial/bootstrap staff.
7. Configure the town link used by the bot. `TOWN_URL` must exactly match one
   entry in `ALLOWED_RETURN_URLS`; if omitted it defaults to the first allowed
   return URL.
8. Leave `DISCORD_ROLE_MANAGEMENT_ENABLED=false` unless you intentionally want
   the staff-only role-grant flow. Enabling it requires `DISCORD_BOT_TOKEN` and
   only ever grants the configured Rivet role.

### Registering the slash commands

Command registration uses Discord's guild bulk-overwrite endpoint
(`PUT /applications/{applicationId}/guilds/{guildId}/commands`). It is
idempotent: rerunning the command replaces the guild command list instead of
creating duplicates, and bot restarts do not need re-registration.

From `server/`, with your private env file:

```bash
node --env-file="$HOME/.config/rivet-auth/auth.env" scripts/register-commands.js
```

(The package script is also available as `npm run register-commands` when the
same `DISCORD_*` variables are already exported in the environment.)

The script uses `loadConfig` (same validation as the service) and requires
`DISCORD_BOT_TOKEN`. It registers the single guild command `/rivet` with the
subcommands `enter`, `who`, `profile`, `invite`, `map`, and `goto`. It never
registers global commands and never prints the bot token.

## Slash commands

All commands require the invoking member to be in the configured guild and to
hold the configured Rivet role. All replies are ephemeral.

| Command | Behavior |
| --- | --- |
| `/rivet enter` | Replies with the configured public `TOWN_URL` and explains that sign-in happens through normal Discord OAuth and role checks. Never hands out credentials. |
| `/rivet who` | Lists unique verified residents currently connected to town, using live presence. Multiple tabs/devices for one resident show once with a tab count. If nobody is present it truthfully says so; if presence is unavailable it says so instead of inventing residents. |
| `/rivet profile` | Shows the caller's verified display name, Rivet-role status, and whether they currently have active browser presence (tab/session count). Never exposes raw Discord ids. |
| `/rivet invite` | Staff-only (`DISCORD_STAFF_ROLE_ID` or `DISCORD_STAFF_USER_IDS` in addition to the Rivet role). Without a target it shares `TOWN_URL` and explains the role requirement. With a `member` option it grants the configured Rivet role **only if** `DISCORD_ROLE_MANAGEMENT_ENABLED=true`; otherwise it explains that a Discord admin must assign the role. It never bypasses role checks, never issues invites, and never sends a DM. |
| `/rivet map` | Lists allowlisted in-town destination deep links (`TOWN_URL#poi=<id>`): Grommet's Grooves and Rivet Works. Links only select a map waypoint after normal sign-in and role checks; they never teleport or bypass admission. |
| `/rivet goto destination` | Returns one allowlisted destination deep link for the chosen `destination` choice. Arbitrary URLs/ids are refused. Requires the same guild/Rivet-role checks as every other command. |

## Authenticated live resident presence

Presence represents **active verified browser sessions**, not every Discord
member and not every user who has ever logged in. The browser sends a signed
heartbeat while in town; the server records presence under the credential's
opaque `sub` resident id, never a raw Discord user id.

Browser flow (`js/main.js` + `js/presence.js` + `js/discord-auth.js`):

1. Each tab generates a random per-tab `presenceId` (not an identity).
2. While in town, the tab sends a heartbeat immediately and every 15 seconds to
   `POST /presence/heartbeat` with `{ credential, presenceId, issuedAt, signature }`.
   The Ed25519 signature uses the credential-bound browser player key over
   `rivet-auth-v1|presence|<audience>|<credentialId>|<presenceId>|<issuedAt>`.
   The client keeps `issuedAt` strictly increasing even if the browser clock
   repeats or moves backwards.
3. The Resident panel shows this tab's own server-presence health:
   `connecting`, `confirmed`, `retrying` with a safe error category, or
   `expired`. Transient failures retry with bounded backoff (2 s up to 15 s,
   single-flight). Visibility changes, `online`, focus after an error, and
   successful credential renewal wake an immediate heartbeat. The People panel
   separately labels direct credential-verified peer connections and is not a
   global presence registry; peer reports never register presence.
4. On sign out, leaving town, or page hide, the tab tries a signed
   `POST /presence/disconnect` over
   `rivet-auth-v1|presence-disconnect|<audience>|<credentialId>|<presenceId>|<issuedAt>`
   (browser `keepalive` when available, with the proof timestamp ordered after
   any in-flight heartbeat). Stale records are also removed by TTL if the tab,
   network, or bot/service stops abruptly.
5. The server verifies the credential (pinned issuer keys, issuer, audience,
   expiry, ≤300 s lifetime), fresh proof-of-possession window (±120 s), and
   strictly increasing `issuedAt` per `presenceId` to reject replays. Heartbeats
   and detailed list reads also require the credential to be the active current
   session credential: rotated-out or revoked credentials get
   `401 invalid_session` and cannot re-register presence. Disconnect remains a
   cleanup operation with an unexpired credential. Presence expiry is capped by
   both `PRESENCE_TTL_SECONDS` (default 45 s) and the credential expiry.
   Disconnects record a bounded tombstone (last accepted `issuedAt`), so
   replayed heartbeats after disconnect or expiry are rejected, and a disconnect
   proof older than the active connection's last heartbeat is rejected as stale
   instead of removing presence.
6. Multiple tabs/devices for one resident are stored as separate connections
   under one resident record. `/rivet who` (using the service's internal
   registry) and authenticated `POST /presence/list` list one entry per resident
   with a connection count, so tabs do not create duplicate residents.
7. The v0.4.0 live discrepancy (two peers in the People panel, one resident in
   `/rivet who`) was reproduced as a refresh-session bug: credential renewal
   replaced the in-memory `discordSession` with a session object missing the
   browser's player key material, so subsequent heartbeats signed with an
   undefined key and failed silently until presence TTL expired. v0.4.1 keeps
   the key material attached to refreshed sessions, surfaces presence health,
   and recovers on renewal. Separately, outdated cached clients that never send
   heartbeats remain peer-visible but are intentionally not registered as
   server presence, and background-throttled tabs recover when they become
   visible or reconnect.

Public read-only status: `GET /presence` returns only
`{ ok, count, ttlSeconds }`. A healthy empty service returns `count: 0`. It
never exposes resident names, opaque ids, individual connection counts,
timestamps, credentials, tokens, room passwords, Discord ids, or session links.
Detailed resident presence is restricted to the Discord bot's internal reads
and authenticated, currently authorized clients via `POST /presence/list` with
`{ credential, issuedAt, signature }` signed over
`rivet-auth-v1|presence-list|<audience>|<credentialId>|<issuedAt>`. The list
endpoint requires the credential to belong to the active, current auth session
(expired, revoked, rotated-out or unauthenticated credentials get no detail).

Bot/service restarts clear in-memory presence; stale entries do not survive
restart, and the next browser heartbeat repopulates live presence. If the
service restarts, browsers refresh their credential normally through the
existing auth flow.

## Interface for The Choir and future MCP agents (epic #14)

The presence registry (`server/src/presence.js`) already stores the fields
needed for coexisting human and authorized AI residents:

```ts
{
  id: string,              // opaque resident id (human credential sub, or future agent id)
  displayName: string,
  kind: "human" | "agent",
  source: "browser" | "choir" | "mcp",  // future agent sources
  label: string | null,    // e.g. "AI resident"
  capabilities: string[],  // bounded per-agent capability grants
  connections: number,
  lastSeenAt: string,
  expiresAt: string,
}
```

Design rules reserved for the future agent gateway:

- Human presence only comes from a verified browser credential and always uses
  `kind: "human"`, `source: "browser"`. Humans never lose the Discord-role
  check.
- Future agent connections must use operator-provisioned, separately revocable
  agent identities (never a human Discord id or display-name impersonation) and
  declare `kind: "agent"` with an explicit source and capability list.
- In this release `PresenceRegistry` is constructed with `allowAgents: false`
  in the service and no agent-facing route exists. Any attempt to register
  `kind: "agent"` fails closed with `agent_access_disabled`. The interface is
  ready for a later explicit opt-in gateway; autonomous AI access is not
  enabled here.
- Agent revocation, capability checks, rate limits, and a real headless Rivet
  player connection remain future work under epic #14 before any agent can be
  listed or interact in town.

## Mission 04 / deployment profiles

The same command set is registered per configured guild (`DISCORD_GUILD_ID`),
so an Experimental Laboratory test application/guild can test `/rivet map` and
`/rivet goto` before they are used in the live guild. Keep the test and live
Discord applications/guilds, `TOWN_URL`, issuer/audience, signing keys and
matchmaking rooms separate; see [`deployment-profiles.md`](deployment-profiles.md).
`DEPLOYMENT_PROFILE` (`live`, `test` or `development`) is reported by `/ready`.

## Environment variables added in Mission 03

See `server/.env.example` for the full template.

| Variable | Required | Default / notes |
| --- | --- | --- |
| `TOWN_URL` | no | Public town link returned by `/rivet enter`. Must exactly match an `ALLOWED_RETURN_URLS` entry; defaults to the first allowed return URL. |
| `PRESENCE_TTL_SECONDS` | no | `45` (min 10, max 300); live presence expires automatically after this TTL without heartbeats. |
| `DISCORD_PUBLIC_KEY` | for interactions endpoint | 64-character hex Ed25519 application public key from Discord; required to enable `/discord/interactions`. |
| `DISCORD_BOT_TOKEN` | for registration / role grants | Server-only bot token; never exposed to browsers or logs. |
| `DISCORD_APPLICATION_ID` | no | Defaults to `DISCORD_CLIENT_ID`. |
| `DISCORD_STAFF_ROLE_ID` | no | Numeric staff role id allowed to use `/rivet invite`. |
| `DISCORD_STAFF_USER_IDS` | no | Comma-separated numeric staff user ids allowed to use `/rivet invite`. |
| `DISCORD_ROLE_MANAGEMENT_ENABLED` | no | `false`; when true, `/rivet invite member` may add only `DISCORD_ROLE_ID` in `DISCORD_GUILD_ID`; requires `DISCORD_BOT_TOKEN`. |

## Testing and limitations

`cd server && npm test` covers signed interaction PING/verification and stale
timestamps, wrong guild/DM/malformed roles/missing Rivet role, staff-only
invites, disabled role management, constrained role grants, empty/live/expired
presence in `/rivet who` and `/rivet profile`, presence heartbeat proof
replay/expiry/spoof rejection, replay rejection after disconnect, stale
disconnect-proof rejection, unauthorized/revoked detailed-presence reads,
sanitized public presence output, multiple tabs under one resident, disconnect
cleanup, agent-access refusal, and idempotent guild command registration.

Presence is in-memory per service instance, like the auth sessions. Running
multiple instances would need shared presence state; a restart briefly shows an
empty town until browsers heartbeat again. Presence is bounded by credential
expiry, and rotated/revoked credentials cannot heartbeat or read detail, so
removed roles stop heartbeating within the documented ≤5-minute credential
window (live refresh/revoke remains enforced by the auth service). Tests cover
two independently authenticated residents, the refreshed-session key-loss
regression, outdated clients absent from presence while still peer-connected,
multi-tab connections, background-throttle TTL recovery, renewal/revocation
rejection, stale disconnect ordering and the count-only public endpoint.
