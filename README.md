# Zwoft

A PICO-8 indoor-trainer cycling game for the browser: connect your smart
trainer and heart-rate sensor via Web Bluetooth, then ride solo, on group
rides, or in arcade crit races with power-ups — together with friends and
bots.

Status: early development (0.39.0): solo rides with companions, group
rides (AUSFAHRT), crit races against bots and people on a pseudo-3D road
(ARCADE or REAL look, tilting horizon, climbs called out 200 m ahead) with
light moods, power-ups, lanes, flats with a pump game and thrown tubes,
ENERGY with bottles and bars, QUICK RACE, three cups of four ~5-minute
tracks with mixed points (place, help, effort) against bots and in rooms,
a ramp test for FTP, a calculated effort (RPE) from heart rate and power,
scheduled events, watching rooms and races live (watch.html), FIT/TCX
export, ride pictures and Strava upload per rider. 1.0 (real hardware) is
next: tested with the built-in mock only, not yet with real hardware; see
[docs/hardware-test.md](docs/hardware-test.md). See [PLAN.md](PLAN.md) for
architecture and milestones and [CHANGELOG.md](CHANGELOG.md) for released
versions.

## How it works

How to play: [docs/play.md](docs/play.md). Press Start and everything happens inside the PICO-8 cart, including
pairing your trainer, heart-rate strap and Zwift Click (DEVICES page). The cart and the browser talk through PICO-8's 128 GPIO
pins: live sensor values flow into the cart, grade and ERG targets flow
back to the trainer, and a small mailbox carries commands such as "connect
heart rate" ([protocol](docs/gpio.md)).
In Chrome or Edge you can install Zwoft as an app (address bar → install);
after the first visit it also works offline.

- **Browsers:** Web Bluetooth needs Chrome or Edge (desktop or Android) and
  HTTPS or `localhost`. Without it you can still ride with demo data.
- **Devices:** FTMS smart trainers, BLE power meters, cadence sensors,
  heart-rate straps and Zwift Click controllers (both pods of the v2 set
  steer the cart). Only tested with the built-in mock so far.

## Development

Requirements: Node.js 22+. Re-exporting the carts also needs
[PICO-8](https://www.lexaloffle.com/pico-8.php) on `PATH`.

```sh
npm install
npm run dev            # http://localhost:5173/  (add ?mock=1 for fake devices)
                       # http://localhost:5173/debug.html  hardware debug page
npm run check          # typecheck + unit tests + production build
npm run test:e2e       # Playwright browser tests (mock devices)
```

After changing anything in `cart/`:

```sh
npm run carts          # PICO-8 export -> public/cart/zwoft.js + index.html
```

The exported files are committed because CI cannot run PICO-8. Other
generators: `npm run label` (cart label + `public/label.png`) and
`npm run og` (OpenGraph image `public/og/zwoft.png`).

### Layout

```text
cart/        PICO-8 sources: zwoft.p8 (menu), zwoft-ride.p8, zwoft-sum.p8,
             ui/ (UI framework), zwoft/ (game), lib/bridge.lua (GPIO)
src/         TypeScript host: ble/, bridge/, host/, physics/, start/
public/      static files: exported cart, label, OpenGraph image
scripts/     cart export, label and OG image generators
tests/ e2e/  Vitest unit tests, Playwright browser tests
docs/        play.md (how to play), crit.md (race rules), gpio.md (cart
             protocol), physics.md, server.md, events.md, deploy.md,
             hardware-test.md (checklist before 1.0)
```

## Workflow

- Versioning: [Semantic Versioning](https://semver.org/) (`0.x` until the
  first stable release).
- Branching: git-flow — `main` holds released versions only (tagged
  `vX.Y.Z`, deployed by itself to https://zwoft.startlist.eu/, see `docs/deploy.md`), `develop` is the integration branch,
  work happens on `feature/<name>`, releases on `release/X.Y.Z`, urgent
  fixes on `hotfix/X.Y.Z`.

## License

[MIT](LICENSE). PICO-8 is a product of Lexaloffle Games; the exported
player in `public/cart/` is distributed as permitted for PICO-8 web exports.
