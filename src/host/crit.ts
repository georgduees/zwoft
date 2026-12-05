// CRIT against bots in the browser host: the referee (server/crit.mjs)
// runs the race, this session moves the bots with the same physics as
// you, lets them use items, and turns the race into what the cart and
// the trainer need: rider slots, RACE/RESULT messages, a power factor
// and slipstream for your game speed, and a capped grade offset for
// your trainer (item effects you can feel, switchable, expiring).
//
// Fairness ARCADE: the bots ride shares of your FTP with your body and
// bike, so the race is about effort relative to your own FTP.

import { CRIT, CritRace, Fx, Item, Phase } from '../../server/crit.mjs';
import { writeS16 } from '../bridge/live';
import { H2C, PIN, RIDER_BYTES, RIDER_SLOTS, Scene, type Gpio } from '../bridge/layout';
import { encodeText, type Mailbox } from '../bridge/mailbox';
import { DRAFT_CAP, draftFactor } from '../physics/draft';
import { RidePhysics, type RiderProfile } from '../physics/ride';
import { readDistanceM } from './group';

export interface CritBotProfile { name: string; jersey: number; ftpShare: number; cadenceRpm: number }

export const CRIT_BOTS: CritBotProfile[] = [
  { name: 'MOSS', jersey: 3, ftpShare: 0.84, cadenceRpm: 84 },
  { name: 'PIXIE', jersey: 1, ftpShare: 0.88, cadenceRpm: 90 },
  { name: 'FERN', jersey: 4, ftpShare: 0.92, cadenceRpm: 86 },
  { name: 'COG', jersey: 6, ftpShare: 0.96, cadenceRpm: 92 },
  { name: 'DASH', jersey: 5, ftpShare: 1.0, cadenceRpm: 96 },
  { name: 'BOLT', jersey: 2, ftpShare: 1.04, cadenceRpm: 94 },
  { name: 'TURBO', jersey: 1, ftpShare: 1.08, cadenceRpm: 98 },
];
export const CRIT_BOT_ID0 = 210;
/** you in the referee */
export const ME = 0;

/** what an effect does to your game speed (power factor) */
const POWER = { [Fx.TURBO]: 1.3, [Fx.FLAT]: 0.6, [Fx.WIND]: 0.85 } as Record<number, number>;
/** and to your trainer, % grade; the sum is capped at +-ITEM_GRADE_CAP */
const GRADE = { [Fx.TURBO]: -2, [Fx.FLAT]: 2, [Fx.WIND]: 1.5 } as Record<number, number>;
export const ITEM_GRADE_CAP = 3;
/** last part of the race where bots sprint */
const SPRINT_M = 400;

interface Bot { id: number; p: CritBotProfile; m: number; physics: RidePhysics; powerW: number; useAt: number | null }

export class CritSession {
  race: CritRace | null = null;
  itemFx = true;
  private bots: Bot[] = [];
  private t = 0;
  private sent = '';
  private myM = 0;

  constructor(
    private readonly gpio: Gpio,
    private readonly mailbox: Mailbox,
    private readonly toast: (text: string) => void = () => {},
    private readonly seed: () => number = () => Date.now() & 0xffff,
  ) {}

  get active(): boolean { return this.race !== null; }

  start(itemFx: boolean): void {
    this.race = new CritRace({ seed: this.seed() });
    this.itemFx = itemFx;
    this.t = 0;
    this.sent = '';
    this.race.join(ME, { name: 'YOU' });
    const myM = readDistanceM(this.gpio);
    this.bots = CRIT_BOTS.map((p, i) => {
      const id = CRIT_BOT_ID0 + i;
      this.race!.join(id, { name: p.name, bot: true });
      this.mailbox.send(H2C.RIDER, [id, p.jersey, ...encodeText(p.name, 8)]);
      return { id, p, m: myM + 4 + i * 5, physics: new RidePhysics(), powerW: 0, useAt: null };
    });
  }

  stop(): void {
    this.race = null;
    this.bots = [];
  }

  /** You fire your item (C2H.CRIT USE). */
  use(): void {
    if (this.race) this.report(this.race.use(ME));
  }

  get phase(): number { return this.race?.phase ?? Phase.OFF; }

  /** Your effects right now (bits of Fx). */
  get fx(): number { return this.race?.fxOf(ME) ?? 0; }

  /** Factor on your power for the game speed. */
  get powerFactor(): number { return factor(this.fx); }

  /** Slipstream for you: the field around you, or full with DRAFT. */
  draft = 0;

  /** Extra trainer grade from your effects (0 when ITEM FX is off). */
  get gradeOffsetPct(): number {
    if (!this.itemFx || this.phase !== Phase.RACE) return 0;
    let g = 0;
    for (const [bit, pct] of Object.entries(GRADE)) if (this.fx & Number(bit)) g += pct;
    return Math.max(-ITEM_GRADE_CAP, Math.min(ITEM_GRADE_CAP, g));
  }

  /** Moves the race on while you ride; writes the slots and tells the cart. */
  tick(dtS: number, scene: number, gradePct: number, profile: RiderProfile): void {
    const race = this.race;
    if (!race) return;
    const myM = readDistanceM(this.gpio);
    this.myM = myM;
    if (scene === Scene.RIDING && dtS > 0) {
      this.t += dtS;
      const phase = race.phase;
      if (phase === Phase.COUNTDOWN) {
        // on the grid behind the line, standing
        this.bots.forEach((b, i) => { b.m = -2 - (i % 4) * 2 - Math.floor(i / 4) * 3; b.physics.stop(); b.powerW = 0; });
      } else {
        for (const b of this.bots) this.ride(b, dtS, gradePct, profile, phase);
      }
      const distances = new Map<number, number>([[ME, myM], ...this.bots.map((b) => [b.id, b.m] as [number, number])]);
      const before = race.phase;
      this.report(race.tick(this.t, distances));
      if (before !== race.phase && race.phase === Phase.RESULT) {
        const ids = race.result.slice(0, 26);
        this.mailbox.send(H2C.RESULT, [ids.length, ...ids]);
      }
      this.botItems();
    }
    this.writeSlots(profile, scene);
    this.sendRace();
  }

  private ride(b: Bot, dtS: number, gradePct: number, profile: RiderProfile, phase: number): void {
    const race = this.race!;
    const fx = race.fxOf(b.id);
    const others = [...this.bots.filter((o) => o !== b).map((o) => o.m - b.m), this.myM - b.m];
    let share = b.p.ftpShare;
    if (phase === Phase.RACE) {
      const left = race.laps * race.lapM - b.m;
      if (left < SPRINT_M && left > 0) share *= 1.3;
      if (race.riders.get(b.id)?.finished !== null) share = 0.55;
    } else {
      // warm-up and result: easy, near you
      share = 0.65 * (1 + Math.max(-0.3, Math.min(0.3, (this.myM - b.m) / 100)));
    }
    const wave = 1 + 0.05 * Math.sin(this.t / 7 + b.id);
    b.powerW = profile.ftpW * share * wave * (1 + 0.08 * Math.max(-1, Math.min(1, gradePct / 6)));
    const draft = fx & Fx.DRAFT ? DRAFT_CAP : draftFactor(others);
    b.physics.step(b.powerW * factor(fx), gradePct, dtS, profile, draft);
    b.m += b.physics.speedMps * dtS;
  }

  /** Bots fire their items after a human-like pause; tacks only with someone close behind. */
  private botItems(): void {
    const race = this.race!;
    if (race.phase !== Phase.RACE) return;
    for (const b of this.bots) {
      const item = race.riders.get(b.id)?.item ?? Item.NONE;
      if (item === Item.NONE) { b.useAt = null; continue; }
      if (b.useAt === null) b.useAt = this.t + 1 + ((b.id * 7 + Math.floor(this.t)) % 5);
      if (this.t < b.useAt) continue;
      const fx = race.fxOf(b.id);
      if (item === Item.SHIELD && !(fx & (Fx.FLAT | Fx.WIND))) continue;
      if (item === Item.TACKS) {
        const behind = [this.myM, ...this.bots.map((o) => o.m)].some((m) => b.m - m > 3 && b.m - m < 25);
        if (!behind) continue;
      }
      this.report(race.use(b.id));
    }
  }

  private report(events: ReturnType<CritRace['tick']>): void {
    for (const e of events) {
      if (e.kind === 'hit' && e.id === ME) this.toast(`${e.fx === Fx.FLAT ? 'flat! tacks' : 'headwind'} from ${this.nameOf(e.by)}`);
      else if (e.kind === 'hit' && e.by === ME) this.toast(`got ${this.nameOf(e.id)}!`);
      else if (e.kind === 'finish' && e.id === ME) this.toast(`finished p${e.place}`);
    }
  }

  private nameOf(id: number): string {
    return (this.race?.riders.get(id)?.name ?? '?').toLowerCase();
  }

  private writeSlots(profile: RiderProfile, scene: number): void {
    const near = this.bots.map((b) => ({ b, rel: b.m - this.myM })).sort((x, y) => Math.abs(x.rel) - Math.abs(y.rel));
    for (let i = 0; i < RIDER_SLOTS; i++) {
      const at = PIN.RIDERS + i * RIDER_BYTES;
      const n = near[i];
      if (!n) { this.gpio[at] = 0; continue; }
      this.gpio[at] = n.b.id;
      this.gpio[at + 1] = n.b.p.jersey;
      writeS16(this.gpio, at + 2, n.rel * 10);
      this.gpio[at + 4] = Math.min(255, Math.round(n.b.powerW / profile.riderKg * 10));
      this.gpio[at + 5] = scene === Scene.RIDING && n.b.physics.speedMps > 0.5 ? Math.round(n.b.p.cadenceRpm / 2) : 0;
    }
    const fx = this.fx;
    this.draft = scene !== Scene.RIDING ? 0 : fx & Fx.DRAFT ? DRAFT_CAP : draftFactor(near.map((n) => n.rel));
  }

  private sendRace(): void {
    const race = this.race!;
    const me = race.riders.get(ME);
    const racing = race.phase === Phase.RACE || race.phase === Phase.RESULT;
    const field = [...race.riders.values()].filter((r) => r.racing).length;
    const msg = [race.phase, race.left, race.lapOf(ME), race.laps, racing ? race.placeOf(ME) : 0, field, me?.item ?? 0, race.fxOf(ME)];
    const key = msg.join();
    if (key === this.sent) return;
    this.sent = key;
    this.mailbox.send(H2C.RACE, msg);
  }
}

function factor(fx: number): number {
  let f = 1;
  for (const [bit, k] of Object.entries(POWER)) if (fx & Number(bit)) f *= k;
  return f;
}

export { CRIT };
