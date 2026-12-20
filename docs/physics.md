# Ride physics

How Zwoft turns watts into speed and what the trainer feels. Code:
`src/physics/power.ts` (road-load model), `src/physics/ride.ts` (profile,
CdA, trainer grade, `RidePhysics`), `src/host/gears.ts` (virtual shifting),
`src/host/trainer-control.ts` (FTMS commands). All physics runs in the host;
the cart sends the watts it rides with (`RIDER_POWER`), the grade, the gear
and the rider profile, and reads the speed back (`RIDE_SPEED`).

## Speed from power

Standard road-load model (validated to ~2–3 % against measured power by
Martin et al. 1998):

    F = m·g·sin(θ) + m·g·Crr·cos(θ) + ½·ρ·CdA·(v + wind)²
    a = (P·η / v − F) / (m + m_rot)

- m = rider + bike, m_rot = 1.5 kg rotating mass, η = 0.975 drivetrain
- ρ from altitude and temperature (ISA), Crr 0.004 (asphalt)
- integrated every host tick (60 Hz), so riders accelerate, coast and carry
  momentum over crests; GoldenCheetah's trainer simulator (`BicycleSim.cpp`,
  GPL-3.0, read for comparison, no code taken) does the same through
  kinetic energy
- no power source but a cadence sensor: wheel speed = cadence × gear ratio ×
  2.1 m
- the trainer difficulty never changes the speed, only what the legs feel

## CdA from height and weight

Zwift reportedly derives frontal area from height and weight. Literature:
frontal area ∝ mass^0.76, drag area ∝ mass^0.31 (Heil 2001). Zwoft scales a
reference CdA of 0.32 m² (75 kg, 180 cm, hands on the hoods) by body surface
area (DuBois & DuBois 1916):

    CdA = 0.32 · BSA(kg, cm) / BSA(75, 180)

This combination is our assumption, not a measured model; it makes tall,
heavy riders faster downhill and slower uphill per watt, as expected.

## Grade for the trainer (SIM)

    trainer grade = shift(road grade · difficulty, gear)
    descents (negative grade) · 0.5

- trainer difficulty: rider setting 0–100 %, default 50 % like the big apps
  (a 10 % climb is sent as 5 %)
- descents are halved again, because a trainer cannot push you downhill and
  full negative grades feel empty (reported for Zwift)
- virtual shifting adds 6 % per doubling of the gear ratio around gear 12,
  clamped to −10 … 20 %
- at most one command per second, ≥ 0.2 % change (or ≥ 0.5 m/s wind) or a
  10 s keep-alive
- the grade moves at most 1.5 % per command, so a crest or a sudden ramp
  comes in over a few seconds instead of as one jolt
- the command also carries the route's rolling resistance and wind (FTMS
  indoor bike simulation), the wind scaled by the difficulty like the grade

## Surface and wind (solo and group rides)

`src/physics/route-env.ts`: every route has a rolling resistance (asphalt
0.004, worn mountain road 0.0045, rough forest road 0.005, gravel 0.007 on
QUARRY HILL) and a wind that turns between head- and tailwind as the road
winds: `wind = strength · sin(2π · distance / cycle + route)`, strongest on
the open HARBOR FLATS (4 m/s), weakest in the FOREST RING (0.5 m/s). Both go
into the speed (`v + wind` in the air drag) and to the trainer; a toast
announces a long head- or tailwind section. Races (bots, race rooms) ride
on calm asphalt, because the server's bots do not know the weather.
- ERG workouts ignore all of this and hold the target watts

## Shifting without a trainer, and the mock trainer

- **Demo rider** (`src/host/demo-rider.ts`, what no sensor delivers): cadence follows from
  speed and gear (2.1 m wheel, 34/34 … 50/11). The rider aims for
  88 ± 4 rpm with a PI controller on its watts (integral 1.2 W per rpm
  and second, plus 10 W per rpm), capped at 1.4 × FTP sustained and
  1.6 × FTP peak. So a bigger gear means more watts and more speed until
  the rider runs out of power and the cadence drops. In a workout it
  follows the target watts. Heart rate eases towards 95 + 0.8 × (190 − 95)
  × power / FTP bpm. A trainer that reports 0 rpm while you push gets the
  cadence from speed and gear.
- **Mock trainer** (`src/physics/trainer-sim.ts`): a direct-drive trainer
  in a fixed 50x17 with a 75 kg + 8 kg rider at ~88 rpm. In SIM it brakes
  with the road load at the flywheel speed and the commanded grade (which
  already includes the virtual gear, see above); in ERG it holds the target.

## Slipstream (group rides)

`src/physics/draft.ts`, applied by the host as CdA × (1 − saving). Values
reported for the big indoor platform: about 25 % behind one rider, 30–36 %
at positions 3–4 of a line, only ~3 % effect on steep climbs (low speed,
so air drag is a small share anyway), much less when off the wheel.

Zwoft's own approximation of that (not a fit to measurements):

- one rider ahead at gap *g* (m): 0.25 × e^(−max(g − 0.5, 0) / 6), nothing
  beyond 15 m: 0.25 on the wheel, ≈ 0.17 at 3 m, ≈ 0.06 at 10 m
- more riders in range: best value + 0.04 per further rider, at most 0.36
- riders are on one line (no lanes yet); paused riders give no shelter
- the cart shows DRAFT while the saving is above 5 %

## Planned

- Crr per route section: asphalt ≈ 0.004, cobbles ≈ 0.008, gravel ≥ 0.010
- lanes: slipstream only behind riders in your lane

## Sources

- GoldenCheetah, `src/Train/BicycleSim.cpp` (GPL-3.0):
  https://github.com/GoldenCheetah/GoldenCheetah/blob/master/src/Train/BicycleSim.cpp
- Heil (2001), body mass scaling of projected frontal area in competitive
  cyclists: https://link.springer.com/article/10.1007/s004210100424
- On modelling bicycle power-meter measurements: https://arxiv.org/pdf/2005.04229
- ZwiftInsider, rider height and speed: https://zwiftinsider.com/how-height-affects-speed-in-zwift
- ZwiftInsider, trainer difficulty: https://zwiftinsider.com/using-the-trainer-difficulty-setting-in-zwift/
  and descents: https://zwiftinsider.com/?p=51605
- ZwiftInsider, drafting: https://zwiftinsider.com/?p=55551,
  https://zwiftinsider.com/draft-savings/
- qdomyos-zwift settings (gain/offset per device):
  https://github.com/cagnulein/qdomyos-zwift/wiki/Settings-Documentation
- Reference data (not used in the game): zwift-data (MIT),
  https://github.com/andipaetzold/zwift-data
