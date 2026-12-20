// Against the real zwoft-api on Uberspace (0.10.0 or later): LIVE=1 npx playwright test e2e/cup-live.spec.ts
// Two browsers with the cart open a cup room, race its first track (about 11 minutes with
// the demo riders) and move on to the second together.
import { expect, test, type Page } from '@playwright/test';
import { CRIT_TRACKS } from '../server/tracks.mjs';

test.skip(!process.env.LIVE, 'needs the live zwoft-api (LIVE=1)');

const pin = (page: Page, index: number) => page.evaluate((i) => window.pico8_gpio[i] ?? 0, index);
const press = async (page: Page, key: string, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.down(key);
    await page.waitForTimeout(120);
    await page.keyboard.up(key);
    await page.waitForTimeout(150);
  }
};
/** the room client: race state, code, route, cup flag */
const info = (page: Page) => page.evaluate(() => {
  const c = window.__zwoft!.host.group?.client;
  return { race: c?.race ?? null, code: c?.code ?? '', route: c?.route ?? 0, cup: !!c?.cup };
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

test('two browsers race a cup room through the live server', async ({ browser }) => {
  test.setTimeout(25 * 60_000);
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  const errors: string[] = [];
  for (const p of [a, b]) p.on('pageerror', (e) => errors.push(e.message));
  await start(a, './', 'Anna');
  await press(a, 'ArrowRight', 2); // GROUP
  await press(a, 'ArrowDown', 8); // NEW CUP RACE (after the three cups vs bots)
  await ride(a);
  await expect.poll(async () => (await info(a)).race?.[0], { timeout: 15_000 }).toBe(1);
  const first = await info(a);
  expect(first.cup).toBe(true);
  expect(first.route).toBe(CRIT_TRACKS[0]);
  await start(b, `./#${first.code}`, 'Ben'); // the link invites into the cup room
  await ride(b);
  await expect.poll(async () => (await info(b)).race?.[0], { timeout: 15_000 }).toBeGreaterThan(0);
  expect((await info(b)).cup).toBe(true);
  // the first race, then result and standings, then the next track for both
  let raced = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 22 * 60_000) {
    const [ia, ib] = [await info(a), await info(b)];
    if (ia.race?.[0] === 3) raced = true;
    if (raced && ia.route === CRIT_TRACKS[1] && ib.route === CRIT_TRACKS[1]) break;
    await a.waitForTimeout(1000);
  }
  expect(raced).toBe(true);
  expect((await info(a)).route).toBe(CRIT_TRACKS[1]);
  expect((await info(b)).route).toBe(CRIT_TRACKS[1]);
  await a.waitForTimeout(1000);
  await a.locator('#canvas').screenshot({ path: 'test-results/cup-live-a.png' });
  await b.locator('#canvas').screenshot({ path: 'test-results/cup-live-b.png' });
  expect(errors).toEqual([]);
});
