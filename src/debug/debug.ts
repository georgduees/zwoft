// Hardware debug page (debug.html): pairs the same devices as the game,
// through the same Host, and shows what arrives and what is sent – Click
// buttons and raw frames, heart rate, trainer data, every FTMS control
// point command with its response, virtual shifting – plus a log to copy.
// Instead of the cart, a small form writes the ride state pins.

import type { BluetoothLike, SensorKind } from '../ble/devices';
import type { MockClick, MockRadio } from '../ble/mock';
import { trace, hex, type TraceEvent } from '../ble/trace';
import type { ClickButton } from '../ble/zwift-click';
import { CONTROLLER_SLOTS, DeviceState, GPIO_SIZE, PIN, SENSOR_KINDS, Scene, TrainerMode } from '../bridge/layout';
import { readU16, writeS16, writeU16 } from '../bridge/live';
import { InputEvent, P8 } from '../host/controller-input';
import { GEAR_COUNT, NEUTRAL_GEAR, gearRatio, shiftedGrade } from '../host/gears';
import { Host, type DeviceInfo } from '../host/host';
import { trainerGrade } from '../physics/ride';

declare const __ZWOFT_VERSION__: string;

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector(selector) as T;
const LABELS: Record<SensorKind, string> = { trainer: 'Trainer (FTMS)', power: 'Power meter', cadence: 'Cadence', hr: 'Heart rate' };
const STATE_NAMES = ['not connected', 'connecting…', 'connected', 'error'];
const EVENT_NAMES: Record<number, string> = {
  [InputEvent.SHIFT_UP]: 'shift up', [InputEvent.SHIFT_DOWN]: 'shift down',
  [InputEvent.LANE_RIGHT]: 'lane right', [InputEvent.LANE_LEFT]: 'lane left', [InputEvent.Z_HOLD]: 'z held',
  [InputEvent.Y]: 'Y (pause)', [InputEvent.Z]: 'Z (power-up)',
};

// ---- log ----

const MAX_LOG = 5000;
const logLines: string[] = [];
const logEl = $('#log');
const time = (at = Date.now()) => new Date(at).toISOString().slice(11, 23);
function log(line: string, kind: 'data' | 'event' = 'event'): void {
  if (kind === 'data' && !$<HTMLInputElement>('#log-data').checked) return;
  const text = `${time()} ${line}`;
  logLines.push(text);
  if (logLines.length > MAX_LOG) logLines.splice(0, logLines.length - MAX_LOG);
  const stick = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 4;
  logEl.append(`${text}\n`);
  if (logEl.childNodes.length > MAX_LOG) logEl.firstChild?.remove();
  if (stick) logEl.scrollTop = logEl.scrollHeight;
}
function mini(el: HTMLElement, line: string, max = 60): void {
  el.append(`${line}\n`);
  while (el.childNodes.length > max) el.firstChild?.remove();
  el.scrollTop = el.scrollHeight;
}

// ---- bluetooth (real or mock) ----

const mock = new URLSearchParams(location.search).has('mock');
let bluetooth: BluetoothLike | undefined = navigator.bluetooth;
let mockClick: MockClick | undefined;
let mockRadio: MockRadio | undefined;
if (mock) {
  const fake = (await import('../ble/mock')).createMockBluetooth();
  bluetooth = fake;
  mockClick = fake.click;
  mockRadio = fake.radio;
  document.body.classList.add('mock');
  $('#mock-link').textContent = 'use real devices';
  $<HTMLAnchorElement>('#mock-link').href = '?';
}
$('#env').textContent = [
  `v${__ZWOFT_VERSION__}`,
  mock ? 'simulated devices' : bluetooth ? 'Web Bluetooth available' : 'NO Web Bluetooth (use Chrome or Edge via https or localhost)',
  window.isSecureContext ? 'secure context' : 'NOT a secure context',
].join(' · ');

trace.listener = (e: TraceEvent) => {
  const line = `${e.direction.toUpperCase().padEnd(4)} ${e.source} · ${e.channel}  ${hex(e.bytes)}${e.note ? `  → ${e.note}` : ''}`;
  const isData = e.channel === 'indoor bike data' || e.channel === 'power measurement'
    || e.channel === 'csc measurement' || e.channel === 'heart rate';
  log(line, isData ? 'data' : 'event');
  if (e.channel.startsWith('click')) mini($('#click-raw'), `${time(e.at)} ${e.source}: ${hex(e.bytes)}${e.note ? `  ${e.note}` : ''}`);
  if (e.channel === 'control point') {
    mini($('#cp'), `${time(e.at)} ${e.direction === 'tx' ? '→' : '←'} ${hex(e.bytes).padEnd(21)} ${e.note ?? ''}`);
  }
};

// ---- host ----

const gpio = new Array<number>(GPIO_SIZE).fill(0);
const buttons = [0, 0, 0, 0, 0, 0, 0, 0];
const reconnects: Record<string, number> = {};
const lastStates: Record<string, number> = {};
function noteState(key: string, label: string, info: DeviceInfo): void {
  const before = lastStates[key];
  if (before === info.state) return;
  if (before === DeviceState.CONNECTED && info.state === DeviceState.CONNECTING) reconnects[key] = (reconnects[key] ?? 0) + 1;
  lastStates[key] = info.state;
  log(`DEV  ${label}: ${STATE_NAMES[info.state]}${info.name ? ` (${info.name})` : ''}`);
}
const host = new Host(gpio, bluetooth, {
  mock,
  buttons,
  onDevices: (devices, controllers) => {
    for (const kind of SENSOR_KINDS) noteState(kind, LABELS[kind], devices[kind]);
    controllers.forEach((c, slot) => noteState(`click${slot}`, `Zwift Click ${slot + 1}`, c));
    renderDevices();
  },
  onControllerLocked: () => { $('#click-locked').hidden = false; },
  onInputEvent: (code) => {
    const name = EVENT_NAMES[code] ?? String(code);
    log(`IN   ${name}`);
    events.unshift(name);
    events.length = Math.min(events.length, 6);
    if (code === InputEvent.SHIFT_UP) shift(1);
    if (code === InputEvent.SHIFT_DOWN) shift(-1);
  },
  log: (message, error) => log(`ERR  ${message}${error ? `: ${(error as Error).message ?? error}` : ''}`),
});
host.start();
const events: string[] = [];

// ---- connections table ----

type Row = { key: string; label: string; info: () => DeviceInfo; pair: () => void; drop: () => void };
const rows: Row[] = [
  ...SENSOR_KINDS.map((kind): Row => ({
    key: kind, label: LABELS[kind], info: () => host.devices[kind],
    pair: () => void host.connect(kind), drop: () => host.disconnect(kind),
  })),
  ...Array.from({ length: CONTROLLER_SLOTS }, (_, slot): Row => ({
    key: `click${slot}`, label: `Zwift Click ${slot + 1}`, info: () => host.controllers[slot] as DeviceInfo,
    pair: () => void host.connectController(), drop: () => host.disconnectController(slot),
  })),
];
const tbody = $('#devices tbody');
for (const row of rows) {
  const tr = document.createElement('tr');
  tr.dataset.key = row.key;
  tr.innerHTML = `<td>${row.label}</td><td><button type="button" class="act"></button></td><td class="st"></td>`
    + `<td class="nm"></td><td class="id"></td><td class="re">0</td><td class="mock-only"><button type="button" class="drop" title="simulate a dropped link">drop</button></td>`;
  tr.querySelector<HTMLButtonElement>('.act')?.addEventListener('click', () => {
    if (row.info().state === DeviceState.NONE || row.info().state === DeviceState.ERROR) row.pair();
    else row.drop();
  });
  tr.querySelector<HTMLButtonElement>('.drop')?.addEventListener('click', () => {
    const id = row.info().id;
    if (id) mockRadio?.drop(id);
  });
  tbody.append(tr);
}
function renderDevices(): void {
  for (const row of rows) {
    const tr = tbody.querySelector<HTMLTableRowElement>(`tr[data-key="${row.key}"]`);
    if (!tr) continue;
    const info = row.info();
    const again = info.state === DeviceState.CONNECTING && info.name;
    const cells = (sel: string) => tr.querySelector(sel) as HTMLElement;
    cells('.act').textContent = info.state === DeviceState.NONE || info.state === DeviceState.ERROR ? 'pair' : 'disconnect';
    cells('.st').textContent = again ? 'reconnecting…' : STATE_NAMES[info.state] ?? '?';
    cells('.st').className = `st st-${info.state}`;
    cells('.nm').textContent = info.name || '–';
    cells('.id').textContent = info.id ?? '–';
    cells('.id').title = info.id ?? '';
    cells('.re').textContent = String(reconnects[row.key] ?? 0);
  }
}
renderDevices();

// ---- Click pods (mock: hold a button to press it) ----

for (const pod of document.querySelectorAll<HTMLElement>('.pod')) {
  const index = Number(pod.dataset.pod);
  for (const b of pod.querySelectorAll<HTMLElement>('b[data-btn]')) {
    const name = b.dataset.btn as ClickButton;
    b.addEventListener('pointerdown', (e) => { if (mockClick) { e.preventDefault(); mockClick.press(index, name); } });
    for (const type of ['pointerup', 'pointerleave'] as const) {
      b.addEventListener(type, () => mockClick?.release(index, name));
    }
  }
}
const P8_NAMES: [number, string][] = [[P8.LEFT, '←'], [P8.RIGHT, '→'], [P8.UP, '↑'], [P8.DOWN, '↓'], [P8.O, '🅾️'], [P8.X, '❎']];

// ---- virtual shifting + trainer form -> ride state pins ----

let gear = NEUTRAL_GEAR;
function shift(by: number): void {
  gear = Math.min(Math.max(gear + by, 1), GEAR_COUNT);
}
$('#gear-up').addEventListener('click', () => shift(1));
$('#gear-down').addEventListener('click', () => shift(-1));
document.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).matches('input, textarea')) return;
  if (e.key === '+' || e.key === 'ArrowRight') shift(1);
  if (e.key === '-' || e.key === 'ArrowLeft') shift(-1);
});
const gradeInput = $<HTMLInputElement>('#grade');
const ergInput = $<HTMLInputElement>('#erg');
const diffInput = $<HTMLInputElement>('#diff');
diffInput.addEventListener('input', () => host.setProfile({ ...host.profile, difficultyPct: Number(diffInput.value) }));
const mode = () => Number(document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value ?? 0);
for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
  radio.addEventListener('change', () => log(`MODE ${['off', 'SIM', 'ERG'][mode()]}`));
}

function writeRideState(): void {
  const m = mode();
  writeS16(gpio, PIN.GRADE, Math.round(Number(gradeInput.value) * 100));
  gpio[PIN.TRAINER_MODE] = m;
  writeU16(gpio, PIN.TARGET_POWER, Number(ergInput.value));
  gpio[PIN.SCENE] = m === TrainerMode.OFF ? Scene.MENU : Scene.RIDING;
  gpio[PIN.GEAR] = gear;
  writeU16(gpio, PIN.RIDER_POWER, Math.round(host.hub.current('powerW', performance.now()) ?? 0));
}

// ---- loops ----

setInterval(() => {
  writeRideState();
  host.tick(performance.now());
}, 1000 / 60);

const hrHistory: number[] = [];
setInterval(() => {
  const hr = host.hub.current('heartRate', performance.now());
  hrHistory.push(hr ?? 0);
  if (hrHistory.length > 120) hrHistory.shift();
}, 500);

const chart = $<HTMLCanvasElement>('#hr-chart');
function drawHr(): void {
  const c = chart.getContext('2d');
  if (!c) return;
  c.clearRect(0, 0, chart.width, chart.height);
  const values = hrHistory.filter((v) => v > 0);
  if (!values.length) return;
  const lo = Math.min(...values) - 5;
  const hi = Math.max(...values) + 5;
  c.strokeStyle = '#ff77a8';
  c.lineWidth = 2;
  c.beginPath();
  hrHistory.forEach((v, i) => {
    if (!v) return;
    const x = (i / 119) * chart.width;
    const y = chart.height - ((v - lo) / (hi - lo)) * chart.height;
    c.lineTo(x, y);
  });
  c.stroke();
}

const fmt = (v: number, unit: string, digits = 0) => (v ? `${v.toFixed(digits)} ${unit}` : '–');
setInterval(() => {
  const now = performance.now();
  // Click
  for (const pod of document.querySelectorAll<HTMLElement>('.pod')) {
    const held = host.input.pod(Number(pod.dataset.pod));
    for (const b of pod.querySelectorAll<HTMLElement>('b[data-btn]')) {
      b.classList.toggle('on', Boolean(held[b.dataset.btn as ClickButton]));
    }
  }
  const bits = buttons[0] ?? 0;
  $('#p8bits').textContent = P8_NAMES.filter(([bit]) => bits & bit).map(([, n]) => n).join(' ') || '–';
  $('#events').textContent = events.join(' · ') || '–';
  // heart rate
  const hr = host.hub.current('heartRate', now);
  $('#hr').textContent = hr ? String(Math.round(hr)) : '–';
  drawHr();
  // gears
  $('#gear').textContent = String(gear);
  $('#ratio').textContent = `${gearRatio(gear).toFixed(2)} · ${(gearRatio(gear) * 2.1).toFixed(1)} m per crank turn`;
  $('#grade-val').textContent = `${Number(gradeInput.value).toFixed(1)} %`;
  $('#shifted').textContent = `${shiftedGrade(trainerGrade(Number(gradeInput.value), Number(diffInput.value)), gear).toFixed(1)} %`;
  $('#diff-val').textContent = `${diffInput.value} %`;
  $('#vspeed').textContent = mode() ? `${(readU16(gpio, PIN.RIDE_SPEED) / 100).toFixed(1)} km/h` : '– (trainer mode off)';
  $('#erg-val').textContent = `${ergInput.value} W`;
  // trainer values
  const raw = host.hub.raw(now);
  const live = host.hub.live(now);
  $('#pw-raw').textContent = fmt(raw.powerW, 'W');
  $('#pw').textContent = fmt(live.powerW, 'W');
  $('#cad-raw').textContent = fmt(raw.cadenceRpm, 'rpm');
  $('#cad').textContent = fmt(live.cadenceRpm, 'rpm');
  $('#spd-raw').textContent = fmt(raw.speedKmh, 'km/h', 1);
  $('#spd').textContent = fmt(live.speedKmh, 'km/h', 1);
}, 100);

// ---- log tools ----

const logText = () => `Zwoft ${__ZWOFT_VERSION__} debug log · ${navigator.userAgent}\n${logLines.join('\n')}\n`;
$('#log-copy').addEventListener('click', () => {
  void navigator.clipboard.writeText(logText()).then(() => log('LOG  copied to clipboard'));
});
$('#log-save').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([logText()], { type: 'text/plain' }));
  a.download = `zwoft-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
});
$('#log-clear').addEventListener('click', () => {
  logLines.length = 0;
  logEl.textContent = '';
});
log(`page loaded${mock ? ' (simulated devices)' : ''}`);

declare global {
  interface Window {
    __zwoftDebug?: { host: Host; gpio: number[]; mockClick?: MockClick; mockRadio?: MockRadio; gear: () => number };
  }
}
window.__zwoftDebug = { host, gpio, mockClick, mockRadio, gear: () => gear };
