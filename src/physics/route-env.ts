// The road and the weather of each route (the cart's route list, 1-based,
// cart/zwoft/common.lua): rolling resistance of the surface, and a wind that
// turns between head- and tailwind section by section as the road winds.
// Solo and group rides only: race bots ride without it (fair races).

export interface RouteEnv {
  /** rolling resistance of the surface */
  crr: number;
  /** strongest head-/tailwind, m/s */
  windMps: number;
  /** a head- plus a tailwind section, m */
  windCycleM: number;
}

/** smooth new asphalt (Crr ~0.004 on 25 mm tyres) */
export const ASPHALT = 0.004;

export const ROUTE_ENV: readonly RouteEnv[] = [
  { crr: ASPHALT, windMps: 1.5, windCycleM: 3000 }, // PIXEL PARK LOOP: parkland
  { crr: ASPHALT, windMps: 4, windCycleM: 5000 }, // HARBOR FLATS: open coast, windy
  { crr: 0.0045, windMps: 2, windCycleM: 2000 }, // SUMMIT STEPS: worn mountain road
  { crr: ASPHALT, windMps: 1, windCycleM: 800 }, // CRIT CIRCUIT
  { crr: ASPHALT, windMps: 2.5, windCycleM: 1200 }, // LAKESIDE LOOP: across the water
  { crr: 0.005, windMps: 0.5, windCycleM: 1000 }, // FOREST RING: rough, sheltered
  { crr: 0.007, windMps: 1.5, windCycleM: 700 }, // QUARRY HILL: gravel
];

const CALM: RouteEnv = { crr: ASPHALT, windMps: 0, windCycleM: 1000 };

export function routeEnv(route: number): RouteEnv {
  return ROUTE_ENV[route - 1] ?? CALM;
}

/** Wind against the rider at `distanceM` on the route, m/s (negative: tailwind). */
export function windAt(route: number, distanceM: number): number {
  const env = routeEnv(route);
  return env.windMps * Math.sin((distanceM / env.windCycleM) * 2 * Math.PI + route);
}
