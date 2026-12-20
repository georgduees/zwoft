#!/usr/bin/env bash
# Builds the site locally and puts it on the Uberspace asteroid at
# https://zwoft.startlist.eu/ (files in ~/html/zwoft/). All domains of the
# asteroid share ~/html; the .htaccess there sends only the host
# zwoft.startlist.eu into zwoft/, so the other sites stay as they are.
# Usage: scripts/deploy-site.sh [user@host]   (SKIP_CHECK=1 skips typecheck+tests)
set -euo pipefail
HOST="${1:-andor@kale.uberspace.de}"
WEB=/var/www/virtual/andor/html
cd "$(dirname "$0")/.."

if [ -z "${SKIP_CHECK:-}" ]; then npm run typecheck && npm test; fi
npm run build

# sync into a fresh folder, then swap, so visitors never see half a site
rsync -a --delete dist/ "$HOST:$WEB/.zwoft-next/"
ssh "$HOST" bash -s <<REMOTE
set -euo pipefail
cd $WEB
rm -rf .zwoft-old
[ -d zwoft ] && mv zwoft .zwoft-old
mv .zwoft-next zwoft
rm -rf .zwoft-old
# host rule, kept between our markers; anything else in .htaccess stays
touch .htaccess
sed -i '/# BEGIN zwoft/,/# END zwoft/d' .htaccess
cat >> .htaccess <<'HT'
# BEGIN zwoft
RewriteEngine On
RewriteCond %{HTTP_HOST} ^zwoft\.startlist\.eu$ [NC]
RewriteCond %{REQUEST_URI} !^/zwoft/
RewriteRule ^(.*)$ /zwoft/\$1 [L]
# END zwoft
HT
REMOTE
curl -sf -o /dev/null -w 'https://zwoft.startlist.eu/ -> %{http_code}\n' https://zwoft.startlist.eu/
