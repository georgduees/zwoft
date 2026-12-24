import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, RETRY_MS } from '../src/host/link';
import { createMockBluetooth } from '../src/ble/mock';
import { Host } from '../src/host/host';
import { DeviceState, GPIO_SIZE, H2C, PIN } from '../src/bridge/layout';
import { Mailbox, decodeText } from '../src/bridge/mailbox';
import { P8 } from '../src/host/controller-input';

describe('Link', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const setup = () => {
    let drop: () => void = () => {};
    let fail = false;
    const opens: number[] = [];
    const events: string[] = [];
    const link = new Link(
      async (onDrop) => {
        opens.push(Date.now());
        if (fail) throw new Error('unreachable');
        drop = onDrop;
        return { disconnect: () => events.push('disconnect') };
      },
      { up: (_c, again) => events.push(again ? 'up again' : 'up'), down: () => events.push('down') },
    );
    return { link, events, opens, drop: () => drop(), setFail: (f: boolean) => { fail = f; } };
  };

  it('reconnects after a drop and retries with growing delays while unreachable', async () => {
    const t = setup();
    await t.link.start();
    t.setFail(true);
    t.drop();
    expect(t.events).toEqual(['up', 'down']);
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    await vi.advanceTimersByTimeAsync(RETRY_MS[1]);
    await vi.advanceTimersByTimeAsync(RETRY_MS[2]);
    expect(t.opens).toHaveLength(4);
    t.setFail(false);
    await vi.advanceTimersByTimeAsync(RETRY_MS[3]);
    expect(t.events).toEqual(['up', 'down', 'up again']);
    expect(t.link.connection).not.toBeNull();
  });

  it('stops retrying after stop()', async () => {
    const t = setup();
    await t.link.start();
    t.drop();
    t.link.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.opens).toHaveLength(1);
  });

  it('treats a drop during the handshake as one failed attempt, not a second reconnect loop', async () => {
    const opens: number[] = [];
    let dropInHandshake = true;
    let drop: () => void = () => {};
    const link = new Link(async (onDrop) => {
      opens.push(Date.now());
      drop = onDrop;
      // as openSensor: the disconnect event fires, then the pending GATT call rejects
      if (dropInHandshake) { onDrop(); throw new Error('GATT server disconnected'); }
      return { disconnect: () => {} };
    }, { up: () => {}, down: () => {} });
    await expect(link.start()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(opens).toHaveLength(1); // the first connection failed for good: nothing goes on behind the UI

    dropInHandshake = false;
    await link.start();
    dropInHandshake = true;
    drop();
    await vi.advanceTimersByTimeAsync(RETRY_MS[0] + RETRY_MS[1] + RETRY_MS[2] + RETRY_MS[3]);
    expect(opens).toHaveLength(2 + 4); // one loop, not one more per failure
    link.stop();
  });
});

describe('Host reconnects', () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('brings a dropped heart-rate strap back without a new chooser', async () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const bluetooth = createMockBluetooth();
    const host = new Host(gpio, bluetooth);
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    await host.connect('hr');
    bluetooth.radio.setAvailable('mock-hr', false);
    bluetooth.radio.drop('mock-hr');
    expect(host.devices.hr.state).toBe(DeviceState.CONNECTING);
    await wait(RETRY_MS[0] + 100);
    expect(host.devices.hr.state).toBe(DeviceState.CONNECTING); // still unreachable
    bluetooth.radio.setAvailable('mock-hr', true);
    await wait(RETRY_MS[1] + 100);
    expect(host.devices.hr.state).toBe(DeviceState.CONNECTED);
    expect(bluetooth.log.requests).toHaveLength(1); // chooser opened only once

    const toasts: string[] = [];
    for (let i = 0; i < 20; i++) {
      for (const m of cart.poll()) if (m.type === H2C.TOAST) toasts.push(decodeText(m.payload));
      host.tick(performance.now());
    }
    expect(toasts).toEqual(['hr lost, reconnecting', 'hr back']);
    host.disconnect('hr');
  }, 10_000);

  it('releases held Click buttons when a pod sleeps and accepts input after it wakes', async () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const buttons = [0, 0, 0, 0, 0, 0, 0, 0];
    const bluetooth = createMockBluetooth();
    const host = new Host(gpio, bluetooth, { buttons });
    host.start();
    await host.connectController();
    bluetooth.click.press(0, 'up');
    host.tick(performance.now());
    expect(buttons[0]).toBe(P8.UP);

    bluetooth.radio.drop('mock-click-0'); // pod falls asleep with "up" held
    host.tick(performance.now());
    expect(buttons[0]).toBe(0);
    expect(host.controllers[0]?.state).toBe(DeviceState.CONNECTING);

    await wait(RETRY_MS[0] + 400); // reconnect incl. handshake delays
    expect(host.controllers[0]?.state).toBe(DeviceState.CONNECTED);
    bluetooth.click.release(0, 'up');
    bluetooth.click.press(0, 'down');
    host.tick(performance.now());
    expect(buttons[0]).toBe(P8.DOWN);
    host.disconnectController(0);
  }, 10_000);
});

describe('Host.restore', () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const store = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, data };
  };

  it('reconnects sensors paired before a reload, without the chooser', async () => {
    const bluetooth = createMockBluetooth();
    const paired = store();
    const first = new Host(new Array<number>(GPIO_SIZE).fill(0), bluetooth, { paired });
    await first.connect('hr');
    expect(JSON.parse(paired.data.get('zwoft.paired')!)).toEqual({ hr: 'mock-hr' });
    bluetooth.radio.drop('mock-hr'); // the page goes away
    // a new page: same browser grants, same storage
    const requests = bluetooth.log.requests.length;
    const second = new Host(new Array<number>(GPIO_SIZE).fill(0), bluetooth, { paired });
    await second.restore();
    expect(second.devices.hr.state).toBe(DeviceState.CONNECTED);
    expect(second.devices.trainer.state).toBe(DeviceState.NONE);
    expect(bluetooth.log.requests.length).toBe(requests);
    second.disconnect('hr');
    expect(JSON.parse(paired.data.get('zwoft.paired')!)).toEqual({});
  });

  it('leaves a remembered sensor unpaired and quiet when it does not answer', async () => {
    const bluetooth = createMockBluetooth();
    const paired = store();
    paired.setItem('zwoft.paired', JSON.stringify({ hr: 'mock-hr' }));
    await new Host(new Array<number>(GPIO_SIZE).fill(0), bluetooth, {}).connect('hr'); // grant
    bluetooth.radio.setAvailable('mock-hr', false);
    bluetooth.radio.drop('mock-hr');
    const host = new Host(new Array<number>(GPIO_SIZE).fill(0), bluetooth, { paired });
    await host.restore();
    expect(host.devices.hr.state).toBe(DeviceState.NONE);
  });

  it('keeps one link when a sensor is paired by hand while the remembered one comes back', async () => {
    const bluetooth = createMockBluetooth();
    const paired = store();
    paired.setItem('zwoft.paired', JSON.stringify({ hr: 'mock-hr' }));
    const device = await bluetooth.requestDevice({ filters: [{ services: [0x180d] }] });
    let choose: (d: BluetoothDevice) => void = () => {};
    const host = new Host(new Array<number>(GPIO_SIZE).fill(0), {
      getDevices: async () => [device],
      requestDevice: () => new Promise((resolve) => { choose = resolve; }),
    }, { paired });
    const byHand = host.connect('hr'); // the chooser is open
    await host.restore();
    choose(device);
    await byHand;
    host.disconnect('hr');
    await wait(RETRY_MS[0] + 200);
    expect(device.gatt?.connected).toBe(false); // no forgotten link brings it back
    expect(host.devices.hr.state).toBe(DeviceState.NONE);
  });

  it('does nothing without getDevices or remembered sensors', async () => {
    const { getDevices: _, ...bluetooth } = createMockBluetooth();
    const host = new Host(new Array<number>(GPIO_SIZE).fill(0), bluetooth, { paired: store() });
    await host.restore();
    expect(host.devices.hr.state).toBe(DeviceState.NONE);
  });
});
