// Ways to reach a room: a WebSocket to zwoft-api, or a loopback into an
// in-page Rooms instance (tests, ?mock=1). WebRTC data channels can come
// later as another Transport.

import { Rooms } from '../../server/rooms.mjs';

export interface Transport {
  send(bytes: Uint8Array): void;
  close(): void;
  onopen: () => void;
  onmessage: (bytes: Uint8Array) => void;
  onclose: () => void;
}
export type TransportFactory = () => Transport;

const noop = () => {};

export function webSocketTransport(url: string, Impl: typeof WebSocket = WebSocket): TransportFactory {
  return () => {
    const ws = new Impl(url);
    ws.binaryType = 'arraybuffer';
    const t: Transport = {
      send: (b) => { if (ws.readyState === 1) ws.send(b as Uint8Array<ArrayBuffer>); },
      close: () => ws.close(),
      onopen: noop, onmessage: noop, onclose: noop,
    };
    ws.onopen = () => t.onopen();
    ws.onmessage = (e) => { if (e.data instanceof ArrayBuffer) t.onmessage(new Uint8Array(e.data)); };
    ws.onclose = () => t.onclose();
    return t;
  };
}

type Listener = (arg?: unknown) => void;

/** A connection into `rooms` inside this page; messages are delivered asynchronously like a network. */
export function loopbackTransport(rooms: Rooms): TransportFactory {
  return () => {
    const listeners: Record<string, Listener[]> = {};
    let open = true;
    const t: Transport = {
      send: (b) => { if (open) queueMicrotask(() => listeners.message?.forEach((f) => f(b))); },
      close: () => {
        if (!open) return;
        open = false;
        listeners.close?.forEach((f) => f());
        queueMicrotask(() => t.onclose());
      },
      onopen: noop, onmessage: noop, onclose: noop,
    };
    const conn = {
      on(event: string, f: Listener) { (listeners[event] ??= []).push(f); return conn; },
      send(b: Uint8Array) { if (open) queueMicrotask(() => t.onmessage(b)); },
      close() { t.close(); },
    };
    rooms.attach(conn as never);
    queueMicrotask(() => t.onopen());
    return t;
  };
}
