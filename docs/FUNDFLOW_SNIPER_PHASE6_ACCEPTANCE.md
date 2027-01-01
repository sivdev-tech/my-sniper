# NiftyDesk Phase 6 Acceptance

Date: 1 January 2027 (IST)

## Scope

Phase 6 adds an evidence-first quantitative research path for the existing Fund
Flow Opposite Premium Sniper. It reuses the Phase 3 evaluator and lifecycle;
it does not add another trading strategy, alter the Snipper formula, or route
research observations into paper execution.

## Implementation

- Added `src/engine/fundflowResearch.ts` with exact-session auditing, staged
  confirmation/tolerance comparisons, objective retrospective regime labels,
  actual option-premium replay, rejection ledger, chronological validation
  metadata and CSV export.
- The research loader accepts only persisted `HISTORICAL_BROKER`,
  `UPSTOX_HISTORICAL_CANDLES` or `LIVE_BROKER` candles. It never converts spot
  movement, a delta estimate or a modelled chain into an option fill.
- Added durable research snapshots under SQLite `app_state` keys named
  `fundflow_research_run:<runId>`. These are separate from canonical paper
  orders, fills, positions and performance.
- Added authenticated endpoints:
  - `GET /api/research/fundflow/sessions`
  - `POST /api/research/fundflow/run`
  - `GET /api/research/fundflow/runs`
  - `GET /api/research/fundflow/runs/:runId?format=csv`
- Added the Actual Option Research section to Backtest. It shows dataset
  completeness, exact mappings, mode/tolerance controls, comparison rows,
  rejection reasons and CSV export. It disables incomplete sessions and labels
  small samples as insufficient data.
- Added four regression tests covering exact counts, missing timestamps,
  rejection of modelled prices, retrospective regime labelling and no execution
  side effects.

## Actual local dataset audit

The persisted local archive contains two Fund Flow sessions:

| Session | Spot | CE | PE | Synchronized | Mapping | Source | Status |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| 30 Dec 2026 | 75 | 75 | 75 | 75 | NIFTY 25300, expiry 2027-01-05, lot 65 | LIVE_BROKER + HISTORICAL_BROKER | COMPLETE |
| 31 Dec 2026 | 75 | 75 | 75 | 75 | NIFTY 25100, expiry 2027-01-05, lot 65 | HISTORICAL_BROKER | COMPLETE |

The Dec 30 spot grid is complete only when the already-persisted actual
`LIVE_BROKER` capture is combined with the historical broker candles. This is
not synthetic completion. A historical-only query would report 62/75 spot
candles and is correctly rejected as incomplete. No expired-option history was
invented or downloaded through a paid/bypassed route.

## Read-only replay evidence

The source engine was run directly against the two persisted exact CE/PE
contracts and their synchronized spot candles. Configuration was one verified
lot, 65 quantity, ₹30 per order estimate, 0.10 premium-point adverse slippage,
underlying H2/L2 invalidation, next underlying level target and stop-first
same-candle resolution.

The staged matrix tested 3 confirmation modes × 6 opposite-premium tolerances.
Across all 18 comparisons it produced 86 hypothetical fills in total. That is
not 86 independent trades: each comparison is a separate replay of the same
two sessions. The observed session labels were `BEARISH_TREND` for Dec 30 and
`HIGH_VOLATILITY` for Dec 31. CE dominated the sample; the matrix produced no
PE fills at tolerances 0–8 and one PE fill at tolerances 10 and 15 in the
aggressive/balanced families. This is a research observation, not a rule
change or a profitability claim.

Selected comparison outputs:

| Mode / tolerance | Trades | W/L | Net hypothetical P&L | Profit factor | Max drawdown | CE / PE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Aggressive / 0 | 4 | 1 / 3 | ₹3,734.75 | 2.46 | ₹1,706 | 4 / 0 |
| Balanced / 8 | 6 | 1 / 5 | ₹2,750.25 | 1.64 | ₹3,412 | 6 / 0 |
| Conservative / 3 | 2 | 2 / 0 | ₹7,975.75 | 9.99 | ₹0 | 2 / 0 |
| Conservative / 15 | 5 | 2 / 3 | ₹5,416.75 | 3.12 | ₹2,559 | 5 / 0 |

The two-session sample is **INSUFFICIENT DATA** for training, validation and
holdout claims. No configuration is accepted as a reliable winner. The
conservative / 3 result is especially sensitive to the small sample and must
not be interpreted as expected future performance.

## Backtest safety boundary

- Entry is the earliest next exact option-candle open after a completed-candle
  confirmation.
- Option premium OHLC, not the underlying index price, is used for entry,
  stop, target, MFE, MAE and P&L.
- Gap-through-stop fills use the worse executable next open.
- Same-candle stop and target ambiguity resolves to stop first.
- Five-minute OHLC does not reconstruct aggressive intrabar order; the result is
  labelled an OHLC replay and not tick-level reconstruction.
- Historical research creates zero canonical orders, zero fills and zero
  positions.
- No Telegram message, broker order, deployment or strategy formula change was
  made.

## Runtime and blockers

The existing `niftydesk.service` remains the single worker on port 3000 with
SQLite fencing. The current process was already active when this phase began
and was not restarted by this phase. A live read-only status check reports
Upstox `AUTHENTICATED`; no token was printed or changed. The new research
endpoints and UI are source/build verified, but the running backend process
predates these source edits (`/api/research/fundflow/sessions` currently returns
the old unknown-route response). An operator-approved service reload is needed
before active-browser API verification.

The Phase 6 checkpoint is at:

`data/checkpoints/phase6-20270101-054958/niftydesk.sqlite`

SHA-256:

`e558921fb80bb150c385082984f95432fd1ac276f44687b4adce60f67ea9db3f`

SQLite `PRAGMA integrity_check` returned `ok` before source changes.

## Validation

| Check | Result |
| --- | --- |
| `npm test` | **129 passed, 0 failed, 0 skipped** |
| `npm run typecheck` | **PASS** |
| `npm run build` | **PASS**; existing Vite `__dirname` warning only |
| `git diff --check` | **PASS** |

## Acceptance matrix

| Gate | Status | Evidence / limitation |
| --- | --- | --- |
| Actual option prices only | **PASS** | Source allow-list rejects modelled/delta-derived prices |
| Exact session mapping and completeness | **PASS** | Two complete 75/75/75 synchronized sessions |
| Historical research persistence | **PASS** | Versioned SQLite app-state snapshots and CSV endpoint |
| Staged parameter comparison | **PASS** | 18 controlled mode/tolerance comparisons |
| Chronological validation | **BLOCKED** | Only two independent sessions; status is INSUFFICIENT_DATA |
| 20/60/120-session research target | **BLOCKED** | More actual historical expired-option data is not present locally |
| Forward archive readiness | **PASS** | Existing worker, mapping and recovery paths remain in place |
| Research isolated from execution | **PASS** | No orders/fills/positions created by research |
| Active runtime loaded Phase 6 | **DEFERRED** | Current worker is healthy/authenticated but predates the Phase 6 source edits; requires an operator-approved reload |
| Live trading readiness | **BLOCKED BY SAFETY** | PAPER, disarmed, kill switch and live trading disabled |
