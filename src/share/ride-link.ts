// Ride links: the ride's key numbers and curves packed into the link
// (server/ride-card.mjs). zwoft-api serves /s/<data> with a picture of
// the ride as its OpenGraph image, so messengers and social sites show a
// preview; nothing is stored anywhere but in the link itself.

import { CARD_POINTS, encodeRideCard, type RideCard } from '../../server/ride-card.mjs';
import type { Ride } from '../record/ride';
import { rideStats } from './stats';

/** Averages `values` into at most `n` buckets. */
export function buckets(values: number[], n = CARD_POINTS): number[] {
  const k = Math.min(n, values.length);
  return Array.from({ length: k }, (_, i) => {
    const from = Math.floor((i / k) * values.length);
    const to = Math.max(from + 1, Math.floor(((i + 1) / k) * values.length));
    const part = values.slice(from, to).filter((v) => Number.isFinite(v));
    return part.length ? part.reduce((a, b) => a + b, 0) / part.length : 0;
  });
}

export function rideCard(ride: Ride): RideCard {
  const st = rideStats(ride);
  const s = ride.samples;
  const hr = buckets(s.map((x) => (x.heartRate > 0 ? x.heartRate : NaN)));
  return {
    startedAt: ride.startedAt,
    title: ride.title ?? '',
    durationS: st.durationS,
    distanceM: st.distanceM,
    elevationM: Math.round(st.elevationGainM),
    avgW: Math.round(st.avgPowerW),
    maxW: Math.round(st.maxPowerW),
    npW: Math.round(st.normalizedPowerW),
    ftpW: st.ftpW,
    kj: Math.round(st.energyKj),
    tss: Math.round(st.tss),
    avgHr: Math.round(st.avgHeartRate),
    maxHr: st.maxHeartRate,
    wkg: st.wattsPerKg,
    power: buckets(s.map((x) => x.powerW)),
    hr: hr.length === buckets(s.map((x) => x.powerW)).length ? hr : [],
    alt: buckets(s.map((x) => x.altitudeM)),
  };
}

/** The link to share: zwoft-api's preview page for this ride. */
export const rideLink = (ride: Ride, api: string): string => `${api}/s/${encodeRideCard(rideCard(ride))}`;

/** Phones: the share sheet with the link; else the clipboard. Returns what happened. */
export async function shareLink(url: string, title: string): Promise<'shared' | 'copied' | 'cancelled'> {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return 'shared';
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled';
    }
  }
  await navigator.clipboard.writeText(url);
  return 'copied';
}
