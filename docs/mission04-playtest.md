# Mission 04 owner deployment and playtest checklist

Mission 04 coordinates issues #26 (isolated Experimental Laboratory), #23
(Grommet's Grooves), #25 (Rivet Works) and #27 (staged delivery) targeting
**v0.5.0**. Live `config.js` is intentionally unchanged; nothing is merged or
deployed by this work.

## Reviewable slices in this milestone

1. **Isolation/profiles**: `ENVIRONMENT`/profile helpers, TEST HUD badge,
   `config.test.example.js`, server `DEPLOYMENT_PROFILE`, separate env
   documentation, cross-profile credential/guild isolation tests, test-only
   local reset control.
2. **Storefront navigation engine**: stable attraction registry, world
   storefront signs/speakers/kiosk stands, clickable/tappable map pins,
   Places list, selected POI card, waypoint arrow/distance/line, arrival and
   cancel, nearby E/tap prompt, accessible focus-trapped modal, deep link
   `#poi=<id>` (including through Discord login), `/rivet map` and `/rivet goto`.
3. **Grommet's Grooves**: Hive read-only adapter with proofs/cache/media-origin
   allowlist, clearly marked inactive silent fixtures, touch-friendly catalog
   browse/search/sort/refresh, persistent mini-player, opt-in gesture-unlocked
   spatial storefront audio (3 m full → 30 m silent), shared metadata-only shop
   playback with cooldown/conflict/sync/join-in-progress, cleanup out of range
   and sign-out.
4. **Rivet Works**: public repo issue browse/search/refresh, preview/consent
   report form, optional diagnostics and attribution, server-side signed
   submission with fixed repository, validation, mention/markup protection,
   per-resident/global rate limits, idempotency, duplicate suppression, safe
   audit logs, disabled/draft fallback.
5. **Docs/tests/release notes**: this mission docs set, `.env.example`,
   version/changelog updates.

## Automated verification

```bash
cd server && npm test
```

The suite now includes Mission 04 files:

- `mission04-profiles.test.js` — test/live isolation, profile config, bot map/goto.
- `mission04-storefront.test.js` — registry/navigation, spatial gain, audio
  load/consent/fade/cleanup, shared playback sync/cooldowns/conflicts,
  StorefrontMusic controller, profile badge.
- `mission04-hive.test.js` — disabled/inactive fixtures, catalog proxy/auth,
  normalization, media allowlist, cache refresh, empty/offline/recovery.
- `mission04-works.test.js` — disabled/read-only, browse/search/filter,
  preview-consent happy path, sanitization/idempotency/audit logs, auth/tamper/
  rotation/expiry rejection, validation/rate limits, outage recovery.
- `mission04-works-client.test.js` — client/server validation, preview body and
  proof digest parity, bounded draft links/errors.

Run the existing v0.4.1 suite through the same command; it remains covered.

## Browser smoke checks (manual)

Serve the repo (`python -m http.server 8000`) or use the test deployment and
open in desktop and mobile/touch profiles:

- Gate/login still works (Discord test mode and standalone invite mode), HUD
  shows version/changelog; test profile shows TEST badge.
- Map pins for Grommet's Grooves and Rivet Works are visible; click/tap a pin →
  card shows name/purpose; Set waypoint shows map line + HUD arrow/distance;
  Cancel clears; walking to the entrance clears on arrival with a toast.
- Approaching a storefront shows `Press E` / `Tap to open`; E or tap opens the
  modal; Tab stays inside, Escape/Close restores movement; no teleport occurs.
- Grommet's Grooves: inactive fixture banner is clear; search/sort/pagination
  work; play/pause/seek/next/prev/volume/stop work; audio is opt-in and gesture
  unlocked; sound Off mutes; walking away fades to silence and unloads; mini
  player persists; sign out stops audio. With two authenticated residents,
  shared metadata syncs, join-in-progress lands near the current position, and
  personal mode stops broadcasting.
- Rivet Works: disabled mode shows draft-only notice and GitHub draft link;
  preview matches title/body exactly; editing invalidates preview; diagnostics
  and attribution are off unless checked; duplicate click does not create a
  second issue; success shows issue number/link; failures clearly say nothing
  was submitted. With test-scoped GitHub config, verify a created issue is
  formatted/sanitized and mention-neutralized.
- Discord `/rivet map` and `/rivet goto` return test-site `#poi=...` links only
  for allowlisted destinations and still require the Rivet role; visiting a
  link signs in and selects the waypoint.
- Performance/graphics presets/diagnostics overlay still work; no rendering
  regressions noted.

## Owner deployment checklist

- [ ] Review slices/tests and the isolation model before enabling anything.
- [ ] Provision Experimental Laboratory Discord test app/guild/role and test
      signing key; fill private test env file ([deployment-profiles.md](deployment-profiles.md)).
- [ ] Deploy test static build with `config.test.example.js` as its `config.js`
      and start the isolated test service on a stable HTTPS hostname.
- [ ] Confirm health endpoints report test profile/audience/key; confirm live
      credential rejected on test and test credential rejected on live.
- [ ] Confirm Hive catalog endpoint/media permissions with Grommet or keep
      fixtures inactive.
- [ ] Confirm Works GitHub credential scope or keep draft-only mode.
- [ ] Playtest in Experimental Laboratory; capture issues/feedback in draft or
      test-scoped Works.
- [ ] Reviewed merge/release to live; live config/secrets untouched until this
      step; run live smoke checks after promotion.

## External blockers to report separately

- Discord test application/guild/role IDs and bot credentials.
- Test HTTPS hostname/tunnel/domain and Pages/test-site deployment approval.
- Test signing key provisioning and key id.
- Authorized Hive library canonical catalog endpoint, approved media origin(s),
  scoped access token (if any) and playback permission confirmation.
- GitHub App/fine-grained credential scoped to `meistro57/Rivet` Issues
  read/write (including token rotation if a GitHub App installation token is used).
