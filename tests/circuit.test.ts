import { describe, expect, it } from 'vitest';
import { C2H, CartId, CritAction, GPIO_SIZE, PIN } from '../src/bridge/layout';
import { Mailbox } from '../src/bridge/mailbox';
import { Host } from '../src/host/host';
import { DEFAULT_TRACK } from '../server/crit.mjs';

/** The track the host races against bots after the cart's PROFILE named `route`. */
function raced(route: number, cup: number | null = null): number | undefined {
  const gpio = new Array<number>(GPIO_SIZE).fill(0);
  let now = 0;
  const host = new Host(gpio, undefined, { now: () => now });
  const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
  host.start();
  cart.send(C2H.HELLO, [CartId.RACE]);
  cart.send(C2H.PROFILE, [75, 78, 8, 50, 50, 0, 1, route]);
  cart.send(C2H.CRIT, cup === null ? [CritAction.START, 1] : [CritAction.CUP, 1, 0, 1, cup]);
  for (let i = 0; i < 20; i++) { now += 100; cart.poll(); host.tick(now); }
  return host.crit.race?.trackNo;
}

describe('crit against bots on the picked circuit', () => {
  it('races the circuit the menu picked, the default for a route that is no circuit, a cup its own', () => {
    expect(raced(9)).toBe(9);
    expect(raced(15)).toBe(15);
    expect(raced(1)).toBe(DEFAULT_TRACK); // PIXEL PARK LOOP is no circuit
    expect(raced(9, 0)).toBe(5); // FLAT CUP starts on LAKESIDE LOOP
  });
});
