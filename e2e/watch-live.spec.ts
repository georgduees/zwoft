// Against the real zwoft-api on Uberspace: LIVE=1 npx playwright test e2e/watch-live.spec.ts
// A rider opens a CRIT room; a spectator watches it on watch.html.
import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.LIVE, 'needs the live zwoft-api (LIVE=1)');

const pin = (page: Page, i: number) => page.evaluate((k) => window.pico8_gpio[k] ?? 0, i);
const press = async (page: Page, key: string, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.down(key);
    await page.waitForTimeout(120);
    await page.keyboard.up(key);
    await page.waitForTimeout(150);
  }
};

test('a spectator watches a live crit', async ({ browser }) => {
  test.setTimeout(180_000);
  const a = await (await browser.newContext()).newPage();
  await a.goto('./');
  await a.locator('#zw-name').fill('Anna');
  await a.locator('#zw-name').dispatchEvent('change');
  await a.locator('#zw-go').click();
  await expect.poll(() => pin(a, 2), { timeout: 30_000 }).toBe(1);
  await a.waitForTimeout(800);
  await press(a, 'z'); // skip the rider profile of the very first start
  await press(a, 'z'); // devices page opened on the first visit
  await press(a, 'ArrowRight', 2); // GROUP
  await press(a, 'ArrowDown', 4); // NEW CRIT RACE
  await press(a, 'x');
  await press(a, 'ArrowDown', 6);
  await press(a, 'x');
  await press(a, 'x'); // START
  await expect.poll(() => a.evaluate(() => window.__zwoft!.host.group!.client.race?.[0]), { timeout: 20_000 }).toBe(1);
  const code = await a.evaluate(() => window.__zwoft!.host.group!.client.code);
  // the game shows the spectator link
  await expect(a.locator('#zw-watch')).toHaveAttribute('href', `watch.html#${code}`, { timeout: 5000 });

  const w = await (await browser.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
  const errors: string[] = [];
  w.on('pageerror', (e) => errors.push(e.message));
  await w.goto(`./watch.html#${code}`);
  await expect(w.locator('#pick')).toBeHidden();
  await expect(w.locator('#standings tbody tr')).toHaveCount(8, { timeout: 15_000 }); // ANNA and seven bots
  await expect(w.locator('#rule')).toContainText('CRIT CIRCUIT');
  await expect(w.locator('#riders')).toHaveText('1 person + 7 bots');
  // the spectator is not a rider
  expect(await a.evaluate(() => window.__zwoft!.host.group!.client.peers.size)).toBe(7);
  await expect.poll(() => w.locator('#phase').textContent(), { timeout: 40_000 }).toContain('LAP 1/3');
  await w.waitForTimeout(5000);
  await w.screenshot({ path: 'test-results/watch-live.png', fullPage: true });
  expect(errors).toEqual([]);
});
