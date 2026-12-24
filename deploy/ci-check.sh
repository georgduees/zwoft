#!/usr/bin/env bash
# The checks a commit must pass before it goes live; run by the release worker
# on web.duees.de inside a fresh checkout (and fine to run by hand).
# Prints the failing step as the last line "STEP <name>" so the worker can
# report it. The live e2e specs (LIVE=1) stay off: they would race on the
# production server.
#
# A git tree that passed once is remembered in GREEN_DIR (key: tree hash and Node
# version; the tree includes these checks): the merge of a tested release
# branch into main has the same files, so it does not run everything again.
# Only a clean checkout counts. FORCE_CHECK=1 runs the checks anyway.
set -euo pipefail
cd "$(dirname "$0")/.."
step() { echo "STEP $1"; }

GREEN_DIR="${GREEN_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/zwoft-green}"
# prints the key of a clean checkout, nothing if files differ from the commit
green_key() {
  [[ -z "$(git status --porcelain 2>/dev/null || echo unknown)" ]] || return 0
  echo "$(git rev-parse 'HEAD^{tree}')-node$(node -p process.versions.node)"
}
key="$(green_key)"
if [[ -n "$key" && -f "$GREEN_DIR/$key" && "${FORCE_CHECK:-}" != 1 ]]; then
  echo "same files passed before: $(cat "$GREEN_DIR/$key")"
  step done
  exit 0
fi

step install;   npm ci --no-audit --no-fund --prefer-offline --loglevel=error
step typecheck; npm run typecheck
step unit;      npm test
step browsers;  npx playwright install chromium >/dev/null
step e2e;       CI=1 npx playwright test --reporter=line --workers="${E2E_WORKERS:-2}"

# remember it only if the files are still the ones that were tested
if [[ -n "$key" && "$(green_key)" == "$key" ]]; then
  mkdir -p "$GREEN_DIR"
  echo "$(git rev-parse HEAD) $(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$GREEN_DIR/$key"
  find "$GREEN_DIR" -type f -mtime +30 -delete
fi
step done
