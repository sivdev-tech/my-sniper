# QUANTAXIS Open Paper Position Audit

Audit date: 2027-01-01 (IST)  
Canonical ledger counts: 7 orders, 7 fills, 5 positions, 0 execution intents.

## Open positions

All three open positions are the same NIFTY option contract, entered through the durable manual paper coordinator:

| Position | Instrument / expiry | Side | Entry IST | Qty / lot | Entry premium | Capital deployed | Last archived close | Marked unrealized P&L* | Source |
|---|---|---|---|---:|---:|---:|---:|---:|---|
| `paper-7836…:position` | NIFTY 05 Jan 25300 Put / 2027-01-05 | PE | 11:30:05 | 65 / 65 | ₹120.85 | ₹7,855.25 | ₹112.20 | -₹562.25 | MANUAL, UPSTOX_LIVE at entry |
| `paper-8345…:position` | NIFTY 05 Jan 25300 Put / 2027-01-05 | PE | 11:30:08 | 65 / 65 | ₹120.80 | ₹7,852.00 | ₹112.20 | -₹559.00 | MANUAL, UPSTOX_LIVE at entry |
| `paper-1205…:position` | NIFTY 05 Jan 25300 Put / 2027-01-05 | PE | 11:30:09 | 65 / 65 | ₹121.15 | ₹7,874.75 | ₹112.20 | -₹581.75 | MANUAL, UPSTOX_LIVE at entry |

Total deployed capital is ₹23,582.00. The non-executable archived-close mark is -₹1,703.00 before any exit costs.

\* The ₹112.20 value is the final persisted 15:25 IST `HISTORICAL_BROKER` candle for `NSE_FO|44042`. It is an informational closing mark only. It was not used to create or simulate an exit, and the canonical position records remain unchanged at entry price with realized P&L ₹0.

## Stops, targets and product type

- No stop-loss or target is present in the canonical payload for these manual paper positions.
- The payload identifies `strategyId=manual_option_chain`, `mode=MANUAL_PAPER`, `source=MANUAL`, and `provenance=PHASE4_COORDINATOR`.
- An explicit exchange product type (MIS/NRML) is not persisted in the canonical manual-paper record, so it cannot be asserted from evidence.
- The positions are not automatic Algo Desk positions. The session-finalize/auto-square-off path applies to the legacy automatic Algo state, not these manual canonical positions.

## Assessment

The positions remain open because they were manual paper entries and the canonical manual-paper workflow requires an explicit fresh-broker-quote exit. This is consistent with the current implementation and avoids using a stale quote after market close. The absence of an explicit product type and of a manual-position session policy is an operational gap, not a basis for silently closing positions.

No position was closed, modified, deleted, or re-marked during this audit.
