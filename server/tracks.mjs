// The tracks: one source for the host, the server, the pages and the bots.
// The cart keeps its own copy (cart/zwoft/common.lua `routes`, PICO-8 has
// no imports); tests/tracks.test.ts keeps the two in step.
//
// A track: name, length (km), hilliness `a` and waviness `f` of the road
// profile (computed as the cart does). Crit tracks also carry `crit`: the
// laps of a race and the item boxes (metres into every lap).

/** @type {import('./tracks.d.mts').Track[]} */
export const TRACKS = [
  { name: 'PIXEL PARK LOOP', km: 12.3, a: 1, f: 0.9 },
  { name: 'HARBOR FLATS', km: 20, a: 0.25, f: 0.5 },
  { name: 'SUMMIT STEPS', km: 6.5, a: 2.2, f: 0.35 },
  { name: 'CRIT CIRCUIT', km: 1.6, a: 0.6, f: 2, crit: { laps: 3, boxesM: [200, 600, 1000, 1400] } },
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
