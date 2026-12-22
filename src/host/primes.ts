// Sprint and climb points added up on the host: a race's in rooms (from
// PRIME), a cup's across its races (the jerseys). Ties go to who scored
// first.

export type PrimeType = 'sprint' | 'climb';
export type PrimeLeaders = Record<PrimeType, [number, number] | null>;

export class PrimeTally {
  private readonly points = { sprint: new Map<number, number>(), climb: new Map<number, number>() };

  add(type: PrimeType, id: number, points: number): void {
    const m = this.points[type];
    m.set(id, (m.get(id) ?? 0) + points);
  }

  /** The best of each: [id, points] or null. */
  leaders(): PrimeLeaders {
    const best = (m: Map<number, number>): [number, number] | null => {
      let out: [number, number] | null = null;
      for (const [id, p] of m) if (!out || p > out[1]) out = [id, p];
      return out;
    };
    return { sprint: best(this.points.sprint), climb: best(this.points.climb) };
  }
}

/** The cup's jersey badges (bits of a rider slot's byte 4, drawn over the rider's head; everybody keeps the own jersey). */
export const Badge = { YELLOW: 1, GREEN: 2, DOTS: 4, WHITE: 8 } as const;

/** Badges by rider id: yellow leads the standings, green the sprints, dots the climbs, white the mean effort. */
export function badgesOf(standings: [number, number][], leaders: PrimeLeaders, white: [number, number] | null): Map<number, number> {
  const out = new Map<number, number>();
  const give = (id: number | undefined, bit: number) => { if (id !== undefined) out.set(id, (out.get(id) ?? 0) | bit); };
  give(standings[0]?.[0], Badge.YELLOW);
  give(leaders.sprint?.[0], Badge.GREEN);
  give(leaders.climb?.[0], Badge.DOTS);
  give(white?.[0], Badge.WHITE);
  return out;
}
