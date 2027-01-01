# NiftyDesk Fund Flow Opposite Premium Sniper — Phase 2 Acceptance

**Review date:** 31 December 2026 (Asia/Kolkata)  
**Scope:** broker-session unification, authoritative preparation, exact contract reconstruction, historical recovery, observation replay and Automation UI  
**Release state:** local only; PAPER; disarmed; kill switch active; live trading disabled

**Current runtime note (1 January 2027):** the installed systemd user unit is now active and owns port 3000. A fresh read-only `/api/upstox/verify?force=1` check currently reports `disconnected` / `NOT_CONFIGURED` because there is no active Upstox session after restart. The historical recovery evidence below remains valid, but new live collection and unattended monitoring are blocked until the user reconnects Upstox.

## Implementation delivered

- Added a persisted `broker_session:upstox` projection in SQLite. Upstox profile verification now records `AUTHENTICATED`, `AUTH_INVALID`, `AUTH_UNAVAILABLE`, `CONFIGURED_NOT_VERIFIED` or `NOT_CONFIGURED`; broker-data, feed-authorize, option-chain, candle and live-order routes use the verified session projection rather than token presence alone.
- Worker heartbeat, Data Health and Automation status read the same persisted broker-session state. Broker authentication failures fail closed and the affected observation path remains paused until verification succeeds.
- Fund Flow preparation is persisted under the session key with the previous close, target session, reference strikes/premiums, monitored strike, expiry, premium SNIPPER, H1/H2/L2/L1, formula version, strategy version and provenance. Exact option keys returned during preparation are carried forward for restart-safe mapping.
- Fund Flow remains an observation strategy. It is registered as a real Automation choice, evaluates only when explicitly enabled, records durable setup transitions, exposes candidates/confirmed/rejected/invalidated/completed/unresolved counters, and never enters the order/fill path.
- AutomationView now shows verified broker state, worker heartbeat age, persisted preparation, exact mapping/unavailable state, completeness/synchronization, recovery status, recent errors and Fund Flow counters. Duplicate recovery submissions are disabled while a job is running.
- Added Phase 2 regression coverage for broker-session restart persistence, exact preparation persistence, strategy counters and the existing recovery/auth/no-order safety suite.
- Added fail-closed historical mapping reconstruction. When a pair was not previously persisted, the worker now resolves the four independent CE/PE contracts from the persisted SNIPPER strikes and exact expiry in the verified Upstox option-contract catalogue, rejects ambiguity, and atomically persists preparation, reference mapping, monitored mapping and provenance.
- Historical recovery accepts an explicit target session, reports `COMPLETED` when it adds a complete session, and keeps live freshness separate from explicit completed-candle replay freshness.

## Actual local evidence

- The local read-only Upstox verification endpoint returned `connected: true`, derivatives enabled, a masked account and a valid margin response. The access token itself was never printed or returned.
- The local worker owns the SQLite lease and reports a running heartbeat. Runtime safety is `mode=paper`, `armed=false`, `killSwitch=true`, `acceptAllSignals=false`, and `liveTradingEnabled=false`.
- The next-session forecast event is persisted in SQLite and the Automation page displays the verified 1 January 2027 preparation for NIFTY 50: Fund Flow `25300`, SNIPPER `83.575`, source `HISTORICAL_BROKER`.
- Historical mapping reconstruction was verified independently for both requested NIFTY sessions. Upstox returned the exact `2027-01-05` expiry with independent opaque keys: Dec 30 monitored `NSE_FO|44014` / `NSE_FO|44042`, reference `NSE_FO|44055` / `NSE_FO|44005`; Dec 31 monitored `NSE_FO|43995` / `NSE_FO|43999`, reference `NSE_FO|44002` / `NSE_FO|43990`. These keys were persisted with broker metadata, verification time and strategy version; no key was derived from a symbol or strike.
- Actual recovery completed for `2026-12-30` and `2026-12-31` using Upstox historical candles. Each session has 75 spot, 75 monitored CE, 75 monitored PE and 75 synchronized completed candles (100%). The Dec 30 job initially exposed a status-label defect and was corrected so progress is reported as `COMPLETED`; Dec 31 completed with `COMPLETED`.
- Independent reference-close checks matched the persisted SNIPPER inputs exactly: Dec 30 input date Dec 29 CE 111.80 / PE 115.05; Dec 31 input date Dec 30 CE 120.00 / PE 98.15. No substitute or post-market price was used.
- Recovery and replay created zero orders, zero fills and zero historical trading alerts. No live Telegram message was intentionally sent during acceptance.
- The browser Automation acceptance view showed: `CONNECTED (verified)`, `RUNNING`, `PAPER · disarmed · kill switch active`, preparation values, `No execution`, unavailable data-health cards, recovery failure reason and the existing IST schedule. The Fund Flow checkbox is available but remains off; additional strategies were not auto-activated.

## Strategy and replay status

Fund Flow evaluation is wired to the existing synchronized-candle observation path. It requires the exact persisted spot, CE and PE mapping, broker-source candles and a saved preparation. The CE rule uses H2 breakout/valid bullish retest, strengthening CE, falling PE and PE at or below SNIPPER + 8. The PE rule is symmetric and does not reuse a same-side threshold crossing. Every evaluated transition has strategy/version/setup/session/contract/level/predicate and freshness context when exact synchronized data is available.

The requested replay now runs against exact synchronized broker data. For Dec 30, the existing evaluator produced 22 S3 CE confirmations and 19 S3 invalidated transitions. For Dec 31 it produced 5 S6, 2 S1 and 12 S3 CE confirmations, plus 11 S3 invalidated transitions. The first Dec 31 confirmed S6 CE was at 09:45 IST with spot 25,123.90, selected CE 185.90 and opposite PE 116.15, below the 117.075 threshold; the first S1 CE was at 10:30 IST with spot 25,144.30, CE 196.05 and PE 104.85. These are observation results only, not accepted fills or profitability claims. Replay did not create orders, fills or Telegram alerts.

The replay also demonstrated why no PE trade was fabricated: the exact synchronized data did not satisfy a confirmed PE setup under the existing symmetric rules. All unconfirmed/invalidated transitions remain recorded with their actual predicate reason, and no new exit or execution rule was introduced.

## Schedule and worker

The persisted local schedule remains unchanged: health `08:45`, calendar `09:00`, prepare `09:10`, observation start `09:15`, first completed-candle check `09:20`, entry-alert cutoff `15:15`, session finalize `15:30`, archive `15:50`, daily report `16:00`, Telegram summary `16:10`. The independent next-session preparation job is scheduled after `20:05 IST`. No schedule was silently overwritten.

The systemd user unit is installed/enabled and its configuration is:

- Node: `/home/venkat/.nvm/versions/node/v22.23.2/bin/node`
- Working directory: `/home/venkat/my-sniper`
- Environment file: `/home/venkat/.config/niftydesk/niftydesk.env`
- SQLite write path: `/home/venkat/my-sniper/data`
- Start command: `/home/venkat/.nvm/versions/node/v22.23.2/bin/npm run start`
- Port: `3000`
- Restart: `on-failure`, 5-second delay
- Graceful stop: `SIGINT`, 30-second timeout
- Duplicate workers: SQLite fenced lease

During the 31 December acceptance it was intentionally not activated. It is currently active under systemd and owns port 3000; do not start a second local worker against the same SQLite directory. If it needs to be activated on another machine after explicit approval, use:

```bash
cd /home/venkat/my-sniper
systemctl --user daemon-reload
systemctl --user enable niftydesk.service
systemctl --user start niftydesk.service
systemctl --user status niftydesk.service --no-pager
journalctl --user -u niftydesk.service -f
```

Do not run those activation commands until the user explicitly approves unattended service operation. Do not run a second local worker against the same SQLite directory.

## Validation

| Check | Result |
| --- | --- |
| `rtk npm test` | **112 passed, 0 failed** |
| `rtk npm run typecheck` | **Passed** |
| `rtk npm run build` | **Passed**; existing Vite `__dirname` native-config warning remains |
| `rtk git diff --check` | **Passed** |
| Local API status/data-health/recovery | **Verified**; unavailable values remain explicit |
| Browser Automation acceptance | **Verified locally** with Automation page, status, recovery state and safety display |

## Acceptance matrix

| Gate | State | Evidence or blocker |
| --- | --- | --- |
| One persisted broker session state | **PASS** | SQLite projection survives restart and is used by API, worker and UI |
| Token presence cannot imply verified data | **PASS** | Data/feed/order routes require `AUTHENTICATED` projection |
| Preparation is persisted and restart-safe | **PASS** | Forecast event, Fund Flow base preparation and Dec 30/31 exact monitored mappings are persisted transactionally |
| Fund Flow wired into Automation | **PASS** | Supported choice, observation counters and durable transition path; not auto-enabled |
| Historical mapping reconstruction | **PASS** | Exact Upstox metadata, exact expiry, independent opaque keys, ambiguity rejection and transactional persistence |
| Historical recovery | **PASS** | Dec 30 and Dec 31 actual Upstox recovery completed at 75/75/75 synchronized candles |
| Dec 30/31 exact replay | **PASS / OBSERVATION ONLY** | Existing evaluator ran on synchronized broker candles; no order/fill/P&L record was created |
| Telegram reliability | **PARTIAL** | Existing outbox/history is visible; no new real message was sent during this acceptance; mocked tests pass |
| Continuous unattended service | **BLOCKED** | systemd unit is active, but current Upstox verification is disconnected; unattended market monitoring is not accepted until authentication is restored and a heartbeat/scheduled-job recovery is observed |
| Live trading | **BLOCKED BY SAFETY** | PAPER disarmed, kill switch active and live trading disabled |

No profitability, unattended-readiness or live-trading-readiness claim is made.
