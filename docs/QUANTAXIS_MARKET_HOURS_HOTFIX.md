# QuantAxis Market-Hours Hotfix — Runtime Acceptance

Date: 2027-01-01 (IST)  
Project: `/home/venkat/my-sniper`  
Revision: `9d89dc3`

## Result

**Runtime activation: PASS with one BLOCKED source activation item.**

The approved controlled restart was completed exactly once. The production local service remained observation-only and healthy through two five-minute candle boundaries. No orders, fills, positions, execution intents, credentials, or historical financial records were changed.

## Restart evidence

- Service: `niftydesk.service`, active/running
- Restart/start time: `2027-01-01 09:48:02 IST`
- Main PID: `228350`
- Authoritative worker PID: `228374`
- Listener: `127.0.0.1:3000` only
- Health: `/api/health` returned `status=ok`, durable storage and background execution enabled
- Worker: running, browser-independent, SQLite-backed
- Upstox: authenticated and verified read-only; browser displayed masked account `•••B58`
- Telegram: not configured/disabled

## Safety evidence

The running service and browser both reported:

- PAPER mode
- execution disarmed / AUTO OFF
- kill switch active
- live trading disabled
- automatic paper entries disabled
- observation-only monitoring enabled
- zero trades today and zero open positions

SQLite ledger counts were unchanged across the restart and verification:

| Record | Before | After |
|---|---:|---:|
| paper orders | 4 | 4 |
| fills | 4 | 4 |
| positions | 2 historical closed | 2 historical closed |
| execution intents | 0 | 0 |

A fresh consistent backup was created before restart at `/tmp/quantaxis-db-backup-hotfix-20270101-0947/niftydesk.sqlite`.

## Exact Fund Flow session evidence

The active session preparation is scoped to NIFTY50, session `2027-01-01`, expiry `2027-01-05`, and the exact monitored contracts:

- Spot: `NSE_INDEX|Nifty 50`
- CE: `NSE_FO|44014`
- PE: `NSE_FO|44042`
- Fund Flow: `25300`
- Premium SNIPPER: `83.57499999999999` (displayed as `83.575`)
- H1: `25383.575`
- H2: `25321.8214325`
- L2: `25278.1785675`
- L1: `25216.425`
- Opposite-premium tolerance: `+8`
- Opposite-premium threshold: `91.575`

The browser displayed `Pair ready`, `05 Jan`, `Fundflow · 01 Jan 25,300`, and the same strategy levels. The Hybrid/SNIPPER chart formula remained distinct from the Fund Flow Opposite Premium Sniper formula.

## Live candle verification

DOM-based browser verification was used; no prior PNG attachment was reused.

- Live Upstox quotes changed during observation.
- The forming Spot 5m candle updated its OHLC values without paper execution being armed.
- At the first boundary, the new completed slot appeared in Spot, CE and PE after the broker close delay.
- At the second boundary, the same behavior repeated and the exact timestamp intersection advanced together.
- Final persisted counts: Spot `14`, CE `9`, PE `9`.
- Final exact synchronized intersection: `9` timestamps, latest `1798777500` (`2027-01-01 09:55 IST` slot).
- No synthetic rows were created. Completed candle rows remained immutable during the observation.

Automation Data Health reported Spot/CE/PE `7/7`, `100%`, `NO_GAPS_FOUND` for the active completeness window during the first verification snapshot. The worker correctly waited for broker option-bar closure rather than treating a temporary boundary lag as a missing or synthetic candle.

## Browser page verification

Verified with the authenticated local browser session:

- Terminal: live quotes, chart OHLC, Fund Flow layout/option chain, exact pair ready
- Orders: separated ledger sources; no new canonical paper execution
- Positions: flat, no exit action invoked
- Signals: persisted signal ledger rendered in PAPER/disarmed state
- Performance: SQLite paper, legacy Algo, research, and observation ledgers remained separated
- Automation: worker heartbeat, scheduler, session mapping, data health, and safety status rendered
- Settings: disarmed, Paper mode, automatic entries OFF, observation settings intact
- Backtest: research-only and “Send selection to PAPER (disarmed)” remained disarmed

Actual open-position exit controls could not be exercised because the authoritative Positions page was flat. The exit implementation is covered by the isolated regression fixtures, but no active user position was created or altered for testing.

## Manual paper execution hotfix evidence

The Terminal-to-API manual paper path had a genuine source regression: the live tick timestamp was not copied into the order draft, so a broker-priced request arrived with `quoteTime=0` and was correctly rejected as stale. The repaired source now carries the normalized live timestamp through standard ticket and instant-buy paths. Successful canonical paper fills now navigate to Positions, and the confirmation text identifies the durable local SQLite paper ledger.

The isolated temporary-database lifecycle test verifies order, fill, idempotent duplicate, position, paper exit and safety rejection without touching the production ledger. The running service was not restarted, so this source repair is **built but not active in PID 228374**.

## Tests and build

- Regression tests: `143/143` passing (`141` baseline plus two isolated manual-paper runtime tests)
- TypeScript check: PASS
- Production build: PASS
- `git diff --check`: PASS

## Root cause and remaining blocker

The missing-pair incident was caused by generic Dual-Side Sniper quote discovery persisting exploratory contracts as Fund Flow `monitored` pairs. The source tree now classifies those generic rows as `strategy_monitored`, while the Fund Flow preparation is symbol/session scoped and prefers the exact NIFTY50 mapping.

That final classification patch was made after the approved restart and is therefore **not loaded by PID 228374**. A second restart would be required to activate it, but was intentionally not performed because the approval allowed exactly one restart. The running instance nevertheless recovered and synchronized the exact 25300 CE/PE pair during this market-hours verification.

No production-readiness, profitability, or live-trading claim is made. External deployment and GitHub push were not performed.
