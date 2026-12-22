// CRIT against bots in the browser host: the referee (server/crit.mjs)
// runs the race, the shared bots (server/crit-bots.mjs) ride and use
// items, and this session turns the race into what the cart and the
// trainer need: rider slots, RACE/RESULT messages, a power factor and
// slipstream for your game speed, and a capped grade offset for your
// trainer (item effects you can feel, switchable, expiring).
// Races with people run the same referee and bots in the room server
// (server/rooms.mjs); both drive the same CritCore (server/crit-session.mjs).
// GroupRide forwards the room's RACE state.
// A cup (server/cup.mjs) races the crit tracks in a row: one race per
// track (`once`), then the result with points, the standings, and the
// next track (H2C.TRACK). No lives: every race counts, as in kart racers.

import { Fx, Phase, type CritEvent, type CritRace } from '../../server/crit.mjs';
import { Action, CritCore } from '../../server/crit-session.mjs';
import { CUP, CUPS, Cup, effortBand } from '../../server/cup.mjs';
import { trackOf } from '../../server/tracks.mjs';
import { DRAFT_CAP, REF, draftFactor, fxGrade, fxPower, type CritBots } from '../../server/crit-bots.mjs';
import { readU16, writeS16 } from '../bridge/live';
import { H2C, PIN, RIDER_BYTES, RIDER_SLOTS, Scene, cartLane, slotJersey, type Gpio } from '../bridge/layout';
import { laneWeight } from '../../server/rules/lanes.mjs';
import { encodeText, type Sender } from '../bridge/mailbox';
import type { RiderProfile } from '../physics/ride';
import { readDistanceM, tacksPayload } from './group';
import { PrimeTally, badgesOf } from './primes';
import { cupHead, jerseyLines, cupPointsLines, cupResultLines, cupStandingsLines, panelPayload, primeLines, primeToast, resultLines } from './panel';

export const CRIT_BOT_ID0 = 210;
/** you in the referee */
export const ME = 0;

/** The body everybody rides in a race (fairness ARCADE). */
export const RACE_PROFILE = (profile: RiderProfile): RiderProfile => ({ ...profile, riderKg: REF.riderKg, heightCm: REF.heightCm, bikeKg: REF.bikeKg });
/** Your power in a race (ARCADE): relative to your FTP, on the reference FTP. */
export const racePower = (powerW: number, profile: RiderProfile): number => powerW * REF.ftpW / Math.max(50, profile.ftpW);

/** Trainer grade offset for your effects, 0 outside the race or with ITEM FX off. */
export function itemGrade(phase: number, fx: number, itemFx: boolean): number {
  return itemFx && phase === Phase.RACE ? fxGrade(fx) : 0;
}

/** The bots' pace by your effort (effort()). */
export const PACE = { everyS: 30, high: 8, low: 5, step: 0.02, min: 0.9, max: 1.06 };

export class CritSession {
  /** the race with its bots (server/crit-session.mjs), null when no race runs */
  core: CritCore | null = null;
  itemFx = true;
  /** fairness REAL: your own body and watts (else ARCADE) */
  real = false;
  /** slipstream for you: the field around you, or full with DRAFT */
  draft = 0;
  /** Whether you pedal now (a flat is fixed on the spot). */
  pedaling = true;
  private myM = 0;
  /** a panel (the result) is up */
  private panel = false;
  /** the cup, when racing one */
  cup: Cup | null = null;
  /** the cup's sprint and climb points (the jerseys) */
  private cupPrimes = new PrimeTally();
  /** cup: the jersey badges by rider id (from the second race on) */
  badges = new Map<number, number>();
  private skill = 'NORMAL';
  /** your FTP: the cup's effort points measure your watts against it */
  ftpW = 250;
  /** ?short=1: one lap a race, for trying things out */
  short = false;
  /** the circuit picked in the menu (undefined: the default) */
  private track: number | undefined;
  /** the bots' pace by your effort (a cup keeps it from race to race) */
  private pace = 1;
  private paceS = 0;
  /** seconds since the cup race ended (null: racing) */
  private cupT: number | null = null;
  private standingsShown = false;
  /** the last finished race's top three, '' for you (the summary's podium) */
  podium: string[] = [];

  constructor(
    private readonly gpio: Gpio,
    private readonly mailbox: Sender,
    private readonly toast: (text: string) => void = () => {},
    private readonly seed: () => number = () => Date.now() & 0xffff,
  ) {}

  get race(): CritRace | null { return this.core?.race ?? null; }
  get bots(): CritBots | null { return this.core?.bots ?? null; }
  get active(): boolean { return this.core !== null; }

  /** `skill`: the bots' level (the cup's class); against bots alone they also close up to you (catch-up). */
  /** `cup`: index into CUPS (null: a single crit on a loop). */
  /** `track`: the circuit picked in the menu (a crit track, else the default); a cup races its own. */
  start(itemFx: boolean, real = false, skill = 'NORMAL', cup: number | null = null, track = 0): void {
    this.track = trackOf(track)?.crit ? track : undefined;
    this.real = real;
    this.itemFx = itemFx;
    this.skill = skill;
    this.cup = cup === null ? null : new Cup({ me: ME, tracks: (CUPS[cup] ?? CUPS[0]!).tracks });
    this.cupPrimes = new PrimeTally();
    this.badges = new Map();
    this.podium = [];
    this.pace = 1;
    this.paceS = 0;
    this.newRace();
  }

  /** A new race: the cup's track (raced once), else the picked circuit on a loop. */
  private newRace(): void {
    const track = this.cup?.track ?? this.track;
    this.core = new CritCore({ seed: this.seed(), botId0: CRIT_BOT_ID0, skill: this.skill, rubber: true, track, once: !!this.cup, laps: this.short ? 1 : undefined });
    this.core.pedaling = () => this.pedaling;
    this.core.bots.pace = this.pace;
    this.core.join(ME, 'YOU');
    const myM = readDistanceM(this.gpio);
    for (const b of this.core.refill(1).added) {
      b.m += myM;
      this.mailbox.send(H2C.RIDER, [b.id, b.jersey, ...encodeText(b.name, 8)]);
    }
    this.cupT = null;
    this.standingsShown = false;
    if (this.cup && track !== undefined) {
      this.mailbox.send(H2C.TRACK, [track]);
      this.toast(`race ${this.cup.round + 1}/${this.cup.races}: ${trackOf(track)!.name.toLowerCase()}`);
    }
  }

  /**
   * Your effort (RPE 1-10, once a ridden second, src/record/effort.ts): every
   * PACE.everyS in the race the bots ease off 2 % while it is above PACE.high
   * and press on 2 % below PACE.low, within PACE.min-max: a race stays hard
   * but doable (RPE 6-7).
   */
  effort(rpe: number): void {
    if (!this.core || this.phase !== Phase.RACE || ++this.paceS < PACE.everyS) return;
    this.paceS = 0;
    const step = rpe > PACE.high ? -PACE.step : rpe < PACE.low ? PACE.step : 0;
    this.pace = Math.min(PACE.max, Math.max(PACE.min, this.pace + step));
    this.core.bots.pace = this.pace;
  }

  stop(): void {
    this.core = null;
    this.cup = null;
  }

  /** You fire your item (C2H.CRIT USE). */
  use(): void {
    if (this.core) this.report(this.core.act(ME, Action.USE));
  }

  /** Push the rider alongside on the next lane, or stop (C2H.CRIT PUSH). */
  push(): void {
    if (this.core) this.report(this.core.act(ME, Action.PUSH));
  }

  /** A pump stroke (1) or a tube thrown (2), q = timing 0 miss .. 2 perfect. */
  repairAction(action: number, q: number): void {
    if (this.core) this.report(this.core.act(ME, action, q));
  }

  get phase(): number { return this.race?.phase ?? Phase.OFF; }
  /** Your effects right now (bits of Fx). */
  get fx(): number { return this.race?.fxOf(ME) ?? 0; }
  get powerFactor(): number { return fxPower(this.fx); }
  get gradeOffsetPct(): number { return itemGrade(this.phase, this.fx, this.itemFx); }

  /** Moves the race on while you ride; writes the slots and tells the cart. */
  tick(dtS: number, scene: number): void {
    const core = this.core;
    if (!core) return;
    this.myM = readDistanceM(this.gpio);
    const lane = cartLane(this.gpio);
    if (lane !== undefined) core.setLane(ME, lane);
    if (scene === Scene.RIDING && dtS > 0) {
      core.effort(ME, readU16(this.gpio, PIN.RIDER_POWER) / Math.max(50, this.ftpW), dtS);
      const { events, result, tacks } = core.step(dtS, new Map([[ME, this.myM]]));
      this.report(events);
      if (result) {
        const ids = result.slice(0, 26);
        this.podium = result.slice(0, 3).map((id) => (id === ME ? '' : this.race?.riders.get(id)?.name ?? '?'));
        this.mailbox.send(H2C.RESULT, [ids.length, ...ids]);
        const lines = [...(this.cup ? this.cupResult(result) : resultLines(result, ME, (id) => this.nameOf(id))), ...this.primeLines()];
        this.mailbox.send(H2C.PANEL, panelPayload(lines, this.cup ? 30 : 42));
        this.panel = true;
      }
      if (this.cup && this.cupT !== null && this.cupStep(dtS)) return;
      if (this.panel && core.race.phase !== Phase.RESULT) {
        this.mailbox.send(H2C.PANEL, []);
        this.panel = false;
      }
      if (tacks) this.mailbox.send(H2C.TACKS, tacksPayload(tacks));
    }
    this.writeSlots(scene);
    for (const [kind, value] of core.updates(ME)) {
      this.mailbox.send(kind === 'race' ? H2C.RACE : kind === 'pull' ? H2C.PULL : H2C.REPAIR, value);
    }
  }

  /** A cup race ended: score it; the panel shows the order with points. */
  private cupResult(order: number[]): string[] {
    const cup = this.cup!;
    const round = cup.round + 1;
    const score = cup.score(order, this.core?.bonus());
    this.cupT = 0;
    // the jerseys: this race's sprint and climb points, unless it is ridden again
    if (!score.retry) for (const r of this.race?.riders.values() ?? []) {
      if (r.sprint) this.cupPrimes.add('sprint', r.id, r.sprint);
      if (r.climb) this.cupPrimes.add('climb', r.id, r.climb);
    }
    this.badges = badgesOf(cup.standings(), this.cupPrimes.leaders(), cup.white());
    // your bonus: helping and effort (mixed points, so any rider stays in it)
    const b = score.bonus.get(ME);
    const place = CUP.points[order.indexOf(ME)] ?? 0;
    const head = [`race ${round}/${cup.races}`, ...cupPointsLines(place, b?.help ?? 0, b?.effort ?? 0, effortBand(b?.effort ?? 0))];
    return cupResultLines(head, order, ME, (id) => this.nameOf(id), (id) => score.points.get(id) ?? 0);
  }

  /** Between cup races: result, standings, then the next race or the end. True when the race was replaced. */
  private cupStep(dtS: number): boolean {
    const cup = this.cup!;
    this.cupT! += dtS;
    if (!this.standingsShown && this.cupT! >= CUP.resultS) {
      this.standingsShown = true;
      const head = cupHead(cup.round, cup.races, cup.over, cup.placeOf(ME));
      const jerseys = jerseyLines(cup.standings(), this.cupPrimes.leaders(), cup.white(), cup.over ? cup.wins : null, ME, (id) => this.nameOf(id));
      this.mailbox.send(H2C.PANEL, panelPayload([...cupStandingsLines(head, cup.standings(), ME, (id) => this.nameOf(id)), ...jerseys], 30));
    }
    if (this.cupT! < CUP.resultS + CUP.standingsS) return false;
    this.mailbox.send(H2C.PANEL, []);
    this.panel = false;
    if (cup.over) {
      // the ride ends: the cart goes on to its summary
      this.mailbox.send(H2C.TRACK, [0]);
      this.stop();
    } else this.newRace();
    return true;
  }

  private report(events: CritEvent[]): void {
    for (const e of events) {
      if (e.kind === 'hit' && e.id === ME) this.toast(`${e.fx === Fx.FLAT ? 'flat! tacks' : 'headwind'} from ${this.nameOf(e.by)}`);
      else if (e.kind === 'hit' && e.by === ME) this.toast(`got ${this.nameOf(e.id)}!`);
      else if (e.kind === 'finish' && e.id === ME) this.toast(`finished p${e.place}`);
      else if (e.kind === 'fixed' && e.id === ME) this.toast('fixed! go');
      else if (e.kind === 'moto' && e.id === ME) this.toast('moto: a spare tube');
      else if (e.kind === 'throw' && e.id === ME) this.toast(e.hit ? `tube to ${this.nameOf(e.to)}!` : 'tube missed');
      else if (e.kind === 'throw' && e.to === ME && e.hit) this.toast(`${this.nameOf(e.id)} threw you a tube`);
      else if (e.kind === 'dodge' && e.id === ME) this.toast('dodged! +pull');
      else if (e.kind === 'push' && e.to === ME) this.toast(`${this.nameOf(e.id)} pushes you`);
      else if (e.kind === 'pushEnd' && (e.id === ME || e.to === ME)) this.toast('push over');
      else if (e.kind === 'prime') {
        const t = primeToast(e.type, e.id, e.place, e.points, ME, (id) => this.nameOf(id));
        if (t) this.toast(t);
      }
    }
  }

  /** The race's sprint and climb winners for the result panel. */
  private primeLines(): string[] {
    const race = this.race;
    if (!race) return [];
    const at = (type: 'sprint' | 'climb'): [number, number] | null => { const l = race.primeLeader(type); return l ? [l.id, l.points] : null; };
    return primeLines({ sprint: at('sprint'), climb: at('climb') }, ME, (id) => this.nameOf(id));
  }

  private nameOf(id: number): string {
    return (this.race?.riders.get(id)?.name ?? '?').toLowerCase();
  }

  private writeSlots(scene: number): void {
    const race = this.race;
    const myLane = race?.riders.get(ME)?.lane;
    const near = (this.bots?.list ?? []).map((b) => ({ b, rel: b.m - this.myM, lane: race?.riders.get(b.id)?.lane })).sort((x, y) => Math.abs(x.rel) - Math.abs(y.rel));
    for (let i = 0; i < RIDER_SLOTS; i++) {
      const at = PIN.RIDERS + i * RIDER_BYTES;
      const n = near[i];
      if (!n) { this.gpio[at] = 0; continue; }
      this.gpio[at] = n.b.id;
      this.gpio[at + 1] = slotJersey(n.b.jersey, n.lane);
      writeS16(this.gpio, at + 2, n.rel * 10);
      this.gpio[at + 4] = this.badges.get(n.b.id) ?? 0;
      this.gpio[at + 5] = scene === Scene.RIDING && n.b.v > 0.5 ? Math.round(n.b.cadence / 2) : 0;
    }
    this.draft = scene !== Scene.RIDING ? 0 : this.fx & Fx.DRAFT ? DRAFT_CAP : draftFactor(near.map((n) => n.rel), near.map((n) => laneWeight(n.lane, myLane)));
  }
}
