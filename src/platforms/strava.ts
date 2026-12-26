// Strava upload through zwoft-api (server/zwoft-api.mjs). The server only
// exchanges and refreshes tokens and forwards uploads; the tokens live in
// this browser's localStorage and nowhere else.

export interface StravaTokens {
  access_token: string;
  refresh_token: string;
  /** seconds since epoch */
  expires_at: number;
  athlete?: { id: number; firstname?: string };
}

export interface UploadResult {
  activityId?: number;
  status: string;
  error?: string;
}

interface Storage { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

const KEY = 'zwoft.strava';
/** one-time number of the sign-in this browser started */
const NONCE_KEY = 'zwoft.strava.nonce';

export class Strava {
  constructor(
    private readonly api: string,
    private readonly storage: Storage = localStorage,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args),
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Whether the server has Strava credentials. */
  async available(): Promise<boolean> {
    try {
      const r = await this.fetcher(`${this.api}/health`);
      return Boolean((await r.json()).strava);
    } catch {
      return false;
    }
  }

  get tokens(): StravaTokens | null {
    try {
      return JSON.parse(this.storage.getItem(KEY) ?? 'null') as StravaTokens | null;
    } catch {
      return null;
    }
  }

  get connected(): boolean {
    return Boolean(this.tokens?.refresh_token);
  }

  disconnect(): void {
    this.storage.removeItem(KEY);
  }

  /**
   * Strava's consent page; comes back to `returnUrl#strava=...&state=<nonce>`.
   * The nonce ties the answer to this browser: a link made by someone else
   * cannot connect their account here (rides would go to them).
   */
  loginUrl(returnUrl: string): string {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    this.storage.setItem(NONCE_KEY, nonce);
    return `${this.api}/strava/login?return=${encodeURIComponent(returnUrl)}&nonce=${nonce}`;
  }

  /**
   * Takes the tokens (or an error) from the URL fragment after the consent
   * page. Returns 'connected', an error text, or null when nothing was there.
   */
  takeFromHash(hash: string): string | null {
    const ok = hash.match(/strava=([A-Za-z0-9_-]+)/);
    if (ok?.[1]) {
      const nonce = this.storage.getItem(NONCE_KEY);
      if (!nonce || hash.match(/[#&]state=([A-Za-z0-9_-]+)/)?.[1] !== nonce) return 'sign-in was not started here, connect again';
      this.storage.removeItem(NONCE_KEY);
      const bytes = Uint8Array.from(atob(ok[1].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      this.storage.setItem(KEY, new TextDecoder().decode(bytes));
      return 'connected';
    }
    const error = hash.match(/strava-error=([^&]+)/);
    return error?.[1] ? decodeURIComponent(error[1]) : null;
  }

  private async fresh(): Promise<string> {
    const t = this.tokens;
    if (!t) throw new Error('not connected to Strava');
    if (t.expires_at * 1000 > Date.now() + 60_000) return t.access_token;
    const r = await this.fetcher(`${this.api}/strava/refresh`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: t.refresh_token }),
    });
    if (!r.ok) {
      if (r.status === 400 || r.status === 401) this.disconnect();
      throw new Error('Strava sign-in expired, connect again');
    }
    const next = { ...t, ...(await r.json() as StravaTokens) };
    this.storage.setItem(KEY, JSON.stringify(next));
    return next.access_token;
  }

  /**
   * Uploads a FIT file and waits until Strava made an activity of it.
   * `share`: the ride link's data; its picture link goes into the description
   * (Strava's API takes no photos from other apps).
   */
  async upload(fit: Uint8Array, name: string, id: string, onStatus: (s: string) => void = () => {}, share = ''): Promise<UploadResult> {
    const token = await this.fresh();
    const r = await this.fetcher(`${this.api}/strava/upload?name=${encodeURIComponent(name)}&id=${encodeURIComponent(id)}${share ? `&share=${share}` : ''}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }, body: fit as Uint8Array<ArrayBuffer>,
    });
    let body = await r.json() as { id?: number; status?: string; error?: string | null; activity_id?: number | null };
    if (!r.ok || !body.id) return { status: 'failed', error: body.error ?? `upload failed (${r.status})` };
    for (let i = 0; i < 20 && !body.activity_id && !body.error; i++) {
      onStatus(body.status ?? 'processing');
      await this.sleep(1500);
      const s = await this.fetcher(`${this.api}/strava/upload/${body.id}`, { headers: { authorization: `Bearer ${token}` } });
      body = await s.json() as typeof body;
    }
    if (body.error) return { status: 'failed', error: body.error };
    return body.activity_id ? { status: 'ready', activityId: body.activity_id } : { status: 'processing' };
  }
}
