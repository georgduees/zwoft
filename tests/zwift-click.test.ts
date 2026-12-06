import { describe, expect, it } from 'vitest';
import { parseClickButtons, noButtons, CLICK_V2_SERVICE, type ClickButtons } from '../src/ble/zwift-click';
import { ControllerInput, InputEvent, P8, HOLD_MS } from '../src/host/controller-input';
import { createMockBluetooth } from '../src/ble/mock';
import { Host } from '../src/host/host';
import { CONTROLLER_KIND, DeviceState, GPIO_SIZE, H2C, PIN } from '../src/bridge/layout';
import { Mailbox, type Message } from '../src/bridge/mailbox';

const dv = (bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);
const with_ = (over: Partial<ClickButtons>): ClickButtons => ({ ...noButtons(), ...over });

describe('parseClickButtons', () => {
  it('decodes the v2 active-low bitmap', () => {
    expect(parseClickButtons(dv([0x23, 0x08, 0xfe, 0x23]))).toEqual(with_({ left: true }));
    // 0x11ff with plus (0x1000) and a (0x10) cleared = 0x01ef
    expect(parseClickButtons(dv([0x23, 0x08, 0xef, 0x03]))).toEqual(with_({ a: true, plus: true }));
  });

  it('decodes legacy v1 plus/minus and rejects unknown frames', () => {
    expect(parseClickButtons(dv([0x37, 0x08, 1, 0x10, 0]))).toEqual(with_({ minus: true }));
    expect(parseClickButtons(dv([0x19, 0x08, 0]))).toBeNull();
    expect(parseClickButtons(dv([0x23]))).toBeNull();
  });
});

describe('ControllerInput', () => {
  it('maps the D-pad and A/B to PICO-8 buttons, merged across pods', () => {
    const input = new ControllerInput();
    input.update(0, with_({ up: true }), 0);
    input.update(1, with_({ a: true }), 0);
    expect(input.bits()).toBe(P8.UP | P8.X);
    input.update(0, noButtons(), 10);
    input.update(1, with_({ b: true }), 10);
    expect(input.bits()).toBe(P8.O);
  });

  it('turns short +/- presses into shifts and holds into one lane change', () => {
    const input = new ControllerInput();
    input.update(1, with_({ plus: true }), 0);
    input.update(1, noButtons(), 100);
    expect(input.takeEvents(100)).toEqual([InputEvent.SHIFT_UP]);

    input.update(0, with_({ minus: true }), 200);
    expect(input.takeEvents(200 + HOLD_MS - 1)).toEqual([]);
    expect(input.takeEvents(200 + HOLD_MS)).toEqual([InputEvent.LANE_LEFT]);
    expect(input.takeEvents(200 + 2 * HOLD_MS)).toEqual([]);
    input.update(0, noButtons(), 1500);
    expect(input.takeEvents(1500)).toEqual([]);
  });

  it('reports Y and Z once per press', () => {
    const input = new ControllerInput();
    input.update(1, with_({ y: true }), 0);
    input.update(1, with_({ y: true }), 5);
    input.update(1, with_({ z: true }), 10);
    expect(input.takeEvents(10)).toEqual([InputEvent.Y]);
    input.update(1, with_({}), 100); // Z counts on release
    expect(input.takeEvents(100)).toEqual([InputEvent.Z]);
  });

  it('reports Z held as a push, without a tap', () => {
    const input = new ControllerInput();
    input.update(0, with_({ z: true }), 0);
    expect(input.takeEvents(HOLD_MS)).toEqual([InputEvent.Z_HOLD]);
    input.update(0, with_({}), HOLD_MS + 50);
    expect(input.takeEvents(HOLD_MS + 50)).toEqual([]);
  });
});

describe('Host with Click pods', () => {
  it('connects both pods, feeds PICO-8 buttons and sends events to the cart', async () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const buttons = [P8.LEFT, 0, 0, 0, 0, 0, 0, 0]; // a touch press that must survive
    const bluetooth = createMockBluetooth();
    const host = new Host(gpio, bluetooth, { buttons });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    await host.connectController();
    await host.connectController();
    expect(bluetooth.log.requests).toEqual([CLICK_V2_SERVICE, CLICK_V2_SERVICE]);
    expect(host.controllers.map((c) => c.state)).toEqual([DeviceState.CONNECTED, DeviceState.CONNECTED]);
    expect(host.controllers.map((c) => c.name)).toEqual(['Zwift Click L', 'Zwift Click R']);
    // RideOn handshake for v2
    expect(bluetooth.log.writes[0]?.slice(0, 6)).toEqual([0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e]);

    const received: Message[] = [];
    const frames = (n: number) => {
      for (let i = 0; i < n; i++) { received.push(...cart.poll()); host.tick(performance.now()); }
    };
    bluetooth.click.press(1, 'a');
    frames(1);
    expect(buttons[0]).toBe(P8.LEFT | P8.X);
    bluetooth.click.release(1, 'a');
    bluetooth.click.press(1, 'y');
    frames(12);
    expect(buttons[0]).toBe(P8.LEFT);
    const devices = received.filter((m) => m.type === H2C.DEVICE).map((m) => m.payload.slice(0, 2));
    expect(devices).toContainEqual([CONTROLLER_KIND + 1, DeviceState.CONNECTED]);
    expect(received.filter((m) => m.type === H2C.INPUT)).toEqual([{ type: H2C.INPUT, payload: [InputEvent.Y] }]);

    host.disconnectController(0);
    host.disconnectController(1);
    expect(host.controllers.every((c) => c.state === DeviceState.NONE)).toBe(true);
  });
});
