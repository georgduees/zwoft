// Entry point: start screen (connect sensors, start the cart) and the host
// loop that bridges Web Bluetooth and the PICO-8 GPIO pins.

import type { BluetoothLike, SensorKind } from './ble/devices';
import type { MockClick, MockLog } from './ble/mock';
import { DeviceState } from './bridge/layout';
import { Host, type DeviceInfo } from './host/host';
import { parseRoomCode } from './host/room-code';

declare global {
  interface Window {
    pico8_gpio: number[];
    pico8_buttons?: number[];
    p8_run_cart?: () => void;
    p8_create_audio_context?: () => void;
    __zwoft?: { host: Host; gpio: number[]; mockLog?: MockLog; mockClick?: MockClick };
  }
}

const params = new URLSearchParams(location.search);
const mock = params.has('mock');
let bluetooth: BluetoothLike | undefined = navigator.bluetooth;
let mockLog: MockLog | undefined;
let mockClick: MockClick | undefined;
if (mock) {
  const fake = (await import('./ble/mock')).createMockBluetooth();
  bluetooth = fake;
  mockLog = fake.log;
  mockClick = fake.click;
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const gpio = window.pico8_gpio;
gpio.fill(0);

const STATE_TEXT: Record<number, [string, string]> = {
  [DeviceState.NONE]: ['not connected', ''],
  [DeviceState.CONNECTING]: ['connecting…', 'busy'],
  [DeviceState.CONNECTED]: ['', 'ok'],
  [DeviceState.ERROR]: ['failed – try again', 'err'],
};

function renderControllers(controllers: DeviceInfo[]): void {
  const el = $('[data-state="controller"]');
  if (!el) return;
  const parts = controllers.map((c, slot) => {
    const side = slot === 0 ? '1' : '2';
    if (c.state === DeviceState.CONNECTED) return `✔ ${c.name}`;
    if (c.state === DeviceState.CONNECTING) return `${side}: connecting…`;
    if (c.state === DeviceState.ERROR) return `${side}: failed`;
    return '';
  }).filter(Boolean);
  const any = controllers.some((c) => c.state === DeviceState.CONNECTED);
  el.textContent = parts.length ? parts.join(' · ') : 'optional – pair each pod';
  el.className = `zw-state ${any ? 'ok' : ''}`;
  $('#zw-click-test')?.toggleAttribute('hidden', !any);
}

function renderDevices(devices: Record<SensorKind, DeviceInfo>, controllers: DeviceInfo[]): void {
  renderControllers(controllers);
  for (const [kind, info] of Object.entries(devices) as [SensorKind, DeviceInfo][]) {
    const el = $(`[data-state="${kind}"]`);
    if (!el) continue;
    const [text, cls] = STATE_TEXT[info.state] ?? ['', ''];
    const optional = (kind === 'power' || kind === 'cadence') && info.state === DeviceState.NONE;
    el.textContent = info.state === DeviceState.CONNECTED ? `✔ ${info.name}` : optional ? 'optional' : text;
    el.className = `zw-state ${cls}`;
  }
}

function screenshot(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas');
  if (!canvas) return;
  const link = document.createElement('a');
  link.download = `zwoft-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

const host = new Host(gpio, bluetooth, {
  mock,
  onDevices: renderDevices,
  onScreenshot: screenshot,
  buttons: window.pico8_buttons,
  onControllerLocked: () => $('#zw-click-locked')?.removeAttribute('hidden'),
  log: (message, error) => console.warn(`[zwoft] ${message}`, error ?? ''),
});
host.start();
setInterval(() => host.tick(performance.now()), 1000 / 60);
window.__zwoft = { host, gpio, mockLog, mockClick };
setInterval(() => {
  const el = $('#zw-click-buttons');
  if (el && !$('#zw-start')?.hidden) el.textContent = host.input.pressedNames().join(' ').toUpperCase() || '–';
}, 100);

// start screen
if (!bluetooth) $('#zw-nobt')?.removeAttribute('hidden');
if (mock) $('#zw-mock')?.removeAttribute('hidden');
const room = parseRoomCode(location.hash);
const roomEl = $('#zw-room');
if (room && roomEl) {
  roomEl.textContent = `Room #${room} – group rides arrive in a later version.`;
  roomEl.hidden = false;
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-kind]')) {
  button.disabled = !bluetooth;
  button.addEventListener('click', () => {
    const kind = button.dataset.kind;
    void (kind === 'controller' ? host.connectController() : host.connect(kind as SensorKind));
  });
}
$('#zw-go')?.addEventListener('click', () => {
  $('#zw-start')?.setAttribute('hidden', '');
  window.p8_create_audio_context?.();
  window.p8_run_cart?.();
});
