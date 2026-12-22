// Zwoft room protocol v1: small binary messages over a WebSocket (later
// also WebRTC data channels). Byte 0 is the message type; numbers are
// little endian. Shared by the browser (src/net/) and zwoft-api.
//
// client -> server
//   JOIN  0x01 ver u8, code 6 ASCII (0-padded), route u8, jersey u8,
//              flags u8 (bit 0 public, bit 1 CRIT fairness REAL, bit 3 CUP
//              (a crit room races the cup); a new room takes them from its
//              first rider; bit 2 WATCH: a spectator, the room must exist;
//              bit 4 RESUME: the same page reconnecting, gets its seat back;
//              bit 5 QUICK: a public crit race to ride now, the server picks
//              the room (the code is used only when it opens a new one)),
//              name ASCII (rest, <= 8)
//   STATE 0x02 STATE_BODY
//   LEAVE 0x03
//   USE   0x04 fire your CRIT item (or BOOST); [1, q]: a pump stroke at a
//              flat, [2, q]: throw your spare tube (q 0 miss, 1 good, 2 perfect)
//   REPAIR  0x8C flat % (255 none), spare tubes, 1 = you can throw a tube now (CRIT, on change)
// server -> client
//   WELCOME 0x81 ver u8, your id u8, route u8, code 6 ASCII
//   PEER    0x82 id u8, jersey u8, name ASCII (rest)
//   GONE    0x83 id u8
//   STATE   0x84 id u8, STATE_BODY
//   ERROR   0x85 code u8 (ErrorCode)
//   RACE    0x86 CRIT state for you: phase, seconds left, lap, laps,
//                place, field, item, fx bits (u8 each; server/crit.mjs)
//   RESULT  0x87 count u8, rider ids u8 in finishing order
//   RULES   0x88 flags u8 (bit 0: fairness REAL, else ARCADE; bit 1: a cup),
//                after WELCOME in a CRIT room
//   TACKS   0x89 count u8, positions u16 (race metres), on change
//   ORDER   0x8A count u8, rider ids u8 in race order (spectators, CRIT)
//   PULL    0x8B bank % u8, riders on your wheel u8 (CRIT, on change)
//   CUP     0x8D races done u8, races u8, over u8 (0/1), count u8, then
//                per rider id u8 + points u8, best first (a cup race ended;
//                sent before its RESULT), then the white jersey: rider id u8
//                (0: none) + mean effort % u8
//   PRIME   0x8F type u8 (0 sprint, 1 climb), rider id u8, place u8,
//                points u8: someone crossed a prime in the points (CRIT)
//   TRACK   0x8E route u8: the cup's next race is on this track (0: the
//                cup is over); the room's route changes with it
//
// Spectators get WELCOME (id 0), every PEER/STATE/GONE, RULES, TACKS,
// RACE (place, item and fx 0; lap of the leader), ORDER and RESULT; they
// send nothing but LEAVE and are invisible to the riders.
// (clients ignore types they do not know, so new ones stay compatible)
//
// Rooms on the CRIT CIRCUIT (route 4) are races: the server referees and
// fills the field with bots (ids 200+), see docs/crit.md.
//
// STATE_BODY (12 bytes): distance u32 decimeters, speed u16 km/h*100,
//   power u16 W, heart rate u8, cadence u8, W/kg*10 u8, flags u8 (StateFlag;
//   bits 1-2: CRIT lane + 1, 0 = no lane; bits 3-6: power as a share of
//   the rider's own FTP in 10 % steps, 0-150 %, for the cup's effort points)

export const NET_VERSION = 1;
export const MsgType = {
  JOIN: 0x01, STATE: 0x02, LEAVE: 0x03, USE: 0x04,
  WELCOME: 0x81, PEER: 0x82, GONE: 0x83, PEER_STATE: 0x84, ERROR: 0x85, RACE: 0x86, RESULT: 0x87, RULES: 0x88, TACKS: 0x89, ORDER: 0x8a, PULL: 0x8b, REPAIR: 0x8c,
  CUP: 0x8d, TRACK: 0x8e, PRIME: 0x8f,
};
/** NOT_FOUND: a spectator asked for a room nobody rides in */
export const ErrorCode = { VERSION: 1, FULL: 2, BAD: 3, NOT_FOUND: 4 };
export const StateFlag = { PAUSED: 1 };
/** CRIT lane (0-2, undefined = none) in the state flags, bits 1-2 */
/** power as a share of the own FTP (0-1.5) in the state flags, bits 3-6 */
export const effortFlags = (share) => (Math.min(15, Math.max(0, Math.round(share * 10))) & 15) << 3;
export const effortOfFlags = (flags) => ((flags >> 3) & 15) / 10;
export const laneFlags = (lane) => (lane === undefined || lane === null || lane < 0 ? 0 : ((lane + 1) & 3) << 1);
export const laneOfFlags = (flags) => { const l = ((flags >> 1) & 3) - 1; return l >= 0 && l <= 2 ? l : undefined; };
export const CODE_LEN = 6;
export const NAME_MAX = 8;
const STATE_LEN = 12;

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Names as the PICO-8 font can draw them: A-Z 0-9 - . _, at most NAME_MAX. */
export function cleanName(name) {
  const s = String(name ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/ß/g, 'SS').replace(/\s+/g, '_').replace(/[^A-Z0-9._-]/g, '').slice(0, NAME_MAX);
  return s || 'RIDER';
}

const code6 = (code) => [...String(code).padEnd(CODE_LEN, '\0').slice(0, CODE_LEN)].map((c) => c.charCodeAt(0) & 0x7f);
const readCode = (b, i) => String.fromCharCode(...b.subarray(i, i + CODE_LEN)).replace(/\0+$/, '');

function writeState(view, at, s) {
  view.setUint32(at, Math.max(0, Math.round(s.distanceM * 10)), true);
  view.setUint16(at + 4, Math.min(65535, Math.max(0, Math.round(s.speedKmh * 100))), true);
  view.setUint16(at + 6, Math.min(65535, Math.max(0, Math.round(s.powerW))), true);
  view.setUint8(at + 8, Math.min(255, Math.max(0, Math.round(s.heartRate))));
  view.setUint8(at + 9, Math.min(255, Math.max(0, Math.round(s.cadenceRpm))));
  view.setUint8(at + 10, Math.min(255, Math.max(0, Math.round(s.wattsPerKg * 10))));
  view.setUint8(at + 11, s.flags & 0xff);
}
function readState(view, at) {
  return {
    distanceM: view.getUint32(at, true) / 10,
    speedKmh: view.getUint16(at + 4, true) / 100,
    powerW: view.getUint16(at + 6, true),
    heartRate: view.getUint8(at + 8),
    cadenceRpm: view.getUint8(at + 9),
    wattsPerKg: view.getUint8(at + 10) / 10,
    flags: view.getUint8(at + 11),
  };
}

export function encode(msg) {
  switch (msg.type) {
    case MsgType.JOIN: {
      const name = enc.encode(cleanName(msg.name));
      return Uint8Array.from([MsgType.JOIN, msg.version ?? NET_VERSION, ...code6(msg.code), msg.route & 0xff, msg.jersey & 0xff, (msg.public ? 1 : 0) | (msg.real ? 2 : 0) | (msg.watch ? 4 : 0) | (msg.cup ? 8 : 0) | (msg.resume ? 16 : 0) | (msg.quick ? 32 : 0), ...name]);
    }
    case MsgType.STATE:
    case MsgType.PEER_STATE: {
      const head = msg.type === MsgType.PEER_STATE ? 2 : 1;
      const b = new Uint8Array(head + STATE_LEN);
      b[0] = msg.type;
      if (head === 2) b[1] = msg.id;
      writeState(new DataView(b.buffer), head, msg.state);
      return b;
    }
    case MsgType.LEAVE: return Uint8Array.of(MsgType.LEAVE);
    case MsgType.USE: return msg.action ? Uint8Array.of(MsgType.USE, msg.action, msg.q ?? 0) : Uint8Array.of(MsgType.USE);
    case MsgType.REPAIR: return Uint8Array.from([MsgType.REPAIR, ...msg.repair.slice(0, 3).map((v) => v & 0xff)]);
    case MsgType.RACE: return Uint8Array.from([MsgType.RACE, ...msg.race.slice(0, 8).map((v) => v & 0xff)]);
    case MsgType.RESULT: return Uint8Array.from([MsgType.RESULT, msg.ids.length, ...msg.ids.slice(0, 64)]);
    case MsgType.PULL: return Uint8Array.from([MsgType.PULL, Math.min(255, msg.pct), Math.min(255, msg.towing)]);
    case MsgType.ORDER: return Uint8Array.from([MsgType.ORDER, Math.min(msg.ids.length, 64), ...msg.ids.slice(0, 64)]);
    case MsgType.RULES: return Uint8Array.of(MsgType.RULES, (msg.real ? 1 : 0) | (msg.cup ? 2 : 0));
    case MsgType.CUP: {
      const st = msg.standings.slice(0, 32);
      const w = msg.white ?? [0, 0];
      return Uint8Array.from([MsgType.CUP, msg.round & 0xff, msg.races & 0xff, msg.over ? 1 : 0, st.length, ...st.flatMap(([id, p]) => [id & 0xff, Math.min(255, p)]), w[0] & 0xff, Math.min(255, w[1])]);
    }
    case MsgType.TRACK: return Uint8Array.of(MsgType.TRACK, msg.route & 0xff);
    case MsgType.PRIME: return Uint8Array.of(MsgType.PRIME, msg.prime === 'climb' ? 1 : 0, msg.id, msg.place, msg.points);
    case MsgType.TACKS: {
      const at = msg.at.slice(0, 32);
      const b = new Uint8Array(2 + at.length * 2);
      b[0] = MsgType.TACKS;
      b[1] = at.length;
      at.forEach((m, i) => new DataView(b.buffer).setUint16(2 + i * 2, Math.min(65535, Math.max(0, Math.round(m))), true));
      return b;
    }
    case MsgType.WELCOME: return Uint8Array.from([MsgType.WELCOME, NET_VERSION, msg.id, msg.route & 0xff, ...code6(msg.code)]);
    case MsgType.PEER: return Uint8Array.from([MsgType.PEER, msg.id, msg.jersey & 0xff, ...enc.encode(cleanName(msg.name))]);
    case MsgType.GONE: return Uint8Array.of(MsgType.GONE, msg.id);
    case MsgType.ERROR: return Uint8Array.of(MsgType.ERROR, msg.code);
    default: throw new Error(`unknown message type ${msg.type}`);
  }
}

/** Decodes a message; null if it is malformed. */
export function decode(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    switch (b[0]) {
      case MsgType.JOIN:
        if (b.length < 11) return null;
        return { type: MsgType.JOIN, version: b[1], code: readCode(b, 2), route: b[8], jersey: b[9], public: (b[10] & 1) === 1, real: (b[10] & 2) === 2, watch: (b[10] & 4) === 4, cup: (b[10] & 8) === 8, resume: (b[10] & 16) === 16, quick: (b[10] & 32) === 32, name: cleanName(dec.decode(b.subarray(11))) };
      case MsgType.STATE:
        return b.length === 1 + STATE_LEN ? { type: MsgType.STATE, state: readState(view, 1) } : null;
      case MsgType.LEAVE: return { type: MsgType.LEAVE };
      case MsgType.USE: return b.length === 3 ? { type: MsgType.USE, action: b[1], q: b[2] } : { type: MsgType.USE };
      case MsgType.REPAIR: return b.length === 4 ? { type: MsgType.REPAIR, repair: [...b.subarray(1)] } : null;
      case MsgType.RACE: return b.length === 9 ? { type: MsgType.RACE, race: [...b.subarray(1)] } : null;
      case MsgType.RESULT: return b.length >= 2 && b.length === 2 + b[1] ? { type: MsgType.RESULT, ids: [...b.subarray(2)] } : null;
      case MsgType.PULL: return b.length === 3 ? { type: MsgType.PULL, pct: b[1], towing: b[2] } : null;
      case MsgType.ORDER: return b.length >= 2 && b.length === 2 + b[1] ? { type: MsgType.ORDER, ids: [...b.subarray(2)] } : null;
      case MsgType.RULES: return b.length === 2 ? { type: MsgType.RULES, real: (b[1] & 1) === 1, cup: (b[1] & 2) === 2 } : null;
      case MsgType.CUP:
        return b.length >= 7 && b.length === 7 + b[4] * 2
          ? { type: MsgType.CUP, round: b[1], races: b[2], over: b[3] === 1, standings: Array.from({ length: b[4] }, (_, i) => [b[5 + i * 2], b[6 + i * 2]]), white: b[b.length - 2] ? [b[b.length - 2], b[b.length - 1]] : null } : null;
      case MsgType.TRACK: return b.length === 2 ? { type: MsgType.TRACK, route: b[1] } : null;
      case MsgType.PRIME: return b.length === 5 ? { type: MsgType.PRIME, prime: b[1] === 1 ? 'climb' : 'sprint', id: b[2], place: b[3], points: b[4] } : null;
      case MsgType.TACKS:
        return b.length >= 2 && b.length === 2 + b[1] * 2
          ? { type: MsgType.TACKS, at: Array.from({ length: b[1] }, (_, i) => view.getUint16(2 + i * 2, true)) } : null;
      case MsgType.WELCOME:
        return b.length === 4 + CODE_LEN ? { type: MsgType.WELCOME, version: b[1], id: b[2], route: b[3], code: readCode(b, 4) } : null;
      case MsgType.PEER:
        return b.length >= 3 ? { type: MsgType.PEER, id: b[1], jersey: b[2], name: dec.decode(b.subarray(3)) } : null;
      case MsgType.GONE: return b.length === 2 ? { type: MsgType.GONE, id: b[1] } : null;
      case MsgType.PEER_STATE:
        return b.length === 2 + STATE_LEN ? { type: MsgType.PEER_STATE, id: b[1], state: readState(view, 2) } : null;
      case MsgType.ERROR: return b.length === 2 ? { type: MsgType.ERROR, code: b[1] } : null;
      default: return null;
    }
  } catch {
    return null;
  }
}
