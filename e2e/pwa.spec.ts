import { expect, test } from '@playwright/test';

test('installable and playable offline', async ({ page, context }) => {
  const failed: string[] = [];
  // own files only: the Strava helper on Uberspace is naturally unreachable offline
  page.on('requestfailed', (r) => { if (r.url().startsWith('http://localhost')) failed.push(r.url()); });
  await page.goto('./');
  // manifest and icons
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = await (await page.request.get(manifestHref ?? '')).json();
  expect(manifest.short_name).toBe('Zwoft');
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toContain('512x512');
  expect((await page.request.get('icon-512.png')).ok()).toBe(true);

  // service worker takes control and caches everything
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  // offline: the start page, the cart and its game data still load
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#zw-go')).toBeVisible();
  await page.locator('#zw-go').click();
  await expect.poll(() => page.evaluate(() => window.pico8_gpio?.[2] ?? 0), { timeout: 20_000 }).toBe(1); // menu cart running
  await page.goto('./debug.html?mock=1');
  await expect(page.locator('#env')).toContainText('simulated devices');
  expect(failed).toEqual([]); // everything came from the cache
  await context.setOffline(false);
});
