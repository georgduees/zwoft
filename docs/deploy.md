# Deploy

GitHub only holds the code. There are no GitHub Actions and no GitHub Pages:
a push to `main` (git-flow: releases and hotfixes only) goes live by itself
through a release worker on the OCI host and a deploy command on Uberspace,
after Startlist's deploy (Startlist repo, `deploy/README.md`).

```text
git push main ──► GitHub (code only)
                      ▲ git ls-remote / fetch (HTTPS, public repo)
web.duees.de (OCI)    │                         kale.uberspace.de
zwoft-release.timer ──┘ every 1 min             ~/bin/zwoft-deploy (forced command)
  new sha on main?                              ├ fetch main, sha must be on main
  fresh checkout                                ├ git archive → releases/<sha12>-<time>
  deploy/ci-check.sh                            ├ npm ci + vite build, dist/release.txt
  (typecheck, unit, e2e)                        ├ current → new, previous → old
  green: ssh "deploy <sha>"  ─────────────────► ├ site: copy dist to ~/html/zwoft (swap)
  red:   ssh "report <sha> fail <step>" ──────► ├ restart zwoft-api (runs from current/server)
                                                ├ checks: /health version, release.txt = sha,
                                                │  page shows the site version
                                                └ unhealthy: back to the old release by itself
```

- **Site:** https://zwoft.startlist.eu/. All domains of the asteroid share
  `~/html`; a block between `# BEGIN zwoft` and `# END zwoft` in
  `~/html/.htaccess` sends only this host into `~/html/zwoft/`. The DNS
  wildcard `*.startlist.eu` at INWX already points to the asteroid.
- **zwoft-api:** the systemd user service starts (with `--preserve-symlinks-main`,
  else the module's main check fails through the symlink and it exits at once)
  `~/deploy/zwoft/current/server/zwoft-api.mjs`; its state stays in
  `~/zwoft-api/` (`strava.env`, `results.json`). The event schedule
  `public/events.json` is copied next to the server modules.
- **Releases:** `~/deploy/zwoft/releases/`, only `current` and `previous`
  are kept. Log: `~/deploy/zwoft/deploy.log`. Mail with each result goes to
  `NOTIFY_TO` in `~/deploy/zwoft/notify.env` (empty: none).
- **Worker:** Ansible role `zwoft_release` in `~/Projects/myserver`
  (`cd ansible && ansible-playbook oci-web.yml --tags zwoft`), user
  `zwoft-release` without sudo, log `journalctl -u zwoft-release`. A commit
  that fails is not tried again; push a fix. The live e2e specs (`LIVE=1`)
  do not run there.
- **Tested once is enough:** `deploy/ci-check.sh` remembers each git tree that
  passed (`~/.cache/zwoft-green`, 30 days). A commit with exactly the same
  files (a release branch merged into `main`) skips the checks.
  `FORCE_CHECK=1` runs them anyway.
- **Push the release branch first:** the worker also checks new commits on
  `release/*` and `hotfix/*` (only checks, never deploys; `main` goes first).
  Once it logs `precheck of release/X.Y.Z: ok`, merge into `main` and push:
  with the same files it goes live right after the worker sees it. A failed
  precheck is reported like a failed release.

## By hand

    ssh andor@kale.uberspace.de ~/bin/zwoft-deploy status
    ssh andor@kale.uberspace.de ~/bin/zwoft-deploy rollback
    ssh andor@kale.uberspace.de ~/bin/zwoft-deploy deploy <40-hex-sha-on-main>
    ssh ubuntu@web.duees.de sudo systemctl start zwoft-release   # check now
    deploy/ci-check.sh                                            # the worker's checks, locally

## Setup (once, repeatable)

1. Worker: `ansible-playbook oci-web.yml --tags zwoft` (myserver). It creates
   the key pair on the host and puts the public key into
   `myserver/files/zwoft/zwoft-release.pub`.
2. Uberspace: `deploy/install-server.sh ~/Projects/myserver/files/zwoft/zwoft-release.pub`
   installs `~/bin/zwoft-deploy`, points the service at `current` and binds
   the key to the forced command (only `deploy <sha>`, `rollback`, `status`,
   `report …`).
3. The first push to `main` after that deploys.

Strava app and secrets: see [server.md](server.md).
