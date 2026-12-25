# The Hidden Cavern, races and voice (v0.7.0)

All three run peer to peer. None of them needs the world service or any new server setting.

## The Hidden Cavern

- **Way in:** the hatch in the north-east corner of the Experimental Test Plot. Press E (or tap) to climb down, and use the ladder to climb back up.
- **The puzzle:** strike the four crystals in the day's order. The grotto to the west shows the first three, and the lake to the east shows the last two. Each crystal has one to four brass rivets, so colour is never the only clue.
- **Shared state:** everyone works on the same gate. The order comes from the UTC date, so each browser works out the same answer and only believes "the gate is open" when it arrives with the right notes. The gate closes at midnight UTC.
- **Reward:** one Heart Rivet per player per day. The first unlocks the miner's lamp hat.
- **With `WORLD.ENABLED: true`:** the scenario director still decides when the hatch appears, and going down and reading the chalk count as the scenario's discovery and clues. Without it, the hatch is always there unless someone opts out of surprises.

Code: `js/cavern-core.js` (shape, floor, puzzle, no graphics) and `js/cavern.js` (drawing). To change the layout, edit `CAVERN_SHAPES`. The tests walk every room.

While you are underground the town is not drawn at all, using camera layer 1. New town objects added to the scene before `world.useSurfaceLayer()` are covered automatically.

## Races

Courses live in `COURSES` in `js/race-core.js`. A test runs the real movement and collision code around every course, so a change that makes a jump impossible fails the suite. Times are self-reported; only times faster than physically possible are rejected.

## Voice

- Off until a player chooses **Join voice** under **You**. The browser then asks for the microphone.
- The mic track is disabled except while V or Speak is held, and it stops by itself after 60 seconds, on blur, or when the tab is hidden.
- Audio goes only to people who have also joined voice. It is encrypted by WebRTC and nothing in Rivet records it.
- **It is not private.** Everyone in voice receives your audio wherever they stand; the distance fade happens on their side.
- Players on strict networks need a TURN server (`TURN_SERVERS` in `config.js`), the same as for the rest of multiplayer.
