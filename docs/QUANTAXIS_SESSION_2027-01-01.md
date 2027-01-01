# QuantAxis Full-Session Audit — 1 January 2027

Status: **PASS for data recovery and safety controls; BLOCKED for broad strategy profitability claims.**

## Executive summary

The final local SQLite archive contains the complete NIFTY Fund Flow monitored pair for 09:15–15:25 IST: 75 exact five-minute slots for spot, `NSE_FO|44014` (25300 CE) and `NSE_FO|44042` (25300 PE). There are no duplicate timestamps, invalid OHLC rows, or missing timestamps in that exact pair. The persisted daily report also records 75 synchronized bars.

QuantAxis captured three live `sniper_dual_side` confirmation events, but two are the same BANKNIFTY setup emitted under two categories. The unique live opportunity count is therefore two: one BANKNIFTY PE setup and one NIFTY50 PE setup. No Fund Flow live event was recorded. The live worker also recorded 245 in-session connection-failure events, 217 restorations and one data-quality block; stale or non-broker data was fail-closed.

The historical Fund Flow replay found six S3 confirmations and five eligible hypothetical entries. The five entries were two CE trades in Aggressive/Balanced research and one PE trade in Conservative research, with overlapping mode results intentionally kept separate. Every eligible trade stopped. The adjusted one-lot result is **-₹1,766.75 for Balanced** and **-₹884.38 for Conservative** after brokerage, adverse slippage and estimated statutory charges. Aggressive is marked unsupported for actual execution because no timestamped intrabar tick evidence exists; its OHLC-only result is retained as research-only.

No actual paper fills, new orders, live trades or financial-ledger mutations were created by this audit. The system remained PAPER, disarmed, live trading disabled and observation enabled. The final persisted report shows `killSwitch=false`, so the requested “kill switch active” condition is **FAIL** even though automatic execution stayed disarmed.

## Preparation and contract validation

| Input | Verified value | Evidence |
|---|---:|---|
| Previous close | 25,309.90 | `data/snipper-records.json`, NIFTY50:2027-01-01 |
| Fund Flow | 25,300 | persisted forecast record |
| Reference 25400 CE | ₹70.85 | persisted forecast record |
| Reference 25200 PE | ₹96.30 | persisted forecast record |
| Premium SNIPPER | ₹83.575 | `(70.85 + 96.30) / 2` |
| H1 / H2 | 25,383.575 / 25,321.8214325 | `snipper_2611` |
| L2 / L1 | 25,278.1785675 / 25,216.425 | `snipper_2611` |
| Opposite threshold | ₹91.575 | SNIPPER + 8 |
| Monitored CE / PE | `NSE_FO|44014` / `NSE_FO|44042` | expiry 2027-01-05, strike 25300 |
| Lot size / tick | 65 / 5 | persisted contract mapping |

The replay used only the Fund Flow formula. Hybrid levels were not mixed into the replay. The source contains an explicit formula-identity separation and the regression suite includes a Hybrid-versus-Fund-Flow display test. The reported screenshot discrepancy (Hybrid H2 25,345.48 / L2 25,254.52 while Fund Flow was selected) remains a **UI consistency finding to verify in the next browser pass**; it is not used in this audit’s execution or replay levels.

## Session data audit

| Dataset | Slots | Missing | Duplicates | Invalid OHLC | Result |
|---|---:|---:|---:|---:|---|
| NIFTY spot | 75 | 0 | 0 | 0 | PASS |
| 25300 CE | 75 | 0 | 0 | 0 | PASS |
| 25300 PE | 75 | 0 | 0 | 0 | PASS |
| BANKNIFTY spot | 75 | 0 | 0 | 0 | PASS, 39 zero-volume rows |
| BANKNIFTY exact monitored pair (`56527`/`56530`) | 75 / 75 | 0 | 0 | 0 | PASS |

The exact NIFTY pair starts at 09:15 IST and ends at 15:25 IST. The final NIFTY spot row has OHLC data but zero volume; it is retained as a quality warning, not treated as a fabricated option candle. The monitored options have non-zero volume across the session.

The earlier “14 active-window versus 19 raw synchronized timestamps” discrepancy is explained by comparing partial live-window snapshots with the final archived session. The final archive is the authority: 75 timestamps, one row per instrument per slot, with SQLite primary-key deduplication. No duplicate or synthetic candle remains in the final pair.

## Market behaviour, without look-ahead

- Opening gap: 25,206.30 versus the 25,309.90 previous close, approximately **-103.60 points / -0.41%**.
- Morning bearish move: the session low was **25,138.80** before recovery.
- Recovery: spot later reclaimed the 25,278.1786 L2 region and reached the Fund Flow/H2 band.
- H2 interaction: the spot high reached **25,339.95**, above H2 but below H1; the move was followed by rejection and a sharp 13:30 candle low of 25,277.45.
- Afternoon reversal: the 13:30–13:50 sequence rejected the upper band and pushed below L2; the 13:50 PE replay entry was a subsequent breakdown/recovery setup and stopped under the conservative premium model.
- Close: final spot close was **25,293.15**, back inside the H2–L2 band and below the prior close.

Previous-session H1/H2/FF/L2/L1 values were available from the 31 December preparation. End-of-day current-session POC/VAH/VAL and current-session high/low were not used as earlier decision inputs. Any reaction statement above is based only on the completed candle available at that timestamp.

## Live observation versus historical replay

| Category | Result |
|---|---|
| A. Live worker observations | 3 confirmed event rows; 2 unique setups after duplicate-category reconciliation; 245 connection failures, 217 restorations, 1 data-quality block |
| B. Historical replay | 6 Fund Flow S3 confirmations; 5 eligible next-candle entries across mode-specific research runs |
| C. Actual paper execution | 0 new orders, 0 new fills, 0 new paper trades |

These categories are not merged. The Fund Flow opportunities were historical discoveries unavailable as live Fund Flow events. The worker’s missing opportunities are attributable to repeated stale/non-broker quote blocks and the absence of a live Fund Flow confirmation event, not to a paper fill rejection.

## Scheduler and safety audit

| Job | Evidence | Result |
|---|---|---|
| Session finalization | `2027-01-01:session_finalize:15:30` COMPLETED | PASS |
| Candle archive | `2027-01-01:archive:15:50` COMPLETED; 75 synchronized bars | PASS |
| Daily report | `2027-01-01:daily_report:16:00` COMPLETED | PASS |
| Next-session forecast | No completed 20:05 run is present in the inspected Jan 1 run list | BLOCKED / not evidenced |
| Telegram | disabled by monitoring settings; no trading order message was sent | PASS |

The persisted worker state is PAPER, `armed=false`, `killSwitch=false`, `liveTradingEnabled=false`, monitoring-only. The SQLite ledger shows no new audit-created orders or fills. The regression baseline is preserved at **144/144 PASS**. Live execution remains blocked by `armed=false` and `liveTradingEnabled=false`, but the kill-switch setting should be restored before the next paper session.

## Evidence disposition

- Data recovery: **PASS**
- Exact Fund Flow preparation: **PASS**
- No-lookahead completed-candle replay: **PASS**
- Aggressive intrabar mode: **BLOCKED** without timestamped tick evidence
- Broad multi-strategy comparison: **BLOCKED** because this audit run has no validated, strategy-specific replay ledger for every requested strategy
- One-lot Fund Flow research result: **PASS as retrospective research, not a live performance result**
- Kill switch active: **FAIL**; final report persisted `killSwitch=false`
- Continued paper testing: **YES, with the current safety gates; not ready for live trading**
