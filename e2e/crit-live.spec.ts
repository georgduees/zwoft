// Against the real zwoft-api on Uberspace: LIVE=1 npx playwright test e2e/crit-live.spec.ts
// Two browsers with the cart race a whole CRIT (about 10 minutes with the demo riders).
import { expect, test, type Page } from '@playwright/test';
import { press } from './keys';
import { circuitGrade } from '../server/crit-bots.mjs';
import { CRIT } from '../server/crit.mjs';

test.skip(!process.env.LIVE, 'needs the live zwoft-api (LIVE=1)');

const pin = (page: Page, index: number) => page.evaluate((i) => window.pico8_gpio[i] ?? 0, index);
/** race state, distance (m) and road grade the cart rides */
const info = (page: Page) => page.evaluate(() => {
  const z = window.__zwoft!;
  const g = (i: number) => z.gpio[i] ?? 0;
  const raw = (g(12) | (g(13) << 8) | (g(14) << 16) | (g(15) << 24)) >>> 0;
  return {
    race: z.host.group?.client.race ?? null, code: z.host.group?.client.code ?? '', route: z.host.group?.client.route ?? 0,
    m: (raw / 65536) * 1000, grade: (((g(16) | (g(17) << 8)) << 16) >> 16) / 100,
  };
});
async function start(page: Page, url: string, name: string) {
  await page.goto(url);
  await page.locator('#zw-name').fill(name);
  await page.locator('#zw-name').dispatchEvent('change');
  await page.locator('#zw-go').click();
  await expect.poll(() => pin(page, 2), { timeout: 30_000 }).toBe(1);
  await page.waitForTimeout(800);
  await press(page, 'z'); // skip the rider profile of the very first start
  await press(page, 'z'); // devices page opened on the first visit
}
async function ride(page: Page) {
  await press(page, 'x');
  await press(page, 'ArrowDown', 6);
  await press(page, 'x'); // CONTINUE -> route
  await press(page, 'x'); // START
  await expect.poll(() => pin(page, 21), { timeout: 20_000 }).toBe(1);
}

test('two browsers race a CRIT room through the live server', async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  const errors: string[] = [];
  for (const p of [a, b]) p.on('pageerror', (e) => errors.push(e.message));
  await start(a, './', 'Anna');
  await press(a, 'ArrowRight', 2); // GROUP
  await press(a, 'ArrowDown', 4); // NEW CRIT RACE
  await ride(a);
  await expect.poll(async () => (await info(a)).race?.[0], { timeout: 15_000 }).toBe(1);
  const code = (await info(a)).code;
  await start(b, `./#${code}`, 'Ben'); // the link invites into the race room
  await ride(b);
  await expect.poll(async () => (await info(b)).race?.[0], { timeout: 15_000 }).toBeGreaterThan(0);
  expect((await info(b)).route).toBe(4);
  // a slow start brings Ben in after GO: he warms up, and they race together from the next start
  if ((await info(b)).race?.[0] === 3) {
    await expect.poll(async () => (await info(b)).race?.[0], { timeout: 12 * 60_000, intervals: [1000] }).not.toBe(3);
    await expect.poll(async () => (await info(b)).race?.[0], { timeout: 60_000 }).toBe(1);
  }
  await expect.poll(() => pin(b, 27)).toBe(7); // ANNA and six bots
  let raced = false;
  for (let s = 0; s < 17 * 60; s++) {
    const [ia, ib] = [await info(a), await info(b)];
    if (ia.race?.[0] === 3) {
      raced = true;
      expect(ia.grade).toBeCloseTo(circuitGrade(ia.m), 0); // the cart rides the circuit
      // fire items; at a flat pump (once a second: hits and misses, like a casual player)
      for (const [p, i] of [[a, ia], [b, ib]] as const) if (i.race?.[6] || (i.race?.[7] ?? 0) & 2) await press(p, 'x');
    }
    if (raced && ia.race?.[0] === 4 && ib.race?.[0] === 4) break;
    await a.waitForTimeout(1000);
  }
  const [ia, ib] = [await info(a), await info(b)];
  expect(ia.race?.[0]).toBe(4);
  const line = CRIT.laps * CRIT.lapM;
  expect(ia.m).toBeGreaterThanOrEqual(line - 5); // both crossed the line: the race waits for people
  expect(ib.m).toBeGreaterThanOrEqual(line - 5);
  expect(new Set([ia.race?.[4], ib.race?.[4]]).size).toBe(2); // two different places
  await a.waitForTimeout(1000);
  await a.locator('#canvas').screenshot({ path: 'test-results/crit-live-a.png' });
  await b.locator('#canvas').screenshot({ path: 'test-results/crit-live-b.png' });
  expect(errors).toEqual([]);
});
