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
// How they race (ideas from kart-racer AI such as SuperTuxKart's: skill
// levels, items used for a reason, slipstream seeking, start reaction,
// dodging hazards, catch-up only where nothing is at stake; own code):
// - W' (anaerobic capacity, J): riding above FTP drains it, below refills
//   it; a bot with an empty tank cracks to 85 % FTP until it recovers.
// - Bunch riding: a gap of up to 25 m ahead is closed with extra power
//   (while W' lasts); in the wheel a bot sits in instead of riding past.
// - Attacks by type: climbers and puncheurs on the climbs, the rouleur
//   from afar on the last lap; the sprinter waits for the final.
// - Skill (EASY, NORMAL, HARD): strength, reaction at GO, how cleverly
//   items are used, the chance to spot tacks and switch lanes.
// - Rubber band (`rubber`, only against bots alone: CRIT and CUP VS BOTS,
//   never with people or in events): each bot keeps a spot around you
//   (RUBBER.spreadM ahead to behind, a new one now and then) and leans
//   towards it: waits for you (EASY most) or chases you (HARD most). It moves
//   the bot, not its watts or W' (which stay its own); off in the last
//   RUBBER.finalM of the race, where the watts decide.
// - Lanes: a bot follows the wheel ahead onto its lane now and then and,
//   if it spots tacks on its lane (skill), moves to a free one.
//
// Physics: the same road-load model as src/physics/power.ts and
// RidePhysics (tests/crit-bots.test.ts keeps them in step).

import { CRIT, DEFAULT_TRACK, Fx, Item, Phase, rng } from './crit.mjs';
import { gradeAt, trackOf } from './tracks.mjs';
import { laneWeight } from './rules/lanes.mjs';

export const REF = { ftpW: 250, riderKg: 75, heightCm: 178, bikeKg: 8 };
/** the room route that is a race: CRIT CIRCUIT (cart/zwoft/common.lua) */
export const CRIT_ROUTE = DEFAULT_TRACK;
export const FIELD = 8;


/** Road grade in % at `m` metres into the circuit, as the cart computes it. */
export function circuitGrade(m, track = trackOf(CRIT_ROUTE)) {
  return gradeAt(track, m);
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
export function draftFactor(gaps, weights) {
  let best = 0;
  let n = 0;
  for (let i = 0; i < gaps.length; i++) {
    const g = gaps[i];
    if (!(g > 0 && g <= 15)) continue;
    const share = 0.25 * Math.exp(-Math.max(g - 0.5, 0) / 6) * (weights?.[i] ?? 1);
    if (!(share > 0)) continue;
    n++;
    if (share > best) best = share;
  }
  return n ? Math.min(best + 0.04 * (n - 1), DRAFT_CAP) : 0;
}

/** Metres to the nearest rider ahead of bot `b` (Infinity: nobody). */
function gapAhead(b, list, humans) {
  let best = Infinity;
  for (const o of list) if (o.m - b.m > 0 && o.m - b.m < best) best = o.m - b.m;
  for (const m of humans) if (m - b.m > 0 && m - b.m < best) best = m - b.m;
  return best;
}

/** What an effect does to game speed (power factor) and the trainer (% grade). */
export const FX_POWER = { [Fx.TURBO]: 1.3, [Fx.FLAT]: 0, [Fx.WIND]: 0.85, [Fx.BOOST]: 1.25, [Fx.PUSHING]: 0.85, [Fx.PUSHED]: 1.15 };
export const FX_GRADE = { [Fx.TURBO]: -2, [Fx.FLAT]: -3, [Fx.WIND]: 1.5, [Fx.PUSHING]: 1, [Fx.PUSHED]: -1 };
export const ITEM_GRADE_CAP = 3;
const POWER_BITS = Object.entries(FX_POWER).map(([bit, k]) => [Number(bit), k]);
const GRADE_BITS = Object.entries(FX_GRADE).map(([bit, pct]) => [Number(bit), pct]);
export function fxPower(fx) {
  let f = 1;
  if (fx) for (const [bit, k] of POWER_BITS) if (fx & bit) f *= k;
  return f;
}
export function fxGrade(fx) {
  let g = 0;
  if (fx) for (const [bit, pct] of GRADE_BITS) if (fx & bit) g += pct;
  return Math.max(-ITEM_GRADE_CAP, Math.min(ITEM_GRADE_CAP, g));
}

/**
 * Rider types: body, FTP, and how they ride. `climb`: extra power per 6 %
 * of grade (uphill +, downhill they ease off by as much); `flat`: extra on
 * flat road (|grade| < 2 %); `punch`: extra on ramps of 3-8 %; `sprint`:
 * power factor for the last `sprintM` metres; `aero`: drag factor.
 */
export const BOT_TYPES = {
  sprinter: { label: 'SPRINTER', climb: -0.05, flat: 0.05, punch: 0, sprint: 1.6, sprintM: 350, aero: 1, cadence: 96, wPrimeJ: 22000, attack: 'none' },
  climber: { label: 'CLIMBER', climb: 0.16, flat: -0.04, punch: 0.02, sprint: 1.1, sprintM: 250, aero: 1.02, cadence: 88, wPrimeJ: 14000, attack: 'climb' },
  rouleur: { label: 'ROULEUR', climb: -0.03, flat: 0.05, punch: -0.02, sprint: 1.2, sprintM: 600, aero: 0.94, cadence: 92, wPrimeJ: 16000, attack: 'long' },
  puncheur: { label: 'PUNCHEUR', climb: 0.03, flat: 0, punch: 0.1, sprint: 1.35, sprintM: 350, aero: 1, cadence: 94, wPrimeJ: 18000, attack: 'climb' },
  allrounder: { label: 'ALLROUNDER', climb: 0.03, flat: 0.02, punch: 0.03, sprint: 1.25, sprintM: 400, aero: 1, cadence: 90, wPrimeJ: 15000, attack: 'any' },
  diesel: { label: 'DIESEL', climb: -0.05, flat: 0.05, punch: -0.04, sprint: 1.1, sprintM: 500, aero: 1, cadence: 84, wPrimeJ: 10000, attack: 'none' },
  hobby: { label: 'HOBBY', climb: 0, flat: 0, punch: 0, sprint: 1.2, sprintM: 300, aero: 1.04, cadence: 82, wPrimeJ: 9000, attack: 'none' },
};

/** Skill levels: strength, reaction at GO (s), item cleverness (0 random .. 1 tactical), dodging tacks, the
 * rubber band: how much a bot ahead of its spot waits for you (EASY: a lot) and one behind it chases you
 * down (HARD: a lot). */
export const SKILL = {
  EASY: { strength: 0.92, react: [0.6, 1.4], tactic: 0.3, dodge: 0.15, rubber: { wait: 0.6, chase: 0.2 } },
  NORMAL: { strength: 0.96, react: [0.3, 0.8], tactic: 0.75, dodge: 0.4, rubber: { wait: 0.55, chase: 0.6 } },
  HARD: { strength: 1.1, react: [0.15, 0.4], tactic: 1, dodge: 0.75, rubber: { wait: 0.15, chase: 0.5 } },
};
/** The rubber band: spots from `spreadM` ahead to behind you, kept `holdS`
 * seconds; within `deadM` of its spot a bot rides free, the full pull at
 * `fullM` off; none in the last `finalM`. */
export const RUBBER = { spreadM: 60, holdS: [30, 60], deadM: 10, fullM: 120, finalM: 500 };
export const SKILLS = ['EASY', 'NORMAL', 'HARD'];
/** W' below this share: cracked (85 % FTP) until it is back above RECOVER */
const CRACK = 0.12;
const RECOVER = 0.4;
/** a bunch: gaps up to this are chased, the wheel is this close */
const CHASE_M = 25;
const WHEEL_M = 1.6;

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
  /**
   * `race`: the CritRace the bots ride in; ids from `id0` up; `strength`
   * scales their FTP (pens); `skill`: EASY, NORMAL or HARD; `rubber`:
   * catch-up towards the people (only for races against bots alone).
   */
  constructor(race, { id0 = 200, strength = 1, skill = 'NORMAL', rubber = false, seed = 7 } = {}) {
    this.race = race;
    this.id0 = id0;
    this.skill = SKILL[skill] ?? SKILL.NORMAL;
    this.strength = strength * this.skill.strength;
    // race watts x pace: against bots alone the host follows your effort (src/host/crit.ts)
    this.pace = 1;
    this.rubber = rubber ? this.skill.rubber : null;
    this.random = rng(seed);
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
        wPrimeJ: t.wPrimeJ, w: t.wPrimeJ, cracked: false, attackUntil: 0, goAt: 0, attack: t.attack,
      };
      this.list.push(b);
      this.race.join(b.id, { name: p.name, bot: true });
      added.push(b);
    }
    return { added, removed };
  }

  /** Moves the bots `dtS` seconds on; `humans`: the people's race distances. */
  tick(dtS, humans, humanLanes = []) {
    const race = this.race;
    this.t += dtS;
    const lead = humans.length ? humans.reduce((a, b) => a + b, 0) / humans.length : 0;
    const [r0, r1] = this.skill.react;
    const riders = this.list.map((b) => race.riders.get(b.id));
    const gaps = [];
    const weights = [];
    for (let i = 0; i < this.list.length; i++) {
      const b = this.list[i];
      if (race.phase === Phase.COUNTDOWN) {
        // on the grid behind the line, standing; each reacts to GO in its own time
        Object.assign(b, { m: -2 - (i % 4) * 2 - Math.floor(i / 4) * 3, v: 0, powerW: 0, w: b.wPrimeJ, cracked: false, attackUntil: 0 });
        b.goAt = this.t + race.left + r0 + this.random() * (r1 - r0);
        continue;
      }
      const grade = gradeAt(race.track, b.m);
      const wave = 1 + 0.05 * Math.sin(this.t / 7 + b.id);
      if (race.phase === Phase.RACE) {
        b.powerW = this.t < b.goAt ? 0 : this.racePower(b, grade, humans, wave);
      } else {
        // warm-up and result: easy, around the people
        b.powerW = b.ftpW * 0.65 * (1 + Math.max(-0.3, Math.min(0.3, (lead - b.m) / 100))) * wave;
      }
      const fx = race.fxOf(b.id);
      const lane = riders[i]?.lane;
      gaps.length = weights.length = 0;
      // only who is close enough ahead for a slipstream (draftFactor)
      const near = (m, theirs) => {
        const g = m - b.m;
        if (g > 0 && g <= 15) { gaps.push(g); weights.push(laneWeight(theirs, lane)); }
      };
      for (let k = 0; k < this.list.length; k++) near(this.list[k].m, riders[k]?.lane);
      for (let k = 0; k < humans.length; k++) near(humans[k], humanLanes[k]);
      const draft = fx & Fx.DRAFT ? DRAFT_CAP : draftFactor(gaps, weights);
      if (race.phase === Phase.RACE) this.steer(b, dtS, humans, humanLanes);
      // a flat: stand and fix it (pedalling is counted by the referee), pump on the beat of the skill
      if (fx & Fx.FLAT) {
        b.v = 0;
        b.powerW = 0;
        if (this.random() < dtS * 2) race.pump(b.id, this.random() < this.skill.tactic ? 2 : this.random() < 0.6 ? 1 : 0);
        continue;
      }
      b.v = stepSpeed(b.v, b.powerW * fxPower(fx) * (race.phase === Phase.RACE ? b.band ?? 1 : 1), grade, draft, dtS, b.body);
      b.m += b.v * dtS;
      // W': drains above FTP, refills below (faster the emptier it is)
      const over = b.powerW - b.ftpW;
      b.w = Math.min(b.wPrimeJ, b.w - (over > 0 ? over : over * 0.6 * (1 - b.w / b.wPrimeJ / 2)) * dtS);
      if (b.w < b.wPrimeJ * CRACK) b.cracked = true;
      else if (b.w > b.wPrimeJ * RECOVER) b.cracked = false;
    }
  }

  /** Lanes: dodge tacks it spots on its lane (once per tacks, by skill), now and then onto the wheel ahead. */
  steer(b, dtS, humans, humanLanes) {
    const race = this.race;
    const me = race.riders.get(b.id);
    if (!me || me.push || me.finished !== null) return;
    const tacksOn = (lane) => race.hazards.some((h) => !h.gone && h.by !== b.id && h.lane === lane && h.m - b.m > 0 && h.m - b.m <= 40);
    const ahead = race.hazards.find((h) => !h.gone && h.by !== b.id && h.lane === me.lane && h.m - b.m > 0 && h.m - b.m <= 40);
    if (ahead) {
      b.seen ??= new Set();
      if (b.seen.has(ahead)) return;
      b.seen.add(ahead);
      if (this.random() >= this.skill.dodge) return;
      const free = [me.lane - 1, me.lane + 1].filter((l) => l >= 0 && l < 3 && !tacksOn(l));
      if (free.length) race.setLane(b.id, free[Math.floor(this.random() * free.length)]);
      return;
    }
    if (this.random() >= dtS * 0.15) return;
    let wheel = null;
    for (const o of this.list) {
      const g = o.m - b.m;
      if (o !== b && g > 0 && g < CHASE_M && (!wheel || g < wheel.g)) wheel = { g, lane: race.riders.get(o.id)?.lane };
    }
    humans.forEach((m, i) => {
      const g = m - b.m;
      if (g > 0 && g < CHASE_M && (!wheel || g < wheel.g)) wheel = { g, lane: humanLanes[i] };
    });
    if (wheel?.lane !== undefined && wheel.lane !== me.lane && !tacksOn(wheel.lane)) race.setLane(b.id, me.lane + Math.sign(wheel.lane - me.lane));
  }

  /** The rubber band's push for `b` towards its spot around `you` (m): -wait .. +chase. */
  pull(b, you) {
    if (this.t >= (b.spotUntil ?? 0)) {
      const [h0, h1] = RUBBER.holdS;
      b.spot = (this.random() * 2 - 1) * RUBBER.spreadM;
      b.spotUntil = this.t + h0 + this.random() * (h1 - h0);
    }
    const off = you + b.spot - b.m; // > 0: behind its spot
    if (Math.abs(off) <= RUBBER.deadM) return 0;
    const k = Math.min(1, (Math.abs(off) - RUBBER.deadM) / (RUBBER.fullM - RUBBER.deadM));
    return off > 0 ? k * this.rubber.chase : -k * this.rubber.wait;
  }

  /** Race power: type and terrain, then racing: attack, chase, sit in, crack, rubber band. */
  racePower(b, grade, humans, wave) {
    const race = this.race;
    const left = race.laps * race.lapM - b.m;
    const finished = race.riders.get(b.id)?.finished !== null;
    let p = botPower(b, grade, left, race.phase, finished) * wave * this.pace;
    if (finished) return p;
    const sprinting = left > 0 && left < BOT_TYPES[b.type].sprintM;
    const fresh = b.w / b.wPrimeJ;
    // attacks by type, while there is W' to spend
    if (this.t >= b.attackUntil && fresh > 0.7 && !sprinting && this.random() < 0.004) {
      const lastLap = left < race.lapM;
      const go = (b.attack === 'climb' && grade > 3) || (b.attack === 'long' && lastLap && left > 700 && Math.abs(grade) < 2) || (b.attack === 'any' && grade > 2 && lastLap);
      if (go) b.attackUntil = this.t + 10 + this.random() * 10;
    }
    const attacking = this.t < b.attackUntil;
    if (attacking) p *= 1.22;
    // primes: sprinters and puncheurs go for the sprint, climbers for the top
    const prime = fresh > 0.3 ? race.primeAhead(b) : null;
    if (prime === 'sprint' && (b.type === 'sprinter' || b.type === 'puncheur')) p *= 1 + (BOT_TYPES[b.type].sprint - 1) * 0.6;
    else if (prime === 'climb' && b.type === 'climber') p *= 1.2;
    // the bunch: the nearest rider ahead
    const ahead = gapAhead(b, this.list, humans);
    if (!attacking && !sprinting) {
      if (ahead > WHEEL_M && ahead < CHASE_M && fresh > 0.25) p *= 1 + Math.min(0.2, ahead / 80); // close the gap
      else if (ahead <= WHEEL_M) p *= b.attack === 'long' || b.type === 'diesel' ? 0.97 : 0.88; // sit in (rouleur and diesel like to pull)
    }
    // the rubber band against bots alone: towards its spot around you; it
    // moves the bot (tick), not its watts or W', which stay its own
    b.band = this.rubber && humans.length && !attacking && left > RUBBER.finalM ? 1 + this.pull(b, Math.max(...humans)) : 1;
    if (b.cracked) p = Math.min(p, b.ftpW * 0.85);
    return p;
  }

  /**
   * Items: after a reaction pause, used for a reason (TURBO in the
   * sprinter's final or on the climber's climb or to bridge a gap, DRAFT
   * behind a rider, SHIELD when hit or leading, TACKS with someone close
   * behind, WIND from behind); on low skill partly at random, and nobody
   * holds an item for ever. Returns the referee's events.
   */
  useItems(humans) {
    const race = this.race;
    const events = [];
    if (race.phase !== Phase.RACE) return events;
    for (const b of this.list) {
      const item = race.riders.get(b.id)?.item ?? Item.NONE;
      // a spare tube for somebody with a flat: sometimes, and more often on the lower levels (good sports)
      if (race.throwTarget(b.id) && b.throwFor !== race.throwTarget(b.id).id) {
        b.throwFor = race.throwTarget(b.id).id;
        if (this.random() < 0.5 - 0.3 * this.skill.tactic) events.push(...race.throwTube(b.id, this.random() < 0.7 ? 1 : 0));
      }
      if (item === Item.NONE) {
        b.useAt = null;
        this.useBoost(b, humans);
        continue;
      }
      if (b.useAt === null) {
        b.useAt = this.t + 0.5 + this.random() * (3 - 2 * this.skill.tactic);
        b.gotAt = this.t;
        b.clever = this.random() < this.skill.tactic;
      }
      if (this.t < b.useAt) continue;
      const fx = race.fxOf(b.id);
      const left = race.laps * race.lapM - b.m;
      const ahead = gapAhead(b, this.list, humans);
      const close = (m) => b.m - m > 3 && b.m - m < 25;
      const behind = humans.some(close) || this.list.some((o) => close(o.m));
      const leading = race.placeOf(b.id) === 1;
      const grade = gradeAt(race.track, b.m);
      const t = BOT_TYPES[b.type];
      const held = this.t - b.gotAt;
      let use = true;
      if (b.clever) {
        if (item === Item.TURBO) {
          use = b.type === 'sprinter' ? left < t.sprintM + 150
            : b.attack === 'climb' ? grade > 3 || left < 400
              : (ahead > 5 && ahead < 40) || left < 500;
        } else if (item === Item.DRAFT) use = ahead > 3 && ahead < 30;
        else if (item === Item.SHIELD) use = (fx & (Fx.FLAT | Fx.WIND)) !== 0 || leading;
        else if (item === Item.TACKS) use = behind;
        else if (item === Item.WIND) use = !leading;
        // nobody keeps an item for ever
        if (held > 90) use = true;
      } else {
        // at random, but tacks and wind still need someone to hit
        use = (item !== Item.TACKS || behind) && (item !== Item.WIND || !leading);
      }
      if (use) events.push(...race.use(b.id));
    }
    return events;
  }

  /** BOOST from the banked pull: in the final, to bridge a gap, or when the bank is full. */
  useBoost(b, humans) {
    const race = this.race;
    const { pct } = race.pullOf(b.id);
    if (pct * CRIT.pull.capJ / 100 < CRIT.pull.minJ) return;
    const left = race.laps * race.lapM - b.m;
    const ahead = gapAhead(b, this.list, humans);
    const clever = this.random() < this.skill.tactic;
    const go = clever
      ? left < BOT_TYPES[b.type].sprintM + 100 || (pct >= 95 && ahead > 5 && ahead < 40)
      : pct >= 95 && this.random() < 0.02;
    if (go) race.use(b.id);
  }
}

export { CRIT };
