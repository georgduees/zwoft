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
