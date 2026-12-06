// The cart's routes (cart/zwoft/common.lua `routes`) for pages outside the
// cart: name, length and the road profile, computed as the cart does.

export interface Route { name: string; km: number; a: number; f: number }

export const ROUTES: Route[] = [
  { name: 'PIXEL PARK LOOP', km: 12.3, a: 1, f: 0.9 },
  { name: 'HARBOR FLATS', km: 20, a: 0.25, f: 0.5 },
  { name: 'SUMMIT STEPS', km: 6.5, a: 2.2, f: 0.35 },
  { name: 'CRIT CIRCUIT', km: 1.6, a: 0.6, f: 2 },
];

/** Route by the cart's 1-based number. */
export const routeOf = (n: number): Route | undefined => ROUTES[n - 1];

/** PICO-8's sin: one turn per 1, upside down */
const p8sin = (x: number) => -Math.sin(2 * Math.PI * x);
/** Height 0..1 at `p` (0..1) along the route. */
export const profile = (r: Route, p: number): number => 0.5 + 0.2 * p8sin(p * r.f) + 0.05 * p8sin(p * r.f * 3) * r.a;
/** Where `m` metres fall on the (looped) route, 0..1. */
export const along = (r: Route, m: number): number => ((m / 1000 / r.km) % 1 + 1) % 1;
/** Road grade in % at `m` metres, as the cart computes it. */
export const gradeAt = (r: Route, m: number): number => {
  const p = along(r, m);
  return (profile(r, p + 0.01) - profile(r, p)) * 300 * r.a;
};
