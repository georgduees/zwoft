// Against the real zwoft-api on Uberspace: LIVE=1 npx playwright test e2e/group-live.spec.ts
import { expect, test, type Page } from '@playwright/test';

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
async function start(page: Page, url: string, name: string) {
  await page.goto(url);
  await page.locator('#zw-name').fill(name);
  await page.locator('#zw-name').dispatchEvent('change');
  await page.locator('#zw-go').click();
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(800);
  await press(page, 'z'); // skip the rider profile of the very first start
  await press(page, 'z'); // devices page opened on the first visit
}
async function rideFromGroupTab(page: Page) {
  await press(page, 'x'); // first row -> devices
  await press(page, 'ArrowDown', 6);
  await press(page, 'x'); // CONTINUE -> route
  await press(page, 'x'); // START
  await expect.poll(() => pin(page, 21), { timeout: 20_000 }).toBe(1);
}

test('two browsers ride together through the live server', async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await start(a, './', 'Anna');
  await press(a, 'ArrowRight', 2);
  await press(a, 'ArrowDown', 2); // NEW PRIVATE RIDE
  await rideFromGroupTab(a);
  await expect.poll(() => pin(a, 26), { timeout: 15_000 }).toBe(2);
  const code = await a.evaluate(() => window.__zwoft!.host.group!.client.code);

  await start(b, `./#${code}`, 'Ben'); // the link invites: GROUP tab, first row JOIN #CODE
  await rideFromGroupTab(b);
  await expect.poll(() => pin(b, 26), { timeout: 15_000 }).toBe(2);
  await expect.poll(() => pin(a, 27), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => pin(b, 28), { timeout: 15_000 }).toBeGreaterThan(0);
  expect(await b.evaluate(() => [...window.__zwoft!.host.group!.client.peers.values()].map((p) => p.name))).toEqual(['ANNA']);
  const preview = await (await fetch(`https://andor.uber.space/zwoft-api/r/${code}`)).text();
  expect(preview).toContain('ANNA, BEN riding now');
  await b.waitForTimeout(2000);
  await b.locator('#canvas').screenshot({ path: 'test-results/group-live-b.png' });
});
