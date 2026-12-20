# Events

Scheduled races and rides, the same for everybody: `public/events.json`
is the schedule; the site serves it, and the deploy copies it
next to zwoft-api ([deploy.md](deploy.md)).

```json
{ "timezone": "Europe/Berlin",
  "events": [
    { "id": "hourly-crit", "name": "HOURLY CRIT", "route": 4, "every": "hour", "minute": 30, "fair": "arcade" },
    { "id": "tue-crit", "name": "TUESDAY CRIT", "route": 4, "days": [2], "time": "19:00", "fair": "real", "pens": true } ] }
```

- `days` (0 = Sunday) + `time`, or `every: "hour"` + `minute`; wall clock in
  `timezone`. `route` is the cart's route number (4 = CRIT CIRCUIT).
- `fair`: ARCADE or REAL for crit events (the schedule decides, not the
  first rider). `pens: true` splits the field into pens A–D by W/kg (FTP /
  weight: A ≥ 4.0, B ≥ 3.2, C ≥ 2.5, D below), each pen its own room.
- Every start (and pen) has a room code computed from event id and start
  time (`server/events.mjs`), the same in the browser and on the server.

## In the game

GROUP lists the next start of up to three events within 72 h (IN 41M,
IN 57H, NOW). Joining opens 30 minutes before the start; the race
warms up until the start and goes on the minute: countdown, one race,
result (no next race). Late riders warm up and watch; a room opened after
the start races after the usual 20 s warm-up. Bots fill the field to 8.

## Results

The room server stores every crit event's result (rider names as chosen
in the game, places, times, bots marked) in `~/zwoft-api/results.json`
(last 300). `events.html` shows the schedule (with watch links for
the next starts) and the latest results; `events.html#key` one result,
shared as `https://andor.uber.space/zwoft-api/e/<key>` (a preview page with
the podium in its OpenGraph text).
