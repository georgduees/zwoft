import { describe, expect, it } from 'vitest';
import { KeepAwake } from '../src/host/keep-awake';

const api = () => {
  const locks: { released: boolean; release(): Promise<void> }[] = [];
  let refuse = false;
  return {
    locks,
    refuse: (r: boolean) => { refuse = r; },
    held: () => locks.filter((l) => !l.released).length,
    request: async () => {
      if (refuse) throw new DOMException('no', 'NotAllowedError');
      const lock = { released: false, release: async () => { lock.released = true; } };
      locks.push(lock);
      return lock;
    },
  };
};

describe('KeepAwake', () => {
  it('holds one lock while riding, takes it again after the page was hidden, lets go after', async () => {
    const a = api();
    const k = new KeepAwake(a);
    await k.update(false);
    expect(a.locks).toHaveLength(0);
    for (let i = 0; i < 5; i++) await k.update(true);
    expect(a.locks).toHaveLength(1);
    a.locks[0]!.released = true; // the browser dropped it with the hidden page
    await k.update(true);
    expect(a.held()).toBe(1);
    await k.update(false);
    expect(a.held()).toBe(0);
  });

  it('leaks none when the ride ends while asking, and survives a refusal or a missing API', async () => {
    const a = api();
    const k = new KeepAwake(a);
    const asking = k.update(true);
    void k.update(false);
    await asking;
    expect(a.held()).toBe(0);
    a.refuse(true);
    await k.update(true);
    a.refuse(false);
    await k.update(true);
    expect(a.held()).toBe(1);
    await new KeepAwake(undefined).update(true);
  });
});
