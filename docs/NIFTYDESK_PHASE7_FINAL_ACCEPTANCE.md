# NIFTYDESK Phase 7 — Final System Acceptance

Date: 1 January 2027 (Asia/Kolkata)

## Decision

The repository source is in a safe, testable state, but this is **not a blanket unattended-production approval**. The user-approved service restart has now loaded the Phase 6/7 source and the research API is live. Observation remains disabled, and Upstox authentication did not persist across the restart because the access token is absent from the service environment.

## Safety state

The inspected local state is PAPER, `armed=false`, `killSwitch=true`, `acceptAllSignals=false`, and `liveTradingEnabled=false`. No real order, fill, Telegram message, deployment, or trading-history mutation was performed during this acceptance. Live broker order paths remain blocked by the existing safety assertions.

## Evidence and implementation audit

| Area | Result | Evidence / limitation |
| --- | --- | --- |
| Single local worker | PASS | One Node listener owns port 3000; no competing app process found. |
| Runtime | PASS | Node `/home/venkat/.nvm/versions/node/v22.23.2/bin/node`, cwd `/home/venkat/my-sniper`, `npm run start` → `tsx server.ts`. |
| Environment and database | PASS | Environment files are mode 600; SQLite is `/home/venkat/my-sniper/data/niftydesk.sqlite`; secrets were not printed. |
| Worker lease/fencing | PASS | User service is enabled/active; heartbeat and fenced lease are visible; SQLite WAL is enabled. |
| Upstox read-only session | PASS | Active status reports authenticated and masked account `•••B58`; no token was exposed. |
| Data health | PASS | 30 and 31 Dec 2026 each have 75/75 spot, CE and PE candles and 75/75 synchronized rows. |
| Phase 3 formula | PASS | Source audit confirms the fixed Fund Flow/SNIPPER formula and level mapping remain unchanged. |
| Phase 4 execution gates | PASS | Source/unit tests cover PAPER, disarmed, kill switch, stale tick, exact contract, lot-size, lease and idempotency gates. |
| Phase 6 research source | PASS | Source, tests and build are present; evidence remains data-limited to two sessions. |
| Active Phase 6 API | PASS | After the approved restart, `/api/research/fundflow/sessions` returns HTTP 200 with two complete sessions. |
| Browser Automation page | PASS with caveat | Health, recovery, mapping, heartbeat, schedule and safety render correctly; older connection-failure events remain visible as history. |
| Browser Backtest page | PASS with data limit | Actual Option Research loads two complete exact sets; evidence status remains insufficient for strategy validation. |
| Mobile viewport | NOT VERIFIED | The available browser surface cannot resize to 375/390px; use the manual checklist in the release checklist. |

## Security and reliability changes in Phase 7

- Local mutating `/api/algo`, `/api/snipper` and `/api/upstox` requests now require an authenticated session or an explicit loopback development request. This prevents a non-loopback caller from using an unprotected local listener when no password is configured.
- Broker funds, positions and orders require the same authorization boundary.
- Manual paper entry now uses the same execution gate as automated paper entry: fresh quote, exact option contract, valid expiry, whole lots, PAPER mode, disarmed/kill-switch safety and deterministic idempotency.
- The browser sends one idempotency key in both the request header and body.
- Canonical Orders now select only Phase 4 coordinator records. Legacy rows are retained, not deleted or rewritten, so Orders, Positions and Performance do not silently present different definitions of a canonical trade.

## Formula and data boundaries

The authoritative Fund Flow preparation is persisted per session. Fund Flow center and premium SNIPPER are distinct values; an index level is never compared directly with an option premium. H1/H2/L1/L2 reactions require the underlying confirmation and the selected CE/PE premium confirmation. Missing, stale, unsynchronized or non-exact contract data remains unavailable and cannot produce a paper execution.

The 1 January 2027 date is a regular NSE trading date in the local calendar. At this acceptance time it is before the scheduled 09:15 observation start, so no forward-session result is claimed. The persisted schedule is health 08:45, calendar 09:00, prepare 09:10, observe 09:15, first-candle check 09:20, entry cutoff 15:15, finalize 15:30, archive 15:50, report 16:00 and Telegram summary 16:10. Tomorrow's independent SNIPPER preparation is after 20:05 IST; it is intentionally not a normal intraday order job.

## Ledger reconciliation

The SQLite snapshot contains four legacy paper-order rows, four fills and two closed legacy positions. They do not carry the Phase 4 coordinator provenance, so the canonical performance endpoint correctly reports zero canonical executions. The legacy records remain available in their original tables and are not fabricated into a new capital ledger. No starting equity or cumulative account P&L is claimed because no authoritative capital ledger exists.

The active pre-reload browser can still display those legacy rows in its old unified-order view. After an approved reload, the patched canonical filter is the source of truth for new Orders/Positions/Performance views.

## Research boundary

Only two independent complete sessions are locally available. The Phase 6 matrix is useful for deterministic debugging and hypothesis generation, but it is insufficient for a robust parameter choice or profitability claim. Actual option research remains observation/research only and is excluded from execution P&L.

## Security audit

`npm audit --omit=dev` reported one low-severity `esbuild` advisory in the development toolchain, with zero moderate, high or critical findings. The advisory concerns a development-server Windows file-read issue and is not a production dependency finding; it remains an upgrade item rather than a reason to run an unreviewed broad dependency rewrite. No secret values were committed or printed. Vercel was inspected only: it reports durable storage/background execution unavailable and the research route is 404; no deployment was made.

## Resource audit

The service had one listener on port 3000, approximately 326 MB RSS in the sampled Node process, a 2 MB SQLite database and a 4 MB WAL. Health latency was approximately 2 ms, automation status 231 ms and data health 9 ms in the local sample. No duplicate worker, unbounded temp output or broad destructive operation was found.

## Post-restart operational result

The approved restart created the npm parent PID 156290 at 06:15:35 IST and the Node listener PID 156314 at the same startup time. Exactly one listener owns port 3000. `/api/health` returns HTTP 200 and the research route returns HTTP 200 with sessions for 30 and 31 December 2026. The browser Actual Option Research panel shows 2 available and 2 complete exact sets. This confirms the running backend is no longer the stale pre-Phase-6 process.

The restarted service reports `CONFIGURED_NOT_VERIFIED`, `hasAccessToken=false` and `ACCESS_TOKEN_MISSING`. The prior broker session did not persist as an active access token. No broker candles were fabricated and no order was attempted. Upstox must be reconnected through the local OAuth flow before observation can collect live data.

The 1 January forecast record is present and matches the requested persisted values: previous close 25309.90, Fund Flow 25300, expiry 2027-01-05, reference 25400 CE 70.85, reference 25200 PE 96.30, premium SNIPPER 83.575, H1 25383.575, H2 25321.8214325, L2 25278.1785675, L1 25216.425 and opposite-premium threshold 91.575. Its provenance is `UPSTOX_DAILY_OHLC` plus `UPSTOX_HISTORICAL_CANDLES`. This is persisted evidence; a fresh live broker recheck is still blocked by the missing access token. The independently persisted 25300 mapping is CE `NSE_FO|44014` and PE `NSE_FO|44042`, both expiry 2027-01-05, lot size 65 and tick size 5. No separate live Jan 1 mapping is claimed until Upstox verification succeeds.

Observation is disabled because the persisted `MonitoringSettings.enabled` value is false. The supported, observation-only action is Automation → Monitoring settings → check **Observation only**, or an authenticated `POST /api/automation/start`. Both paths preserve `armed=false`, `killSwitch=true` and `liveTradingEnabled=false`; neither creates orders, fills or positions. This action was not applied because the request requires explicit user approval before enabling it. With observation off, `nextScheduledTask` is correctly null.

Security audit found the current service listener is `0.0.0.0:3000` while `appAuthEnabled=false` and the service runs `npm run start` without `NODE_ENV=production`. The source now defaults `HOST` to `127.0.0.1` for future starts. The current process still requires a user-approved restart to load that default. Until then, keep access restricted by firewall or set a strong existing `APP_PASSWORD`; do not expose this listener to a LAN or public network.

The current systemd cgroup reports 207,810,560 bytes (about 198 MiB); the sampled Node child was about 243 MB RSS. Because `NODE_ENV` is unset, Vite middleware/HMR is active. A production static-serving mode is supported but was not enabled without approval.

## Acceptance result

- Local source/unit/build acceptance: **PASS**.
- Safe read-only runtime acceptance: **PASS**.
- Current active runtime after approved reload: **PASS for route/browser loading; BLOCKED for broker-authenticated observation**.
- Forward market-session acceptance: **PENDING**, because the next session had not started at inspection time.
- Automatic paper execution: **DISABLED by required safety state**.
- Live execution: **BLOCKED**.
- Unattended remote monitoring: **BLOCKED**; the local service depends on a running user session, laptop power/network, valid broker session and persistent SQLite.

## Preserved checkpoint

Before edits, SQLite was copied with `VACUUM INTO` to `data/checkpoints/phase7-20270101-060249/niftydesk.sqlite`, integrity check returned `ok`, and SHA-256 was `c99d7a5b595125fbd9244c6ab84f128732cdbdd71a5a9c9ed826899d0e111758`. The checkpoint is mode 644 and owned by `venkat:venkat`. Existing dirty source and market-data files were preserved.

## Required next actions

1. Reconnect Upstox through the local OAuth flow and verify read-only authentication.
2. Obtain explicit approval before enabling Automation → Observation only, then verify a valid next scheduled job.
3. Approve a separate service-unit hardening change: `NODE_ENV=production` and a controlled restart to load the loopback default host.
4. Complete the manual mobile checklist at 375×812, 390×844 and 768×1024.
5. Collect at least 20 independent sessions before considering any strategy parameter or execution-policy decision.
