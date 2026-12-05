# zwoft-api (Uberspace)

A small stateless Node service (`server/zwoft-api.mjs`, no dependencies)
at **https://andor.uber.space/zwoft-api**. It keeps no tokens and no rides:
it exchanges Strava's sign-in code for tokens, refreshes them and forwards
FIT uploads, because the Strava client secret must not be in the browser.
The tokens stay in the rider's browser (localStorage). Later it will also
carry the room signaling for AUSFAHRT.

| Route | Purpose |
|---|---|
| `GET /health` | `{ok, version, strava}`; the game hides the Strava button while `strava` is false |
| `GET /strava/login?return=URL` | redirect to Strava's consent page (scope `activity:write`) |
| `GET /strava/callback` | code → tokens, back to `URL#strava=<base64url json>` |
| `POST /strava/refresh` | `{refresh_token}` → fresh tokens |
| `POST /strava/upload?name=&id=` | FIT body, `Authorization: Bearer` → Strava upload (trainer ride) |
| `GET /strava/upload/:id` | upload status |

Return URLs and CORS are limited to `https://www.duees.de` and the local
dev/preview ports (`ALLOWED_ORIGINS`).

## Deploy

    scripts/deploy-api.sh            # andor@kale.uberspace.de by default

Copies the file to `~/zwoft-api/`, creates the systemd user service
`zwoft-api` (port 3210) and the web backend `/zwoft-api` (prefix removed)
on the first run, restarts the service afterwards. It touches nothing else
on the asteroid.

## Connect the Strava app (once)

1. Create an API application at https://www.strava.com/settings/api with
   **Authorization Callback Domain** `andor.uber.space`.
2. Put its credentials on the server – not into the repository or a chat:

       ssh andor@kale.uberspace.de
       nano ~/zwoft-api/strava.env      # STRAVA_CLIENT_ID=… STRAVA_CLIENT_SECRET=…
       systemctl --user restart zwoft-api

3. `https://andor.uber.space/zwoft-api/health` then reports `"strava":true`
   and "Your rides" shows a Strava button per ride.

Logs: `journalctl --user -u zwoft-api -f`.
