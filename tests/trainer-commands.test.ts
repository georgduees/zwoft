import { describe, expect, it, vi } from 'vitest';
import type { BluetoothLike } from '../src/ble/devices';
import { FITNESS_MACHINE_FEATURE } from '../src/ble/ftms';
import { GPIO_SIZE, PIN, Scene, TrainerMode } from '../src/bridge/layout';
import { writeS16, writeU16 } from '../src/bridge/live';
import { Host } from '../src/host/host';
import { TrainerControl } from '../src/host/trainer-control';

/** A trainer whose answers the test decides: an FTMS result code, or null for silence. */
function trainer(answer: (bytes: number[]) => number | null) {
  const writes: number[][] = [];
  const char = (uuid: number) => {
    const c = new EventTarget() as EventTarget & Record<string, unknown>;
    c.startNotifications = async () => c;
    c.readValue = async () => new DataView(new ArrayBuffer(uuid === FITNESS_MACHINE_FEATURE ? 8 : 6));
    c.writeValueWithResponse = async (b: Uint8Array) => {
      const bytes = [...b];
      writes.push(bytes);
      const result = answer(bytes);
      if (result === null) return;
      const event = new Event('characteristicvaluechanged');
      Object.defineProperty(event, 'target', { value: { value: new DataView(new Uint8Array([0x80, bytes[0]!, result]).buffer) } });
      c.dispatchEvent(event);
    };
    return c;
  };
  const chars = new Map<number, ReturnType<typeof char>>();
  const service = { getCharacteristic: async (uuid: number) => chars.get(uuid) ?? chars.set(uuid, char(uuid)).get(uuid) };
  const device = Object.assign(new EventTarget(), {
    id: 't', name: 'T',
    gatt: { connected: true, connect: async () => ({ getPrimaryService: async () => service }), disconnect: () => {} },
  });
  const bluetooth = { requestDevice: async () => device } as unknown as BluetoothLike;
  return { bluetooth, writes, settings: () => writes.filter((w) => w[0] === 0x11 || w[0] === 0x05) };
}

describe('trainer commands', () => {
  it('keeps one command under way: a silent trainer gets the latest grade, not every old one', async () => {
    vi.useFakeTimers();
    try {
      let silent = false;
      const t = trainer(() => (silent ? null : 1));
      const gpio = new Array<number>(GPIO_SIZE).fill(0);
      const host = new Host(gpio, t.bluetooth);
      host.start();
      await host.connect('trainer');
      gpio[PIN.SCENE] = Scene.RIDING;
      gpio[PIN.TRAINER_MODE] = TrainerMode.SIM;
      let now = 0;
      const ride = async (s: number) => {
        for (let i = 0; i < s * 10; i++) {
          now += 100;
          writeS16(gpio, PIN.GRADE, Math.round(Math.sin(now / 5000) * 800));
          host.tick(now);
          await vi.advanceTimersByTimeAsync(100);
        }
      };
      await ride(5);
      silent = true;
      await ride(60);
      silent = false;
      const before = t.settings().length;
      await vi.advanceTimersByTimeAsync(5000); // the page does not tick: only what was queued goes out
      expect(t.settings().length - before).toBeLessThanOrEqual(1);
      await ride(3);
      expect(t.settings().length - before).toBeGreaterThanOrEqual(2); // and it follows again
    } finally {
      vi.useRealTimers();
    }
  });

  it('repeats an ERG target and the flat road at a pause when the trainer did not take them', () => {
    const c = new TrainerControl();
    const erg = { gradePct: 0, trainerMode: TrainerMode.ERG, targetPowerW: 250, scene: Scene.RIDING, gear: 0 };
    expect(c.next(erg, 0)).toEqual({ kind: 'power', watts: 250 });
    c.result(false);
    expect(c.next(erg, 1500)).toBeNull();
    expect(c.next(erg, 2000)).toEqual({ kind: 'power', watts: 250 });
    c.result(true);
    expect(c.next(erg, 60_000)).toBeNull();
    const pause = { ...erg, scene: Scene.PAUSED };
    expect(c.next(pause, 61_000)?.kind).toBe('grade');
    c.result(false);
    expect(c.next(pause, 63_000)?.kind).toBe('grade');
  });

  it('takes the control back when another app had it', async () => {
    let mine = true;
    const t = trainer(([op]) => {
      if (op === 0x00) mine = true;
      return mine ? 1 : 5;
    });
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const host = new Host(gpio, t.bluetooth);
    host.start();
    await host.connect('trainer');
    gpio[PIN.SCENE] = Scene.RIDING;
    gpio[PIN.TRAINER_MODE] = TrainerMode.ERG;
    writeU16(gpio, PIN.TARGET_POWER, 200);
    mine = false;
    host.tick(0);
    await new Promise((r) => setTimeout(r, 20));
    expect(t.writes.slice(-4).map((w) => w[0])).toEqual([0x05, 0x00, 0x07, 0x05]);
    expect(mine).toBe(true);
  });
});
