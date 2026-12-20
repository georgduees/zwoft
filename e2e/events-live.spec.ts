// Against the real zwoft-api on Uberspace, during an open HOURLY CRIT (from :00 to :30 of an hour):
// LIVE=1 npx playwright test e2e/events-live.spec.ts  (waits for the start, then rides the race, ~15-40 min)
import { expect, test, type Page } from '@playwright/test';
import { eventCode, occurrences, type Schedule } from '../server/events.mjs';
import fs from 'node:fs';

const schedule = JSON.parse(fs.readFileSync(new URL('../public/events.json', import.meta.url), 'utf8')) as Schedule;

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

test('ride the hourly crit event and find its result', async ({ browser }) => {
  test.setTimeout(50 * 60_000);
  const next = occurrences(schedule as Schedule, Date.now() - 60_000, Date.now() + 30 * 60_000).find((o) => o.event.id === 'hourly-crit');
  test.skip(!next, 'the hourly crit is not open now');
  const code = eventCode('hourly-crit', next!.start);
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
  await a.waitForTimeout(2000); // the events arrive with the lobby
  await press(a, 'ArrowDown', 9); // HOURLY CRIT (after QUICK RACE ... the three cups, NEW CUP RACE)
  await press(a, 'x');
  await press(a, 'ArrowDown', 6);
  await press(a, 'x');
  await press(a, 'x'); // START
  await expect.poll(() => a.evaluate(() => window.__zwoft!.host.group!.client.code), { timeout: 20_000 }).toBe(code);
  expect(await a.evaluate(() => window.__zwoft!.host.group!.client.route)).toBe(4);
  // warm-up until the start, then the race on the minute
  await expect.poll(() => a.evaluate(() => window.__zwoft!.host.group!.client.race?.[0]), { timeout: 35 * 60_000, intervals: [5000] }).toBe(3);
  expect(Math.abs(Date.now() - next!.start)).toBeLessThan(10_000);
  await a.locator('#canvas').screenshot({ path: 'test-results/events-live-race.png' });
  await expect.poll(() => a.evaluate(() => window.__zwoft!.host.group!.client.race?.[0]), { timeout: 15 * 60_000, intervals: [5000] }).toBe(4);
  await a.waitForTimeout(2000);
  await a.locator('#canvas').screenshot({ path: 'test-results/events-live-result.png' });
  // the server kept the result; the events page shows it
  const key = `hourly-crit-${new Date(next!.start).toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
  const res = await fetch(`https://andor.uber.space/zwoft-api/events/results/${key}`);
  expect(res.status).toBe(200);
  const result = await res.json() as { riders: { name: string; bot: boolean }[] };
  expect(result.riders.some((r) => r.name === 'ANNA' && !r.bot)).toBe(true);
  const p = await (await browser.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
  await p.goto(`./events.html#${key}`);
  await expect(p.locator('#one-table')).toContainText('ANNA', { timeout: 10_000 });
  await p.screenshot({ path: 'test-results/events-live-page.png', fullPage: true });
});
