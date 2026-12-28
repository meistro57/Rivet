# Test and live deployment profiles (Mission 04 / issue #26)

Rivet keeps the existing live community town stable while giving Meistro's
Experimental Laboratory a separate development and playtest home. The codebase
is shared, but every security boundary and data store is separate per profile.
**Nothing in this change modifies the live `config.js` or live service env.**

## Profiles at a glance

| Boundary | Live town | Experimental Laboratory (test) |
| --- | --- | --- |
| Static site | `https://meistro57.github.io/Rivet/` (existing `main`) | Separate Pages branch/site, e.g. `https://test-town.example.com/` |
| Client config | Existing live `config.js` (unchanged) | Copy `config.test.example.js` into the test deployment's `config.js`; `ENVIRONMENT: "test"` shows a TEST badge |
| Auth service | Existing live service/domain | Separate test service instance, port and env file |
| OAuth return allowlist | Live URL only | Test URL only (`ALLOWED_RETURN_URLS` / `TOWN_URL`) |
| Discord guild + role | Live community guild + Rivet role | Experimental Laboratory guild + test Rivet role |
| Discord application/bot | Live application | Dedicated test application/bot (or separate operator-approved configuration; interactions endpoint is per application) |
| Issuer / audience | Live issuer + live `TOWN_AUDIENCE` | Distinct test issuer + test `TOWN_AUDIENCE` (`config.js` `AUDIENCE` matches) |
| Signing key | Live key file + `SIGNING_KEY_ID` | New test key file outside the web root + new `SIGNING_KEY_ID` |
| Matchmaking | Live `MATCHMAKING_ROOM_PASSWORD` / room ids | Distinct test room password, app id and room id |
| Presence registry | Live process memory | Test process memory only |
| Persistent stores | None (in-memory only) | None (in-memory only); restarting the test service clears test sessions/presence |
| Agent credentials | None enabled by default | Separate `AGENTS_FILE` + `AGENTS_ENABLED` registry only when explicitly provisioned; never share agent secrets or files with live |

Credentials signed by the test issuer/audience/key are rejected by the live
service (and vice versa), test-guild bot commands are rejected by the live bot,
and different matchmaking room material isolates peer meshes. This is covered
by `server/test/mission04-profiles.test.js`.

## What is NOT provisioned yet (owner input required)

Do not invent or commit any of these. Record them in the operator's private
test env file (for example `~/.config/rivet-auth/test.env`, mode `0600`):

- Experimental Laboratory Discord **guild id**, test **Rivet role id**, and
  test Discord **application/client/bot** credentials (client id/secret, bot
  token, application public key). Prefer a dedicated test Discord application
  so its `/discord/interactions` endpoint can point at the test service.
- A test HTTPS hostname (stable named tunnel or reverse proxy) for the auth
  service and a separate HTTPS site for the test static build.
- A newly generated test signing key (`node server/scripts/generate-signing-key.js`)
  and test key id. Never reuse the live key.
- An operator-approved Hive catalog adapter endpoint, permitted media origins
  and optional token (see [`grommets-grooves.md`](grommets-grooves.md)).
- If live Works submission is wanted for the test deployment, a repo-scoped
  GitHub credential held only by that service (see [`rivet-works.md`](rivet-works.md)).
  A test deployment should generally stay in draft-only Works mode unless a
  test-scoped credential is explicitly provisioned.
- Approval to create the test Pages deployment/tunnel. No live deployment or
  merge is performed by this milestone.

## Test environment setup checklist

1. **Create the test static deployment.** Point a separate GitHub Pages
   branch/site (or static host) at the same codebase with a test-only
   `config.js` copied from [`config.test.example.js`](../config.test.example.js).
   Set `ENVIRONMENT: "test"`, a distinct `APP_ID`, distinct `DISCORD_AUTH`
   issuer/audience/key/return URL, and leave `FOUNDER` empty.
2. **Generate a test signing key outside the repo:**

   ```bash
   node server/scripts/generate-signing-key.js "$HOME/.config/rivet-auth/test-signing-key.pem"
   ```

   Use the printed public key in the test `config.js` and the key path in the
   test env file.
3. **Create a separate test env file** from `server/.env.example`, with:
   `DEPLOYMENT_PROFILE=test`, test `PUBLIC_BASE_URL`/`ISSUER`,
   `TOWN_AUDIENCE` matching the test `config.js` `AUDIENCE`, test
   `DISCORD_CLIENT_ID`/`DISCORD_CLIENT_SECRET`, `DISCORD_GUILD_ID`,
   `DISCORD_ROLE_ID`, `DISCORD_REDIRECT_URI`, `ALLOWED_RETURN_URLS` (test site
   only), `TOWN_URL` (test site), test `SIGNING_KEY_FILE`/`SIGNING_KEY_ID`,
   distinct `MATCHMAKING_ROOM_PASSWORD`, and test bot settings.
4. **Discord portal (test application).** Add the test bot, set the
   interactions endpoint to `https://<test-auth-host>/discord/interactions`,
   set OAuth redirect URL to the test callback, and register guild commands in
   the Experimental Laboratory guild only:

   ```bash
   node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/register-commands.js
   ```

5. **Start the isolated test service** (separate port/process from live):

   ```bash
   node --env-file="$HOME/.config/rivet-auth/test.env" server/index.js
   ```

   Use a stable named tunnel or reverse proxy for HTTPS. Temporary tunnels are
   acceptable only for short-lived experiments; OAuth callbacks and bot
   interactions need a stable URL for real playtests.

6. **Health checks** before inviting testers:

   ```bash
   curl -fsS https://<test-auth-host>/health
   curl -fsS https://<test-auth-host>/ready      # profile must be "test"
   curl -fsS https://<test-auth-host>/presence   # aggregate only: {ok,count,ttlSeconds}
   curl -fsS https://<test-auth-host>/auth/keys  # test issuer/audience/key id
   ```

   Confirm the test issuer, audience, key id, guild/role, room material and
   site URL all differ from live. Confirm the live site still serves the
   existing live config and version until a reviewed promotion.

7. **Owner isolation review.** Playtest sign-in with an Experimental Laboratory
   resident, confirm the HUD shows the TEST badge and version/changelog, verify
   a live credential is refused on the test service, and confirm no live
   resident data or private chat is copied into test.

## Disposable fixtures and reset controls (test admins only)

- The Grommet's Grooves kiosk uses **local silent fixtures** and clearly says
  the live Hive integration is inactive unless the test env has an approved
  catalog adapter. No media is copied into the repo or test site.
- Rivet Works is **draft-only** unless a test-scoped GitHub credential is
  configured; submissions go to the fixed `meistro57/Rivet` issues repository
  and are proposals for maintainer review only.
- The **You → Test profile → Reset local test data** control requires a second
  confirmation press and only clears this browser's test save and pending
  destination. It cannot touch live data.
- Restarting the isolated test service clears its in-memory auth sessions,
  presence registry, Works idempotency/rate-limit state and Hive cache. This is
  the supported reset path for test service state; live data is never
  accessible from the test process.
- Do not import live pass links, live refresh tokens or real private chat into
  test fixtures.

## Rollback

- Test is isolated: stop the test service, disable/remove the test site
  deployment or revert its test-only `config.js`, and revoke the test Discord
  bot/application if desired. Live Pages and the live auth service are
  unaffected.
- For a test-only problem with Discord mode, setting the test `config.js`
  `DISCORD_AUTH.ENABLED: false` returns that deployment to the standalone
  invite flow (with its own test founder/keys), or take the test site down.
- If a test service signing key is suspected exposed, generate a new test key
  and remove the old key from the test env; live keys are separate.

## Promotion workflow and manual steps

1. Issue → branch/PR in `meistro57/Rivet`.
2. Automated tests: `cd server && npm test` (includes Mission 01–04 checks).
3. Human/AI test deployment to the Experimental Laboratory site/service.
4. Playtest in the Experimental Laboratory guild; use Rivet Works in draft or
   test-scoped mode for feedback; review in-town reports manually.
5. Fix and retest; complete browser smoke checks in
   [`mission04-playtest.md`](mission04-playtest.md).
6. **Reviewed** merge/release by the owner (no automatic merge/deploy from
   resident feedback or agents). This milestone does not merge or deploy.
7. Live deployment: update the live Pages build and, only if the release
   requires server changes, update the live service env/service separately with
   live credentials. Run live smoke checks and verify `/ready` still reports
   profile `live`.

Owner-controlled/manual steps: creating Discord apps/guild roles, DNS/tunnels,
Pages deployments, signing key generation, service env provisioning, GitHub
credential provisioning, and promotion to `main`/live.

## Promoting v0.7.0

> **Merging to `main` publishes the static site** wherever GitHub Pages deploys
> from `main`. Treat the merge as the live client release.

**Client.** The v0.7.0 features are opt-in and stay off until enabled in
`config.js`, so merging alone publishes the code without turning on microphones,
races or the cavern in live. Enable them first in the test config, then in live
when approved:

```js
FEATURES: { CAVERN: true, RACES: true, VOICE: true },
```

Older v0.6.0 tabs ignore the new messages, so ask people to reload.

**Service.** The client works against the v0.6.0 service. Updating the service adds
the Cloudflare rate-limit option and stops the needless world-store writes. A
restart clears in-memory sessions, so everyone signs in again.

1. Put the candidate on the isolated test site and service first, and run the
   playtest below.
2. If the live service sits behind a Cloudflare tunnel on the same machine, set
   `TRUST_PROXY=cloudflare` in the live env file and keep `HOST=127.0.0.1`. If
   `cloudflared` runs on another host or in its own container network, the header
   is deliberately ignored and everyone keeps sharing one limit.
3. Restart the service, then check `/ready` still reports profile `live`.

**Playtest on real devices** (not covered by the automated run): a phone and a
desktop in voice with real microphones, one person on mobile data, and one Discord
sign-in through the real test application.

**Rollback.** Switch off a single feature in `config.js` without reverting code:

```js
FEATURES: { CAVERN: true, RACES: true, VOICE: false },
```

Or remove the `FEATURES` block to turn all three off. To undo the whole release,
revert the merge commit. No stored data changes format: v0.6.0 ignores the new
keys in the browser save, and the world store is untouched.
