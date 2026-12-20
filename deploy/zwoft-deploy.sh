#!/usr/bin/env bash
# Zwoft: server-side deploy entry point on the Uberspace asteroid (after
# Startlist's deploy/remote-deploy.sh).
#
# Installed as ~/bin/zwoft-deploy and bound as SSH forced command to the key
# of the release worker on web.duees.de:
#   command="/home/andor/bin/zwoft-deploy",no-port-forwarding,... ssh-ed25519 ... zwoft-release@web
# The action arrives in $SSH_ORIGINAL_COMMAND (or as arguments by hand):
#   deploy <40-hex-sha>            fetch main from GitHub, check the commit is on
#                                  main, build, switch site + zwoft-api, verify,
#                                  switch back by itself if unhealthy
#   rollback                       switch back to the previous release
#   status                         current/previous release and health
#   report <sha> <ok|fail> <step>  mail a worker result (tests failed etc.)
#
# GitHub only holds the code: the repository is public and fetched over HTTPS.
set -euo pipefail
umask 022

DEPLOY_ROOT="${DEPLOY_ROOT:-$HOME/deploy/zwoft}"
REPO_URL="${REPO_URL:-https://github.com/georgduees/zwoft.git}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-main}"
WEB_ROOT="${WEB_ROOT:-/var/www/virtual/$USER/html}"
SITE_DIR="$WEB_ROOT/zwoft"
SITE_HOST="${SITE_HOST:-zwoft.startlist.eu}"
SERVICE_NAME="${SERVICE_NAME:-zwoft-api.service}"
API_HEALTH_URL="${API_HEALTH_URL:-http://127.0.0.1:3210/health}"
SITE_URL="${SITE_URL:-https://$SITE_HOST/}"
NOTIFY_TO="${NOTIFY_TO:-}"   # mail address for results, set in ~/deploy/zwoft/notify.env
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-15}"
HEALTH_INTERVAL="${HEALTH_INTERVAL:-2}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export PATH="$PATH:$HOME/bin:/usr/local/bin"

REPO="$DEPLOY_ROOT/repo.git"
RELEASES="$DEPLOY_ROOT/releases"
CURRENT="$DEPLOY_ROOT/current"
PREVIOUS="$DEPLOY_ROOT/previous"
LOG_FILE="$DEPLOY_ROOT/deploy.log"
LOCK_FILE="$DEPLOY_ROOT/deploy.lock"
AUTO_RELEASE_RE='^[0-9a-f]{12}-[0-9]{8}T[0-9]{6}Z$'
# shellcheck disable=SC1091
[[ -f "$DEPLOY_ROOT/notify.env" ]] && . "$DEPLOY_ROOT/notify.env"

log() { printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*" >&2; notify "zwoft deploy failed" "$*"; exit 1; }
usage() { printf 'Usage: deploy <40-hex-sha> | rollback | status | report <sha> <ok|fail> <step>\n' >&2; exit 2; }

notify() {
  # notify <subject> <body>: mail with the end of the log, if an address is set
  [[ -n "$NOTIFY_TO" ]] || return 0
  { printf 'Subject: %s\nTo: %s\nContent-Type: text/plain; charset=utf-8\n\n%s\n\n--- deploy.log ---\n' "$1" "$NOTIFY_TO" "$2"
    tail -n 40 "$LOG_FILE" 2>/dev/null || true
  } | sendmail -t || true
}

acquire_lock() {
  exec 9>"$LOCK_FILE"
  flock -w 600 9 || die "another deploy is still running ($LOCK_FILE)"
}
start_log() { exec > >(tee -a "$LOG_FILE") 2>&1; }
link_target() { if [[ -L "$1" ]]; then readlink -f -- "$1"; fi; }
atomic_link() { local tmp="$2.tmp.$$"; ln -sfn -- "$1" "$tmp"; mv -Tf -- "$tmp" "$2"; }
release_commit() { [[ -f "$1/.deploy-commit" ]] && head -n1 "$1/.deploy-commit" || true; }
site_version() { sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$1/package.json" | head -n1; }
api_version() { sed -n "s/^export const VERSION = '\([^']*\)'.*/\1/p" "$1/server/zwoft-api.mjs" | head -n1; }

check() {
  # check <url> <must-contain> <attempts>
  local i body
  for ((i = 1; i <= $3; i++)); do
    if body="$(curl -fsS --max-time 5 "$1" 2>/dev/null)" && [[ "$body" == *"$2"* ]]; then
      log "ok: $1 has $2"
      return 0
    fi
    ((i < $3)) && sleep "$HEALTH_INTERVAL"
  done
  log "check failed: $1 should have $2 (last answer: ${body:0:200})"
  return 1
}

verify_release() {
  local rel="$1" commit
  commit="$(release_commit "$rel")"
  check "$API_HEALTH_URL" "\"version\":\"$(api_version "$rel")\"" "$HEALTH_ATTEMPTS" || return 1
  check "${SITE_URL}release.txt" "$commit" "$HEALTH_ATTEMPTS" || return 1
  check "$SITE_URL" "zwoft $(site_version "$rel")" 3 || return 1
}

publish_site() {
  # publish_site <release-dir>: copy its dist next to the live site, then swap,
  # so visitors never see half a site. Apache cannot read ~ (0700), so a
  # symlink into the release would not do.
  local rel="$1"
  rm -rf "$WEB_ROOT/.zwoft-next" "$WEB_ROOT/.zwoft-old"
  cp -a "$rel/dist" "$WEB_ROOT/.zwoft-next"
  if [[ -d "$SITE_DIR" ]]; then mv "$SITE_DIR" "$WEB_ROOT/.zwoft-old"; fi
  mv "$WEB_ROOT/.zwoft-next" "$SITE_DIR"
  rm -rf "$WEB_ROOT/.zwoft-old"
  ensure_htaccess
}

ensure_htaccess() {
  # all domains of the asteroid share html/; only this host goes into zwoft/
  local ht="$WEB_ROOT/.htaccess" tmp host_re
  host_re="${SITE_HOST//./\\.}"
  touch "$ht"
  tmp="$(mktemp)"
  sed '/# BEGIN zwoft/,/# END zwoft/d' "$ht" >"$tmp"
  cat >>"$tmp" <<HT
# BEGIN zwoft
RewriteEngine On
RewriteCond %{HTTP_HOST} ^${host_re}\$ [NC]
RewriteCond %{REQUEST_URI} !^/zwoft/
RewriteRule ^(.*)\$ /zwoft/\$1 [L]
# END zwoft
HT
  cat "$tmp" >"$ht"
  rm -f "$tmp"
}

activate() {
  # activate <new> <old>: point current at new, publish, restart, verify;
  # on failure everything goes back to old.
  local new="$1" old="$2" old_previous
  old_previous="$(link_target "$PREVIOUS")"
  [[ -n "$old" ]] && atomic_link "$old" "$PREVIOUS"
  atomic_link "$new" "$CURRENT"
  log "current -> $new (before: ${old:-none})"
  if publish_site "$new" && systemctl --user restart "$SERVICE_NAME" && verify_release "$new"; then
    return 0
  fi
  [[ -n "$old" ]] || { log "no earlier release to go back to"; return 1; }
  log "new release unhealthy, switching back to $old"
  atomic_link "$old" "$CURRENT"
  [[ -n "$old_previous" ]] && atomic_link "$old_previous" "$PREVIOUS"
  if publish_site "$old" && systemctl --user restart "$SERVICE_NAME" && verify_release "$old"; then
    log "back on $old"
  else
    log "WARNING: the previous release is unhealthy too, check by hand"
  fi
  return 1
}

prune_releases() {
  # keep only current and previous among the automatic releases
  local keep_c keep_p d
  keep_c="$(link_target "$CURRENT")"; keep_p="$(link_target "$PREVIOUS")"
  for d in "$RELEASES"/*; do
    [[ -d "$d" ]] || continue
    [[ "$(basename "$d")" =~ $AUTO_RELEASE_RE ]] || continue
    [[ "$d" == "$keep_c" || "$d" == "$keep_p" ]] && continue
    rm -rf -- "$d"
    log "removed old release $(basename "$d")"
  done
}

cmd_deploy() {
  local sha="${1:-}" rel old
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || usage
  mkdir -p "$RELEASES"
  acquire_lock
  start_log
  log "=== deploy $sha"
  [[ -d "$REPO" ]] || git init -q --bare "$REPO"
  git --git-dir "$REPO" fetch -q --prune "$REPO_URL" "+refs/heads/$DEPLOY_BRANCH:refs/heads/$DEPLOY_BRANCH" \
    || die "fetch from $REPO_URL failed"
  git --git-dir "$REPO" merge-base --is-ancestor "$sha" "refs/heads/$DEPLOY_BRANCH" 2>/dev/null \
    || die "$sha is not on $DEPLOY_BRANCH"
  old="$(link_target "$CURRENT")"
  if [[ -n "$old" && "$(release_commit "$old")" == "$sha" ]]; then
    log "$sha is already live"
    return 0
  fi
  rel="$RELEASES/${sha:0:12}-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$rel"
  trap 'if [[ -n "${rel:-}" && "$(link_target "$CURRENT")" != "$rel" && "$(link_target "$PREVIOUS")" != "$rel" ]]; then rm -rf -- "$rel"; fi' EXIT
  git --git-dir "$REPO" archive "$sha" | tar -x -C "$rel"
  printf '%s\n' "$sha" >"$rel/.deploy-commit"
  log "build $(site_version "$rel") / zwoft-api $(api_version "$rel")"
  (cd "$rel" && npm ci --no-audit --no-fund --loglevel=error && npx vite build --logLevel warn) || die "build failed"
  printf '%s\n' "$sha" >"$rel/dist/release.txt"
  # the server reads the event schedule next to its modules
  cp "$rel/public/events.json" "$rel/server/events.json"
  rm -rf "$rel/node_modules"
  if activate "$rel" "$old"; then
    trap - EXIT
    prune_releases
    log "=== live: $sha"
    notify "zwoft $(site_version "$rel") live" "Commit $sha is live on $SITE_URL"
  else
    die "deploy of $sha failed health checks; switched back"
  fi
}

cmd_rollback() {
  local cur prev
  acquire_lock
  start_log
  cur="$(link_target "$CURRENT")"; prev="$(link_target "$PREVIOUS")"
  [[ -n "$prev" && -d "$prev" ]] || die "no previous release"
  log "=== rollback to $prev"
  activate "$prev" "$cur" || die "rollback failed"
  log "=== rollback done"
}

cmd_status() {
  local c p
  c="$(link_target "$CURRENT")"; p="$(link_target "$PREVIOUS")"
  printf 'current:  %s (%s)\nprevious: %s (%s)\n' "${c:-none}" "$(release_commit "${c:-/x}")" "${p:-none}" "$(release_commit "${p:-/x}")"
  printf 'api:      %s\n' "$(curl -fsS --max-time 5 "$API_HEALTH_URL" 2>/dev/null || echo unreachable)"
  printf 'site:     %s\n' "$(curl -fsS --max-time 5 "${SITE_URL}release.txt" 2>/dev/null || echo unreachable)"
}

cmd_report() {
  local sha="${1:-}" result="${2:-}" step="${3:-}"
  [[ "$sha" =~ ^[0-9a-f]{40}$ && "$result" =~ ^(ok|fail)$ && "$step" =~ ^[a-z0-9-]{1,32}$ ]] || usage
  mkdir -p "$DEPLOY_ROOT"
  log "worker: $sha $result at $step" >>"$LOG_FILE"
  [[ "$result" == fail ]] && notify "zwoft release worker: $step failed" "Commit $sha did not pass '$step' on web.duees.de; nothing was deployed. Log there: journalctl -u zwoft-release"
  return 0
}

mkdir -p "$DEPLOY_ROOT"
if [[ -n "${SSH_ORIGINAL_COMMAND:-}" ]]; then
  set -f   # no globbing of what the client sent
  # shellcheck disable=SC2206
  args=($SSH_ORIGINAL_COMMAND)
  set +f
else
  args=("$@")
fi
case "${args[0]:-}" in
  deploy) cmd_deploy "${args[1]:-}" ;;
  rollback) cmd_rollback ;;
  status) cmd_status ;;
  report) cmd_report "${args[1]:-}" "${args[2]:-}" "${args[3]:-}" ;;
  *) usage ;;
esac
