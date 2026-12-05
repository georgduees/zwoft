// Entry point: start screen (connect sensors, start the cart) and the host
// loop that bridges Web Bluetooth and the PICO-8 GPIO pins.

import type { BluetoothLike, SensorKind } from './ble/devices';
import type { MockClick, MockLog, MockRadio } from './ble/mock';
import { DeviceState } from './bridge/layout';
import { recoverRides } from './record/recorder';
import { summarize, type Ride } from './record/ride';
import { IndexedDbRideStore, MemoryRideStore, type RideStore } from './record/store';
import { fitFileName, toFit } from './record/fit';
import { tcxFileName, toTcx } from './record/tcx';
import { SHARE_SIZE, drawShareImage } from './share/share-image';
import { Strava } from './platforms/strava';
import { site } from '../site.config.ts';
import { Host, type DeviceInfo } from './host/host';
import { parseRoomCode } from './host/room-code';

declare global {
  interface Window {
    pico8_gpio: number[];
    pico8_buttons?: number[];
    p8_run_cart?: () => void;
    p8_create_audio_context?: () => void;
    p8_give_focus?: () => void;
    p8_update_gamepads?: () => void;
    p8_is_running?: boolean;
    pico8_state?: { clicked_outside?: boolean };
    __zwoft?: { host: Host; gpio: number[]; mockLog?: MockLog; mockClick?: MockClick; mockRadio?: MockRadio };
  }
}

const params = new URLSearchParams(location.search);
const mock = params.has('mock');
let bluetooth: BluetoothLike | undefined = navigator.bluetooth;
let mockLog: MockLog | undefined;
let mockClick: MockClick | undefined;
let mockRadio: MockRadio | undefined;
if (mock) {
  const fake = (await import('./ble/mock')).createMockBluetooth();
  bluetooth = fake;
  mockLog = fake.log;
  mockClick = fake.click;
  mockRadio = fake.radio;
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

function download(name: string, type: string, data: BlobPart): void {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** format 0 = TCX, 1 = FIT */
function exportRide(ride: Ride, format: number): void {
  if (format === 1) download(fitFileName(ride), 'application/vnd.ant.fit', toFit(ride) as Uint8Array<ArrayBuffer>);
  else download(tcxFileName(ride), 'application/vnd.garmin.tcx+xml', toTcx(ride));
}

let store: RideStore;
try {
  store = new IndexedDbRideStore();
} catch {
  store = new MemoryRideStore();
}

const strava = new Strava(site.api);
let stravaReady = false;
let stravaChecked = false;
const stravaReturn = strava.takeFromHash(location.hash);
if (stravaReturn) {
  history.replaceState(null, '', location.pathname + location.search);
  setTimeout(() => alert(stravaReturn === 'connected' ? 'Strava connected: upload rides from "Your rides".' : `Strava: ${stravaReturn}`));
}

/** Uploads a ride to Strava (connects first if needed). */
async function toStrava(ride: Ride, button: HTMLButtonElement): Promise<void> {
  if (!strava.connected) {
    location.href = strava.loginUrl(location.origin + location.pathname + location.search);
    return;
  }
  button.disabled = true;
  button.textContent = '…';
  try {
    const result = await strava.upload(toFit(ride), ride.title || 'Zwoft ride', ride.id, () => { button.textContent = '…'; });
    if (result.activityId) {
      ride.strava = result.activityId;
      await store.put(ride);
    } else if (result.error) {
      alert(`Strava: ${result.error}`);
    } else {
      alert('Strava is still processing the ride; it will show up in your feed shortly.');
    }
  } catch (error) {
    alert(`Strava: ${(error as Error).message}`);
  }
  void renderRides();
}

async function renderRides(): Promise<void> {
  const rides = await store.list();
  const box = $('#zw-rides');
  const list = $('#zw-ride-list');
  if (!box || !list) return;
  box.hidden = rides.length === 0;
  // ask the server about Strava only once there is something to upload
  if (rides.length && !stravaChecked) {
    stravaChecked = true;
    void strava.available().then((ok) => {
      stravaReady = ok;
      if (ok) void renderRides();
    });
  }
  list.textContent = '';
  for (const ride of rides) {
    const sum = summarize(ride);
    const li = document.createElement('li');
    const when = new Date(ride.startedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
    const info = document.createElement('span');
    info.textContent = `${when}${ride.title ? ` · ${ride.title}` : ''} · ${Math.round(sum.durationS / 60)} min · ${(sum.distanceM / 1000).toFixed(1)} km · ${Math.round(sum.avgPowerW)} W`
      + (ride.status === 'recovered' ? ' · recovered' : ride.status === 'recording' ? ' · riding' : '');
    const [fit, tcx] = ['FIT', 'TCX'].map((label, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = `download as ${label}`;
      button.addEventListener('click', () => exportRide(ride, 1 - i));
      return button;
    }) as [HTMLButtonElement, HTMLButtonElement];
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = '✕';
    del.title = 'delete this ride';
    del.addEventListener('click', () => {
      if (confirm('Delete this ride?')) void store.delete(ride.id).then(renderRides);
    });
    const img = document.createElement('button');
    img.type = 'button';
    img.textContent = 'IMG';
    img.title = 'share image';
    img.addEventListener('click', () => void shareRide(ride));
    const extra: HTMLElement[] = [];
    if (ride.strava) {
      const link = document.createElement('a');
      link.href = `https://www.strava.com/activities/${ride.strava}`;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'on Strava';
      extra.push(link);
    } else if (stravaReady) {
      const up = document.createElement('button');
      up.type = 'button';
      up.textContent = 'Strava';
      up.title = strava.connected ? 'upload to Strava' : 'connect Strava, then upload';
      up.addEventListener('click', () => void toStrava(ride, up));
      extra.push(up);
    }
    li.append(info, img, fit, tcx, ...extra, del);
    list.append(li);
  }
}

void recoverRides(store).then((n) => {
  if (n) $('#zw-recovered')?.removeAttribute('hidden');
  return renderRides();
}).catch((error: unknown) => console.warn('[zwoft] loading rides failed', error));

/** Renders the 1080x1080 share card of a ride as PNG. */
function shareImage(ride: Ride): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_SIZE;
  canvas.height = SHARE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('no 2d canvas'));
  drawShareImage((x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }, ride, { ftpW: ride.profile.ftpW ?? 250, title: ride.title || undefined });
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'));
}

/** Shares the card (phones: share sheet, e.g. straight to Instagram or Strava) or downloads it. */
async function shareRide(ride: Ride): Promise<void> {
  const blob = await shareImage(ride);
  const name = tcxFileName(ride).replace(/\.tcx$/, '.png');
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Zwoft ride' });
      return;
    } catch (error) {
      if ((error as Error).name === 'AbortError') return;
    }
  }
  download(name, 'image/png', blob);
}

function screenshot(): void {
  // after a ride: the share card from the recording, else the cart frame
  const ride = host.recorder?.last;
  if (ride) {
    void shareRide(ride).catch((error: unknown) => console.warn('[zwoft] share image failed', error));
    return;
  }
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas');
  if (!canvas) return;
  const link = document.createElement('a');
  link.download = `zwoft-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

/**
 * The PICO-8 player stops reading input once something outside the canvas
 * took focus (a click elsewhere, the Bluetooth chooser). Hand it back.
 */
function refocusCart(): void {
  if (!window.p8_is_running) return;
  if (window.pico8_state) window.pico8_state.clicked_outside = false;
  window.p8_give_focus?.();
}

const host = new Host(gpio, bluetooth, {
  mock,
  onDevices: renderDevices,
  onScreenshot: screenshot,
  buttons: window.pico8_buttons,
  onControllerLocked: () => $('#zw-click-locked')?.removeAttribute('hidden'),
  onChooserClosed: refocusCart,
  store,
  onExport: exportRide,
  log: (message, error) => console.warn(`[zwoft] ${message}`, error ?? ''),
});
host.start();
setInterval(() => host.tick(performance.now()), 1000 / 60);
// The player's gamepad polling rewrites pico8_buttons every animation frame;
// re-apply the Click buttons right after it. It reschedules itself through
// the global name, so wrapping the global is enough.
const pollGamepads = window.p8_update_gamepads;
if (pollGamepads) {
  window.p8_update_gamepads = () => {
    pollGamepads();
    host.applyButtons();
  };
}
window.__zwoft = { host, gpio, mockLog, mockClick, mockRadio };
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
function startCart(): void {
  $('#zw-start')?.setAttribute('hidden', '');
  window.p8_create_audio_context?.();
  window.p8_run_cart?.();
}
$('#zw-go')?.addEventListener('click', startCart);
$('#zw-go')?.focus();
document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !$('#zw-start')?.hidden && !(event.target as HTMLElement).closest('.zw-more')) {
    event.preventDefault();
    startCart();
  }
});

// offline + installable (production builds only; dev serves fresh files)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch((error: unknown) => console.warn('[zwoft] service worker failed', error));
}
