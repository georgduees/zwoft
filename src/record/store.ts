// Where rides are kept: IndexedDB in the browser, memory in tests.

import type { Ride } from './ride';

/** A picture from the game during a ride (time-lapse, dashboard). */
export interface Shot {
  rideId: string;
  /** ms timestamp, as Sample.t */
  t: number;
  blob: Blob;
}

export interface RideStore {
  put(ride: Ride): Promise<void>;
  get(id: string): Promise<Ride | undefined>;
  list(): Promise<Ride[]>;
  /** deletes the ride and its shots */
  delete(id: string): Promise<void>;
  putShot(shot: Shot): Promise<void>;
  /** shots of a ride, oldest first */
  shots(rideId: string): Promise<Shot[]>;
}

export class MemoryRideStore implements RideStore {
  private rides = new Map<string, Ride>();
  private shotList: Shot[] = [];
  async put(ride: Ride) { this.rides.set(ride.id, structuredClone(ride)); }
  async get(id: string) { const r = this.rides.get(id); return r && structuredClone(r); }
  async list() { return [...this.rides.values()].map((r) => structuredClone(r)).sort((a, b) => b.startedAt - a.startedAt); }
  async delete(id: string) { this.rides.delete(id); this.shotList = this.shotList.filter((s) => s.rideId !== id); }
  async putShot(shot: Shot) { this.shotList.push(shot); }
  async shots(rideId: string) { return this.shotList.filter((s) => s.rideId === rideId).sort((a, b) => a.t - b.t); }
}

const DB = 'zwoft';
const STORE = 'rides';
const SHOTS = 'shots';

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export class IndexedDbRideStore implements RideStore {
  private db: Promise<IDBDatabase>;

  constructor(factory: IDBFactory = indexedDB) {
    const open = factory.open(DB, 2);
    open.onupgradeneeded = (event) => {
      const db = open.result;
      if (event.oldVersion < 1) db.createObjectStore(STORE, { keyPath: 'id' });
      if (event.oldVersion < 2) db.createObjectStore(SHOTS, { keyPath: ['rideId', 't'] });
    };
    this.db = request(open);
  }

  private async store(mode: IDBTransactionMode, name = STORE): Promise<IDBObjectStore> {
    return (await this.db).transaction(name, mode).objectStore(name);
  }

  private static range(rideId: string): IDBKeyRange {
    return IDBKeyRange.bound([rideId, -Infinity], [rideId, Infinity]);
  }

  async put(ride: Ride) { await request((await this.store('readwrite')).put(ride)); }
  async get(id: string) { return (await request((await this.store('readonly')).get(id))) as Ride | undefined; }
  async list() {
    const all = (await request((await this.store('readonly')).getAll())) as Ride[];
    return all.sort((a, b) => b.startedAt - a.startedAt);
  }
  async delete(id: string) {
    await request((await this.store('readwrite')).delete(id));
    await request((await this.store('readwrite', SHOTS)).delete(IndexedDbRideStore.range(id)));
  }
  async putShot(shot: Shot) { await request((await this.store('readwrite', SHOTS)).put(shot)); }
  async shots(rideId: string) {
    return (await request((await this.store('readonly', SHOTS)).getAll(IndexedDbRideStore.range(rideId)))) as Shot[];
  }
}
