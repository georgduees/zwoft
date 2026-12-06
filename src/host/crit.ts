// CRIT against bots in the browser host: the referee (server/crit.mjs)
// runs the race, the shared bots (server/crit-bots.mjs) ride and use
// items, and this session turns the race into what the cart and the
// trainer need: rider slots, RACE/RESULT messages, a power factor and
// slipstream for your game speed, and a capped grade offset for your
// trainer (item effects you can feel, switchable, expiring).
// Races with people run the same referee and bots in the room server
// (server/rooms.mjs); GroupRide forwards their RACE state.

import { CritRace, Fx, Phase, type CritEvent } from '../../server/crit.mjs';
import { CritBots, DRAFT_CAP, FIELD, REF, draftFactor, fxGrade, fxPower } from '../../server/crit-bots.mjs';
import { writeS16 } from '../bridge/live';
import { H2C, PIN, RIDER_BYTES, RIDER_SLOTS, Scene, type Gpio } from '../bridge/layout';
import { encodeText, type Mailbox } from '../bridge/mailbox';
import type { RiderProfile } from '../physics/ride';
import { readDistanceM, tacksPayload } from './group';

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

export class CritSession {
  race: CritRace | null = null;
  bots: CritBots | null = null;
  itemFx = true;
  /** fairness REAL: your own body and watts (else ARCADE) */
  real = false;
  /** slipstream for you: the field around you, or full with DRAFT */
  draft = 0;
  private t = 0;
  private sent = '';
  private tacks = '';
  private myM = 0;

  constructor(
    private readonly gpio: Gpio,
    private readonly mailbox: Mailbox,
    private readonly toast: (text: string) => void = () => {},
    private readonly seed: () => number = () => Date.now() & 0xffff,
  ) {}

  get active(): boolean { return this.race !== null; }

  /** `skill`: the bots' level; against bots alone they also close up to you (catch-up). */
  start(itemFx: boolean, real = false, skill = 'NORMAL'): void {
    this.real = real;
    this.tacks = '';
    const seed = this.seed();
    this.race = new CritRace({ seed });
    this.race.pedaling = (id) => id !== ME || this.pedaling;
    this.bots = new CritBots(this.race, { id0: CRIT_BOT_ID0, skill, rubber: true, seed });
    this.itemFx = itemFx;
    this.t = 0;
    this.sent = '';
    this.race.join(ME, { name: 'YOU' });
    const myM = readDistanceM(this.gpio);
    for (const b of this.bots.fill(FIELD - 1).added) {
      b.m += myM;
      this.mailbox.send(H2C.RIDER, [b.id, b.jersey, ...encodeText(b.name, 8)]);
    }
  }

  stop(): void {
    this.race = null;
    this.bots = null;
  }

  /** You fire your item (C2H.CRIT USE). */
  use(): void {
    if (this.race) this.report(this.race.use(ME));
  }

  /** Whether you pedal now (a flat is fixed on the spot). */
  pedaling = true;

  /** A pump stroke (1) or a tube thrown (2), q = timing 0 miss .. 2 perfect. */
  repairAction(action: number, q: number): void {
    if (!this.race) return;
    this.report(action === 1 ? this.race.pump(ME, q) : this.race.throwTube(ME, q));
  }

  get phase(): number { return this.race?.phase ?? Phase.OFF; }
  /** Your effects right now (bits of Fx). */
  get fx(): number { return this.race?.fxOf(ME) ?? 0; }
  get powerFactor(): number { return fxPower(this.fx); }
  get gradeOffsetPct(): number { return itemGrade(this.phase, this.fx, this.itemFx); }

  /** Moves the race on while you ride; writes the slots and tells the cart. */
  tick(dtS: number, scene: number): void {
    const race = this.race;
    const bots = this.bots;
    if (!race || !bots) return;
    this.myM = readDistanceM(this.gpio);
    if (scene === Scene.RIDING && dtS > 0) {
      this.t += dtS;
      bots.tick(dtS, [this.myM]);
      const before = race.phase;
      const distances = new Map<number, number>([[ME, this.myM], ...bots.list.map((b) => [b.id, b.m] as [number, number])]);
      this.report(race.tick(this.t, distances));
      if (before !== race.phase && race.phase === Phase.RESULT) {
        const ids = race.result.slice(0, 26);
        this.mailbox.send(H2C.RESULT, [ids.length, ...ids]);
      }
      this.report(bots.useItems([this.myM]));
    }
    this.writeSlots(scene);
    this.sendRace();
    const tacks = race.tacks;
    if (tacks.join() !== this.tacks) {
      this.tacks = tacks.join();
      this.mailbox.send(H2C.TACKS, tacksPayload(tacks));
    }
  }

  private report(events: CritEvent[]): void {
    for (const e of events) {
      if (e.kind === 'hit' && e.id === ME) this.toast(`${e.fx === Fx.FLAT ? 'flat! tacks' : 'headwind'} from ${this.nameOf(e.by)}`);
      else if (e.kind === 'hit' && e.by === ME) this.toast(`got ${this.nameOf(e.id)}!`);
      else if (e.kind === 'finish' && e.id === ME) this.toast(`finished p${e.place}`);
      else if (e.kind === 'fixed' && e.id === ME) this.toast('fixed! go');
      else if (e.kind === 'throw' && e.id === ME) this.toast(e.hit ? `tube to ${this.nameOf(e.to)}!` : 'tube missed');
      else if (e.kind === 'throw' && e.to === ME && e.hit) this.toast(`${this.nameOf(e.id)} threw you a tube`);
    }
  }

  private nameOf(id: number): string {
    return (this.race?.riders.get(id)?.name ?? '?').toLowerCase();
  }

  private writeSlots(scene: number): void {
    const near = (this.bots?.list ?? []).map((b) => ({ b, rel: b.m - this.myM })).sort((x, y) => Math.abs(x.rel) - Math.abs(y.rel));
    for (let i = 0; i < RIDER_SLOTS; i++) {
      const at = PIN.RIDERS + i * RIDER_BYTES;
      const n = near[i];
      if (!n) { this.gpio[at] = 0; continue; }
      this.gpio[at] = n.b.id;
      this.gpio[at + 1] = n.b.jersey;
      writeS16(this.gpio, at + 2, n.rel * 10);
      this.gpio[at + 4] = Math.min(255, Math.round(n.b.powerW / n.b.kg * 10));
      this.gpio[at + 5] = scene === Scene.RIDING && n.b.v > 0.5 ? Math.round(n.b.cadence / 2) : 0;
    }
    this.draft = scene !== Scene.RIDING ? 0 : this.fx & Fx.DRAFT ? DRAFT_CAP : draftFactor(near.map((n) => n.rel));
  }

  private pulled = '';
  private repaired = '';

  private sendRace(): void {
    const race = this.race!;
    const me = race.riders.get(ME);
    const racing = race.phase === Phase.RACE || race.phase === Phase.RESULT;
    const field = [...race.riders.values()].filter((r) => r.racing).length;
    const msg = [race.phase, race.left, race.lapOf(ME), race.laps, racing ? race.placeOf(ME) : 0, field, me?.item ?? 0, race.fxOf(ME)];
    const repair = race.repairOf(ME);
    if (repair.join() !== this.repaired && race.phase === Phase.RACE) {
      this.repaired = repair.join();
      this.mailbox.send(H2C.REPAIR, repair);
    }
    const pull = race.pullOf(ME);
    const pkey = `${pull.pct},${pull.towing}`;
    if (pkey !== this.pulled && race.phase === Phase.RACE) {
      this.pulled = pkey;
      this.mailbox.send(H2C.PULL, [pull.pct, pull.towing]);
    }
    const key = msg.join();
    if (key === this.sent) return;
    this.sent = key;
    this.mailbox.send(H2C.RACE, msg);
  }
}
