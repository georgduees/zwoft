# GPIO protocol v1

The cart and the browser host share the 128 PICO-8 GPIO pins
(`0x5f80`–`0x5fff`, `window.pico8_gpio[0..127]` in JavaScript). Every byte
has exactly one writer: **H** = host (browser), **C** = cart.

Sources of truth: `src/bridge/layout.ts` (host), `cart/lib/bridge.lua`
(cart). Tests: `tests/bridge.test.ts`, `tests/host.test.ts`.

## Layout

| Pin | Size | Writer | Meaning |
|---:|---:|:---:|---|
| 0 | 1 | H | protocol version (`1`); `0` = no host, the cart uses demo data |
| 1 | 1 | H | host tick, increments every poll (liveness) |
| 2 | 1 | C | running cart: 1 menu, 2 ride, 3 summary |
| 3 | 1 | H | flags: 1 trainer, 2 power meter, 4 cadence sensor, 8 heart rate available, 16 mock devices, 32 trainer controllable, 64 Click pod connected, 128 you ride in a slipstream |
| 4–5 | 2 | H | power in W, u16 little-endian, 3 s average |
| 6 | 1 | H | cadence in rpm, 3 s average |
| 7 | 1 | H | heart rate in bpm |
| 8–9 | 2 | H | trainer speed in km/h × 10, u16 LE |
| 10–11 | 2 | H | virtual rider speed from the host physics, km/h × 100, u16 LE (0 when not riding) |
| 12–15 | 4 | C | ridden distance in km as PICO-8 16.16 fixed point (`poke4`), the position shared in group rides |
| 16–17 | 2 | C | road grade in % × 100, s16 LE (two's complement) |
| 18 | 1 | C | trainer mode: 0 off, 1 SIM (grade), 2 ERG (target power) |
| 19–20 | 2 | C | ERG target power in W, u16 LE |
| 21 | 1 | C | scene: 0 menu, 1 riding, 2 paused, 3 summary |
| 22 | 1 | C | virtual gear 1..24 (12 = real grade), 0 = virtual shifting off. In SIM mode the host adds 6 % grade per doubling of the gear ratio (34/34 … 50/11), clamped to −10 … 20 % |
| 23 | | | reserved (cart) |
| 24–25 | 2 | C | watts the cart rides with (measured or demo), u16 LE: input for the host physics |
| 26 | 1 | H | group ride status: 0 off, 1 connecting, 2 in the room, 3 error |
| 27 | 1 | H | other riders in the room |
| 28–63 | 6 × 6 | H | the 6 nearest other riders: id (0 = empty slot), jersey 0–6, distance to you in dm s16 LE (+ ahead), cup jersey badges (bits: 1 yellow, 2 green, 4 dots, 8 white; else 0), cadence ÷ 2 in bits 0–6 and 128 = paused. Group rides: the room; solo rides: the host's companions (ids 200+, `src/host/companions.ts`) |
| 64–95 | 32 | C | mailbox cart → host |
| 96–127 | 32 | H | mailbox host → cart |

Power and cadence only count as measured when flag 1 or 2 is set; values
older than 3 s are dropped (reported as 0).

## Mailbox

Each mailbox region is one frame:

| Offset | Meaning |
|---:|---|
| 0 | `seq` of this frame, 1–255 (wraps 255 → 1), 0 = nothing sent yet |
| 1 | `ack`: the last `seq` received from the *other* region |
| 2 | message `type`; bit 7 set = more chunks of this message follow |
| 3 | payload length (0–28) |
| 4–31 | payload bytes |

Stop-and-wait: the sender writes type, length and payload, then the new
`seq`. The receiver handles a frame whose `seq` differs from the last one it
saw and copies that `seq` into the `ack` byte of its own region. A sender
writes the next frame only after its current `seq` is acknowledged. Long
messages are split into 28-byte chunks.

After `load()` a new cart re-attaches (`br.init`): it treats the host's
current frame as seen, acknowledges it and keeps its own `seq`, so neither
side waits forever or mistakes an old frame for a new one.

Text is ASCII; the host sends lowercase, which PICO-8 renders as its normal
capital letters.

### Cart → host

| Type | Name | Payload | Effect |
|---:|---|---|---|
| 1 | HELLO | cart id | host answers HELLO and re-sends known device states |
| 2 | CONNECT | sensor kind, or 4 for a controller | opens the browser's Bluetooth chooser |
| 3 | DISCONNECT | sensor kind, or 4/5 for controller slot 0/1 | drops the connection |
| 4 | SCREENSHOT | – | host downloads the canvas as PNG |
| 5 | PROFILE | rider kg, height cm − 100, bike kg, trainer difficulty %, FTP / 5, snapshot (0 off, 1 = 10 s, 2 = 30 s, 3 = 60 s), companions in solo rides (0 off, 1 on), then up to 21 bytes ride title | sent by the ride cart at start; feeds the physics and the trainer grade (docs/physics.md), the ride title and the live pictures |
| 6 | EXPORT | format (0 = TCX, 1 = FIT) | host downloads the last finished ride |
| 7 | ROOM | 1 join: route, public (0/1), jersey, code (5–6 chars); 2 leave; 3 lobby | group rides; the host also leaves the room when the menu or summary cart says HELLO |
| 8 | CRIT | 1 start against bots: item effects on the trainer (0/1), fairness REAL (0/1), bot level (0-2); 8 start a cup against bots (same bytes, then the cup: 0 flat, 1 rolling, 2 hill); 9 eat: 0 a bottle, 1 a bar; 2 use the held item (none: BOOST); 3 stop; 4 item effects setting only (race rooms); 5 a pump stroke at a flat, 6 throw your spare tube (timing q: 0 miss, 1 good, 2 perfect) | CRIT ([crit.md](crit.md)); a new cart HELLO stops a race against bots |

Sensor kinds: 0 trainer, 1 power meter, 2 cadence sensor, 3 heart rate;
4 and 5 are the two Zwift Click pods (controller slots 0 and 1).

CONNECT must follow a key press: browsers only open the chooser shortly
after a user gesture. Keyboard keys count, gamepad buttons do not.

### Host → cart

| Type | Name | Payload |
|---:|---|---|
| 1 | HELLO | protocol version, first (1 = first menu-cart boot of this page visit: the cart opens its device page if nothing is paired) |
| 2 | DEVICE | sensor kind, state (0 none, 1 connecting, 2 connected, 3 error), name |
| 3 | TOAST | text (≤ 31 chars), shown as a banner for 2 s |
| 4 | INPUT | controller event: 1 shift up, 2 shift down, 3 lane right, 4 lane left, 5 Y, 6 Z |
| 5 | ROOM | status (0 off, 1 connecting, 2 in, 3 error, 4 invite from the page link), room route, your id, code | after joins and status changes; INVITE goes to the menu cart |
| 6 | LOBBY | count, then per room: route, riders, code (6 bytes, space padded) | answer to ROOM/lobby, up to 6 public rooms |
| 7 | RIDER | id, jersey, name (up to 8) |
| 8 | RACE | phase (0 off, 1 warm-up, 2 countdown, 3 race, 4 result), seconds left, lap, laps, your place, field size, held item (0 none, 1 turbo, 2 tacks, 3 shield, 4 draft, 5 wind), effect bits (1 turbo, 2 flat, 4 shield, 8 draft, 16 wind) | on every change; in the countdown the cart holds you on the line (distance 0) |
| 9 | RESULT | count, then rider ids in finishing order (0 = you) | when a race ends | a rider joined your room |
| 11 | EVENTS | count, then per event: route, minutes to start (0 now; > 180: 180 + hours), code (6), name (16, capitals) | before every LOBBY |
| 10 | TACKS | count, then race metres as u16 little endian (up to 16) | when tacks are dropped or gone; the cart draws them on the road |
| 12 | PULL | bank % (0-100, for bots), riders on your wheel (the HUD names the bar `tow n`) | on change in a race |
| 13 | REPAIR | flat % (255 = no flat), spare tubes, 1 = you can throw a tube now (2 = the feed zone: the musette is in reach; the throw press grabs it) | on change in a race |
| 16 | ENERGY | your ENERGY % (0-100), bottles, 0 (bars, gone), flags (1 cracked, 2 drinking) | on change in races |
| 17 | DEBUG | 1 = print CPU load (`stat(1)` in %) and Lua memory (`stat(0)` in KB) bottom left | after HELLO when the page has `?debug=1` |
| 18 | STATS | avg, max, NP, kJ, climb m (u16 LE each), W'bal %, best minute (u16), 6 zone shares %, RPE 1-10, load in RPE-minutes (u16) (src/record/effort.ts) | once a ridden second (ride and race cart); reset by HELLO of either |
| 19 | CHART | 64 × watts / 4, then 64 × heart rate (0 = none): the ride in 64 means | to the summary cart after its HELLO |
| 20 | PODIUM | text: the names of the top three of the last race against bots, comma separated, empty for you | to the summary cart after its HELLO |
| 21 | HUD | text: the race tile (place, lap or countdown, kit), the effects and the action chip, blocks separated by `\|`, lines by `\n`, each line's first character its colour (48 + PICO-8 colour); the host writes it from RACE, PULL and ENERGY (src/host/racehud.ts) | races, on change |
| 15 | TRACK | route (0 = the cup is over: the cart ends the ride) | a cup's next race; the race cart changes the road |

## Controllers (Zwift Click)

The host merges both Click pods and writes their buttons into PICO-8's
player 0 button state (`window.pico8_buttons[0]`), so the cart sees them as
ordinary buttons: D-pad → arrows, A → ❎, B → 🅾️. Plus/minus and Y/Z arrive
as INPUT messages: a short plus/minus press shifts, holding it ≥ 500 ms
changes lanes once. The cart keeps INPUT events for one frame
(`br.key(e)`). Bits the host set earlier are removed before new ones are
added, so touch and gamepad input are not overwritten.

Click buttons are not a user gesture for the browser: pairing and sharing
still need a key press, click or tap.

Dropped links (a pod falls asleep, a strap leaves range) are reconnected by
the host in the background without a new chooser (retries after 1, 2, 3,
then every 5 s); meanwhile the device state is "connecting" and its held
buttons are released. Sensors (not the Click pods) are remembered in
localStorage (`zwoft.paired`); after a reload the host reconnects them
through Chrome's `navigator.bluetooth.getDevices()`, once each advertises
(at most 10 s), without a chooser. One that does not answer goes back to
unpaired without a toast. After a chooser closes the host hands the keyboard
focus back to the cart, because the PICO-8 player ignores input once
something outside the canvas had focus.

## Trainer control

The host derives FTMS commands from pins 16–21, at most one per second:
grade changes ≥ 0.2 % (plus a keep-alive every 10 s) while riding in SIM,
target power changes ≥ 3 W in ERG, and a flat road once when the cart is
not riding (menu, pause, summary), which also releases ERG.
