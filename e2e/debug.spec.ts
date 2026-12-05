import { expect, test } from '@playwright/test';

test('debug page shows devices, Click buttons, shifting and trainer commands', async ({ page }) => {
  await page.goto('./debug.html?mock=1');
  await expect(page.locator('#env')).toContainText('simulated devices');
  const row = (key: string) => page.locator(`#devices tr[data-key="${key}"]`);
  for (const key of ['trainer', 'hr', 'click0', 'click1']) {
    await row(key).getByRole('button', { name: 'pair' }).click();
    await expect(row(key).locator('.st')).toHaveText('connected');
  }
  await expect(row('click1').locator('.nm')).toHaveText('Zwift Click R');
  await expect(page.locator('#hr')).not.toHaveText('–');
  await expect(page.locator('#pw-raw')).toContainText('W');

  // a Click button lights up and maps to a PICO-8 button
  const a = page.locator('.pod[data-pod="1"] b[data-btn="a"]');
  await a.dispatchEvent('pointerdown');
  await expect(a).toHaveClass(/on/);
  await expect(page.locator('#p8bits')).toHaveText('❎');
  await a.dispatchEvent('pointerup');
  await expect(page.locator('#click-raw')).toContainText('23 08');

  // + on the right pod shifts up
  const plus = page.locator('.pod[data-pod="1"] b[data-btn="plus"]');
  await plus.dispatchEvent('pointerdown');
  await page.waitForTimeout(100);
  await plus.dispatchEvent('pointerup');
  await expect(page.locator('#gear')).toHaveText('13');
  await expect(page.locator('#events')).toContainText('shift up');

  // SIM: the shifted grade goes to the control point, ERG: the target watts
  await page.locator('#grade').fill('4');
  await page.getByLabel('SIM', { exact: true }).check();
  await expect(page.locator('#cp')).toContainText(/SIM [23]\.\d\d %/); // 4 % at 50 % difficulty, one gear up
  await expect(page.locator('#cp')).toContainText('success');
  await page.getByLabel('ERG', { exact: true }).check();
  await expect(page.locator('#cp')).toContainText('ERG 200 W');

  // a dropped link comes back and is counted
  await row('hr').getByRole('button', { name: 'drop' }).click();
  await expect(row('hr').locator('.re')).toHaveText('1');
  await expect(row('hr').locator('.st')).toHaveText('connected', { timeout: 10_000 });
  await expect(page.locator('#log')).toContainText('Heart rate: connecting');
  await page.screenshot({ path: 'test-results/debug.png', fullPage: true });
});
