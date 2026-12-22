# CRIT

Arcade circuit races, in two ways with the same rules:

- **CRIT VS BOTS** (GROUP tab): you against seven bots on the circuit
  you pick on the route page (⬆️⬇️ steps through the 12 circuits),
  refereed in your browser.
- **QUICK RACE**: the next open public race, else a new one on a random
  circuit.
- **NEW CRIT RACE** / a CRIT room from the lobby: races with people. Every
  room on a circuit (routes 4-15) is a race; the room server referees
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
  human finished, 60 s after the first human finished, or 3 min after the
  first bot finished (so nobody stalls the race).
- Joining during a race (stage 2): warm-up without items and outside the
  result until the next start.

## Cup

**FLAT CUP, ROLLING CUP, HILL CUP** (GROUP tab): four races in a row,
each against the same seven bots: a **circuit**, a **climb** (one lap,
finish on top, its top is the climb prime), a **stage** (one stretch of
road, start and finish apart, the sprint at the line) and a circuit as
the **final**. A race is about 5 minutes, a cup about 20-25 minutes with
the breaks; the cups get harder by their steepest grade (`CUPS` in
`server/cup.mjs`, tracks in `server/tracks.mjs`; a climb's or stage's
rise over the track is `u`):

| Cup | Circuit | Climb | Stage | Final |
|---|---|---|---|---|
| FLAT | LAKESIDE LOOP (1.2x2, 0.9 %) | DIKE CLIMB (1.2 km, 3 % mean, 4.3 % max) | COAST STAGE (3 km, ±2 %) | BEACH ROAD (0.9x3, 2 %) |
| ROLLING | VINEYARD LANES (1.3x2, 3.3 %) | PINE CLIMB (1.5 km, 5 %, 6.7 %) | VALLEY STAGE (3 km, -2..3.5 %) | MILL ROAD (1.25x2, 4.5 %) |
| HILL | CASTLE CLIMB (1x2, 5.7 %) | SKY SUMMIT (1.5 km, 7 %, 9.2 %) | MOUNTAIN STAGE (3 km, -3..6 %) | QUARRY HILL (1.1x2, 6.6 %) |

The other circuits (CRIT CIRCUIT, FOREST RING, CANAL RING, AIRFIELD LOOP,
RIVER BEND, PARK HILLS) are raced in QUICK RACE and CRIT VS BOTS, where
the climbs and stages can be picked too.

Item boxes lie at 1/8, 3/8, 5/8 and 7/8 of every lap. The idea is the grand prix of kart racers; own rules and
code (`server/cup.mjs`, run by `src/host/crit.ts`).

- **Points** per race, mixed so riders of any strength stay in it: the
  place (10, 8, 6, 5, 4, 3, 2, 1), **help** (a tube that reached a rider
  with a flat +2, a push +1; at most 3) and **effort** (the race's mean
  watts against your own FTP: from 70 % +1, 85 % +2, 95 % +3). The last
  who helps and gives all scores like a passive third. In rooms the client
  sends its share of FTP in the state flags (bits 3-6). Ties in the
  standings go to the better place in the last race.
- **No lives**: every race counts, the cup always goes on to the end (as
  in kart racers). The HUD shows your cup points beside the place.
- **Class**: the setting BOT LEVEL (EASY, NORMAL, HARD).
- Between races the result with the points shows for 8 s, then the
  standings for 8 s; then the next track (H2C TRACK, the cart changes the
  road) with a new warm-up. After the last race the standings say how you
  did (`you win the cup!`, `cup: p3`) and the ride goes on to
  its summary (TRACK 0).

**NEW CUP RACE** (GROUP tab): the rolling cup with people in a public room;
the server referees, scores and changes the track for everybody
([server.md](server.md)). Points and standings as against bots, but no
lives: everybody races every track. Whoever joins later races from the
current track on. After the last race the ride ends for everybody in it.

The new tracks can also be ridden alone from the route list (the bolt
marks a crit track) and opened as race rooms.

**Testing:** `?short=1` in the address makes every race one lap, the
warm-up 3 s and the result 4 s, so a whole cup runs in a few minutes.

## The race HUD

The race cart only draws text the browser writes (H2C.HUD,
`src/host/racehud.ts`), so new wording costs no cart tokens:

- **Top left:** place and field, in a cup your points (`p3/8 14pt`), the
  lap (`lap 2/3`) or the warm-up / start countdown, and your bottles
  (`2 btl`).
- **Middle:** effects with a time-left bar (`turbo! ====`), tacks ahead
  on your lane (`tacks! <>`).
- **Bottom left:** the one bar, `energy` (`tow n` while n riders sit on
  your wheel; yellow, red when cracked), and the action chip (the item
  you hold, or `boost x` with a third of the bar).
- **Centre:** one prompt with the timing bar when it is due: `pump x 40%`,
  `tube! x` or `food! x`; after a press for a moment how it went
  (`miss`, `good`, `perfect!`).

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

## Flats

A flat is repaired, not served as a penalty: you stand, the trainer goes
light. Everybody starts with one spare tube.

- **Pedal on the spot** (cadence ≥ 20 rpm, or power without a cadence
  sensor): the spare tube is in after 10 s; without a spare you patch,
  20 s. After a repair you have 10 s without a new flat.
- **Pump** (timing game): a pointer sweeps over a bar; ❎ / Click in the
  green zone is a good stroke (+8 %), in the orange middle a perfect one
  (+12 %), outside a slip (−5 %); one stroke per 0.35 s. Good pumping
  fixes a tube in 3-4 s.
- **Help by stopping:** each rider stopped within 5 m of you adds 4 %/s.
- **Help by throwing your tube:** riding past a rider with a flat (10 m
  behind to 5 m ahead) with your spare, the bar shows `tube! x`: hit it
  and he gets a tube (a patch job becomes a tube job, +10 %), you get
  500 J of PULL bank and ride on; miss and the tube is lost.
- SHIELD still fixes a flat at once (roadside service).
- **Service motorbike:** whoever rode 45 s without a spare tube (used or
  thrown) gets a new one from the neutral motorbike (`moto: a spare
  tube`); bots too. No item box needed, and no new message: the tube
  count in REPAIR goes up.

Bots stop, pump on their level's skill and sometimes throw a tube (more
often on EASY: good sports).

## Lanes

The road has three lanes (left, middle, right; the idea comes from
pZwift). ← / → or a long press on the Click's +/- switches lanes; in a
race ← / → steer, ⬆️ / ⬇️ shift, as in a ride.
People start in the middle lane, bots spread over all three.

- **Tacks lie on one lane**, the lane of whoever dropped them; only riders
  on that lane run over them. Tacks within 40 m on your lane flash
  `tacks! <>`: switch lanes in time. Leaving their lane in the last 2 s
  before them is a **dodge**: `dodged! +pull`, 250 J of PULL bank.
- **Slipstream by lane:** full behind a rider on your lane, half from the
  next lane, none two lanes over. The PULL bank counts the same way.
- **Pushing:** riding alongside someone on the next lane (within 1.5 m),
  hold ❎ (or the Click's Z) for half a second: you push them on. They
  get power ×1.15 and the trainer 1 % lighter; you give power ×0.85 and
  1 % heavier. Neither of you can switch lanes (so no dodging tacks)
  while it lasts; it ends when you come apart (3 m), after 12 s, at a
  flat or the finish, or with another long press. Bring someone back
  into the bunch after a flat, at a price.
- Bots now and then follow the wheel ahead onto its lane and spot tacks
  on theirs by their level (EASY 15 %, NORMAL 40 %, HARD 75 %), then
  move to a free lane. They do not push (yet).

Wire: state flags bits 1-2 = lane + 1; tacks carry the lane in the top
two bits of their u16 (metres + lane × 16384); GPIO pin 23 is your lane
+ 1 (cart → host), the rider slots carry lane + 1 in bits 6-7 of the
jersey byte.

## ENERGY: one bar

People ride with one bar, the same W′ as the bots (`src/host/energy.ts`),
relative to their own FTP, so it is the same in ARCADE and REAL: 18 kJ at
the reference FTP (about a puncheur's), draining above FTP, refilling
below (faster the emptier it is, **twice as fast in a slipstream**).
Under 12 % you are **cracked**: the game counts at most 85 % of your FTP
until 40 % is back. Only the game speed: the trainer never gets harder.
Outside the race it only refills.

**BOOST** (❎ with no item) costs a third of the bar: +25 % game power for
10 s (`PULL.boostS`); the host pays it and only then sends USE, the
referee gives a person's BOOST without a bank (`race.use(id, true)`).

Every race starts full with **2 bottles**: 🅾️ (the Click's B) drinks one,
+25 % of the bar in 3 s. In races 🅾️ no longer sizes the HUD. The HUD
shows the bar `energy` (yellow, red when cracked) and `2 btl` under the
place. Bots do not drink; they have their W′ and ride by it. Your host
runs this for you alone, against bots and in rooms alike (H2C ENERGY,
C2H CRIT 9; ENERGY keeps its 4 bytes, the bars byte is 0).

**Feed zone:** once a lap from the second, on the flattest 60 m of the
track (`feedZoneM` in `server/tracks.mjs`), a musette is held out. From
25 m before to 5 m after, the timing bar shows `FOOD! X`: ❎ or the
Click's Z in the green zone (`food! x`) grabs it (a bottle more, at most 2), outside it the musette drops; ride past and it is gone. The
host shows it with the REPAIR message (flag 2) and takes that press as
the grab, so the cart needs no new message.

## Sprint and climb

Every race has an intermediate **sprint** across the line at the end of
lap ⌊laps/2⌋ (the circuit: after lap 1) and, on a track that gets 3 %
steep or more, a **climb** at the top of the lap in the second-to-last
lap (not on LAKESIDE LOOP). The first three across score 5, 3 and 1;
your points are a toast (`sprint: 1st +5`), the winners of others too
(`bolt takes the sprint`). The result names the best of each
(`sprint: bolt 8`, `climb: pixie 5`), the spectator page shows the
leaders live. Sprinters and puncheurs go for the sprint from 300 m out,
climbers for the top from 400 m (`server/rules/primes.mjs`; rooms send
PRIME).

In a cup the points add up over its races. As in the tour there are four
jerseys, shown under the standings after every race (`yellow: you 24`,
`green: bolt 13`, `dots: fern 8`, `white: you 92%`), and after the last
race the most race wins (`wins: bolt 2`):

| Jersey | Who | Badge |
|---|---|---|
| yellow | leads the standings (cup points: place + help + effort) | yellow |
| green | most sprint points | green |
| dots | most climb points | red |
| white | best mean effort over the cup (% of the own FTP) | white |

Everybody keeps the own jersey colour: a holder rides with a small badge
over the helmet (one, the first of yellow, green, dots, white), and the
jerseys you hold are a line in your place tile. The host sends the badges
in the rider slots (byte 4, `Badge` in `src/host/primes.ts`); cup rooms
get the white jersey with the server's CUP message.

## PULL and BOOST

Slipstream is physics: the rider on a wheel (up to 4 m) needs fewer watts
for the same speed; that is there for everybody, people and bots, and
for people it also refills the energy bar twice as fast.

Leading is help: every 30 s with riders on your wheel is a help point in
a cup (`CUP.help.towS`, with tubes and pushes at most 3 a race). The HUD
names the energy bar `tow n` while n riders sit on your wheel (wire:
PULL 0x8b, cart H2C.PULL 0x0c; its bank byte is for the bots).

People pay BOOST from the energy bar (above). **Bots** keep a bank: the
rider in front banks half of the aero watts the rider directly behind
saves (≈ 40 J/s at 40 km/h, up to 1500 J), and USE with no item spends
it all as BOOST, +25 % for bank / 62.5 W seconds (full: 24 s). The
rouleur and the diesel like to pull, and all use BOOST in their final or
to bridge a gap when the bank is full. A held item is always used first.

## Bots

Seven rider types of club racing, each with a body (weight, height: mass
and drag), an amateur FTP and a way of riding. A race is ridden at about
92 % of FTP, more or less by terrain, with a sprint at the end.

| Bot | Type | Body | FTP | W/kg | Rides |
|---|---|---|---|---|---|
| BOLT | sprinter | 82 kg, 183 cm | 282 W | 3.4 | strong on the flat, sprint ×1.6 in the last 350 m, suffers uphill |
| TURBO | rouleur | 78 kg, 186 cm, aero | 268 W | 3.4 | high steady pace on the flat, long sprint |
| PIXIE | climber | 59 kg, 168 cm | 222 W | 3.8 | light, +16 % uphill, slow on the flat and downhill |
| DASH | puncheur | 68 kg, 175 cm | 240 W | 3.5 | kicks on 3-8 % ramps, good sprint |
| FERN | allrounder | 72 kg, 178 cm | 238 W | 3.3 | a bit of everything |
| COG | diesel | 86 kg, 181 cm | 232 W | 2.7 | steady on the flat, slow uphill |
| MOSS | hobby | 70 kg, 172 cm | 182 W | 2.6 | weekend rider |

Physics does most of it: light riders climb, heavy and aero ones roll; the
type adds the rest. On the circuit a human at FTP in ARCADE (3.3 W/kg)
finishes mid-field; the sprinter wins if he is still with the leaders at
the end, which he usually is thanks to the slipstream. They draft each
other and the people. In a race room the field is refilled to 8 before
every start (people replace bots); in events with pens the bots are
stronger or weaker by pen (A ×1.25, B ×1, C ×0.85, D ×0.7). Spectators
and results show their type.

### How they race

Ideas from kart-racer AI (SuperTuxKart's computer opponents: skill levels,
items used for a reason, slipstream seeking, start reaction, dodging,
catch-up), turned into bike racing; own code.

- **W′** (anaerobic capacity: sprinter 22 kJ … hobby 9 kJ): above FTP it
  drains, below it refills. Empty means cracked: 85 % FTP until 40 % is
  back.
- **Bunch**: a gap of up to 25 m to the next rider is closed with up to
  +20 % (while W′ lasts); in the wheel (≤ 1.6 m) a bot sits in (-12 %)
  instead of riding past. So groups form and hold.
- **Attacks** by type: climber and puncheur on the climbs, the rouleur
  from afar on the last lap, the allrounder on a climb of the last lap;
  +22 % for 10-20 s. The sprinter and the diesel wait.
- **Items**: after a reaction pause and for a reason: TURBO in the
  sprinter's final, on the climber's climb, or to bridge a 5-40 m gap;
  DRAFT behind a rider; SHIELD when hit or leading (the wind goes for the
  leader); TACKS with someone 3-25 m behind; WIND from behind. Nobody
  holds an item longer than 90 s.
- **Skill** (setting BOT LEVEL, against bots): EASY (×0.92, slow off the
  line, items mostly at random, no dodging), NORMAL (×0.96, mostly
  tactical, dodges tacks 25 %), HARD (×1.1, quick off the line, always
  tactical, dodges 50 %). Race rooms and events ride NORMAL.
- **Rubber band** only against bots alone (CRIT and CUP VS BOTS), so you
  ride with the bunch rather than alone: each bot keeps a spot somewhere
  from 60 m ahead of you to 60 m behind (a new one every 30-60 s) and is
  pushed towards it (free within 10 m of its spot, the full push 120 m
  off). It moves the bot on the road; its watts and W′ stay its own.
  BOT LEVEL sets how: EASY waits for you (up to −60 %) but lets you ride
  away (+20 %), NORMAL both (−55 % / +60 %), HARD does not wait (−15 %)
  but chases you down (+50 %). Attacks still get away for a while. Off
  in the last 500 m: the finish is decided by the watts. Never with
  people or in events, so results stay honest (`RUBBER` in
  `server/crit-bots.mjs`).
- **Pace by your effort** only against bots alone: every 30 s in the race
  the whole field eases off 2 % while your effort (RPE, see
  [play.md](play.md)) is above 8 and presses on 2 % below 5, within
  0.9-1.06 of its watts. A race stays hard but doable, about RPE 6-7
  (`PACE` in `src/host/crit.ts`, `pace` in `server/crit-bots.mjs`).

At about 240 W (ARCADE) you finish about 3rd-4th on EASY, 5th on NORMAL
and 6th-7th on HARD, rarely alone; at 340 W you win on EASY and NORMAL
but on HARD the bunch is still there for the sprint; the sprinter or the puncheur usually wins.

## Items

Item boxes at 1/8, 3/8, 5/8 and 7/8 of every lap; you get one if your
slot is empty, and the first three times per visit a toast says what it
does (`tacks: v = spikes behind you`). Odds depend on your place (front third, middle, back):

| Item | front | middle | back | Effect |
|---|---:|---:|---:|---|
| TURBO | 2 | 3 | 4 | 5 s: power ×1.3, trainer −2 % |
| TACKS | 2 | 1 | 1 | dropped 8 m behind you on your lane for 60 s; the next rider over them on that lane gets a FLAT |
| SHIELD | 4 | 2 | 1 | 8 s immune; also repairs a flat and clears headwind |
| DRAFT | 2 | 3 | 3 | 6 s full slipstream (36 %) |
| WIND | 0 | 1 | 2 | the leader rides 6 s into a HEADWIND |

| Effect | game speed | trainer |
|---|---|---|
| FLAT (until fixed) | you stand | −3 % (light, to pedal on the spot) |
| HEADWIND (6 s) | power ×0.85 | +1.5 % |
| TURBO | power ×1.3 | −2 % |
| BOOST | power ×1.25 | none |
| PUSHED | power ×1.15 | −1 % |
| PUSHING | power ×0.85 | +1 % |

The trainer offset is capped at ±3 %, only applies during the race,
expires with the effect and is off with the setting **ITEM FX = OFF**.
**One action key** (❎ or the Click's Z) does what is due, and the screen
shows only that one prompt: with a flat it pumps, passing a rider with a
flat it throws your tube, else it fires your item, else BOOST from the
pull bank. Held ½ s it pushes the rider alongside.

Tacks show on their lane as a dark strip of spikes until someone rides
over them (or 60 s). Bots wait 1–5 s before using an item, drop tacks only with someone 3–25 m
behind them and keep a shield until they need it.
