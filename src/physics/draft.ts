// Slipstream: riding behind somebody saves air drag. Values reported for
// the big indoor platform: about 25 % behind one rider, 30-36 % further
// back in a line (docs/physics.md). Zwoft's own smooth approximation:
// DRAFT_MAX right on the wheel (<= 0.5 m), decaying with DRAFT_LENGTH_M,
// nothing beyond DRAFT_RANGE_M; each further rider in range adds a little,
// up to DRAFT_CAP. On climbs the saving matters little by itself, because
// air drag is a small share at low speed.

export const DRAFT_MAX = 0.25;
export const DRAFT_LENGTH_M = 6;
export const DRAFT_RANGE_M = 15;
/** extra share for each further rider in range (a bunch shelters more) */
export const DRAFT_GROUP_BONUS = 0.04;
export const DRAFT_CAP = 0.36;

/** Drag saved for a gap (m) to one rider ahead. */
export function draftFor(gapM: number): number {
  if (!(gapM > 0) || gapM > DRAFT_RANGE_M) return 0;
  return DRAFT_MAX * Math.exp(-Math.max(gapM - 0.5, 0) / DRAFT_LENGTH_M);
}

/**
 * Drag saved behind riders at the given gaps (m, + = ahead of you);
 * `weights` per rider: how much of their slipstream reaches you (lanes:
 * 1 same lane, 0.5 the next, 0 two lanes over; default 1).
 */
export function draftFactor(gapsM: number[], weights?: number[]): number {
  const shares = gapsM.map((g, i) => draftFor(g) * (weights?.[i] ?? 1)).filter((d) => d > 0).sort((a, b) => b - a);
  if (!shares.length) return 0;
  return Math.min((shares[0] as number) + DRAFT_GROUP_BONUS * (shares.length - 1), DRAFT_CAP);
}
