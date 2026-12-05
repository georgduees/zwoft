// Optional byte-level trace of all Bluetooth traffic, for the debug page.
// Free when nobody listens: callers check `trace.listener` first.

export type TraceDirection = 'rx' | 'tx' | 'info';

export interface TraceEvent {
  at: number;
  /** device name or kind */
  source: string;
  /** characteristic or topic, e.g. "indoor bike data", "control point" */
  channel: string;
  direction: TraceDirection;
  bytes?: Uint8Array;
  /** human readable meaning, e.g. "SIM 4.2 %" */
  note?: string;
}

export const trace: { listener: ((event: TraceEvent) => void) | null } = { listener: null };

export function emitTrace(event: Omit<TraceEvent, 'at'>): void {
  trace.listener?.({ at: Date.now(), ...event, bytes: event.bytes && new Uint8Array(event.bytes) });
}

export const bytesOf = (view: DataView): Uint8Array => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);

export const hex = (bytes: Uint8Array | undefined): string =>
  bytes ? [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ') : '';

/** Plain-language meaning of an FTMS control point write or response. */
export function describeControlPoint(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (bytes[0]) {
    case 0x00: return 'request control';
    case 0x07: return 'start/resume';
    case 0x05: return bytes.length >= 3 ? `ERG ${view.getUint16(1, true)} W` : 'ERG ?';
    case 0x11: return bytes.length >= 7 ? `SIM ${(view.getInt16(3, true) / 100).toFixed(2)} %` : 'SIM ?';
    case 0x80: {
      const results = ['?', 'success', 'not supported', 'invalid parameter', 'failed', 'control not permitted'];
      return `response to 0x${(bytes[1] ?? 0).toString(16).padStart(2, '0')}: ${results[bytes[2] ?? 0] ?? `result ${bytes[2]}`}`;
    }
    default: return `opcode 0x${(bytes[0] ?? 0).toString(16)}`;
  }
}
