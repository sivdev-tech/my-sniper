# QUANTAXIS P&L Reconciliation — 2027-01-01

## Finding

The apparent corrected replay discrepancy was a route configuration defect, not a strategy or chronological-evaluator change. The research API read `metadata.ce.lot_size`, while the persisted verified contract metadata uses camelCase `lotSize`. The route therefore defaulted to one unit instead of the verified NIFTY lot size of 65.

The direct corrected evaluator, using the exact persisted 75 Spot / 75 CE / 75 PE candles, exact instrument keys, expiry, tolerance `+8`, and lot size 65, reproduces the previous native replay results. The UI’s misleading one-unit results were:

- Balanced: `-₹144.40`.
- Conservative: `-₹72.20`.

Those values are not valid lot-sized results and were not forced to match the old report.

## Reconciliation inputs

- Spot: `NSE_INDEX|Nifty 50`.
- Monitored CE: `NSE_FO|44014`.
- Monitored PE: `NSE_FO|44042`.
- Expiry: `2027-01-05`.
- Archive: 75 / 75 / 75 candles, 75 synchronized timestamps.
- Formula: `fundflow_opposite_premium_2611`, strategy version `1.0.0`.
- Research tolerance: `+8` points.
- Lot size: 65; lots: 1; quantity: 65.
- Stop model: underlying H2/L2 translated to option premium.
- Entry: next exact option candle open after a completed signal.
- Exit: stop-first on the same candle; no look-ahead; cooldown 3 bars.
- Native costs: ₹30 per order plus ₹0.10 adverse slippage per side.

## Trade-by-trade reconciliation

| Trade ID | Previous entry | Corrected entry | Previous exit | Corrected exit | Previous adjusted P&L | Corrected native P&L | Corrected adjusted P&L | Difference | Root cause |
|---|---|---|---|---|---:|---:|---:|---:|---|
| FF-B1 | 12:55 CE ₹138.90 | 12:55 CE ₹138.90 | 12:55 CE ₹126.90 | 12:55 CE ₹126.90 | -₹883.71 | -₹853.00 | -₹883.71 | ₹0.00 | None; identical eligible signal and stop |
| FF-B2 | 13:25 CE ₹134.55 | 13:25 CE ₹134.55 | 13:30 CE ₹122.55 | 13:30 CE ₹122.55 | -₹883.04 | -₹853.00 | -₹883.04 | ₹0.00 | None; identical eligible signal and stop |
| FF-C1 | 13:50 PE ₹143.25 | 13:50 PE ₹143.25 | 13:55 PE ₹131.25 | 13:55 PE ₹131.25 | -₹884.38 | -₹853.00 | -₹884.38 | ₹0.00 | None; identical conservative confirmation and stop |

The native corrected totals are Balanced `-₹1,706.00` and Conservative `-₹853.00`. Applying the prior documented statutory-charge model gives Balanced `-₹1,766.75` and Conservative `-₹884.38`.

The corrected chronological evaluator did not eliminate these three valid trades or change their timing. It did continue to reject invalid/duplicate PE opportunities for extension and cooldown reasons. The apparent discrepancy was entirely position sizing in the API route: 1 unit versus 65 units. No look-ahead, candle alignment, entry timing, stop execution, charge, duplicate-trade, accounting, or risk-limit defect was found in the lot-sized replay.

## Code correction and verification

The research route now accepts both persisted metadata spellings (`lotSize`/`lot_size` and `tickSize`/`tick_size`). A regression test protects the camelCase mapping. The source fix is built and verified but is not loaded by the running service because no additional restart was authorized.

Verification: 146/146 tests passing, TypeScript check passing, production build passing, and `git diff --check` passing.

Historical reports remain unchanged. The corrected reconciliation is versioned separately in this document.
