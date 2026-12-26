import { describe, expect, it } from 'vitest';
import { eventCode, findEvent, occurrences, penFor, resultKey, startRooms, tzOffsetMin, zonedMs, type Schedule } from '../server/events.mjs';
import { parseRoomCode } from '../src/host/room-code';
import schedule from '../public/events.json';

const S: Schedule = {
  timezone: 'Europe/Berlin',
  events: [
    { id: 'tue', name: 'TUESDAY CRIT', route: 4, days: [2], time: '19:00', pens: true, fair: 'real' },
    { id: 'hour', name: 'HOURLY', route: 4, every: 'hour', minute: 30 },
  ],
};

describe('event schedule', () => {
  it('converts Berlin wall clock to UTC, winter and summer', () => {
    expect(tzOffsetMin('Europe/Berlin', Date.UTC(2026, 11, 8, 12))).toBe(60);
    expect(tzOffsetMin('Europe/Berlin', Date.UTC(2026, 6, 8, 12))).toBe(120);
    expect(new Date(zonedMs('Europe/Berlin', 2026, 11, 8, 19, 0)).toISOString()).toBe('2026-12-08T18:00:00.000Z');
    expect(new Date(zonedMs('Europe/Berlin', 2026, 6, 7, 19, 0)).toISOString()).toBe('2026-07-07T17:00:00.000Z');
  });

  it('lists the starts in a window, soonest first', () => {
    const from = Date.UTC(2026, 11, 6, 0, 0); // Sunday
    const list = occurrences(S, from, from + 7 * 86_400_000);
    const tue = list.filter((o) => o.event.id === 'tue');
    expect(tue.map((o) => new Date(o.start).toISOString())).toEqual(['2026-12-08T18:00:00.000Z']);
    const hourly = list.filter((o) => o.event.id === 'hour');
    expect(hourly).toHaveLength(7 * 24);
    expect(new Date(hourly[0]!.start).toISOString()).toBe('2026-12-06T00:30:00.000Z');
    expect(list.map((o) => o.start)).toEqual([...list.map((o) => o.start)].sort((a, b) => a - b));
  });

  it('gives every start (and pen) its own valid room code', () => {
    const start = Date.UTC(2026, 11, 8, 18);
    const rooms = startRooms(S.events[0]!, start);
    expect(rooms.map((r) => r.pen)).toEqual(['A', 'B', 'C', 'D']);
    for (const r of rooms) expect(parseRoomCode(r.code)).toBe(r.code);
    expect(new Set(rooms.map((r) => r.code)).size).toBe(4);
    expect(eventCode('tue', start, 'A')).toBe(rooms[0]!.code); // stable
    expect(eventCode('tue', start + 7 * 86_400_000, 'A')).not.toBe(rooms[0]!.code);
  });

  it('finds the event of a room code only while it is open', () => {
    const start = Date.UTC(2026, 11, 8, 18);
    const code = eventCode('tue', start, 'B');
    expect(findEvent(S, code, start - 20 * 60_000)).toMatchObject({ pen: 'B', start, event: { id: 'tue' } });
    expect(findEvent(S, code, start + 10 * 60_000)?.pen).toBe('B');
    expect(findEvent(S, code, start - 2 * 3_600_000)).toBeNull();
    expect(findEvent(S, 'ABCDE', start)).toBeNull();
  });

  it('puts riders in pens by W/kg', () => {
    expect(penFor(320, 75)).toBe('A');
    expect(penFor(250, 75)).toBe('B');
    expect(penFor(200, 75)).toBe('C');
    expect(penFor(150, 75)).toBe('D');
  });

  it('names results', () => {
    expect(resultKey('tue', Date.UTC(2026, 11, 8, 18), 'B')).toBe('tue-202612081800-B');
  });

  it('ships a schedule that parses', () => {
    const s = schedule as Schedule;
    expect(s.events.length).toBeGreaterThan(0);
    for (const e of s.events) expect([1, 2, 3, 4]).toContain(e.route);
    expect(occurrences(s, Date.now(), Date.now() + 2 * 3_600_000).length).toBeGreaterThan(0); // the hourly crit
  });
});

describe('event rooms on the server', async () => {
  const { EventEmitter } = await import('node:events');
  const { CRIT, Phase, leftWire } = await import('../server/crit.mjs');
  const { MsgType, decode, encode } = await import('../server/protocol.mjs');
  type Msg = import('../server/protocol.mjs').NetMessage;
  const { Rooms } = await import('../server/rooms.mjs');
  class Conn extends EventEmitter {
    got: Msg[] = [];
    send(b: Uint8Array) { this.got.push(decode(b)!); }
    close() { this.emit('close'); }
    say(m: Msg) { this.emit('message', encode(m)); }
    of<T extends Msg['type']>(t: T) { return this.got.filter((m) => m.type === t) as Extract<Msg, { type: T }>[]; }
  }
  const start = Date.UTC(2026, 11, 8, 18);

  it('a crit event warms up until its start, takes route and rule from the schedule, races once and reports', () => {
    let now = start - 10 * 60_000;
    const records: unknown[] = [];
    const rooms = new Rooms({ now: () => now, schedule: () => S, onResult: (r) => records.push(r) });
    const a = new Conn();
    rooms.attach(a);
    const code = eventCode('tue', start, 'B');
    a.say({ type: MsgType.JOIN, code, route: 1, jersey: 0, public: false, real: false, name: 'ANNA' });
    expect(a.of(MsgType.WELCOME)[0]?.route).toBe(4); // the schedule's route, not the rider's
    expect(a.of(MsgType.RULES)[0]?.real).toBe(true); // the schedule's rule
    expect(rooms.list().map((r) => r.code)).toContain(code); // events are public
    const run = (s: number, m?: () => number) => {
      for (let i = 0; i < s * 5; i++) {
        now += 200;
        if (m) a.say({ type: MsgType.STATE, state: { distanceM: m(), speedKmh: 40, powerW: 300, heartRate: 0, cadenceRpm: 90, wattsPerKg: 4, flags: 0 } });
        rooms.tick();
      }
    };
    run(1);
    const race = () => a.of(MsgType.RACE).at(-1)!.race;
    expect(race()[0]).toBe(Phase.WARMUP);
    expect(race()[1]).toBe(leftWire(10 * 60 - 1 - CRIT.countdownS)); // minutes on the wire
    expect(race()[1]).toBe(210);
    run(10 * 60 - CRIT.countdownS - 2);
    expect(race()[0]).toBe(Phase.WARMUP);
    run(3);
    expect(race()[0]).toBe(Phase.COUNTDOWN);
    while (race()[0] !== Phase.RACE) run(0.2);
    expect(Math.abs(now - start)).toBeLessThanOrEqual(400); // GO on time
    let m = 0;
    for (let s = 0; s < 900 && race()[0] === Phase.RACE; s++) run(1, () => (m += 2.4));
    expect(race()[0]).toBe(Phase.RESULT);
    run(CRIT.resultS + 30);
    expect(race()[0]).toBe(Phase.RESULT); // once: no next race
    expect(records).toHaveLength(1);
    const rec = records[0] as { key: string; name: string; pen: string; fair: string; riders: { name: string; bot: boolean; timeS: number | null; place: number }[] };
    expect(rec).toMatchObject({ key: `tue-202612081800-B`, name: 'TUESDAY CRIT', pen: 'B', fair: 'real' });
    expect(rec.riders).toHaveLength(8);
    const anna = rec.riders.find((r) => r.name === 'ANNA')!;
    expect(anna.bot).toBe(false);
    expect(anna.timeS).toBeGreaterThan(200); // a race of about 3 km
  });

  it('who finished an event race is in its result, also when they leave before the others are done', () => {
    const go = (benLeaves: boolean) => {
      let now = start - 60_000;
      const records: import('../server/rooms.mjs').EventResult[] = [];
      const rooms = new Rooms({ now: () => now, schedule: () => S, onResult: (r) => records.push(r) });
      const code = eventCode('tue', start, 'B');
      const people = new Map(['ANNA', 'BEN'].map((name) => {
        const c = new Conn();
        rooms.attach(c);
        c.say({ type: MsgType.JOIN, code, route: 1, jersey: 0, public: false, name });
        return [name, c] as const;
      }));
      const run = (s: number, m: (name: string) => number) => {
        for (let i = 0; i < s * 5; i++) {
          now += 200;
          for (const [name, c] of people) c.say({ type: MsgType.STATE, state: { distanceM: m(name), speedKmh: 40, powerW: 300, heartRate: 0, cadenceRpm: 90, wattsPerKg: 4, flags: 0 } });
          rooms.tick();
        }
      };
      while (rooms.rooms.get(code)!.crit!.race.phase !== Phase.RACE) run(0.2, () => 0);
      run(5, (name) => (name === 'ANNA' ? 5000 : 100));
      const leave = (name: string) => { people.get(name)!.say({ type: MsgType.LEAVE }); people.delete(name); };
      leave('ANNA'); // she won and goes to have a shower
      run(5, () => 200);
      if (benLeaves) leave('BEN'); else run(1, () => 5000);
      expect(records).toHaveLength(1);
      return records[0]!.riders;
    };
    expect(go(false).slice(0, 2)).toMatchObject([{ place: 1, name: 'ANNA', bot: false }, { place: 2, name: 'BEN' }]);
    const left = go(true); // nobody is there any more: the result counts all the same
    expect(left[0]).toMatchObject({ place: 1, name: 'ANNA' });
    expect(left.filter((r) => !r.bot)).toHaveLength(1);
  });

  it('a code outside its window is an ordinary room', () => {
    const now = start - 3 * 3_600_000;
    const rooms = new Rooms({ now: () => now, schedule: () => S });
    const a = new Conn();
    rooms.attach(a);
    a.say({ type: MsgType.JOIN, code: eventCode('tue', start, 'B'), route: 1, jersey: 0, public: false, name: 'ANNA' });
    expect(a.of(MsgType.WELCOME)[0]?.route).toBe(1);
  });
});

describe('event results over HTTP', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createServer } = await import('../server/zwoft-api.mjs');
  it('keeps results in a file and serves them, with a share preview', async () => {
    const start = Date.UTC(2026, 11, 8, 18);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zwoft-'));
    const file = path.join(dir, 'results.json');
    const api = createServer({ port: 0, publicUrl: 'https://x/zwoft-api', siteUrl: 'https://www.duees.de/zwoft/', clientId: '', clientSecret: '', stravaBase: 'http://127.0.0.1:1', allowedOrigins: [], resultsFile: file });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(api.address() as import('node:net').AddressInfo).port}`;
    const record = { key: 'tue-202612081800-B', id: 'tue', name: 'TUESDAY CRIT', pen: 'B', route: 4, start, fair: 'real', riders: [{ place: 1, name: 'ANNA', bot: false, timeS: 421.3, km: 4.8 }] };
    (api.rooms as unknown as { onResult: (r: unknown) => void }).onResult(record);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual([record]);
    // somebody opens the event's link again later and races alone: the result stays
    (api.rooms as unknown as { onResult: (r: unknown) => void }).onResult({ ...record, riders: [{ ...record.riders[0], name: 'LATE' }] });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual([record]);
    expect(await (await fetch(`${base}/events/results`)).json()).toEqual([record]);
    expect(await (await fetch(`${base}/events/results/tue-202612081800-B`)).json()).toEqual(record);
    expect((await fetch(`${base}/events/results/nope-1`)).status).toBe(404);
    const page = await (await fetch(`${base}/e/tue-202612081800-B`)).text();
    expect(page).toContain('TUESDAY CRIT B · Zwoft race result');
    expect(page).toContain('1. ANNA 7:01');
    expect(page).toContain('https://www.duees.de/zwoft/events.html#tue-202612081800-B');
    api.close();
  });
});

describe('events in the game and on the page', async () => {
  const { upcomingEvents } = await import('../src/host/group');
  const { upcoming, raceTime, behind, shareText } = await import('../src/events/view');
  const now = Date.UTC(2026, 11, 8, 17, 45); // Tuesday 18:45 in Berlin

  it('the menu gets the next three starts, your pen and minutes to go', () => {
    const list = upcomingEvents(S, now, 'B');
    expect(list[0]).toEqual({ name: 'TUESDAY CRIT B', route: 4, minutes: 15, code: eventCode('tue', Date.UTC(2026, 11, 8, 18), 'B') });
    expect(list[1]).toMatchObject({ name: 'HOURLY', minutes: 45 });
    expect(list).toHaveLength(2); // each event once
    expect(upcomingEvents(S, Date.UTC(2026, 11, 6, 8, 0), 'B')[1]).toMatchObject({ name: 'TUESDAY CRIT B', minutes: 180 + 58 }); // 58 h ahead
    expect(upcomingEvents(null, now, 'B')).toEqual([]);
  });

  it('the page lists every event once and the hourly ones for three hours', () => {
    const list = upcoming(S, now);
    expect(list.filter((u) => u.event.id === 'tue')).toHaveLength(1);
    expect(list.filter((u) => u.event.id === 'hour')).toHaveLength(3);
    expect(list[0]!.rooms).toHaveLength(4);
  });

  it('reads results', () => {
    expect(raceTime(421.3)).toBe('7:01');
    expect(raceTime(3723)).toBe('1:02:03');
    expect(raceTime(null)).toBe('DNF');
    const r = { key: 'k', id: 'tue', name: 'TUESDAY CRIT', pen: 'B', route: 4, start: now, fair: 'real' as const, riders: [
      { place: 1, name: 'BOLT', bot: true, timeS: 400, km: 4.8 },
      { place: 2, name: 'ANNA', bot: false, timeS: 412, km: 4.8 },
      { place: 3, name: 'BEN', bot: false, timeS: null, km: 4.1 },
    ] };
    expect(behind(r, 412)).toBe('+0:12');
    expect(behind(r, 400)).toBe('');
    expect(shareText(r)).toBe('TUESDAY CRIT B on Zwoft: 2. ANNA 6:52, 3. BEN DNF');
  });
});
