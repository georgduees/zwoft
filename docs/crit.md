# CRIT

Arcade circuit races. Stage 1 (now): you against seven bots in the
browser. Stage 2 (next): races with people in a room, refereed by the
room server.

- **Referee** `server/crit.mjs`: pure logic (no timers, no I/O, seeded
  randomness), so the same code can run in the browser and on the server.
  The caller moves the riders and reports race distances; the referee
  answers with events (phase, item, hit, finish, use).
- **Host session** `src/host/crit.ts`: moves the bots with the same
  physics as you, lets them use items, writes the rider slots and the
  RACE/RESULT messages ([gpio.md](gpio.md)), and turns your effects into a
  power factor for the game speed, the slipstream and a trainer grade
  offset.

## Race

CRIT CIRCUIT, 1.6 km with two short climbs, 3 laps, field of 8.

    WARM-UP 20 s → COUNTDOWN 5 s → RACE → RESULT 12 s → WARM-UP …

- Countdown: everybody stands on the line (you are held at distance 0,
  your game speed is 0; your trainer stays in SIM).
- Place: finishers by time, then by distance. The race ends when every
  human finished, or 45 s after the first finisher.
- Joining during a race (stage 2): warm-up without items and outside the
  result until the next start.

## Bots (fairness ARCADE)

MOSS, PIXIE, FERN, COG, DASH, BOLT, TURBO ride 84 … 108 % of **your**
FTP with your weight and bike, +8 % uphill, a little surge and ease, and a
sprint (×1.3) in the last 400 m. They draft each other and you. Riding at
your FTP puts you mid-field; staying in the bunch matters.

## Items

Item boxes at 200, 600, 1000 and 1400 m of every lap; you get one if
your slot is empty. Odds depend on your place (front third, middle, back):

| Item | front | middle | back | Effect |
|---|---:|---:|---:|---|
| TURBO | 1 | 3 | 4 | 5 s: power ×1.3, trainer −2 % |
| TACKS | 4 | 3 | 1 | dropped 8 m behind you for 60 s; the next rider over them gets a FLAT |
| SHIELD | 4 | 2 | 1 | 8 s immune; also repairs a flat and clears headwind |
| DRAFT | 1 | 2 | 3 | 6 s full slipstream (36 %) |
| WIND | 0 | 1 | 2 | the leader rides 6 s into a HEADWIND |

| Effect | game speed | trainer |
|---|---|---|
| FLAT (6 s) | power ×0.6 | +2 % |
| HEADWIND (6 s) | power ×0.85 | +1.5 % |
| TURBO | power ×1.3 | −2 % |

The trainer offset is capped at ±3 %, only applies during the race,
expires with the effect and is off with the setting **ITEM FX = OFF**.
Fire your item with ⬇️ or the Click's Z button.

Bots wait 1–5 s before using an item, drop tacks only with someone 3–25 m
behind them and keep a shield until they need it.
