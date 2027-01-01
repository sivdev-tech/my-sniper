# QuantAxis Real-Money-Equivalent P&L — 1 January 2027

This is a retrospective research simulation only. It is not a broker statement, paper execution record or trading recommendation. No orders were created.

## Method

- Source: persisted SQLite `monitoring_candles`, exact Upstox broker candles.
- Session: 09:15–15:25 IST, 75 completed five-minute bars.
- Contracts: NIFTY 25300 CE `NSE_FO|44014`, 25300 PE `NSE_FO|44042`, expiry 5 January 2027.
- Entry: next eligible exact option candle open after a completed-candle signal.
- Stop: configured Fund Flow H2/L2 invalidation translated to the option premium stop by the existing replay engine.
- Tie-break: stop first when a bar contains both stop and target.
- Size: one whole NIFTY lot, 65 units; no fractional lots or simultaneous positions.
- Costs: ₹30 per order, ₹0.10 adverse slippage per side, plus estimated NSE option charges using the repository’s documented model: exchange 0.03553%, SEBI ₹10/crore, stamp duty 0.003% on buy, STT 0.15% on sell, and 18% GST on brokerage/exchange/SEBI charges.

The existing Phase 3 replay reports brokerage plus slippage in `estimatedCostsRs` but does not include statutory charges. This audit adds the statutory estimate separately and recalculates adjusted net P&L. Broker rounding may differ.

## Fund Flow mode comparison

| Mode | Raw signals | Eligible trades | CE | PE | Wins | Losses | Gross P&L | Brokerage + slippage | Statutory estimate | Adjusted net P&L | Max drawdown |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Aggressive | 6 | 2 | 2 | 0 | 0 | 2 | -₹1,560.00 | ₹146.00 | ₹60.75 | -₹1,766.75 | ₹1,766.75 |
| Balanced | 2 | 2 | 2 | 0 | 0 | 2 | -₹1,560.00 | ₹146.00 | ₹60.75 | -₹1,766.75 | ₹1,766.75 |
| Conservative | 1 | 1 | 0 | 1 | 0 | 1 | -₹780.00 | ₹73.00 | ₹31.38 | -₹884.38 | ₹884.38 |

Aggressive is not supported as an actual execution result: the repository has OHLC candles but no timestamped tick evidence for intrabar fills. Its row is an OHLC-only approximation and is clearly marked as such. Balanced and Conservative use completed-candle confirmation and next-candle execution.

## Trade ledger summary

The complete ledger is exported in `QUANTAXIS_TRADE_LEDGER_2027-01-01.csv`.

| ID | Mode | Side | Signal | Entry | Exit | Entry premium | Exit premium | Stop | Gross | Total costs incl. statutory | Adjusted net | Exit |
|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---|
| FF-A1 | Aggressive | CE | 12:50 | 12:55 | 12:55 | ₹138.90 | ₹126.90 | ₹126.90 | -₹780.00 | ₹103.71 | -₹883.71 | STOP |
| FF-A2 | Aggressive | CE | 13:20 | 13:25 | 13:30 | ₹134.55 | ₹122.55 | ₹122.55 | -₹780.00 | ₹103.04 | -₹883.04 | STOP |
| FF-B1 | Balanced | CE | 12:50 | 12:55 | 12:55 | ₹138.90 | ₹126.90 | ₹126.90 | -₹780.00 | ₹103.71 | -₹883.71 | STOP |
| FF-B2 | Balanced | CE | 13:20 | 13:25 | 13:30 | ₹134.55 | ₹122.55 | ₹122.55 | -₹780.00 | ₹103.04 | -₹883.04 | STOP |
| FF-C1 | Conservative | PE | 13:45 | 13:50 | 13:55 | ₹143.25 | ₹131.25 | ₹131.25 | -₹780.00 | ₹104.38 | -₹884.38 | STOP |

The two aggressive rows are not additional real trades; they are the same mode-specific research path represented separately from Balanced for comparison. The CSV carries both mode labels to make the comparison reproducible.

## Capital-constrained simulations

All eligible one-lot entries require less than ₹10,000 premium debit and less than the configured ₹10,000 per-trade risk cap. With only one position at a time, each capital tier accepts the same one-lot trades; no fractional lot or unlimited-capital assumption was used.

| Starting capital | One-lot baseline | Balanced adjusted net | Conservative adjusted net | Capital/risk rejection |
|---:|---:|---:|---:|---:|
| ₹25,000 | 65 units | -₹1,766.75 | -₹884.38 | 0 |
| ₹50,000 | 65 units | -₹1,766.75 | -₹884.38 | 0 |
| ₹1,00,000 | 65 units | -₹1,766.75 | -₹884.38 | 0 |
| ₹2,00,000 | 65 units | -₹1,766.75 | -₹884.38 | 0 |
| ₹5,00,000 | 65 units | -₹1,766.75 | -₹884.38 | 0 |

These figures are not produced for VWAP+ORB, Trend Pullback, Order Blocks, candlestick, HLC or Hybrid because a validated strategy-specific replay output was not available in the audited run. They are marked BLOCKED rather than inferred from Fund Flow trades.

## Strategy comparison and conclusion

| Strategy | Opportunities | Eligible | Net P&L | Status |
|---|---:|---:|---:|---|
| Fund Flow Opposite Premium Sniper — Balanced | 2 | 2 | -₹1,766.75 adjusted | PASS, retrospective |
| Fund Flow Opposite Premium Sniper — Conservative | 1 | 1 | -₹884.38 adjusted | PASS, retrospective |
| Fund Flow — Aggressive intrabar | 6 OHLC candidates | 2 approximation | -₹1,766.75 approximate | BLOCKED for actual mode |
| Dual-Side Premium Sniper | live: 2 unique confirmed | 0 paper fills | unavailable | BLOCKED for replay P&L |
| Trend Pullback / VWAP+ORB / Order Blocks / candlestick / HLC / Hybrid | not scored | not scored | unavailable | BLOCKED |

Best supported configuration today: **Conservative Fund Flow**, by smaller absolute loss, not by profitability. Worst supported configuration: **Balanced Fund Flow**, by larger drawdown. This is a one-session retrospective and does not establish an edge.

Maximum supported replay drawdown: **₹1,766.75** on the Balanced one-lot path. The live worker’s actual paper P&L remains **₹0**, because there were no paper fills.

## Evidence-based changes

1. Keep all execution disabled and continue paper/observation testing.
2. Preserve the exact session-scoped mapping and fail-closed stale-data behavior.
3. Add statutory-charge calculation to the Fund Flow Phase 3 ledger so its native `netPnlRs` agrees with the documented UI cost model.
4. Investigate the Hybrid overlay mismatch before relying on the chart for operator decisions.
5. Persist per-session historical replay outputs and tick evidence before judging Aggressive mode or comparing all strategies.

## Final readiness

QuantAxis is ready for continued **paper observation and research**, not live trading. The 144-test baseline remains intact. The P&L figures above are reproducible research outputs, not actual financial results.

