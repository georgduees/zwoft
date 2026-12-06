// CRIT bots and the circuit, shared by the browser host (CRIT against
// bots) and the room server (CRIT with people), so bots ride the same
// everywhere. Plain JS without dependencies.
//
// Fairness ARCADE: in a race everybody rides the reference body (REF) and
// power relative to their own FTP (power × REF.ftpW / your FTP), so equal
// effort means equal speed: 3.3 W/kg at FTP.
//
// The bots are rider types of club racing, each with a body of its own
// (weight, height, so mass and drag), an amateur FTP (2.6-3.7 W/kg) and a
// way of riding: the sprinter is heavy, strong on the flat and in the
// final metres but suffers uphill; the climber is light and goes uphill;
// the rouleur holds a high, steady pace; the puncheur kicks on short
// ramps; the diesel never stops but cannot climb. Physics does most of it
// (light riders climb, heavy and aero ones roll), the profile the rest.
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

// --- physics (mirrors integrateSpeedMps) ---
const G = 9.80665;
const RHO = 101325 / (287.05 * 288.15);
const bsa = (kg, cm) => 0.007184 * kg ** 0.425 * cm ** 0.725;
/** CdA of a body (src/physics: 0.32 m² at 75 kg / 180 cm, scaled by body surface) */
export const cdaOf = (kg, cm, aero = 1) => 0.32 * bsa(kg, cm) / bsa(75, 180) * aero;
export const REF_CDA = cdaOf(REF.riderKg, REF.heightCm);
/** a body for the physics: total mass and drag */
export const bodyOf = (kg, cm, bikeKg = 8, aero = 1) => ({ mass: kg + bikeKg, cda: cdaOf(kg, cm, aero) });
const REF_BODY = bodyOf(REF.riderKg, REF.heightCm, REF.bikeKg);

/** Speed after `dtS` s at `powerW` on `gradePct` with `draft` (0..1); `body` defaults to REF. */
export function stepSpeed(v, powerW, gradePct, draft, dtS, body = REF_BODY) {
  const angle = Math.atan(gradePct / 100);
  const grade = body.mass * G * Math.sin(angle);
  const rolling = body.mass * G * 0.004 * Math.cos(angle);
  const aero = 0.5 * RHO * body.cda * (1 - Math.min(Math.max(draft, 0), 0.9)) * v * Math.abs(v);
  const drive = Math.max(0, powerW) * 0.975 / Math.max(v, 1.5);
  return Math.max(0, v + (drive - grade - rolling - aero) / (body.mass + 1.5) * dtS);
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

/**
 * Rider types: body, FTP, and how they ride. `climb`: extra power per 6 %
 * of grade (uphill +, downhill they ease off by as much); `flat`: extra on
 * flat road (|grade| < 2 %); `punch`: extra on ramps of 3-8 %; `sprint`:
 * power factor for the last `sprintM` metres; `aero`: drag factor.
 */
export const BOT_TYPES = {
  sprinter: { label: 'SPRINTER', climb: -0.05, flat: 0.05, punch: 0, sprint: 1.6, sprintM: 350, aero: 1, cadence: 96 },
  climber: { label: 'CLIMBER', climb: 0.16, flat: -0.04, punch: 0.02, sprint: 1.1, sprintM: 250, aero: 1.02, cadence: 88 },
  rouleur: { label: 'ROULEUR', climb: -0.03, flat: 0.05, punch: -0.02, sprint: 1.2, sprintM: 600, aero: 0.94, cadence: 92 },
  puncheur: { label: 'PUNCHEUR', climb: 0.03, flat: 0, punch: 0.1, sprint: 1.35, sprintM: 350, aero: 1, cadence: 94 },
  allrounder: { label: 'ALLROUNDER', climb: 0.03, flat: 0.02, punch: 0.03, sprint: 1.25, sprintM: 400, aero: 1, cadence: 90 },
  diesel: { label: 'DIESEL', climb: -0.05, flat: 0.05, punch: -0.04, sprint: 1.1, sprintM: 500, aero: 1, cadence: 84 },
  hobby: { label: 'HOBBY', climb: 0, flat: 0, punch: 0, sprint: 1.2, sprintM: 300, aero: 1.04, cadence: 82 },
};

/** The bunch: amateur bodies and FTPs (2.6-3.7 W/kg). */
export const BOT_PROFILES = [
  { name: 'MOSS', jersey: 3, type: 'hobby', kg: 70, cm: 172, ftpW: 182 },
  { name: 'PIXIE', jersey: 5, type: 'climber', kg: 59, cm: 168, ftpW: 222 },
  { name: 'COG', jersey: 6, type: 'diesel', kg: 86, cm: 181, ftpW: 232 },
  { name: 'FERN', jersey: 4, type: 'allrounder', kg: 72, cm: 178, ftpW: 238 },
  { name: 'DASH', jersey: 1, type: 'puncheur', kg: 68, cm: 175, ftpW: 240 },
  { name: 'BOLT', jersey: 2, type: 'sprinter', kg: 82, cm: 183, ftpW: 282 },
  { name: 'TURBO', jersey: 0, type: 'rouleur', kg: 78, cm: 186, ftpW: 268 },
];
/** a race is ridden around this share of FTP (crits are hard) */
export const RACE_EFFORT = 0.92;
/** bot strength by start pen (events with pens split the field by W/kg) */
export const PEN_STRENGTH = { A: 1.25, B: 1.0, C: 0.85, D: 0.7 };

/** A bot's power on this grade, `left` metres before the line (race only). */
export function botPower(b, gradePct, left, phase, finished) {
  const t = BOT_TYPES[b.type];
  const g = Math.max(-1, Math.min(1, gradePct / 6));
  let k = RACE_EFFORT * (1 + t.climb * g);
  if (Math.abs(gradePct) < 2) k *= 1 + t.flat;
  if (gradePct >= 3 && gradePct <= 8) k *= 1 + t.punch;
  if (phase === Phase.RACE && left > 0 && left < t.sprintM) k *= t.sprint;
  if (finished) k = 0.55;
  return b.ftpW * k;
}

export class CritBots {
  /** `race`: the CritRace the bots ride in; ids from `id0` up; `strength` scales their FTP (pens). */
  constructor(race, { id0 = 200, strength = 1 } = {}) {
    this.race = race;
    this.id0 = id0;
    this.strength = strength;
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
      const t = BOT_TYPES[p.type];
      const b = {
        id: this.id0 + i, ...p, ftpW: Math.round(p.ftpW * this.strength), label: t.label, cadence: t.cadence,
        body: bodyOf(p.kg, p.cm, 8, t.aero), m: 4 + i * 5, v: 0, powerW: 0, useAt: null,
      };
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
      const grade = circuitGrade(b.m);
      const wave = 1 + 0.05 * Math.sin(this.t / 7 + b.id);
      if (race.phase === Phase.RACE) {
        b.powerW = botPower(b, grade, race.laps * race.lapM - b.m, race.phase, race.riders.get(b.id)?.finished !== null) * wave;
      } else {
        // warm-up and result: easy, around the people
        b.powerW = b.ftpW * 0.65 * (1 + Math.max(-0.3, Math.min(0.3, (lead - b.m) / 100))) * wave;
      }
      const fx = race.fxOf(b.id);
      const gaps = [...this.list.filter((o) => o !== b).map((o) => o.m - b.m), ...humans.map((m) => m - b.m)];
      const draft = fx & Fx.DRAFT ? DRAFT_CAP : draftFactor(gaps);
      b.v = stepSpeed(b.v, b.powerW * fxPower(fx), grade, draft, dtS, b.body);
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
