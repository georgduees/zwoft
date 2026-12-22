// A cup: four circuits raced one after the other, points for every
// place (an idea from kart racers' grand prix; own rules and code). No
// lives: every race counts and the cup always goes on to the end.
// Mixed points, so riders of any strength stay in it: the place, helping
// (a tube to a rider with a flat, a push) and effort (the race's mean
// watts against the rider's own FTP), see CUP and CritCore.bonus(). Pure logic like the referee: the caller races
// (CritCore with `once`) and reports each finishing order.
//
//   track            the track of the race to ride now (cart route number)
//   score(order)     a race ended: {points, retry, over}
//   standings()      everybody by points (ties: the last race decides)
//   white()          the best mean effort (share of the own FTP)
//   wins             race wins by rider id


/**
 * The cups (cart route numbers): a circuit, a climb (finish on top), a
 * stage (one stretch of road) and a circuit as the final; about 5 minutes
 * a race and 20-25 minutes a cup, harder from cup to cup.
 */
export const CUPS = [
  { name: 'FLAT CUP', tracks: [5, 17, 16, 10] },
  { name: 'ROLLING CUP', tracks: [11, 19, 18, 14] },
  { name: 'HILL CUP', tracks: [15, 21, 20, 7] },
];

export const CUP = {
  /** points for places 1..8 */
  points: [10, 8, 6, 5, 4, 3, 2, 1],
  /** helping: a tube that reached a rider with a flat, a push, `towS` seconds with riders on your wheel; at most `max` a race */
  help: { throw: 2, push: 1, towS: 30, max: 3 },
  /** effort: [share of the own FTP over the race, points], best first */
  effort: [[0.95, 3], [0.85, 2], [0.7, 1]],
  /** between races: seconds with the race result, then with the standings */
  resultS: 8,
  standingsS: 8,
};

/** Effort points for a share of the own FTP held over the race (CUP.effort). */
export function effortPoints(share) {
  return CUP.effort.find(([at]) => share >= at)?.[1] ?? 0;
}

/** The FTP share an effort score stands for, short: "85%+", or below the lowest "<70%". */
export function effortBand(points) {
  const e = CUP.effort.find(([, p]) => p === points);
  return e ? `${Math.round(e[0] * 100)}%+` : `<${Math.round(CUP.effort.at(-1)[0] * 100)}%`;
}

export class Cup {
  /** `me`: you against bots (a race you are not in is ridden again); null: a cup with people. */
  /** `tracks`: a cup's circuits (default: the rolling cup, as cup rooms race it). */
  constructor({ tracks = CUPS[1].tracks, me = null } = {}) {
    this.tracks = tracks;
    this.me = me;
    /** index of the race to ride now */
    this.round = 0;
    /** points by rider id */
    this.points = new Map();
    /** the last scored order (breaks ties) */
    this.last = [];
    this.over = false;
    /** race wins by id */
    this.wins = new Map();
    /** effort shares by id: [sum, races] */
    this.shares = new Map();
  }

  get track() { return this.tracks[this.round]; }
  get races() { return this.tracks.length; }

  /**
   * A race ended with this finishing order (ids); `bonus`: by id {help,
   * effort} points (CritCore.bonus()). Returns each rider's points of this
   * race (place + help + effort) and the bonus.
   */
  score(order, bonus = new Map()) {
    if (this.over) return { points: new Map(), bonus, retry: false, over: true };
    const place = this.me === null ? 0 : order.indexOf(this.me) + 1;
    if (place === 0 && this.me !== null) {
      // not in the result (joined late): no points, the race again
      return { points: new Map(), bonus, retry: true, over: false };
    }
    const extra = (id) => (bonus.get(id)?.help ?? 0) + (bonus.get(id)?.effort ?? 0);
    const points = new Map(order.map((id, i) => [id, (CUP.points[i] ?? 0) + extra(id)]));
    for (const [id, p] of points) this.points.set(id, (this.points.get(id) ?? 0) + p);
    this.last = order;
    if (order.length) this.wins.set(order[0], (this.wins.get(order[0]) ?? 0) + 1);
    for (const [id, b] of bonus) {
      if (!(b.share > 0)) continue;
      const s = this.shares.get(id) ?? [0, 0];
      this.shares.set(id, [s[0] + b.share, s[1] + 1]);
    }
    this.round += 1;
    this.over = this.round >= this.tracks.length;
    return { points, bonus, retry: false, over: this.over };
  }

  /** Everybody with points, best first: [id, points]. */
  standings() {
    const at = (id) => { const i = this.last.indexOf(id); return i < 0 ? 99 : i; };
    return [...this.points].sort((a, b) => b[1] - a[1] || at(a[0]) - at(b[0]));
  }

  /** The white jersey: the best mean effort over the cup's races, [id, % of the own FTP], or null. */
  white() {
    let out = null;
    for (const [id, [sum, n]] of this.shares) {
      const pct = Math.round((sum / n) * 100);
      if (!out || pct > out[1]) out = [id, pct];
    }
    return out;
  }

  /** Your place in the standings (1-based), 0 when you have no points. */
  placeOf(id) {
    return this.standings().findIndex(([i]) => i === id) + 1;
  }
}
