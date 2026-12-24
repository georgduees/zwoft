import { describe, expect, it } from 'vitest';
import { GPIO_SIZE, MAILBOX, PIN } from '../src/bridge/layout';
import { Mailbox, encodeText, decodeText, type Message } from '../src/bridge/mailbox';
import { readRideState, readS16, writeS16, writeSensors, readU16 } from '../src/bridge/live';

const pair = () => {
  const gpio = new Array<number>(GPIO_SIZE).fill(0);
  return { gpio, host: new Mailbox(gpio, PIN.H2C, PIN.C2H), cart: new Mailbox(gpio, PIN.C2H, PIN.H2C) };
};

/** Polls both ends alternately, as host and cart do frame by frame. */
const run = (host: Mailbox, cart: Mailbox, frames = 20) => {
  const atHost: Message[] = [];
  const atCart: Message[] = [];
  for (let i = 0; i < frames; i++) {
    atCart.push(...cart.poll());
    atHost.push(...host.poll());
  }
  return { atHost, atCart };
};

describe('Mailbox', () => {
  it('delivers messages in both directions in order', () => {
    const { host, cart } = pair();
    host.send(1, [1]);
    host.send(2, [2, 3]);
    cart.send(5, [9]);
    const { atHost, atCart } = run(host, cart);
    expect(atCart).toEqual([{ type: 1, payload: [1] }, { type: 2, payload: [2, 3] }]);
    expect(atHost).toEqual([{ type: 5, payload: [9] }]);
    expect(host.pending).toBe(0);
  });

  it('splits and reassembles messages longer than one frame', () => {
    const { host, cart } = pair();
    const long = Array.from({ length: 70 }, (_, i) => i);
    host.send(3, long);
    expect(host.pending).toBe(3);
    const { atCart } = run(host, cart);
    expect(atCart).toEqual([{ type: 3, payload: long }]);
  });

  it('sends empty payloads and wraps the sequence number past 255', () => {
    const { host, cart } = pair();
    for (let i = 0; i < 300; i++) host.send(1, [i & 0xff]);
    const { atCart } = run(host, cart, 700);
    expect(atCart.map((m) => m.payload[0])).toEqual(Array.from({ length: 300 }, (_, i) => i & 0xff));
    host.send(2);
    expect(run(host, cart).atCart).toEqual([{ type: 2, payload: [] }]);
  });

  it('waits for an acknowledgement before overwriting a frame', () => {
    const { gpio, host } = pair();
    host.send(1, [7]);
    host.send(1, [8]);
    host.poll();
    host.poll();
    expect(gpio[PIN.H2C + MAILBOX.PAYLOAD]).toBe(7);
    expect(host.pending).toBe(1);
  });

  it('replaces a waiting state by a newer one, keeps other messages and finishes one under way', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const host = new Mailbox(gpio, PIN.H2C, PIN.C2H, new Set([8, 21]));
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    const long = (v: number) => new Array<number>(40).fill(v);
    host.send(21, long(0));
    host.poll(); // its first chunk is out; now the page is hidden for 10 minutes of a race
    for (let s = 1; s <= 600; s++) {
      host.send(8, [s & 0xff]);
      host.send(21, long(s & 0xff));
      if (s % 200 === 0) host.send(3, [s / 200]);
    }
    expect(host.pending).toBeLessThanOrEqual(8); // was 1800 frames: a minute of old news at 30 a second
    const { atCart } = run(host, cart);
    expect(atCart).toEqual([
      { type: 21, payload: long(0) },
      { type: 8, payload: [600 & 0xff] },
      { type: 21, payload: long(600 & 0xff) },
      { type: 3, payload: [1] }, { type: 3, payload: [2] }, { type: 3, payload: [3] },
    ]);
  });

  it('lets a newly loaded cart resync without losing later messages', () => {
    const { gpio, host, cart } = pair();
    host.send(1, [1]);
    host.poll(); // frame written, the old cart never reads it
    const fresh = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    fresh.sync();
    host.send(2, [2]);
    const { atCart } = run(host, fresh);
    expect(atCart).toEqual([{ type: 2, payload: [2] }]);
    void cart;
  });

  it('rejects invalid types and bytes', () => {
    const { host } = pair();
    expect(() => host.send(0)).toThrow(RangeError);
    expect(() => host.send(0x80)).toThrow(RangeError);
    expect(() => host.send(1, [256])).toThrow(RangeError);
  });
});

describe('text encoding', () => {
  it('lowercases for the PICO-8 font and replaces unsupported characters', () => {
    expect(decodeText(encodeText('KICKR Ü'))).toBe('kickr ?');
    expect(encodeText('abcdef', 3)).toHaveLength(3);
  });
});

describe('live fields', () => {
  it('writes sensors clamped into their byte ranges', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    writeSensors(gpio, { powerW: 1234.4, cadenceRpm: 300, heartRate: -3, speedKmh: 32.15 });
    expect(readU16(gpio, PIN.POWER)).toBe(1234);
    expect(gpio[PIN.CADENCE]).toBe(255);
    expect(gpio[PIN.HEART_RATE]).toBe(0);
    expect(readU16(gpio, PIN.SPEED)).toBe(322);
  });

  it('round-trips signed grade values', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    writeS16(gpio, PIN.GRADE, -450);
    expect(readS16(gpio, PIN.GRADE)).toBe(-450);
    gpio[PIN.TRAINER_MODE] = 1;
    expect(readRideState(gpio)).toMatchObject({ gradePct: -4.5, trainerMode: 1 });
  });
});
