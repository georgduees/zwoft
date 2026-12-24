// One crit race with its bots, as both the browser host (CRIT against
// bots, src/host/crit.ts) and the room server (races with people,
// rooms.mjs) run it. The referee (crit.mjs) decides, the bots
// (crit-bots.mjs) ride; this core keeps them in step and says what changed
// for whom, so the two transports (cart mailbox, WebSocket) only translate:
//
//   refill(humans)        between races: bots fill the field up
//   step(dtS, humans)     moves on; returns the referee's events, the result
//                         when a race just ended, the tacks when they changed
//   act(id, action, q)    a person's USE (0 item/BOOST, 1 pump, 2 throw tube,
//                         3 push on/off)
//   setLane(id, lane)     a person's lane (0-2)
//   updates(id)           RACE / PULL / REPAIR for that person, only on change
//   watchState()          RACE as spectators see it

import { CritRace, Phase, leftWire } from './crit.mjs';
import { CritBots, FIELD } from './crit-bots.mjs';
import { CUP, effortPoints } from './cup.mjs';

export const Action = { USE: 0, PUMP: 1, THROW: 2, PUSH: 3 };

export class CritCore {
  /**
   * `track`: crit track (cart route number); `once`: race once (events);
   * bots: ids from `botId0`, `strength` (pens), `skill`, `rubber` (catch-up,
   * only against bots alone); `field`: riders per race; `laps`: instead of
   * the track's (tests, ?short=1).
   */
  constructor({ seed = 1, track, once = false, botId0 = 200, strength = 1, skill = 'NORMAL', rubber = false, field = FIELD, laps } = {}) {
    this.race = new CritRace({ seed, track, once, laps });
    this.bots = new CritBots(this.race, { id0: botId0, strength, skill, rubber, seed });
    this.field = field;
    this.t = 0;
    this.sent = new Map();
    this.tacksKey = '';
    /** helping and effort in the race, by id (bonus()) */
    this.tally = new Map();
  }

  /** The tally of rider `id`: help points, effort as seconds and share-seconds. */
  tallyOf(id) {
    let t = this.tally.get(id);
    if (!t) this.tally.set(id, (t = { help: 0, s: 0, share: 0 }));
    return t;
  }

  /** Helping counts: a tube that reached a rider, a push. */
  count(events) {
    for (const e of events) {
      if (e.kind === 'throw' && e.hit) this.tallyOf(e.id).help += CUP.help.throw;
      else if (e.kind === 'push') this.tallyOf(e.id).help += CUP.help.push;
    }
    return events;
  }

  /** `dtS` seconds of rider `id` at `share` of the own FTP (people; the bots count themselves), in the race only. */
  effort(id, share, dtS) {
    if (this.race.phase !== Phase.RACE || !(share >= 0)) return;
    const t = this.tallyOf(id);
    t.s += dtS;
    t.share += Math.min(2, share) * dtS;
  }

  /** The race's bonus by id: {help (capped: tubes, pushes, towing), effort points} (cup.mjs). */
  bonus() {
    const ids = new Set([...this.tally.keys(), ...this.race.riders.keys()]);
    return new Map([...ids].map((id) => {
      const t = this.tally.get(id) ?? { help: 0, s: 0, share: 0 };
      const tow = Math.floor((this.race.riders.get(id)?.towS ?? 0) / CUP.help.towS);
      const share = t.s ? t.share / t.s : 0;
      return [id, { help: Math.min(CUP.help.max, t.help + tow), effort: effortPoints(share), share }];
    }));
  }

  /** (id) => whether that person pedals now (a flat is fixed on the spot); bots always do. */
  set pedaling(fn) {
    this.race.pedaling = (id) => id >= this.bots.id0 || fn(id);
  }

  join(id, name) {
    this.race.join(id, { name });
  }

  leave(id) {
    this.race.leave(id);
    this.sent.delete(id);
  }

  /** Between races: bots fill the field up to `field` beside `humans` people. Returns {added, removed}. */
  refill(humans) {
    if (this.race.phase === Phase.RACE) return { added: [], removed: [] };
    return this.bots.fill(this.field - humans);
  }

  /** Moves the race `dtS` s on; `humans`: the people's race distances by id. */
  step(dtS, humans) {
    const race = this.race;
    this.t += dtS;
    const at = [...humans.values()];
    this.bots.tick(dtS, at, [...humans.keys()].map((id) => race.riders.get(id)?.lane));
    const before = race.phase;
    const distances = new Map(humans);
    for (const b of this.bots.list) distances.set(b.id, b.m);
    const events = race.tick(this.t, distances);
    events.push(...this.bots.useItems(at));
    for (const b of this.bots.list) this.effort(b.id, b.powerW / b.ftpW, dtS);
    this.count(events);
    const result = before !== race.phase && race.phase === Phase.RESULT ? race.result : null;
    const tacks = race.tacks;
    const key = tacks.join();
    const changed = key !== this.tacksKey;
    this.tacksKey = key;
    return { events, result, tacks: changed ? tacks : null };
  }

  /** A person's lane (0 left .. 2 right); ignored while pushing or pushed. */
  setLane(id, lane) {
    return this.race.setLane(id, lane);
  }

  /** A person's USE: 0 the item (or BOOST), 1 a pump stroke, 2 throw the spare tube, 3 push on/off; q = timing 0-2. */
  act(id, action = Action.USE, q = 0) {
    if (action === Action.PUSH) return this.count(this.race.push(id));
    if (action === Action.PUMP) return this.race.pump(id, q);
    if (action === Action.THROW) return this.count(this.race.throwTube(id, q));
    return this.race.use(id, true);
  }

  /** RACE state for one person: phase, time left (wire), lap, laps, place, field, item, effects. */
  raceState(id) {
    const race = this.race;
    const me = race.riders.get(id);
    const racing = (race.phase === Phase.RACE || race.phase === Phase.RESULT) && me?.racing;
    const field = [...race.riders.values()].filter((r) => r.racing).length;
    return [race.phase, leftWire(race.left), race.lapOf(id), race.laps, racing ? race.placeOf(id) : 0, field, me?.item ?? 0, race.fxOf(id)];
  }

  /** What changed for this person since the last call: [['race', [...]], ['pull', [pct, towing]], ['repair', [...]]]. */
  updates(id) {
    const race = this.race;
    const last = this.sent.get(id) ?? {};
    this.sent.set(id, last);
    const out = [];
    const put = (kind, value) => {
      const key = value.join();
      if (last[kind] === key) return;
      last[kind] = key;
      out.push([kind, value]);
    };
    if (race.phase === Phase.RACE) {
      const pull = race.pullOf(id);
      put('repair', race.repairOf(id));
      put('pull', [pull.pct, pull.towing]);
    }
    put('race', this.raceState(id));
    return out;
  }

  /** The race as a spectator sees it: no place, item or effects; the leader's lap. */
  watchState() {
    const race = this.race;
    const leader = race.order()[0];
    const field = [...race.riders.values()].filter((r) => r.racing).length;
    return [race.phase, leftWire(race.left), leader === undefined ? 0 : race.lapOf(leader), race.laps, 0, field, 0, 0];
  }
}
