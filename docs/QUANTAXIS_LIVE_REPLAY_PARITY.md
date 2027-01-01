# QuantAxis Live / Replay Parity

Status: **PASS for deterministic prefix semantics; BLOCKED for a live Upstox end-to-end run without authenticated access and an approved service restart.**

## Deterministic contract

The new `completedSynchronizedCandlePrefix` seam accepts Spot, CE and PE candles plus an `asOfSeconds` timestamp. It intersects instrument timestamps, keeps only bars whose five-minute interval has completed, sorts them chronologically, and returns the identical prefix for all three legs. The Fund Flow evaluator receives that prefix and the explicit completed-candle set.

No future candle is exposed. A missing CE or PE timestamp removes that synchronized time. Recovered historical candles are observations only and cannot create delayed entries.

## January 1 parity evidence

| Item | Replay | Live worker | Result |
|---|---|---|---|
| Exact NIFTY monitored pair | `NSE_FO|44014` CE / `NSE_FO|44042` PE | Same identity required by mapping | PASS |
| Completed-session archive | 75/75/75 | final archive 75 synchronized | PASS |
| Fund Flow signals | six S3 confirmations in retrospective mode runs | zero live Fund Flow events | Session FAIL, explanation documented |
| Candidate timing | next exact option candle | only fresh/current-session data accepted | PASS by contract |
| Stale or missing data | rejected | rejected | PASS |
| Duplicate suppression | stable event/opportunity IDs | persisted event IDs | PASS |

The previous live/replay discrepancy had two concrete implementation contributors: the live path could inspect the wrong session because it passed the prior reference `inputDate`, and historical candles were evaluated against wall-clock staleness instead of a chronological completed prefix. The WebSocket fallback also stopped while a quiet socket still reported `live`.

## Failure simulations covered by the design

- Authentication failure: observation blocks before broker candles are accepted.
- Stale quote: freshness remains false and the strategy gate rejects it.
- Missing CE/PE candle: synchronized-prefix intersection removes the bar.
- Reconnect: quiet WebSocket no longer disables REST fallback.
- Delayed recovery: recovered bars can populate the archive, but no old signal is converted into a current entry.
- Duplicate scan: deterministic event ID and durable insert prevent duplicate events.

The unit suite includes a regression proving that a future candle and an unsynchronized PE candle are excluded from the prefix. A full authenticated live-feed simulation remains **BLOCKED**.
