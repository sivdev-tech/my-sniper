# NiftyDesk Final Acceptance — Phase 5 Recovery

**Review date:** 29 December 2026 (Asia/Kolkata)  
**Scope:** local recovery and acceptance evidence for the existing application  
**Release state:** not deployed; PAPER automation disarmed; live trading disabled

> **Status note:** the earlier Phase 5 tables in this document are historical snapshots. The “Daily automation runtime completion” and “Final monitoring acceptance” sections below are the current status for monitoring. Those later results supersede earlier partial monitoring statuses; they do not supersede unrelated trading-engine blockers.

## Acceptance summary

The checkout contains a shared strategy catalog/registry, local SQLite storage, centralized risk checks at PAPER entry boundaries, broker-only checks for Algo Desk execution, and a Dual-Side Sniper scanner path. Independent review found that pending forward exits could be filled from a later candle’s OHLC. Forward exits now require a fresh post-entry Upstox quote; replay retains the candle fill model. Added tests cover this delayed-reversal case and child-process SQLite/lease behavior. API, persistence, strategy-manager, regression, typecheck, and production-build checks ran as listed below.

This is **not an accepted broker-data PAPER trading system yet**. The forward scanner carries manager state and advances from the saved candle watermark. Forward entries and exits use fresh quote timestamps; synthetic tests cover warm-up rejection, repeated scans, trailing-state retention, both reversal directions, and delayed reversal fills. Process tests verify SQLite snapshot recovery, rollback, duplicate-worker rejection, monotonic lease expiry/fencing, and graceful release. The actual Algo server scanner has a temporary-database mock-broker child-process test; no real Upstox session was run. PAPER stays disarmed with the kill switch active.

## Safety and data preservation

- `liveTradingEnabled` remains false; server-side broker order submission has an unconditional guard.
- `data/algo-state.json` is PAPER, `armed: false`, and `killSwitch: true`.
- Before disarming, the prior state was copied to `data/audit/algo-state-before-phase5-disarm-2026-12-29.json`. That audit copy records the prior PAPER/armed configuration. It must not be restored to rearm automation.
- The existing dirty working tree and `checkpoint/phase5-preaudit-20261229` branch were preserved. No reset, checkout, deployment, or paid service was used.
- A local server was started only for the historical-data request below and then stopped. Since no token was configured, it did not contact Upstox or change archive candles.

## Architecture and module matrix

| Module | Implemented in this checkout | Verified evidence | Acceptance status / remaining limit |
| --- | --- | --- | --- |
| Terminal | Existing chart retained; toolbar wraps and the mobile chart/chain stack without page overflow | Chrome CDP route, mode-setting persistence and 1-to-2-chart layout interactions passed; desktop/mobile screenshots captured | **Partial.** Browser checks used CDP because Playwright is absent; live chart synchronization and broker ticks were not tested |
| Algo Desk | Registry metadata, Sniper mode/exit selectors, central risk settings, worker status fields and local-only persistence path | Typecheck/build pass; hosted API route tests pass | **Partial.** UI-to-local-worker execution and process restart were not E2E-tested |
| Signals | Persistent SQLite signal listing endpoint for local mode; classification/status fields | Chrome CDP clicked the Wins outcome filter; API/auth tests passed | **Partial.** No browser-backed ledger data; hosted mode intentionally has no durable ledger |
| Backtest | Existing accounting changes retained; costs and break-even accounting tests | `backtesterAccounting.test.ts` passes; Chrome CDP changed the strategy filter | **Partial.** Full metrics parity is not proven against a real server event stream |
| Strategy registry | Canonical registry derived from `ALGO_STRATEGY_CATALOG`; stable IDs and `1.0.0` version metadata; spot Sniper and premium Dual Sniper distinguished | `phase5Acceptance.test.ts` registry test passes | **Partial.** Registry metadata does not yet provide complete per-strategy config schemas or replace every consumer’s strategy dispatch |
| Dual-Side Sniper | Server scanner resolves same-strike/same-expiry CE/PE, exact contract candles, underlying candles, existing Sniper level formula, pair engine and position manager | Deterministic forward/reversal and delayed-exit tests pass; no Upstox token configured | **Partial.** No actual broker-data scanner session; do not arm |
| Position manager | Existing break-even, stop, target, reversal and conservative replay behavior retained; forward exit fills are quote-gated | Tests cover continuation state, stale warm-up, repeated scan, trailing, symmetric reversal and delayed quote exit | **Partial.** Pending execution intents are schema-only; runtime server restart reconciliation and broker outage handling remain unverified |
| Risk engine | Shared server risk evaluator checks full premium funding, loss/profit locks, trade/concurrency caps, cooldown, consecutive losses and kill switch at broker-data PAPER entry gates | Unit tests cover stale data, premium, daily loss and portfolio budget | **Partial.** Not every legacy strategy/route has been migrated to one risk service; daily state semantics need ledger-based reconciliation |
| Historical archive | Archive import is idempotent and preserves JSON source; SQLite candle table deduplicates by instrument/timeframe/time | SQLite import and reopen tests pass | **Partial.** Imported rows are marked completeness-unverified; full-session data is unavailable |
| Upstox integration | Existing Upstox candle/quote functions are used with exact contract identity and freshness guards | Read-only route attempt returned 401 for all three instruments | **Blocked externally.** `UPSTOX_ACCESS_TOKEN` was not configured |
| Local worker | Local server owns a SQLite lease with monotonic epoch and 30-second expiry; scanner renews it every 15 seconds | Concurrent owner, expired lease takeover, stale-epoch write rejection, crash/reopen and server-scanner child-process tests pass | **Partial.** Pending-intent reconciliation and full exit/reversal outage recovery remain unverified; a supervisor is required to keep the server process alive |
| Vercel/hosted mode | Local SQLite and background execution are explicitly unavailable on hosted instances; live orders remain blocked | API tests verify hosted arm returns 503 and broker actions fail closed | **Not a PAPER execution target.** No deployment made; ephemeral files are not represented as durable storage |
| Security | Existing auth middleware retained; server-side live-order guard; config/arm paths fail closed where durable local worker is absent | Hosted auth and blocked route tests pass | **Partial.** No independent security penetration or concurrency audit was performed |

## Strategy registry

The current registry derives its entries from `src/types/algo.ts` catalog metadata in `src/engine/strategyRegistry.ts`.

| Strategy ID family | Strategy | Execution basis | Implementation label |
| --- | --- | --- | --- |
| `sniper_dual_side` | Premium-based synchronized CE/PE Dual-Side Sniper | `PREMIUM_PAIR` | `analyzeSniperPair + manageSniperPositions` |
| `sniper` | Spot-based Trend Sniper Pullback | `SPOT_SIGNAL_OPTION_EXECUTION` | `runStrategyAnalysis` |
| `vwap_orb` and other catalog IDs | VWAP and opening-range strategies | Catalog basis | `runStrategyAnalysis` |
| `hlc_*` | Existing HLC/order-block family | Catalog basis | `detectHlcSignals` |
| `pattern_*` | Existing candle-pattern strategies | `PATTERN_SIGNAL` | `detectCandlePatterns` |

The existing Sniper calculation is not changed. The saved calculation remains `(22.80 + 43.00) / 2 = 32.90`, with 25500 CE and 25300 PE as calculation inputs and the monitored 25400 CE/PE as trading contracts. The scanner obtains the saved record and calls `deriveSnipperRecord`; it does not substitute or recompute missing input premiums.

## Current server-side Sniper path

The code path is:

1. Local server scanner obtains underlying candles and only proceeds for an Upstox source.
2. It loads the saved daily Sniper calculation and resolves CE/PE contract metadata.
3. It rejects mismatched keys, strikes, expiries, missing candles, stale quotes, and non-Upstox sources.
4. It synchronizes option and underlying candles with `analyzeSniperPair`.
5. It sends the result to the existing `manageSniperPositions` function.
6. It restores manager state for the exact contract and rejects active-position session/config mismatches or same-session candle gaps.
7. The existing manager processes only bars newer than the saved watermark and uses a fresh quote after confirmation for a forward fill. Provisional signals are not entries.
8. It records manager snapshots, positions, paper orders/fills and lifecycle log events in local SQLite.

Repeated scans no longer restart the replay loop: a first forward call checkpoints its warm-up bars; subsequent calls use the saved watermark and continuation state. A no-new-bars result remains at the end of the stream instead of restarting at bar zero. Forward quote fills do not use a candle that began before the fill for post-entry position updates. Same-session data gaps and cross-session open positions block for manual reconciliation. These code changes pass deterministic tests, but the local armed-server/restart workflow is not independently accepted, so the kill switch stays active.

## Market-data state and fail-closed behavior

`src/engine/marketData.ts` defines `LIVE_BROKER`, `HISTORICAL_BROKER`, `DELAYED_INDEX`, `ESTIMATED_OPTION`, `SIMULATED`, `STALE`, and `UNAVAILABLE`. New broker-data PAPER entries require `upstox_live` and a fresh quote. The terminal/Algo Desk scanner rejects Yahoo or estimated premiums for those entries and marks existing Sniper valuations stale when the synchronized feed is unavailable.

Existing position state is preserved on a stale feed. Stop orders cannot be simulated from a missing quote; their management resumes only after validated data is available. This behavior still needs a full broker-disconnect/reconnect integration test.

## SQLite schema

Local-only `LocalTradingStore` uses Node's built-in `node:sqlite`, WAL mode, synchronous full durability, foreign keys, busy timeout, schema versions 1 through 7, transactions, and uniqueness constraints. Version 3 adds durable worker lease epochs and ownership.

| Table | Purpose / key |
| --- | --- |
| `schema_migrations` | Schema version and apply time |
| `app_state` | Durable Algo state snapshot, keyed by state name |
| `instruments` | Contract metadata, primary key `instrument_key` |
| `candles` | OHLCV; unique `(instrument_key, timeframe, candle_time)` |
| `strategy_configs` | Strategy ID/version/enabled/config |
| `signals` | Signal ID, status, source, strategy version and payload |
| `paper_orders` | Order ID plus unique idempotency key |
| `fills` | Fill ID and unique event key; references paper order |
| `positions` | Position ID, strategy, signal, status and payload |
| `trade_events` | Event ID and trade lifecycle payload |
| `risk_state` | Daily risk/config snapshot by session date |
| `daily_performance` | Daily realized/unrealized summary |
| `worker_health` | Worker PID, heartbeat, status and payload |
| `sniper_manager_state` | Per strategy/session/contract version, config fingerprint, position status, full continuation payload and candle/event/signal watermarks |
| `execution_intents` | Durable idempotency structure for execution intents |
| `market_event_checkpoints` | Stream event checkpoint structure |
| `worker_lease_epochs` | Durable monotonically increasing epoch per worker ID; epochs are never reset on release |
| `worker_leases` | Current owner UUID, epoch, PID, expiry and heartbeat; takeover is allowed only after expiry |

On local startup, JSON archive candles are imported using `INSERT OR IGNORE`; source JSON files are not deleted. Imported archive candle completeness is deliberately labeled `IMPORTED_UNVERIFIED_COMPLETENESS`. The tests use temporary SQLite databases and verify reopen recovery. The real local app startup also initialized the ignored `data/niftydesk.sqlite` database from the current JSON state.

Known storage gap: existing historical replay, estimated simulation, manual paper, and broker-data paper trades do not yet have a fully enforced, distinct ledger partition and complete configuration fingerprint in every record. Do not aggregate these classes into one performance statistic.

## Historical session evidence

Archive file: `data/historical/sniper-nifty-2026-12-29.json`.

- Contract metadata: NIFTY 25400 CE/PE, expiry 2026-12-29; underlying NIFTY 50.
- 29 December data: 56 CE candles and 56 PE candles through 13:50 IST; 55 underlying candles through 13:45 IST.
- Therefore, 55 candles are synchronized across all three instruments. The extra 13:50 CE/PE bars cannot be paired with an underlying bar.
- The same archive also contains complete 24 and 28 December sessions. Archive end time is not proof of 29 December session completeness.
- An authorized retrieval attempt was made through `/api/upstox/contract-candles` for `NSE_FO|64019`, `NSE_FO|64020`, and `NSE_INDEX|Nifty 50`, with 5-minute/5-day requests. All three returned HTTP 401: `UPSTOX_ACCESS_TOKEN is not configured.` No broker candles were retrieved or fabricated; existing archive contents were preserved.

## Tests and commands actually run

Commands were executed with the required `rtk` prefix.

| Command | Result |
| --- | --- |
| `rtk npm run typecheck` | Passed after incremental manager and schema changes |
| `rtk npm run typecheck` (final verification) | **Passed**, exit 0 |
| `rtk npm run build` (final verification) | **Passed**, Vite client and API bundle built; existing Vite `__dirname` warning remains |
| `rtk git diff --check` (final verification) | **Passed**, no whitespace errors |
| `rtk npm test` (default sandbox) | **Not runnable in sandbox**: 2 API tests failed at `listen EPERM` on `127.0.0.1`; remaining 39 passed. This is an environment permission failure, not a passing test run |
| `rtk env NIFTYDESK_SKIP_API_TESTS=1 npm test` | **39 passed, 0 failed**; API tests explicitly skipped in the sandbox because TCP listen was denied |
| `rtk npm test` (authorized local TCP execution; earlier run) | **41 passed, 0 failed, 0 skipped**. Superseded by the final 45-test run below |
| `rtk node --import tsx tests/processRecovery.test.ts` (authorized local process run) | **3 passed, 0 failed**: child commit/rollback recovery, cross-process duplicate worker rejection plus graceful release, lease-expiry fencing and stale-write rejection |
| `rtk env NIFTYDESK_SKIP_API_TESTS=1 npm test` (final sandbox run) | **42 passed, 0 failed**, with 2 API tests explicitly skipped because sandbox loopback is blocked |
| `rtk npm run typecheck && rtk npm test && rtk npm run build && rtk git diff --check` (prior authorized run) | **Typecheck passed; 45 passed, 0 failed, 0 skipped; build passed; diff check passed**, exit 0 |
| `rtk npm test` (authorized local TCP/child-process run, after calendar regression) | **47 passed, 0 failed, 0 skipped**, exit 0; includes fenced lease and actual Algo Desk scanner HTTP child-process tests |
| `rtk npm run typecheck && rtk npm run build && rtk git diff --check` (final after lease/scanner/calendar changes) | **Typecheck passed; production build passed; diff check passed**, exit 0 |
| `rtk npm run typecheck && rtk npm test && rtk npm run build && rtk git diff --check && rtk node -e 'const s=require("./data/algo-state.json"); if(s.config.armed!==false||s.config.killSwitch!==true) process.exit(2); console.log(JSON.stringify({armed:s.config.armed,killSwitch:s.config.killSwitch,mode:s.config.mode,liveTradingEnabled:false}));'` | **Exit 0**; typecheck/build/diff passed, 47/47 tests passed with 0 skipped, safety state verified |
| `rtk npm run build` | Passed: Vite production assets and API bundle built. Existing Vite `__dirname` native-config warning remains |
| `rtk git diff --check` | Passed |
| Read-only Upstox retrieval attempt | 3 requests, each HTTP 401 due to missing `UPSTOX_ACCESS_TOKEN` |

The latest 47-test run includes child-process crash/lease tests, two hosted API/auth tests, a child HTTP server invoking the actual `mountAlgoEngine` scanner against deterministic mock adapters and temporary SQLite, and a 2027 calendar regression. The scanner test verifies one fresh CE fill, repeat-scan idempotency, DB order/fill uniqueness, and position/stop restoration across process restart. It does **not** include WebSocket reconnect/outage simulation, actual Upstox, full server-path PE reversal, or actual 29 December fills. Synthetic CE-to-PE and PE-to-CE manager tests are not evidence of actual market results or profitability.

## Acceptance gates

| Gate | State | Evidence / blocker |
| --- | --- | --- |
| 1. Shared strategy and risk modules | **Partial** | Registry and risk unit tests pass; shared schemas and migration across every strategy consumer are incomplete |
| 2. Dual-Side Sniper in Algo Desk PAPER workflow | **Partial** | Actual isolated scanner test verifies CE fresh-quote entry, repeat-scan idempotency, DB fill uniqueness and open-position restore. Server-path PE reversal and broker outage remain unverified; actual app kill switch remains active |
| 3. Persistent database and restart recovery | **Partial** | Fenced child-process lease and scanner position restart tests pass; pending exit-intent reconciliation and stale broker recovery are unverified |
| 4. Broker-disconnection behavior | **Partial** | Stale/disarmed manager tests and source guards pass; full live disconnect/reconnect test is unavailable |
| 5. API, browser, WebSocket and outage acceptance | **BLOCKED** | HTTP scanner test passes; no browser surface is available in this session, and the application WebSocket workflow has no deterministic mock transport test |
| 6. Financial accounting and execution parity | **Partial** | Backtest accounting test passes and scanner ledger is count-checked; requested multi-metric server-path reconciliation and replay/forward parity remain unproved |
| 7. Production build and live trading disabled | **Build passes; release gate incomplete** | Build passes and live order guard remains disabled; no deployment, no broker-data validation, and no full acceptance |

## Current active config verification

The app state currently records `armed: false` and `killSwitch: true`; `liveTradingEnabled` is not a writable state field, and server order submission remains guarded by `assertLiveTradingDisabled`. The prior state is retained only in the audit backup. Do not clear the kill switch or arm it as a result of these tests.

## 2027 calendar update

`docs/NSE_BSE_MCX_2027_CALENDAR.md` records the supplied NSE/BSE weekday closures, weekend holidays, settlement-only closures, 1 January session note, Muhurat exception, and MCX full-day/partial-day notes. `src/engine/snipper.ts` exposes those categories and excludes weekday closures from regular-session SNIPPER records while keeping settlement-only dates tradable. The values are from the user-supplied schedule; exact Muhurat and MCX partial-session timings are not supplied and must be confirmed from the exchange circular before operational scheduling.

## Local startup

Use Node 22 or newer, install only from the checked-in lockfile, configure the broker token through the existing authorized workflow, and keep the current paper disarm/kill-switch settings until the blockers above are resolved.

```bash
npm ci
PORT=3000 npm run start
```

The server process owns the background scanner and SQLite database; closing the browser does not stop a healthy server process. The worker stops when the server process stops. For a persistent laptop/server deployment, run this process under an existing process supervisor such as systemd or an equivalent service manager. Do not run a second process against the same data directory; the SQLite lease should reject a duplicate worker.

Vercel is not a supported durable PAPER execution environment in this implementation. Hosted endpoints explicitly report storage/worker unavailable and reject arming.

## Deployment and rollback

- No deployment was attempted. Deployment requires a later explicit approval and all acceptance blockers to be resolved.
- Keep `liveTradingEnabled` false and PAPER disarmed.
- Do not restore the audit backup as runtime state.
- Preserve the dirty tree. For a code rollback, review the exact changed paths first and restore only those paths from the existing checkpoint branch; do not run `git reset --hard`, clean untracked files, or overwrite user state.
- Keep the source JSON archive and SQLite database until an independently verified backup exists. SQLite uses WAL; shut down the local server cleanly before copying all database files.

## Remaining blockers

1. **Worker/runtime acceptance:** the actual `mountAlgoEngine` scanner now has an isolated child-process mock-broker test for confirmed CE entry, repeated scans, durable fill uniqueness, position restore and restart. Full scanner CE-to-PE/PE-to-CE exit execution, stop/trailing evolution through restart, and pending-intent reconciliation remain unverified. Actual app execution remains disarmed.
2. **Broker disconnect/reconnect:** stale and same-session gaps block; full WebSocket disconnect/reconnect, missed-event reconciliation, duplicate/out-of-order delivery, auth failure and gap-stop handling do not yet have a mock transport suite.
3. **Browser E2E:** Playwright is not installed. The installed Google Chrome was driven directly through CDP against an isolated `/tmp` project copy. All nine routes rendered at desktop and mobile widths with no horizontal overflow; screenshots were captured. This is not a Playwright test and does not cover all requested user flows.
4. **Shared risk/ledger/config:** legacy strategy configurations/routes and ledger partitions are not fully migrated; Sniper configuration fingerprint is persisted/enforced but this is not a complete shared per-strategy schema rollout. Financial unit checks verify cost arithmetic and backtest equity reconciliation; a cross-module reconciliation of every requested capital, drawdown, MFE/MAE and performance metric is still outstanding.
5. **External market data:** Upstox token remains unavailable; the 29 December archive is still partial through 13:45 synchronized.
6. **Release:** PAPER is disarmed and kill switch active. No deployment, no live execution, and no profitability claim.

No profitability or production-readiness claim is made.

## Incremental execution changes in this recovery

Before this change, the local forward scanner passed the full fetched candle history to a fresh batch manager on every scan. The manager had no durable cursor or internal position state, so prior setups and candles could be evaluated again.

After this change, the same manager supports a forward continuation snapshot containing strategy/version, config fingerprint/snapshot, session, processed candle/event/signal watermarks, processed signal IDs, active position internals, targets/stops, target and break-even state, MFE/MAE, bars held, pending reversal, cooldown/day counters and reconciliation time. A first forward call checkpoints the available warm-up history and considers only a fresh latest signal. Subsequent calls process bars strictly newer than the saved timestamp. A `findIndex` miss means “no new bars,” not “start again at bar zero.” It does not use the pre-entry candle for MFE, MAE or exit evaluation.

The Algo state snapshot and the manager snapshot are saved within the same SQLite transaction as paper positions, order/fill records, risk state and lifecycle logs. Manager schema version 2 adds the continuation, intent and market-event checkpoint tables. SQLite transaction rollback and reopen behavior are covered by the local-store test; duplicate order/fill rows use existing unique idempotency keys.

The following limitations remain: pending intents are represented in schema but are not yet driven by a separate reconciliation loop; cross-session active positions and same-session candle gaps stop for manual reconciliation; and the scanner test does not prove broker outage/reconnect recovery or full server-path reversal behavior.

## Deterministic mock execution trace

This trace is from a synthetic state-transition test only. It is not the 29 December market session.

| Step | Event | Result |
| --- | --- | --- |
| 1 | Warm-up candles through 09:20; CE confirmation timestamp 09:25 | Warm-up history is checkpointed; no retroactive fill |
| 2 | Fresh CE quote at 09:25:10, ₹42.00 | Risk callback approves; simulated fill is ₹42.10 after ₹0.10 adverse slippage |
| 3 | Repeat the same bars/signals | Watermark and processed signal ID yield no second entry |
| 4 | Confirmed PE reversal at 09:25:10; fresh CE ₹42.00 and PE ₹35.00 quotes | EXIT_AND_REEVALUATE closes CE at ₹41.90 simulated exit and calls independent PE risk approval |
| 5 | Independent PE approval succeeds | PE opens at ₹35.10; CE is closed first; no overlapping position |
| 6 | Repeat the identical input | No duplicate exit, fill or PE entry |

The test asserts the CE exit reason, both sides of risk evaluation, PE open position, entry event times and idempotency. Prices are test inputs, not market observations. This trace does not establish profitability.

## Linux service example

The worker is part of the local Node process and operates independently of a browser tab. This service example was not installed or enabled.

```ini
# /etc/systemd/system/niftydesk.service
[Unit]
Description=NiftyDesk local PAPER and research server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=venkat
Group=venkat
WorkingDirectory=/home/venkat/my-sniper
Environment=PORT=3000
Environment=PATH=/home/venkat/.nvm/versions/node/v22.23.2/bin:/usr/bin:/bin
ExecStart=/home/venkat/.nvm/versions/node/v22.23.2/bin/npm run start
Restart=on-failure
RestartSec=5
KillSignal=SIGINT
TimeoutStopSec=30
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=/home/venkat/my-sniper/data

[Install]
WantedBy=multi-user.target
```

Operator commands (not run):

```bash
sudo systemctl daemon-reload
sudo systemctl start niftydesk.service
sudo systemctl status niftydesk.service
sudo systemctl stop niftydesk.service
```

Stop the service cleanly before backing up SQLite so WAL can checkpoint. Copy `data/niftydesk.sqlite` together with `data/historical/`; never copy only the main database while the worker is running. Keep backups outside the repo and protect them with the same filesystem permissions as the source data.

Example backup sequence (not run):

```bash
sudo systemctl stop niftydesk.service
backup_dir="/home/venkat/my-sniper-backups/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$backup_dir"
cp /home/venkat/my-sniper/data/niftydesk.sqlite "$backup_dir/"
cp -a /home/venkat/my-sniper/data/historical "$backup_dir/"
sudo systemctl start niftydesk.service
```

## Browser acceptance result

Google Chrome 152.0.7977.82 was available; Playwright, `@playwright/test`, and Puppeteer are not installed. To avoid the real application data directory, the project was copied to `/tmp/niftydesk-final-qa` without `.env`, `.git`, or the SQLite file. The isolated server ran with an empty Upstox token and the copied PAPER state disarmed. Chrome DevTools Protocol checks rendered Terminal, Algo Desk, Signals, Backtest, SNIPPER, 15-Year Context, GIFT Nifty, News, and Guide at 1440px and 390px. Every page reported `documentElement.scrollWidth === clientWidth` after responsive fixes.

Verified interactions in that isolated browser: changed Sniper mode to BALANCED and confirmed `niftydesk.sniper.settings` persisted it; switched Terminal from one chart to two and confirmed P2 appeared; clicked the Signals Wins filter and confirmed it became active; changed the Backtest strategy filter; opened Algo Desk advanced rules. These checks did not arm PAPER or change actual application data. Eighteen route screenshots are under `/tmp/niftydesk-final-qa/screenshots/` (`*-desktop-final.png` and `*-mobile-final.png`). Earlier Terminal interaction screenshots are also in that directory. Screenshots are temporary QA artifacts, not committed files. This is Chrome/CDP evidence, not Playwright acceptance.

The isolated second server logged `WebSocket server error: Port 24678 is already in use` while still serving HTTP on 3177. No WebSocket reconnect test was performed; the port conflict and missing transport test remain blockers.

## Independent final verification

- Confirmed the forward manager resumes after `lastProcessedCandleTime` and retains its serialized position and trailing state. The manager still receives the full candle context for strategy calculations, but it must not treat old candles as newly executable events.
- Found a demonstrated issue in pending forward exits: delayed reversal and other scheduled exit paths could call `closePosition` using the next historical candle open or session close. Fixed forward paths to use a fresh, post-entry Upstox quote timestamp; if one is unavailable or predates reversal confirmation, the exit remains pending and the position remains open. Historical replay behavior is unchanged.
- Changed `lastEntryTime` to the actual forward quote time and use processing time for forward cooldown checks; this avoids a negative candle-time delta blocking an eligible follow-up entry.
- Added a delayed reversal regression: a pre-confirmation quote does not close CE; a later eligible quote closes CE at its quote-derived execution price, receives separate PE risk approval, and opens PE only after the exit.
- Replaced the worker PID lock file with SQLite `worker_leases` plus a durable monotonic `worker_lease_epochs` table. Lease acquisition uses `BEGIN IMMEDIATE`; expired ownership can be taken over only with a higher epoch. Snapshot/trade commits, signal writes, and worker-health writes validate owner, epoch and expiry inside their transaction. The worker renews its 30-second lease every 15 seconds. Stale workers cannot overwrite newer worker state.
- Added process tests for crash-before/after-commit atomicity, concurrent worker rejection, graceful release, expired lease takeover, epoch increase, and stale snapshot rejection. Added actual `mountAlgoEngine` HTTP child-process coverage with mock broker adapters and a temporary SQLite DB: the scanner detects and executes one fresh CE setup, repeated scans do not add orders/fills, and restart restores the position and stop without duplicate entry.
- Added a deterministic clock and option quote adapter seam to `AlgoEngineDeps` for isolated scanner tests. Production defaults still use the system clock and existing Upstox resolver.
- Added the supplied 2027 NSE/BSE weekday and weekend holiday data, settlement-only dates, January 1 note, Muhurat marker, and MCX full-day subset in `src/engine/snipper.ts`, documented in `docs/NSE_BSE_MCX_2027_CALENDAR.md`, with a passing calendar regression. The listed exchange dates were supplied by the user; no exchange circular was fetched.
- Ran real Chrome 152 through CDP against an isolated project copy on desktop and mobile widths. Responsive wrapping was fixed after finding mobile overflow; all nine routes fit their viewport after the change. Interaction checks covered Sniper mode persistence, Terminal chart layout, Signals win filter, Backtest strategy filter, and opening Algo Desk Advanced Rules. This was smoke coverage, not the full requested page-by-page interaction suite.
- Eighteen final desktop/mobile route screenshots are present under `/tmp/niftydesk-final-qa/screenshots/` (Terminal, Algo Desk, Signals, Backtest, SNIPPER, 15-Year Context, GIFT Nifty, News, and Guide). They are temporary QA artifacts, not repository files. Playwright and Puppeteer are absent, so this was direct Chrome CDP verification, not Playwright E2E.
- The isolated server reported WebSocket port 24678 already occupied. The existing listener was not disturbed; no WebSocket reconnection acceptance is claimed.
- Final command `rtk npm run typecheck && rtk npm test && rtk npm run build && rtk git diff --check && rtk node -e '…safety check…'` exited 0. It reported typecheck pass, **47 passed / 0 failed / 0 skipped**, build pass, diff check pass, and actual state `{armed:false,killSwitch:true,mode:"paper",liveTradingEnabled:false}`. The full suite used the authorized local loopback environment for API and child-server tests. The sandbox-only `listen EPERM` behavior remains as previously documented.
- No test used a live Upstox connection. A read-only token-presence check found no configured `UPSTOX_ACCESS_TOKEN`; the prior archive request returned HTTP 401. No credentials were printed.

Files changed in this blocker-closure pass: `algoEngine.ts`, `src/engine/localStore.ts`, `src/engine/snipper.ts`, `tests/localStore.test.ts`, `tests/processRecovery.test.ts`, `tests/serverScannerAcceptance.test.ts`, `tests/regression.test.ts`, this report, and new `docs/NSE_BSE_MCX_2027_CALENDAR.md`. The Sniper formula and `data/historical/sniper-nifty-2026-12-29.json` were not changed. Existing dirty working-tree changes were preserved.

## Updated readiness

1. **Research simulation:** available for existing offline replay, with the existing data/completeness limitations.
2. **Offline deterministic PAPER execution:** manager tests and isolated child-process persistence tests pass for fresh entry, stale warm-up rejection, repeat scans, trailing-stop preservation, both manager reversal directions, delayed quote exits, before/after-commit recovery, worker fencing and actual scanner CE entry/restart. Server-path reversal/outage cases remain open; the actual application remains disarmed.
3. **Real broker-data PAPER execution:** not accepted. The Upstox token is unavailable, and server-level restart/reconnect/browser acceptance remains incomplete.
4. **Live trading:** disabled and not approved.


## Final four blocker verification (29 December 2026)

- **Actual server-path CE→PE reversal: PARTIAL PASS.** `tests/serverScannerAcceptance.test.ts` now drives `mountAlgoEngine` over HTTP with temporary SQLite and mock broker data. It verifies CE entry, synchronized PE support-reversal detection, CE exit, independent PE risk/cooldown check, PE entry, repeated scan idempotency, a stop-triggered pending PE exit during stale quote, restart, fresh-quote exit, and four durable order/fill rows. It does not yet cover PE→CE through HTTP or each HOLD/EXIT policy through HTTP. Existing manager tests remain the symmetric unit-level evidence.
- **WebSocket outage/reconnection: BLOCKED.** Browser CUA reported no available browser surfaces. The UI owns native WebSocket construction/reconnect logic; no mock adapter is wired for an actual connection-path test. No outage behavior is claimed as accepted.
- **Financial reconciliation: PARTIAL.** Backtest accounting tests and scanner ledger counts pass, but complete actual-server reconciliation of all requested capital, costs, drawdown and metrics across Terminal/Algo Desk/Signals/Backtest is not established.
- **Browser interactions: BLOCKED.** No Chrome CDP browser was available in this session (`cua.getState()` returned no apps or browsers); no interaction or screenshot evidence was produced.
- **Calendar: PASS for NSE/MCX source data; BSE provisional.** NSE CM circular 173/2026 and MCX circular 719/2026 are primary-source verified. NSE Clearing settlement dates are source verified. BSE’s corresponding notice was not accessible from the official site during verification and is labeled provisional. Muhurat timing remains unannounced and is excluded from automatic session eligibility. MCX session classifications are recorded in `src/engine/snipper.ts`.
- **Upstox: BLOCKED externally.** No configured access token; no read-only broker verification or candle retrieval.

Commands run in this closure:

| Command | Exit | Evidence |
| --- | ---: | --- |
| `rtk node --import tsx tests/serverScannerAcceptance.test.ts` (sandbox) | 1 | Blocked by `listen EPERM`; not counted as a pass |
| `rtk node --import tsx tests/serverScannerAcceptance.test.ts` (authorized loopback) | 0 | 1 test passed; actual HTTP scanner reversal and pending-exit restart fixture |
| `rtk npm run typecheck` | 0 | Passed |
| `rtk npm test` | 0 | 47 passed, 0 failed, 0 skipped |
| `rtk npm run build` | 0 | Passed; existing Vite native config `__dirname` warning remains |
| `rtk git diff --check` | 0 | Passed |
| app safety state check | 0 | `armed=false`, `killSwitch=true`, PAPER mode; live trading disabled |

Browser interaction and WebSocket acceptance remain BLOCKED, not passed. `cua.getState()` returned no apps or browsers. No screenshots were captured. Upstox credentials were not configured; no broker access was attempted in this closure.


## Development freeze — final acceptance gate status

| Gate | Status | Evidence / blocker |
| --- | --- | --- |
| 1. Actual HTTP CE→PE reversal and pending-exit restart | **PASS (scoped)** | Mock server test proves CE entry, PE reversal, CE exit, independent PE approval/entry, pending stop exit while quote stale, restart, fresh-quote exit and 4 durable orders/fills. Repeated scan is idempotent. |
| 2. Actual HTTP PE→CE and reversal-policy matrix | **BLOCKED** | Symmetric manager unit tests exist; the actual scanner test does not cover PE→CE or HOLD/EXIT/EXIT+REEVALUATE plus risk/cooldown rejection variants. |
| 3. WebSocket disconnect/reconnect acceptance | **BLOCKED** | No available browser/CDP session and no deterministic injectable socket transport for the UI's native WebSocket path. No outage fills were simulated. |
| 4. Full actual-server financial and cross-page reconciliation | **BLOCKED** | Existing backtest accounting regression and scanner order/fill counts passed. Scanner order/fill/position data are not yet proven to reconcile every requested metric across Terminal, Algo Desk, Signals and Backtest. |
| 5. Browser interaction acceptance | **BLOCKED (environment)** | Chrome CUA returned `apps: []`, `browsers: []`. User-directed constraint says not to repeat attempts or install a large dependency. No new screenshot evidence. |
| 6. Calendar source validation | **PARTIAL** | NSE CM and MCX primary circulars and NSE Clearing settlement circular verified. BSE is provisional pending primary notice confirmation. Muhurat time unannounced and is not auto-executable. |
| 7. Upstox read-only connectivity | **BLOCKED (credentials)** | `UPSTOX_ACCESS_TOKEN` unavailable. No live quote or archive verification. |
| 8. Regression/typecheck/build/diff | **PASS** | 47 passed, 0 failed, 0 skipped; typecheck, build and diff check exit 0. |
| 9. Safety state | **PASS** | Checked actual `data/algo-state.json`: armed false, kill switch true, PAPER mode; live order guard disabled. |

## Local release-candidate checkpoint

Created non-mutating working-tree backups (no staging, commit, reset, or discard): `/tmp/niftydesk-release-candidate-2026-12-29.patch` captures tracked diffs from HEAD; `/tmp/niftydesk-release-candidate-working-tree-2026-12-29.tar.gz` captures the full working tree excluding `.git`, `node_modules`, and `dist`. Both files were created successfully (patch 664 bytes; archive 5.4 MB). The existing dirty tree remains intact.

## Local startup and broker checklist

1. Check `data/algo-state.json` remains PAPER with `armed=false` and `killSwitch=true`; do not enable automation during startup.
2. Use the repository's supported Node 22 runtime and run `npm ci`, then `PORT=3000 npm run start`. Keep one server process per data directory; verify worker and SQLite health in Algo Desk.
3. For broker connectivity, use the existing authorized Upstox login/token workflow; never paste tokens into reports or client-side state. Verify read-only account/contract metadata, CE/PE strike/expiry/lot identity, and fresh timestamps first.
4. Check data freshness and disconnection warnings; do not proceed on stale, estimated, expired-contract or incomplete data. PAPER remains disarmed and the kill switch stays active until separate acceptance.
5. Stop with Ctrl-C or the configured service supervisor. Back up SQLite only after clean shutdown and include the historical archive directory.

Development is frozen after this report. No deployment, live order, paid service, or profitability claim is authorized.


## Daily automation runtime completion — 29 December 2026

### Architecture delivered

Before this work, monitoring had a partial timer/report/outbox foundation and a manual observation route, but the runtime acceptance did not exercise the actual server scanner through persistence and delivery. Now the existing leased worker runs persistent IST jobs and a separate observation-only scan branch. That branch fetches the existing contract and underlying feeds, validates identity/freshness/synchronization, calls the existing Dual-Side Sniper analyzer, writes deduplicated observation events and completed candles, derives observed outcomes only from later completed option bars, and never enters the execution manager.

Notifications go through SQLite outbox claims fenced by worker owner and epoch. The dispatcher sends one item per worker cycle, records attempts, applies bounded exponential retry and Telegram `retry_after`, and can recover expired `SENDING` claims. A remote acknowledgement followed by a local crash remains at-least-once/ambiguous; exactly-once external delivery is not claimed. Reports persist in SQLite and atomically to `data/reports/monitoring/` as JSON, CSV and HTML. Reports include synchronized/missing-bar counts, event categories, confirmation delay, connection failures, observed touches and post-signal MFE/MAE when subsequent candles exist. Same-candle stop/target is ambiguous; insufficient post-signal bars remain unresolved. No observation report calculates or claims P&L.

### Module acceptance matrix

| Gate | State | Evidence / blocker |
| --- | --- | --- |
| Actual Dual-Side Sniper monitoring | **PASS (deterministic mock)** | `tests/monitoringServerRuntime.test.ts` drives authenticated HTTP Start → `/observe-now` → existing pair analyzer → persisted confirmed CE event; stale quote produces a blocked connection event. Formula/strategy code was reused. |
| Observation dedupe and restart recovery | **PASS (deterministic mock)** | Same event is scanned again after a child-process restart; confirmed count remains unchanged. Existing entries are not created; orders and fills remain zero. |
| Persistent Telegram outbox | **PASS (mock transport)** | Confirmed CE notification receives mock 429 with one-second `retry_after`, retries, and is recorded delivered on the second attempt. Durable claim/epoch avoids concurrent duplicate dispatch. No real message was sent. |
| Scheduled session and daily report | **PASS (deterministic clock)** | Child-process test advances the clock through the missed schedule to 16:01 IST, verifies the worker's scheduled report and daily summary, and confirms duplicate job/event protection. |
| Reports and exports | **PASS (deterministic mock)** | Report endpoint returns JSON, CSV, and HTML; test verifies post-signal target touch and MFE 3.50 points from later mock bar, and a positive missing synchronized bar count. Hypothetical performance remains null. |
| Automation Center controls and status API | **PASS (API); BLOCKED (browser interaction)** | Authenticated HTTP integration verifies start, status, health/report controls, Telegram setting, exports and stop-independent execution safety. No browser surfaces are available (`cua.getState()` returned no apps/browsers), so actual UI interactions and screenshots are not accepted. |
| Systemd user service | **PASS (configuration validation only)** | Rendered template with the detected Node/npm and repository paths; `rtk systemd-analyze verify /tmp/niftydesk-monitor-verify.service` returned exit 0. The host emitted permission and unrelated system-unit warnings. Service was not installed, enabled or started. |
| Upstox live authentication/market feed | **BLOCKED (external)** | Safe environment check found `UPSTOX_ACCESS_TOKEN` not configured. Live broker data, contract master, lot sizes and actual candles remain unverified. Mock acceptance is not described as Upstox acceptance. |
| Telegram real delivery | **BLOCKED (configuration/authorization)** | `TELEGRAM_ENABLED=false`; token and chat ID are absent. No real Telegram request was sent. |
| Trading safety | **PASS** | Read-only state check printed `{"mode":"paper","armed":false,"killSwitch":true,"liveTradingEnabled":false}`. Monitoring has no order/fill path. |

### Actual commands and results

| Command | Exit | Result |
| --- | ---: | --- |
| `rtk npm test` (authorized local loopback execution) | 0 | **57 passed, 0 failed, 0 skipped**. Includes existing regression tests and the new actual HTTP monitoring process integration with mock market/Telegram, SQLite restart, stale data, 429 retry, scheduled report, exports, and zero orders/fills. |
| `rtk npm run typecheck` | 0 | Passed. |
| `rtk npm run build` | 0 | Vite assets and API bundle built. Existing Vite native config warning about `__dirname` remains. |
| `rtk git diff --check` | 0 | Passed. |
| Safety-state Node assertion | 0 | PAPER, disarmed, kill switch active, live trading false. |
| `rtk node -e "const fs=require('node:fs'); const p='/home/venkat/my-sniper'; let s=fs.readFileSync(p+'/deploy/systemd/niftydesk.service.in','utf8'); for (const [k,v] of Object.entries({'@PROJECT_DIR@':p,'@NPM_BIN@':'/home/venkat/.nvm/versions/node/v22.23.2/bin/npm','@ENV_FILE@':'/home/venkat/.config/niftydesk/niftydesk.env','@NODE_DIR@':'/home/venkat/.nvm/versions/node/v22.23.2/bin'})) s=s.replaceAll(k,v); fs.writeFileSync('/tmp/niftydesk-monitor-verify.service',s);" && rtk systemd-analyze verify /tmp/niftydesk-monitor-verify.service` | 0 | Unit parsed; host emitted permission and unrelated system-unit warnings. No systemd service was installed or activated. |
| `cua.getState()` browser inventory | n/a | No browser or app surfaces available; browser interaction acceptance is blocked by the environment. |

### Changed files in this automation completion

- `.env.example` — separates `GEMINI_API_KEY` from disabled Telegram variables.
- `algoEngine.ts` — scheduler catch-up, Sniper observation, market-data failure/recovery events, outbox dispatch, scheduled reports and authenticated status/report controls.
- `src/engine/localStore.ts` — migration v5 monitoring candles/outcomes; migration v6 fenced notification delivery claims; migration v7 fenced scheduled-job claims and expired-job restart recovery.
- `scripts/install-user-service.sh` — validates the rendered user unit with static `systemd-analyze verify`; does not enable or start it.
- `src/engine/dailyMonitoring.ts` — job recovery, next-job calculation, Telegram validation/transport failure handling, report aggregation/exports.
- `src/components/AlgoDeskView.tsx` — Automation Center status and controls.
- `tests/dailyMonitoring.test.ts`, `tests/monitoringRuntime.test.ts`, `tests/monitoringServerRuntime.test.ts` — schedule, report, outbox and process-level deterministic acceptance.
- `tests/monitoringServerRuntime.test.ts` additionally verifies that MFE/MAE stop at the first observed target/stop; a later extreme candle cannot inflate the opportunity measurement.
- `docs/NIFTYDESK_DAILY_AUTOMATION.md`, `docs/NIFTYDESK_TELEGRAM_SETUP.md`, `docs/NIFTYDESK_SYSTEMD_SETUP.md`, this report.

### Readiness classification

1. **Research simulation:** usable for existing research features; the monitoring report keeps hypothetical P&L null unless a separately supported model is used.
2. **Offline deterministic monitoring/PAPER isolation:** **PASS in mock acceptance** for the integrated observation → outbox → report path, with zero orders/fills. This is not broker-data PAPER execution.
3. **Real broker-data monitoring:** **BLOCKED** until an authorized Upstox token, current instrument metadata and real synchronized market feed are configured and verified. Do not describe unattended monitoring as ready.
4. **Live trading:** **DISABLED / NOT READY**. The app remains PAPER, disarmed, kill switch active, and the server's live order guard remains unconditional.

### Final monitoring acceptance

| Feature | Status | Evidence |
| --- | --- | --- |
| Existing Dual-Side Sniper observation path | **PASS (mock broker)** | Actual worker HTTP runtime invokes the registered pair analyzer, validates synchronized/fresh data and persists confirmed CE observation. Strategy formula and entry rules were not modified for monitoring. |
| Stale/missing data rejection and recovery | **PASS (mock broker)** | A stale CE quote blocks a new observation and creates a connection-failure event; a later fresh synchronized scan records recovery. No estimated premium is substituted. |
| Persistent Telegram outbox | **PASS (mock transport)** | Durable event/outbox insert, 429 `retry_after` retry, delivery attempt status, restart dedupe, and scheduled summary are exercised. No real Telegram request was sent. |
| Daily report and exports | **PASS (mock data)** | Actual report endpoint and scheduled job persist JSON, CSV and HTML. Outcomes use subsequent completed candles, stop at the first observed terminal touch, label same-candle stop/target ambiguity, and leave hypothetical P&L null. |
| Automation Center and authenticated APIs | **PASS (server); BLOCKED (browser)** | Server controls and status endpoints are used in the process test. Browser inventory is empty, so UI interaction, responsive behavior and screenshots remain unverified. |
| Local systemd configuration | **PASS (syntax only)** | Template rendered and parsed with `systemd-analyze verify`; not installed or enabled. |
| Real unattended market monitoring | **BLOCKED (external setup)** | Requires a configured and successfully authenticated Upstox token, current authorized contract data, Telegram credentials if alerts are wanted, and an operator-installed local service/supervisor. The app is monitoring-disabled by default. |

The current test run is 57 passed, 0 failed, 0 skipped. The initial sandbox-only invocation failed 4 HTTP tests with `listen EPERM` and passed 53; the same full suite was then run with authorized local loopback access and passed all 57. No test used live broker data or sent a Telegram message.

### Setup and remaining blockers

Monitoring is still disabled by default. To run locally, use Node 22, `cd ~/my-sniper`, `npm ci`, and `PORT=3000 npm run start`; log in locally and explicitly turn on monitoring in Algo Desk. Upstox connectivity requires the existing authorized login flow. Telegram requires local environment setup and deliberate alert enablement. The user service remains an optional template; review/install/start it manually using `docs/NIFTYDESK_SYSTEMD_SETUP.md`.

Remaining blockers are live Upstox credentials/data and browser interaction acceptance in an available Chrome/Playwright session. No Vercel deployment, real Telegram message, service installation, service activation, purchase, live order, or profitability claim was made.

## Automation Center runtime integration verification — 29 December 2026

This section supersedes earlier Automation Center and Telegram status statements above where they conflict. In particular, one real Telegram test notification was explicitly authorized by the user and sent through the NiftyDesk application pipeline; no additional Telegram messages were sent during this verification.

### Diagnosed runtime issues

| Symptom | Verified cause | Resolution / remaining status |
| --- | --- | --- |
| `Unknown API route` in browser | Port 3000 was held by an old `npm run dev` process whose loaded API did not have the current automation routes. | Stopped the stale process and started the current source server. `/api/automation/status` then returned HTTP 200. |
| Automation unavailable and worker missing | Current automation route returned HTTP 401 because no `APP_PASSWORD` was configured, while the local UI exposed the page without an authenticated session gate. | Added a development-only direct-loopback authorization path when no password is configured. Non-loopback clients remain rejected; when `APP_PASSWORD` exists, a signed application session remains required. |
| Telegram looked disabled | Environment credentials and `TELEGRAM_ENABLED=true` were configured, but persisted observation alert setting `telegramEnabled` was false. Earlier status combined those distinct states. | Status now distinguishes credentials, transport environment switch, persisted alert toggle, delivery verification and last delivery result. Telegram Test is independent of observation alerts, market hours and Upstox. Observation alerts remain off. |
| Controls appeared disabled | The stale API returned 404/401; the page treated missing status as unavailable. | Dedicated Automation navigation and API-backed controls now show request errors and retry; each request has a timeout and resets its busy state in `finally`. |
| “Working…” could persist | Request handlers lacked complete bounded-failure behavior in the previous UI path. | Automation status, action, settings and download requests now use a nine-second timeout and clear busy state in `finally`. |
| UI showed PAPER armed / auto execute | Persisted state was PAPER, `armed=false`, `killSwitch=true`, while `acceptAllSignals=true` was a separate confusing execution preference. | `acceptAllSignals` was changed to false through the local settings path. PAPER history and realized P&L were retained. Actual state after change is PAPER, disarmed, kill switch active, live trading disabled, auto-accept false. |

### Actual local runtime evidence

- The current local server was checked over loopback: `GET /api/automation/status` returned **HTTP 200**.
- Observed status: monitoring off; local scheduler/worker running with a current heartbeat; Telegram credentials configured and transport enabled; persisted Telegram observation alerts off; Telegram status verified by the successful test delivery; broker not configured because `UPSTOX_ACCESS_TOKEN` is absent.
- Actual safety state returned by the server: PAPER, `armed=false`, `killSwitch=true`, `liveTradingEnabled=false`. No trading orders were created by the monitoring controls or Telegram test.
- The one user-authorized real Telegram message was exactly: `NiftyDesk Automation Center connected successfully. Observation-only monitoring. Automatic orders disabled.` The API returned HTTP 200 / `DELIVERED`. SQLite contains one `TELEGRAM_TEST` outbox row, one delivery attempt, response code 200, and `DELIVERED` status. Its event ID is `cefe56e68bea7cbe1f42228c344653033b566ce0f42a3dbc0510b89386581711`.
- Local paper ledger check before and after the UI safety correction found two closed paper positions and realized P&L ₹2,085.45. No history was deleted or reset. `acceptAllSignals` is now false.
- Automation page includes connection/safety cards, monitoring and notification settings, strategy and category selectors, IST schedule editing, worker status, observation and notification history, persisted report history/downloads and recent worker errors. Algo Desk retains a compact status summary and link to Automation.
- The status endpoint includes report history. Report downloads accept a session date and format (`json`, `csv`, `html`).

### Final local command results

| Command | Exit | Result |
| --- | ---: | --- |
| `rtk npm run typecheck` | 0 | Passed. |
| `rtk npm test` (default sandbox) | 1 | 54 passed, 4 failed because the sandbox denied localhost socket binds (`listen EPERM`); no code assertion failure was reported. |
| `rtk npm test` (authorized localhost execution) | 0 | **58 passed, 0 failed, 0 skipped**. |
| `rtk npm run build` | 0 | Production client and API bundles built. Existing Vite `__dirname` native-loader warning remains. |
| `rtk git diff --check` | 0 | Passed. |
| Loopback status verification | 0 | HTTP 200; actual runtime/safety fields listed above. |
| Authorized Telegram Test via NiftyDesk | 0 | One message delivered; outbox and delivery attempt persisted. |

### Updated acceptance classification

| Gate | Status | Evidence / blocker |
| --- | --- | --- |
| Stale local server diagnosis and current API route | **PASS** | Confirmed old process caused 404; current server endpoint returned HTTP 200. |
| Local development authentication behavior | **PASS (loopback development only)** | API supports direct loopback in development if no app password is configured. Remote requests remain unauthorized. Production should configure `APP_PASSWORD`. |
| Dedicated Automation UI and compact Algo Desk status | **PASS (implementation/build)** | New navigation and page compile; API fields cover worker, Telegram, report history and errors. Actual browser interactions are not verified. |
| UI browser interaction and responsive layout | **BLOCKED (environment)** | No Chrome/CDP browser surface or Playwright installation was available in this session. Do not treat build/API tests as browser acceptance. |
| Telegram application pipeline | **PASS (one authorized real test)** | One HTTP-200 delivery and one persisted attempt verified; observation alert toggle remains off. The older “no real Telegram sent” entries above are superseded. |
| Worker local health | **PASS (current process)** | Current runtime returned `RUNNING` and a fresh heartbeat. Monitoring itself remains OFF. |
| Trading safety and history preservation | **PASS** | Actual server reports disarmed PAPER, active kill switch and live trading false; auto-accept false; two closed trades and ₹2,085.45 realized P&L remain. |
| Real Upstox data | **BLOCKED (credentials)** | No authorized `UPSTOX_ACCESS_TOKEN`; broker-data monitoring cannot be validated. |
| Regression/typecheck/build/diff | **PASS** | 58 tests passed with authorized local socket access; typecheck/build/diff all exit 0. |

No deployment, monitoring activation, systemd activation, live order, paid service or profitability claim was made. Browser interaction acceptance remains the local environment blocker; real broker monitoring remains blocked by missing Upstox credentials. The actual monitoring setting stays disabled by default.

## Evening next-session SNIPPER automation — 29 December 2026

### Implementation

- The existing fenced local worker now runs one durable SNIPPER forecast job after 20:05 IST every calendar evening, independently of the daytime monitoring toggle. Weekend and holiday evenings are included so the next exchange session can be prepared (for example Sunday evening for Monday). The calendar and existing `nextSnipperTradingDate` calculation select the target session.
- The job calls the existing server-side SNIPPER generator. It keeps the existing Fundflow/strike/premium formula, accepts only complete current Upstox session candles and verified option premiums, and stores records through the existing `data/snipper-records.json` path. It does not use Yahoo or estimated prices. Missing/expired auth or incomplete/mismatched data yields a persisted blocked/partial result with the reason.
- A stable local-date key, SQLite lease/fencing, persistent forecast event and existing notification outbox prevent duplicate jobs and alerts. The separate “Tomorrow’s SNIPPER Telegram summary” setting does not turn on daytime observation or trading.
- The Telegram summary includes verified rows and the source, or clearly reports that verified levels could not be generated. It explicitly says that no orders/fills were created. The outbox suppresses messages after the target session starts.
- Terminal and SNIPPER refresh the saved server records every 60 seconds while those views are open, so the new row/levels draw without manual page refresh after the worker generates them.
- Fresh isolated application state now defaults the trading kill switch on. Existing SQLite/configuration and paper trade history were not modified by this default change.

### Evidence and tests

`rtk proxy node --import tsx --test tests/snipperForecastRuntime.test.ts` — exit 0, 1 passed, 0 failed, 0 skipped. This starts a child HTTP worker against an isolated SQLite directory at Sunday 20:05 IST, checks forecast notification content, durable delivery/job state, zero orders/fills, restart deduplication, and safe app state.

`rtk npm test` — exit 0, 59 passed, 0 failed, 0 skipped. The first non-escalated run was blocked by `listen EPERM`; the successful run used the authorized local-loopback test environment.

`rtk npm run typecheck` — exit 0. `rtk npm run build` — exit 0. `rtk git diff --check` — exit 0. The build still prints the existing Vite `configLoader: 'native'` / `__dirname` warning; it does not fail the build.

The test uses a deterministic forecast callback and mock Telegram transport. It does not establish live Upstox data availability or send a real Telegram message. No user Telegram message was sent for this implementation.

### Acceptance status

| Gate | Status | Evidence / blocker |
| --- | --- | --- |
| Daily after-20:05 job, including weekend preparation | **PASS (isolated runtime)** | Sunday 20:05 child-process test and durable job key. |
| Existing SNIPPER formula and verified-only inputs | **PASS (code path)** | Forecast delegates to the existing generator and rejects unavailable/stale Upstox sources; no formula edits. |
| Terminal/SNIPPER automatic display refresh | **PASS (implementation)** | Both active views refresh `/api/snipper/records` every 60 seconds. Actual browser visual check was not performed. |
| Persistent Telegram summary path | **PASS (mock transport)** | Outbox delivery persisted once across restart; no actual Telegram send in this test. |
| Trading remains disarmed | **PASS (isolated runtime)** | `armed=false`, kill switch true, monitoring remains off; zero orders and fills. Fresh-store kill-switch default fixed to true. |
| Real next-session record generation | **BLOCKED (Upstox auth)** | The current saved Upstox session was previously verified expired. Reconnect through Automation → Upstox, then the local worker can fetch verified inputs. |
| Actual Telegram delivery | **NOT EXERCISED** | Existing credentials are not disclosed; this workflow was tested with a mock only. Telegram transport must be enabled/configured in the local server environment. |
| Current local worker code | **RESTART REQUIRED** | The already-running server process predates these changes and was not restarted to avoid sending a real blocked-forecast notification during verification. Restart the local app after renewing Upstox if you want the schedule active immediately. |

Safety remains PAPER, `armed=false`, kill switch active, and live orders disabled. No deployment, paper arming, actual Telegram delivery, or service installation was performed.

### Missed 29 December evening run — actual local execution

The user requested immediate execution after the 20:05 IST job was missed. The old server process had attempted the previous forecast path with an earlier Upstox token and received option-contract HTTP 401. After restarting with the current local environment, read-only Upstox profile and option-contract requests both returned HTTP 200. The fenced local worker acquired the lease and completed `2026-12-29:snipper_forecast:20:05` once with status `READY` and zero generation errors.

Verified records for trading date **2026-12-30** were saved and returned by `GET /api/snipper/records` (HTTP 200): NIFTY50 Fundflow 25200, CE 25300 @ ₹111.80, PE 25100 @ ₹10.80, SNIPPER ₹61.30; BANKNIFTY Fundflow 62800, CE 62900 @ ₹513.60, PE 62700 @ ₹57.85, SNIPPER ₹285.725; SENSEX Fundflow 82100, CE 82200 @ ₹641.45, PE 82000 @ ₹195.45, SNIPPER ₹418.45. These are observed broker inputs for the saved record, not a prediction of price direction or an execution recommendation.

The forecast outbox initially remained `PENDING` because two older `CONNECTION_FAILURE` notifications were ahead of it while intraday monitoring was off. The dispatcher now selects independent `SNIPPER_FORECAST` and `TELEGRAM_TEST` categories directly when monitoring is off. A focused child-process regression seeded an older pending alert and passed. After restarting the local worker, the actual forecast notification was **DELIVERED** once: Telegram HTTP 200, one persisted attempt, no error. A further restart did not duplicate the job or notification. The SNIPPER status API now derives `READY` from saved target records after a process restart, so the page does not incorrectly show “waiting.”

A quick restart also exposed that a process starting before the prior 30-second lease expired stayed fenced indefinitely. The existing worker timer now retries lease acquisition and reloads the durable state before processing any events. The focused forecast process test holds a previous worker lease until expiry, then verifies automatic recovery, one job, one notification and zero fills. The actual local worker was restarted and reports `RUNNING` with the forecast job and notification both still at one attempt.

Final local evidence: `rtk npm test` exited 0 with **59 passed, 0 failed, 0 skipped**; `rtk npm run typecheck`, `rtk npm run build`, and `rtk git diff --check` exited 0. The actual SQLite execution state remains `mode=paper`, `armed=false`, `killSwitch=true`, `liveTradingEnabled=false`; the worker is running locally. The actual order path was not invoked by this observation job. No deployment or service installation occurred.

## Upstox connection placement and OAuth verification — 29 December 2026

### Root causes confirmed

- The existing `DataUpstoxView` contained a connection card but was not mounted by the current app. The visible global Upstox chip routed users to SNIPPER rather than a reachable broker-connection screen.
- The server displayed a derived callback URI in status even if `UPSTOX_REDIRECT_URI` was explicitly set, while the OAuth start and token exchange used the environment override. A user could therefore copy/register a different URI than OAuth actually sent.
- The local server's live read-only verification now shows the saved access token is **expired**. API key, API secret and explicit redirect URI are configured. OAuth start returns HTTP 302 to the Upstox authorization endpoint. No authorization code or fresh token has been obtained in this verification.

### Fixes and verification

- Added an Upstox connection card to the dedicated Automation page, which shows configuration presence (never values), session state, masked account identity when connected, exact redirect URI with copy action, and Connect/Reconnect when both required app credentials are configured.
- The global Upstox badge now opens Automation; the global connection action routes to Automation if server credentials are incomplete. OAuth success/failure returns to Automation with a visible status/error.
- `/api/upstox/status` and `/api/upstox/verify` now return the actual configured `UPSTOX_REDIRECT_URI` when present. OAuth start and token exchange use that same URI.
- OAuth start now refuses to begin unless both API key and API secret exist, instead of redirecting to Upstox only to fail at token exchange.
- API regression test verifies explicit redirect-URI status and the authorization redirect. `rtk npm test` passed **58/58**, zero failed/skipped. `rtk npm run typecheck` passed.
- Actual local API check: status HTTP 200, verifier reports `expired`, `canConnect=true`; the connect route returned HTTP 302. The displayed URI is the configured local callback. No OAuth approval was completed and no credential value should be copied from server logs or reports.
- A separate safety check found monitoring unexpectedly enabled in local persisted state; it was stopped. Follow-up status: monitoring false, PAPER, armed false, kill switch true, live trading false. The server worker remains up but observation is off.

### Remaining blocker

The token must be renewed by the account owner selecting **Reconnect Upstox** in Automation and completing Upstox's own sign-in/consent. That browser authorization was not performed here. Until a fresh token is verified, broker data remains unavailable for monitoring and order paths remain disabled. See [NIFTYDESK_UPSTOX_CONNECTION.md](NIFTYDESK_UPSTOX_CONNECTION.md) for local setup and exact-URI steps. Browser UI interaction was not independently verified because no browser/CDP surface was available; API/OAuth redirect behavior was tested directly.
