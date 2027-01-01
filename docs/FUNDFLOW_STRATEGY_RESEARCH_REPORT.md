# Fund Flow Strategy Research Report

## Executive conclusion

NiftyDesk has two complete, exact option-premium sessions available locally:
30 December 2026 and 31 December 2026. The current evidence is useful for
debugging lifecycle behavior, PE/CE mapping and cost accounting, but it is not
large enough to select a robust parameter set or claim profitability.

The research path uses actual persisted option candles and the existing Fund
Flow Opposite Premium Sniper evaluator. It does not use the old Backtest page's
delta-scaled option estimate for this report.

## Dataset and preparation

Each session uses its persisted historical preparation and exact opaque broker
keys. Dec 30 uses monitored strike 25300 and Dec 31 uses monitored strike
25100, both with the persisted 5 January 2027 expiry and 65-unit lot size.
Dec 30 combines actual live-capture candles for the beginning of the session
with historical broker candles for the remainder; Dec 31 is historical broker
data. This is a provenance merge, not a price reconstruction.

| Session | Completeness | Retrospective regime label | Primary use |
| --- | ---: | --- | --- |
| 30 Dec 2026 | 100% | Bearish trend | Development/replay |
| 31 Dec 2026 | 100% | High volatility | Development/replay |

The regime labels are calculated after the session for analysis only. They are
not passed into the entry evaluator and cannot leak future information into an
earlier decision.

## Controlled research matrix

The first staged search varies only confirmation mode and opposite-premium
tolerance. The default stop/target and cost assumptions remain fixed. The
engine records every tested configuration, dataset version, strategy version,
trade ledger and rejection reason. It does not optimize over the full stop,
target, reversal and sizing space with two sessions.

| Mode | Tolerance 0 | Tolerance 3 | Tolerance 5 | Tolerance 8 | Tolerance 10 | Tolerance 15 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Aggressive | ₹3,734.75 / 4 trades | ₹4,456.25 / 4 | ₹3,603.25 / 5 | ₹2,750.25 / 6 | ₹2,969.75 / 7 | ₹2,116.75 / 8 |
| Balanced | ₹3,734.75 / 4 trades | ₹4,456.25 / 4 | ₹3,603.25 / 5 | ₹2,750.25 / 6 | ₹2,969.75 / 7 | ₹2,116.75 / 8 |
| Conservative | ₹7,254.25 / 2 trades | ₹7,975.75 / 2 | ₹7,975.75 / 2 | ₹7,122.75 / 3 | ₹6,269.75 / 4 | ₹5,416.75 / 5 |

These are hypothetical net values after the configured estimated order costs
and slippage. They are not broker statements and are not a forecast.

## Findings and limitations

1. The result is highly sample-sensitive. A two-session comparison cannot
   support train/validation/holdout separation or uncertainty estimates.
2. Conservative confirmation produced fewer trades and a higher observed
   sample result, but that is not evidence of a durable edge.
3. PE activity is sparse in this sample. The engine preserves PE opportunities
   and rejection reasons; it does not force symmetry by manufacturing PE fills.
4. Five-minute OHLC cannot determine intrabar order. Stop-first resolution is
   intentionally conservative, and aggressive intrabar behavior is marked
   unsupported rather than presented as exact.
5. Expired-option history beyond the two persisted sessions is not available
   in the local archive. The application therefore needs forward collection to
   reach the 20/60/120-session research targets.

## Forward research protocol

For each future completed session, the worker should persist the pre-session
preparation, exact reference and monitored mappings, spot/CE/PE five-minute
candles, completeness and missing timestamps, strategy transitions, confirmed
and rejected opportunities, and hypothetical outcomes. Incomplete sessions
remain visible but are excluded from the primary comparison. Research remains
separate from canonical paper execution.

## Safety conclusion

Phase 6 did not create orders, fills or positions, did not send Telegram, did
not change the Snipper formula, did not restart the service and did not deploy.
The current read-only broker status is Upstox `AUTHENTICATED`, while the active
backend process still predates the Phase 6 route edits. The active safety state
remains PAPER, `armed=false`, `killSwitch=true`, `acceptAllSignals=false` and
`liveTradingEnabled=false`.
