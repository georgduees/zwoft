// Stop-and-wait message channel over two 32-byte GPIO regions.
//
// The sender fills type/len/payload, then bumps seq (1..255, 0 = nothing
// sent yet). The receiver handles a frame whose seq differs from the last
// one it saw and answers by copying that seq into the ack byte of its own
// region. A sender only writes the next frame once its seq is acknowledged.
// Messages longer than 28 bytes are split into chunks; every chunk except
// the last carries MAILBOX.MORE in its type byte.
//
// The same class runs on both ends in tests; the cart has a Lua twin in
// cart/lib/bridge.lua.

import { MAILBOX, type Gpio } from './layout';

export interface Message {
  type: number;
  payload: number[];
}

/** Anything that sends to the cart (the mailbox, or the host's race filter). */
export type Sender = Pick<Mailbox, 'send'>;

export class Mailbox {
  private queue: { type: number; payload: number[]; sent: number }[] = [];
  private lastSeen = 0;
  private partial: number[] = [];

  /**
   * @param gpio  the shared 128-byte array
   * @param tx    start index of the region this end writes
   * @param rx    start index of the region the other end writes
   * @param states  message types where only the newest counts: one still waiting is
   *              replaced, so a cart that stood still (hidden page) finds no backlog
   */
  constructor(
    private readonly gpio: Gpio,
    private readonly tx: number,
    private readonly rx: number,
    private readonly states: ReadonlySet<number> = new Set(),
  ) {}

  /**
   * (Re)attaches to the channel, e.g. after a cart was loaded: drops queued
   * and partial messages, treats the other end's current frame as already
   * seen and acknowledges it so the other end is not left waiting. The own
   * seq is kept, so the other end never mistakes a new frame for an old one.
   */
  sync(): void {
    this.queue = [];
    this.partial = [];
    this.lastSeen = this.gpio[this.rx + MAILBOX.SEQ] ?? 0;
    this.gpio[this.tx + MAILBOX.ACK] = this.lastSeen;
  }

  send(type: number, payload: number[] = []): void {
    if (type <= 0 || type >= MAILBOX.MORE) throw new RangeError(`Invalid message type ${type}.`);
    if (payload.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) {
      throw new RangeError('Payload bytes must be integers 0..255.');
    }
    // (a message whose first chunk went out must finish as it began)
    const waiting = this.states.has(type) ? this.queue.find((m) => m.type === type && m.sent === 0) : undefined;
    if (waiting) waiting.payload = payload.slice();
    else this.queue.push({ type, payload: payload.slice(), sent: 0 });
  }

  /** chunks not sent yet */
  get pending(): number {
    return this.queue.reduce((n, m) => n + Math.max(1, Math.ceil((m.payload.length - m.sent) / MAILBOX.MAX_PAYLOAD)), 0);
  }

  /** Call once per frame/poll: receives complete messages and sends the next queued chunk. */
  poll(): Message[] {
    const received: Message[] = [];
    const g = this.gpio;
    const seq = g[this.rx + MAILBOX.SEQ] ?? 0;
    if (seq !== 0 && seq !== this.lastSeen) {
      this.lastSeen = seq;
      const type = g[this.rx + MAILBOX.TYPE] ?? 0;
      const len = Math.min(g[this.rx + MAILBOX.LEN] ?? 0, MAILBOX.MAX_PAYLOAD);
      for (let i = 0; i < len; i++) this.partial.push(g[this.rx + MAILBOX.PAYLOAD + i] ?? 0);
      g[this.tx + MAILBOX.ACK] = seq;
      if (!(type & MAILBOX.MORE)) {
        received.push({ type, payload: this.partial });
        this.partial = [];
      }
    }

    const mySeq = g[this.tx + MAILBOX.SEQ] ?? 0;
    const acked = mySeq === 0 || g[this.rx + MAILBOX.ACK] === mySeq;
    const next = this.queue[0];
    if (acked && next) {
      const chunk = next.payload.slice(next.sent, next.sent + MAILBOX.MAX_PAYLOAD);
      next.sent += chunk.length;
      const more = next.sent < next.payload.length;
      if (!more) this.queue.shift();
      g[this.tx + MAILBOX.TYPE] = more ? next.type | MAILBOX.MORE : next.type;
      g[this.tx + MAILBOX.LEN] = chunk.length;
      chunk.forEach((b, i) => { g[this.tx + MAILBOX.PAYLOAD + i] = b; });
      g[this.tx + MAILBOX.SEQ] = mySeq % 255 + 1;
    }
    return received;
  }
}

/** Encodes text for the PICO-8 font: lowercase ASCII renders as the normal capitals. */
export function encodeText(text: string, max = 255): number[] {
  return [...text.toLowerCase()].slice(0, max).map((c) => {
    const code = c.charCodeAt(0);
    return code >= 32 && code < 127 ? code : 63; // '?'
  });
}

export function decodeText(bytes: number[]): string {
  return String.fromCharCode(...bytes);
}
