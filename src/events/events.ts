// The events page (events.html): the schedule with join and watch links,
// the latest results, and one result to share (events.html#key).

import type { Schedule } from '../../server/events.mjs';
import type { EventResult } from '../../server/rooms.mjs';
import { site } from '../../site.config.ts';
import { routeOf } from '../net/routes';
import { botLabel } from '../watch/view';
import { behind, raceTime, shareText, upcoming } from './view';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel) as T;
const fmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function cell(tr: HTMLTableRowElement, content: string | Node, cls = ''): void {
  const td = tr.insertCell();
  td.append(content);
  if (cls) td.className = cls;
}
function link(text: string, href: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = href;
  a.textContent = text;
  return a;
}
function until(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min <= 0) return 'now';
  if (min < 60) return `in ${min} min`;
  if (min < 48 * 60) return `in ${Math.round(min / 60)} h`;
  return `in ${Math.round(min / 1440)} days`;
}

async function showSchedule(): Promise<void> {
  const schedule = await (await fetch('./events.json', { cache: 'no-cache' })).json() as Schedule;
  const draw = () => {
    const now = Date.now();
    const table = $<HTMLTableElement>('#schedule');
    table.textContent = '';
    for (const u of upcoming(schedule, now)) {
      const tr = table.insertRow();
      if (u.start - now < 30 * 60_000) tr.classList.add('soon');
      cell(tr, fmt.format(u.start));
      const what = document.createElement('span');
      const route = routeOf(u.event.route);
      what.textContent = `${u.event.name} · ${route?.name ?? ''}${u.event.route === 4 ? ` · ${u.event.fair === 'real' ? 'REAL' : 'ARCADE'}` : ''}${u.event.pens ? ' · pens A–D' : ''}`;
      cell(tr, what);
      cell(tr, until(u.start - now), 'n');
      // watch while it runs (each pen is its own room)
      const watch = document.createElement('span');
      if (u.start - now < 30 * 60_000) {
        u.rooms.forEach((r, i) => {
          if (i) watch.append(' ');
          watch.append(link(r.pen ? `watch ${r.pen}` : 'watch', `watch.html#${r.code}`));
        });
      }
      cell(tr, watch, 'n');
    }
  };
  draw();
  setInterval(draw, 30_000);
}

let results: EventResult[] = [];

async function showResults(): Promise<void> {
  try {
    const list: unknown = await (await fetch(`${site.api}/events/results?limit=30`)).json();
    results = Array.isArray(list) ? list as EventResult[] : [];
  } catch {
    results = [];
  }
  const table = $<HTMLTableElement>('#results');
  table.textContent = '';
  for (const r of results) {
    const tr = table.insertRow();
    cell(tr, fmt.format(r.start));
    cell(tr, link(`${r.name}${r.pen ? ` ${r.pen}` : ''}`, `#${r.key}`));
    const winner = r.riders.find((x) => !x.bot);
    cell(tr, winner ? `${winner.place}. ${winner.name}` : '', 'n');
  }
  $('#no-results').hidden = results.length > 0;
  await showOne();
}

async function showOne(): Promise<void> {
  const key = decodeURIComponent(location.hash.slice(1));
  const box = $('#one');
  if (!key) { box.hidden = true; return; }
  let r = results.find((x) => x.key === key) ?? null;
  if (!r) {
    const res = await fetch(`${site.api}/events/results/${encodeURIComponent(key)}`).catch(() => null);
    r = res?.ok ? await res.json() as EventResult : null;
  }
  box.hidden = false;
  if (!r) {
    $('#one-title').textContent = 'Result not found';
    $('#one-when').textContent = '';
    $('#one-table').textContent = '';
    return;
  }
  $('#one-title').textContent = `${r.name}${r.pen ? ` · pen ${r.pen}` : ''}`;
  $('#one-when').textContent = `${fmt.format(r.start)} · ${routeOf(r.route)?.name ?? ''} · ${r.fair === 'real' ? 'REAL (W/kg)' : 'ARCADE (equal effort)'}`;
  const table = $<HTMLTableElement>('#one-table');
  table.textContent = '';
  for (const x of r.riders) {
    const tr = table.insertRow();
    if (x.bot) tr.classList.add('bot');
    cell(tr, String(x.place));
    cell(tr, x.name + (x.bot ? ` (${botLabel(x.name)})` : ''));
    cell(tr, raceTime(x.timeS), 'n');
    cell(tr, behind(r, x.timeS) || (x.timeS === null ? `${x.km.toFixed(1)} km` : ''), 'n');
  }
  const share = $<HTMLButtonElement>('#share');
  const record = r;
  share.onclick = async () => {
    const url = `${site.api}/e/${record.key}`;
    const text = shareText(record);
    try {
      if (navigator.share) await navigator.share({ title: 'Zwoft race result', text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        $('#shared').textContent = ' link copied';
      }
    } catch { /* cancelled */ }
  };
  box.scrollIntoView({ behavior: 'smooth' });
}

window.addEventListener('hashchange', () => void showOne());
void showSchedule().catch(() => { $('#schedule').textContent = 'The schedule cannot be loaded.'; });
void showResults();
