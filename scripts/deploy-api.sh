#!/usr/bin/env bash
# Deploys server/zwoft-api.mjs to the Uberspace asteroid and makes sure the
# systemd user service and the web backend exist. Only touches zwoft-api.
# Usage: scripts/deploy-api.sh [user@host]
set -euo pipefail
HOST="${1:-andor@kale.uberspace.de}"
PORT=3210
cd "$(dirname "$0")/.."

ssh "$HOST" 'mkdir -p ~/zwoft-api && chmod 700 ~/zwoft-api'
scp -q server/zwoft-api.mjs server/protocol.mjs server/rooms.mjs server/websocket.mjs server/crit.mjs server/crit-bots.mjs server/events.mjs "$HOST:zwoft-api/"
# the event schedule, the same file the site serves
scp -q public/events.json "$HOST:zwoft-api/events.json"
ssh "$HOST" bash -s <<REMOTE
set -euo pipefail
cd ~/zwoft-api
# secrets file for the Strava app, filled in by hand (never committed)
if [ ! -f strava.env ]; then
  cat > strava.env <<'ENV'
# Strava API app (https://www.strava.com/settings/api), callback domain andor.uber.space
STRAVA_CLIENT_ID=
STRAVA_CLIENT_SECRET=
ENV
  chmod 600 strava.env
fi
if ! systemctl --user cat zwoft-api.service >/dev/null 2>&1; then
  uberspace service add zwoft-api "/usr/bin/node /home/\$USER/zwoft-api/zwoft-api.mjs" \
    --env PORT=$PORT --env NODE_ENV=production --workdir /home/\$USER/zwoft-api >/dev/null
else
  systemctl --user restart zwoft-api.service
fi
if ! uberspace web backend list 2>/dev/null | grep -q '/zwoft-api'; then
  uberspace web backend add /zwoft-api PORT $PORT --remove-prefix >/dev/null
fi
sleep 1
systemctl --user is-active zwoft-api.service
curl -s http://127.0.0.1:$PORT/health; echo
REMOTE
