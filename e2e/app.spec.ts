import { expect, test, type Page } from '@playwright/test';

const pin = (page: Page, index: number) => page.evaluate((i) => window.pico8_gpio[i] ?? 0, index);
const u16 = async (page: Page, index: number) => (await pin(page, index)) | ((await pin(page, index + 1)) << 8);
const press = async (page: Page, key: string, times = 1) => {
  for (let i = 0; i < times; i++) {
    // hold long enough to span several cart frames even under load
    await page.keyboard.down(key);
    await page.waitForTimeout(120);
    await page.keyboard.up(key);
    await page.waitForTimeout(150);
  }
};

test('page carries OpenGraph metadata', async ({ page }) => {
  await page.goto('./');
  await expect(page).toHaveTitle(/Zwoft/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://www.duees.de/zwoft/og/zwoft.png');
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://www.duees.de/zwoft/');
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  const og = await page.request.get('og/zwoft.png');
  expect(og.ok()).toBe(true);
});

test('shows the room code from the link', async ({ page }) => {
  await page.goto('./?mock=1#k7f2q');
  await expect(page.locator('#zw-room')).toContainText('#K7F2Q');
});

test('connect mock sensors, start the cart and ride with trainer control', async ({ page }) => {
  await page.goto('./?mock=1');
  await page.getByText('Connect devices here instead').click();
  await page.getByRole('button', { name: /smart trainer/i }).click();
  await expect(page.locator('[data-state="trainer"]')).toHaveText('✔ Mock Trainer');
  await page.getByRole('button', { name: /heart rate/i }).click();
  await expect(page.locator('[data-state="hr"]')).toHaveText('✔ Mock HRM');

  await page.locator('#zw-go').click();
  await expect(page.locator('#zw-start')).toBeHidden();
  // menu cart booted and said hello over the bridge
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  expect(await pin(page, 0)).toBe(1);
  expect(await pin(page, 3) & 0b1001).toBe(0b1001); // trainer + heart rate
  await expect.poll(() => u16(page, 4)).toBeGreaterThan(100);

  await page.locator('#canvas').click();
  await press(page, 'x'); // home: RIDE -> devices
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/devices.png' });
  await press(page, "ArrowDown", 6); // CONTINUE
  await press(page, 'x'); // -> route
  await press(page, 'x'); // START -> ride cart
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(2);
  await expect.poll(() => pin(page, 21)).toBe(1); // scene: riding
  // the trainer receives simulation (grade) commands
  await expect.poll(() => page.evaluate(() => (
    window.__zwoft?.mockLog?.writes.filter((w) => w[0] === 0x11).length ?? 0
  ))).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/ride.png' });
});

test('a Zwift Click set drives the whole cart', async ({ page }) => {
  await page.goto('./?mock=1');
  await page.getByText('Connect devices here instead').click();
  const clickButton = page.getByRole('button', { name: /zwift click/i });
  await clickButton.click();
  await clickButton.click();
  await expect(page.locator('[data-state="controller"]')).toHaveText('✔ Zwift Click L · ✔ Zwift Click R');
  const tap = async (pod: number, button: string, times = 1) => {
    for (let i = 0; i < times; i++) {
      await page.evaluate(([p, b]) => window.__zwoft?.mockClick?.press(p as number, b as never), [pod, button]);
      await page.waitForTimeout(120);
      await page.evaluate(([p, b]) => window.__zwoft?.mockClick?.release(p as number, b as never), [pod, button]);
      await page.waitForTimeout(150);
    }
  };
  // test line on the start page
  await page.evaluate(() => window.__zwoft?.mockClick?.press(1, 'a'));
  await expect(page.locator('#zw-click-buttons')).toHaveText('A');
  await page.evaluate(() => window.__zwoft?.mockClick?.release(1, 'a'));

  await page.locator('#zw-go').click();
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(500);
  await tap(1, 'a'); // RIDE -> devices
  await tap(0, "down", 6); // CONTINUE
  await tap(1, 'a'); // -> route
  await tap(1, 'a'); // START -> ride cart
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(2);
  await expect.poll(() => pin(page, 21)).toBe(1); // riding
  await page.waitForTimeout(800);
  // virtual shifting: + on the right pod, - on the left pod
  expect(await pin(page, 22)).toBe(12);
  await tap(1, 'plus', 2);
  await expect.poll(() => pin(page, 22)).toBe(14);
  await tap(0, 'minus');
  await expect.poll(() => pin(page, 22)).toBe(13);
  // the right pod falls asleep for a while, then wakes up again
  await page.evaluate(() => {
    window.__zwoft?.mockRadio?.setAvailable('mock-click-1', false);
    window.__zwoft?.mockRadio?.drop('mock-click-1');
  });
  await expect(page.locator('[data-state="controller"]')).toContainText('2: connecting');
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.__zwoft?.mockRadio?.setAvailable('mock-click-1', true));
  await expect(page.locator('[data-state="controller"]')).toHaveText('✔ Zwift Click L · ✔ Zwift Click R', { timeout: 10_000 });
  await tap(1, 'y'); // pause still works after the reconnect
  await expect.poll(() => pin(page, 21)).toBe(2);
  await page.screenshot({ path: 'test-results/click-pause.png' });
});

test('everything from the cart: the device page opens first and pairs sensors', async ({ page }) => {
  await page.goto('./?mock=1');
  await page.keyboard.press('Enter'); // starts the cart
  await expect(page.locator('#zw-start')).toBeHidden();
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(500);
  await press(page, 'x'); // TRAINER row is selected on the auto-opened device page
  await expect.poll(() => pin(page, 3)).toBeGreaterThanOrEqual(1); // trainer flag
  await press(page, 'ArrowDown', 3);
  await press(page, 'x'); // HEART RATE
  await expect.poll(async () => (await pin(page, 3)) & 0b1001).toBe(0b1001);
  expect(await page.evaluate(() => window.__zwoft?.mockLog?.requests)).toEqual([0x1826, 0x180d]);
  await page.screenshot({ path: 'test-results/cart-pairing.png' });
  await press(page, 'ArrowDown', 3); // DONE
  await press(page, 'x'); // back to home
  await press(page, 'x'); // RIDE -> devices (now opened from the menu)
  await press(page, 'ArrowDown', 6);
  await press(page, 'x'); // CONTINUE -> route
  await press(page, 'x'); // START
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(2);
});

test('a ride is recorded, exported as FIT from the summary and listed after a reload', async ({ page }) => {
  await page.goto('./?mock=1');
  await page.getByText('Connect devices here instead').click();
  await page.getByRole('button', { name: /smart trainer/i }).click();
  await expect(page.locator('[data-state="trainer"]')).toContainText('Mock Trainer');
  await page.locator('#zw-go').click();
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(500);
  await press(page, 'x'); // RIDE -> devices
  await press(page, 'ArrowDown', 6);
  await press(page, 'x'); // CONTINUE -> route
  await press(page, 'x'); // START
  await expect.poll(() => pin(page, 21), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(4000);
  await press(page, 'ArrowUp'); // pause
  await press(page, 'ArrowDown', 2);
  await press(page, 'x'); // FINISH -> summary cart
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(3);
  await page.waitForTimeout(500);
  const download = page.waitForEvent('download');
  await press(page, 'ArrowUp'); // export FIT
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^zwoft-.*\.fit$/);
  const bytes = await (await file.createReadStream()).toArray().then((c) => Buffer.concat(c));
  expect(bytes.subarray(8, 12).toString()).toBe('.FIT');
  expect(bytes.length).toBeGreaterThan(100);

  // O on the summary: the 1080x1080 share card from the recording
  const png = page.waitForEvent('download');
  await press(page, 'z');
  const image = await png;
  expect(image.suggestedFilename()).toMatch(/\.png$/);
  await image.saveAs('test-results/share-card.png');

  // TCX from the rides list on the start page
  await page.reload();
  await page.locator('#zw-rides summary').click();
  const tcx = page.waitForEvent('download');
  await page.locator('#zw-ride-list').getByRole('button', { name: 'TCX' }).click();
  expect((await tcx).suggestedFilename()).toMatch(/\.tcx$/);

  await expect(page.locator('#zw-rides')).toBeVisible();
  await expect(page.locator('#zw-ride-list li')).toHaveCount(1);
  await expect(page.locator('#zw-ride-list li')).toContainText('PIXEL PARK LOOP');
});
