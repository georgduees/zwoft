// Keeps a chosen Bluetooth device connected: when the link drops (sensor
// out of range, Click pod asleep), it reconnects in the background with
// growing delays until it succeeds or stop() is called. Reconnecting an
// already chosen device needs no user gesture.

export const RETRY_MS = [1000, 2000, 3000, 5000] as const;

export interface Disconnectable {
  disconnect(): void;
}

export interface LinkEvents<C> {
  /** connected; `again` = after a drop */
  up(connection: C, again: boolean): void;
  /** the link dropped; a reconnect is scheduled */
  down(): void;
}

type Schedule = (fn: () => void, ms: number) => unknown;
type Cancel = (handle: unknown) => void;

export class Link<C extends Disconnectable> {
  connection: C | null = null;
  private stopped = false;
  private attempt = 0;
  private timer: unknown;

  /**
   * @param open    connects and calls the given callback once when that connection drops
   */
  constructor(
    private readonly open: (onDrop: () => void) => Promise<C>,
    private readonly events: LinkEvents<C>,
    private readonly schedule: Schedule = (fn, ms) => setTimeout(fn, ms),
    private readonly cancel: Cancel = (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  ) {}

  /** First connection; rejects if it fails (no retry). */
  async start(): Promise<C> {
    const connection = await this.open(() => this.dropped());
    if (this.stopped) {
      connection.disconnect();
      throw new Error('Link stopped while connecting.');
    }
    this.connection = connection;
    this.events.up(connection, false);
    return connection;
  }

  /** Ends the link for good (user disconnect). */
  stop(): void {
    this.stopped = true;
    this.cancel(this.timer);
    const connection = this.connection;
    this.connection = null;
    connection?.disconnect();
  }

  get active(): boolean {
    return !this.stopped;
  }

  private dropped(): void {
    if (this.stopped) return;
    this.connection = null;
    this.events.down();
    this.retry();
  }

  private retry(): void {
    const ms = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)] as number;
    this.attempt++;
    this.timer = this.schedule(() => {
      if (this.stopped) return;
      this.open(() => this.dropped()).then((connection) => {
        if (this.stopped) {
          connection.disconnect();
          return;
        }
        this.attempt = 0;
        this.connection = connection;
        this.events.up(connection, true);
      }, () => {
        if (!this.stopped) this.retry();
      });
    }, ms);
  }
}
