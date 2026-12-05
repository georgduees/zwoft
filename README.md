# Zwoft

A PICO-8 indoor-trainer cycling game for the browser: connect your smart
trainer and heart-rate sensor via Web Bluetooth, then ride solo, on group
rides, or in arcade crit races with power-ups — together with friends and
bots.

Status: planning. See [PLAN.md](PLAN.md) for architecture and milestones and
[CHANGELOG.md](CHANGELOG.md) for released versions.

## Development workflow

- Versioning: [Semantic Versioning](https://semver.org/) (`0.x` until the
  first stable release).
- Branching: git-flow — `main` holds released versions only (tagged
  `vX.Y.Z`), `develop` is the integration branch, work happens on
  `feature/<name>` branches, releases on `release/X.Y.Z`, urgent fixes on
  `hotfix/X.Y.Z`.
