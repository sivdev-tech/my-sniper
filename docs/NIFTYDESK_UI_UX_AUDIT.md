# NiftyDesk PRO — UI/UX & Data Consistency Audit

## Scope & Evidence Grounding
This audit was grounded directly in the workspace source files, read-only inspection of `data/niftydesk.sqlite`, `data/snipper-records.json`, and existing test suites.

Note: The 13 screenshot attachments referenced in the redesign brief were not present in the session payload; every root cause documented below was verified directly in code and data.

## Key Root Causes Identified

### 1. Terminal Chart Crushed / Blank Appearance
- **Cause**: In `src/components/GrowwTerminal.tsx`, `<FundFlowPhase3Panel compact />` and the dark `DECISION MAP` section stacked vertically above the chart flex container inside a fixed-height viewport (`h-[calc(100vh-60px)]`), consuming ~240px+ of height before the chart mounted. Additionally, the `ResizeObserver` did not trigger `fitContent()` on the first transition from `0×0` to positive container dimensions.
- **Fix**: Moved strategy preparation details into a collapsible bottom **Strategy & Levels** drawer (collapsed to a compact 32px bar by default) and fixed a JSX nesting error where the drawer sat inside the `h-8` time-range footer row. Added `fittedOnce` handling in `ResizeObserver` and an explicit honest empty state when candle data is unavailable.

### 2. Strategy & Formula Conflation
- **Cause**: The Terminal `FF OPP` strip previously read `trackedSnipper`, which followed the user's `localStorage` formula selection (e.g., `hybrid_2611`) rather than strictly using `snipper_2611` (+8 threshold), and merged `POC / SNIPPER` into one ambiguous label.
- **Fix**: Added `src/engine/strategyDisplay.ts` (`buildFundFlowOppositeDisplay` strictly bound to `fundflow_opposite_premium_sniper_v1` / `snipper_2611` / `+8` threshold; `buildFormulaLevelDisplay` carries explicit formula identity). Separated `Spot`, `Spot FF`, `Prem SNIPPER`, `H1`, `H2`, `L2`, `L1`, `POC`, and `Formula`.

### 3. Persisted Preparation Record vs. Monitored Contract Mapping
- **Finding**: `data/snipper-records.json` (69-record array) contains `NIFTY50:2027-01-01` (`inputDate: 2026-12-31`, `expiry: 2027-01-05`, `fundFlow: 25300`, `ce: 70.85`, `pe: 96.3`, `close: 25309.9`). Under `snipper_2611`: `SNIPPER = 83.575`, `H1 = 25383.575`, `H2 = 25321.8214325`, `L2 = 25278.1785675`, `L1 = 25216.425`, opposite threshold `(+8) = 91.575`.
- **Cause**: `data/niftydesk.sqlite` `monitored_contract_pairs` had `0` rows, causing the panel to falsely imply no preparation existed.
- **Fix**: Updated `FundFlowPhase3Panel.tsx` to honestly report that the preparation record exists while CE/PE monitored contract mapping is pending scheduled validation.

### 4. Mixed Order, Position & Performance Ledgers
- **Finding**: Read-only SQLite inspection showed:
  - `paper_orders`: 4 rows (canonical SQLite execution coordinator, `filled`)
  - `fills`: 4 rows
  - `positions`: 2 closed rows (`algo-2b6d739f`, `algo-5732d10d`)
  - `app_state` (`algo`): 2 closed legacy positions, `mode: paper`, `armed: false`, `killSwitch: true`
  - Browser `localStorage` (`manualPaperOrders`) is completely independent.
- **Fix**: Strictly separated all 4 ledgers in `BrokerOrdersView.tsx`, `BrokerPositionsView.tsx`, and `PerformanceView.tsx`. Added explicit `Live MTM Unavailable` display (never `₹0.00`) whenever open positions lack fresh live broker quotes.

### 5. Signal Ledger & Guide Accuracy
- **Signals**: Separated **all-signal outcome rate** from **decisive win rate** (`Wins / (Wins + Losses)`), separated spot trigger points from measured option-premium P&L, and flagged historical unresolved signals with `Session ended — exit unavailable`.
- **Guide**: Replaced external image references with inline vector diagrams enforcing exact `H1 → H2 → Fund Flow (FF) → L2 → L1` ordering, documented `fundflow_opposite_premium_sniper_v1` (`snipper_2611`, `+8`), preserved English + Telugu guidance, and removed misleading "switch to Live" claims.

### 6. External / Environment Items (Unchanged by UI Redesign)
- `UPSTOX_REDIRECT_URI` points to an older preview host URL.
- Upstox daily access token is expired (`TOKEN_EXPIRED` / HTTP 401), causing live quotes and `/api/gift-nifty/overview` (HTTP 503) to report unavailable honestly.
- `.git` is not initialized in this container snapshot, so `git diff --check` cannot be executed here.
- Backend `algoEngine.ts`, trading formulas in `src/engine/snipper.ts`, `.env`, and SQLite database records were preserved untouched.
