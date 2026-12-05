// Zwift Click controllers over Web Bluetooth (ported from pZwift).
// Uses the community-documented unencrypted "RideOn" handshake. Click v2
// sets consist of two pods (left: D-pad and minus, right: A/B/Y/Z and plus)
// that connect as two separate devices. Some v2 pods must have been
// unlocked once in the Zwift app before they send buttons.
// Not yet verified with real hardware.

import type { BluetoothLike } from './devices';
import { emitTrace, trace } from './trace';

export const CLICK_V2_SERVICE = '0000fc82-0000-1000-8000-00805f9b34fb';
export const CLICK_V1_SERVICE = '00000001-19ca-4651-86e5-fa29dcdd09d1';
export const CLICK_ASYNC = '00000002-19ca-4651-86e5-fa29dcdd09d1';
export const CLICK_SYNC_RX = '00000003-19ca-4651-86e5-fa29dcdd09d1';
export const CLICK_SYNC_TX = '00000004-19ca-4651-86e5-fa29dcdd09d1';
const RIDE_ON = [0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e];

export const CLICK_BUTTONS = ['left', 'up', 'right', 'down', 'a', 'b', 'y', 'z', 'minus', 'plus'] as const;
export type ClickButton = (typeof CLICK_BUTTONS)[number];
export type ClickButtons = Record<ClickButton, boolean>;

/** Bit of each button in the v2 bitmap; a cleared bit means pressed. */
export const CLICK_BITMAP: Record<ClickButton, number> = {
  left: 0x0001, up: 0x0002, right: 0x0004, down: 0x0008,
  a: 0x0010, b: 0x0020, y: 0x0040, z: 0x0080,
  minus: 0x0100, plus: 0x1000,
};

export const noButtons = (): ClickButtons => (
  Object.fromEntries(CLICK_BUTTONS.map((b) => [b, false])) as ClickButtons
);

function readVarint(bytes: Uint8Array, offset: number): [number, number] {
  let value = 0;
  for (let i = 0; i < 10 && offset + i < bytes.length; i++) {
    const byte = bytes[offset + i] as number;
    value += (byte & 0x7f) * 2 ** (7 * i);
    if (byte < 0x80) return [value, i + 1];
  }
  return [0, 0];
}

/** Minimal protobuf reader: varint fields by number; other wire types skipped. */
function protobufFields(bytes: Uint8Array): Map<number, number> | null {
  const fields = new Map<number, number>();
  for (let offset = 0; offset < bytes.length;) {
    const [tag, tagLength] = readVarint(bytes, offset);
    if (!tagLength || tag === 0) return null;
    offset += tagLength;
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 0) {
      const [value, length] = readVarint(bytes, offset);
      if (!length) return null;
      fields.set(field, value);
      offset += length;
    } else if (wire === 1) {
      offset += 8;
    } else if (wire === 2) {
      const [length, size] = readVarint(bytes, offset);
      if (!size) return null;
      offset += size + length;
    } else if (wire === 5) {
      offset += 4;
    } else {
      return null;
    }
    if (offset > bytes.length) return null;
  }
  return fields;
}

const toBytes = (value: DataView) => new Uint8Array(value.buffer, value.byteOffset, value.byteLength);

/** Decodes a button notification (v2 bitmap 0x23 or v1 plus/minus 0x37); null if unknown. */
export function parseClickButtons(value: DataView): ClickButtons | null {
  const bytes = toBytes(value);
  if (bytes.length < 2) return null;
  const fields = protobufFields(bytes.subarray(1));
  if (!fields) return null;
  if (bytes[0] === 0x37) {
    if (!fields.has(1) || !fields.has(2)) return null;
    return { ...noButtons(), plus: fields.get(1) === 0, minus: fields.get(2) === 0 };
  }
  if (bytes[0] === 0x23 && fields.has(1)) {
    const bitmap = fields.get(1) as number;
    const out = noButtons();
    for (const b of CLICK_BUTTONS) out[b] = !(bitmap & CLICK_BITMAP[b]);
    return out;
  }
  return null;
}

export interface ClickConnection {
  name: string;
  deviceId: string;
  version: 1 | 2;
  disconnect(): void;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Opens the chooser for a Click pod (needs a user gesture). */
export function pickClick(bluetooth: BluetoothLike): Promise<BluetoothDevice> {
  return bluetooth.requestDevice({
    filters: [{ services: [CLICK_V2_SERVICE] }, { services: [CLICK_V1_SERVICE] }],
    optionalServices: [CLICK_V2_SERVICE, CLICK_V1_SERVICE],
  });
}

/**
 * Connects to a chosen Click pod, sends the handshake and starts button
 * notifications. Works again after the pod slept, without a user gesture.
 */
export async function openClick(
  device: BluetoothDevice,
  onButtons: (buttons: ClickButtons) => void,
  onDisconnect: () => void = () => {},
  onLocked: () => void = () => {},
): Promise<ClickConnection> {
  const cleanups: (() => void)[] = [];
  const disconnected = () => {
    device.removeEventListener('gattserverdisconnected', disconnected);
    for (const cleanup of cleanups.splice(0)) cleanup();
    onDisconnect();
  };
  device.addEventListener('gattserverdisconnected', disconnected);
  const gatt = device.gatt;
  if (!gatt) throw new Error('Device has no GATT server.');
  try {
    const server = await gatt.connect();
    let service: BluetoothRemoteGATTService;
    let version: 1 | 2;
    try {
      service = await server.getPrimaryService(CLICK_V2_SERVICE);
      version = 2;
    } catch (error) {
      if ((error as Error).name !== 'NotFoundError') throw error;
      service = await server.getPrimaryService(CLICK_V1_SERVICE);
      version = 1;
    }
    const asyncChar = await service.getCharacteristic(CLICK_ASYNC);
    const rx = await service.getCharacteristic(CLICK_SYNC_RX);
    const tx = await service.getCharacteristic(CLICK_SYNC_TX);
    const source = device.name ?? 'Zwift Click';
    const onAsync = (event: Event) => {
      const value = (event.target as BluetoothRemoteGATTCharacteristic).value as DataView;
      const buttons = parseClickButtons(value);
      if (trace.listener) {
        const pressed = buttons ? CLICK_BUTTONS.filter((b) => buttons[b]).join('+') || 'none' : 'unknown frame';
        emitTrace({ source, channel: 'click async', direction: 'rx', bytes: toBytes(value), note: pressed });
      }
      if (buttons) onButtons(buttons);
    };
    const onTx = (event: Event) => {
      const bytes = toBytes((event.target as BluetoothRemoteGATTCharacteristic).value as DataView);
      const locked = bytes[0] === 0xff && bytes[1] === 0x03;
      if (trace.listener) emitTrace({ source, channel: 'click sync tx', direction: 'rx', bytes, note: locked ? 'LOCKED: unlock in the Zwift app' : undefined });
      if (locked) onLocked();
    };
    asyncChar.addEventListener('characteristicvaluechanged', onAsync);
    tx.addEventListener('characteristicvaluechanged', onTx);
    cleanups.push(
      () => asyncChar.removeEventListener('characteristicvaluechanged', onAsync),
      () => tx.removeEventListener('characteristicvaluechanged', onTx),
    );
    await asyncChar.startNotifications();
    await tx.startNotifications();
    const write = (bytes: number[]) => {
      if (trace.listener) emitTrace({ source, channel: 'click sync rx', direction: 'tx', bytes: new Uint8Array(bytes), note: 'handshake' });
      return rx.writeValueWithResponse(new Uint8Array(bytes));
    };
    if (version === 2) {
      await write([...RIDE_ON, 0x02, 0x03]);
      await delay(100);
      await write([0x00, 0x08, 0x00]);
      await delay(100);
      await write([0x00, 0x08, 0x10]);
    } else {
      await write(RIDE_ON);
    }
    return { name: device.name ?? 'Zwift Click', deviceId: device.id, version, disconnect: () => gatt.disconnect() };
  } catch (error) {
    device.removeEventListener('gattserverdisconnected', disconnected);
    for (const cleanup of cleanups.splice(0)) cleanup();
    if (gatt.connected) gatt.disconnect();
    throw error;
  }
}
