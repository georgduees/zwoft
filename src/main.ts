// Entry point: start screen (connect sensors, start the cart) and the host
// loop that bridges Web Bluetooth and the PICO-8 GPIO pins.

import { penFor, type Schedule } from '../server/events.mjs';
import type { BluetoothLike, SensorKind } from './ble/devices';
import type { MockClick, MockLog, MockRadio } from './ble/mock';
import { DeviceState, NetStatus, PIN, Scene } from './bridge/layout';
import { recoverRides } from './record/recorder';
import { summarize, type Ride } from './record/ride';
import { IndexedDbRideStore, MemoryRideStore, type RideStore } from './record/store';
import { toFit } from './record/fit';
import { canMakeVideo, dashboardBlob, exportRide, frameOf, grabGame, rideStem, shareFile, timelapseVideo } from './share/render';
import { Strava } from './platforms/strava';
import { rideCard, rideLink, shareLink } from './share/ride-link';
import { encodeRideCard } from '../server/ride-card.mjs';
import { site } from '../site.config.ts';
import { Host, type DeviceInfo } from './host/host';
import { KeepAwake } from './host/keep-awake';
import { PauseButtonTap, tapPauseKeys } from './host/short-pause';
import { parseRoomCode } from './host/room-code';
import { Rooms } from '../server/rooms.mjs';
import { CRIT_TRACKS } from '../server/tracks.mjs';
import { cleanName } from '../server/protocol.mjs';
import { loopbackTransport, webSocketTransport } from './net/transport';
import { SimRiders } from './net/sim-riders';

declare global {
  interface Window {
    pico8_gpio: number[];
    pico8_buttons?: number[];
    p8_run_cart?: () => void;
    p8_create_audio_context?: () => void;
    p8_give_focus?: () => void;
    p8_update_gamepads?: () => void;
    p8_is_running?: boolean;
    pico8_state?: { clicked_outside?: boolean; is_paused?: number };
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

/** Uploads a ride to Strava (connected already); returns what to tell the rider, '' when done. */
async function uploadStrava(ride: Ride, onWait: () => void): Promise<string> {
  try {
    const result = await strava.upload(toFit(ride), ride.title || 'Zwoft ride', ride.id, onWait, encodeRideCard(rideCard(ride)));
    if (result.activityId) {
      ride.strava = result.activityId;
      await store.put(ride);
      return '';
    }
    return result.error ? `Strava: ${result.error}` : 'Strava is still processing the ride; it will show up in your feed shortly.';
  } catch (error) {
    return `Strava: ${(error as Error).message}`;
  } finally {
    void renderRides();
  }
}

/** Uploads a ride to Strava from the rides list (connects first if needed). */
async function toStrava(ride: Ride, button: HTMLButtonElement): Promise<void> {
  if (!strava.connected) {
    location.href = strava.loginUrl(location.origin + location.pathname + location.search);
    return;
  }
  button.disabled = true;
  button.textContent = '…';
  const message = await uploadStrava(ride, () => { button.textContent = '…'; });
  if (message) alert(message);
  // on Strava: its kit (picture, video) opens under the ride
  else kitOpen.add(ride.id);
  void renderRides();
}

/** rides whose Strava kit is open (just uploaded, or opened by hand) */
const kitOpen = new Set<string>();

/**
 * The second half of "to Strava": Strava's API takes no photos or videos
 * from apps, so the ride picture and the time-lapse video are saved or
 * shared here and added to the activity in the Strava app.
 */
async function stravaKit(ride: Ride): Promise<HTMLLIElement> {
  const li = document.createElement('li');
  li.className = 'zw-kit';
  const text = document.createElement('span');
  text.textContent = 'On Strava. Add the extras in the Strava app (activity → edit → add photos/video):';
  const button = (label: string, title: string, run: () => Promise<unknown>) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', () => {
      b.disabled = true;
      void run().catch((error: unknown) => alert((error as Error).message)).finally(() => { b.disabled = false; });
    });
    return b;
  };
  const items: HTMLElement[] = [text, button('1 PICTURE', 'the ride as a picture: save or share it', () => shareRide(ride))];
  const shots = await store.shots(ride.id);
  if (shots.length >= 2 && await canMakeVideo()) {
    const video = button('2 VIDEO', 'the time-lapse as a video (up to 29 s): save or share it', async () => {
      video.textContent = '…';
      try {
        const mp4 = await timelapseVideo(shots);
        if (mp4) await shareFile(mp4, `${rideStem(ride)}-timelapse.mp4`);
      } finally {
        video.textContent = '2 VIDEO';
      }
    });
    items.push(video);
  }
  const open = document.createElement('a');
  open.href = `https://www.strava.com/activities/${ride.strava}`;
  open.target = '_blank';
  open.rel = 'noopener';
  open.textContent = 'open';
  items.push(open);
  li.append(...items);
  return li;
}

/** The summary cart's FIT / STRAVA buttons: download, or upload with toasts in the game. */
function exportFromCart(ride: Ride, format: number): void {
  if (format !== 2) { exportRide(ride, format); return; }
  if (ride.strava) { host.toast('already on strava'); return; }
  if (!strava.connected) { host.toast('connect strava on start page'); return; }
  host.toast('strava: uploading');
  void uploadStrava(ride, () => {}).then((message) => {
    if (!message) { kitOpen.add(ride.id); void renderRides(); }
    host.toast(message ? message.slice(0, 31) : 'on strava! pics: your rides');
  });
}

/** the rides in the list now */
let shownRides: Ride[] = [];

async function renderRides(loaded?: Ride[]): Promise<void> {
  const rides = loaded ?? await store.list();
  const box = $('#zw-rides');
  const list = $('#zw-ride-list');
  if (!box || !list) return;
  box.hidden = rides.length === 0;
  // ask the server about Strava only once there is something to upload
  if (rides.length && !stravaChecked) {
    stravaChecked = true;
    void strava.available().then((ok) => {
      stravaReady = ok;
      // the same rides again, now with the Strava buttons (reading them all takes a while)
      if (ok) void renderRides(shownRides);
    });
  }
  shownRides = rides;
  // rows built first, swapped in at once (renders may overlap: the kit waits for pictures)
  const rows: HTMLElement[] = [];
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
      if (confirm('Delete this ride?')) void store.delete(ride.id).then(() => renderRides());
    });
    const view = document.createElement('a');
    view.href = `./ride.html?id=${encodeURIComponent(ride.id)}`;
    view.textContent = 'STATS';
    view.title = 'dashboard, pictures and time-lapse';
    const share = document.createElement('button');
    share.type = 'button';
    share.textContent = 'LINK';
    share.title = 'share a link with a picture of this ride';
    share.addEventListener('click', () => void shareLink(rideLink(ride, site.api), `Zwoft – ${ride.title || 'ride'}`)
      .then((how) => { if (how === 'copied') alert('Link copied: paste it anywhere, it shows a picture of this ride.'); })
      .catch((error: unknown) => console.warn('[zwoft] share link failed', error)));
    // the picture for Strava (and anywhere): Strava's API takes no photos
    // from apps like this, so it goes through the phone: save or share it,
    // then add it to the activity in the Strava app
    const pic = document.createElement('button');
    pic.type = 'button';
    pic.textContent = 'PICTURE';
    pic.title = 'the ride as a picture: save or share it (on Strava: add it to the activity in the app)';
    pic.addEventListener('click', () => void shareRide(ride).catch((error: unknown) => console.warn('[zwoft] picture failed', error)));
    const extra: HTMLElement[] = [share, pic];
    if (ride.strava) {
      // on Strava: the button opens its kit (picture, video, link)
      const kit = document.createElement('button');
      kit.type = 'button';
      kit.textContent = 'Strava ✓';
      kit.title = 'on Strava: add the picture and the video';
      kit.setAttribute('aria-expanded', String(kitOpen.has(ride.id)));
      kit.addEventListener('click', () => {
        if (!kitOpen.delete(ride.id)) kitOpen.add(ride.id);
        void renderRides();
      });
      extra.push(kit);
    } else if (stravaReady) {
      const up = document.createElement('button');
      up.type = 'button';
      up.textContent = 'Strava';
      up.title = strava.connected ? 'upload to Strava' : 'connect Strava, then upload';
      up.addEventListener('click', () => void toStrava(ride, up));
      extra.push(up);
    }
    li.append(info, view, fit, tcx, ...extra, del);
    rows.push(li);
    if (ride.strava && kitOpen.has(ride.id)) rows.push(await stravaKit(ride));
  }
  list.replaceChildren(...rows);
}

void recoverRides(store).then(({ recovered, rides }) => {
  if (recovered) $('#zw-recovered')?.removeAttribute('hidden');
  return renderRides(rides);
}).catch((error: unknown) => console.warn('[zwoft] loading rides failed', error));

/** Shares the dashboard of a ride, with its last game picture. */
async function shareRide(ride: Ride): Promise<void> {
  const shot = (await store.shots(ride.id)).at(-1);
  const blob = await dashboardBlob(ride, shot && await frameOf(shot.blob));
  await shareFile(blob, `${rideStem(ride)}.png`);
}

function screenshot(): void {
  // after a ride: the share card from the recording, else the cart frame
  const ride = host.recorder?.last;
  if (ride) {
    void shareRide(ride).catch((error: unknown) => console.warn('[zwoft] share image failed', error));
    return;
  }
  grabGame(512)
    .then((blob) => blob && shareFile(blob, `zwoft-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`, 'Zwoft'))
    .catch((error: unknown) => console.warn('[zwoft] screenshot failed', error));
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

const room = parseRoomCode(location.hash);
const roomEl = $('#zw-room');
if (room && roomEl) {
  roomEl.textContent = `Invited to group ride #${room}: start, then join it under GROUP.`;
  roomEl.hidden = false;
}

// rider name for group rides, kept in this browser
const NAME_KEY = 'zwoft.name';
const nameInput = $('#zw-name') as HTMLInputElement | null;
let riderName = localStorage.getItem(NAME_KEY) ?? '';
if (!riderName) {
  riderName = `RIDER${Math.floor(Math.random() * 90 + 10)}`;
  localStorage.setItem(NAME_KEY, riderName);
}
if (nameInput) {
  nameInput.value = riderName;
  nameInput.addEventListener('change', () => {
    riderName = cleanName(nameInput.value);
    nameInput.value = riderName;
    localStorage.setItem(NAME_KEY, riderName);
  });
}

// group rides: zwoft-api rooms; with ?mock=1 an in-page room with simulated riders
// the event schedule, served next to the game (public/events.json)
let schedule: Schedule | null = null;
const loadSchedule = async (): Promise<Schedule | null> => {
  if (!schedule) schedule = await (await fetch('./events.json', { cache: 'no-cache' })).json() as Schedule;
  return schedule;
};
const localRooms = mock ? new Rooms({ schedule: () => schedule }) : null;
if (localRooms) void loadSchedule().catch(() => null);
const simRiders = localRooms ? new SimRiders(localRooms) : null;
// the in-page server also referees CRIT races (bots fill the field there)
if (localRooms) setInterval(() => localRooms.tick(), 200);
const apiUrl = new URL(site.api);
const group = {
  transport: localRooms
    ? loopbackTransport(localRooms)
    : webSocketTransport(`${apiUrl.protocol === 'https:' ? 'wss' : 'ws'}://${apiUrl.host}${apiUrl.pathname}/rooms/ws`),
  name: () => riderName,
  lobby: async () => (localRooms ? localRooms.list() : (await fetch(`${site.api}/rooms`)).json()),
  invite: room,
  schedule: () => loadSchedule().catch(() => null),
  pen: () => penFor(host.profile.ftpW, host.profile.riderKg),
  onJoin: (code: string, route: number) => { if (!CRIT_TRACKS.includes(route)) simRiders?.join(code, route); },
};

const host = new Host(gpio, bluetooth, {
  mock,
  debug: params.has('debug'),
  short: params.has('short'),
  onDevices: renderDevices,
  onScreenshot: screenshot,
  // the player draws by animation frames: none in a hidden page, and its own pause button stops the cart too
  asleep: () => document.hidden || Boolean(window.pico8_state?.is_paused),
  buttons: window.pico8_buttons,
  onControllerLocked: () => $('#zw-click-locked')?.removeAttribute('hidden'),
  onChooserClosed: refocusCart,
  store,
  onExport: exportFromCart,
  group,
  // the mock pairs afresh on every load
  paired: mock ? undefined : localStorage,
  // the max heart rate rides showed (effort / RPE); the mock's would be made up
  memory: mock ? undefined : localStorage,
  log: (message, error) => console.warn(`[zwoft] ${message}`, error ?? ''),
});
// live pictures for the time-lapse and the dashboard (cart setting SNAPSHOT)
if (host.recorder) {
  host.recorder.onShot = (rideId, t) => {
    void grabGame().then((blob) => blob && store.putShot({ rideId, t, blob }))
      .catch((error: unknown) => console.warn('[zwoft] snapshot failed', error));
  };
}
host.start();
// sensors paired before the reload come back without the chooser
void host.restore();
setInterval(() => host.tick(performance.now()), 1000 / 60);
// The player's gamepad polling rewrites pico8_buttons every animation frame;
// re-apply the Click buttons right after it. It reschedules itself through
// the global name, so wrapping the global is enough.
const pollGamepads = window.p8_update_gamepads;
const pauseTap = new PauseButtonTap();
if (pollGamepads) {
  window.p8_update_gamepads = () => {
    pollGamepads();
    host.applyButtons();
    if (window.pico8_buttons) pauseTap.apply(window.pico8_buttons, performance.now());
  };
}
// a long press must not open PICO-8's own menu over the game
tapPauseKeys(window, document);
window.__zwoft = { host, gpio, mockLog, mockClick, mockRadio };
// the screen stays on while riding
const keepAwake = new KeepAwake(navigator.wakeLock);
setInterval(() => void keepAwake.update(gpio[PIN.SCENE] === Scene.RIDING && !document.hidden), 1000);
// in a room: a link for spectators (watch.html), not for the in-page mock rooms
const watchEl = $('#zw-watch') as HTMLAnchorElement | null;
setInterval(() => {
  const client = host.group?.client;
  const code = !mock && client?.status === NetStatus.JOINED ? client.code : '';
  if (!watchEl || watchEl.dataset.code === code) return;
  watchEl.dataset.code = code;
  watchEl.hidden = !code;
  watchEl.href = code ? `watch.html#${code}` : '';
  watchEl.textContent = code ? `\u{1F441} spectators: watch #${code}` : '';
}, 1000);
setInterval(() => {
  const el = $('#zw-click-buttons');
  if (el && !$('#zw-start')?.hidden) el.textContent = host.input.pressedNames().join(' ').toUpperCase() || '–';
}, 100);

// start screen
if (!bluetooth) $('#zw-nobt')?.removeAttribute('hidden');
if (mock) $('#zw-mock')?.removeAttribute('hidden');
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
