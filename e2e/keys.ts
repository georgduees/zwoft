import type { Page } from '@playwright/test';

// The cart samples the keys once per drawn frame. A fixed hold time can fall
// between two samples on a busy machine, so hold (and release) for a number of
// animation frames as well as a minimum time.
const frames = (page: Page, count: number, ms: number) =>
  page.evaluate(([n, min]) => new Promise<void>((done) => {
    const start = performance.now();
    let seen = 0;
    const tick = () => (++seen >= n! && performance.now() - start >= min! ? done() : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
  }), [count, ms]);

export const press = async (page: Page, key: string, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.down(key);
    await frames(page, 6, 120);
    await page.keyboard.up(key);
    await frames(page, 6, 150);
  }
};
