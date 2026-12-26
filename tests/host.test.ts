import { describe, expect, it } from 'vitest';
import { C2H, DeviceState, GPIO_SIZE, H2C, HostFlag, PIN, Scene, TrainerMode } from '../src/bridge/layout';
import { readU16, writeS16 } from '../src/bridge/live';
import { Mailbox, decodeText, type Message } from '../src/bridge/mailbox';
import { createMockBluetooth } from '../src/ble/mock';
import { Host } from '../src/host/host';
import { SensorHub, STALE_MS } from '../src/host/sensors';
import { TrainerControl, KEEPALIVE_MS } from '../src/host/trainer-control';
import { MemoryRideStore } from '../src/record/store';
import { createRoomCode, parseRoomCode } from '../src/host/room-code';

describe('SensorHub', () => {
  it('prefers dedicated sensors over trainer values and ignores stale readings', () => {
    const hub = new SensorHub();
    hub.push('trainer', { powerW: 200, cadenceRpm: 80, heartRate: 120 }, 0);
    hub.push('power', { powerW: 210 }, 0);
    expect(hub.raw(10)).toMatchObject({ powerW: 210, cadenceRpm: 80, heartRate: 120 });
    hub.push('trainer', { powerW: 205 }, STALE_MS);
    expect(hub.raw(STALE_MS + 1).powerW).toBe(205); // power meter went stale
    hub.drop('trainer');
    expect(hub.raw(STALE_MS + 1).powerW).toBe(0);
  });

  it('averages power over 3 seconds for display', () => {
    const hub = new SensorHub();
    hub.push('power', { powerW: 100 }, 0);
    hub.live(0);
    hub.push('power', { powerW: 300 }, 100);
    expect(hub.live(100).powerW).toBe(200);
  });
});

describe('TrainerControl', () => {
  const ride = (over: Partial<Parameters<TrainerControl['next']>[0]>) => ({
    gradePct: 0, trainerMode: TrainerMode.SIM, targetPowerW: 0, scene: Scene.RIDING, gear: 0, ...over,
  });

  const grade = (gradePct: number, windMps = 0, crr = 0.004) => ({ kind: 'grade', gradePct, crr, windMps });

  it('sends grade changes at most once per second and skips tiny changes', () => {
    const c = new TrainerControl();
    expect(c.next(ride({ gradePct: 3.04 }), 0)).toEqual(grade(3));
    expect(c.next(ride({ gradePct: 4 }), 500)).toBeNull();
    expect(c.next(ride({ gradePct: 3.1 }), 1500)).toBeNull();
    expect(c.next(ride({ gradePct: 4 }), 1500)).toEqual(grade(4));
    expect(c.next(ride({ gradePct: 4 }), 1500 + KEEPALIVE_MS)).toEqual(grade(4));
  });

  it('ramps a sudden grade change in, at most 1.5 % a command', () => {
    const c = new TrainerControl();
    expect(c.next(ride({ gradePct: 0 }), 0)).toEqual(grade(0));
    expect(c.next(ride({ gradePct: 8 }), 1000)).toEqual(grade(1.5));
    expect(c.next(ride({ gradePct: 8 }), 2000)).toEqual(grade(3));
    expect(c.next(ride({ gradePct: -2 }), 3000)).toEqual(grade(1.5));
  });

  it("sends the route's surface and wind, scaled like the grade", () => {
    const c = new TrainerControl();
    c.difficultyPct = 50;
    c.crr = 0.007;
    c.windMps = 4;
    expect(c.next(ride({ gradePct: 2 }), 0)).toEqual(grade(1, 2, 0.007));
    c.windMps = 4.4;
    expect(c.next(ride({ gradePct: 2 }), 1500)).toBeNull(); // 0.2 m/s more for the trainer
    c.windMps = -2;
    expect(c.next(ride({ gradePct: 2 }), 3000)).toEqual(grade(1, -1, 0.007));
    expect(c.next(ride({ scene: Scene.PAUSED }), 5000)).toEqual(grade(0));
  });

  it('switches to ERG target power and back to a flat road when paused', () => {
    const c = new TrainerControl();
    expect(c.next(ride({ trainerMode: TrainerMode.ERG, targetPowerW: 250 }), 0)).toEqual({ kind: 'power', watts: 250 });
    expect(c.next(ride({ trainerMode: TrainerMode.ERG, targetPowerW: 251 }), 2000)).toBeNull();
    expect(c.next(ride({ scene: Scene.PAUSED, gradePct: 4 }), 3000)).toEqual(grade(0));
    expect(c.next(ride({ scene: Scene.PAUSED }), 20_000)).toBeNull();
  });
});

describe('room codes', () => {
  it('parses codes from the URL hash case-insensitively', () => {
    expect(parseRoomCode('#k7f2q')).toBe('K7F2Q');
    expect(parseRoomCode('#K0F2Q')).toBeNull(); // look-alike 0
    expect(parseRoomCode('')).toBeNull();
    expect(parseRoomCode(`#${createRoomCode(6)}`)).toHaveLength(6);
  });
});

describe('Host with a simulated cart', () => {
  const setup = () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const bluetooth = createMockBluetooth();
    let shots = 0;
    const host = new Host(gpio, bluetooth, { mock: true, onScreenshot: () => { shots++; } });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const received: Message[] = [];
    let now = 0;
    const frames = (n: number) => {
      for (let i = 0; i < n; i++) {
        now += 16;
        received.push(...cart.poll());
        host.tick(now);
      }
    };
    return { gpio, bluetooth, host, cart, received, frames, shots: () => shots };
  };

  it('turns on the cart\'s CPU/memory print after HELLO with ?debug=1, not without', () => {
    for (const debug of [true, false]) {
      const gpio = new Array<number>(GPIO_SIZE).fill(0);
      const host = new Host(gpio, createMockBluetooth(), { mock: true, debug });
      const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
      host.start();
      cart.send(C2H.HELLO, [4]);
      const got: Message[] = [];
      for (let i = 0, now = 0; i < 8; i++) { now += 16; got.push(...cart.poll()); host.tick(now); }
      expect(got.some((m) => m.type === H2C.DEBUG && m.payload[0] === 1)).toBe(debug);
    }
  });

  it('sends the ride numbers once a ridden second, fresh for every ride', () => {
    const { gpio, host, cart, received, frames } = setup();
    cart.send(C2H.HELLO, [2]);
    frames(4);
    gpio[PIN.SCENE] = Scene.RIDING;
    gpio[PIN.RIDER_POWER] = 200;
    frames(200); // 3.2 s
    const stats = received.filter((m) => m.type === H2C.STATS);
    expect(stats.length).toBe(3);
    expect(stats.at(-1)?.payload.slice(0, 2)).toEqual([200, 0]);
    gpio[PIN.SCENE] = Scene.PAUSED;
    frames(200);
    expect(received.filter((m) => m.type === H2C.STATS).length).toBe(3);
    cart.send(C2H.HELLO, [3]); // summary: the charts of the ride
    frames(20);
    const chart = received.find((m) => m.type === H2C.CHART);
    expect(chart?.payload.length).toBe(128);
    expect(chart?.payload[0]).toBe(50);
    cart.send(C2H.HELLO, [4]);
    frames(4);
    expect(host.stats.seconds).toBe(0);
  });

  it('says what an item does when you pick it up, the first three times', () => {
    const { host, received, frames } = setup();
    const race = (item: number) => (host as unknown as { raceBox: { send: (t: number, p: number[]) => void } }).raceBox.send(H2C.RACE, [3, 0, 1, 2, 1, 8, item, 0]);
    const hints = () => received.filter((m) => m.type === H2C.TOAST).map((m) => decodeText(m.payload)).filter((t) => t.startsWith('tacks'));
    for (let i = 0; i < 5; i++) {
      race(2);
      frames(2);
      race(2); // still held: no second toast
      race(0); // used
      frames(2);
    }
    expect(hints()).toEqual(Array(3).fill('tacks: x = spikes behind you'));
  });

  it('names the podium of the last race against bots to the summary, nothing after a plain ride', () => {
    const { host, cart, received, frames } = setup();
    cart.send(C2H.HELLO, [3]);
    frames(20);
    expect(received.some((m) => m.type === H2C.PODIUM)).toBe(false);
    host.crit.podium = ['MOSS', '', 'PIXIE'];
    cart.send(C2H.HELLO, [3]);
    frames(20);
    const podium = received.find((m) => m.type === H2C.PODIUM);
    expect(decodeText(podium?.payload ?? [])).toBe('moss,,pixie');
  });

  it('rides the demo rider without sensors: power, cadence and heart rate for the cart', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const host = new Host(gpio, createMockBluetooth(), {});
    host.start();
    gpio[PIN.SCENE] = Scene.RIDING;
    gpio[PIN.GEAR] = 17;
    for (let i = 0, now = 0; i < 600; i++) {
      now += 16;
      host.tick(now);
      gpio[PIN.RIDER_POWER] = gpio[PIN.POWER]!; // the cart rides with what it gets
      gpio[PIN.RIDER_POWER + 1] = gpio[PIN.POWER + 1]!;
    }
    expect(gpio[PIN.POWER]! + gpio[PIN.POWER + 1]! * 256).toBeGreaterThan(50);
    expect(gpio[PIN.CADENCE]).toBeGreaterThan(40);
    expect(gpio[PIN.HEART_RATE]).toBeGreaterThan(90);
    gpio[PIN.SCENE] = Scene.MENU;
    host.tick(10_000);
    expect(gpio[PIN.HEART_RATE]).toBe(0);
  });

  it("rides the route's surface and wind (PROFILE), and calm races", () => {
    const { gpio, host, cart, frames } = setup();
    cart.send(C2H.PROFILE, [75, 78, 8, 50, 50, 0, 0, 7]); // QUARRY HILL: gravel
    frames(10);
    gpio[PIN.SCENE] = Scene.RIDING;
    gpio[PIN.DISTANCE + 1] = 0x40; // 0.25 km
    frames(5);
    expect(host.control.crr).toBe(0.007);
    expect(Math.abs(host.control.windMps)).toBeGreaterThan(0);
    cart.send(C2H.CRIT, [1, 1, 0, 1]); // a race against bots
    frames(10);
    expect(host.control.windMps).toBe(0);
    expect(host.control.crr).toBe(0.004);
  });

  it('answers HELLO and connects a sensor on request', async () => {
    const { gpio, host, cart, received, frames } = setup();
    expect(gpio[PIN.VERSION]).toBe(1);
    cart.send(C2H.HELLO, [1]);
    frames(4);
    expect(received[0]).toEqual({ type: H2C.HELLO, payload: [1, 1] }); // first menu boot
    cart.send(C2H.HELLO, [1]);
    frames(4);
    expect(received.filter((m) => m.type === H2C.HELLO).at(-1)).toEqual({ type: H2C.HELLO, payload: [1, 0] });

    cart.send(C2H.CONNECT, [3]); // hr
    frames(4);
    await new Promise((r) => setTimeout(r, 10));
    frames(10);
    expect(host.devices.hr.state).toBe(DeviceState.CONNECTED);
    const device = received.filter((m) => m.type === H2C.DEVICE).at(-1);
    expect(device?.payload.slice(0, 2)).toEqual([3, DeviceState.CONNECTED]);
    expect(decodeText(device?.payload.slice(2) ?? [])).toBe('mock hrm');
    host.disconnect('hr');
  });

  it('writes sensor values and flags, and sends the trainer the cart grade', async () => {
    const { gpio, bluetooth, host, frames } = setup();
    await host.connect('trainer');
    await new Promise((r) => setTimeout(r, 300)); // first mock notification
    writeS16(gpio, PIN.GRADE, 420);
    gpio[PIN.TRAINER_MODE] = TrainerMode.SIM;
    gpio[PIN.SCENE] = Scene.RIDING;
    frames(5);
    expect(gpio[PIN.FLAGS]! & HostFlag.TRAINER).toBeTruthy();
    expect(gpio[PIN.FLAGS]! & HostFlag.MOCK).toBeTruthy();
    expect(readU16(gpio, PIN.POWER)).toBeGreaterThan(100);
    await new Promise((r) => setTimeout(r, 10));
    expect(bluetooth.log.writes.at(-1)?.slice(0, 1)).toEqual([0x11]);
    expect(bluetooth.log.writes.at(-1)?.[3]).toBe(210 & 0xff); // 4.2 % at the default 50 % trainer difficulty
    host.disconnect('trainer');
    frames(1);
    expect(gpio[PIN.FLAGS]! & HostFlag.TRAINER).toBe(0);
  });

  it('stands still with the cart: a hidden page rides, races and records nothing on old watts', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let hidden = false;
    let now = 0;
    const store = new MemoryRideStore();
    const host = new Host(gpio, createMockBluetooth(), { store, asleep: () => hidden, clock: () => now, now: () => now });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    cart.send(C2H.HELLO, [4]);
    cart.send(C2H.CRIT, [1, 1, 0, 1]);
    const run = (s: number, hz: number) => { for (let i = 0; i < s * hz; i++) { now += 1000 / hz; cart.poll(); host.tick(now); } };
    run(0.5, 60);
    gpio[PIN.SCENE] = Scene.RIDING;
    gpio[PIN.RIDER_POWER] = 200;
    run(5, 60);
    const before = { samples: host.recorder!.ride!.samples.length, seconds: host.stats.seconds, left: host.crit.race!.left, speed: readU16(gpio, PIN.RIDE_SPEED) };
    hidden = true;
    run(120, 1); // timers of a hidden page run once a second
    expect(host.recorder!.ride!.samples.length).toBe(before.samples);
    expect(host.stats.seconds).toBe(before.seconds);
    expect(host.crit.race!.left).toBe(before.left);
    expect(readU16(gpio, PIN.RIDE_SPEED)).toBe(before.speed);
    hidden = false;
    run(5, 60);
    expect(host.recorder!.ride!.samples.length).toBeGreaterThan(before.samples);
    expect(host.stats.seconds).toBeGreaterThan(before.seconds);
  });

  it('learns the max heart rate when the ride ends, not at the next one', () => {
    const data = new Map<string, string>();
    const memory = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const host = new Host(gpio, createMockBluetooth(), { memory });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    let now = 0;
    const run = (s: number) => { for (let i = 0; i < s * 60; i++) { now += 1000 / 60; host.hub.push('hr', { heartRate: 191 }, now); cart.poll(); host.tick(now); } };
    cart.send(C2H.HELLO, [2]);
    run(0.5);
    gpio[PIN.SCENE] = Scene.RIDING;
    run(15);
    gpio[PIN.SCENE] = Scene.SUMMARY;
    cart.send(C2H.HELLO, [3]);
    run(0.5);
    expect(data.get('zwoft.hrPeak')).toBe('191');
  });

  it('tells the rider when the ride cannot be saved', async () => {
    const store = new MemoryRideStore();
    store.put = async () => { throw new DOMException('full', 'QuotaExceededError'); };
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let now = 0;
    const host = new Host(gpio, createMockBluetooth(), { store, clock: () => now, now: () => now });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const toasts: string[] = [];
    const run = async (s: number) => {
      for (let i = 0; i < s * 60; i++) {
        now += 1000 / 60;
        for (const m of cart.poll()) if (m.type === H2C.TOAST) toasts.push(decodeText(m.payload));
        host.tick(now);
        await Promise.resolve();
      }
    };
    gpio[PIN.SCENE] = Scene.RIDING;
    await run(45);
    gpio[PIN.SCENE] = Scene.SUMMARY;
    await run(1);
    expect(toasts.filter((t) => t.includes('sav'))).toEqual(['saving failed: storage full?', 'ride saved', 'ride not saved: export it now']);
  });

  it('forwards screenshot requests', () => {
    const { cart, frames, shots } = setup();
    cart.send(C2H.SCREENSHOT);
    frames(4);
    expect(shots()).toBe(1);
  });
});
