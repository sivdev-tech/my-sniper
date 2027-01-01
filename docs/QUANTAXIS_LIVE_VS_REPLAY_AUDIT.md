# QuantAxis Live versus Historical Replay Audit

Status: **PASS for discrepancy classification; no freshness gate was weakened.**

## Summary

The live worker recorded zero Fund Flow confirmations while historical replay generated six S3 confirmations and five mode-specific eligible entries. This is not evidence that the archived replay was executable live at those moments. The live path fail-closed on stale/non-broker data and authentication/freshness checks; the replay path consumed completed candles from the final SQLite archive.

## Evidence matrix

| Check | Live worker | Historical replay | Classification |
|---|---|---|---|
| Session data | 245 connection failures, 217 restorations, 1 data-quality block | 75/75 synchronized NIFTY, CE and PE candles | Live data unavailable/stale at many evaluations |
| Fund Flow events | 0 | 6 S3 confirmations; 5 eligible entries across modes | Replay-only information for the archived run |
| Option mapping | Intended exact pair `NSE_FO\|44014` / `NSE_FO\|44042` | Same exact pair, expiry 2027-01-05, strike 25300 | PASS; no mapping defect found |
| Candle timing | Worker required fresh completed broker candles | Replay passed completed historical timestamps without wall-clock staleness | Timing/availability mismatch |
| Authentication | Repeated auth/freshness failure reasons in observation logs | Local archive readable | Data unavailable, not a strategy rejection |
| Deduplication | 3 event rows, 2 unique live setups after category reconciliation | Replay signals are timestamped and mode-scoped | No duplicate-driven Fund Flow loss found |
| Session preparation | Preparation record exists | Replay used exact archived preparation inputs | PASS for replay; live availability at each decision remains unresolved |

## Missed-opportunity classification

| Replay event | Result | Live/replay classification |
|---|---|---|
| 09:30 PE S3 | Rejected because the move was already extended beyond L1 | Strategy rejection; not a missed valid trade |
| 12:50 CE S3 → 12:55 entry | Accepted by Aggressive/Balanced; stopped | Live data unavailable/stale; replay-only candidate |
| 13:20 CE S3 → 13:25 entry | Accepted by Aggressive/Balanced; stopped | Live data unavailable/stale; replay-only candidate |
| 13:45 PE S3 → 13:50 entry | Rejected by Aggressive/Balanced cooldown; accepted by Conservative; stopped | Strategy rejection in two modes; replay-only candidate in Conservative |

The persisted Fund Flow opportunity record for 1 January was empty because its audit rows were invalidated by “Blocked: one or more synchronized candles are stale.” The worker ran after the session using wall-clock freshness, whereas the historical replay explicitly evaluated completed candle times. That difference explains why the archive could later produce signals without proving they were available to the live worker.

## Worker health and timing

The session was finalized, archived with 75 synchronized bars, and reported. The inspected scheduler contains completed preparation, observation, archive and report jobs. No completed 20:05 forecast run was evidenced. The live observation log shows repeated stale option-candle, fresh-broker-quote and underlying `yahoo_live` fail-closed reasons. No restart gap or worker-down interval was proven beyond these connection failures; classify a specific outage as **unresolved**, not inferred.

## Root cause and remedy boundary

The primary discrepancy is **live data availability/freshness plus wall-clock recovery timing**, not an incorrect exact instrument mapping or a weak freshness gate. The supported remedy is to preserve fail-closed behavior and separately improve observability/recovery so a completed historical candle is not silently conflated with a fresh live quote. No code change or configuration weakening was made in this audit.

## PASS / FAIL / BLOCKED

- Exact monitored mapping: **PASS**.
- Final archive completeness: **PASS**.
- Live Fund Flow capture: **FAIL for the session**; zero events.
- Explanation of every replay candidate: **PASS**, with live availability classified rather than guessed.
- Proving that each signal was available in real time: **BLOCKED** by missing timestamped live quote evidence and authentication history.
