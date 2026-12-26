# Playing Zwoft

What a rider sees and does: the modes, the keys, what the road and the HUD
tell you, and the numbers behind them. Race rules in depth:
[crit.md](crit.md); the physics: [physics.md](physics.md).

Open https://zwoft.startlist.eu/ in Chrome or Edge and press Start. Without
sensors (or with `?mock=1`) a demo rider pedals for you.

## Modes

| Tab | Mode | Length |
|---|---|---|
| TRAIN | a route alone, with companions, or a workout (ERG); RAMP TEST for your FTP | as long as you like |
| GROUP | NEW PRIVATE / PUBLIC RIDE: a group ride (AUSFAHRT) with a room code | as long as you like |
| GROUP | QUICK RACE: the next public race with people, else a new one on a random one of the 12 circuits | about 5 min |
| GROUP | CRIT VS BOTS: one race against seven bots on the circuit you pick (⬆️⬇️ on the route page) | about 5 min |
| GROUP | FLAT / ROLLING / HILL CUP: circuit, climb (finish on top), stage, circuit final against the same bots | about 20-25 min |
| GROUP | NEW CRIT / CUP RACE: a race or cup room with people | as above |
| ME | your rides, FIT/TCX, PICTURE, Strava; profile and settings | |

The three cups differ by their steepest grade: FLAT up to 2 %, ROLLING up
to 4.5 %, HILL up to 6.6 %. Every track is a short circuit (0.8-1.6 km a
lap, 2-3 laps) whose profile rolls up and down; within a cup the easier
track comes first.

In the first races short tips say what a key does when it is useful
(`tip: <> switch lane`, `tip: ride on a wheel = draft`, `tip: x = boost,
1/3 energy`, `tip: z = drink, +25% energy`), each until you have done
it once and in at most three races (`src/host/coach.ts`).

## Keys

| Key (keyboard / Zwift Click) | Ride | Race |
|---|---|---|
| ⬆️ ⬇️ / Click +/- short | shift gear | shift gear |
| ← → / Click +/- held | page the data slot | switch lane |
| ❎ (X, V or M) / Click Z or A | | the action: pump, throw a tube, grab food, fire the item, else BOOST; held ½ s pushes the rider alongside |
| 🅾️ (Z, C or N) / Click B | HUD FULL / MIN / CLEAN | drink a bottle (+25 % energy) |
| Enter or P / Click Y | pause (resume, settings, finish, discard) | pause |

The HUD names the keys by letter: `boost x` means press ❎ (X) for BOOST.
Every timing press (pump, tube, food) shows how it went for a moment:
`miss`, `good` or `perfect!` (pumping: with the tyre's %).
The pause menu lists the keys of the mode you are riding.

AUTOPAUSE (setting, on by default): alone and with a trainer or power meter,
the ride waits when you stand without pedalling for 3 seconds (downhill
you roll on, as on the road); a workout
waits as soon as you stop pedalling for 3 seconds. The first watts go on.
Never in rooms and races. WEEKLY GOAL counts from Monday.

## The road

The road is pseudo-3D (after pZwift): 4 m segments with the route's real
height and bends. What shows the terrain:

- **Elevation:** setting LOOK. ARCADE (default) draws hills 5x higher
  and makes climbs and descents over 2 % wind in serpentines; REAL draws
  them as they are. The trainer always gets the real grade.
- **Effects (LOOK ARCADE only):** on climbs over 5 % the air above the
  horizon shimmers (heat haze). In a race, BOOST and TURBO leave two blue
  afterimages, and on the last lap the camera rushes in over the last
  100 m. LOOK REAL switches all three off.
- **Horizon:** it tilts with the grade. Uphill it sinks and the road
  climbs into the sky, downhill it rises and the road drops away. Past
  160 m the road goes on as a pale ribbon up the hills.
- **Background:** the hills sink as you climb and rise as you drop; the
  high peaks have snow.
- **Curbs** by grade: red/white flat, then yellow, orange, red.
- **Painted grade:** on climbs over 3 % the grade is painted on the
  asphalt every 100 m (`7%`).
- **Climb messages:** 200 m before a climb of 3 % or more over at least
  100 m a toast says `climb in 200m: 300m 5%`; at its top `top! well
  climbed` (`src/host/climbs.ts`).
- **Trainer feel** (setting DIFFICULTY %, RIDE): the speed always follows
  the real grade; the trainer gets grade × difficulty. 50 % (default, as
  in Zwift) makes a 10 % climb feel like 5 %, with room for the virtual
  gears; 100 % feels like outdoors. Descents are halved again, and the
  grade changes by at most 1.5 % a second ([physics.md](physics.md)).
- **Light** (setting LIGHT, AUTO by the clock): noon, golden, dusk,
  cloudy, night with street lamps.

You ride with a white rim so you stand out from the road. Riders on your
wheel and the slipstream show as DRAFT (bottom right, blue).

## The ride HUD

- **Top:** the whole route (you orange), power (W/kg, cadence, watts,
  time in zones), climb (grade, gear, the next km coloured by grade),
  ride (speed, distance, time).
- **Bottom:** the riders just ahead and behind with gaps, and the data
  slot in three pages (❎): HR and RPE, AVG and NP, W'bal and climb.

In races the race HUD comes on top: place, lap, cup points, effects with
a time-left bar, the energy bar (`energy` or `tow n`) and one prompt at a time
([crit.md](crit.md#the-race-hud)).

## Effort (RPE)

The game rates how hard you are going on the Borg scale 1-10
(`src/record/effort.ts`), once a second, smoothed over about 10 s:

- **Heart rate** as a share of your max (60 % → 2, 80 % → 6, 100 % → 10),
  weighed 60 %;
- **power**, the last 30 s as a share of FTP (55 % → 3, 100 % → 8,
  120 % → 10), weighed 40 % (100 % without a heart rate);
- **W'bal:** an emptied W' pushes the rating towards 10.

Your max heart rate is learned from your rides (the highest 10 s mean;
185 until a ride shows one, at least 170). The data slot shows RPE green
up to 4, yellow to 7, red above. The summary shows the ride's mean RPE and
its load (`RPE 6 L180`: RPE-minutes, Foster's session RPE). Against bots
the field eases off when you are above 8 and presses on below 5, so a race
stays at about RPE 6-7.

## Racing: energy and teamwork

Everything here lives in the race; details in [crit.md](crit.md).

- **Slipstream:** right behind a rider on your lane you need much less
  power; from the next lane half as much help, two lanes over none.
- **Energy, one bar:** the yellow `energy` bar bottom left drains above
  your FTP (attacking, riding in the wind, pushing uphill) and refills
  below it, **twice as fast in the slipstream**. Empty means cracked
  (red, at most 85 % FTP counts) until 40 % is back.
- **BOOST:** ❎ with no item: +25 % power for 10 s, costs a third of the
  bar (the chip `boost x` shows when you have it).
- **Drink:** 🅾️ drinks a bottle, +25 % in 3 s; two a race, the feed zone
  once a lap hands out one more (`food! x`).
- **Helping:** throw your spare tube to a rider with a flat (`tube! x`),
  hold ❎ beside a rider to push them back into the bunch, or lead with
  riders on your wheel (`tow 2`: two behind you). All score help points
  in a cup.
- **Items** from the boxes at 1/8, 3/8, 5/8 and 7/8 of a lap: TURBO,
  TACKS, SHIELD, DRAFT, WIND. With ITEM FX ON the trainer feels them.

## Cup points

Per race: place (10, 8, 6, 5, 4, 3, 2, 1), help (tube +2, push +1,
+1 per 30 s leading with riders on your wheel; at most 3) and effort (your mean watts against your FTP: 70 % +1, 85 % +2,
95 % +3). After each race the result explains yours: `you +9 points`,
`place+6 help+2`, `effort+1 70%+`. No lives: every race counts. So a weaker rider who helps and
gives everything can beat a stronger one who rides only for the place.

## After the ride

The summary shows the cards (time, distance, power, effort, energy,
elevation), the
charts and, after a race, the podium. FIT saves the file, STRAVA uploads
it to your own Strava account (each rider signs in once in their own
browser), DONE goes home. Strava's API takes no photos or videos from apps, so
after an upload the start page's "Your rides" opens the ride's Strava kit:
1 PICTURE and 2 VIDEO save or share the ride picture and the time-lapse,
which you then add to the activity in the Strava app (STRAVA ✓ opens the
kit again later). With SNAPSHOT on, the ride page also makes a time-lapse: as a GIF
(messengers) and as an MP4 video for Strava, which takes no GIFs (H.264,
1024 px square, at most 29 s, since Strava keeps a video's first 30 s; add
it in the Strava app). The video needs Chrome or Edge (WebCodecs).

## Testing flags

| Address | Does |
|---|---|
| `?mock=1` | fake trainer, power, cadence and heart rate |
| `?short=1` | races of one lap, warm-up 3 s, result 4 s: a whole cup in minutes |
| `debug.html` | the hardware debug page (raw sensor values) |
