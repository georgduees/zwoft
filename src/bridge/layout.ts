// GPIO protocol v1: byte layout of the 128 PICO-8 GPIO pins (0x5f80-0x5fff).
// Indices are relative to 0x5f80. H = written by the host (browser),
// C = written by the cart. See docs/gpio.md.

export const PROTOCOL_VERSION = 1;
export const GPIO_SIZE = 128;

export const PIN = {
  // header
  VERSION: 0, // H protocol version, 0 = no host
  HOST_TICK: 1, // H increments every host poll
  CART_ID: 2, // C which cart is running (CartId)
  FLAGS: 3, // H HostFlag bits
  // live sensors, host -> cart
  POWER: 4, // H u16 LE, watts (3 s average)
  CADENCE: 6, // H rpm
  HEART_RATE: 7, // H bpm
  SPEED: 8, // H u16 LE, trainer speed km/h * 10
  RIDE_SPEED: 10, // H u16 LE, virtual rider speed from the physics, km/h * 100
  DISTANCE: 12, // C 4 bytes, ridden km as PICO-8 16.16 fixed point (poke4)
  // live ride state, cart -> host
  GRADE: 16, // C s16 LE, road grade % * 100
  TRAINER_MODE: 18, // C TrainerMode
  TARGET_POWER: 19, // C u16 LE, ERG target watts
  SCENE: 21, // C Scene
  GEAR: 22, // C virtual gear 1..24, 0 = virtual shifting off
  LANE: 23, // C race lane + 1 (1 left .. 3 right), 0 = no lanes
  RIDER_POWER: 24, // C u16 LE, watts the cart rides with (measured or demo)
  // group ride, host -> cart
  NET: 26, // H NetStatus of the group ride
  PEERS: 27, // H other riders in the room
  RIDERS: 28, // H RIDER_SLOTS x RIDER_BYTES: the nearest other riders (RiderSlot)
  C2H: 64, // cart -> host mailbox
  H2C: 96, // host -> cart mailbox
} as const;

/** Mailbox frame: seq, ack, type, len, then payload bytes. */
export const MAILBOX = {
  SEQ: 0,
  ACK: 1,
  TYPE: 2,
  LEN: 3,
  PAYLOAD: 4,
  SIZE: 32,
  MAX_PAYLOAD: 28,
  /** set on a chunk's type when more chunks of the same message follow */
  MORE: 0x80,
} as const;

/** One rider slot: id (0 = empty), jersey (bits 0-5) | (lane + 1) << 6 (0 = no lane), distance to you s16 LE in decimeters (+ = ahead), W/kg * 10, cadence / 2 (bits 0-6) | RiderFlag. */
export const RIDER_SLOTS = 6;
export const RIDER_BYTES = 6;
export const RiderFlag = { PAUSED: 0x80 } as const;
/** Slot byte 1: jersey and lane (0-2, undefined = none). */
export const slotJersey = (jersey: number, lane?: number): number => (jersey & 63) | (lane === undefined || lane < 0 ? 0 : ((lane + 1) & 3) << 6);
/** Your lane from the cart (0-2), undefined outside races. */
export const cartLane = (gpio: Gpio): number | undefined => { const v = gpio[PIN.LANE] ?? 0; return v >= 1 && v <= 3 ? v - 1 : undefined; };
export const NetStatus = { OFF: 0, CONNECTING: 1, JOINED: 2, ERROR: 3, INVITE: 4 } as const;
/** C2H.ROOM actions */
export const RoomAction = { JOIN: 1, LEAVE: 2, LOBBY: 3 } as const;

export const CartId = { NONE: 0, MENU: 1, RIDE: 2, SUMMARY: 3, RACE: 4 } as const;

export const HostFlag = {
  TRAINER: 1 << 0,
  POWER_METER: 1 << 1,
  CADENCE_SENSOR: 1 << 2,
  HEART_RATE: 1 << 3,
  MOCK: 1 << 4,
  TRAINER_CONTROL: 1 << 5,
  CONTROLLER: 1 << 6, // at least one Click pod connected
  DRAFT: 1 << 7, // you ride in somebody's slipstream
} as const;

export const TrainerMode = { OFF: 0, SIM: 1, ERG: 2 } as const;
export const Scene = { MENU: 0, RIDING: 1, PAUSED: 2, SUMMARY: 3 } as const;

/** Sensor kinds in the order the cart uses (payload byte of CONNECT/DEVICE). */
export const SENSOR_KINDS = ['trainer', 'power', 'cadence', 'hr'] as const;
/** CONNECT/DEVICE kind for controllers: CONTROLLER_KIND + slot (0, 1). */
export const CONTROLLER_KIND = 4;
export const CONTROLLER_SLOTS = 2;

export const DeviceState = { NONE: 0, CONNECTING: 1, CONNECTED: 2, ERROR: 3 } as const;

/** Cart -> host message types. */
export const C2H = {
  HELLO: 0x01, // [cartId]
  CONNECT: 0x02, // [kind]  opens the browser device chooser (kind 4 = controller)
  DISCONNECT: 0x03, // [kind]
  SCREENSHOT: 0x04, // []  save the current frame as PNG
  PROFILE: 0x05, // [riderKg, heightCm - 100, bikeKg, difficultyPct, ftpW / 5, snapshot, companions, route, ...ride title text]
  EXPORT: 0x06, // [format]  0 = TCX, 1 = FIT: download the last finished ride; 2 = upload it to Strava
  ROOM: 0x07, // [RoomAction.JOIN, route, public, jersey, ...code] | [LEAVE] | [LOBBY]
  CRIT: 0x08, // [CritAction.START or CUP, itemFx 0/1, real 0/1, bot level 0-2, cup 0-2 (CUP)] | [USE] | [STOP] | [FX, itemFx 0/1] | [PUMP, q] | [THROW, q] | [EAT, 0 bottle / 1 bar]
} as const;

/** C2H.CRIT actions */
export const CritAction = { START: 1, USE: 2, STOP: 3, FX: 4, PUMP: 5, THROW: 6, PUSH: 7, CUP: 8, EAT: 9 } as const;

/** Host -> cart message types. */
export const H2C = {
  HELLO: 0x01, // [version, first]  first = 1 for the first menu cart boot of this page visit
  DEVICE: 0x02, // [kind, DeviceState, ...name]
  TOAST: 0x03, // [...text]
  INPUT: 0x04, // [InputEvent]  controller event (shift, lane, Y, Z)
  ROOM: 0x05, // [NetStatus, route, your id, ...code]  (INVITE: code from the page link)
  LOBBY: 0x06, // [count, then per room: route, riders, code padded to 6 bytes]
  RIDER: 0x07, // [id, jersey, ...name]  a rider in your room
  RACE: 0x08, // [phase, seconds left, lap, laps, place, field, item, fx bits]  CRIT state, on change
  RESULT: 0x09, // [count, ...rider ids in finishing order (0 = you)]
  TACKS: 0x0a, // [count, ...race metres u16 LE]  CRIT tacks on the road, on change
  PULL: 0x0c, // [bank %, riders on your wheel]  CRIT, on change
  PANEL: 0x0e, // [top y, ...text lines separated by '\n', '*' first = highlighted]  a text panel; empty = hide
  REPAIR: 0x0d, // [flat % (255 none), spare tubes, 1 = you can throw a tube]  CRIT, on change
  EVENTS: 0x0b, // [count, then per event: route, minutes to start (0 = now), code (6), name (16, space padded)]  before LOBBY
  ENERGY: 0x10, // [pct 0-100, bottles, bars, flags: 1 cracked, 2 eating]  races (you), on change
  DEBUG: 0x11, // [on 0/1]  the cart prints its CPU load (stat 1) and Lua memory (stat 0), from ?debug=1
  STATS: 0x12, // [avg, max, np, kJ, climb m (u16 LE each), W'bal %, best minute u16, 6 zone shares %, RPE 1-10, load u16]  riding, once a second
  CHART: 0x13, // [64 x watts / 4, 64 x heart rate]  the ride just finished, to the summary cart after its HELLO
  PODIUM: 0x14, // text: the top three's names, comma separated ('' = you)  to the summary cart after its HELLO, after a race against bots
  HUD: 0x15, // text: the race tile, effects and action chip, '|' between, '\n' lines, colour (48 + n) first  races, on change (src/host/racehud.ts)
  TRACK: 0x0f, // [route]  the race cart rides this track now (cup); 0 = the cup is over, the ride ends
} as const;

/** Host -> cart messages that carry a whole state: the cart keeps only the last, so a newer one replaces one still waiting. */
export const H2C_STATES: ReadonlySet<number> = new Set([
  H2C.RACE, H2C.TACKS, H2C.PULL, H2C.REPAIR, H2C.PANEL, H2C.ENERGY, H2C.STATS, H2C.HUD,
]);

export type Gpio = number[];
