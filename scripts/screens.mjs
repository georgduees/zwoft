// Captures the main cart screens (with mock devices) into test-results/screens/
// for design review. Needs a running preview: npm run build && npx vite preview --port 4173
// Run: node scripts/screens.mjs [baseUrl]
// ROUTE=n picks the route n rows down the list; SHOTS=n adds n ride shots, 4 s apart

import fs from 'node:fs';
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:4173/';
const out = 'test-results/screens';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 700, height: 700 } });
const pin = (i) => page.evaluate((n) => window.pico8_gpio[n] ?? 0, i);
const wait = (ms) => page.waitForTimeout(ms);
const press = async (key, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.down(key); await wait(120); await page.keyboard.up(key); await wait(150);
  }
};
const shot = async (name) => {
  await wait(400);
  await page.locator('#canvas').screenshot({ path: `${out}/${name}.png` });
  console.log(`${out}/${name}.png`);
};
const until = async (fn, value) => { for (let i = 0; i < 100 && (await fn()) !== value; i++) await wait(200); };

await page.goto(`${base}?mock=1${process.env.DEBUG ? '&debug=1' : ''}`);
await page.screenshot({ path: `${out}/00-start-page.png` });
await page.keyboard.press('Enter');
await until(() => pin(2), 1);
await shot('00b-profile-first');
await press('z');
await shot('01-devices-first');
await press('x');
await press('ArrowDown', 3);
await press('x');
await wait(600);
await shot('02-devices-paired');
await press('ArrowDown', 3);
await press('x');
await shot('03-home');
await press('ArrowRight');
await shot('04-training');
await press('ArrowRight');
await shot('05-events');
await press('ArrowRight');
await shot('06-me');
await press('ArrowRight');
await press('x');
await press('ArrowDown', 6);
await press('x');
await press('ArrowDown', +(process.env.ROUTE ?? 0));
await shot('07-route');
await press('x');
await until(() => pin(2), 2);
await wait(3000);
await shot('08-ride');
for (let i = 1; i <= +(process.env.SHOTS ?? 0); i++) { await wait(4000); await shot(`08-ride-${i}`); }
await press('ArrowUp');
await shot('09-pause');
await press('ArrowDown');
await press('x');
await shot('09a-settings');
await press('ArrowDown', 11);
await shot('09b-settings-scrolled');
await press('z');
await press('ArrowUp');
await press('ArrowDown', 2);
await press('x');
await until(() => pin(2), 3);
await wait(1500);
await shot('10-summary');
await browser.close();
