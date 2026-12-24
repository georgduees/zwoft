// Minimal WebSocket server side (RFC 6455) for small binary messages:
// handshake, masked client frames, fragmentation, ping/pong, close, and a
// size limit. No extensions (no compression).

import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OP = { CONT: 0, TEXT: 1, BINARY: 2, CLOSE: 8, PING: 9, PONG: 10 };

function header(opcode, n) {
  if (n >= 65536) throw new Error('frame too large');
  return Buffer.from(n < 126 ? [0x80 | opcode, n] : [0x80 | opcode, 126, n >> 8, n & 0xff]);
}

function frame(opcode, payload = new Uint8Array(0)) {
  return Buffer.concat([header(opcode, payload.length), payload]);
}

/** Bytes a client may leave unread (a full room sends about 4 KB/s): beyond it the connection is cut. */
export const MAX_UNREAD = 256 * 1024;
/** Frames a client may send: a burst (a page catching up after a stall), then this many a second (pages send about 5). */
export const FRAME_BURST = 300;
export const FRAMES_PER_S = 50;

/** Messages wait this long (ms) to go out together: in a full room every rider gets 250 a
 * second, and a system call and packet for each was most of the server's work. */
export const FLUSH_MS = 25;
const waiting = new Set();
let flushTimer = null;
function flushSoon(conn) {
  waiting.add(conn);
  flushTimer ??= setTimeout(() => {
    flushTimer = null;
    const conns = [...waiting];
    waiting.clear();
    for (const c of conns) c.flush();
  }, FLUSH_MS);
}

/** One open connection. Events: 'message' (Uint8Array), 'close'. */
export class WsConnection extends EventEmitter {
  constructor(socket, maxMessage) {
    super();
    this.socket = socket;
    this.maxMessage = maxMessage;
    this.buffer = Buffer.alloc(0);
    this.parts = [];
    this.partsLength = 0;
    this.open = true;
    this.lastSeen = Date.now();
    this.out = [];
    this.budget = FRAME_BURST;
    this.budgetAt = this.lastSeen;
    socket.setNoDelay(true);
    socket.on('data', (chunk) => this.receive(chunk));
    socket.on('close', () => this.closed());
    socket.on('error', () => this.closed());
  }

  /** Sends a message within FLUSH_MS (`bytes` must not change afterwards). */
  send(bytes) {
    if (!this.open) return;
    this.out.push(bytes);
    if (this.out.length === 1) flushSoon(this);
  }

  /** Writes the waiting messages as one piece. */
  flush() {
    if (!this.out.length) return;
    const frames = this.out;
    this.out = [];
    this.write(frames.length === 1 ? frame(OP.BINARY, frames[0]) : Buffer.concat(frames.flatMap((b) => [header(OP.BINARY, b.length), b])));
  }

  ping() {
    this.write(frame(OP.PING));
  }

  /** Writes a frame; a client that does not read is cut off before its backlog fills the memory. */
  write(bytes) {
    if (!this.open) return;
    this.socket.write(bytes);
    if (this.socket.writableLength > MAX_UNREAD) this.closed();
  }

  /** Counts a frame; false when the client sends far more than any page does. */
  allowed() {
    this.budget = Math.min(FRAME_BURST, this.budget + Math.max(0, this.lastSeen - this.budgetAt) / 1000 * FRAMES_PER_S);
    this.budgetAt = this.lastSeen;
    return --this.budget >= 0;
  }

  close(code = 1000) {
    if (!this.open) return;
    this.flush();
    if (!this.open) return;
    this.socket.end(frame(OP.CLOSE, Uint8Array.of(code >> 8, code & 0xff)));
    this.closed();
  }

  closed() {
    if (!this.open) return;
    this.open = false;
    this.out = [];
    this.socket.destroy();
    this.emit('close');
  }

  receive(chunk) {
    this.lastSeen = Date.now();
    this.buffer = Buffer.concat([this.buffer, chunk]);
    // a message may close the connection: nothing after it counts
    while (this.open) {
      const b = this.buffer;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let at = 2;
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        at = 4;
      } else if (len === 127) {
        this.close(1009);
        return;
      }
      if (!masked || len > this.maxMessage) {
        this.close(masked ? 1009 : 1002);
        return;
      }
      if (b.length < at + 4 + len) return;
      if (!this.allowed()) { this.close(1008); return; }
      const mask = b.subarray(at, at + 4);
      const payload = Buffer.from(b.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
      this.buffer = b.subarray(at + 4 + len);
      if (opcode === OP.CLOSE) { this.close(); return; }
      if (opcode === OP.PING) { this.write(frame(OP.PONG, payload)); continue; }
      if (opcode === OP.PONG) continue;
      if (opcode !== OP.CONT) { this.parts = []; this.partsLength = 0; }
      this.parts.push(payload);
      this.partsLength += len;
      if (this.partsLength > this.maxMessage) { this.close(1009); return; }
      if (fin) {
        const message = Buffer.concat(this.parts);
        this.parts = [];
        this.partsLength = 0;
        if (opcode === OP.BINARY || opcode === OP.CONT) this.emit('message', new Uint8Array(message));
      }
    }
  }
}

/**
 * Accepts an HTTP upgrade request as WebSocket; returns the connection or
 * null (and answers 400) when the request is not a valid upgrade.
 */
export function acceptWebSocket(req, socket, { maxMessage = 1024 } = {}) {
  const key = req.headers['sec-websocket-key'];
  if (req.headers.upgrade?.toLowerCase() !== 'websocket' || !key || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  return new WsConnection(socket, maxMessage);
}
