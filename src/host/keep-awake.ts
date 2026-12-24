// Keeps the screen on while riding: nobody touches the device on a trainer,
// so it would go dark after a few minutes, and a hidden page stops the
// game. The browser drops the lock whenever the page is hidden; update()
// (once a second) takes it again. Without the API nothing happens.

export interface WakeLockLike {
  request(type: 'screen'): Promise<{ released: boolean; release(): Promise<void> }>;
}

export class KeepAwake {
  private lock: { released: boolean; release(): Promise<void> } | null = null;
  private wanted = false;
  private asking = false;

  constructor(private readonly api: WakeLockLike | undefined) {}

  /** `on`: riding on a visible page. */
  async update(on: boolean): Promise<void> {
    this.wanted = on;
    if (!this.api || this.asking) return;
    this.asking = true;
    try {
      if (on && (!this.lock || this.lock.released)) this.lock = await this.api.request('screen');
      if (!this.wanted && this.lock) {
        const lock = this.lock;
        this.lock = null;
        await lock.release();
      }
    } catch {
      // refused (battery saver, page just hidden): the next update asks again
    } finally {
      this.asking = false;
    }
  }
}
