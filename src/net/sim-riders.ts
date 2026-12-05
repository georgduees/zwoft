// Simulated riders for ?mock=1 and tests: they join the same room through
// the loopback transport and ride at their own steady pace around you.

import type { Rooms } from '../../server/rooms.mjs';
import { RoomClient } from './room-client';
import { loopbackTransport } from './transport';

export interface SimProfile { name: string; jersey: number; kmh: number; startM: number }

export const SIM_RIDERS: SimProfile[] = [
  { name: 'PIXIE', jersey: 1, kmh: 31, startM: 12 },
  { name: 'TURBO', jersey: 2, kmh: 34, startM: 40 },
  { name: 'MOSS', jersey: 3, kmh: 28, startM: 4 },
];

export class SimRiders {
  private riders: { client: RoomClient; p: SimProfile; m: number }[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private code = '';

  constructor(private readonly rooms: Rooms, private readonly profiles = SIM_RIDERS, private readonly everyMs = 200) {}

  /** Puts the simulated riders into room `code` (once per room). */
  join(code: string, route: number): void {
    if (code === this.code) return;
    this.stop();
    this.code = code;
    for (const p of this.profiles) {
      const client = new RoomClient(loopbackTransport(this.rooms));
      client.join({ code, route, name: p.name, jersey: p.jersey, public: false });
      this.riders.push({ client, p, m: p.startM });
    }
    this.timer = setInterval(() => this.tick(), this.everyMs);
  }

  tick(): void {
    for (const r of this.riders) {
      const kmh = r.p.kmh + Math.sin(performance.now() / 4000 + r.p.jersey) * 2;
      r.m += (kmh / 3.6) * (this.everyMs / 1000);
      r.client.sendState({ distanceM: r.m, speedKmh: kmh, powerW: 150 + kmh * 3, heartRate: 140, cadenceRpm: 88, wattsPerKg: (150 + kmh * 3) / 72, flags: 0 });
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const r of this.riders) r.client.leave();
    this.riders = [];
    this.code = '';
  }
}
