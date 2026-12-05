// Where rides are kept: IndexedDB in the browser, memory in tests.

import type { Ride } from './ride';

export interface RideStore {
  put(ride: Ride): Promise<void>;
  get(id: string): Promise<Ride | undefined>;
  list(): Promise<Ride[]>;
  delete(id: string): Promise<void>;
}

export class MemoryRideStore implements RideStore {
  private rides = new Map<string, Ride>();
  async put(ride: Ride) { this.rides.set(ride.id, structuredClone(ride)); }
  async get(id: string) { const r = this.rides.get(id); return r && structuredClone(r); }
  async list() { return [...this.rides.values()].map((r) => structuredClone(r)).sort((a, b) => b.startedAt - a.startedAt); }
  async delete(id: string) { this.rides.delete(id); }
}

const DB = 'zwoft';
const STORE = 'rides';

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export class IndexedDbRideStore implements RideStore {
  private db: Promise<IDBDatabase>;

  constructor(factory: IDBFactory = indexedDB) {
    const open = factory.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' });
    this.db = request(open);
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.db).transaction(STORE, mode).objectStore(STORE);
  }

  async put(ride: Ride) { await request((await this.store('readwrite')).put(ride)); }
  async get(id: string) { return (await request((await this.store('readonly')).get(id))) as Ride | undefined; }
  async list() {
    const all = (await request((await this.store('readonly')).getAll())) as Ride[];
    return all.sort((a, b) => b.startedAt - a.startedAt);
  }
  async delete(id: string) { await request((await this.store('readwrite')).delete(id)); }
}
