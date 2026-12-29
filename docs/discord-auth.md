# Rivet Discord authentication (Missions 01–03)

This directory contains the self-hosted, Node-based Discord OAuth and
Rivet-role admission service delivered by
[issue #2](https://github.com/meistro57/Rivet/issues/2), the browser and
peer-to-peer integration from
[issue #3](https://github.com/meistro57/Rivet/issues/3), and the Discord bot
gateway plus authenticated live presence from
[issue #4](https://github.com/meistro57/Rivet/issues/4). Bot setup, slash
commands, presence API and the future AI/MCP resident interface are documented
in [`discord-bot.md`](discord-bot.md). The v0.8.0 operator-provisioned AI
resident gateway (separate `kind: "agent"` credentials, registry and runner)
is documented in [`agent-grommet.md`](agent-grommet.md).

> **Status:** Discord resident mode is **opt-in and off by default** in
> `config.js` (`DISCORD_AUTH.ENABLED: false`). Deployments that want it enable
> it and configure their auth service URL and pinned issuer key. Standalone
> founder/invite mode remains the default and is fully operational. The static
> Pages build still needs no secrets and no build step.

No paid services, credentials, or secrets are committed. The service has **no
npm dependencies**; it uses Node 20+ built-ins (`node:http`, `node:crypto`,
`fetch`, `node:test`). The static Pages site does not need a build step.

## Quick start

From the repository root (private files stay outside the repo/static web root):

```bash
cd server

# 1. Run the automated tests (mock Discord API, no credentials needed).
npm test

# 2. Generate a server-only Ed25519 signing key outside the static web root.
node scripts/generate-signing-key.js "$HOME/.config/rivet-auth/signing-key.pem"

# 3. Copy the template to a private env file outside the repo and edit locally.
install -d -m 700 "$HOME/.config/rivet-auth"
cp .env.example "$HOME/.config/rivet-auth/auth.env"
chmod 600 "$HOME/.config/rivet-auth/auth.env"
# Set SIGNING_KEY_FILE to the absolute key path, MATCHMAKING_ROOM_PASSWORD,
# and operator-provided Discord IDs in auth.env. Never commit it.
node --env-file="$HOME/.config/rivet-auth/auth.env" index.js
```

`GET http://127.0.0.1:8787/health` should return `{"ok":true,...}`.

## What it does

```text
Browser (static Pages)                Auth service                      Discord
----------------------                ------------                      -------
1. generate player key pair
2. GET /auth/discord/start  -------->  validate player_pub + exact
   player_pub, exact return URL       return URL; create single-use
                                      state + HttpOnly binding cookie
                                                                   3. 302 to Discord authorize
                                                                      (state + PKCE S256)
4. Discord redirects to /auth/discord/callback?code=&state=  <--------
                                      check state + browser cookie
                                      exchange code server-side (no
                                      token in URL/logs)
                                                                   5. token exchange,
                                                                      GET /users/@me,
                                                                      GET guild member
                                      verify guild id + Rivet role id
                                      mint single-use ticket
6. 302 to return URL#rivet_auth=<ticket> (fragment, not sent to servers)
7. POST /auth/exchange  ------------->  verify Ed25519 proof of player key
   {ticket, signature}                  consume ticket, re-check pending/role
                                        live, mint session + credential +
                                        protected matchmaking room material
8. credential, refreshToken,  <--------
   matchmaking material
9. optional POST /auth/challenge then /auth/refresh: fresh proof + live
   Discord guild-member role re-check; rotate refresh token; new credential.
```

The service verifies the **stable Discord user id**, the configured **guild
id**, and the configured numeric **Rivet role id** from the Discord guild
member endpoint (`guilds.members.read`). It never authorizes by display name
or role name. Pending guild membership (`pending: true`) is rejected at login,
exchange and refresh. Missing membership, missing role, invalid state, expired
state, wrong browser cookie, replayed state/ticket, Discord errors and
timeouts all fail closed.

Discord-mode matchmaking room material (`appId`, `roomId`, `password`) is kept
in the auth service's private environment, never in `config.js` or the static
bundle, and is returned only from authenticated exchange/refresh JSON responses
(never in URLs, health/keys endpoints, errors, or logs). The browser passes
that material to `Net` for Discord mode; it is not persisted to localStorage.

## Browser Discord mode (Mission 02)

Enable Discord admission in [`config.js`](../config.js):

```js
DISCORD_AUTH: {
  ENABLED: true,
  AUTH_BASE_URL: "https://auth.example.com",
  ISSUER: "https://auth.example.com",
  AUDIENCE: "rivet-town-meistro57", // must match auth TOWN_AUDIENCE
  ISSUER_KEY_ID: "rivet-2026-01",   // from /auth/keys or your deploy notes
  ISSUER_PUBLIC_KEY: "<raw-base64url-public-key>",
  RETURN_URL: "https://meistro57.github.io/Rivet/", // exact allowlisted return URL
},
```

All `DISCORD_AUTH` values are public; only the auth service holds secrets.
With `ENABLED: true`, the legacy `#invite=`/`#pass=` gate is not shown or
honored, saved invite passes are not accepted, and `Net` refuses legacy pass
greetings. Misconfiguration fails closed on the Discord gate (no fallback to
invites). With `ENABLED: false`, the original standalone invite gate and
matchmaking code path run unchanged.

Browser flow (`js/discord-auth.js` + `js/main.js`):

1. The branded **Sign in with Discord** gate creates/reuses a browser-local raw
   Ed25519 player key pair (`save.discord`, localStorage) and checks `/health`
   before navigating so an offline service produces an understandable retry
   state.
2. Login opens `/auth/discord/start?player_pub=<pub>&return=<exact URL>`. On
   return, `#rivet_auth=<ticket>` is removed from history immediately and the
   ticket is POSTed to `/auth/exchange` with the signed proof. `#rivet_auth_error`
   maps to readable denied-role, pending-membership, expired-session, offline
   and retry messages via `describeAuthError()`.
3. `exchangeTicket`/`refreshSession` verify the signed credential against the
   pinned issuer key, `kid`, `issuer`, `audience`, expiry and bound player key
   before accepting the session. The browser displays only the signed Discord
   display name and opaque resident id; raw Discord user ids and OAuth tokens
   never reach the browser.
4. Returning browsers show a resident card and call `/auth/challenge` +
   `/auth/refresh` with fresh proof before entering, receiving a new credential
   and current matchmaking material. While in town, renewal runs before expiry;
   role removal, revoked sessions, pending membership or an outage that outlasts
   the credential leaves the town and shows the corresponding retry/denied gate.
5. **Sign out** revokes the refresh session through `/auth/revoke` and clears
   local Discord session data; the local player key is kept for retry/reuse.

Peer handshake (`js/net.js`, Discord mode):

1. A joining peer sends `hello { credential }` only. The receiver verifies the
   credential signature/issuer/audience/key/expiry first; invalid credentials
   get `refuse` (`invalid`, `expired` or `wrong-town`) and no challenge.
2. A valid credential gets a fresh random `challenge { nonce }`. The prover
   returns `proof { signature }` using the exact peer PoP message above, bound
   to the verifier/prover peer ids and the credential `jti`. Key mismatch,
   replay, expired or wrong-town credentials are rejected; no player is added.
3. After verifying proof, each side sends `ready { profile }` and activates the
   peer only when both proofs are verified and both ready messages are seen
   (mutual authentication). `state`, `say`, `ball`, `look`/presence and any
   ledger traffic are gated until activation; early gated packets from a
   pending handshake are buffered (bounded) and replayed only after activation.
4. Authenticated peers use the `matchmaking` `{ appId, roomId, password }`
   from exchange/refresh, which is isolated from legacy invite appId/password/
   room id. Legacy passes or edited local profiles cannot enter this room.
5. Credential renewal sends `renew { credential }` to authenticated peers; they
   verify the new credential (same resident/key), issue a one-time challenge,
   verify fresh PoP, and update the peer expiry without dropping them. Peers
   whose credential expires are refused and dropped by the periodic revalidation
   (and clients leave town if their own renewal fails), keeping compliant-peer
   eviction within the ≤5-minute credential bound.
6. A `refuse` message in Discord mode is connection-local: the receiver marks
   and drops only that sender, clears its pending/renewal handshake state, and
   rate-limits local notices. It never treats a peer's refusal as authority to
   clear local credentials, sign out the resident, or expire a trusted session;
   only verified local expiry and auth-service refresh/revoke outcomes end the
   local residence.

See [the peer-level contract](#credential-and-proof-of-possession-contract-for-mission-02)
for exact formats and Mission 03+ integration notes.

## Files

| Path | Purpose |
| --- | --- |
| `server/index.js` | HTTP/HTTPS entrypoint, graceful shutdown |
| `server/src/app.js` | Routes, CORS/CSRF, cookies, errors, logging |
| `server/src/config.js` | Fail-closed environment configuration |
| `server/src/discord.js` | Discord token exchange and guild-member lookups |
| `server/src/crypto.js` | Ed25519 raw keys, credential signing/verification |
| `server/src/contract.js` | Canonical proof message formats for Missions 02–03 |
| `server/src/bot.js` | Discord signed-interaction bot gateway, guild commands and optional constrained role grants |
| `server/src/presence.js` | Authenticated live resident presence registry (TTL, multi-tab, future agent fields) |
| `server/src/store.js` | In-memory states, tickets, challenges, sessions |
| `server/src/rate-limit.js` | Per-route/client fixed-window limiter |
| `server/src/paths.js` | Static-web-root path guard and private config defaults |
| `js/discord-auth.js` | Browser player keys, credential verification, presence heartbeats, API/PoP client and error messages |
| `js/main.js` | Branded Discord gate, local session/renewal, live presence heartbeat, panel identity behavior |
| `js/net.js` | Discord credential + fresh PoP handshake, gating, renewal and legacy invite path |
| `server/.env.example` | Example environment variables (no secrets) |
| `server/scripts/generate-signing-key.js` | Operator key generator |
| `server/scripts/register-commands.js` | Idempotent guild-scoped slash command registration |
| `docs/discord-bot.md` | Bot installation, slash commands, presence API and future agent interface |
| `server/test/*.test.js` | Automated tests with mock OAuth/Discord API |

## Discord developer setup

1. In the Discord Developer Portal create an application. Mission 01 needs no
   bot and no privileged intents; Mission 03 adds the same application as an
   HTTP-interactions bot (see [`discord-bot.md`](discord-bot.md) for its public
   key, bot token, guild command registration and optional role permission).
2. Add an OAuth2 redirect URL that exactly matches
   `DISCORD_REDIRECT_URI`, for example
   `https://auth.example.com/auth/discord/callback`.
3. Confirm **no** secret is put in the repo or frontend. Copy the client id
   and client secret only into a private env file outside the static web root
   (e.g. `~/.config/rivet-auth/auth.env` or `/etc/rivet-auth/auth.env`, mode
   `0600`). Never create `server/.env` in the repository.
4. In the Discord server, create a role named **Rivet** (the name is for
   humans; the service checks its numeric role id). Enable Developer Mode to
   copy the server (guild) id and the Rivet role id into `DISCORD_GUILD_ID`
   and `DISCORD_ROLE_ID`.
5. Minimal OAuth scopes used by this service:
   `identify` and `guilds.members.read`. No `email`, `guilds.join`, bot
   administrator permission, or role-management permission is needed for
   Mission 01.
6. `TOWN_AUDIENCE` should match the town's `APP_ID` in `config.js` so credentials
   are scoped to one town. `ISSUER` must be a stable identifier for this auth
   deployment.

## Environment configuration

See [`server/.env.example`](../server/.env.example) for a copyable template.
Important variables:

| Variable | Required | Default / notes |
| --- | --- | --- |
| `HOST`, `PORT` | no | `127.0.0.1`, `8787`; bind loopback behind a proxy |
| `PUBLIC_BASE_URL` | yes | Exact public origin/base path, e.g. `https://auth.example.com` |
| `ISSUER` | no | Defaults to `PUBLIC_BASE_URL`; exact `iss` in credentials |
| `TOWN_AUDIENCE` | yes | Town audience `aud`; match `config.APP_ID` |
| `SIGNING_KEY_FILE` | yes | Absolute path to Ed25519 PKCS#8 PEM private key outside the static web root; in-root paths are rejected |
| `SIGNING_KEY_ID` | yes | Key id (`kid`) placed in credentials |
| `PREVIOUS_VERIFY_KEYS` | no | Rotation list of `kid:base64urlRawPublicKey` entries |
| `MATCHMAKING_ROOM_PASSWORD` | yes | 32–512 printable ASCII chars; protected room material, delivered only in authenticated exchange/refresh responses |
| `MATCHMAKING_APP_ID`, `MATCHMAKING_ROOM_ID` | no | Defaults `<TOWN_AUDIENCE>-discord` and `rivet-discord-town`; separate matchmaking namespace |
| `DISCORD_CLIENT_ID` | yes | Discord application id |
| `DISCORD_CLIENT_SECRET` | yes | Server-only; never commit or expose to browsers |
| `DISCORD_GUILD_ID` | yes | Numeric guild id that grants residence |
| `DISCORD_ROLE_ID` | yes | Numeric **Rivet** role id |
| `DISCORD_REDIRECT_URI` | yes | Exact OAuth callback URL registered in Discord |
| `ALLOWED_RETURN_URLS` | yes | Exact comma-separated frontend return URLs (no open redirects) |
| `TOWN_URL` | no | Public town link used by the bot; must exactly match an `ALLOWED_RETURN_URLS` entry (defaults to the first) |
| `DISCORD_PUBLIC_KEY` | for bot endpoint | 64-hex Ed25519 application public key verifying `/discord/interactions` signatures |
| `DISCORD_BOT_TOKEN` | for registration / role grants | Server-only bot token; required by command registration and role management |
| `DISCORD_APPLICATION_ID` | no | Defaults to `DISCORD_CLIENT_ID` |
| `DISCORD_STAFF_ROLE_ID`, `DISCORD_STAFF_USER_IDS` | no | Staff authorization for `/rivet invite`; checked in addition to the Rivet role |
| `DISCORD_ROLE_MANAGEMENT_ENABLED` | no | `false`; permits staff-only grants of only `DISCORD_ROLE_ID` in `DISCORD_GUILD_ID`; requires `DISCORD_BOT_TOKEN` |
| `DISCORD_AUTHORIZE_URL`, `DISCORD_TOKEN_URL`, `DISCORD_API_BASE` | no | Official Discord endpoints; override only for local mocks/tests |
| `CREDENTIAL_TTL_SECONDS` | no | `300`, enforced max 300 (5 minutes) |
| `SESSION_TTL_SECONDS` | no | `28800` (8 hours) |
| `STATE_TTL_SECONDS`, `TICKET_TTL_SECONDS`, `CHALLENGE_TTL_SECONDS` | no | `300`, `60`, `60` |
| `PRESENCE_TTL_SECONDS` | no | `45` (min 10, max 300); live presence expires without heartbeats |
| `DISCORD_TIMEOUT_MS` | no | `5000`; timeouts fail closed |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_SECONDS` | no | `60` per route/client per `60` seconds |
| `TRUST_PROXY` | no | `false`. Use `cloudflare` when `cloudflared` runs on the same machine: it reads `CF-Connecting-IP`, believes it only from a loopback connection, and groups IPv6 visitors by /64. Use `true` only behind a trusted proxy that overwrites `X-Forwarded-For`, and never behind Cloudflare, which appends to it. |
| `TLS_CERT_FILE`, `TLS_KEY_FILE` | no | Set both to terminate TLS directly in Node |
| `COOKIE_SECURE` | no | Defaults to `true` for https `PUBLIC_BASE_URL`; cannot be false with https |

`ALLOWED_RETURN_URLS` entries must be absolute `http(s)` URLs, cannot contain
credentials or a fragment, and may only use `http` on localhost. The CORS
allowlist is the set of origins derived from those exact return URLs. The same
list is used for exact redirect validation; there is no prefix matching.

### Signing key generation and rotation

From `server/`, generate a server-only key pair outside the static web root:

```bash
node scripts/generate-signing-key.js "$HOME/.config/rivet-auth/signing-key.pem"
```

The generator defaults to `~/.config/rivet-auth/signing-key.pem`, refuses any
path inside the repository/static web root, writes a PKCS#8 Ed25519 PEM with
mode `0600`, and prints the raw public key. Configuration validation also
refuses a `SIGNING_KEY_FILE` under the static web root. Back the key file up
securely (it is the only key material needed; there is no database). It must
never be served by the static site or committed.

To rotate keys:

1. Generate a new key file and pick a new `SIGNING_KEY_ID`.
2. Add the old key's `kid:base64urlRawPublicKey` to `PREVIOUS_VERIFY_KEYS`.
3. Deploy with the new active key; `GET /auth/keys` publishes active and
   previous public keys.
4. Mission 02 clients should pin the expected issuer key(s) or key id and be
   updated to accept the new one before the old credential TTL (≤ 300 s) has
   passed. Remove the old key from `PREVIOUS_VERIFY_KEYS` after that window.

## Local development

### Automated tests (recommended, no Discord credentials)

```bash
cd server
npm test
```

The suite starts real local HTTP servers for the auth service and a
programmable mock Discord API. It covers allowed login, role/guild denial,
pending membership rejection, state expiry/reuse/browser binding, return URL
allowlisting, exchange ticket single-use/proof/delayed-role re-check checks,
credential tampering/expiry/rotation and exact 300 s bound, refresh role
re-checks and token rotation, role removal revocation, Discord timeout and 5xx
fail-closed behavior, revoke, CORS, rate limiting, protected room material
delivery, log privacy, private-path rejection and static-web-root HTTP
non-exposure.

### Manual local run with the static frontend

`PUBLIC_BASE_URL` and `DISCORD_REDIRECT_URI` must be reachable by your browser
and registered in Discord. For local-only development use
`http://localhost` (allowed as a loopback HTTP URL) and an exact local return
URL:

```bash
# Terminal 1: serve the unchanged static Rivet site (repo root only)
python -m http.server 8000

# Terminal 2: run the auth service with private files outside the repo
cd server
install -d -m 700 "$HOME/.config/rivet-auth"
cp .env.example "$HOME/.config/rivet-auth/auth.env"
# Set PUBLIC_BASE_URL=http://localhost:8787
#     ISSUER=http://localhost:8787
#     DISCORD_REDIRECT_URI=http://localhost:8787/auth/discord/callback
#     ALLOWED_RETURN_URLS=http://localhost:8000/
#     SIGNING_KEY_FILE=/absolute/path/outside/repo/signing-key.pem
#     MATCHMAKING_ROOM_PASSWORD=<32+ random chars>
#     plus local Discord IDs/secret.
node --env-file="$HOME/.config/rivet-auth/auth.env" index.js
```

Do not place `auth.env` or signing keys under the directory served by
`python -m http.server`; the static server would otherwise expose them. The
service refuses in-repo signing keys, and the test suite verifies common
private paths return HTTP 404 from a static server rooted at the repo.

Then drive the start URL manually or wait for Mission 02's login UI:
`http://localhost:8787/auth/discord/start?player_pub=<ed25519-raw-pub-b64url>&return=http%3A%2F%2Flocalhost%3A8000%2F`.
Discord may require a public HTTPS redirect URL for non-localhost development;
use a tunnel/reverse proxy with an exact registered callback in that case.

## Deployment (self-hosted Linux + HTTPS reverse proxy)

The service is a single Node process intended to run on a small self-hosted
Linux machine behind an HTTPS reverse proxy. It stores all state in memory and
does not require a database. Run it as an unprivileged user with read access
only to the signing key and env file, both stored outside the repository/static
web root (for example `/etc/rivet-auth/auth.env` and
`/etc/rivet-auth/signing-key.pem`, mode `0600`). Rotating
`MATCHMAKING_ROOM_PASSWORD` and restarting changes the protected Discord-mode
room material; clients receive the new value on their next exchange/refresh.

Health/readiness probes:

- `GET /health` — liveness, always returns service metadata/time.
- `GET /ready` — readiness, returns issuer/audience; use for load balancer
  checks and restart supervision.

Example Caddy site (automatic HTTPS, proxy query strings are not logged by
default; keep proxy access logging disabled or strip query strings because
the Discord callback contains `code`/`state`):

```caddyfile
auth.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

Example Nginx (TLS via certbot, query-string-safe logging):

```nginx
server {
    listen 443 ssl http2;
    server_name auth.example.com;
    ssl_certificate     /etc/letsencrypt/live/auth.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/auth.example.com/privkey.pem;
    log_format auth_no_query '$remote_addr [$time_local] "$request_method $uri $server_protocol" $status';
    access_log /var/log/nginx/rivet-auth.log auth_no_query;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        # Only set this if the proxy overwrites it and TRUST_PROXY=true.
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}
```

Alternatively set `TLS_CERT_FILE` and `TLS_KEY_FILE` to terminate TLS directly
in Node; no proxy is then required. In both cases set `PUBLIC_BASE_URL`,
`ISSUER`, `DISCORD_REDIRECT_URI`, and `ALLOWED_RETURN_URLS` to the exact public
values. Keep the env file and key outside the web root, with minimal filesystem
permissions; the service rejects `SIGNING_KEY_FILE` paths under the repo root,
and the test suite checks that `/server/.env`, `/server/secrets/` and
`/auth.env` are not present or retrievable over static HTTP. Do not log request
bodies, query strings, cookies, or
`Authorization` headers. Restarting the process clears in-memory sessions,
tickets, challenges and OAuth states; issued credentials remain verifiable
until their short expiry. There is no backup requirement for runtime data; back
up the signing key and deployment configuration. Run one instance (or add
shared state before scaling horizontally).

## API reference

All timestamps in credentials (`iat`, `exp`) are integer Unix seconds. API
`expiresAt` fields are ISO-8601 strings. JSON auth endpoints accept only
`Content-Type: application/json`, reject oversized bodies, set
`Cache-Control: no-store`, and allow CORS only for origins derived from
`ALLOWED_RETURN_URLS`.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Liveness JSON; public CORS `*` |
| `GET` | `/ready` | Readiness JSON; public CORS `*` |
| `GET` | `/auth/keys` | Public issuer/audience and Ed25519 verification keys (`kid`, `alg`, `publicKey` raw base64url) |
| `GET` | `/auth/discord/start?player_pub=...&return=...` | Validates raw 32-byte Ed25519 player public key and exact return URL; sets single-use HttpOnly binding cookie; 302 to Discord authorize URL (PKCE S256, scopes `identify guilds.members.read`). Omitting `return` uses the first allowed return URL. |
| `GET` | `/auth/discord/callback?code=...&state=...` | Checks state + browser cookie, exchanges code server-side, verifies guild + role and rejects pending membership, redirects to exact return URL with one-time ticket in fragment `#rivet_auth=<ticket>`. Failures redirect with `#rivet_auth_error=<safe_code>` (e.g. `discord_denied`, `oauth_failed`, `role_required`, `guild_required`, `membership_pending`, `auth_unavailable`) or 400 for invalid state. |
| `POST` | `/auth/exchange` | Body `{ ticket, signature }`; verifies Ed25519 proof over the exchange message; consumes single-use ticket, re-checks pending membership + guild/role live (so delayed tickets cannot outlive revocation), and returns credential, refresh token, expiry, safe resident display data and protected `matchmaking` room material. |
| `POST` | `/auth/challenge` | Body `{ playerPublicKey, purpose: "refresh" \| "revoke" }`; returns `{ challengeId, nonce, purpose, expiresAt }` (single-use, 60 s TTL). |
| `POST` | `/auth/refresh` | Body `{ refreshToken, challengeId, signature }`; verifies fresh PoP, re-checks pending membership, guild and Discord role live, rotates refresh token and issues a new short-lived credential plus current `matchmaking` material. Role removal/guild loss/pending membership revokes the session; Discord outage returns 503 without issuing a credential. |
| `POST` | `/auth/revoke` | Body `{ refreshToken, challengeId, signature }`; verifies fresh PoP and invalidates the refresh session (idempotent for an already-gone session). |
| `POST` | `/presence/heartbeat` | Body `{ credential, presenceId, issuedAt, signature }`; verifies credential, fresh player-key PoP over the presence message, and that the credential is the active current session credential (rotated-out/revoked credentials return `401 invalid_session`), then records live presence for the credential's opaque `sub` under a per-tab `presenceId`. Multiple tabs share one resident with a connection count; expiry is bounded by `PRESENCE_TTL_SECONDS` and credential expiry. |
| `POST` | `/presence/disconnect` | Body `{ credential, presenceId, issuedAt, signature }`; verifies an unexpired credential and fresh PoP over the disconnect message (cleanup remains allowed after rotation), rejects proofs older than the active connection's heartbeat, removes only that resident/tab presence and records a bounded replay tombstone. |
| `GET` | `/presence` | Public read-only aggregate `{ ok, count, ttlSeconds }`; never exposes resident names, ids, individual connection counts, timestamps, credentials, Discord ids, tokens or room material. |
| `POST` | `/presence/list` | Authenticated detailed presence: body `{ credential, issuedAt, signature }` signed over the presence-list message by the credential's bound player key. Returns the detailed summary only when the credential belongs to an active current auth session (revoked, rotated-out and expired sessions are rejected). The Discord bot reads the registry internally. |
| `POST` | `/discord/interactions` | Discord signed HTTP interaction endpoint (verified with `X-Signature-Ed25519` + `X-Signature-Timestamp` and `DISCORD_PUBLIC_KEY`). Handles PING and guild-scoped `/rivet enter\|who\|profile\|invite`; replies ephemerally. See [`discord-bot.md`](discord-bot.md). |

Error responses are `{ "error": "<stable_code>" }` with appropriate status
codes. Rate-limited requests return `429` with `Retry-After`. Common safe
codes include `invalid_state`, `invalid_return_url`, `invalid_player_key`,
`invalid_ticket`, `invalid_proof`, `invalid_session`, `invalid_challenge`,
`role_required`, `guild_required`, `membership_pending`, `auth_unavailable`,
`reauth_required`,
`origin_not_allowed`, `rate_limited`, `payload_too_large`,
`unsupported_media_type`, `method_not_allowed`, `not_found`, and
`internal_error`.

## Credential and proof-of-possession contract (for Mission 02)

### Credential format

```text
rivet1.<payload_b64url>.<signature_b64url>
```

- `payload_b64url` is unpadded base64url of UTF-8 JSON.
- `signature_b64url` is the raw 64-byte Ed25519 signature (unpadded base64url)
  over the ASCII bytes of `rivet1.<payload_b64url>`.
- Browser keys use the same raw format as the bundled noble-ed25519 library:
  32-byte raw public key encoded as unpadded base64url, 64-byte signature
  encoded as unpadded base64url.

Payload fields:

| Field | Meaning |
| --- | --- |
| `v` | Credential version, currently `1` |
| `iss` | Configured issuer (`ISSUER`) |
| `aud` | Configured town audience (`TOWN_AUDIENCE`, expected town id) |
| `sub` | Stable pseudonymous resident id: `base64url(SHA-256("rivet-resident-v1|" + aud + "|" + guildId + "|" + discordUserId))`. Raw Discord user ids are verified server-side and not placed in the credential. |
| `name` | Sanitized Discord display name (`global_name` or `username`), max 32 chars; presentation only, never identity |
| `pub` | Browser-generated raw Ed25519 player public key, base64url |
| `iat`, `exp` | Issued/expiry Unix seconds; `exp - iat` ≤ 300 seconds |
| `jti` | Unique random credential id (128-bit base64url) |
| `kid` | Signing key id; select the expected issuer public key |

Verification steps for Mission 02 peers: split into 3 parts and check prefix
`rivet1`; decode payload; check `v`, `iss` (pinned expected issuer), `aud`
(expected town), `kid` (pinned key), `exp > now`, reasonable `iat`/lifetime,
`pub` is a valid raw Ed25519 key; verify the Ed25519 signature over
`rivet1.<payload_b64url>` with the pinned public key; require `pub` to equal
the credential holder's player key and require fresh proof of possession below.
Never trust a token that only claims `name` or an arbitrary ID.

### Canonical proof messages (all ASCII, `|`-separated)

Signed with the browser's raw Ed25519 **player private key**; signature and
public key are unpadded base64url. Fields never contain `|` (audience is
validated to exclude it; tickets/nonces/ids/tokens are base64url).

| Purpose | Message |
| --- | --- |
| Exchange ticket | `rivet-auth-v1\|exchange\|<aud>\|<ticket>` |
| Refresh (`/auth/challenge` purpose `refresh`, then `/auth/refresh`) | `rivet-auth-v1\|refresh\|<aud>\|<challengeId>\|<nonce>\|<refreshToken>` |
| Revoke (`/auth/challenge` purpose `revoke`, then `/auth/revoke`) | `rivet-auth-v1\|revoke\|<aud>\|<challengeId>\|<nonce>\|<refreshToken>` |
| Peer proof of possession (Mission 02 handshake) | `rivet-auth-v1\|pop\|<aud>\|<jti>\|<verifierPeerId>\|<proverPeerId>\|<nonce>` |
| Presence heartbeat (Mission 03) | `rivet-auth-v1\|presence\|<aud>\|<jti>\|<presenceId>\|<issuedAt>` |
| Presence disconnect (Mission 03) | `rivet-auth-v1\|presence-disconnect\|<aud>\|<jti>\|<presenceId>\|<issuedAt>` |
| Presence detail read (Mission 03) | `rivet-auth-v1\|presence-list\|<aud>\|<jti>\|<issuedAt>` |
| Hive catalog read (Mission 04) | `rivet-auth-v1\|hive-catalog\|<aud>\|<jti>\|<issuedAt>` |
| Hive venue conversation (v0.18.0) | `rivet-auth-v1\|hive-venue\|<aud>\|<jti>\|<issuedAt>\|<action>\|<venueId>\|<sessionId>\|<payloadDigest>` |
| Works issue submission (Mission 04) | `rivet-auth-v1\|works-submit\|<aud>\|<jti>\|<issuedAt>\|<idempotencyKey>\|<submissionDigest>` |
| Durable world action (Mission 05) | `rivet-auth-v1\|world\|<aud>\|<jti>\|<issuedAt>\|<action>\|<payloadDigest>` |

For the peer handshake, the verifying peer sends a fresh random base64url
`nonce` (at least 16 bytes) tied to the connection/hello exchange. The prover
signs the peer PoP message with its credential-bound player key. The verifier
checks the signature against `payload.pub`, the credential `jti`/`aud`, its
own peer id as `verifierPeerId`, the prover's peer id as `proverPeerId`, and
rejects replayed nonces. Bind these checks to the existing verified WebRTC peer
ids (`from`/`to`) and gate `state`, `say`, `ball`, `look`/presence, ledger and
any avatar/football traffic until both the credential and fresh PoP pass.
Revalidate at credential expiry/refresh and disconnect expired/revoked peers
within the bounded credential lifetime; keep Discord and invite modes in
separate matchmaking rooms.

### Session and revocation semantics

- Credentials live at most **5 minutes** (`CREDENTIAL_TTL_SECONDS` max 300,
  values above 300 rejected at startup). Server-side session lifetime defaults
  to 8 hours.
- Refresh tokens are opaque 32-byte random secrets returned only in exchange/
  refresh JSON, stored server-side only as SHA-256 hashes, and rotated on every
  successful refresh. Old refresh tokens stop working immediately.
- Both **exchange** and **refresh** re-check pending membership, guild and role
  live with Discord (using server-side in-memory Discord tokens, refreshed as
  needed). A delayed 60 s exchange ticket therefore cannot extend a removed
  role's five-minute bound: if access was revoked before ticket redemption, the
  exchange fails and issues no credential. A removed role, lost guild or pending
  membership revokes the refresh session immediately and refuses further
  credentials.
- `/auth/revoke` invalidates a refresh session. Previously issued credentials
  remain cryptographically valid until their `exp` (≤ 5 minutes) unless peers
  also observe revocation; this is a **bounded**, not instant, eviction
  guarantee. Compliant peers stop accepting at expiry/refresh; modified or
  offline clients can retain an old credential until expiry.
- Auth service restart/outage clears in-memory sessions/states/challenges;
  existing credentials remain valid until expiry, and refresh fails closed with
  `401`/`503` until the service is healthy and the resident signs in again.
  This is a deliberate fail-closed behavior, not a credential bypass.

### Security properties

- OAuth authorization-code flow is server-side with exact `redirect_uri`,
  exact registered return URL allowlist, single-use expiring `state` bound to
  an `HttpOnly; SameSite=Lax; Secure` browser cookie, and PKCE S256.
- The browser only sees a one-time 60 s ticket in a URL fragment (not sent in
  HTTP requests/referrers); it receives the credential, refresh token and
  protected matchmaking room material only from the authenticated POST
  exchange/refresh response. No Discord OAuth token, signing secret, client
  secret, room password, or reusable private pass appears in URLs, frontend
  bundles, health/keys responses, errors, or logs. Credentials are bound to the
  player key and require PoP on use.
- Private env files and signing keys live outside the static web root. The key
  generator and config loader refuse in-repo key paths; `.gitignore` also blocks
  `.env`, `auth.env`, `server/secrets/` and `*.pem` as defense in depth.
- Request logging records only method, pathname (no query string), and status;
  callback failures log only safe error codes. Discord tokens and secrets are
  never logged.
- CORS allows only configured return origins for JSON auth endpoints and `*`
  for public read-only health/keys. No cookie-authenticated JSON endpoint
  exists; proofs and one-time tickets provide CSRF/replay resistance.
- Rate limiting is per route and client address; enable `TRUST_PROXY` only
  behind a proxy that overwrites `X-Forwarded-For`, or set it to `cloudflare`
  behind a local Cloudflare tunnel.
- Minimal retention: no database, no OAuth tokens persisted, no raw Discord
  user id in credentials, only sanitized display name and ephemeral server-side
  tokens/session metadata in memory; all state expires or is consumed.

## Testing summary

`cd server && npm test` passes the Mission 01 + hardening + Mission 02 +
Mission 03 suite:

- Mock Discord OAuth token exchange and guild-member API for allowed member,
  missing role, wrong guild, pending membership, denied consent, timeout and
  Discord 5xx; pending rejection tested at login, exchange and refresh.
- OAuth state invalid/reused/expired/wrong-cookie/single-use checks, exact
  return URL allowlisting, cookie flags, PKCE and scope checks.
- Exchange single-use ticket + Ed25519 proof checks; delayed tickets re-check
  role and expire; forged/tampered/expired/wrong-issuer/wrong-audience/
  wrong-key/long-lived credential rejection; exact 300 s expiry bound.
- Refresh challenge/proof checks, successful rotation, role removal
  revocation, old refresh token rejection, Discord outage fail-closed and
  recovery, revoke proof/idempotence.
- Protected matchmaking material only in authenticated exchange/refresh JSON,
  absent from health/keys/URLs/errors/logs; private env/key paths rejected
  inside the static web root and common private paths return HTTP 404 from a
  static server rooted at the repo.
- CORS/OPTIONS, rate limiting `429`, health/ready/keys endpoints and log
  secret redaction.
- Browser auth client tests: contract message parity with the server, config/
  fragment parsing, full mock-Discord ticket exchange and credential
  verification, room material receipt, refresh rotation/replay/role removal,
  pending membership, offline service, revoked sessions, tampered response,
  forged/wrong-town/expired/key-mismatch credentials and offline errors.
- Peer handshake tests with in-memory trystero-like room factory: two and three
  independent valid residents, no gameplay data handled or sent before auth,
  forged/expired/wrong-town/key-mismatch/replayed proof rejection, legacy
  invitation greeting rejection, legacy invite mode regression, mixed-mode
  matchmaking isolation, credential renewal and expired-peer disconnection,
  unauthenticated and authenticated refusal isolation with rate limiting,
  delayed-handshake timeout, one bad peer alongside a valid peer, guarded own
  credential expiry, and session-policy handling of role removal, revocation
  and outages while live production config stays enabled.
- Mission 03 bot/presence tests: signed interaction PING/verification and stale
  timestamps, wrong guild/DM/malformed roles/missing Rivet role, staff-only
  invitations, disabled and constrained role management, truthful empty/live/
  expired/offline `/rivet who` and `/rivet profile`, signed heartbeat proof
  replay/expiry/spoof rejection, replay rejection after disconnect and stale
  disconnect-proof rejection, sanitized public presence with
  unauthenticated/revoked/rotated-out detailed-read rejection, multi-tab
  presence without duplicate residents, disconnect cleanup, agent-access
  refusal, browser presence helper round trips and idempotent guild command
  registration.

## Limitations and known constraints

- Discord mode is opt-in via `config.js` `DISCORD_AUTH.ENABLED`; the default
  deployment continues to use standalone signed invitations and the live Pages
  build ships no secrets. Discord entry/renewal requires the auth service to be
  online; service outage fails closed rather than falling back to invites.
- Browser-local `save.discord` holds the browser player private key and refresh
  token in localStorage (comparable to the existing legacy pass storage). Any
  XSS or shared-device access can read it; keep the static site free of
  third-party scripts and sign out on shared devices.
- In-memory single-process state only: horizontal scaling would need shared
  state; a restart forces re-authentication for refresh and clears live
  presence, but does not invalidate already-issued credentials before expiry.
  Browsers re-heartbeat presence after restart.
- Role revocation is bounded by credential expiry (≤ 5 minutes) and live
  refresh re-checks, not instant peer eviction or server push. Presence also
  rejects rotated-out/revoked credential heartbeats, so a revoked browser cannot
  re-register; existing records expire within `PRESENCE_TTL_SECONDS`. Offline or
  modified peers may retain a valid credential until expiry; P2P IP exposure
  and noncompliant clients remain inherent limitations to document in Mission
  07. Outdated cached clients that never send heartbeats can still connect as
  peers (peer credential verification) but are intentionally not shown by
  `/rivet who`; users should reload to pick up presence health and recovery.
- Discord availability is required at login, exchange and refresh; outages
  fail closed (an exchange ticket consumed during an outage requires a fresh
  login). Access tokens are kept only in memory for role re-checks and are
  never sent to the browser or logged.
- Matchmaking room material is shared with all verified residents in their
  exchange/refresh response; a resident can still share it, and P2P relay
  metadata/IP exposure remains inherent. Rotate `MATCHMAKING_ROOM_PASSWORD` to
  move verified residents to a new room; old-room material is not revocable
  from clients that already received it.
- Rate limiting trusts the direct socket address by default; configure the
  reverse proxy and `TRUST_PROXY` carefully to avoid shared proxy buckets or
  spoofed headers.
- Bot gateway is limited to signed HTTP interactions (no gateway intents, no
  Administrator, ephemeral replies, no unsolicited DMs). Presence/intent
  coverage is limited to the bot and live browser presence; voice, text bridge,
  resident profiles, deployment automation and autonomous AI/MCP agents remain
  future work (Missions 04–07 and epic #14). No paid services are introduced.

## Mission 02–03 implementation notes and handoff to later missions

Implemented in Mission 02:

1. Branded **Sign in with Discord** gate with explicit opt-in `DISCORD_AUTH`,
   browser-generated raw Ed25519 keys, OAuth start redirect, fragment ticket
   handling, secure POST exchange/refresh proofs, returning-resident refresh,
   renewal before expiry, revoke on sign out, and readable denied-role,
   pending-membership, expired-session, offline and retry states.
2. `js/net.js` Discord handshake `hello` → `challenge` → `proof` → `ready`
   with pinned issuer/town verification, fresh peer-bound PoP, mutual
   activation and gated gameplay (state, chat, presence/avatar, football,
   ledger). Early gated packets are buffered only until activation.
3. Credential renewal (`renew` → challenge → fresh proof) updates peers without
   dropping them; expiry revalidation disconnects peers within the ≤5-minute
   bound. Discord matchmaking room material from exchange/refresh is isolated
   from legacy invite rooms; legacy pass greetings and invite links are
   rejected in Discord mode.
4. Standalone invite mode remains the default (`DISCORD_AUTH.ENABLED: false`)
   and its regression tests pass unchanged.

Implemented in Mission 03 (see [`discord-bot.md`](discord-bot.md)):

1. Signed HTTP interactions endpoint and guild-scoped `/rivet enter`, `who`,
   `profile` and staff-only `invite` with Rivet-role/guild checks, ephemeral
   replies, no DM/mentions and optional role management constrained to the
   configured Rivet role.
2. Authenticated presence heartbeats with per-tab ids, TTL expiry, replay
   protection (including after disconnect), stale disconnect-proof rejection,
   multi-tab tracking under one resident, disconnect endpoint and stale cleanup,
   a sanitized public aggregate and authenticated detailed reads gated by an
   active current auth session, plus truthful bot status when empty/offline.
3. Resident presence records include future `kind`/`source`/`label`/
   `capabilities` fields, while agent presence fails closed
   (`agent_access_disabled`) and no autonomous agent route is enabled.

For Mission 03+ (bot, voice presence, text bridge, profiles, deployment):

- Keep `DISCORD_AUTH` values limited to public issuer/audience/key metadata;
  never put room passwords, Discord tokens, or signing keys in `config.js`.
- The resident identity in credentials is the opaque `sub`; bots/services that
  need the Discord user id must verify it server-side and derive/correlate the
  same resident id without exposing raw ids to peers.
- Presence/voice/chat features should build on authenticated browser sessions
  and server-side role checks; do not trust client-supplied names, ids or P2P
  content. Keep multi-tab and reconnect behavior consistent with refresh-token
  rotation and the documented ≤5-minute revocation bound.
- Mission 07 should document remaining P2P IP exposure, modified-client limits,
  room-material rotation, operation as a single auth instance, and rollback to
  standalone invite mode (`DISCORD_AUTH.ENABLED: false`).
