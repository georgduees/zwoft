# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.11.0] - 2026-12-26

### Security
- Strava sign-in: the page takes an account only from a sign-in it started itself (zwoft-api 0.16.0).

### Added
- The AUTOPAUSE setting works: alone and with a trainer or power meter, a ride waits when you stop, a workout as soon as you stop pedalling.

### Fixed
- WEEKLY GOAL starts at 0 every Monday; it added up all rides so far.

## [1.10.1] - 2026-12-26

### Fixed
- A race room that was gone when its riders came back (all away for over a minute, server restart) could open again as a group ride without bots that never ended, if a guest from a link was back first. It opens as the same race now.

## [1.10.0] - 2026-12-26

### Security
- zwoft-api 0.15.0: malformed requests and floods no longer end or stall the server and its rooms. Limits on connections, rooms, frames, unread data and uploads; an error ends one connection or room.

### Added
- The screen stays on while riding.
- A message when saving the ride fails.

### Changed
- A hidden page or a stopped player pauses the ride; before, it was recorded on with the last watts. The trainer keeps its load.
- Races: riders crossing the line, a sprint or a climb within the same 0.2 s rank by when they crossed. Who finishes and leaves keeps the place.
- Ride and race carts need about a third less CPU per frame; a full race room less than half on the server.
- An unchanged cart is not downloaded again after a release.

### Fixed
- Holding Enter, P or the pause button for half a second opened PICO-8's own menu over the game; RESET CART there threw the ride away.
- The distance in the game fell short (25 km/h rode 23).
- Trainer: after a silence no backlog of old grades; failed commands are repeated; control lost to another app is taken back.
- Bluetooth: a drop while connecting no longer multiplies the reconnects.
- Rooms: a connection that hangs is retried after 10 s; a drop between cup races keeps seat and points; QUICK RACE cannot replace a room; opening an event link again keeps the official result.
- The first visit after a release could run the new page with the old cart.
- A workout on a circuit runs its ERG targets; RPE of long rides; the second ride of a visit has its own title; max heart rate is learned from a single ride per visit; rides under 100 m no longer push out the history.

### Development
- `deploy/ci-check.sh` does not test the same files twice; the release worker checks release branches ahead of `main`.
- Token counter agrees with PICO-8 (it read about 50-70 too low).

## [1.9.0] - 2026-12-22

### Added
- Cup jerseys as in the tour: yellow (standings leader), green (sprints), dots (climbs), white (best mean effort, % of FTP); after the last race the most race wins.
- Holders keep their own jersey colour and ride with a badge over the helmet; your jerseys show in the place tile.

### Changed
- Rider names over the road sit a little higher (room for the badge).

## [1.8.0] - 2026-12-22

### Added
- Six new race tracks: three climbs (finish on top, the top is the climb prime) and three stages (one stretch of road). Tracks can rise over their length (`u`).
- Every cup is now circuit → climb → stage → circuit final (FLAT: DIKE CLIMB, COAST STAGE; ROLLING: PINE CLIMB, VALLEY STAGE; HILL: SKY SUMMIT, MOUNTAIN STAGE). Cup grade labels MAX 4 / 7 / 9 %.
- CRIT VS BOTS can race the climbs and stages too.

### Fixed
- A climb that runs to the line is announced (summit finish).

## [1.7.0] - 2026-12-22

### Changed
- QUICK RACE opens its race on a random one of the 12 circuits (an open race keeps its own).
- CRIT VS BOTS: pick the circuit on the route page (⬆️⬇️, circuits only); before it was always CRIT CIRCUIT.

## [1.6.0] - 2026-12-22

### Changed
- Races: one ENERGY bar instead of PULL and FUEL. It drains above FTP and refills below, twice as fast in the slipstream. BOOST (X with no item) costs a third of it: +25 % for 10 s. Z drinks a bottle (+25 %, two a race, one more from the feed zone); bars are gone.
- Leading with riders on your wheel scores a help point per 30 s in a cup (with tubes and pushes at most 3).
- Bots keep their pull bank internally, so their racing is unchanged.

## [1.5.0] - 2026-12-22

### Changed
- One control scheme for rides and races: ⬆️⬇️ shift, ←→ data slot (ride) or lane (race), ❎ the action (BOOST, item, pump, tube, food; held: push), 🅾️ HUD size (ride) or drink/bar (race), Enter/P pause (PICO-8's own menu stays shut). HUD hints name the letters (`boost x`, `z drink`).
- Resuming from pause no longer fires a held key.

### Added
- Timing presses show how they went for a moment: `miss`, `good`, `perfect!` (pumping: with the tyre's %).

## [1.4.0] - 2026-12-22

### Added
- Heat haze above the horizon on climbs over 5 % (LOOK ARCADE).
- Race: BOOST and TURBO leave two afterimages; the last 100 m of the last lap zoom in.

### Changed
- Token savings for the effects: folded colour constants, precomputed fade patterns, icon names from a string, menu-only messages handled in the menu cart, unused rider fields dropped.

## [1.3.0] - 2026-12-22

### Added
- Pause menu lists the keys (ride: gear, data, HUD; race: lane, action, drink/bar).
- Cup race result explains your points: total, then place, help and effort with its FTP band.

### Changed
- Engine: one shared sort, simpler pause input (race cart 126 tokens free).

## [1.2.0] - 2026-12-21

### Added
- First-race tips as toasts (`src/host/coach.ts`): switch lanes, ride on
  a wheel, boost with a full pull bar, drink and eat, each when it is
  useful, one at a time, until you have done it once (remembered) and in
  at most three races.
- One way to Strava: after an upload the ride's Strava kit opens under it
  in "Your rides": 1 PICTURE, 2 VIDEO (the MP4 time-lapse) and how to add
  them in the Strava app; STRAVA ✓ opens it again.

### Changed
- "Your rides" rows: the ride on one line, its buttons below.

## [1.1.1] - 2026-12-21

### Fixed
- 1.1.0 did not deploy: the browser test looked for one time-lapse
  button and found two (GIF and video). It now clicks each and checks the
  MP4 download too.

## [1.1.0] - 2026-12-21 (not deployed)

### Added
- The ride page shares the time-lapse as an MP4 video for Strava, which
  takes no GIFs: H.264 from WebCodecs, 1024 px square with sharp pixels,
  25 fps, a quarter second per picture and at most 29 s (Strava keeps a
  video's first 30 s). Own MP4 muxer (`src/share/mp4.ts`, fast start).

## [1.0.1] - 2026-12-21

### Fixed
- FIT laps and session carry the total ascent, max heart rate and the
  average and max cadence: Strava showed 0 m elevation for Zwoft rides
  (it takes the ascent from the session on rides without GPS; the
  hardware-test ride had 46 m).

## [1.0.0] - 2026-12-21

First stable release.

### Changed
- Tested with real hardware (smart trainer, heart-rate strap, Zwift
  Click) along docs/hardware-test.md: pairing and reconnect, SIM and ERG,
  shifting, races with items and the pump game, dropped connections, FIT
  and Strava uploads. The docs no longer call Zwoft mock-only.

## [0.39.1] - 2026-12-21

### Added
- docs/play.md: how to play (modes, keys, what the road and the HUD
  show, effort/RPE, slipstream, pull, fuel, helping, cup points, testing
  flags); docs/hardware-test.md: the checklist before 1.0.

### Changed
- Docs brought up to date: README status, PLAN milestones, crit.md (race
  HUD, bots paced by your effort, `?short=1`, no lives), server.md (state
  flags with effort, mixed cup points).

## [0.39.0] - 2026-12-21

### Added
- Climbs over 3 % have their grade painted on the asphalt every 100 m,
  in the grade's colour.
- The background hills sink as you climb and rise as you drop (by the
  route's altitude); the high peaks are snow-capped.

### Changed
- The engine's duplicate grade function is gone (the road's gm serves the
  hud and the trainer); the race kit panel and the start crowd are drawn
  with fewer tokens.

## [0.38.0] - 2026-12-21

### Added
- The horizon tilts with the grade: uphill it sinks (you look up the
  road), downhill it rises (the sky is drawn 12 rows lower into its buffer
  and slides +-10 rows).
- The road far ahead (160-360 m) as a ribbon: it winds up the hills.

### Changed
- The race HUD's pump/tube prompt, the kit bars' names (PULL/TOW, FUEL) and
  the tacks warning come from the host (HUD blocks 4-5, warning in the
  effects); the race cart has 126 tokens free.

## [0.37.0] - 2026-12-21

### Added
- Climb messages (src/host/climbs.ts): 200 m before a climb of 3 % or more
  over 100 m a toast says "climb in 200m: 150m 5%", at its top "top! well
  climbed"; every lap, in rides and races. No cart tokens.

## [0.36.0] - 2026-12-21

### Added
- Mixed cup points: place (10-1) + help (tube to a rider with a flat +2,
  a push +1, at most 3) + effort (mean race watts against your own FTP:
  70 % +1, 85 % +2, 95 % +3), so riders of any strength stay in it. Race
  rooms count it too (share of FTP in the state flags, bits 3-6).
- The race HUD shows your cup points beside the place ("P3/8 14PT") and a
  time-left bar after timed effects ("TURBO! ===").
- A white rim around your rider: it stands out from the road.

### Changed
- No lives in cups: every race counts and the cup goes on to the end.
- The race kit panel names its bars: PULL (TOW n while towing) and FUEL.
- Cup room results show each rider's points of the race with the bonus.

## [0.35.0] - 2026-12-21

### Added
- PICTURE in "Your rides": the ride picture (dashboard with the last game
  shot) to save or share. Strava's API takes no photos from apps like this,
  so after an upload the page says how: add it to the activity in the
  Strava app.
- `?short=1` for trying things out: races against bots one lap, warm-up
  3 s, result 4 s (a cup in about 10 minutes). Race rooms stay as they are.

### Changed
- The pictures (share card, dashboard, link preview) say
  ZWOFT.STARTLIST.EU instead of DUEES.DE/ZWOFT.

## [0.34.0] - 2026-12-20

### Added
- Against bots the field follows your effort: every 30 s in the race the
  bots ease off 2 % while your RPE is above 8 and press on 2 % below 5
  (90-106 %); a cup keeps the pace from race to race.

### Changed
- zwoft-api 0.13.0 (the cup tracks and laps of 0.29.0 in race rooms).

## [0.33.0] - 2026-12-20

### Added
- Calculated effort (src/record/effort.ts): RPE 1-10 from heart rate (share
  of the max), 30 s power (share of FTP) and W'bal, smoothed over about
  10 s; power and W'bal alone without a heart rate. HUD page 1 shows HR and
  RPE (green to 4, yellow to 7, then red); the summary shows EFFORT: the
  ride's mean RPE and its load (RPE-minutes, Foster's sRPE).
- The max heart rate is learned: the highest 10 s mean of all rides (from a
  sensor, kept in the browser), 185 until one is known, never below 170.

### Changed
- HUD pages: HR/RPE, AVG/NP, W'BAL/UP (KCAL left: the summary has ENERGY).
- STATS carries RPE and load (22 bytes); the summary EFFORT card replaces
  MAX POWER.

## [0.32.0] - 2026-12-20

### Changed
- The race HUD text comes from the browser (H2C.HUD 0x15,
  src/host/racehud.ts): place, lap or countdown, bottles and bars, the
  effects and the action chip; the race cart only draws the lines. 195
  tokens free in the race cart (was 127).

## [0.31.1] - 2026-12-20

### Changed
- The cart export packs for tokens: calls with 4+ plain numbers read them
  from one string, rows of literal assignments become one. The race cart
  has 127 tokens free (was 103); the sources stay plain.

## [0.31.0] - 2026-12-20

### Added
- Setting LOOK (DISPLAY): ARCADE (default) draws elevation 5x with
  serpentines from 2 %; REAL draws the road as it is, with gentle bends
  only. The trainer gets the real grade either way; the grade-coloured curbs
  stay in both.

### Changed
- The menu remembers the last route in cartdata slot 63 (59 is the flag of
  the new setting); the route list starts on PIXEL PARK once after the update.

## [0.30.0] - 2026-12-20

### Changed
- Climbs and descents read at a glance: the road's elevation is drawn 4x
  (arcade; the trainer keeps the real grade), and the curbs take the grade
  colour of the HUD profile: red/white when flat, yellow from 3 %, orange
  from 6 %, red from 9 %, so a climb shows far ahead.
- Serpentines: over 3 % the road winds in tight bends left and right.
- scripts/screens.mjs: ROUTE, SHOTS and DEBUG for route, extra ride shots
  and the CPU overlay.

## [0.29.1] - 2026-12-20

### Changed
- One action key, one prompt: V (or the Click's Z) pumps a flat, throws a
  tube to a rider with a flat, fires your item or BOOST, in that order, and
  the screen shows only the prompt for what it does now (no item chip while
  the pump or tube game runs).
- Picking up an item says what it does (`tacks: v = spikes behind you`),
  the first three times per item and visit, against bots and in rooms.

### Fixed
- docs/crit.md: item boxes lie at 1/8, 3/8, 5/8 and 7/8 of every lap.

## [0.29.0] - 2026-12-20

### Added
- Three cups against bots instead of one: FLAT CUP (up to 2 %), ROLLING CUP
  (up to 4.5 %) and HILL CUP (up to about 6.5 %), four circuits each, the
  easier one first. A race is 2-3 km (about 5 minutes), a cup about 20-25
  minutes.
- Eight new circuits with their own skyline and roadside: CANAL RING,
  AIRFIELD LOOP, BEACH ROAD, VINEYARD LANES, RIVER BEND, PARK HILLS, MILL
  ROAD, CASTLE CLIMB (also to ride freely from the route list).

### Changed
- Shorter races on the old circuits: CRIT CIRCUIT and LAKESIDE LOOP 2 laps,
  FOREST RING 1.3 km (and no step at the line), QUARRY HILL 1.1 km and
  less steep (6.6 % instead of 8.6 %), 2 laps each.
- Cup race rooms with people race the rolling cup.

## [0.28.0] - 2026-12-20

### Added
- Every route has its own skyline in front of the hills, the fastest
  parallax layer: city with cranes (Harbor, Crit), snowy peaks (Summit),
  forest (Pixel Park, Lakeside, Forest), cliffs (Quarry).
- Roadside things far ahead use small drawn versions (Out Run style): sharp
  instead of shrunk to noise, so they show up to the horizon again.

## [0.27.0] - 2026-12-20

### Added
- The podium names the bots on the steps (H2C.PODIUM 0x14 from the host)
  and a short fanfare plays when you are on it (sound on).

## [0.26.0] - 2026-12-20

### Added
- Race podium: after a race the summary opens on 2nd, 1st and 3rd on their
  steps, you jumping in your jersey if you made it, with confetti; your
  place and the field below.
- Home and route pages: far and near hills drift behind the route profile.

### Changed
- Race cart: the start/finish gantry and the tacks are sprites now, which
  frees tokens for later race fixes (275 free).

## [0.25.0] - 2026-12-20

### Added
- A little rider rolls over the route profile on the home and route pages.
- LEVEL UP! bounces on the summary when a ride crosses a level.
- You rock out of the saddle when you sprint.

### Changed
- Cartoon look: riders have an outline, clouds are puffy outlined sprites,
  the near hills and the route profiles have a rim.

## [0.24.0] - 2026-12-20

### Added
- Sun by the time of day (high at noon, low and gold in the evening, red at
  dusk), a crescent moon at night, and a lens flare when the road runs into
  the sun.
- Dust off your wheels when you fly, sparks in the slipstream, confetti on
  the summary after a ride of 1 km or more.
- Race hits (a new item or effect) jolt the road and hold the frame a moment.
- Menu pages slide in; buttons give under the press; the watts readout runs
  to its new value.

## [0.23.0] - 2026-12-20

### Added
- Sensors paired before a reload connect again on their own, without the
  device chooser (Chrome with `getDevices`). Unpairing forgets them.

## [0.22.1] - 2026-12-20

### Changed
- A far, hazy ridge behind the hills gives the horizon depth.

### Fixed
- Roadside things far ahead no longer show as pixel noise at the horizon.

## [0.22.0] - 2026-12-20

### Changed
- Settings come in groups with headings: PROFILE, RIDE, DISPLAY.

### Added
- The summary has a button row like Zwift's: FIT (download), STRAVA
  (upload right from the game, with toasts; connect Strava once on the
  start page) and DONE. Up/down picks, X does it; the ramp test FTP is
  taken with O.

## [0.21.0] - 2026-12-20

### Added
- Surface and wind per route in solo and group rides: rolling resistance
  (gravel on QUARRY HILL, rough forest road) and a wind that turns between
  head- and tailwind along the road (open HARBOR FLATS the windiest). Both
  change the speed and go to the trainer (FTMS simulation with wind and
  Crr); a toast announces long head- and tailwind sections. Races stay calm.
- The trainer grade moves at most 1.5 % a second, so crests and sudden
  ramps come in smoothly.

### Changed
- The demo rider (no sensors) lives in the browser: it fills in the power,
  cadence and heart rate no sensor delivers, and the carts take all three
  from the host. A trainer that reports 0 rpm while you push gets the
  cadence from speed and gear. Race cart: 738 tokens free.

## [0.20.1] - 2026-12-20

### Fixed
- A ride finished in its first second (or without the browser) no longer
  shows and saves the summary's demo ride (2.5 km, 15 min) as yours.

## [0.20.0] - 2026-12-20

### Changed
- The summary's power and heart rate charts come from the browser (new
  message CHART: the ride in 64 means); the ride and race carts no longer
  log the ride themselves. The race cart has 578 tokens free (173 before
  0.20.0).

### Changed
- The browser computes the ride's numbers (new message STATS, once a ridden
  second): average, max, real normalized power (it was the average x 1.06),
  energy, climbing, W'bal after Skiba (W' 20 kJ, CP = FTP), zone shares and
  the best minute, which the ramp test now takes for its FTP.

### Changed
- The cart export also drops unused `local function`s and field functions
  only named under another table (`br.on` keeps no `ui.on`): the race cart
  has 381 tokens free instead of 173. A test checks that no cart calls a
  function the export dropped.

### Changed
- Other riders wear helmets in different colours, not all white.

## [0.19.0] - 2026-12-20

### Added
- Ramp test like Zwift's: 1 min steps of +6 % FTP up to 180 %, ride
  until you cannot hold it and FINISH from the pause menu. The summary
  offers 75 % of the best minute as the new FTP (down arrow sets it),
  once the ramp ran 3 steps past the warm-up.

### Changed
- Races: item boxes are sprites that bob above the road, and a crowd
  stands on both sides of the finish line.

## [0.18.0] - 2026-12-20

### Added
- First start, like Zwift's onboarding: a YOUR RIDER page (weight,
  height, FTP, jersey, unit) comes before the devices page. O skips it;
  it shows once (cart save slot 62), and not for riders who already set
  their weight or FTP.
- While a sensor or the room reconnects during a ride, a red banner says
  so (`TRAINER: CONNECTING...`) until it is back, instead of a 2 s toast.

## [0.17.0] - 2026-12-20

### Changed
- Race look: red/white curbs and grass bands every 4 m (dithered, so they
  fit every light mood) give a sense of speed; riders cast a shadow.
- Race HUD: tow, slipstream bank, energy and the item sit in one panel
  bottom left instead of floating over the road; bottles and bars read
  `2BTL 2BAR` in the place/lap panel.

### Fixed
- Browser tests wait for the page script before pressing Enter (the
  release worker's slower ARM cores made them flaky).

## [0.16.1] - 2026-12-20

### Fixed
- Rider names on the road no longer pile up into unreadable text: only the
  two nearest riders ahead are named, with a shadow, never on top of each
  other.
- GROUP and ME tabs: the hint text no longer runs into the tab bar (ME
  says V RECENT RIDES above it).

### Added
- `?debug=1`: every cart prints its CPU load and Lua memory bottom left
  (DEBUG message 17), to measure before optimising.

### Changed
- The race cart has no settings page any more (its pause menu is RESUME,
  FINISH, DISCARD): that frees about 400 of its 8192 tokens for the next
  graphics work.

## [0.16.0] - 2026-12-20

### Added
- QUICK RACE (GROUP tab, first row): one press, and you race. The server
  puts you into an open public crit race (one about to start first) or
  opens a new one that bots fill until people come (zwoft-api 0.12.0).

### Fixed
- On group rides a short connection drop keeps your seat too; the others
  no longer see you leave and join again (zwoft-api 0.11.1).
- A connection that dies silently (Wi-Fi gone, no close) is noticed in
  seconds instead of after a minute or more: the page reconnects after
  5 s without a word from a race room, the server lets go after 8 s
  (zwoft-api 0.12.0).

## [0.15.1] - 2026-12-20

### Fixed
- Release worker: a browser test gets one retry, so a slow cart boot on
  the shared ARM cores does not stop a release (0.15.0 was held back by it).

## [0.15.0] - 2026-12-20

### Changed
- New address: https://zwoft.startlist.eu/ on the same Uberspace host as
  zwoft-api. zwoft-api allows the new origin and links back to it (the old
  www.duees.de stays allowed).
- Deploy without GitHub Actions and Pages: a push to `main` is checked by a
  release worker on the OCI host (typecheck, unit, e2e) and built and
  switched on Uberspace with an automatic way back (`docs/deploy.md`,
  `deploy/`). The scripts `deploy-api.sh` and `deploy-site.sh` are gone.
- Rubber band against bots (CRIT and CUP VS BOTS): the bots keep spots
  around you, so you ride with the bunch instead of alone (at 160-340 W
  alone 1-48 % of the race instead of 70-95 % at the edges). It moves
  them on the road, not their watts; EASY waits for you, HARD chases you
  down; off in the last 500 m.

### Fixed
- A short connection drop no longer throws you out of a race: the server
  keeps you racing at your last speed for up to 60 s, and the page's
  automatic reconnect gets your seat back (zwoft-api 0.11.0, JOIN flag
  RESUME). Before, you came back as a new rider waiting for the next race.

## [0.14.0] - 2026-12-07

Milestones 0.13 (road, light moods, cups) and 0.14 (race craft) in one
release; there is no 0.13.0. zwoft-api 0.10.0: cup rooms and PRIME.

### Added
- Pseudo-3D road: curves, real hills and crests that hide the road and
  riders behind them; sky, clouds and hills turn with the road.
- Light moods (setting LIGHT): NOON, GOLDEN, DUSK, CLOUDY, NIGHT, or AUTO
  by the clock (golden from 17:00, dusk from 19:00, night from 21:00 to
  6:00). Only the scene is recoloured; the HUD stays as it is. At night
  street lamps light the road every 20 m.
- CUP VS BOTS (GROUP tab): the four crit tracks in a row against the same
  seven bots, points per race (10-8-6-5-4-3-2-1), 3 lives (5th or worse
  costs one and the race again), BOT LEVEL as the class; result and
  standings between races, the cart changes the road (TRACK message).
- Three crit tracks: LAKESIDE LOOP (flat), FOREST RING (rolling) and
  QUARRY HILL (steep), each with its own roadside; ride them alone from
  the route list (now scrolling, crit tracks marked) or as race rooms.
- NEW CUP RACE (GROUP tab): a public cup room with people; the server
  races the tracks in a row, scores them and changes the track for
  everybody (no lives). zwoft-api 0.10.0: cup rooms (JOIN flag CUP,
  messages CUP and TRACK, RULES bit 1), races on the new tracks.
- ENERGY in races: the bots' W′ model for people, relative to your FTP;
  empty means cracked (the game counts 85 % FTP until 40 % is back, the
  trainer never gets harder). Each race starts with 2 bottles (❎ tap:
  quick, little) and 2 bars (❎ held: slow, a lot); the HUD shows the bar
  and the kit.
- Feed zone: once a lap from the second, on the flattest stretch, grab
  the musette with the timing bar (`FOOD! V`) for a bottle and a bar.
- Sprint and climb: an intermediate sprint mid-race and a climb at the
  top (where the track climbs), 5-3-1 points for the first three, the
  winners in the result and live on the spectator page; sprinter,
  puncheur and climber bots go for them. zwoft-api 0.10.0 sends PRIME.
- Jerseys in cups: the sprint and climb points add up over the races;
  the standings name the holders of the green (sprint) and dots (climb)
  jersey.
- Service motorbike: 45 s without a spare tube and the neutral motorbike
  brings a new one (bots too).

### Changed
- In races ❎ eats and drinks instead of paging the data slot.
- Exported carts drop the functions they never call (300-530 tokens each).
- The cart's routes and settings are data strings (about 170 tokens
  less in every cart); item
  boxes lie at 1/8, 3/8, 5/8 and 7/8 of a lap on every crit track.

### Fixed
- Distances round instead of cutting off: CRIT CIRCUIT shows 1.6 km, not
  1.5 km (fixed-point 1.6 is 1.59998).
- Result and cup panels fit the cart's tile: long names are cut
  (`ALEXAND.`), a long room result is shortened so the sprint and climb
  lines stay and you are always in it, and a panel too tall for the
  screen moves up instead of running off it.

## [0.12.3] - 2026-12-07

### Fixed
- The browser test for pushing holds the key until the push starts and
  checks it then (it failed on busy runners: fewer than 30 cart frames
  in 800 ms, and the bot drifted out of reach before the check).

## [0.12.2] - 2026-12-07

### Fixed
- Height, bike weight and difficulty no longer turn into the last route,
  tab and workout: the menu kept those in the settings' save slots. A
  setting left broken by this goes back to its default once.

## [0.12.1] - 2026-12-06

### Fixed
- The browser test for pushing keeps the bot alongside while the key is
  held (it failed on the slower CI runner; the game was fine).

## [0.12.0] - 2026-12-06

### Added
- Lanes in races: three lanes (← / →, Click +/- held; keyboard shifting
  in races is 🅾️ + ← / →). Tacks lie on the lane of whoever dropped
  them and hit only that lane; they flash `TACKS!` within 40 m on yours,
  and switching off them in the last 2 s is a dodge (+250 J PULL bank).
- Slipstream and PULL by lane: full on your lane, half from the next.
- Pushing: alongside a rider on the next lane, hold ⬇️ or the Click's Z;
  they get +15 % power, you give 15 %, and neither can switch lanes
  until you come apart (or 12 s).
- Bots follow wheels across lanes and dodge tacks by level.

### Changed
- The Click's Z button fires on release (a long press pushes).
- The spectator page reads the lane-tagged tacks.
- zwoft-api 0.8.0: lanes from the state flags, lane-tagged tacks.

## [0.11.0] - 2026-12-06

### Changed
- Races run in their own race cart; solo and group rides stay in the
  ride cart. Both share one engine (`cart/zwoft/engine.lua`), which
  frees tokens for lanes, cups and race craft.
- The browser (CRIT against bots) and the room server run one race core
  (`server/crit-session.mjs`); PULL/BOOST and flats are rule modules
  (`server/rules/`), tracks are data (`server/tracks.mjs`).
- The race result is a panel the host sends to the cart.
- zwoft-api 0.7.0 runs the same core (no protocol change).

### Fixed
- Tests check that the exported carts match their sources, so a stale
  cart export can no longer ship.

## [0.10.0] - 2026-12-06

### Added
- Flats are repaired, not timed: you stand, the trainer goes light; pedal
  on the spot (10 s with the spare tube, 20 s patching, then 10 s
  without a new flat) and pump with a
  timing game (good strokes ~3-4 s). Riders stopped beside you help;
  riding past you can throw your spare tube with a timing click (a hit
  gives them a tube and you PULL bank). Bots stop, pump and sometimes
  throw.

### Changed
- Tacks are rarer in the item boxes (front 2 in 10, middle 1 in 10).
- A CRIT closes 60 s (was 45 s) after the first person finishes.

### Fixed
- The cart now carries the 0.9.0 cart changes (BOT LEVEL setting, PULL
  bar, BOOST chip); the 0.9.0 build had shipped the cart from before them.

## [0.9.0] - 2026-12-06

### Changed
- The bots are rider types of club racing with realistic bodies and
  amateur FTPs (2.6-3.8 W/kg): sprinter, rouleur, climber, puncheur,
  allrounder, diesel, hobby rider. Light riders climb, heavy and aero
  ones roll, the sprinter wins the final sprint; a human at FTP finishes
  mid-field. In events with pens the bots match the pen. Spectator and
  result pages name their type.
- PULL and BOOST: who gives slipstream banks half of the watts the
  rider on their wheel saves; USE with no item spends it as BOOST
  (+25 %, up to 24 s). HUD bar, `TOW n`, `BOOST V`.
- The bots race (ideas from kart-racer AI, own code): W′ that runs out,
  bunch riding (chase a gap, sit in the wheel), attacks by type, items
  used for a reason, reaction at GO, dodging tacks. Setting BOT LEVEL
  (EASY, NORMAL, HARD) against bots, with a mild catch-up on EASY and
  NORMAL; race rooms and events ride NORMAL without catch-up.

### Added
- Events (docs/events.md): a schedule (`public/events.json`) of crit races
  and group rides, among them an hourly crit and a Tuesday crit with
  pens A–D by W/kg. The game lists the next events under GROUP; joining
  opens 30 min before; crit events start on the minute and race once.
- Results: the server keeps every crit event's result; `events.html` shows
  the schedule and results, and a result can be shared as a link with a
  preview (zwoft-api 0.4.0: /events/results, /e/:key).
- The GROUP list scrolls.

## [0.8.0] - 2026-12-06

### Added
- Watch live (`watch.html`): public rooms to pick, or `watch.html#CODE`
  for any room. The course with every rider on it, standings with gap,
  lap, speed and W/kg, race phase and result, for group rides and crit
  races. In a room the game shows the spectator link (bottom left); the
  start page links the watch page. Spectators are invisible to the
  riders (room protocol: JOIN WATCH flag, ORDER; zwoft-api 0.3.3).

## [0.7.2] - 2026-12-06

### Fixed
- A CRIT closed 45 s after the first finisher, even a bot, so slower
  people never crossed the line. Now 45 s after the first person, or at
  most 3 min after the first bot (zwoft-api 0.3.2).

### Added
- Live test with two browsers racing a CRIT room (`LIVE=1`,
  e2e/crit-live.spec.ts).

## [0.7.1] - 2026-12-06

### Added
- CRIT fairness REAL (setting CRIT FAIR): your own watts and body, W/kg
  decides. A race room takes the rule of the rider who opens it.
- CRIT rides are recorded with laps (warm-up, each race lap, after the
  finish) in FIT and TCX.
- Tacks are drawn on the road. Room protocol: RULES and TACKS messages,
  JOIN flags (old clients ignore the new messages); zwoft-api 0.3.1.

### Fixed
- The item in your hand is gone when you finish.
- ITEM FX shared its saved slot with THEME (switching one changed the
  other); it has its own slot now (back to ON once).

## [0.7.0] - 2026-12-06

### Added
- CRIT against bots (GROUP → CRIT VS BOTS): 3 laps of the new 1.6 km CRIT
  CIRCUIT against seven bots riding 84–108 % of your FTP. A race goes
  warm-up → countdown on the line → race → result, then again. The HUD
  shows place, lap, countdown, your item, effects and the result list.
  The road shows the start/finish gantry and item boxes. Items: TURBO,
  TACKS (flat for the next rider), SHIELD (also repairs), DRAFT, WIND
  (headwind for the leader), weighted by place. Your trainer feels them
  (capped at ±3 %, setting ITEM FX). Fire with ⬇️ or Click Z.
  Rules: docs/crit.md.
- CRIT races with people: GROUP → NEW CRIT RACE (or a CRIT room from the
  lobby or a link). The room server referees and fills the field to 8
  with bots between races (people replace bots). Race state, results and
  items go over the room protocol (RACE, RESULT, USE); zwoft-api 0.3.0.
- Fairness ARCADE in races: everybody rides the reference body with power
  relative to their own FTP, so equal effort means equal speed.
- Referee (`server/crit.mjs`) and bots (`server/crit-bots.mjs`) are shared
  by the browser and the server; the bots' physics is a copy of the host
  physics, checked by a test. Bots ride the circuit's real grade where
  they are.

### Known limitations
- Fairness REAL (true W/kg) and FIT laps per race are not built yet;
  tacks are not drawn on the road.

## [0.6.0] - 2026-12-05

### Added
- Companions in solo rides: MOSS, PIXIE and TURBO ride with you on the
  road at 68, 80 and 92 % of your FTP, with your weight and bike in the
  same physics. Keep 80 % and you stay with PIXIE. You can sit in their
  slipstream (DRAFT), they draft too, wait while you pause and appear on
  the leaderboard with their gaps. Group rides switch them off. Riders right beside you are
  drawn too.
- Setting COMPANIONS (ON/OFF), sent with the rider profile (PROFILE byte 6;
  the ride title now starts at byte 7).
- Roadside scenery every 10 m, a mix per route (park: trees, bushes,
  flowers; harbour: houses, fences; summit: rocks and pines), sprites
  adapted from pZwift, and clouds drifting by.

### Changed
- Ride HUD in the style of the big indoor game, laid out after the PICO-8
  HUD spec. It uses opaque navy tiles with grey borders.
  - At the very top, a route bar shows the whole course, the part you rode and where you are.
  - Below it are three tiles:
    - power: big watts, zone marker, W/kg, cadence and time in zones with the live zone;
    - climb: grade, gear and the next kilometre coloured by grade;
    - ride: speed, distance and time.
  - At the bottom, a ticker shows the rider ahead, you and the rider behind with gaps in metres.
  - Next to it is the data slot (HR + climbing, AVG + NP, W'BAL + KCAL), with a blue border and a DRAFT chip in the slipstream.
  - The group room code moved to the right below the tiles.
  - The fixed-pace rivals list is gone.
- Gears change your speed like on a real bike. The demo rider (no
  devices) holds about 88 rpm: a bigger gear drags the legs down, so it
  pushes harder and rides faster, up to its limit (gear 12 ~23 km/h,
  17 ~32 km/h, 22 ~40 km/h with the cadence dropping). The mock trainer
  (`?mock=1`) now behaves like a real smart trainer: its rider pedals
  ~88 rpm against the simulated road (SIM grade including the virtual
  gear) or holds the ERG target, so shifting up costs watts and gives
  speed.
- Speed you can see: the road marks lie fixed on the ground (4 m long, in
  the same perspective as the other riders) and pass by at your real speed
  instead of a fixed rhythm.
- Real time everywhere: no more 10x distance speed-up with demo power, and
  workout steps last their real minutes (they were compressed 30x).
- Pedalling: a 4-step pedal stroke (left leg down, middle, right leg down,
  middle) driven by the crank angle, so it follows cadence changes
  smoothly; other riders pedal at their own cadence (sent in the rider
  slots).
- The gear shows as chainring x sprocket (34x34 ... 50x11, the ratios the
  physics uses) instead of G1-24, with a short click when shifting. The
  setting MUSIC (which had no music behind it) is now SOUND.
- Cadence without a sensor comes from speed, gear and a 2.1 m wheel, so
  shifting changes how fast the legs turn; coasting with real power shows
  still legs. Without a trainer the ride starts in a flat-road gear (17);
  with a trainer in the neutral gear 12 (real grade).

## [0.5.0] - 2026-12-05

### Added
- Group rides (AUSFAHRT): the menu's GROUP tab starts a new public or
  private ride (5-character room code), lists public rooms (lobby) and
  offers the room from a link (`…/zwoft/#CODE`). Everyone in the room rides
  the same route endlessly; the other riders appear on the road in their
  jersey colour, nearby ones with their name, and in the leaderboard. The
  HUD shows the room code, riders and DRAFT.
- Slipstream: riding close behind others saves air drag (about 25 % on the
  wheel, more in a bunch), so you get faster at the same power.
- Rider name (start page) and jersey colour (setting JERSEY).
- zwoft-api 0.2.0: rooms over a WebSocket with a small binary protocol,
  relay with interest management, lobby list and link previews
  (`/r/CODE`) that name who is riding.
- `scripts/tokens.mjs` counts PICO-8 tokens per cart.

### Changed
- The menu's EVENTS tab (example dates without function) became GROUP.
- No 10× demo speed-up in group rides (positions are shared).

## [0.4.0] - 2026-12-05

### Added
- Ride dashboard: "STATS" in "Your rides" opens a page per ride with a
  shareable 1080x1350 dashboard image (game picture, time, distance,
  average and normalized power, TSS, IF, W/kg, elevation, power and heart
  rate chart, best 5 s/1/5/20 min, time in zones), all numbers as a table,
  the square card, FIT and TCX. The summary's share button now shares the
  dashboard.
- Live pictures: the game keeps a picture every 10/30/60 s while riding
  (setting SNAPSHOT, default 30 s, stored with the ride in this browser).
  The ride page shows them, lets you pick the dashboard picture, shares
  single pictures (512 px) and makes an animated GIF time-lapse.
- Screenshots outside a ride are shared/downloaded sharp at 512 px.

- Installable app (PWA): web app manifest, app icons drawn from the
  cartridge label (192 and 512 px, maskable), theme colour.
- Offline play: a service worker generated at build time precaches the
  game, the cart, the debug page and all assets; pages are network-first
  (fresh after a release), everything else cache-first; a new release
  replaces the old cache.
- Strava upload: "Strava" in "Your rides" connects the account once
  (Strava consent page) and uploads the ride as FIT (trainer ride, route
  name as title), then links to the activity. Runs through zwoft-api, a
  small stateless service on Uberspace (`server/`, `docs/server.md`,
  `scripts/deploy-api.sh`); the tokens stay in the browser. Hidden until the
  Strava app credentials are set on the server.

## [0.3.0] - 2026-12-05

### Added

- Hardware debug page (`debug.html`, also with `?mock=1`): pair trainer,
  power meter, cadence, heart rate and both Click pods through the same
  host as the game; see device state, IDs and automatic reconnects, Click
  buttons lighting up with their PICO-8 mapping, events and raw frames,
  heart rate with a chart, virtual shifting with the grade sent to the
  trainer, trainer data raw and smoothed, every FTMS control point command
  and response in plain text and hex, and a log to copy or download.
- Bluetooth trace hook (`src/ble/trace.ts`) for byte-level debugging.
- Ride physics in the host: speed from the watts, grade, rider and bike
  weight and a drag area scaled from height and weight; riders accelerate,
  coast and carry momentum. Without a power source, speed comes from
  cadence and gear. See `docs/physics.md` (with sources).
- Trainer difficulty (default 50 %) scales the grade sent to the trainer in
  SIM mode, descents are softened further; the speed is not affected.
- Settings: height, bike weight and trainer difficulty; the settings page
  scrolls.
- Ride recording: the host records one sample per second (power, cadence,
  heart rate, speed, distance, altitude, gear) and saves to IndexedDB every
  10 s; a ride cut off by a reload or crash is recovered on the next visit.
  Pauses leave a gap, DISCARD drops the ride.
- FIT and TCX export (Garmin Connect, Strava, TrainingPeaks,
  intervals.icu): press up on the ride summary for FIT, or use "Your rides"
  on the start page (FIT, TCX, delete). The FIT file is a cycling / virtual
  activity with power, cadence, heart rate, speed, distance, altitude,
  pauses as timer stops, one lap and one session; own encoder, tested
  against Garmin's FIT SDK (dev dependency only).
- Share card: 1080x1080 pixel-art image of a ride (distance, time, average
  power, elevation, zone-coloured power chart with heart rate and FTP line,
  max power, heart rate, kJ) with Zwoft's own 3x5 pixel font. O on the
  summary saves it; "IMG" in "Your rides" opens the share sheet on phones
  or downloads it. The cart sends the FTP and the route or workout name
  with the rider profile; the name titles the card and the rides list.

## [0.2.0] - 2026-12-05

### Added

- Zwift Click controllers (v1 and the two-pod v2 set, experimental): pair
  each pod on the start page, test the buttons there, and control the whole
  cart from the handlebars – D-pad/A/B act as PICO-8 buttons, Y pauses a
  ride, plus/minus send shift and lane events for the coming virtual
  gearing. Includes a mock for tests.
- Automatic reconnect for sensors and Click pods: when a link drops (pod
  asleep, strap out of range) Zwoft reconnects in the background without a
  new device chooser and reports "lost"/"back" in the cart.
- Device page in the cart: a CLICK row pairs the pods and shows how many are
  connected.
- Cart-first start: the start page is a single Start button (Enter works
  too); on the first start of a visit with nothing paired the cart opens
  its device page. The HTML device buttons remain as a collapsible fallback.

- Demake look: the cart now defaults to a dark theme (deep navy, navy
  cards, blue selection, orange accent, white text); the ride HUD uses dark
  panels, a grey road and an orange row for you on the leaderboard. The
  light theme stays selectable in SETTINGS.
- `npm run screens` captures the main cart screens for design review.

- Virtual shifting: 24 virtual gears (2x12 road range), shifted with
  Click +/- or the left/right keys while riding; gear 12 rides the real
  grade, other gears make the simulated grade steeper or flatter. Gear
  shown top left in the ride HUD.

### Fixed

- Click input stopped working in the cart after a pod disconnected and
  reconnected: held buttons are released when a pod drops, the cart gets
  its keyboard focus back after the device chooser closes, and Click
  buttons are re-applied right after the player's gamepad polling, which
  rewrites PICO-8's button state every frame.

## [0.1.0] - 2026-12-05

### Added

- Project plan, README, MIT license and git-flow/SemVer workflow.
- Vite + TypeScript host with Vitest unit tests and Playwright browser tests.
- Web Bluetooth connections for FTMS trainers, power meters, cadence sensors
  and heart-rate straps (ported from pZwift), plus a mock for demos and tests.
- GPIO protocol v1 between cart and browser: live sensor and ride fields and
  a chunked stop-and-wait mailbox (`docs/gpio.md`, `cart/lib/bridge.lua`).
- Host loop: merges and smooths sensor values, answers cart messages and
  sends grade (SIM) or target power (ERG) to the trainer, rate limited.
- Start page: connect sensors, then start the cart; shows room codes from
  `#CODE` links.
- Menu, ride and summary carts adopted from the pZwift prototype: the device
  page pairs real sensors from inside the cart, rides use measured power,
  cadence and heart rate when available.
- Build: PICO-8 multi-cart export, OpenGraph/Twitter/JSON-LD metadata,
  generated cart label and 1200×630 preview image.
- GitHub Actions: CI (typecheck, unit and browser tests) and GitHub Pages
  deployment for releases on `main`.

[Unreleased]: https://github.com/georgduees/zwoft/compare/v0.10.0...HEAD
[0.10.0]: https://github.com/georgduees/zwoft/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/georgduees/zwoft/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/georgduees/zwoft/compare/v0.7.2...v0.8.0
[0.7.2]: https://github.com/georgduees/zwoft/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/georgduees/zwoft/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/georgduees/zwoft/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/georgduees/zwoft/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/georgduees/zwoft/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/georgduees/zwoft/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/georgduees/zwoft/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/georgduees/zwoft/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/georgduees/zwoft/releases/tag/v0.1.0
