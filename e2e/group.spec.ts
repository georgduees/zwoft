import { expect, test, type Page } from '@playwright/test';

const pin = (page: Page, index: number) => page.evaluate((i) => window.pico8_gpio[i] ?? 0, index);
const press = async (page: Page, key: string, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.down(key);
    await page.waitForTimeout(120);
    await page.keyboard.up(key);
    await page.waitForTimeout(150);
  }
};

const PIN = { CART_ID: 2, SCENE: 21, NET: 26, PEERS: 27, RIDERS: 28, FLAGS: 3 };

test('group ride from the GROUP tab with simulated riders around you', async ({ page }) => {
  await page.goto('./?mock=1');
  await page.locator('#zw-name').fill('Gina');
  await page.locator('#zw-name').dispatchEvent('change');
  await page.locator('#zw-go').click();
  await expect.poll(() => pin(page, PIN.CART_ID), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(800);
  // first start: rider profile, then DEVICES (nothing paired): both away
  await press(page, 'z');
  await page.waitForTimeout(300);
  await press(page, 'z');
  await press(page, 'ArrowRight', 2); // HOME -> TRAIN -> GROUP
  await page.waitForTimeout(300);
  await press(page, 'ArrowDown'); // past QUICK RACE
  await press(page, 'x'); // NEW PUBLIC RIDE -> devices
  await press(page, 'ArrowDown', 6);
  await press(page, 'x'); // CONTINUE -> route
  await press(page, 'x'); // START
  await expect.poll(() => pin(page, PIN.SCENE), { timeout: 20_000 }).toBe(1);
  await expect.poll(() => pin(page, PIN.NET), { timeout: 10_000 }).toBe(2);
  await expect.poll(() => pin(page, PIN.PEERS), { timeout: 10_000 }).toBe(3);
  await expect.poll(() => pin(page, PIN.RIDERS)).toBeGreaterThan(0);
  // the public room shows up in the lobby of this page's room server
  const host = await page.evaluate(() => {
    const g = window.__zwoft!.host.group!;
    return { code: g.client.code, peers: [...g.client.peers.values()].map((p) => p.name).sort() };
  });
  expect(host.code).toMatch(/^[A-Z2-9]{5}$/);
  expect(host.peers).toEqual(['MOSS', 'PIXIE', 'TURBO']);
  await page.waitForTimeout(3000);
  await page.locator('#canvas').screenshot({ path: 'test-results/group-ride.png' });

  // finishing ends the group ride
  await press(page, 'Enter'); // pause
  await press(page, 'ArrowDown', 2);
  await press(page, 'x');
  await expect.poll(() => pin(page, PIN.CART_ID), { timeout: 20_000 }).toBe(3);
  await expect.poll(() => pin(page, PIN.NET), { timeout: 10_000 }).toBe(0);
});
