// The event schedule (public/events.json), shared by the browser and the
// room server: when events start, the room code of every start (and start
// pen), and which pen a rider belongs to. Pure functions, no I/O.
//
// Schedule: { timezone, events: [{ id, name, route, fair?: 'arcade'|'real',
//   pens?: true, minutes?, and either days: [0-6, Sunday = 0] + time: 'HH:MM'
//   or every: 'hour' + minute }] }. Times are wall clock in `timezone`.

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** an event room opens this long before the start */
export const OPEN_BEFORE_MS = 30 * 60_000;
/** and is an event room until this long after the start */
export const OPEN_AFTER_MS = 30 * 60_000;
/** start pens by W/kg (FTP / weight) for events with pens */
export const PENS = [['A', 4.0], ['B', 3.2], ['C', 2.5], ['D', 0]];

export function penFor(ftpW, riderKg) {
  const wkg = ftpW / Math.max(riderKg, 1);
  return PENS.find(([, min]) => wkg >= min)[0];
}

/** formatters are slow to make: one per timezone */
const formats = new Map();
function format(timeZone) {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    formats.set(timeZone, f);
  }
  return f;
}

/** Minutes the timezone is ahead of UTC at `ms`. */
export function tzOffsetMin(timeZone, ms) {
  const parts = Object.fromEntries(format(timeZone).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return Math.round((local - Math.floor(ms / 60_000) * 60_000) / 60_000);
}

/** UTC ms of a wall-clock time in `timeZone`. */
export function zonedMs(timeZone, y, m, d, hh, mm) {
  const guess = Date.UTC(y, m, d, hh, mm);
  const first = guess - tzOffsetMin(timeZone, guess) * 60_000;
  return guess - tzOffsetMin(timeZone, first) * 60_000;
}

/** Wall-clock date parts of `ms` in `timeZone` (y, m 0-11, d, weekday 0-6). */
function zonedDay(timeZone, ms) {
  const local = new Date(ms + tzOffsetMin(timeZone, ms) * 60_000);
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate(), wd: local.getUTCDay() };
}

/** FNV-1a: a small, stable string hash */
function hash(s) {
  let h = 0x811c9dc5;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}

/** The room code of one start: 6 characters, the same in every browser and on the server. */
export function eventCode(id, startMs, pen = '') {
  let h = hash(`${id}@${startMs}#${pen}`);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ALPHABET[h % ALPHABET.length];
    h = (Math.floor(h / ALPHABET.length) ^ hash(code + id)) >>> 0;
  }
  return code;
}

/** Starts of every event between `fromMs` and `toMs`, soonest first: { event, start }. */
export function occurrences(schedule, fromMs, toMs) {
  const tz = schedule.timezone || 'UTC';
  const out = [];
  for (const event of schedule.events || []) {
    if (event.every === 'hour') {
      const first = Math.floor(fromMs / 3_600_000) * 3_600_000;
      for (let h = first - 3_600_000; h <= toMs; h += 3_600_000) {
        // the minute is wall clock, and timezones are whole or half hours
        const start = h + (event.minute ?? 0) * 60_000 - (tzOffsetMin(tz, h) % 60) * 60_000;
        if (start >= fromMs && start <= toMs) out.push({ event, start });
      }
      continue;
    }
    const [hh, mm] = String(event.time || '00:00').split(':').map(Number);
    for (let day = fromMs - 86_400_000; day <= toMs + 86_400_000; day += 86_400_000) {
      const { y, m, d, wd } = zonedDay(tz, day);
      if (event.days && !event.days.includes(wd)) continue;
      const start = zonedMs(tz, y, m, d, hh, mm);
      if (start >= fromMs && start <= toMs && !out.some((o) => o.event === event && o.start === start)) out.push({ event, start });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The rooms of one start: one, or one per pen. */
export function startRooms(event, start) {
  return event.pens ? PENS.map(([pen]) => ({ pen, code: eventCode(event.id, start, pen) })) : [{ pen: '', code: eventCode(event.id, start) }];
}

/** If `code` is the room of an event start that is open at `now`: { event, start, pen }. */
export function findEvent(schedule, code, now) {
  for (const { event, start } of occurrences(schedule, now - OPEN_AFTER_MS, now + OPEN_BEFORE_MS)) {
    const room = startRooms(event, start).find((r) => r.code === code);
    if (room) return { event, start, pen: room.pen };
  }
  return null;
}

/** A result's key: event id, start (UTC, minutes) and pen. */
export function resultKey(id, start, pen = '') {
  const d = new Date(start).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  return `${id}-${d}${pen ? `-${pen}` : ''}`;
}
