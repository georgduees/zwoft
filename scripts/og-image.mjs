// Renders the 1200x630 OpenGraph preview image public/og/zwoft.png from the
// cart label (public/label.png, see make-label.mjs) with Playwright.
// Run: node scripts/og-image.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const label = fs.readFileSync(path.join(root, 'public/label.png')).toString('base64');

const html = `<!DOCTYPE html><html><body style="margin:0">
<div style="width:1200px;height:630px;display:flex;align-items:center;gap:56px;padding:0 72px;box-sizing:border-box;
  background:#1d2b53;font-family:'DejaVu Sans Mono',monospace;color:#fff1e8">
  <img src="data:image/png;base64,${label}" style="width:512px;height:512px;image-rendering:pixelated;
    border:8px solid #000;box-shadow:16px 16px 0 #7e2553">
  <div>
    <div style="font-size:96px;font-weight:bold;letter-spacing:12px;color:#ffec27;text-shadow:8px 8px 0 #ff004d">ZWOFT</div>
    <div style="font-size:30px;line-height:1.5;margin-top:28px;color:#c2c3c7">Pixel indoor cycling.<br>
      Smart trainer + friends<br>+ bots, in the browser.</div>
    <div style="font-size:24px;margin-top:36px;color:#00e436">&#9654; Web Bluetooth &middot; PICO-8</div>
  </div>
</div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html);
fs.mkdirSync(path.join(root, 'public/og'), { recursive: true });
await page.screenshot({ path: path.join(root, 'public/og/zwoft.png') });
await browser.close();
console.log('wrote public/og/zwoft.png');
