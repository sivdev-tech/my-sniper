# NiftyDesk Final Acceptance — Phase 5 Recovery

**Review date:** 29 December 2026 (Asia/Kolkata)  
**Scope:** local recovery and acceptance evidence for the existing application  
**Release state:** not deployed; PAPER automation disarmed; live trading disabled

> **Status note:** the earlier Phase 5 tables in this document are historical snapshots. The “Daily automation runtime completion” and “Final monitoring acceptance” sections below are the current status for monitoring. Those later results supersede earlier partial monitoring statuses; they do not supersede unrelated trading-engine blockers.

> **Final Phase 2 status:** the authoritative recovery and replay result is [docs/FUNDFLOW_SNIPER_PHASE2_ACCEPTANCE.md](FUNDFLOW_SNIPER_PHASE2_ACCEPTANCE.md). The final local validation run reports **112 passing tests**, successful typecheck/build, and clean diff validation. Historical Dec 30/31 recovery is complete, while current unattended monitoring remains blocked until an active Upstox session is restored.

> **Phase 3 status:** the opportunity lifecycle, duplicate suppression, exact option-candle research replay and compact Fund Flow controls are documented in [docs/FUNDFLOW_SNIPER_PHASE3_ACCEPTANCE.md](FUNDFLOW_SNIPER_PHASE3_ACCEPTANCE.md). Phase 3 remains research-only and does not create execution records.

## Acceptance summary

The checkout contains a shared strategy catalog/registry, local SQLite storage, centralized risk checks at PAPER entry boundaries, broker-only checks for Algo Desk execution, and a Dual-Side Sniper scanner path. Independent review found that pending forward exits could be filled from a later candle’s OHLC. Forward exits now require a fresh post-entry Upstox quote; replay retains the candle fill model. Added tests cover this delayed-reversal case and child-process SQLite/lease behavior. API, persistence, strategy-manager, regression, typecheck, and production-build checks ran as listed below.

This is **not an accepted broker-data PAPER trading system yet**. The forward scanner carries manager state and advances from the saved candle watermark. Forward entries and exits use fresh quote timestamps; synthetic tests cover warm-up rejection, repeated scans, trailing-state retention, both reversal directions, and delayed reversal fills. Process tests verify SQLite snapshot recovery, rollback, duplicate-worker rejection, monotonic lease expiry/fencing, and graceful release. The actual Algo server scanner has a temporary-database mock-broker child-process test; no real Upstox session was run. PAPER stays disarmed with the kill switch active.

## Data Health and Missing-Candle Recovery — 31 December 2026

The Automation Center now exposes authenticated local-worker endpoints at `/api/automation/data-health`, `/api/automation/recover-missing`, and `/api/automation/recovery/:jobId`. Data Health is calculated from the persisted SQLite `monitoring_candles` rows and the authoritative `monitored_contract_pairs` mapping: it reports the completed session grid, per-instrument counts and exact missing timestamps, synchronized candles, percentages, last collection/recovery, worker heartbeat age, broker state, next scheduled job, persisted recovery errors, and the latest persisted SNIPPER preparation event. Missing mappings and absent preparation records remain unavailable/null rather than being inferred.

Recover Missing Data runs the existing fenced historical recovery engine. A recovery job is durably claimed in `automation_jobs`, so a second request returns `409 RUNNING`; lease ownership, fencing epochs, bounded retries, broker-source validation, and the existing request spacing remain in force. The job status records `PENDING`, `RUNNING`, `COMPLETED`, `PARTIALLY_RECOVERED`, `FAILED`, or `NO_GAPS_FOUND`, with before/after health projections and actual persisted counts. Recovery never creates orders, fills, positions, or fresh historical Telegram alerts.

AutomationView includes responsive Spot/CE/PE completeness cards, synchronization, gap counts, recovery progress and action, worker heartbeat, broker status, exact contracts, next-session preparation, and recent recovery errors. It displays unavailable/authentication/network/partial states explicitly and disables duplicate recovery submissions. The Snipper formula and safety state were not changed: PAPER remains disarmed, `killSwitch=true`, `Auto-Execute All=false`, and `liveTradingEnabled=false`.

## Two-session reversal references — 31 December 2026

The terminal now has one shared reference model for the two most recent available candle sessions. The record-wise `2-session reversal map` and engine-chart overlays use observed session High, Low, per-session POC/VAH/VAL from the actual candle slice, and the persisted SNIPPER center/pivot when available. Missing records remain `—`; the UI does not substitute the premium-derived SNIPPER magnitude or invent a price level. The same High/Low/POC/VAH/VAL layer is drawn on each split chart pane, with a single Indicators toggle and horizontal scrolling on narrow screens. Existing SNIPPER H1/H2/L1/L2 formula logic remains unchanged.

Regression coverage includes `tests/referenceLevels.test.ts` for two-session ordering, actual High/Low values, calculated profile levels, and unavailable SNIPPER handling. Final local verification after this UI change: 85 tests passed, typecheck passed, production build passed, and `git diff --check` passed. Browser verification confirmed the table rendered for 30 Dec/29 Dec and the two-chart layout remained usable.

## Terminal split-layout usability — 31 December 2026

The terminal now gives the main chart and every split pane a persistent, compact header. Each pane identifies its role, symbol, timeframe, data source and active focus state; 3-chart and 4-chart layouts use minimum readable rows and stack cleanly on narrow screens. The symbol picker uses one shared selection path for the top ticker and main header, closes deterministically, and remains usable above the chart grid. Browser verification opened the symbol menu in the 4-chart layout, switched to BANKNIFTY, and exercised both the 4-quad and 3-grid layouts.

The terminal still shows `PAPER · AUTO OFF` while the durable safety state is disarmed. To execute every qualifying fresh signal as a paper position, the user must explicitly choose `Execute every PAPER signal` in Algo Desk and arm PAPER; the kill switch, session, freshness, risk, duplicate-position, cooldown, and worker-lease guards remain active. No live order path, historical recovery alert, or safety flag was changed by the layout work.

Independent validation for this iteration: `npm test` — **85 passed**; `npm run typecheck` — **PASS**; `npm run build` — **PASS** with only the existing Vite native-config-loader `__dirname` warning; and `git diff --check` — **PASS**.

## Terminal clarity and drawing controls — 31 December 2026

The terminal layer menu now uses plain labels (`SNIPPER levels`, `High / Low`, `2-session levels`, `FVG zones`, `VWAP`, and similar) with quick views for `Clean`, `Levels`, `All layers`, and `Hide all`. Keyboard shortcuts are shown in the menu: `I` opens Layers, `E` hides or restores markings, `F` toggles fullscreen, and `R` refreshes candles.

Manual drawing colors now carry meaning: blue for trend, orange for levels/POC, red for risk, teal for targets/support, purple for focus, and slate for measurement. While drawing, the chart renders a guide line with the cursor price, current spot or option premium, and candle time so the value remains visible before the drawing is placed.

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

## Phase 4 — Unified execution and performance boundary (1 January 2027)

Phase 4 added an explicit execution coordinator in `src/engine/executionCoordinator.ts`, durable SQLite-backed paper order/fill/position records, idempotent manual paper entry, a dedicated Performance page, and unified-paper read models in Orders and Positions. New Terminal instant buys and order-ticket buys now use the fenced backend coordinator instead of creating new browser-only records.

The coordinator separates `OBSERVATION_ONLY`, `HISTORICAL_RESEARCH`, `MANUAL_PAPER`, `AUTOMATED_PAPER` and `LIVE_DISABLED`. Observation and historical research cannot create orders or fills; live execution remains unconditionally disabled. The existing Sniper position manager and central risk checks were preserved, and the strategy formula was not changed.

The implementation audit found legacy `pairTrading.ts` and `hlcTrading.ts` routes still mounted, but their live submission remains hard-blocked. Existing pre-Phase4 localStorage paper records are displayed as legacy records and were not silently migrated or deleted. New durable records carry exact contract identity, expiry, strike, option type, lots, quantity, price basis, data source, provenance and idempotency key.

The active systemd worker was inspected and not restarted during this change. The new endpoints and UI therefore require an operator-approved service restart before runtime acceptance. No real order, fill, Telegram message, deployment or historical-data mutation was performed.

Phase 4 validation completed independently:

| Check | Result |
| --- | --- |
| `npm test` | **PASS — 124 tests, 0 failed, 0 skipped** |
| `npm run typecheck` | **PASS** |
| `npm run build` | **PASS**; existing Vite `__dirname` native-config warning only |
| `git diff --check` | **PASS** |
| SQLite checkpoint | **PASS** — `data/checkpoints/phase4-20270101-0530/niftydesk.sqlite`, SHA-256 `4d253dfb37a34af81e331ec06d54552e60abf724bfc66d43e178a91260e61148` |
| Browser desktop smoke | **PASS for source UI** — Performance, Orders and Positions render; tables remain usable with horizontal scrolling. Mobile viewport resize was unavailable in this environment. |

Current runtime evidence remains separate from source validation: the existing `niftydesk.service` owns port 3000 and reports healthy SQLite/background execution, but its in-memory server predates the Phase 4 API routes. A read-only request to `/api/algo/execution/performance` returned `404 Unknown API route`; the service was intentionally not restarted without explicit approval. The current runtime reports `PAPER`, `armed=false`, `acceptAllSignals=false`, `killSwitch=true`, `liveTradingEnabled=false`, broker `NOT_CONFIGURED`, and Telegram disabled. No unattended execution readiness claim is made.

## Incremental execution changes in this recovery

## Phase 2 — Fund Flow Opposite Premium Sniper acceptance — 31 December 2026

> **Superseded by the final recovery evidence:** the older Phase 2 notes below recorded the pre-reconstruction state, before verified Upstox metadata was available. The authoritative current Phase 2 result is [docs/FUNDFLOW_SNIPER_PHASE2_ACCEPTANCE.md](FUNDFLOW_SNIPER_PHASE2_ACCEPTANCE.md): exact Dec 30/31 mappings were reconstructed and persisted, both sessions recovered to 75/75/75 synchronized candles, and the final validation suite passed 111 tests. The historical statements below are retained as an audit trail and are not the current status.

Phase 2 adds the authoritative broker-session projection, verified-token gating, persisted Fund Flow preparation, observation transition events, Automation counters and explicit recovery truthfulness. The full evidence, changed behavior, actual Dec 30/31 recovery results, browser verification, systemd inspection and blockers are recorded in [docs/FUNDFLOW_SNIPER_PHASE2_ACCEPTANCE.md](FUNDFLOW_SNIPER_PHASE2_ACCEPTANCE.md).

The final Phase 2 validation run is **107 tests passed**, typecheck passed, production build passed with the existing Vite `__dirname` warning, and `git diff --check` passed. The local Upstox read-only profile verified successfully, but Dec 30/31 exact Fund Flow mapping is absent from SQLite, so those sessions remain unavailable and recovery correctly finalized as failed without changing candles, orders, fills, positions or historical alerts. The systemd unit was inspected but not activated; PAPER remains disarmed with the kill switch active.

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

## Final operational acceptance — 31 December 2026

This addendum is the current acceptance record and supersedes earlier verification counts or browser-availability statements above.

### Independent validation

| Check | Result |
| --- | --- |
| `npm test` | PASS — 83 passed, 0 failed, 0 skipped |
| `npm run typecheck` | PASS |
| `npm run build` | PASS; existing Vite native config-loader `__dirname` warning only |
| `git diff --check` | PASS |

The commands were run independently with npm and git. The test suite uses deterministic local/mock paths and does not require live Upstox access.

### Broker and 30 December recovery evidence

- The configured Upstox read-only profile request returned HTTP 401, `UDAPI100050`, `Invalid token used to access API`.
- The application verifier independently reported `EXPIRED`; the broker status therefore remains `CONFIGURED_NOT_VERIFIED`.
- SQLite contains candles for 30 December, but no persisted authoritative monitored CE/PE contract-pair mapping for that session. The acceptance run does not infer contracts from raw instrument keys.
- An actual recovery request for `2026-12-30` was submitted through the authenticated endpoint. It ended `FAILED` with `No persisted monitored contract mapping exists for the requested session.` Before and after mapped candle counts are therefore `unavailable`; recovered candles: **0**.
- The recovery path performed no order, fill, or historical Telegram-alert action. The temporary acceptance server had Telegram transport disabled, and the recovery implementation has no alert side effect.
- The latest persisted next-session preparation is present for `2026-12-31`, status `READY`, observation-only, with zero orders and zero fills.

### Browser acceptance

The local Automation page was opened and exercised on desktop. Verified UI states included Data Health cards, unavailable-data rendering, failed recovery rendering, worker heartbeat, expired broker status, exact absence of a persisted contract mapping, next-session preparation, Telegram history, report history, safety state, and the recovery action control. Report generation succeeded; JSON, CSV and HTML download controls were activated. The browser automation surface did not expose a viewport-resize capability, so mobile layout remains a manual check.

### Background service readiness

The service template and installer were inspected. They resolve the actual Node/npm installation, project working directory, optional environment file, SQLite project data path, `npm run start`, and port 3000. The unit specifies `Restart=on-failure`, SIGINT shutdown, a 30-second stop timeout, restrictive file permissions, and write access limited to the project data directory. The application itself was started and stopped cleanly during acceptance; no duplicate NiftyDesk process remained and port 3000 was free afterward. The systemd user manager is running, but `niftydesk.service` is not installed or active. Automatic restart under systemd is consequently **configured but not operationally exercised**.

Do not claim unattended monitoring readiness until the user renews Upstox, persists the exact monitored contract mapping, installs/activates the service, and observes a live worker heartbeat and scheduled-job recovery under that service.

Observed persisted schedule differences were retained: preparation 09:10 (not 09:00/09:15 collection), archive 15:50 (not 15:35), daily report 16:00 (not 15:45), Telegram summary 16:10 (not 16:00). The independent next-session SNIPPER job is 20:05. No schedule was silently overwritten.

### Exact user-approved service activation commands

The service was **not activated** during acceptance. After reviewing the rendered unit and approving activation, run:

```bash
cd ~/my-sniper
./scripts/install-user-service.sh
systemctl --user daemon-reload
systemctl --user enable --now niftydesk.service
systemctl --user status niftydesk.service --no-pager
journalctl --user -u niftydesk.service -f
```

For operation without an interactive login session, the account owner may additionally run `loginctl enable-linger "$USER"`. The installer does not start the service by itself.

Safety at acceptance remained PAPER, `armed=false`, `killSwitch=true`, `acceptAllSignals=false`, `liveTradingEnabled=false`, observation-only, with no automatic orders or fills and no deployment.

### Signal history and outcome listing — 31 December 2026

- The Signals page now presents one durable signal listing with generated time, direction, entry, stop loss, target, risk/reward, source and result.
- SQLite preserves level revisions instead of overwriting them. Each revision records the changed fields and the prior/current entry, stop and target values.
- Outcomes are calculated only from persisted paper positions or persisted candles. The page shows `Win · +points`, `Loss · -points`, `Breakeven`, `Ambiguous`, `Open`, or `Tracking`; it never invents an exit for an unresolved signal.
- The terminal signal card now shows the entry beside stop, T1 and T2. The responsive Signals page was checked at desktop and 390×844 mobile width.
- Regression coverage includes revision history and point-based outcome calculation. The final suite passed 84 tests.

### Option-buyer signal clarity — 31 December 2026

The durable signal listing is now explicitly option-buyer oriented:

- Every CE/PE signal is presented as `BUY CE` or `BUY PE`.
- Underlying levels are labelled `Spot trigger`, `Spot SL`, and `Spot target`; they are not represented as option-premium prices.
- Exact strike and expiry are shown only when persisted. Otherwise the page states `Wait for contract selection` and does not infer a contract.
- Option-premium points and rupee P&L are shown only when persisted option entry and exit premiums exist. Historical candle outcomes remain labelled `spot pts`.
- When premium prices exist, the win/loss status is based on option-premium points; the underlying result remains available separately.
- Original levels and every later revision remain expandable in the same listing, so an entry changing from 100 to 90 or a stop changing from 90 to 80 is auditable.

The local browser acceptance pass rendered real persisted examples including `Win · +56.87 spot pts`, `Loss · -21.55 spot pts`, unresolved tracking signals, and the explicit `Option premium result · Not measured` state. The responsive level cards collapse to one column on narrow screens. No option profit was fabricated for signals lacking exact contract and premium records.

The final independent validation after this change remains: `npm test` — **84 passed**; `npm run typecheck` — **PASS**; `npm run build` — **PASS** with only the existing Vite native-config-loader `__dirname` warning; and `git diff --check` — **PASS**. The updated regression also proves that when persisted option premium movement conflicts with underlying movement, the signal status follows the option-premium result.

### Algo controls usability — 31 December 2026

- The Algo page now has one compact `Paper trading controls` section with a clear `Review first` / `Execute every PAPER signal` choice. It does not silently arm the worker or clear the kill switch.
- `Daily Profit Lock (₹)` is a controlled editable field with Enter-to-save and an explicit `Save Settings` action. The live API was verified by changing ₹2,000 to ₹3,500 and restoring ₹2,000 without changing positions, fills or trading history.
- The execution copy correctly says `every eligible PAPER signal`: freshness, session, kill switch, risk limits, cooldown, duplicate-position and worker-lease guards remain active.
- The durable safety state was normalized after verification to PAPER, `armed=false`, `killSwitch=true`, `acceptAllSignals=false`, and `liveTradingEnabled=false`.
- The local browser rendered the revised controls at `/#algo`; the production bundle and TypeScript checks passed.

The latest independent validation is: `npm test` — **86 passed**; `npm run typecheck` — **PASS**; `npm run build` — **PASS** with only the existing Vite native-config-loader `__dirname` warning; and `git diff --check` — **PASS**.

### Broker fill truth — 31 December 2026

- Outcomes now loads the Upstox order book independently from the durable signal ledger, so a slow broker request does not delay the signal history.
- Completed orders expose the broker's executed `average_price` as **Fill**. The submitted limit/request price is shown separately, and a live LTP is never used as an entry or exit fill.
- Completed BUY and SELL fills are paired FIFO by exact trading symbol. Gross option points are shown only when both real fills and filled quantities exist; fees are not inferred.
- The current local read-only session returned `connected: true` with zero broker orders and zero open broker positions. No PE ₹125/₹135 fill was persisted in this session, so no price or profit was fabricated.
- Regression coverage verifies a PE bought at ₹125 and sold at ₹135 remains `+₹10`/unit even when the requested price or live mark is ₹137.

### Tick-by-tick paper option marks — 31 December 2026

- Open option-chain paper buys subscribe to Upstox Market Data Feed V3 using the exact persisted option `instrumentKey` for each CE/PE row.
- The Outcomes table separates `Entry fill`, `Current tick`, and `Gross P&L`. Open rows show the latest tick time and `LIVE TICK`; closed rows keep their persisted exit fill unchanged.
- The existing 8-second option-chain request remains a clearly labelled fallback when the broker stream is unavailable. A fresh WebSocket tick is never overwritten by that fallback refresh.
- If the broker stream cannot be authorized or no exact instrument key is persisted, the UI reports `Polling fallback` or unavailable data instead of inventing a price.
- Tick updates are paper marks only. They do not create broker orders, fills, Telegram alerts, or live-trading side effects.

### Responsiveness and market-data performance — 31 December 2026

- The terminal uses one Upstox WebSocket stream as the fast path for spot and option LTP updates. Incoming ticks are coalesced into one browser-frame update so a burst of ticks does not cause a React redraw for every packet.
- The option-chain HTTP request is now a 10-second structural/OI fallback instead of competing with the tick stream every 3 seconds. In-flight requests are aborted when a newer request or symbol change starts.
- Mini-chart history refreshes are controlled at 15 seconds and cancel stale requests. The chart remains interactive while the background refresh completes.
- Header quote requests cancel stale requests and pause while the browser tab is hidden, preventing duplicate/background work on mobile.
- These changes reduce duplicate broker requests and unnecessary chart redraws while keeping live prices on the WebSocket path. Actual end-to-end latency still depends on the authorized Upstox feed and network.

### Backend-owned Upstox feed — 31 December 2026

- `src/engine/upstoxMarketFeed.ts` now owns one Upstox Market Data Feed V3 connection per local Node process. The terminal and Outcomes page consume compact local Server-Sent Events and do not connect directly to Upstox.
- All subscribed contracts use LTPC by default. The active CE/PE chart contracts and paper-buy contracts request full quotes so bid/ask data is available for execution decisions.
- The same in-memory tick cache is available to the algo engine. It is preferred over an extra REST quote request, and a quote is considered fresh only when the backend-received/exchange tick is within the 2-second execution window.
- The local feed status endpoint reported `connected: true` with a populated cache during acceptance, and the browser terminal displayed `TICK LIVE` after the server restart.
- This architecture reduces the path to `Upstox → Node feed/cache → strategy or browser`; it does not bypass exchange/broker network latency and it does not enable live orders.

### Broker-style page separation — 31 December 2026

- Primary navigation is now separated into `Terminal`, `Orders`, `Positions`, `Signals`, `Automation`, and `Settings`.
- `Terminal` is reserved for charts, option-chain context, levels and paper trade entry. `Orders` shows the actual Upstox order book separately from browser paper orders. `Positions` separates broker positions, durable Algo paper positions and chain paper buys. `Signals` remains the persistent signal/outcome ledger.
- `Automation` contains worker health, data health, recovery and operational readiness. `Settings` is the single strategy, paper-execution and risk-control surface; the former combined Operations tab is no longer the primary access path.
- Orders and Positions refresh independently from the active page, use responsive tables that collapse cleanly on narrow screens, and display unavailable broker data as unavailable rather than substituting marks.
- Existing `#algo` links are normalized to `#settings` for backward compatibility. No strategy formula, trading history, safety state, broker data or execution behavior was changed by the navigation split.
- Final validation after the navigation split: `npm test` — **86 passed**; `npm run typecheck` — **PASS**; `npm run build` — **PASS** with only the existing Vite native-config-loader `__dirname` warning; and `git diff --check` — **PASS**.

The Orders page now places the same browser-local `Option chain paper buys` ledger used by Signals at the top of the page. It shows the exact contract, lots/quantity, entry fill, current tick, MTM or realized gross P&L, and open/closed state. Open paper rows subscribe to the local backend tick stream when an exact instrument key exists. If the rows are absent, the page explicitly identifies the browser-profile boundary: paper orders created in another browser profile or private window are not available to this browser-local ledger.

### Signals page performance separation — 31 December 2026

- `Signals` is now signal-only: it loads the durable signal ledger and algo status, then renders generated levels, revisions, contract mapping and observed outcomes.
- Broker fills, browser-local option-chain paper buys, live paper ticks and the trade ledger are no longer fetched or rendered on `Signals`; `Orders` is the single page for order/fill and paper-buy records, while `Positions` owns position views.
- The `pairBrokerFills` helper remains exported for regression coverage, but the Signals page no longer starts broker-order polling, option-chain fallback polling or a duplicate tick stream.
- This removes the duplicate order tables and the extra network/render work that caused the Outcomes page to feel slow while preserving the original signal-history records.

### Orders and Positions semantics — 31 December 2026

- `Orders` is the lifecycle and history surface: Upstox order requests and statuses, browser-local paper order history, and completed Algo paper executions.
- `Positions` is the current exposure surface: only non-zero broker positions and open paper positions are shown there. Closed Algo and closed paper records are not positions.
- Zero-quantity broker position rows are filtered out before rendering, so a broker's settled/empty row cannot look like an active position.
- Open paper marks and P&L are shown only when a fresh broker tick is present. An entry price is never reused as a current mark; missing ticks are shown as unavailable.
- Existing paper orders, SQLite records, market data and trading history are preserved. This UI separation does not submit, close or alter any order.

### Local option-pattern signal generation — 31 December 2026

- The Terminal now preloads the selected ATM CE/PE pair's exact Upstox candle histories while the main chart remains on Spot mode. The Signals dock therefore shows the same actionable pattern format locally without requiring the user to switch the chart to an option first.
- Cards include the pattern, setup time, exact strike and CE/PE side, next-candle option entry, stop, target, risk per lot, delta, chart jump and paper trade action.
- Values come from the exact synchronized broker contract candle after the underlying pattern closes. If the pair keys or exact broker candles are unavailable, the local UI remains empty/blocked rather than using modelled premiums as trade evidence.
- Local browser verification displayed 9 exact-contract pattern cards: Shooting Star, Hammer / Pin Bar, Bearish Engulfing and Morning Star, with `Trade PE`/`Trade CE` actions and no live order side effect.

### Paper auto-execution for generated signals — 31 December 2026

- The existing server-side paper execution path remains the single execution path. It uses the durable worker lease, fresh Upstox quote requirement, session window, risk limits, duplicate-position guard, cooldown, daily loss/profit lock and idempotent processed-signal IDs.
- Choosing `Execute every PAPER signal` now also enables all six candlestick strategies (`ENG+`, `ENG-`, `M-STR`, `E-STR`, `HMR`, `S-STR`) in the same saved Algo configuration. A fresh eligible pattern signal can therefore be converted into one paper position by the worker without a second browser-side trade engine.
- The control does not arm the worker or clear the kill switch. The operator must still explicitly clear the kill switch and press `Start Paper Trading`; PAPER mode remains mandatory and live trading remains disabled.
- Historical/stale cards are not replayed as new paper trades. Only a newly confirmed signal with a fresh broker quote can enter the paper path.

### Live candle formation and instant chain paper buys — 31 December 2026

- In-progress candles now merge by their calculated timeframe bucket instead of assuming the last history row is the active bar. This prevents a delayed history response from dropping or mis-shaping the live candle body.
- The terminal consumes the stream's cached first tick immediately and then coalesces subsequent ticks into the active candle. New bars start with a valid open/high/low/close body, while pre-market and out-of-session ticks are ignored.
- Option-chain call and put rows now expose a visible one-lot `B` action instead of hiding the buy behind hover-only controls. It records a browser-local PAPER buy immediately using the freshest available live quote; when no fresh broker tick or exact instrument key exists, the action is rejected with a clear message rather than using an old price.
- Manual lot sizing remains available through the full order ticket opened from the signal cards. The instant chain action is intentionally fixed at one lot to remove a manual input step and avoid accidental oversized paper entries.

### Chart scale recovery, refresh races and feed failure handling — 31 December 2026

- The terminal now detects when the visible right price axis is detached from the active candles, such as a 25,000 NIFTY chart retaining an 82,000 SENSEX range, and automatically restores the correct price scale.
- Switching symbol, option contract, timeframe or range resets the price axis and visible window for the new instrument. Valid user zoom/pan is preserved during ordinary background tick updates.
- Overlay high/low levels are filtered to the current candle domain, so stale levels from a previous instrument cannot make the chart appear blank or vertically compressed.
- History requests use `no-store`, abort older requests and ignore late responses. A slow response for a previous symbol can no longer overwrite the newly selected chart, and manual Refresh updates the chart without a full page reload.
- The backend Upstox WebSocket no longer calls `close()` recursively from its error handler. A feed error is fenced to the failed connection and schedules reconnect while the Node worker stays alive.
- Browser smoke acceptance verified live NIFTY and BANKNIFTY scale alignment, in-place Refresh, symbol switching, and the 4-Quad layout. The charts remained readable with live prices and contract panels visible.
- Final validation after this fix: `npm test` — **90 passed**; `npm run typecheck` — **PASS**; `npm run build` — **PASS** with only the existing Vite native-config-loader `__dirname` warning; and `git diff --check` — **PASS**.

### Positions total P&L and chain buy modes — 31 December 2026

- Positions now shows a `Total open P&L` card combining broker, Algo paper and live-marked chain paper exposure. Positions waiting for a fresh tick are explicitly excluded instead of being estimated.
- The option chain now has two explicit buy modes: `Standard` opens the review ticket for lots, fill type and price confirmation; `Instant` places a one-lot browser-local PAPER buy using the freshest ask/LTP.
- Instant mode is clearly selected, changes the chain buy action label, rejects stale/missing broker ticks, and never submits a broker order.
- Browser smoke acceptance verified the total P&L card, Standard ticket opening, Instant mode activation, and responsive chain controls. Safety state remains PAPER, disarmed, kill switch active and live trading disabled.

### Option-chain tick recovery and editable lots — 31 December 2026

- Older browser-local paper orders without an Upstox instrument key are now resolved from their saved symbol, expiry, strike and CE/PE side. The exact key is persisted in local storage so Positions and Orders can subscribe to the same contract feed.
- The terminal keeps the backend WebSocket as the primary path. When it is connecting or unavailable, the local Node API polls the requested Upstox contracts every 2.5 seconds and labels the UI `Refreshing ticks`; stale cache entries are not presented as fresh marks.
- HTTP chain refreshes preserve the newest tick values instead of overwriting them with an older structural/OI snapshot. Browser smoke showed changing CE/PE prices and a live MTM mark while the backend feed was in fallback polling.
- The Standard paper ticket now accepts direct whole-lot keyboard input from 1 to 25 lots in addition to the +/- controls. Instant remains intentionally one lot and requires a fresh usable contract quote.

### Expanded white option-chain panel — 31 December 2026

- The Terminal chain drawer now has a dedicated expand/collapse control. Expanded mode uses a wide white side panel so the chart and chain remain visible together, matching the expected broker-terminal workflow.
- The expanded table keeps the strike column centered, shows Call LTP and Put LTP on opposite sides, preserves OI bars and ATM spot context, and stretches the Greeks layout instead of leaving unused space.
- The panel remains responsive: desktop uses a wide side drawer and mobile falls back to a full-width sheet with horizontal table scrolling where the optional Greeks columns need more room.
- The change is presentation-only. Existing live/polling ticks, Standard/Instant paper-buy behavior, paper safety state and instrument selection are unchanged.

### Page-shell overflow hardening — 31 December 2026

- The application shell, Positions page and Orders page now allow the page itself to shrink to the viewport. Wide data tables retain their own horizontal scroll region instead of pushing the entire page beyond the right edge.
- This preserves all table columns on desktop while making the same pages usable on narrow/mobile screens.

### Shared quote cache and broker-throttle handling — 31 December 2026

- The Node backend now owns the REST quote fallback. Terminal, Orders and Positions consume the same local SSE/cache path instead of each browser tab independently calling Upstox.
- The backend attempts the Upstox WebSocket first and falls back to the shared REST quote refresh when websocket authorization is unavailable. Fresh broker timestamps remain the only input accepted by Instant paper buys.
- Older saved paper contracts are normalized from their exact contract label, strike, CE/PE side and expiry, then mapped to the persisted Upstox instrument key. This prevents duplicate legacy rows from remaining permanently at `Awaiting tick` when the contract is resolvable.
- Positions now show an actual older broker quote as `stale · Ns` rather than replacing it with an entry-price estimate. Stale P&L is visible for context but is excluded from the `Total open P&L` live-mark total.
- During this acceptance run Upstox returned HTTP 429 `UDAPI10005` for market-quote and websocket authorization after the broker request limit was reached. The local app stayed safe and responsive, showed the last verified data where available, and did not fabricate a fresh tick or submit any order. A genuine `TICK LIVE` state requires the broker throttle to clear or a refreshed authorized feed session.

### Underlying-level Snipper entry correction — 31 December 2026

- The dual-side Snipper previously compared the persisted index-level value (for example, 25,100) directly with CE/PE premiums (for example, ₹120). That made the touch/reclaim conditions impossible for real NIFTY records and explains why a visible PE move could produce no Snipper trade.
- Production records now use the actual underlying candle for SNIPPER, H1, H2, L1 and L2 reactions. The corresponding exact CE/PE candle remains the source for executable premium entry, stop, target and quote validation; the fixed Snipper formula is unchanged.
- A confirmed upper-wick rejection at H1/H2 or a confirmed break below L1/L2 can now produce a PE long-premium signal. A falling PE premium alone never creates a PE buy. A support reclaim/breakout produces the matching CE signal.
- Conservative mode still requires the next option candle to break the setup high. Balanced mode can confirm at the completed underlying candle. Stale/missing broker quotes, disarmed state, `acceptAllSignals=false`, kill switch and risk limits continue to block execution and are logged as such.
- The persisted local state remains PAPER, `armed=false`, `killSwitch=true`, `acceptAllSignals=false`, and `liveTradingEnabled=false`; no order or fill was created by this correction.
- Regression coverage includes index-vs-premium scale separation, H1 PE rejection, and the rule that a PE premium fall without an underlying level confirmation is not a buy. Final validation after this correction: `npm test` — **97 passed**; `npm run typecheck` — **PASS**.

### H1/H2/L1/L2 plus premium-SNIPPER confirmation — 31 December 2026

The level-entry path now follows the intended option-buyer sequence instead of treating a single level touch as an entry:

1. After the session, the persisted SNIPPER preparation supplies the next session's fund-flow center, premium SNIPPER value, H1, H2, L1 and L2. Missing session records remain unavailable.
2. During the next session, the underlying must confirm the side: CE after a support reclaim or H2/H1 break; PE after an H1/H2 rejection or L1/L2 breakdown. A falling PE premium is never itself a PE buy.
3. The selected option premium must then cross above that session's saved premium SNIPPER value (for example, ₹109.08) before a signal becomes entry-eligible. If the level setup occurs first, it is held for up to three completed candles and is invalidated if the option stop fails or the premium confirmation does not arrive.
4. Conservative mode adds the next option-candle high-break confirmation. Algo execution still requires a fresh backend-owned Upstox quote and explicit PAPER arming; the durable local state remains disarmed with the kill switch active.

This prevents the false interpretation where a PE premium falling from ₹135 to ₹125 is treated as a PE buy. The underlying bearish level confirmation and PE premium breakout must agree. The 31 December persisted levels are H1 25,209.08, H2 25,128.48, fund-flow/SNIPPER center 25,100, L2 25,071.52 and L1 24,990.93; the separate premium SNIPPER confirmation is ₹109.08. The 30 December center/fund-flow context remains 25,300 with its own session-specific levels.

Regression coverage includes delayed premium confirmation after an H2 breakout and delayed PE confirmation after an H1/H2 rejection. No live order, fill, Telegram message, or historical record was created by this change.

### Fund Flow Opposite Premium Sniper Phase 1 — 31 December 2026

- Added the canonical `fundflow_opposite_premium_sniper` strategy at version `1.0.0` as a separate observation-only path. The existing dual-side Sniper formula and execution behavior were not replaced.
- The authoritative preparation is persisted with full precision: previous close → nearest-100 Fund Flow → reference CE/PE at FF+100/FF−100 → premium SNIPPER → H1/H2/L2/L1. Reference and monitored contracts are stored as separate exact metadata mappings; dynamic ATM substitution is rejected.
- CE requires H2 breakout/retest, rising monitored CE and falling monitored PE at or below SNIPPER + 8. PE is symmetric below L2. The threshold has no lower boundary and never signals by itself. Same-side premium crossing is not required.
- S1–S6 setups, synchronized/fresh data checks, aggressive/balanced/conservative confirmation, level-aware target registry, explicit state transitions and deterministic deduplication are implemented in `src/engine/fundflowOppositePremiumSniper.ts`.
- The Algo Desk includes a dedicated formula/confirmation panel. Candidates are written to the signal ledger with predicate traces and `observationOnly=true`; the scan loop explicitly excludes this strategy from all order/fill execution.
- New regression coverage validates full-precision levels, exact mappings, CE/PE symmetry, tolerance behavior, incomplete sessions, confirmation modes, level registries and risk/reward rejection. The suite reports 104 passing tests.
- Complete acceptance evidence and the live-data boundary are documented in `docs/FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_V1.md` and `docs/FUNDFLOW_SNIPER_PHASE1_ACCEPTANCE.md`.

### Phase 5 professional terminal and canonical execution acceptance — 1 January 2027

- Automated PAPER signal entries now use the durable SQLite execution coordinator with deterministic idempotency, exact contract identity, fresh broker pricing and existing lease/risk gates. Manual paper simulation uses the same boundary. Canonical position updates and idempotent exit fills prevent duplicate legacy rows across Orders, Positions and Performance.
- Performance is now ledger-only and includes realized/open/net P&L, wins/losses, win rate, profit factor, expectancy, maximum drawdown, average duration and strategy/CE-vs-PE breakdowns. Derived values remain unavailable when no closed execution exists.
- The Terminal has a compact Decision Map showing Spot, orange POC/SNIPPER, H1/H2/L1/L2, feed state, synchronized CE/PE readiness and the next entry/SL/target plan. Existing levels and the Snipper formula are unchanged.
- Browser acceptance inspected Terminal, Positions, Performance and Automation. The active pages showed the decision map, Standard/Instant chain modes, open-vs-history separation, ledger performance, persisted completeness, worker heartbeat, exact contracts, next-session preparation, schedule and safety state.
- Independent validation: `npm test` **125 passed**; `npm run typecheck` **PASS**; `npm run build` **PASS**; `git diff --check` **PASS**.
- Runtime evidence: `niftydesk.service` is active on port 3000 with one Node worker, the configured working directory and SQLite path, `Restart=on-failure`, SIGINT graceful shutdown and fenced worker lease. It was inspected but not restarted without explicit user approval.
- Genuine broker blocker: the service-owned environment has configured API key/secret/redirect URI but a blank Upstox access token. The local app therefore reports `NOT_CONFIGURED`, and the live option feed/exact broker candles cannot be claimed as verified. No credentials were changed and no live request/order was sent.
- Full evidence, exact service commands and the preserved SQLite checkpoint are in `docs/FUNDFLOW_SNIPER_PHASE5_ACCEPTANCE.md`.
## Phase 6 — Actual option research and strategy validation

Phase 6 adds the evidence-first actual option research path documented in
`docs/FUNDFLOW_SNIPER_PHASE6_ACCEPTANCE.md` and
`docs/FUNDFLOW_STRATEGY_RESEARCH_REPORT.md`. The local archive has two complete
75/75/75 synchronized sessions after combining persisted actual broker/live
captures for Dec 30 and historical broker candles for Dec 30/31. Modelled or
delta-derived option prices are rejected by the research loader.

The staged 3-mode × 6-tolerance matrix produces hypothetical replay results
only. It is explicitly **INSUFFICIENT DATA** for a robust parameter choice:
there are two independent sessions, not the requested 20/60/120 sessions. No
profitability or future-performance claim is made. Research snapshots are
stored separately from canonical orders, fills and positions, and the new
Backtest panel exports the research ledger as CSV.

Phase 6 validation: `npm test` **129 passed**, typecheck **PASS**, build
**PASS**, and `git diff --check` **PASS**. The existing worker is currently
healthy on port 3000 and the read-only Upstox status is authenticated, but the
worker predates the Phase 6 source edits; the new research API/UI therefore
requires an operator-approved service reload before active-browser runtime
verification. Safety remains PAPER, disarmed, kill switch active, automatic
execution disabled and live trading disabled.

## Phase 7 — final security, reliability and release acceptance — 1 January 2027

Phase 7 completed a source, runtime, browser, security, resource and release
audit. The implementation now adds an authorization boundary for local mutation
routes, applies the canonical execution gate to manual paper entries, uses one
idempotency key for manual orders and excludes legacy non-coordinator rows from
canonical Orders so Orders, Positions and Performance share one definition.

The safe SQLite checkpoint is
`data/checkpoints/phase7-20270101-060249/niftydesk.sqlite`; its integrity check
returned `ok` and its SHA-256 is
`c99d7a5b595125fbd9244c6ab84f128732cdbdd71a5a9c9ed826899d0e111758`.

Independent browser inspection confirmed the Orders, Positions, Signals,
Performance and Automation pages render and show the required PAPER safety
state, persisted data health, heartbeat, mapping and schedule. Backtest renders
the existing trend research, but its Actual Option Research section reports a
404 because the active worker predates the Phase 6/7 source. The service was
not restarted without approval. Mobile viewport acceptance remains a manual
release gate.

Phase 7 acceptance details, the operations runbook and the release checklist
are in `docs/NIFTYDESK_PHASE7_FINAL_ACCEPTANCE.md`,
`docs/NIFTYDESK_OPERATIONS_RUNBOOK.md` and
`docs/NIFTYDESK_RELEASE_CHECKLIST.md`. The final decision is conditional: the
source is safe and validated, but unattended monitoring, forward-session
acceptance and live trading remain blocked.

## Final operational verification — 1 January 2027

The user-approved service restart is now verified as production-only:

- **PASS:** systemd is active with `NODE_ENV=production`, `HOST=127.0.0.1`,
  one Node listener on `127.0.0.1:3000`, and hashed production assets with no
  `@vite/client` HMR marker.
- **PASS:** health is HTTP 200; the service uses the expected working directory
  and Node `v22.23.2`. Current cgroup memory is about 90 MiB and Node RSS is
  about 120 MiB, below the earlier development sample.
- **BLOCKED:** protected research and Automation APIs return HTTP 401 because
  the service environment has no configured application password. No
  unauthenticated workaround was used.
- **FAIL:** Upstox has no active access token (`ACCESS_TOKEN_MISSING`). The
  persistence defect was corrected in source: OAuth now writes atomically to
  the service-loaded environment file when present. It needs a future approved
  restart after a real OAuth reconnection; no token was printed or reused.
- **BLOCKED/OFF:** observation remains disabled, so no next job is scheduled.
  PAPER, disarmed, kill switch, live-trading and automatic-paper-execution
  safety controls remain unchanged.
- **PASS (persisted):** the January 1 NIFTY preparation and previously verified
  exact CE/PE mappings, expiry, lot size and tick-size metadata remain intact.
  A fresh January 1 broker mapping was not claimed without authentication.

See `docs/NIFTYDESK_PHASE7_FINAL_ACCEPTANCE.md` for the evidence table and
`docs/NIFTYDESK_OPERATIONS_RUNBOOK.md` for exact user-side remediation.

## Final operational configuration completion — 1 January 2027

This section supersedes the earlier pending configuration snapshot above. The
user approved one controlled restart, secure application-password setup,
Upstox OAuth reconnection, and Observation-only activation. No second restart,
order, fill, position mutation, Telegram delivery, or fabricated market data
was performed.

| Check | Result | Evidence |
| --- | --- | --- |
| Service environment | **PASS** | systemd loads `/home/venkat/.config/niftydesk/niftydesk.env`; it is mode `0600`. |
| Runtime | **PASS** | `niftydesk.service` is active; npm PID `169110`, Node listener PID `169136`; startup `06:32:55 IST`; Node `v22.23.2`; `NODE_ENV=production`; `HOST=127.0.0.1`. |
| Listener and frontend | **PASS** | Exactly one listener on `127.0.0.1:3000`; root HTTP 200; hashed production assets load; no `@vite/client` HMR marker. |
| Health and storage | **PASS** | `/api/health` HTTP 200; `appAuthEnabled=true`, durable storage/background execution true; SQLite `PRAGMA integrity_check` returned `ok`. |
| Authentication | **PASS** | APP_PASSWORD was configured through hidden input and is not recorded here. Login succeeds; protected Research and Automation APIs return HTTP 200; unauthenticated calls return HTTP 401. |
| Upstox | **PASS** | Read-only OAuth session is `AUTHENTICATED`, verified, account masked as `•••B58`; access-token presence is confirmed without displaying the token. |
| Observation | **PASS** | Automation shows `enabled=true`, Observation only ON, worker RUNNING, and next job `health · 2027-01-01 08:45 IST`. |
| Data health | **PASS** | 31 Dec session has 75/75 spot, CE and PE candles, 75 synchronized, 100% completeness, successful collection and recovery timestamps, exact mapping and lot/tick metadata. |
| Execution isolation | **PASS** | Safety remains PAPER, `armed=false`, `killSwitch=true`, `acceptAllSignals=false`, `liveTradingEnabled=false`, automatic paper execution disabled and Telegram disabled. Existing counts remain 4 paper orders, 4 fills and 2 positions; Observation added none. |
| Jan 1 preparation | **PASS / session pending** | Persisted NIFTY Jan 1 source row contains close `25309.90`, Fund Flow `25300`, expiry `2027-01-05`, reference CE/PE premiums `70.85`/`96.30`. No Jan 1 market-session result is claimed before observation. |
| Resource use | **PASS** | Current cgroup memory is about 98 MiB, below the earlier development sample of about 198 MiB; production serving has no HMR. |

The only genuine remaining blocker is evidence, not configuration: no actual
January 1 market-hours observation has completed yet. The service is ready to
observe when the exchange calendar reaches the scheduled jobs, but no live
session, signal, order, fill, or profitability result is claimed in advance.
