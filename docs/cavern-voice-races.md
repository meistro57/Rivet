# The Hidden Cavern, races and voice (v0.7.0)

All three run peer to peer. None of them needs the world service or any new server setting.
They are opt-in and off by default; enable them in `config.js`:

```js
FEATURES: { CAVERN: true, RACES: true, VOICE: true },
```

`config.test.example.js` enables all three for the isolated test town.

## The Hidden Cavern

- **Way in:** the hatch in the north-east corner of the Experimental Test Plot. Press E (or tap) to climb down, and use the ladder to climb back up.
- **The puzzle:** strike the four crystals in the day's order. The grotto to the west shows the first three, and the lake to the east shows the last two. Each crystal has one to four brass rivets, so colour is never the only clue.
- **Shared state:** everyone works on the same gate. The order comes from the UTC date, so each browser works out the same answer and only believes "the gate is open" when it arrives with the right notes. The gate closes at midnight UTC.
- **Reward:** one Heart Rivet per player per day. The first unlocks the miner's lamp hat.
- **With `WORLD.ENABLED: true`:** the scenario director still decides when the hatch appears, and going down and reading the chalk count as the scenario's discovery and clues. A lectern by the ladder opens the town's own record of it. Without the world service, the hatch is always there unless someone opts out of surprises.
- **Test and live:** the daily order is salted with the deployment profile and town audience, so solving it in the test town gives nothing away about the live one.

Code: `js/cavern-core.js` (shape, floor, puzzle, no graphics) and `js/cavern.js` (drawing). To change the layout, edit `CAVERN_SHAPES`. The tests walk every room.

While you are underground the town is not drawn at all, using camera layer 1. Existing town objects and later construction objects/previews are covered automatically.

## Races

Courses live in `COURSES` in `js/race-core.js`. A test runs the real movement and collision code around every course, so a change that makes a jump impossible fails the suite.

**Integrity.** There is no referee server. Every other browser in town watches a run through the runner's own position updates and checks that it began at the line, didn't leave early, passed each gate in order at a speed a person can run, and took about the time claimed. Runs that pass are listed normally. Anything else, including times set before you arrived, is marked "unseen" and always ranks below watched times.

## Voice

- Off until a player chooses **Join voice** under **You**. The browser then asks for the microphone.
- Audio leaves only while V or Speak is held. Letting go disables the track and stops the outgoing packets. It also stops by itself after 60 seconds, on blur, or when the tab is hidden.
- Anyone who leaves town, or is put out by an expired or revoked credential, is disconnected from the microphone at once.
- Audio goes only to people who have also joined voice. It is encrypted by WebRTC and nothing in Rivet records it.
- **It is not private.** Everyone in voice receives your audio wherever they stand; the distance fade happens on their side.
- Players on strict networks need a TURN server (`TURN_SERVERS` in `config.js`), the same as for the rest of multiplayer.

## What this does and doesn't protect against

Rivet is peer to peer, so a resident running modified code can lie about themselves. v0.7.0 limits what that lie can do to everyone else.

| Attempt | Result |
| --- | --- |
| Striking crystals or claiming the heart from elsewhere | Ignored unless their last known position is beside it |
| Flooding cavern or race messages | Limited per sender |
| Wiping puzzle progress with a snapshot | Snapshots can only add progress, and each peer gets one |
| Faking "the vault is open" | Refused without the day's correct notes |
| Taking the heart twice: reload, second tab, or clock turned back | Refused. In a Discord town, moving the clock also invalidates the sign-in |
| Repeatedly starting races to freeze people in place | Limited, only affects people on the start pad, and quitting ignores new starts for 15 seconds |
| Flapping voice on and off to force renegotiation | One new link per person every 2 seconds |

**Known limits.** The puzzle answer is worked out in the browser, so someone who reads the code can work it out too, and can open the vault for everyone. Hearts and the lamp hat are stored in the player's own browser and are cosmetic, like the golden hard hat: someone can edit their own. In a standalone invite town there is no signed credential, so moving the clock forward a day at a time can collect future hearts. A modified client could also move convincingly enough to pass as a real run. Making any of these authoritative needs the world service.

## Checking it

```bash
cd server && npm test
NODE_PATH=/path/to/node_modules node scripts/two-browser.mjs --out evidence
```

The second command, run from the repository root, plays through all of this in two real browsers against a local auth service. Results from the release candidate are in [`docs/evidence/v0.7.0`](evidence/v0.7.0).
