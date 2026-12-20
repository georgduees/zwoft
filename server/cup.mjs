// A cup: four circuits raced one after the other, points for every
// place, and in a cup against bots lives (an idea from kart racers' grand
// prix; own rules and code). Pure logic like the referee: the caller races
// (CritCore with `once`) and reports each finishing order.
//
//   track            the track of the race to ride now (cart route number)
//   score(order)     a race ended: {points | lifeLost, retry, over}
//   standings()      everybody by points (ties: the last race decides)
//
// Lives: finishing outside the top `keep` costs one and the race is ridden
// again without points; with no lives left the cup is over and lost.


/**
 * The cups: four circuits each (cart route numbers), about 5 minutes a race
 * and 20-25 minutes a cup; harder from cup to cup, the easier circuit first.
 */
export const CUPS = [
  { name: 'FLAT CUP', tracks: [5, 8, 9, 10] },
  { name: 'ROLLING CUP', tracks: [11, 12, 13, 14] },
  { name: 'HILL CUP', tracks: [15, 6, 4, 7] },
];

export const CUP = {
  /** points for places 1..8 */
  points: [10, 8, 6, 5, 4, 3, 2, 1],
  lives: 3,
  /** places that keep a life */
  keep: 4,
  /** between races: seconds with the race result, then with the standings */
  resultS: 8,
  standingsS: 8,
};

export class Cup {
  /** `me`: the rider who has lives (null: none, a cup with people only). */
  /** `tracks`: a cup's circuits (default: the rolling cup, as cup rooms race it). */
  constructor({ tracks = CUPS[1].tracks, me = null, lives = CUP.lives } = {}) {
    this.tracks = tracks;
    this.me = me;
    this.lives = me === null ? Infinity : lives;
    /** index of the race to ride now */
    this.round = 0;
    /** points by rider id */
    this.points = new Map();
    /** the last scored order (breaks ties) */
    this.last = [];
    this.over = false;
    /** the cup ended because the lives ran out */
    this.lost = false;
  }

  get track() { return this.tracks[this.round]; }
  get races() { return this.tracks.length; }

  /** A race ended with this finishing order (ids). */
  score(order) {
    if (this.over) return { points: new Map(), lifeLost: false, retry: false, over: true };
    const place = this.me === null ? 0 : order.indexOf(this.me) + 1;
    if (place === 0 && this.me !== null) {
      // not in the result (joined late): no points, no life
      return { points: new Map(), lifeLost: false, retry: true, over: false };
    }
    if (place > CUP.keep) {
      this.lives -= 1;
      this.over = this.lives <= 0;
      this.lost = this.over;
      return { points: new Map(), lifeLost: true, retry: !this.over, over: this.over };
    }
    const points = new Map(order.map((id, i) => [id, CUP.points[i] ?? 0]));
    for (const [id, p] of points) this.points.set(id, (this.points.get(id) ?? 0) + p);
    this.last = order;
    this.round += 1;
    this.over = this.round >= this.tracks.length;
    return { points, lifeLost: false, retry: false, over: this.over };
  }

  /** Everybody with points, best first: [id, points]. */
  standings() {
    const at = (id) => { const i = this.last.indexOf(id); return i < 0 ? 99 : i; };
    return [...this.points].sort((a, b) => b[1] - a[1] || at(a[0]) - at(b[0]));
  }

  /** Your place in the standings (1-based), 0 when you have no points. */
  placeOf(id) {
    return this.standings().findIndex(([i]) => i === id) + 1;
  }
}
