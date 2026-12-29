# Cooperative Public Works (v0.19.0, issue #59)

Cooperative Public Works is a persistent, shared community construction system.
The first project is **The Riveted Step Pyramid**, an original stepped monument
outside town beyond the west houses. Residents mine materials in the Hidden
Cavern, carry them to the site's material delivery station and watch the
pyramid rise for everyone.

The feature is off by default. The live `config.js` is unchanged.

## Turn it on

Client (test deployment only; the live `config.js` stays unchanged):

```js
FEATURES: {
  CAVERN: true,
  MINING: true,        // supplies the mined bag used for deliveries
  PUBLIC_WORKS: true,  // Cooperative Public Works site and panel
  WORLD: { ENABLED: true },
}
```

Server (private env file outside the repository, off by default):

```bash
WORLD_STATE_ENABLED=true
WORLD_STATE_FILE=/var/lib/rivet-test/world.json
WORLD_MINING_ENABLED=true
WORLD_PUBLIC_WORKS_ENABLED=true
# Live promotion needs its own independent switch, off by default:
# WORLD_ALLOW_LIVE_PUBLIC_WORKS=true
# Optional configurable material requirements:
# WORLD_PUBLIC_WORKS_REQUIREMENTS=riveted-step-pyramid/foundation/coal:12,riveted-step-pyramid/foundation/iron:8
```

`WORLD_PUBLIC_WORKS_ENABLED` requires `WORLD_STATE_ENABLED`. Without the
client flag the site, Places entry, prompt, panel and requests do not exist.
Without the server flag the state reports `available: false` and
`reason: "public_works_disabled"` (HTTP 503 on delivery). On the live profile
deliveries return `live_public_works_disabled` (HTTP 403) until the owner sets
`WORLD_ALLOW_LIVE_PUBLIC_WORKS=true` and reviews the deployment.

## 1. The construction site

The site sits at `x: -103, z: -30` on whole ground squares clearly outside the
railway loop, town roads, creek, houses and every existing venue. The venue
only clears trees; it does not dig or reshape the town's terrain mesh, so
roads, railway access and terrain elsewhere are untouched.

- A stone construction pad with a ramp from the entrance and a walkable apron
  around the protected build footprint.
- Two original cranes and scaffolding on the north and south faces.
- A material delivery station with ore bins and a live project noticeboard
  showing stage, percent, remaining materials, acknowledgements and ceremony
  state.
- Four ordered construction stages (`foundation`, `lower-terrace`,
  `upper-terrace`, `capstone`) with visible block clusters that appear as work
  progresses and a metal capstone at completion.
- Completion lights, a halo and a short confetti ceremony (scaled down or
  disabled particles under reduced motion) plus a shared noticeboard notice
  and a toast/bell for nearby residents.

Walk up to the delivery station, noticeboard or site and press **E** / tap the
prompt to open the project panel. Desktop uses the existing kiosk modal; the
panel has responsive layouts and 44 px touch targets on phones.

## 2. Resource economy

Deliveries reuse the existing cavern mining bag and rules (`server/src/mine.js`).
No new currency, real-money economy, payment, or duplicate resource credit
exists.

- Each delivery is one `deliver` action for one material and a bounded whole
  amount (1 to 20 per action).
- The world store applies the bag debit and project credit in one atomic,
  serialized synchronous update and writes the durable snapshot.
- The request carries the resident's mining `seq` and an idempotency key. The
  same key answers with the stored outcome; an old sequence is refused
  `stale_action`; an altered payload under the same key is refused
  `idempotency_conflict`.
- A short bag is refused `insufficient_inventory`; delivering more than the
  recipe still needs is refused `over_delivery`; once a material's requirement
  is full it is refused `material_not_needed`. A refused request changes
  nothing, including the sequence number.
- Two different keys racing with the same sequence spend material once.

### Configurable material requirements

`WORLD_PUBLIC_WORKS_REQUIREMENTS` accepts comma-separated
`projectId/stageId/material:count` entries. Every entry must name a registered
project, stage and material used by that stage, with a whole count from 1 to
10,000. Duplicate entries, unknown names, zero counts and malformed values
fail closed at configuration load without echoing the value. Requirements
are also injectable as `config.world.publicWorks.requirements` in tests.

## 3. Shared construction and privacy

The service view (`state.publicWorks`) is shared by every browser:

```json
{
  "available": true,
  "at": 1800000000000,
  "contract": "rivet-public-works/1",
  "revision": 3,
  "activeProjectId": "riveted-step-pyramid",
  "projects": [{
    "id": "riveted-step-pyramid",
    "completed": false,
    "completedAt": 0,
    "delivered": { "coal": 12, "copper": 8, "iron": 8, "gold": 0, "crystal": 0 },
    "required": { "coal": 12, "copper": 16, "iron": 22, "gold": 4, "crystal": 2 },
    "remaining": { "coal": 0, "copper": 8, "iron": 14, "gold": 4, "crystal": 2 },
    "stages": [{ "id": "foundation", "status": "complete", "materials": {}, "remaining": {}, "percent": 1 }],
    "percent": 0.5,
    "contributors": [{ "name": "Alice", "amount": 28, "lastAt": 1800000000000 }],
    "recent": [{ "material": "coal", "amount": 12, "name": "Alice", "at": 1800000000000 }]
  }],
  "you": { "seq": 3, "bag": { "coal": 0 }, "tokens": 0, "contributed": 28 },
  "rules": { "maxDelivery": 20, "materials": ["coal", "copper", "iron", "gold", "crystal"], "contract": "rivet-public-works/1" }
}
```

- Progress, stage milestones, contributor acknowledgements and completion
  notices persist in `WorldStore` and survive service restarts. Older stores
  without a `publicWorks` block load cleanly with fresh progress.
- Contributors are stored by a short pseudonymous hash. Raw resident ids are
  never stored or shown. A display name is kept only when the resident ticks
  **Acknowledge my contributions with my resident name**; names come from the
  signed credential, never from a request field. A later delivery with the box
  cleared withdraws the name from the contributor list, earlier recent-delivery
  entries and archived project snapshots; opting back in on a later delivery
  works normally. Deleting a profile removes the acknowledgement and hash from
  live state and archived snapshots while keeping aggregate construction
  totals.
- Browsers poll the world service and peers send a rate-limited `works` "look"
  hint after a delivery so everyone sees the same progress quickly. A slow
  poll cannot wind progress backwards. The client also synchronises the mining
  and Public Works bag/sequence views to the later sequence number after every
  poll, mining action and delivery, so one stale view cannot make the next
  action stale.

## 4. Server contract

Endpoint: `POST /world/public-works/act`, using the existing human-only
`rivet-auth-v1|world|...` signed proof over the canonical payload digest.
Agent credentials are refused `agent_scope_denied` (HTTP 403). The request
body is the normal world action envelope with `action: "public-works-act"` and:

```json
{
  "idempotencyKey": "16-to-64-url-chars",
  "seq": 3,
  "act": "deliver",
  "projectId": "riveted-step-pyramid",
  "material": "coal",
  "amount": 4,
  "acknowledge": false
}
```

Responses include `ok`, `duplicate`, `outcome` (project id, material, amount,
completed stages, completion flags, progress, remaining bag and sequence), the
refreshed personal `mine` view and the shared `publicWorks` view. Only exact
documented fields are accepted; unknown fields, invalid materials, amounts out
of bounds and unknown projects fail closed.

Operator controls are test-profile only (`#requireTestMutation` refuses live).
Run them offline with the service stopped and a backup in hand (see the safe
procedure below):

```bash
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/world-admin.js public-works reset --confirm
node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/world-admin.js public-works rollback --confirm
```

Reset stores a bounded snapshot of the previous project state (delivered,
stages, contributors, completion) plus the reset revision before clearing the
project; rollback restores the latest snapshot and bumps revisions only if the
project is still at that reset revision. A rollback is refused with
`rollback_conflict` (HTTP 409) when any delivery happened after the reset, so
materials donated after a reset are never silently overwritten or lost. The
conflicting snapshot stays archived for operator review. Both reset and
rollback write an audit entry with only the operator ref and project id. Each
project keeps up to five snapshots. Receipts are bounded and expire after five
minutes; the mining sequence prevents old requests from applying after that.

### Safe offline operator reset and rollback

`WorldStore` serializes and atomically renames writes within one service
process, but it has no cross-process lock. Running `world-admin.js` against a
file that a live service process still holds in memory can let that process
overwrite the CLI change or let the CLI write from a stale snapshot. Use one
writer at a time:

1. Confirm this is the isolated test or development profile. `world-admin.js`
   refuses the live profile, and the live `config.js` stays unchanged.
2. Stop the auth/world service process that owns `WORLD_STATE_FILE` (and any
   other process, container or supervisor configured to run it). Wait for it to
   exit so no writer remains running.
3. Record status and take a backup outside the repository with private file
   permissions:

   ```bash
   node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/world-admin.js status
   node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/world-admin.js backup \
     --out /var/lib/rivet-test/backups/world-before-public-works.json
   ```

4. With the service still stopped, run the reviewed action and verify it:

   ```bash
   node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/world-admin.js public-works reset --confirm
   node --env-file="$HOME/.config/rivet-auth/test.env" server/scripts/world-admin.js status
   ```

5. Restart exactly one service writer and check `/ready` and the panel progress.

Rollback after a reset is only safe while no resident has delivered new
materials since that reset; otherwise the CLI refuses `rollback_conflict` and
leaves the new donations in place. Do not delete snapshots or hand-edit the
JSON file to force it. If an operator must rewind further after new donations,
stop the service, take a fresh backup, review the earlier backup, and restore
the whole world store with `world-admin.js restore --from <backup> --confirm`
(which creates an automatic pre-restore backup and rewinds all world state,
including mining bags and other world data, to that backup time). Keep backups
outside the static web root and never run two service or CLI writers against
the same store.

## 5. Reusable project engine

`js/public-works-core.js` is a DOM-free, Three-free registry and validation
layer shared by the server, renderer, panel and tests. A declarative manifest
declares:

| Field | Meaning |
| --- | --- |
| `id`, `name`, `kind`, `feature`, `contract`, `version` | Identity and feature gate (`monument`, `bridge`, `tower`, `shop`) |
| `clear`, `protected`, `pad` | Clearing, protected geometry and walkable pad/foundation |
| `build`, `ramp`, `entrance`, `delivery`, `noticeboard` | Geometry anchor, walkable approach and interaction spots |
| `stages` | Ordered stages with material recipes and tier geometry (`half`, `height`, `grid`, optional capstone) |

Pure helpers provide manifest validation, placement validation against town
terrain/rail/roads/other places, static tier collider generation and collision
checks (colliders must stay on the pad and clear the interaction spots and
ramp), stage snapshots, deterministic block lists, capstone geometry, quality
budgets and interaction prompts. Future bridges, towers, shops and monuments
add a frozen manifest and a view builder; the server rules, stages, persistence,
reset/rollback, client delivery panel and validation are reused unchanged.

## 6. Future AI participation (issue #63)

Human credentials are the only accepted proof today. `PUBLIC_WORKS_AGENT_CONTRACT`
(`rivet-public-works-agent/1`) is a frozen, proposed, not-enabled contract for
supervised Grommet mining and delivery:

- status `proposed-not-enabled`, `humanOnly: true`;
- scoped operations `observe` and `deliver-supervised` with capabilities
  `public-works.observe` and `public-works.deliver-supervised`;
- only `deliver` is an allowed action, using existing mined inventory;
- `grants` is all false for `miningAuthority`, `worldMutationAuthority`,
  `inventoryAuthority` and `resetOrRollbackAuthority`;
- human supervision, operator-approved capability, existing mine inventory and
  server revalidation before commit are required.

No agent endpoint, capability or controller permission has been enabled. The
`/world/public-works/act` route remains behind the human-only integration proof
and is covered by the agent scope regression test.

## 7. Verification

Automated coverage lives in `server/test/v190-public-works.test.js` and the
existing agent-scope suite:

- manifest validation for all four kinds and rejection of malformed manifests;
- real-town placement against terrain, rail distance, roads and existing
  places; protected geometry/collider checks; real `Player` walking from the
  entrance up the ramp to the delivery station, noticeboard and back;
- atomic delivery, insufficient bag, over-delivery, stale sequence, duplicate
  concurrent request, idempotency conflict, two-resident concurrency,
  configurable requirements, signed-proof and agent refusal;
- persistence across restart, old-store loading, profile-deletion privacy,
  acknowledgement withdrawal from recent deliveries and archived snapshots,
  operator reset/rollback, rollback conflict refusal with post-reset material
  accounting preserved and audit;
- staged block reveal, collision toggling, animation, completion ceremony,
  reduced motion, quality budgets, responsive panel states and browser client
  retry/race handling, including synchronized mining and Public Works
  bag/sequence snapshots.

Geometry and budget evidence is recorded in
`docs/evidence/v0.19.0/public-works.txt`. Real desktop/mobile browser capture
still requires an operator-run playtest on a machine with Chrome/Playwright
(tools are not repository dependencies); the automated walkability, layout,
responsive CSS and quality-budget checks are the recorded budget baseline.
