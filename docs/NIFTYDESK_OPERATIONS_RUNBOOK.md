# NIFTYDESK Operations Runbook

## Non-negotiable safety

Keep PAPER, `armed=false`, `killSwitch=true`, `acceptAllSignals=false` and `liveTradingEnabled=false` until a separate, approved trading-readiness process changes them. Never print the Upstox token, send a Telegram test casually, submit a live order, or run a second worker on port 3000.

## Read-only health check

```bash
cd /home/venkat/my-sniper
curl -fsS http://localhost:3000/api/health
curl -fsS http://localhost:3000/api/automation/status
curl -fsS 'http://localhost:3000/api/automation/data-health?date=2026-12-31'
curl -fsS http://localhost:3000/api/upstox/status
```

Confirm one worker, a current heartbeat, `fenced=true`, authenticated broker status, the exact monitored mapping and the required safety flags. A health response does not prove that the worker loaded the latest source.

The environment file and SQLite database files must remain owner-only (`0600`).
If a maintenance tool recreates `data/niftydesk.sqlite-wal` or
`data/niftydesk.sqlite-shm` with broader permissions, correct only those
explicit files and re-check the service; do not copy or replace the database.

## Install or reload the user service

Do not run these automatically. The current acceptance intentionally did not restart the service.

```bash
systemctl --user daemon-reload
systemctl --user enable --now niftydesk.service
systemctl --user status niftydesk.service --no-pager
curl -fsS http://localhost:3000/api/health
curl -fsS http://localhost:3000/api/research/fundflow/sessions
curl -fsS http://localhost:3000/api/automation/status
```

If the user bus is unavailable, run the same commands from a logged-in desktop session with the user systemd environment available. Do not install a system service and do not start a second `npm run start` process.

## Verify the actual service contract

The verified template uses the Node executable `/home/venkat/.nvm/versions/node/v22.23.2/bin/node`, working directory `/home/venkat/my-sniper`, environment file `/home/venkat/.config/niftydesk/niftydesk.env`, SQLite `/home/venkat/my-sniper/data/niftydesk.sqlite`, command `npm run start` (`tsx server.ts`), port 3000, `Restart=on-failure` with a 5-second delay, SIGINT stop and a 30-second stop timeout. The active drop-in now sets `NODE_ENV=production` and `HOST=127.0.0.1`; the listener is loopback-only. Do not use `HOST=0.0.0.0` without a strong existing `APP_PASSWORD` and firewall policy.

The active production unit serves the existing `dist` build and has no Vite HMR client. The current verified PIDs are npm `162548` and Node listener `162572`, with one listener on `127.0.0.1:3000`. Do not restart again without approval.

OAuth token persistence follows the service's environment source: set
`NIFTYDESK_ENV_FILE` when a custom file is used; otherwise an existing
`~/.config/niftydesk/niftydesk.env` is selected before the repository `.env`.
The callback writes atomically with mode `0600`, never displays the token and
updates the in-memory process only after token exchange. If the service file
contains a blank `UPSTOX_ACCESS_TOKEN`, reconnect through OAuth and verify
read-only status, then restart once with approval so systemd loads the newly
persisted value. Never copy a token into a shell command or reuse an expired
token.

Inspect without changing state:

```bash
systemctl --user cat niftydesk.service
systemctl --user show niftydesk.service -p MainPID -p ExecStart -p WorkingDirectory -p EnvironmentFile -p Restart -p RestartUSec -p KillSignal -p TimeoutStopUSec
ss -ltnp | rg ':3000'
```

## Broker verification

Use the Automation page's read-only verification or:

```bash
curl -fsS 'http://localhost:3000/api/upstox/verify?force=1'
```

The response must be treated as a status check only. Never expose the access token or replace the secure environment file with a shell command containing credentials. If application authentication is configured, log in through the local UI before calling protected status, research or Automation endpoints. If verification fails, keep monitoring blocked and do not retry rapidly against broker rate limits.

At the final 1 January 2027 verification, `APP_PASSWORD` was empty in the
service environment, so protected research and Automation endpoints correctly
returned HTTP 401. Configure the user's existing password before claiming an
authenticated API or browser acceptance.

## Data recovery

Use Automation → Data Health → Recover Missing Data. The endpoint is authenticated, lease/fencing/retry/rate-limit protected, idempotent and must not create orders, fills or fresh historical Telegram alerts. Verify before/after counts and the final state. Do not run a second recovery process manually.

## SQLite checkpoint

Use a new, explicit checkpoint path and verify it before any approved maintenance:

```bash
mkdir -p data/checkpoints/manual-YYYYMMDD-HHMMSS
sqlite3 data/niftydesk.sqlite "VACUUM INTO 'data/checkpoints/manual-YYYYMMDD-HHMMSS/niftydesk.sqlite';"
sqlite3 data/checkpoints/manual-YYYYMMDD-HHMMSS/niftydesk.sqlite 'PRAGMA integrity_check;'
```

Never delete or overwrite the production database, WAL, market data or trading history as part of troubleshooting. Any restore requires a separately approved outage and a verified backup.

## Common issues

- **Research API returns 404:** the active worker is older than the source. Stop and obtain reload approval; do not fake a result in the UI.
- **Research API returns 200 but broker is not verified:** the route is current, but the service has no active `UPSTOX_ACCESS_TOKEN`. Complete the local Connect Upstox flow, then run the read-only verify endpoint; do not paste tokens into chat or the browser.
- **`Awaiting tick` / stale mark:** the shared broker feed or REST fallback has no fresh quote. P&L must remain unavailable or explicitly stale; never use an old mark for Instant execution.
- **Automation shows old connection failures:** these are persisted historical events. Check the current broker status and heartbeat separately.
- **No forward signals:** confirm regular session calendar, exact CE/PE mapping, synchronized completed candles, saved preparation, fresh quote and the active safety gates. A rejected candidate is preferable to a fabricated signal.
- **Telegram disabled:** leave it disabled unless credentials and an explicit notification policy are configured. No historical replay should send fresh alerts.
- **Browser-only data missing:** paper option-chain buys are browser-local by design; use the same browser profile and confirm the backend quote cache for fresh marks.

## Enabling observation-only monitoring

Observation is deliberately separate from execution. After Upstox read-only verification succeeds, obtain explicit approval and use either the Automation checkbox **Observation only** or:

```bash
curl -fsS -X POST http://localhost:3000/api/automation/start \
  -H 'Content-Type: application/json' \
  -d '{}'
curl -fsS http://localhost:3000/api/automation/status
```

The expected state is `enabled=true`, a valid `nextScheduledTask` when the exchange calendar has a due session, `armed=false`, `killSwitch=true`, `liveTradingEnabled=false`, and no execution records created by monitoring. Do not use this command until the explicit approval is given.

## Operating limitations

The local service is not an unattended cloud worker. Laptop sleep, logout, power loss, network loss, broker token expiry and Upstox throttling interrupt observation. Vercel is not a substitute for this SQLite-backed worker: the inspected deployment reports no durable storage/background execution and lacks the research route.

## Current operational state — 1 January 2027

The approved configuration is now active. systemd loads
`/home/venkat/.config/niftydesk/niftydesk.env` with owner-only mode `0600` and
starts the production server from `/home/venkat/my-sniper` using Node
`v22.23.2`, `NODE_ENV=production`, `HOST=127.0.0.1`, and `npm run start`.
There is exactly one listener on `127.0.0.1:3000`; do not start another local
server or restart this unit without approval.

APP_PASSWORD was entered through a hidden prompt. It must never be printed,
placed in chat, committed, or copied into a shell command. Upstox OAuth has
been reconnected and read-only verification reports `AUTHENTICATED`; token
presence is verified in the service-loaded environment file without exposing
the token.

Observation only is ON. The worker heartbeat is current and the next scheduled
job is `health` at `2027-01-01 08:45 IST`. Observation collects market data,
persists synchronized candles, evaluates registered strategies, tracks
opportunities, performs recovery and produces research reports. It cannot arm
execution or create orders, fills or positions. PAPER, `armed=false`,
`killSwitch=true`, `acceptAllSignals=false`, `liveTradingEnabled=false`,
automatic paper execution and Telegram remain disabled.

The authenticated data-health check is 31 Dec 2026: 75 expected, 75 collected
for spot/CE/PE, 75 synchronized and 100% complete. Exact monitored contracts
are NIFTY 25100 CE/PE, expiry 5 Jan 2027, lot size 65, tick size 5, with keys
`NSE_FO|43995` and `NSE_FO|43999`. Existing order/fill/position counts remain
unchanged at 4/4/2. The only remaining blocker is that no actual 1 January
market-hours session has completed; do not claim live-session readiness or
trading results before observing one.
