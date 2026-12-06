# CRIT

Arcade circuit races, in two ways with the same rules:

- **CRIT VS BOTS** (GROUP tab): you against seven bots, refereed in your
  browser.
- **NEW CRIT RACE** / a CRIT room from the lobby: races with people. Every
  room on the CRIT CIRCUIT (route 4) is a race; the room server referees
  and fills the field up to 8 with bots between races.

- **Referee** `server/crit.mjs`: pure logic (no timers, no I/O, seeded
  randomness), so the same code can run in the browser and on the server.
  The caller moves the riders and reports race distances; the referee
  answers with events (phase, item, hit, finish, use).
- **Bots and circuit** `server/crit-bots.mjs`: the bots, their physics
  (a copy of the host's road-load model, kept equal by a test), the
  slipstream, the circuit's grade and what effects do. Shared by both.
- **Against bots** `src/host/crit.ts`: runs referee and bots in the
  host, writes the rider slots and the RACE/RESULT messages
  ([gpio.md](gpio.md)).
- **Race rooms** `server/rooms.mjs`: referee and bots per room, moved on
  by `rooms.tick()` 5 times a second; each rider gets RACE (their state)
  and RESULT over the room protocol ([server.md](server.md)), USE fires an
  item. The host forwards them to the cart unchanged (your id becomes 0).
- In both, the host turns your effects into a power factor for the game
  speed, the slipstream (DRAFT) and the trainer grade offset, and holds
  you on the line in the countdown.

## Race

CRIT CIRCUIT, 1.6 km with two short climbs, 3 laps, field of 8.

    WARM-UP 20 s → COUNTDOWN 5 s → RACE → RESULT 12 s → WARM-UP …

- Countdown: everybody stands on the line (you are held at distance 0,
  your game speed is 0; your trainer stays in SIM).
- Place: finishers by time, then by distance. The race ends when every
  human finished, 45 s after the first human finished, or 3 min after the
  first bot finished (so nobody stalls the race).
- Joining during a race (stage 2): warm-up without items and outside the
  result until the next start.

## Fairness ARCADE or REAL

Setting CRIT FAIR (OPTIONS):

- **ARCADE** (default): in a race everybody rides the same reference body
  (75 kg, 178 cm, 8 kg bike) with power relative to their own FTP: your
  watts × 250 / your FTP. Equal effort, equal speed, whatever your FTP or
  weight.
- **REAL**: your own watts and body, so W/kg decides, as on the road.

Against bots your setting applies. A race room takes the setting of the
rider who opens it; everybody in it rides that rule (server message RULES).
The bots ride the reference body either way.

## Watching

`watch.html` lists the public rooms; `watch.html#CODE` shows one room live:
the course with everybody on it, standings (gap, lap, speed, W/kg), the
phase and the result. In a room the game shows the spectator link at the
bottom left.

## Recording

A CRIT ride is recorded like any ride, with laps: one for the warm-up,
one per race lap and one after the finish (FIT lap messages, TCX Lap
elements).

## Bots

MOSS, PIXIE, FERN, COG, DASH, BOLT, TURBO ride 84 … 108 % of the
reference FTP (so: of yours), +8 % uphill, a little surge and ease, and a
sprint (×1.3) in the last 400 m, on the circuit's real grade where they
are. They draft each other and the people. Riding at your FTP puts you
mid-field; staying in the bunch matters. In a race room the field is
refilled to 8 before every start (people replace bots).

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

Tacks show on the road as a dark strip of spikes until someone rides
over them (or 60 s). Bots wait 1–5 s before using an item, drop tacks only with someone 3–25 m
behind them and keep a shield until they need it.
