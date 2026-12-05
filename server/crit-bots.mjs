// CRIT bots and the circuit, shared by the browser host (CRIT against
// bots) and the room server (CRIT with people), so bots ride the same
// everywhere. Plain JS without dependencies.
//
// Fairness ARCADE: in a race everybody rides the reference body (REF) and
// power relative to their own FTP (power × REF.ftpW / your FTP), so equal
// effort means equal speed. The bots ride shares of REF.ftpW.
//
// Physics: the same road-load model as src/physics/power.ts and
// RidePhysics (tests/crit-bots.test.ts keeps them in step).

import { CRIT, Fx, Item, Phase } from './crit.mjs';

export const REF = { ftpW: 250, riderKg: 75, heightCm: 178, bikeKg: 8 };
/** the room route that is a race: CRIT CIRCUIT (cart/zwoft/common.lua) */
export const CRIT_ROUTE = 4;
export const FIELD = 8;

/** CRIT CIRCUIT: 1.6 km, a = .6, f = 2 (cart routes[4]) */
const CIRCUIT = { k: 1.6, a: 0.6, f: 2 };
/** PICO-8's sin: one turn per 1, and upside down */
const p8sin = (x) => -Math.sin(2 * Math.PI * x);
const prof = (p) => 0.5 + 0.2 * p8sin(p * CIRCUIT.f) + 0.05 * p8sin(p * CIRCUIT.f * 3) * CIRCUIT.a;

/** Road grade in % at `m` metres into the circuit, as the cart computes it. */
export function circuitGrade(m) {
  const p = (((m / 1000) / CIRCUIT.k) % 1 + 1) % 1;
  return (prof(p + 0.01) - prof(p)) * 300 * CIRCUIT.a;
}

// --- physics of the reference rider (mirrors integrateSpeedMps) ---
const G = 9.80665;
const RHO = 101325 / (287.05 * 288.15);
const bsa = (kg, cm) => 0.007184 * kg ** 0.425 * cm ** 0.725;
export const REF_CDA = 0.32 * bsa(REF.riderKg, REF.heightCm) / bsa(75, 180);
const MASS = REF.riderKg + REF.bikeKg;

/** Speed after `dtS` s at `powerW` on `gradePct` with `draft` (0..1). */
export function stepSpeed(v, powerW, gradePct, draft, dtS) {
  const angle = Math.atan(gradePct / 100);
  const grade = MASS * G * Math.sin(angle);
  const rolling = MASS * G * 0.004 * Math.cos(angle);
  const aero = 0.5 * RHO * REF_CDA * (1 - Math.min(Math.max(draft, 0), 0.9)) * v * Math.abs(v);
  const drive = Math.max(0, powerW) * 0.975 / Math.max(v, 1.5);
  return Math.max(0, v + (drive - grade - rolling - aero) / (MASS + 1.5) * dtS);
}

// --- slipstream (mirrors src/physics/draft.ts) ---
export const DRAFT_CAP = 0.36;
export function draftFactor(gaps) {
  const shares = gaps.map((g) => (g > 0 && g <= 15 ? 0.25 * Math.exp(-Math.max(g - 0.5, 0) / 6) : 0))
    .filter((d) => d > 0).sort((a, b) => b - a);
  return shares.length ? Math.min(shares[0] + 0.04 * (shares.length - 1), DRAFT_CAP) : 0;
}

/** What an effect does to game speed (power factor) and the trainer (% grade). */
export const FX_POWER = { [Fx.TURBO]: 1.3, [Fx.FLAT]: 0.6, [Fx.WIND]: 0.85 };
export const FX_GRADE = { [Fx.TURBO]: -2, [Fx.FLAT]: 2, [Fx.WIND]: 1.5 };
export const ITEM_GRADE_CAP = 3;
export function fxPower(fx) {
  let f = 1;
  for (const [bit, k] of Object.entries(FX_POWER)) if (fx & Number(bit)) f *= k;
  return f;
}
export function fxGrade(fx) {
  let g = 0;
  for (const [bit, pct] of Object.entries(FX_GRADE)) if (fx & Number(bit)) g += pct;
  return Math.max(-ITEM_GRADE_CAP, Math.min(ITEM_GRADE_CAP, g));
}

export const BOT_PROFILES = [
  { name: 'MOSS', jersey: 3, share: 0.84, cadence: 84 },
  { name: 'PIXIE', jersey: 1, share: 0.88, cadence: 90 },
  { name: 'FERN', jersey: 4, share: 0.92, cadence: 86 },
  { name: 'COG', jersey: 6, share: 0.96, cadence: 92 },
  { name: 'DASH', jersey: 5, share: 1.0, cadence: 96 },
  { name: 'BOLT', jersey: 2, share: 1.04, cadence: 94 },
  { name: 'TURBO', jersey: 1, share: 1.08, cadence: 98 },
];
/** sprint in the last metres of the race */
const SPRINT_M = 400;

export class CritBots {
  /** `race`: the CritRace the bots ride in; ids from `id0` up. */
  constructor(race, { id0 = 200 } = {}) {
    this.race = race;
    this.id0 = id0;
    this.list = [];
    this.t = 0;
  }

  /** Grows or shrinks the bunch to `n` bots (strongest leave first). Returns who came and went. */
  fill(n) {
    const added = [];
    const removed = [];
    n = Math.max(0, Math.min(n, BOT_PROFILES.length));
    while (this.list.length > n) {
      const b = this.list.pop();
      this.race.leave(b.id);
      removed.push(b.id);
    }
    while (this.list.length < n) {
      const i = this.list.length;
      const p = BOT_PROFILES[i];
      const b = { id: this.id0 + i, ...p, m: 4 + i * 5, v: 0, powerW: 0, useAt: null };
      this.list.push(b);
      this.race.join(b.id, { name: p.name, bot: true });
      added.push(b);
    }
    return { added, removed };
  }

  /** Moves the bots `dtS` seconds on; `humans`: the people's race distances. */
  tick(dtS, humans) {
    const race = this.race;
    this.t += dtS;
    const lead = humans.length ? humans.reduce((a, b) => a + b, 0) / humans.length : 0;
    for (const [i, b] of this.list.entries()) {
      if (race.phase === Phase.COUNTDOWN) {
        // on the grid behind the line, standing
        Object.assign(b, { m: -2 - (i % 4) * 2 - Math.floor(i / 4) * 3, v: 0, powerW: 0 });
        continue;
      }
      let share = b.share;
      if (race.phase === Phase.RACE) {
        const left = race.laps * race.lapM - b.m;
        if (left > 0 && left < SPRINT_M) share *= 1.3;
        if (race.riders.get(b.id)?.finished !== null) share = 0.55;
      } else {
        // warm-up and result: easy, around the people
        share = 0.65 * (1 + Math.max(-0.3, Math.min(0.3, (lead - b.m) / 100)));
      }
      const grade = circuitGrade(b.m);
      const wave = 1 + 0.05 * Math.sin(this.t / 7 + b.id);
      b.powerW = REF.ftpW * share * wave * (1 + 0.08 * Math.max(-1, Math.min(1, grade / 6)));
      const fx = race.fxOf(b.id);
      const gaps = [...this.list.filter((o) => o !== b).map((o) => o.m - b.m), ...humans.map((m) => m - b.m)];
      const draft = fx & Fx.DRAFT ? DRAFT_CAP : draftFactor(gaps);
      b.v = stepSpeed(b.v, b.powerW * fxPower(fx), grade, draft, dtS);
      b.m += b.v * dtS;
    }
  }

  /** Bots fire items after a human-like pause; tacks only with someone close behind. Returns the referee's events. */
  useItems(humans) {
    const race = this.race;
    const events = [];
    if (race.phase !== Phase.RACE) return events;
    for (const b of this.list) {
      const item = race.riders.get(b.id)?.item ?? Item.NONE;
      if (item === Item.NONE) { b.useAt = null; continue; }
      if (b.useAt === null) b.useAt = this.t + 1 + ((b.id * 7 + Math.floor(this.t)) % 5);
      if (this.t < b.useAt) continue;
      const fx = race.fxOf(b.id);
      if (item === Item.SHIELD && !(fx & (Fx.FLAT | Fx.WIND))) continue;
      if (item === Item.TACKS && ![...humans, ...this.list.map((o) => o.m)].some((m) => b.m - m > 3 && b.m - m < 25)) continue;
      events.push(...race.use(b.id));
    }
    return events;
  }
}

export { CRIT };
