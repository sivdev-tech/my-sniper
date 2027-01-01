# Fund Flow Opposite Premium Sniper v1

Status: Phase 1 research and observation only  
Strategy ID: `fundflow_opposite_premium_sniper`  
Version: `1.0.0`

## Purpose

This strategy is an option-buyer confirmation model. It uses the previous completed index close to establish the Fund Flow center, uses two exact reference contracts to calculate the premium SNIPPER value, and then watches a separate exact CE/PE pair at the Fund Flow strike. A signal is valid only when the index level and opposite-premium momentum agree.

It does not create orders, fills, positions, Telegram trading alerts, or historical ledger changes in Phase 1.

## Authoritative preparation

For a previous close `C`:

```text
Fund Flow = nearest 100-point level from C
Reference CE strike = Fund Flow + 100
Reference PE strike = Fund Flow - 100
Premium SNIPPER = (Reference CE close + Reference PE close) / 2
H1 = Fund Flow + Premium SNIPPER
H2 = Fund Flow + Premium SNIPPER × 0.2611
L2 = Fund Flow - Premium SNIPPER × 0.2611
L1 = Fund Flow - Premium SNIPPER
```

All values are stored at full precision. The preparation stores the formula ID/version, input date and timestamp, source, previous close, exact reference prices, exact reference keys, monitored strike/expiry/keys, tolerance, and derived levels.

For the persisted 31 December NIFTY50 preparation:

| Input | Value |
| --- | ---: |
| Previous close | 25,078.65 |
| Fund Flow | 25,100 |
| Reference CE / PE | 25,200 / 25,000 |
| Reference premiums | 120 / 98.15 |
| Premium SNIPPER | 109.075 |
| H1 / H2 | 25,209.075 / 25,128.4794825 |
| L2 / L1 | 25,071.5205175 / 24,990.925 |

The reference contracts are not the monitored contracts. The monitored pair is CE/PE at the Fund Flow strike, resolved independently from authoritative Upstox metadata. There is no dynamic ATM substitution.

## Opposite-premium rule

The default tolerance is 8 points, with no lower boundary. Therefore, for a 109.075 premium SNIPPER, an opposite premium of 115, 109, 95 or 60 qualifies when it is falling; 118 does not.

- CE setup: the spot breaks/retests H2, the monitored CE closes above its prior close, and the monitored PE closes below its prior close and is at or below `SNIPPER + tolerance`.
- PE setup: the spot breaks/retests L2, the monitored PE closes above its prior close, and the monitored CE closes below its prior close and is at or below `SNIPPER + tolerance`.
- The threshold alone never generates a signal.
- A same-side premium crossing above SNIPPER is not required by this strategy.
- Spot, CE and PE candles must share the same timestamp and be fresh.

## Setups and state machine

| ID | Setup | Buyer side |
| --- | --- | --- |
| S1 | H2 bullish breakout | CE |
| S2 | L2 bearish breakdown | PE |
| S3 | H2/L2 retest continuation | Symmetric |
| S4 | Failed H2 bearish reversal | PE |
| S5 | Failed L2 bullish reversal | CE |
| S6 | Inside H2–L2 directional research setup | Symmetric |

Every evaluation records the predicates, threshold, observed values and reason. State transitions are explicit: `WAITING → APPROACHING → PROVISIONAL → CONFIRMED`, with `INVALIDATED` or `EXPIRED` terminal outcomes. Identical setup/time/side signals are deduplicated by their deterministic ID.

Confirmation modes:

- `AGGRESSIVE`: provisional observation only; OHLC history cannot reconstruct an intrabar entry.
- `BALANCED`: completed synchronized 5-minute candle.
- `CONSERVATIVE`: completed candle plus the subsequent selected-premium close holding the setup.

## Targets and risk

The signal carries a level registry available at evaluation time. The primary CE target is H1 and the primary PE target is L1; H2/L2 are the invalidation references. Prior high/low/POC/VAH/VAL, five-day profile levels and intraday swings may be added only when they were actually available at the signal timestamp. Spot levels and option-premium targets remain separate. Signals below the configured minimum risk/reward are rejected.

No conversion from spot points to option-premium points is assumed. Any future paper/live execution requires an independent option-price risk model, fresh bid/ask, central risk approval, duplicate protection and the existing safety gates.

## Safety boundary

Phase 1 remains PAPER, disarmed, kill switch active, `acceptAllSignals=false`, and `liveTradingEnabled=false`. This strategy is never passed to the existing auto-execution loop. Missing metadata, missing candles, stale data and incomplete sessions remain blocked rather than estimated.
