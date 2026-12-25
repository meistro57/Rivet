# Rivet Works — in-town GitHub issue kiosk (Mission 04 / issue #25)

Rivet Works is a walk-up storefront kiosk for residents to browse open issues,
compose a bug/feature/feedback report, preview exactly what will become public,
and explicitly submit it through a narrowly scoped server-side GitHub
integration. Issue text is community input for maintainer review: it never
triggers automatic agent work, code execution, merges or deployments.

## Current status: disabled/draft mode by default

The live `config.js` is unchanged, so `WORKS` is not enabled and the kiosk is
draft-only:

- Browsing shows an inactive notice and a link to the public GitHub issues page.
- Reports can be validated and previewed locally; the only external action is
  an **"Open GitHub draft (not submitted)"** link to a pre-filled
  `https://github.com/meistro57/Rivet/issues/new` page.
- Rivet never claims an issue was submitted unless the server confirms GitHub's
  created issue number and URL.
- The server returns `503 works_disabled` until `GITHUB_WORKS_ENABLED=true`;
  reads work without a token, writes require a server-side token
  (`503 works_not_configured` otherwise).

**Blocker:** the owner must provision a narrowly scoped GitHub credential for
the server (see below) and approve enabling it. No token was invented or added.

## External configuration

Server env only (never in `config.js`, browser code, logs or Git):

| Variable | Purpose |
| --- | --- |
| `GITHUB_WORKS_ENABLED` | `false` by default. |
| `GITHUB_REPOSITORY` | Fixed to `meistro57/Rivet`; any other value fails config validation. No repo selection exists. |
| `GITHUB_TOKEN` | Server-only credential with Issues read/write on **only** `meistro57/Rivet`. A GitHub App installation token or fine-grained PAT works; the service uses it as a bearer token. |
| `GITHUB_API_BASE` | Defaults to `https://api.github.com`; override only for mocks/enterprise proxies (HTTPS required outside localhost). |
| `GITHUB_TIMEOUT_MS` | Upstream timeout (default 5000 ms). |
| `WORKS_RATE_LIMIT_PER_RESIDENT` | Default 5 submissions per window per resident. |
| `WORKS_RATE_LIMIT_GLOBAL` | Default 30 submissions per window globally. |
| `WORKS_RATE_WINDOW_SECONDS` | Default 600. |
| `WORKS_IDEMPOTENCY_TTL_SECONDS` | Default 600; repeated same-key submissions return the original issue link. |
| `WORKS_DUPLICATE_WINDOW_SECONDS` | Default 60; identical content within this window is rejected as a noisy duplicate. |

Static test config (when approved):

```js
WORKS: { ENABLED: true },
```

Recommended credential: a GitHub App installed only on `meistro57/Rivet` with
Issues read/write and Metadata read, or a fine-grained PAT scoped to that single
repository with Issues read/write. The current service reads `GITHUB_TOKEN` at
startup and does **not** mint/refresh installation tokens itself; an operator
must supply/rotate the token or place token minting in front of the service.
That token-minting integration is an external deployment requirement, not
implemented or pretended here.

## Server endpoints

### `GET /works/issues?query=&limit=`

Read-only open issue browse for CORS-restricted town origins. Calls only
`GET /repos/meistro57/Rivet/issues?state=open&sort=updated&direction=desc&per_page=100`,
filters out pull requests, searches title/labels/number in memory, and returns
only sanitized fields: `number`, `title`, `state`, `labels`, `htmlUrl`,
`updatedAt`, plus `repository`, `query`, `count`. URLs must be canonical
`https://github.com/meistro57/Rivet/issues/<n>`; invalid entries are dropped.
Rate-limited per route/client and bounded `limit` (1–20) and query (80 chars).

### `POST /works/issues`

Requires an active current resident credential and fresh proof of possession:

```text
rivet-auth-v1|works-submit|<audience>|<credentialId>|<issuedAt>|<idempotencyKey>|<submissionDigest>
```

- `submissionDigest` is base64url SHA-256 of the canonical submission JSON
  (fixed field order, included in the proof). The server recomputes it from the
  submitted body; mismatch/tampering returns `401 invalid_proof`.
- `idempotencyKey` is 16–64 base64url chars; same resident + key + digest
  returns the previously created issue (`duplicate: true`) without a second
  GitHub call. Same key with different content returns `409 idempotency_conflict`.
- Rotated/revoked/expired credentials are rejected (`invalid_session`,
  `invalid_credential`, `credential_expired`), using the same active-session
  check as presence.
- Only create-issue is implemented: no edit, delete, close, label mutation,
  repository selection, comments or command execution.
- Validation: types `bug`/`feature`/`feedback`; title 4–120 chars; description
  10–4000; optional reproduction ≤2000, expected ≤1000, actual ≤1000;
  diagnostics only when `includeDiagnostics: true` (version ≤40, preset ≤24,
  platform ≤80). Control characters are stripped, whitespace normalized,
  `@` mentions neutralized with a zero-width space to prevent mention spam, and
  the issue body opens with a banner stating it is untrusted resident input for
  maintainer review and triggers no automated work/merge/deploy.
- Attribution is opt-in; when enabled the verified credential display name is
  included with a note distinguishing the reporter from the submitting bot
  account. Without it, the body says anonymous resident. Raw Discord ids,
  resident opaque ids, chat history, tokens, IPs and location are never
  attached automatically.
- Rate limits: per-resident and global fixed windows return `429 rate_limited`
  with `Retry-After`; duplicate content within the window returns
  `409 duplicate_submission`.
- Audit-safe logs: only event codes and created issue number
  (`works_issue_created:321`, `works_submit_failed:<code>`), never title/body
  text, token, credential or resident id.
- GitHub failures map to safe codes (`github_unavailable`,
  `github_auth_failed`, `github_rate_limited`, `github_rejected`) and never
  cache a failed attempt, so an idempotent retry can recover.

## Client kiosk behavior

- Tabs: **Open issues** (search + refresh + labels/status/link) and **New
  report**. All untrusted text is rendered as DOM text nodes (never HTML);
  issue links are validated against the fixed repository issue URL.
- Report form: type, title, description, optional reproduction/expected/actual,
  optional diagnostics checkbox (shows version/graphics preset/platform for
  explicit review before including), opt-in display-name attribution, privacy
  note.
- **Preview report** validates and renders the exact public title and body.
  Changing any field invalidates the preview; **Submit to GitHub** only appears
  after a valid preview and is disabled while a request is in flight (prevents
  duplicate clicks). One idempotency key is generated per preview; retries reuse
  it.
- Success shows the confirmed issue number and link. Disabled/unconfigured/
  offline/error states clearly say nothing was submitted and offer the
  pre-filled GitHub draft link instead.
- Gameplay never depends on GitHub availability.

## Owner setup and test checklist

1. Provision a repo-scoped GitHub credential (least privilege) and put it only
   in the test service env; enable `GITHUB_WORKS_ENABLED` and test `WORKS` when
   ready. Keep the live service/config unchanged until review.
2. Run `cd server && npm test` (covers happy path, idempotency/duplicate
   clicks, validation, unauthorized/tampered/stale/rotated credentials,
   rate limits, GitHub outage/recovery, disabled/read-only behavior, list
   filtering, sanitization, safe logs and client/server preview+digest parity).
3. Browser playtest: browse/search/refresh issues; compose a report with
   mentions/markup in the title/body; verify preview exactly matches the created
   issue, diagnostics stay off unless checked, attribution is opt-in, duplicate
   clicks reuse the same issue, errors never claim success, and the draft link
   works when disabled.
