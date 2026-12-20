#!/usr/bin/env bash
# The checks a commit must pass before it goes live; run by the release worker
# on web.duees.de inside a fresh checkout (and fine to run by hand).
# Prints the failing step as the last line "STEP <name>" so the worker can
# report it. The live e2e specs (LIVE=1) stay off: they would race on the
# production server.
set -euo pipefail
cd "$(dirname "$0")/.."
step() { echo "STEP $1"; }
step install;   npm ci --no-audit --no-fund --prefer-offline --loglevel=error
step typecheck; npm run typecheck
step unit;      npm test
step browsers;  npx playwright install chromium >/dev/null
step e2e;       CI=1 npx playwright test --reporter=line --workers="${E2E_WORKERS:-2}"
step done
