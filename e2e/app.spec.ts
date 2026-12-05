import { expect, test, type Page } from '@playwright/test';

const pin = (page: Page, index: number) => page.evaluate((i) => window.pico8_gpio[i] ?? 0, index);
const u16 = async (page: Page, index: number) => (await pin(page, index)) | ((await pin(page, index + 1)) << 8);
const press = async (page: Page, key: string, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.down(key);
    await page.waitForTimeout(60);
    await page.keyboard.up(key);
    await page.waitForTimeout(90);
  }
};

test('page carries OpenGraph metadata', async ({ page }) => {
  await page.goto('./');
  await expect(page).toHaveTitle(/Zwoft/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://georgduees.github.io/zwoft/og/zwoft.png');
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://georgduees.github.io/zwoft/');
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
  await page.getByRole('button', { name: /smart trainer/i }).click();
  await expect(page.locator('[data-state="trainer"]')).toHaveText('✔ Mock Trainer');
  await page.getByRole('button', { name: /heart rate/i }).click();
  await expect(page.locator('[data-state="hr"]')).toHaveText('✔ Mock HRM');

  await page.getByRole('button', { name: /start riding/i }).click();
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
  await press(page, 'ArrowDown', 5); // CONTINUE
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
