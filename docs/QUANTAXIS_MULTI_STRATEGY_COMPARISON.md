# QuantAxis Multi-Strategy Comparison

Status: **PASS for capability classification; BLOCKED for unsupported exact option-premium profitability comparisons.**

| Registered strategy | Research implementation | Exact CE/PE premium reconstruction | Status |
|---|---|---|---|
| Fund Flow Opposite Premium Sniper | `evaluateFundFlowOppositePremium` + Phase 3 replay | Yes, when exact synchronized broker candles and mapping exist | PASS for 3 sessions |
| Premium Dual-Side Sniper | `analyzeSniperPair` + position manager | Yes for synchronized broker candles; live quote freshness required | PARTIAL; no January 1 Fund Flow-equivalent live fills |
| Spot Trend Sniper | `runStrategyAnalysis` | No validated exact option replay ledger in this audit | BLOCKED |
| VWAP ORB | `runStrategyAnalysis` | No validated exact option replay ledger in this audit | BLOCKED |
| HLC Fundflow | `detectHlcSignals` / `replayHlcSetups` | Spot signals exist; exact option premiums not reconstructed for all sessions | BLOCKED for premium P&L |
| HLC rejection | `detectHlcSignals` / `replayHlcSetups` | Same limitation | BLOCKED for premium P&L |
| Order Blocks | `runStrategyAnalysis` | No validated exact option replay ledger in this audit | BLOCKED |
| Candlestick patterns | `detectCandlePatterns` | Spot pattern classification only; no exact option ledger | BLOCKED |
| Previous-session level reactions | research hypothesis using causal levels | Not yet persisted as a full exact option ledger | BLOCKED |

No estimated delta-based P&L is presented as actual option performance. The only supported exact option comparison remains the Fund Flow research output for the three synchronized sessions. Hybrid and Fund Flow formula identities remain separate.

## Risk comparison boundary

All supported Fund Flow comparisons use one whole lot, ₹1,00,000 starting capital in the research configuration, ₹30 per order, ₹0.10 adverse slippage, and the same stop/target contract. The January 1 adjusted statutory estimates remain in the earlier loss and optimization reports; unsupported strategies are not assigned fabricated win rate, profit factor, expectancy or drawdown.

## Promotion decision

No strategy is promoted. Fund Flow Conservative is smaller-loss on January 1 and stronger over the three development sessions, but the sample is too small and development-biased. The correct next step is forward observation archives, not activation.
