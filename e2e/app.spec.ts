import { expect, test, type Page } from '@playwright/test';
import { press } from './keys';

const pin = (page: Page, index: number) => page.evaluate((i) => window.pico8_gpio[i] ?? 0, index);
const u16 = async (page: Page, index: number) => (await pin(page, index)) | ((await pin(page, index + 1)) << 8);

test('page carries OpenGraph metadata', async ({ page }) => {
  await page.goto('./');
  await expect(page).toHaveTitle(/Zwoft/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://zwoft.startlist.eu/og/zwoft.png');
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://zwoft.startlist.eu/');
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
  await press(page, 'z'); // skip the rider profile of the very first start
  await page.waitForTimeout(300);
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

test('autopause: the ride waits while you stand and goes on with the first watts', async ({ page }) => {
  await page.goto('./?mock=1');
  await page.getByText('Connect devices here instead').click();
  await page.getByRole('button', { name: /smart trainer/i }).click();
  await expect(page.locator('[data-state="trainer"]')).toHaveText('✔ Mock Trainer');
  await page.locator('#zw-go').click();
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(500);
  await press(page, 'z'); // skip the rider profile of the very first start
  await page.waitForTimeout(300);
  await page.locator('#canvas').screenshot({ path: 'test-results/home.png' });
  await press(page, 'x'); // RIDE -> devices
  await press(page, 'ArrowDown', 6);
  await press(page, 'x'); // CONTINUE -> route
  await press(page, 'x'); // START
  await expect.poll(() => pin(page, 21), { timeout: 20_000 }).toBe(1);
  const samples = () => page.evaluate(() => window.__zwoft!.host.recorder!.ride!.samples.length);
  await expect.poll(samples).toBeGreaterThan(2);
  await page.evaluate(() => window.__zwoft!.mockRadio!.pedal(false));
  await expect.poll(() => u16(page, 4)).toBe(0);
  // still rolling: the ride goes on
  await page.waitForTimeout(4000);
  expect(await pin(page, 21)).toBe(1);
  // the route starts downhill: hold the bike instead of rolling out for minutes
  await page.evaluate(() => { const p = window.__zwoft!.host.physics; p.stop(); p.step = () => 0; });
  await expect.poll(() => pin(page, 21), { timeout: 10_000 }).toBe(2);
  const waiting = await samples();
  await page.waitForTimeout(2500);
  expect(await samples()).toBe(waiting); // nothing is recorded meanwhile
  await page.locator('#canvas').screenshot({ path: 'test-results/autopause.png' });
  await page.evaluate(() => { const z = window.__zwoft!; Reflect.deleteProperty(z.host.physics, 'step'); z.mockRadio!.pedal(true); });
  await expect.poll(() => pin(page, 21), { timeout: 10_000 }).toBe(1);
  await expect.poll(samples).toBeGreaterThan(waiting + 1);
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
  await tap(1, 'b'); // O: skip the rider profile of the very first start
  await page.waitForTimeout(300);
  await tap(1, 'a'); // RIDE -> devices
  await tap(0, "down", 6); // CONTINUE
  await tap(1, 'a'); // -> route
  await tap(1, 'a'); // START -> ride cart
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(2);
  await expect.poll(() => pin(page, 21)).toBe(1); // riding
  await page.waitForTimeout(800);
  // virtual shifting: + on the right pod, - on the left pod
  // without a trainer (demo power) the ride starts in a flat-road gear
  const gear = await pin(page, 22);
  expect(gear).toBe(17);
  await tap(1, 'plus', 2);
  await expect.poll(() => pin(page, 22)).toBe(gear + 2);
  await tap(0, 'minus');
  await expect.poll(() => pin(page, 22)).toBe(gear + 1);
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

test('everything from the cart: rider profile, then the device page, pairs sensors', async ({ page }) => {
  await page.goto('./?mock=1');
  await page.waitForFunction(() => window.__zwoft); // the page script is up (slow runners)
  await page.keyboard.press('Enter'); // starts the cart
  await expect(page.locator('#zw-start')).toBeHidden();
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(500);
  await press(page, 'z'); // skip the rider profile of the very first start
  await page.waitForTimeout(300);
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
  await press(page, 'z'); // skip the rider profile of the very first start
  await page.waitForTimeout(300);
  await press(page, 'x'); // RIDE -> devices
  await press(page, 'ArrowDown', 6);
  await press(page, 'x'); // CONTINUE -> route
  await press(page, 'x'); // START
  await expect.poll(() => pin(page, 21), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(1000);
  // the cart asks for a picture every 30 s by default; every second for the test
  await page.evaluate(() => { window.__zwoft!.host.recorder!.snapEveryS = 1; });
  await page.waitForTimeout(4000);
  await press(page, 'Enter'); // pause (with the keys)
  await page.waitForTimeout(300);
  await page.locator('#canvas').screenshot({ path: 'test-results/pause-keys.png' });
  await press(page, 'ArrowDown', 2);
  await press(page, 'x'); // FINISH -> summary cart
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(3);
  await page.waitForTimeout(500);
  const download = page.waitForEvent('download');
  await press(page, 'ArrowDown'); // FIT, the first of FIT / STRAVA / DONE
  await press(page, 'x'); // export FIT
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^zwoft-.*\.fit$/);
  const bytes = await (await file.createReadStream()).toArray().then((c) => Buffer.concat(c));
  expect(bytes.subarray(8, 12).toString()).toBe('.FIT');
  expect(bytes.length).toBeGreaterThan(100);

  // O on the summary: the dashboard image of the ride
  const png = page.waitForEvent('download');
  await press(page, 'z');
  const image = await png;
  expect(image.suggestedFilename()).toMatch(/\.png$/);
  await image.saveAs('test-results/dashboard.png');

  // TCX from the rides list on the start page
  await page.reload();
  await page.locator('#zw-rides summary').click();
  const tcx = page.waitForEvent('download');
  await page.locator('#zw-ride-list').getByRole('button', { name: 'TCX' }).click();
  expect((await tcx).suggestedFilename()).toMatch(/\.tcx$/);

  await expect(page.locator('#zw-rides')).toBeVisible();
  await expect(page.locator('#zw-ride-list li')).toHaveCount(1);
  await expect(page.locator('#zw-ride-list li')).toContainText('PIXEL PARK LOOP');

  // a ride on Strava: its kit gives the picture and the video for the Strava app
  await page.evaluate(() => new Promise<void>((done, fail) => {
    const open = indexedDB.open('zwoft', 2);
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('rides', 'readwrite');
      const rides = tx.objectStore('rides');
      const all = rides.getAll();
      all.onsuccess = () => { for (const r of all.result) rides.put({ ...r, strava: 123 }); };
      tx.oncomplete = () => { open.result.close(); done(); };
    };
  }));
  await page.reload();
  await page.locator('#zw-rides summary').click();
  await page.locator('#zw-ride-list').getByRole('button', { name: 'Strava ✓' }).click();
  const kit = page.locator('#zw-ride-list .zw-kit');
  await expect(kit).toContainText('add photos/video');
  await expect(kit.getByRole('link', { name: 'open' })).toHaveAttribute('href', 'https://www.strava.com/activities/123');
  const kitVideo = page.waitForEvent('download');
  await kit.getByRole('button', { name: '2 VIDEO' }).click();
  expect((await kitVideo).suggestedFilename()).toMatch(/-timelapse\.mp4$/);
  await page.screenshot({ path: 'test-results/strava-kit.png' });

  // the ride page: dashboard, numbers, pictures, time-lapse
  await page.locator('#zw-ride-list').getByRole('link', { name: 'STATS' }).click();
  await expect(page.locator('#title')).toHaveText('PIXEL PARK LOOP');
  await expect.poll(() => page.locator('#dashboard').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1080);
  await expect(page.locator('#numbers')).toContainText('Normalized power');
  await expect(page.locator('.shot')).not.toHaveCount(0);
  await expect(page.locator('#timelapse-box')).toBeVisible();
  await expect.poll(() => page.locator('#timelapse').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(384);
  await page.locator('.shot img').first().click(); // pick another hero picture
  await expect(page.locator('.shot').first()).toHaveClass(/on/);
  const gif = page.waitForEvent('download');
  await page.getByRole('button', { name: /time-lapse \(GIF\)/i }).click();
  const gifFile = await gif;
  expect(gifFile.suggestedFilename()).toMatch(/-timelapse\.gif$/);
  await gifFile.saveAs('test-results/timelapse.gif');
  // the same as an MP4 video for Strava (WebCodecs H.264)
  const video = page.waitForEvent('download');
  await page.getByRole('button', { name: /video for strava/i }).click();
  const videoFile = await video;
  expect(videoFile.suggestedFilename()).toMatch(/-timelapse\.mp4$/);
  await videoFile.saveAs('test-results/timelapse.mp4');
  await page.screenshot({ path: 'test-results/ride-page.png', fullPage: true });
});

test('CRIT against bots starts from the group tab', async ({ page }) => {
  await page.goto('./?mock=1');
  await page.waitForFunction(() => window.__zwoft);
  await page.keyboard.press('Enter');
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(500);
  await press(page, 'z'); // skip the rider profile of the very first start
  await page.waitForTimeout(300);
  await press(page, 'ArrowDown', 6); // DONE on the auto-opened device page
  await press(page, 'x');
  await press(page, 'ArrowRight', 2); // GROUP tab
  await press(page, 'ArrowDown', 3); // CRIT VS BOTS
  await press(page, 'x');
  await press(page, 'ArrowDown', 6);
  await press(page, 'x'); // CONTINUE -> route (locked to the circuit)
  await press(page, 'x'); // START
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(4);
  await expect.poll(() => page.evaluate(() => window.__zwoft?.host.crit.phase)).toBe(1); // warm-up
  await expect.poll(() => page.evaluate(() => window.__zwoft?.host.crit.race?.riders.size)).toBe(8);
  // seven bots in the rider slots, none of them the solo companions
  await expect.poll(() => pin(page, 28)).toBeGreaterThanOrEqual(210);
  await page.screenshot({ path: 'test-results/crit-warmup.png' });
  // into the race, then a flat: you stand and pump (timing bar)
  await page.evaluate(() => { const c = window.__zwoft!.host.crit; c.race!.start(); });
  await expect.poll(() => page.evaluate(() => window.__zwoft?.host.crit.phase)).toBe(3);
  await page.waitForTimeout(3000);
  // lanes: right arrow moves you over; tacks on your lane flash a warning
  expect(await pin(page, 23)).toBe(2); // middle
  await press(page, 'ArrowRight');
  await expect.poll(() => pin(page, 23)).toBe(3);
  await expect.poll(() => page.evaluate(() => window.__zwoft!.host.crit.race!.riders.get(0)!.lane)).toBe(2);
  await page.evaluate(() => { const r = window.__zwoft!.host.crit.race!; const me = r.riders.get(0)!; r.hazards.push({ m: me.m + 25, lane: 2, by: 210, until: r.t + 60, gone: false }); });
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/crit-lanes.png' });
  await page.evaluate(() => { const r = window.__zwoft!.host.crit.race!; r.hazards = []; });
  // pushing: a bot alongside on the next lane, hold down half a second
  const pushing = () => page.evaluate(() => window.__zwoft!.host.crit.race!.riders.get(0)!.push?.role ?? null);
  // keep the bot beside you while the key is held (you ride on at ~10 m/s)
  const beside = () => page.evaluate(() => {
    const c = window.__zwoft!.host.crit;
    const me = c.race!.riders.get(0)!;
    const b = c.bots!.list[0]!;
    b.m = me.m + 0.5;
    b.v = 0;
    Object.assign(c.race!.riders.get(b.id)!, { m: b.m, lane: 1 });
  });
  // hold until the push starts (the cart counts 30 frames; a busy runner
  // draws fewer in a given time) and note it then: unpinned, or between
  // two slow pins, the bot drops past 3 m and the push ends
  let pushed: string | null = null;
  for (let i = 0; i < 5 && pushed === null; i++) {
    await page.keyboard.down('x');
    for (let k = 0; k < 60 && pushed === null; k++) { await beside(); await page.waitForTimeout(50); pushed = await pushing(); }
    await page.keyboard.up('x');
    await page.waitForTimeout(200);
  }
  expect(pushed).toBe('pushing');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/crit-push.png' });
  await page.evaluate(() => { const r = window.__zwoft!.host.crit.race!; r.pedaling = () => false; r.puncture(r.riders.get(0)!); });
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/crit-flat.png' });
  expect(await page.evaluate(() => window.__zwoft!.host.physics.speedMps)).toBe(0);
  const strokes = () => page.evaluate(() => window.__zwoft!.host.crit.race!.riders.get(0)!.flat?.pumpAt ?? -1);
  const before = await strokes();
  for (let i = 0; i < 6; i++) { await press(page, 'x'); await page.waitForTimeout(400); }
  expect(await strokes()).not.toBe(before); // the strokes reached the referee (good or bad)
  // everybody over the line: the result comes as a host panel
  await page.evaluate(() => { const r = window.__zwoft!.host.crit.race!; for (const x of r.riders.values()) x.finished = r.t - x.id / 1000; });
  await expect.poll(() => page.evaluate(() => window.__zwoft?.host.crit.phase)).toBe(4);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/crit-result.png' });
});

test('a CRIT race room: the server fills the field with bots', async ({ page }) => {
  await page.goto('./?mock=1');
  await page.waitForFunction(() => window.__zwoft);
  await page.keyboard.press('Enter');
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(500);
  await press(page, 'z'); // skip the rider profile of the very first start
  await page.waitForTimeout(300);
  await press(page, 'ArrowDown', 6);
  await press(page, 'x');
  await press(page, 'ArrowRight', 2); // GROUP tab
  await press(page, 'ArrowDown', 4); // NEW CRIT RACE
  await press(page, 'x');
  await press(page, 'ArrowDown', 6);
  await press(page, 'x');
  await press(page, 'x'); // START
  await expect.poll(() => pin(page, 2), { timeout: 20_000 }).toBe(4);
  await expect.poll(() => pin(page, 26)).toBe(2); // in the room
  await expect.poll(() => page.evaluate(() => window.__zwoft?.host.group?.racePhase)).toBe(1); // warm-up
  await expect.poll(() => pin(page, 27)).toBe(7); // seven bots
  expect(await page.evaluate(() => window.__zwoft?.host.crit.active)).toBe(false); // refereed by the room, not locally
  await page.screenshot({ path: 'test-results/crit-room.png' });
});
