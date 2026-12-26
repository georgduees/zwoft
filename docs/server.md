# zwoft-api (Uberspace)

A small stateless Node service (`server/zwoft-api.mjs`, no dependencies)
at **https://andor.uber.space/zwoft-api**. It keeps no tokens and no rides:
it exchanges Strava's sign-in code for tokens, refreshes them and forwards
FIT uploads, because the Strava client secret must not be in the browser.
The tokens stay in the rider's browser (localStorage). It also runs the
group-ride rooms (AUSFAHRT): riders send their state over a WebSocket, the
server relays it to the others in the room. Nothing is stored; a room lives
while somebody is in it.

| Route | Purpose |
|---|---|
| `GET /health` | `{ok, version, strava}`; the game hides the Strava button while `strava` is false |
| `GET /strava/login?return=URL&nonce=N` | redirect to Strava's consent page (scope `activity:write`); `N`: the page's one-time number (16-64 letters, digits, `-`, `_`; since 0.16.0) |
| `GET /strava/callback` | code → tokens, back to `URL#strava=<base64url json>&state=N`; the page takes the tokens only with the number it sent |
| `POST /strava/refresh` | `{refresh_token}` → fresh tokens |
| `POST /strava/upload?name=&id=` | FIT body, `Authorization: Bearer` → Strava upload (trainer ride) |
| `GET /strava/upload/:id` | upload status |
| `WS /rooms/ws` | group-ride rooms and CRIT races, binary protocol v1 (`server/protocol.mjs`) |
| `GET /rooms` | public rooms for the lobby: `[{code, route, riders}]` |
| `GET /r/:code` | link preview (OpenGraph title, who is riding) that forwards to `…/zwoft/#CODE` |

### Rooms

- **Protocol** (`server/protocol.mjs`, shared with the browser): byte 0 is
  the type. JOIN (version, code, route, jersey, flags: public, CRIT REAL, CUP; name), STATE
  (12 bytes: distance dm, speed, power, heart rate, cadence, W/kg, flags:
  bits 1-2 lane + 1, bits 3-6 power as a share of FTP for the cup's effort
  points),
  LEAVE; the server answers WELCOME (your id, the room's route), PEER,
  GONE, STATE of others (14 bytes) and ERROR (version, full, bad code).
- **Relay with interest management** (`server/rooms.mjs`): clients send
  5 times a second; riders within 300 m get every update, riders further
  away one per second. Up to 50 riders per room.
- **CRIT races**: a room on a crit track (the bolt in the route list) is a race. The
  server referees (`server/crit.mjs`), fills the field to 8 with bots
  (`server/crit-bots.mjs`, ids 200+, announced as PEER, moved 5 times a
  second as PEER_STATE), and sends each rider RACE (phase, seconds left,
  lap, laps, place, field, item, effects) on change and RESULT (ids in
  finishing order) after a race, RULES (fairness of the room, from the
  rider who opened it) after WELCOME and TACKS (positions) on change.
  USE fires your item (none: BOOST); USE [1, q] is a pump stroke at a
  flat, USE [2, q] throws your spare tube. The server sends PULL (bank %,
  riders on your wheel) and REPAIR (flat %, tubes, can throw) on change.
  Rules: [crit.md](crit.md).
- **Cups** (JOIN with the CUP flag on a crit track, since zwoft-api
  0.10.0): the room races the crit tracks in a row, each once. After a
  race CUP (races done, races, over, standings: id + points) and RESULT;
  8 s result plus 8 s standings later TRACK (the next track; the room's
  route changes, the old bots go as GONE and the new field comes as PEER).
  After the last race TRACK 0 and a new cup starts. RULES bit 1 marks a
  cup room. No lives (since zwoft-api 0.14.0): everybody races every
  track; points mix place, help (tube +2, push +1) and effort (from the
  state flags), see [crit.md](crit.md#cup).
- **Primes**: PRIME (sprint/climb, rider id, place, points) to everybody,
  spectators too, when someone crosses a sprint or climb in the points.
- **Dropped connections** (since zwoft-api 0.11.0; group rides since
  0.11.1): if a rider's connection closes without LEAVE on a group ride,
  or during a race they are still racing in, they stay 60 s (`AWAY_S`),
  riding on at their last speed; nobody sees them go.
  The same page reconnecting sends JOIN with the RESUME flag (bit 4) and
  gets its seat back (same id, matched by name and jersey), still in the
  race. Without a return, or outside a race, they leave as before (GONE).
  A reloaded page joins anew.
  In a cup the seat is kept between its races too (since 0.15.0), a
  reloaded page gets it back there, and nobody inherits a leaver's points.
- **Finish order** (since 0.15.0): riders crossing the line, a sprint or a
  climb within the same tick (0.2 s) rank by when they crossed it. Who
  finished and then leaves keeps the place in the result.
  A connection that dies without a close is noticed by silence
  (since 0.12.0): the server closes a rider it has not heard from for
  8 s (`SILENT_MS`; pages send 5 states a second), and the page gives up
  a race room it has not heard from for 5 s and reconnects at once. A
  RESUME also takes over a seat the server still holds when it has been
  silent for a second.
- **Quick race** (since zwoft-api 0.12.0): JOIN with the QUICK flag
  (bit 5) on a crit track puts you into an open public crit race of the
  same fairness (no cup, no event, not full): one about to start first
  (warm-up, countdown, result), else one under way (you warm up until its
  next start), the fuller the better. With none open, your code opens a
  new one (bots fill the field). WELCOME tells the code; reconnects go
  there.
- **Events** ([events.md](events.md)): a room code of a scheduled start
  makes an event room (route, fairness and start from the schedule; a
  crit races once). Results go to RESULTS_FILE, served at /events/results
  and shared via /e/:key.
- **Spectators** (JOIN with the WATCH flag; `watch.html#CODE`): only into a
  room somebody rides in (else ERROR not found), invisible to the riders,
  up to 100 per room, not keeping a room alive. They get WELCOME (id 0),
  every PEER/STATE/GONE, and in a CRIT RULES, TACKS, RACE (the leader's
  lap, no place or item), ORDER (race order, at most once a second) and
  RESULT. When the last rider leaves they get ERROR not found.
- **WebSocket** (`server/websocket.mjs`): own minimal RFC 6455 server side,
  only from Zwoft origins, messages up to 1 KB, ping every 20 s, silent
  connections are dropped after 60 s. Messages to a rider wait up to 25 ms
  and go out together (`FLUSH_MS`).
- **Limits** (since 0.15.0): 1000 connections, 300 rooms, 50 frames a second
  per connection (burst 300), 256 KB unread, 100 MB of request bodies in
  memory. A bad request or an error ends that connection or room, not the
  process.
- WebRTC data channels can later be added as another transport in the
  browser (`src/net/transport.ts`), with this WebSocket as signaling and
  fallback.

Return URLs and CORS are limited to `https://zwoft.startlist.eu`, the old `https://www.duees.de` and the local
dev/preview ports (`ALLOWED_ORIGINS`).

## Deploy

A push to `main` deploys the server together with the site: see
[deploy.md](deploy.md). The systemd user service `zwoft-api` (port 3210)
runs `~/deploy/zwoft/current/server/zwoft-api.mjs`; the web backend
`/zwoft-api` (prefix removed) sends requests to it on every domain of the
asteroid. Its state stays in `~/zwoft-api/`.

## Connect the Strava app (once)

1. Create an API application at https://www.strava.com/settings/api with
   **Authorization Callback Domain** `andor.uber.space`.
2. Put its credentials on the server – not into the repository or a chat:

       ssh andor@kale.uberspace.de
       nano ~/zwoft-api/strava.env      # STRAVA_CLIENT_ID=… STRAVA_CLIENT_SECRET=…
       systemctl --user restart zwoft-api

3. `https://andor.uber.space/zwoft-api/health` then reports `"strava":true`
   and "Your rides" shows a Strava button per ride.

Logs: `journalctl --user -u zwoft-api -f`.
