// The tracks: one source for the host, the server, the pages and the bots.
// The cart keeps its own copy (cart/zwoft/common.lua `routes`, PICO-8 has
// no imports); tests/tracks.test.ts keeps the two in step.
//
// A track: name, length (km), hilliness `a` and waviness `f` of the road
// profile (computed as the cart does). Crit tracks also carry `crit`: the
// laps of a race and the item boxes (metres into every lap). The cup
// (cup.mjs) races the crit tracks in order.

/** Crit data: laps, and item boxes at 1/8, 3/8, 5/8 and 7/8 of the lap (the cart draws them there). */
function crit(km, laps) {
  return { laps, boxesM: [1, 3, 5, 7].map((k) => Math.round(km * 1000 * k / 8)) };
}

/** @type {import('./tracks.d.mts').Track[]} */
export const TRACKS = [
  { name: 'PIXEL PARK LOOP', km: 12.3, a: 1, f: 0.9 },
  { name: 'HARBOR FLATS', km: 20, a: 0.25, f: 0.5 },
  { name: 'SUMMIT STEPS', km: 6.5, a: 2.2, f: 0.35 },
  // the circuits: short laps, races of 2.4-3.2 km (about 5 minutes); max
  // grade by the cup they belong to (cup.mjs CUPS): flat up to 2 %,
  // rolling 3-4.5 %, hills up to about 6.5 %
  { name: 'CRIT CIRCUIT', km: 1.6, a: 0.6, f: 2, crit: crit(1.6, 2) },
  { name: 'LAKESIDE LOOP', km: 1.2, a: 0.2, f: 1, crit: crit(1.2, 2) },
  { name: 'FOREST RING', km: 1.3, a: 0.56, f: 2, crit: crit(1.3, 2) },
  { name: 'QUARRY HILL', km: 1.1, a: 1, f: 1, crit: crit(1.1, 2) },
  { name: 'CANAL RING', km: 1.3, a: 0.2, f: 2, crit: crit(1.3, 2) },
  { name: 'AIRFIELD LOOP', km: 1.4, a: 0.3, f: 1, crit: crit(1.4, 2) },
  { name: 'BEACH ROAD', km: 0.9, a: 0.4, f: 1, crit: crit(0.9, 3) },
  { name: 'VINEYARD LANES', km: 1.3, a: 0.35, f: 2, crit: crit(1.3, 2) },
  { name: 'RIVER BEND', km: 1.2, a: 0.25, f: 3, crit: crit(1.2, 2) },
  { name: 'PARK HILLS', km: 0.8, a: 0.7, f: 1, crit: crit(0.8, 3) },
  { name: 'MILL ROAD', km: 1.25, a: 0.45, f: 2, crit: crit(1.25, 2) },
  { name: 'CASTLE CLIMB', km: 1, a: 0.9, f: 1, crit: crit(1, 2) },
];

/** Track by the cart's 1-based number. */
export const trackOf = (n) => TRACKS[n - 1];
/** The 1-based numbers of the crit tracks. */
export const CRIT_TRACKS = TRACKS.map((t, i) => (t.crit ? i + 1 : 0)).filter(Boolean);

/** PICO-8's sin: one turn per 1, upside down */
const p8sin = (x) => -Math.sin(2 * Math.PI * x);
/** Height 0..1 at `p` (0..1) along the track. */
export const profile = (t, p) => 0.5 + 0.2 * p8sin(p * t.f) + 0.05 * p8sin(p * t.f * 3) * t.a;
/** Where `m` metres fall on the (looped) track, 0..1. */
export const along = (t, m) => ((m / 1000 / t.km) % 1 + 1) % 1;
/** Road grade in % at `m` metres, as the cart computes it. */
export const gradeAt = (t, m) => {
  const p = along(t, m);
  return (profile(t, p + 0.01) - profile(t, p)) * 300 * t.a;
};

/** The feed zone of a crit track: metres into the lap, the middle of its flattest 60 m (away from the line). */
export const feedZoneM = (t) => {
  let best = 0;
  let flattest = Infinity;
  for (let m = 100; m <= t.km * 1000 - 160; m += 10) {
    let g = 0;
    for (let k = 0; k <= 60; k += 10) g += Math.abs(gradeAt(t, m + k));
    if (g < flattest) { flattest = g; best = m + 30; }
  }
  return best;
};
