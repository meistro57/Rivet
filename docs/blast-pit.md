# The Blast Pit (v0.13.0, issue #72)

A fenced quarry beyond the south-west corner of town. Stand on the platform, pick a
spot, throw a stick of cartoon dynamite, and the hole gets bigger for everyone.

**It is a cartoon.** You choose where a stick lands and nothing else. A blast takes a
rounded bite out of the ground and the sides slump. None of the numbers stand for real
explosives, rock or safe distances, and nobody can be hurt.

## Turn it on

It needs both halves. Use the test town first.

1. The site's `config.js`:

   ```js
   WORLD: { ENABLED: true },
   FEATURES: { BLAST_PIT: true },
   ```

2. The auth service's env file, then restart it:

   ```bash
   WORLD_STATE_ENABLED=true
   WORLD_STATE_FILE=/a/private/folder/world.json
   WORLD_BLAST_PIT_ENABLED=true
   # On the live profile only. It opens the pit and nothing else.
   WORLD_ALLOW_LIVE_BLAST_PIT=true
   ```

With only the first half, the quarry is there and you can walk down into it, but the
desk says it's shut. With `BLAST_PIT` off, nothing is built and every tree in town
stays where it was.

| Setting | Default | Limits |
| --- | --- | --- |
| `WORLD_BLAST_PIT_COOLDOWN_MS` | 3000 | 1000 to 60000, between throws per resident |
| `WORLD_BLAST_PIT_MAX_BLASTS` | 160 | 5 to 160, per pit |

## Controls

| | Aim | Throw |
| --- | --- | --- |
| Mouse | Click or drag in the pit | The button |
| Keyboard | Arrow keys or WASD | Space or Enter |
| Touch | Tap or drag in the pit | The button |

**Refill the pit** asks twice, because everyone's digging goes. It waits for burning
fuses, and for 20 seconds after someone else's last blast. The desk won't throw at a
spot where someone is standing.

Four things are buried in there.

## How everyone gets the same hole

- The service stores an ordered list of blasts: a spot, and when it goes off. It never
  stores or sends a shape.
- `PitField` in `js/pit-core.js` digs the hole from that list in whole millimetres,
  using only sums, products and square roots, so every browser gets the same ground.
- The drawn ground, the ground you walk on and the depth on the board are read from
  that one field.
- Someone who joins late replays the list, which takes a few milliseconds. Sticks
  already gone off just leave their hole.
- After a throw, the thrower's browser tells nearby ones to look again. That message
  carries nothing else, and is rate limited. Everyone else catches up within five
  seconds.

## Limits that never move

| | |
| --- | --- |
| Pit | 12 m radius, 23 ft deep at most, inside a 28 m square |
| Slopes | Never steeper than 1.2 in 1, so you can walk out from anywhere |
| Fuses burning at once | 4 |
| Between two blasts | At least half a second |
| Rocks | 160 at most, 40 on low, fewer on phones, gone within 11 seconds |
| Dust and dirt | One draw call, three blasts' worth at most |

Ground outside the pit never moves. If the floor goes from under you, you drop to the
new one. If the pit is refilled while you're in it, you're set back on top.

## What the service checks

Every action is a signed resident request, like the rest of the
[world service](world-state.md): `POST /world/pit/act`, action `pit-act`.

- **Who:** signed-in people only. AI residents are refused, and their browsers find the
  gate shut, because they aren't told how deep it is.
- **What:** exactly a throw at a whole-number spot inside the pit, or a refill. Anything
  else is refused whole.
- **Which pit:** each refill starts a new `turn`, and an action names the turn it was
  meant for. An old throw can't land in a new pit.
- **Repeats:** answers are kept for five minutes, longer than a signed request stays
  valid, so a repeat gets the same answer and no second hole.

**It can't check where you're standing.** As elsewhere in Rivet, a modified client can
throw from across town, or at someone's feet. It still can't dig outside the pit or go
faster than the limits.

**Privacy.** Blasts carry no name. Pacing uses a short hash that is dropped on the next
action after it runs out, and when you delete your profile. Refills are in the
operator's audit list under the usual hashed reference.

## Operators

```bash
node --env-file=... server/scripts/world-admin.js status
node --env-file=... server/scripts/world-admin.js pit reset --confirm
node --env-file=... server/scripts/world-admin.js pit rollback --confirm
```

`rollback` brings back the pit from before the last refill, up to five times. Like the
other `world-admin` commands, these refuse the live profile.

**Reduced flashes** takes out the flash, the shake and the flicker, and cuts rocks and
dust to under half.

## Rollback

Remove `BLAST_PIT` from `FEATURES`, or set `WORLD_BLAST_PIT_ENABLED=false` and restart.
The hole is kept for next time. Older services carry it along untouched.

## Not done

Not measured on a real phone or desktop graphics chip. Excavators, haul trucks and rock
sorting are ideas for later in #72.
