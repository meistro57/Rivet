# Rivet

A small 3D town you can only enter by invite. It runs in the browser from
GitHub Pages, with no server, no accounts and no build step.

## Put it online

1. In this repository, open **Settings > Pages** and choose **Deploy from a
   branch**.
2. Pick `main` and `/ (root)`, then save. After a minute or two the town is at
   <https://meistro57.github.io/Rivit/>.
3. Open that address, choose **Claim this town** and pick your name.
4. Press **Invite**. Copy the `FOUNDER: "..."` line it shows, put it in
   `config.js` in place of the empty one, and commit. The town is now yours.
5. Under **You**, copy your pass link and keep it somewhere private. It is the
   only way to get your founder pass back if your browser data is cleared.

To run it locally: `python -m http.server 8000`, then open
`http://localhost:8000`. Opening `index.html` as a file won't work.

## What's there

- A town square, shop streets, an elevated train you can ride, climbable
  rooftops and water tower, a creek with a truss bridge, and hills beyond.
- Chat, emotes, a shared football, and a map showing where everyone is.
- 28 golden rivets to find. Collecting them all earns a golden hard hat.
- A 20-minute day and night, the same for everyone. Snow from December to
  February, and a big lit tree in the square in December.

| | Computer | Phone |
|---|---|---|
| Move | W A S D or arrows | Left stick |
| Run | Shift | Push the stick to its edge |
| Look | Click, then move the mouse (or drag) | Drag anywhere |
| Jump | Space | Jump |
| Talk | Enter | Talk |
| Emotes | 1 to 4 | Emote |

## How invites work

Every invite is signed by the person who made it, and every player's pass
traces back, signature by signature, to the founder. Browsers check each
other's passes directly, and send nothing to anyone whose pass fails.

- One invite admits one person, who can then invite others.
- Anyone can remove a person who came in through them. Everyone that person
  invited goes too.
- `MAX_GENERATIONS` and `INVITE_DAYS` in `config.js` set the limits.

### What this can't do

- **The code is public.** Someone could change their own copy and walk around
  an empty town. They can't get into yours, see players or read chat.
- **Used invites are remembered by players, not a server.** If two people use
  the same link and nobody online saw the first one, the second gets in too.
  Send links privately, and remove anyone who shouldn't be there.
- **Expiry is enforced by the visitor's own browser clock,** so treat it as
  housekeeping. Use Cancel to be certain, and stay online long enough for
  another player to receive the cancellation.
- **Players connect directly,** so their browsers learn each other's IP
  addresses. That is how WebRTC works.
- **Some networks block direct connections.** Players behind them need a TURN
  server, set in `TURN_SERVERS`.
- **Matchmaking uses public Nostr relays.** They only see encrypted
  introductions, but nobody guarantees their uptime. `RELAYS` takes your own.

## The files

| File | What it does |
|---|---|
| `config.js` | Settings. The only file you need to edit |
| `js/main.js` | The gate, panels, chat and main loop |
| `js/invite.js` | Invites, passes, cancellations |
| `js/net.js` | Player-to-player connections |
| `js/world.js` | Builds the town, sky and weather |
| `js/train.js` | Track, timetable, cars |
| `js/player.js`, `js/physics.js` | Movement, camera, collision |
| `js/avatar.js`, `js/ball.js`, `js/input.js`, `js/sound.js` | What they say |

`vendor/` holds Three.js, Trystero and noble-ed25519; fonts are Barlow.
Their licenses are in `vendor/LICENSES.txt`.
