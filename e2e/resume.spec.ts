// A dropped connection in a race room (mock mode: the in-page room server): the page
// reconnects by itself and gets its seat back, still racing.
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
const client = (page: Page) => page.evaluate(() => {
  const c = window.__zwoft!.host.group!.client;
  return { id: c.id, status: c.status, phase: c.race?.[0] ?? 0, place: c.race?.[4] ?? 0, peers: c.peers.size };
});

test('QUICK RACE, and a dropped connection mid-race reconnects into the same seat', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('./?mock=1');
  await page.waitForFunction(() => window.__zwoft);
  await page.keyboard.press('Enter');
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(500);
  await press(page, 'z'); // skip the rider profile of the very first start
  await page.waitForTimeout(300);
  await press(page, 'ArrowDown', 6); // DONE on the auto-opened device page
  await press(page, 'x');
  await press(page, 'ArrowRight', 2); // GROUP
  // QUICK RACE (the first row): the server opens a race, bots fill it
  await press(page, 'x');
  await press(page, 'ArrowDown', 6);
  await press(page, 'x'); // CONTINUE -> route
  await press(page, 'x'); // START
  await expect.poll(async () => (await client(page)).phase, { timeout: 60_000 }).toBe(3); // warm-up, countdown, race
  await page.waitForTimeout(3000);
  const before = await client(page);
  const peers = before.peers;
  expect(before.place).toBeGreaterThan(0);
  // the connection drops
  await page.evaluate(() => (window.__zwoft!.host.group!.client as unknown as { transport: { close(): void } }).transport.close());
  await expect.poll(async () => (await client(page)).status).not.toBe(before.status);
  // ... and comes back by itself: same seat, still racing, everybody there again
  await expect.poll(async () => (await client(page)).status, { timeout: 10_000 }).toBe(before.status);
  const after = await client(page);
  expect(after.id).toBe(before.id);
  expect(after.phase).toBe(3);
  // still in the race (a newcomer would watch until the next one: place 0)
  await expect.poll(async () => (await client(page)).place).toBeGreaterThan(0);
  await expect.poll(async () => (await client(page)).peers).toBe(peers);
  await page.locator('#canvas').screenshot({ path: 'test-results/resume.png' });
});
