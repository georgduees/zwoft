export const NET_VERSION: number;
export const MsgType: { JOIN: 1; STATE: 2; LEAVE: 3; USE: 4; WELCOME: 0x81; PEER: 0x82; GONE: 0x83; PEER_STATE: 0x84; ERROR: 0x85; RACE: 0x86; RESULT: 0x87; RULES: 0x88; TACKS: 0x89; ORDER: 0x8a; PULL: 0x8b; REPAIR: 0x8c; CUP: 0x8d; TRACK: 0x8e; PRIME: 0x8f };
export const ErrorCode: { VERSION: 1; FULL: 2; BAD: 3; NOT_FOUND: 4 };
export const StateFlag: { PAUSED: 1 };
export function laneFlags(lane: number | null | undefined): number;
export function laneOfFlags(flags: number): number | undefined;
export const CODE_LEN: number;
export const NAME_MAX: number;

export interface RiderState {
  distanceM: number;
  speedKmh: number;
  powerW: number;
  heartRate: number;
  cadenceRpm: number;
  wattsPerKg: number;
  flags: number;
}
export type NetMessage =
  | { type: 1; version?: number; code: string; route: number; jersey: number; public: boolean; real?: boolean; watch?: boolean; cup?: boolean; resume?: boolean; quick?: boolean; name: string }
  | { type: 2; state: RiderState }
  | { type: 3 }
  | { type: 4; action?: number; q?: number }
  | { type: 0x86; race: number[] }
  | { type: 0x87; ids: number[] }
  | { type: 0x88; real: boolean; cup?: boolean }
  | { type: 0x8d; round: number; races: number; over: boolean; standings: [number, number][]; white?: [number, number] | null }
  | { type: 0x8e; route: number }
  | { type: 0x8f; prime: 'sprint' | 'climb'; id: number; place: number; points: number }
  | { type: 0x89; at: number[] }
  | { type: 0x8a; ids: number[] }
  | { type: 0x8b; pct: number; towing: number }
  | { type: 0x8c; repair: number[] }
  | { type: 0x81; version?: number; id: number; route: number; code: string }
  | { type: 0x82; id: number; jersey: number; name: string }
  | { type: 0x83; id: number }
  | { type: 0x84; id: number; state: RiderState }
  | { type: 0x85; code: number };

export function cleanName(name: unknown): string;
export function encode(msg: NetMessage): Uint8Array<ArrayBuffer>;
export function decode(bytes: Uint8Array | ArrayBuffer): NetMessage | null;
export function effortFlags(share: number): number;
export function effortOfFlags(flags: number): number;
