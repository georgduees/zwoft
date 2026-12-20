#!/usr/bin/env bash
# One-time (and repeatable) setup of the Zwoft deploy on the Uberspace
# asteroid, run from a laptop with shell access to it:
#   deploy/install-server.sh [worker-public-key-file] [user@host]
# - installs deploy/zwoft-deploy.sh as ~/bin/zwoft-deploy
# - creates ~/deploy/zwoft (releases, current, previous, log, notify.env)
# - points the zwoft-api service at ~/deploy/zwoft/current/server
#   (its state stays in ~/zwoft-api: strava.env, results.json)
# - binds the release worker's key to the forced command (only zwoft-deploy)
# Only touches zwoft-* things; startlist lives on the same asteroid.
set -euo pipefail
KEY_FILE="${1:-}"
HOST="${2:-andor@kale.uberspace.de}"
cd "$(dirname "$0")/.."

scp -q deploy/zwoft-deploy.sh "$HOST:bin/zwoft-deploy.new"
KEY_LINE=""
if [[ -n "$KEY_FILE" ]]; then
  KEY_LINE="command=\"/home/\$USER/bin/zwoft-deploy\",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty $(cat "$KEY_FILE")"
fi

ssh "$HOST" KEY_LINE="$(printf %q "$KEY_LINE")" bash -s <<'REMOTE'
set -euo pipefail
chmod 755 ~/bin/zwoft-deploy.new && mv ~/bin/zwoft-deploy.new ~/bin/zwoft-deploy
mkdir -p ~/deploy/zwoft/releases
if [ ! -f ~/deploy/zwoft/notify.env ]; then
  printf '# mail for deploy results (empty: no mail)\nNOTIFY_TO=\n' > ~/deploy/zwoft/notify.env
fi

unit=~/.config/systemd/user/zwoft-api.service
if ! grep -q "preserve-symlinks-main /home/$USER/deploy/zwoft/current/server/zwoft-api.mjs" "$unit"; then
  cp "$unit" "$unit.bak-$(date +%Y%m%d)"
  sed -i "s#^ExecStart=.*#ExecStart=/usr/bin/node --preserve-symlinks-main /home/$USER/deploy/zwoft/current/server/zwoft-api.mjs#" "$unit"
  echo "zwoft-api unit now starts from deploy/zwoft/current (restart happens with the first deploy)"
  systemctl --user daemon-reload
fi

if [ -n "$KEY_LINE" ]; then
  KEY_LINE="${KEY_LINE//\$USER/$USER}"
  key="$(awk '{print $2}' <<<"${KEY_LINE##*no-pty }")"
  if grep -qF "$key" ~/.ssh/authorized_keys; then
    echo "worker key already present"
  else
    cp ~/.ssh/authorized_keys ~/.ssh/authorized_keys.bak-zwoft
    printf '%s\n' "$KEY_LINE" >> ~/.ssh/authorized_keys
    echo "worker key added (forced command zwoft-deploy)"
  fi
fi
~/bin/zwoft-deploy status || true
REMOTE
