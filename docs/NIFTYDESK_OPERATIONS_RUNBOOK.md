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

The verified template uses the Node executable `/home/venkat/.nvm/versions/node/v22.23.2/bin/node`, working directory `/home/venkat/my-sniper`, environment file `/home/venkat/.config/niftydesk/niftydesk.env`, SQLite `/home/venkat/my-sniper/data/niftydesk.sqlite`, command `npm run start` (`tsx server.ts`), port 3000, `Restart=on-failure` with a 5-second delay, SIGINT stop and a 30-second stop timeout. The source now defaults the bind host to `127.0.0.1`; `HOST=0.0.0.0` is an explicit LAN exposure choice and must not be used without a strong existing `APP_PASSWORD` and firewall policy.

The inspected active unit does not set `NODE_ENV`, so it is running the Vite middleware/HMR development path. A production-serving mode is supported by adding `Environment=NODE_ENV=production` to the service and restarting with approval. This serves the existing `dist` build and removes Vite HMR; no dependency installation is required. The unit was not changed automatically.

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

The response must be treated as a status check only. Never expose the access token or replace the secure environment file with a shell command containing credentials. If verification fails, keep monitoring blocked and do not retry rapidly against broker rate limits.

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
