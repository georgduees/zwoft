// The events page without the DOM: what comes up and how results read.

import { occurrences, startRooms, type Schedule, type ScheduledEvent } from '../../server/events.mjs';
import type { EventResult } from '../../server/rooms.mjs';

export interface Upcoming { event: ScheduledEvent; start: number; rooms: { pen: string; code: string }[] }

/** The next starts: every event once (its next start), and the hourly ones only for the next 3 hours. */
export function upcoming(schedule: Schedule, now: number, days = 7): Upcoming[] {
  return occurrences(schedule, now - 10 * 60_000, now + days * 86_400_000)
    .filter(({ event, start }, i, all) => (event.every === 'hour' ? start <= now + 3 * 3_600_000 : all.findIndex((o) => o.event === event) === i))
    .map(({ event, start }) => ({ event, start, rooms: startRooms(event, start) }));
}

/** 7:01, 1:02:03 or DNF */
export function raceTime(s: number | null): string {
  if (s === null) return 'DNF';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(Math.round(s % 60)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** "+0:12" behind the winner, '' for the winner and DNFs */
export function behind(r: EventResult, timeS: number | null): string {
  const best = r.riders[0]?.timeS ?? null;
  if (timeS === null || best === null || timeS === best) return '';
  return `+${raceTime(timeS - best)}`;
}

/** Text for sharing: event, then the people (not the bots). */
export function shareText(r: EventResult): string {
  const people = r.riders.filter((x) => !x.bot).map((x) => `${x.place}. ${x.name} ${raceTime(x.timeS)}`);
  return `${r.name}${r.pen ? ` ${r.pen}` : ''} on Zwoft: ${people.join(', ') || 'bots only'}`;
}
