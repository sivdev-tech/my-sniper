# NiftyDesk daily market monitoring

## Runtime and safety

Monitoring runs inside the existing fenced local Node worker. It does not start another worker and uses the same SQLite worker lease/epoch. Monitoring has a separate persisted `enabled` setting, default false. Its scan calls the existing Dual-Side Sniper pair analyzer and returns before the execution/position manager. It cannot create paper orders, fills, or live orders. The application remains PAPER, disarmed, with the kill switch active and live trading disabled.

The observation path accepts only completed, synchronized Upstox option and underlying candles, validated matching CE/PE strike and expiry metadata, and fresh broker quotes. Stale, missing, mismatched, non-broker, and invalid OHLCV data are rejected and recorded as monitoring quality/connection events. A successful fresh synchronized scan after a recorded outage produces a recovery event. Signal IDs and scheduled job keys are durable and deduplicated across scans/restarts.

Only `sniper_dual_side` is connected to monitoring in this release. Other registry strategies remain available to the existing app but are not asserted as monitored by this worker. No formula, signal threshold, or trading rule was changed.

## Next-session SNIPPER forecast

The shared fenced worker also checks once per 15-second worker tick for the daily next-session forecast after 20:05 IST. This job is deliberately independent of the daytime observation `monitoringSettings.enabled` switch, so a user can leave intraday monitoring off while still preparing tomorrow's SNIPPER record. It runs on weekend and holiday evenings too, allowing (for example) Sunday evening to prepare the next verified exchange session. A durable local-date job key prevents duplicate generation after repeated ticks or a restart.

The generator uses a complete Upstox cash-session candle set, the final daily index OHLC after CAS, and completed historical candles for the selected CE and PE on the same input date. The option chain supplies contract keys; its `close_price` field is a previous-session reference and is not a forecast input. It does not use Yahoo, estimated premiums, or prior saved values as a substitute. If authorization, contract metadata, or closing-session candles are unavailable, the forecast is `BLOCKED`/`PARTIAL` with the reason. Existing records that disagree with verified inputs are revised, with the previous version saved for audit.

The Automation settings include a separate “Tomorrow’s SNIPPER Telegram summary” toggle. It defaults on for this explicitly requested forecast notification and is independent of ordinary intraday Telegram monitoring. Telegram delivery is persisted through the shared notification outbox and fenced worker; messages include the target session date, verified values when available, data source, errors, and a no-orders disclaimer. Stale forecasts are suppressed once their target session begins. Opening Terminal or SNIPPER refreshes server records every 60 seconds so an already-open page can display a newly generated record without a manual reload. This remains a local-worker feature and does not run from Vercel serverless instances.

## Schedule in IST

- 08:45: read-only local/worker and Upstox profile health; credentials configured and authentication successful are reported separately.
- 09:00: regular NSE session calendar and available symbol validation.
- 09:10: persist prepared session.
- 09:15: mark observation session started.
- 09:20: perform completed-candle check.
- 09:20–15:15: observe the existing Sniper; only confirmed, fresh, synchronized broker-data events enter the alert outbox. Provisional alerts remain off.
- 15:15: confirmed entry notifications stop. Observation and outcomes continue.
- 15:30: mark observation finalized.
- 15:50: perform final observation pass and retain session candles in SQLite after CAS matching.
- 16:00: generate report.
- 16:10: enqueue and dispatch the daily Telegram summary.

The fenced worker checks jobs every 15 seconds in production. A persistent key makes one execution per scheduled slot. After a restart, due non-entry jobs are recovered in order. Old signal notifications are filtered by confirmation age (six minutes) and the entry-alert cutoff; missed entry events are not sent as fresh alerts. Weekend and regular holidays are skipped. The existing regular-session calendar is used; unverified special sessions are not started.

## Persistence and reports

Schema migration v5 adds observation candles and outcomes, v6 adds fenced outbox delivery claims, and v7 adds fenced scheduled-job claims/recovery. SQLite stores settings, sessions, jobs/runs, observations, notifications, post-signal outcome observations, and generated report payloads. CE, PE, and spot candles are deduplicated by instrument/timeframe/candle timestamp. Reports are also written atomically with restrictive permissions to:

`data/reports/monitoring/YYYY-MM-DD.json`, `.csv`, and `.html`.

The HTML/JSON report identifies the source, synchronized-bar count, missing expected bars, connection failures, confirmed/provisional/invalidated counts, CE/PE counts, confirmation delay, observed target/stop touches, and post-signal MFE/MAE when later validated bars exist. A candle touching both stop and target is marked ambiguous. Missing data is never counted as a good outcome. Hypothetical P&L, paper fills, and live trades are null for observation reports.

Reports can also be fetched from authenticated local endpoints: `GET /api/automation/report/:date?format=json|csv|html`; `POST /api/automation/report` generates the requested date or current IST date.

## Authenticated local API

- `GET /api/automation/status`
- `POST /api/automation/start`
- `POST /api/automation/stop`
- `PUT /api/automation/settings`
- `POST /api/automation/health-check`
- `POST /api/automation/observe-now`
- `POST /api/automation/report`
- `GET /api/automation/report/:date?format=json|csv|html`
- `POST /api/automation/telegram-test`

When `APP_PASSWORD` is configured, controls require the existing signed app session. For local development with no `APP_PASSWORD`, monitoring endpoints accept direct loopback requests only; non-loopback clients are rejected. Hosted/no-local-worker requests are rejected. Start/stop/settings only affect monitoring. `observe-now` explicitly returns zero orders and is still fail-closed on market data. The Vercel frontend cannot see local SQLite or a local scheduler and must show monitoring as unavailable there.

Telegram test delivery is independent of market hours, Upstox and the monitoring-enabled setting. It still requires `TELEGRAM_ENABLED=true`, a bot token and a numeric chat ID. It uses an idempotent key, creates a persistent `TELEGRAM_TEST` event/outbox row and stores its delivery attempt. Ordinary notifications remain controlled by the monitoring Telegram toggle and category preferences.

## Local start and stop

```bash
cd ~/my-sniper
npm ci
PORT=3000 npm run start
```

If `APP_PASSWORD` is configured, log in to the local application. Without it, use the local loopback browser only; monitoring controls are denied to remote clients. Open Automation → Start Monitoring only when observation is intended. Monitoring remains off after a fresh database by default. Upstox broker observations require the authorized existing login/token workflow and a token that passes the read-only profile request. Do not copy a token into frontend configuration. Stop with `Ctrl+C`; the worker releases its lease and SQLite is preserved.

The main local server must remain running for monitoring. Closing a browser tab is okay; shutting down or suspending the laptop is not. Vercel is not the monitoring worker.
