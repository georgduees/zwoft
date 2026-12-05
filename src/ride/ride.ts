// The ride page: dashboard image, numbers, game pictures and time-lapse of
// one stored ride (ride.html?id=...). Everything stays in this browser.

import { IndexedDbRideStore, MemoryRideStore, type RideStore, type Shot } from '../record/store';
import type { Ride } from '../record/ride';
import { clock } from '../share/dashboard';
import { cardBlob, dashboardBlob, exportRide, frameOf, rideStem, shareFile, timelapseBlob } from '../share/render';
import { ZONE_COLORS } from '../share/share-image';
import { rideStats } from '../share/stats';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel) as T;

let store: RideStore;
try {
  store = new IndexedDbRideStore();
} catch {
  store = new MemoryRideStore();
}

function rows(table: HTMLTableElement, data: [string | Node, string][]): void {
  table.textContent = '';
  for (const [label, value] of data) {
    const tr = table.insertRow();
    tr.insertCell().append(label);
    tr.insertCell().textContent = value;
  }
}

/** Disables a button while its async action runs. */
function action(button: HTMLButtonElement, run: () => Promise<unknown>): void {
  button.addEventListener('click', () => {
    button.disabled = true;
    run().catch((error: unknown) => alert((error as Error).message)).finally(() => { button.disabled = false; });
  });
}

function fillNumbers(ride: Ride): void {
  const st = rideStats(ride);
  rows($('#numbers'), [
    ['Time', clock(st.durationS)],
    ['Distance', `${(st.distanceM / 1000).toFixed(2)} km`],
    ['Elevation', `${Math.round(st.elevationGainM)} m`],
    ['Speed avg / max', `${st.avgSpeedKmh.toFixed(1)} / ${st.maxSpeedKmh.toFixed(1)} km/h`],
    ['Power avg / max', `${Math.round(st.avgPowerW)} / ${Math.round(st.maxPowerW)} W`],
    ['Normalized power', `${Math.round(st.normalizedPowerW)} W`],
    ['Intensity factor', st.intensityFactor.toFixed(2)],
    ['Training stress (TSS)', `${Math.round(st.tss)}`],
    ['Variability index', st.variabilityIndex.toFixed(2)],
    ['Watts per kg', `${st.wattsPerKg.toFixed(2)} W/kg`],
    ['Work', `${Math.round(st.energyKj)} kJ`],
    ['Heart rate avg / max', st.avgHeartRate ? `${Math.round(st.avgHeartRate)} / ${st.maxHeartRate} bpm` : '–'],
    ['Cadence avg', st.avgCadence ? `${Math.round(st.avgCadence)} rpm` : '–'],
    ['FTP used', `${st.ftpW} W`],
  ]);
  const label = (s: number) => (s < 60 ? `${s} s` : `${s / 60} min`);
  rows($('#best'), st.bestEfforts.map((b) => [label(b.seconds), `${Math.round(b.watts)} W`]));
  const total = Math.max(st.durationS, 1);
  rows($('#zones'), st.zoneSeconds.map((sec, z) => {
    const name = document.createElement('span');
    const dot = document.createElement('i');
    dot.className = 'zone';
    dot.style.background = ZONE_COLORS[z] as string;
    name.append(dot, `Z${z + 1}`);
    return [name, `${clock(sec)} · ${Math.round((sec / total) * 100)} %`];
  }));
}

async function main(): Promise<void> {
  const id = new URLSearchParams(location.search).get('id') ?? '';
  const ride = await store.get(id);
  if (!ride) {
    $('#missing').hidden = false;
    return;
  }
  $('#ride').hidden = false;
  $('#title').textContent = ride.title || 'indoor ride';
  document.title = `Zwoft – ${ride.title || 'ride'}`;
  $('#when').textContent = new Date(ride.startedAt).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' });
  fillNumbers(ride);

  const shots = await store.shots(ride.id);
  let hero: Shot | undefined = shots.at(-1);
  let dashboard: Blob | null = null;
  const urls = new Map<Blob, string>();
  const url = (b: Blob) => urls.get(b) ?? (urls.set(b, URL.createObjectURL(b)), urls.get(b) as string);

  async function renderDashboard(): Promise<void> {
    dashboard = await dashboardBlob(ride as Ride, hero && await frameOf(hero.blob));
    $<HTMLImageElement>('#dashboard').src = url(dashboard);
    for (const fig of document.querySelectorAll<HTMLElement>('.shot')) fig.classList.toggle('on', Number(fig.dataset.t) === hero?.t);
  }

  action($('#share-dashboard'), async () => shareFile(dashboard ?? await dashboardBlob(ride), `${rideStem(ride)}.png`));
  action($('#share-card'), async () => shareFile(await cardBlob(ride), `${rideStem(ride)}-card.png`));
  $('#fit').addEventListener('click', () => exportRide(ride, 1));
  $('#tcx').addEventListener('click', () => exportRide(ride, 0));

  $('#shot-count').textContent = shots.length ? `(${shots.length})` : '';
  $('#no-shots').hidden = shots.length > 0;
  $('#pick-hint').hidden = shots.length === 0;
  const grid = $('#shots');
  for (const shot of shots) {
    const fig = document.createElement('figure');
    fig.className = 'shot';
    fig.dataset.t = String(shot.t);
    const img = document.createElement('img');
    img.src = url(shot.blob);
    img.alt = `picture at ${clock((shot.t - ride.startedAt) / 1000)}`;
    img.addEventListener('click', () => { hero = shot; void renderDashboard(); });
    const cap = document.createElement('figcaption');
    const share = document.createElement('button');
    share.type = 'button';
    share.textContent = '↗';
    share.title = 'share this picture';
    action(share, async () => {
      // shared pictures are 512 px, pixels kept sharp
      const frame = await frameOf(shot.blob);
      const c = document.createElement('canvas');
      c.width = c.height = 512;
      const ctx = c.getContext('2d') as CanvasRenderingContext2D;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(await createImageBitmap(new ImageData(frame.data as Uint8ClampedArray<ArrayBuffer>, frame.width, frame.height)), 0, 0, 512, 512);
      const blob = await new Promise<Blob>((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('toBlob failed')))));
      await shareFile(blob, `${rideStem(ride)}-${Math.round((shot.t - ride.startedAt) / 1000)}s.png`);
    });
    cap.append(clock((shot.t - ride.startedAt) / 1000), share);
    fig.append(img, cap);
    grid.append(fig);
  }
  if (shots.length >= 2) {
    const gif = await timelapseBlob(shots);
    $<HTMLImageElement>('#timelapse').src = url(gif);
    $('#timelapse-box').hidden = false;
    action($('#share-gif'), () => shareFile(gif, `${rideStem(ride)}-timelapse.gif`));
  }
  await renderDashboard();
}

void main();
