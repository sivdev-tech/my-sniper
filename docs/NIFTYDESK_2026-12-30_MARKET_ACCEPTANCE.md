# NiftyDesk 30 December 2026 market acceptance

**Review date:** 30 December 2026 (IST)  
**Result:** **blocked for real-market acceptance**. Existing state and partial session evidence were inspected; no orders were sent and no deployment was made.

## Executive result

- The SQLite record contains 13 five-minute NIFTY spot bars from 09:15 through 10:15 IST and several option-key series with 12 or 13 bars over that same window. A full session requires 75 bars. Exact metadata for the screenshot's 25300 CE/PE keys is absent, and there are no 25300/05-Jan instrument rows in SQLite. The complete 30 December three-instrument archive and full-session replay therefore cannot be produced from the evidence available in this checkout.
- One actual `LIVE_BROKER` Dual Sniper observation was persisted: **25450 PE, expiry 2027-01-05**, eligible at **10:05 IST**, reference level 113.425. It is not a 25300 contract trade. No paper order or fill was created. The saved daily report marks the opportunity unresolved, with MFE 6.80 and MAE 12.15, no target/stop touch, and null P&L.
- The saved 30 December reference calculation is a separate input pair: **25400 CE / 25200 PE**, expiry **2027-01-05**, SNIPPER value **113.425**. This is reference-calculation metadata, not the monitored contract pair. Screenshot values (PE 291.10/59.50/256.40, CE 329/73/83, target 121/144, stop 100/81) remain user-provided observations and are not treated as verified Upstox data.
- Monitoring began late at about **10:01 IST**. The remaining scheduled jobs through 16:10 IST were eventually recorded completed, with the afternoon jobs processed around 18:41 IST. The generated report itself states `complete:false`, `synchronizedBars:0`, and 75 missing synchronized bars.
- At the 19:09 IST inspection time, the 30 December 20:05 preparation job was still future-due and absent from `automation_jobs`; the latest durable 20:05 run is for 29 December and prepared the 30 December target. The worker PID recorded in SQLite was no longer running, so the 31 December forecast will not run unless the local worker is restarted. No claim is made that a fresh 31 December forecast ran.
- PAPER remains disarmed, the kill switch remains active, live trading remains disabled, and `acceptAllSignals` (Auto-Execute All) is now false.

## 1. Market data and completeness

The existing archive file `data/historical/sniper-nifty-2026-12-29.json` ends on 29 December; it is not a 30 December archive. The monitoring SQLite rows for 30 December contain:

| Series | Persisted 30 Dec bars | First | Last | Key / qualification |
| --- | ---: | --- | --- | --- |
| NIFTY spot | 13 / 75 | 09:15 IST | 10:15 IST | `NSE_INDEX|Nifty 50` |
| Option CE series | 12 or 13 each | 09:15 IST | 10:10 or 10:15 IST | `NSE_FO|44055`, `44086`, `56607`, `56617`; contract metadata not persisted |
| Option PE series | 12 or 13 each | 09:15 IST | 10:10 or 10:15 IST | `NSE_FO|44085`, `44090`, `56616`, `56618`; contract metadata not persisted |

The source column is `LIVE_BROKER`, but source tagging alone does not identify strike/expiry for the six unlabelled option series. A persisted event does identify key `NSE_FO|44090` as **25450 PE / 2027-01-05**. It does not identify a synchronized 25300 CE/PE pair. The report in `data/reports/monitoring/2026-12-30.json` reports 0 synchronized bars, 75 missing expected bars, two interruptions, and incomplete market data. No missing bars or premiums have been fabricated.

The local environment files contain Upstox configuration, but the independent read-only profile request from this inspection environment failed before an HTTP response (`TypeError`, network request unavailable). The local server was stopped, and no Vercel project named `my-sniper` or `NiftyDesk` was visible in the connected Vercel account. Consequently, I could not retrieve/backfill the complete session through Upstox or check deployment runtime evidence on Vercel. Current token validity is not inferred from stored configuration.

## 2. Dual Sniper replay

The persisted observation is not a completed-session replay:

| Item | Evidence |
| --- | --- |
| Confirmed setup | PE SNIPER reclaim, setup detected 10:00 IST; confirmed/entry eligible 10:05 IST; confirmation delay 300 s |
| Monitored contract | 25450 PE, key `NSE_FO|44090`, expiry 2027-01-05 |
| Opposite side | CE close 178.40, three-bar change -11.31%; the observation payload says momentum was weakening but not independently confirmed |
| Reference level / event targets | 113.425 / 140.65 / 156.95; invalidation 108.05 |
| Observed post-signal outcome | unresolved; MFE 6.80, MAE 12.15; no observed target or stop touch in the saved report |
| Orders, fills, P&L | none; report fields are null |

No eligible replay entry price, actual costs, completed trade exit, or complete-session MFE/MAE can be reported. The existing strategy engine's Aggressive, Balanced, and Conservative modes, fixed exits, break-even, trailing, and reversal approval were not replayed against the screenshot session because the exact synchronized data is incomplete. Existing synthetic tests cover those code paths; they are not evidence of 30 December outcomes. The 25300 screenshot movement is not attributed to this 25450 observation.

## 3. Contract synchronization and labels

The code's Premium Sniper input is derived from the saved daily SNIPPER record, while its monitored strike and exact option keys come from the selected option-chain row. The reference pair and monitored pair are therefore distinct concepts. The 30 December calculation's 25400 CE / 25200 PE reference inputs are consistent with the saved forecast record and the 113.425 reference value. The separate screenshot chart pair is 25300 CE/PE, while the panel is reported as 25100 CE/PE; exact chart/panel keys and timestamped screenshot state are not available in local SQLite to verify that mapping. The actual saved live observation used 25450 PE.

The strategy catalog now labels the spot-based strategy **Spot Sniper**; the pair analyzer is labeled **Premium Sniper**. Its monitored CE/PE strike and expiry are shown separately from reference input strikes, and readiness distinguishes blocked/loading/waiting states. Secondary stop/target/trigger and prior-session price-line axis badges are hidden while their lines remain, reducing stacked chart labels; primary level labels stay visible. Chart bars and crosshair timestamps shift to/from the same fixed IST offset; signal cards use the shared IST formatter. The monitoring session still shows zero synchronized bars; this is a data blocker, not proof that the screenshot's chart-to-signal mapping defect is fully resolved. Validate that mapping with a fresh authenticated exact-key session before acceptance.

## 4. Historical pattern signals

The previous pattern panel used each same-day underlying pattern timestamp but took its option entry premium from the current option-chain LTP. That made separate historical Shooting Star setups display one repeated latest premium. This is fixed: a pattern now requires the corresponding exact-contract option candle and uses the next candle's open as its replay-eligible premium. When the synchronized option candle is absent, no actionable historical premium is displayed. Each setup has a stable candle/contract-specific ID and shows setup and eligible-entry timestamps.

This code fix does not establish actual 30 December Shooting Star premiums; the needed 25300 exact-contract history is unavailable.

## 5. Automation and Telegram audit

- Persisted monitoring settings show `enabled:true`, `telegramEnabled:true`, updated at **10:01 IST**. The 30 December monitoring session started at **10:02 IST** and finalized at **18:41 IST**; the persisted 15:30 finalize and 16:00 report jobs were processed more than three and two hours late, respectively.
- The worker ran during market hours. Its durable job history shows 08:45 health, 09:00 calendar, 09:10 prepare, 09:15 observation start, and 09:20 first-candle jobs caught up at about 10:01–10:03 IST; entry cutoff, finalize, archive, report, and Telegram summary jobs were processed around 18:41 IST, 2.5–3.5 hours after their scheduled times. Thus the startup and morning observation window before about 10:02 IST was missed; due non-entry jobs were recovered.
- One confirmed PE observation was generated. There were no CE confirmations. The saved report records two connection interruptions and 75 missing synchronized bars.
- A daily report was persisted at **18:41 IST**. It is explicitly incomplete and contains no hypothetical P&L, paper fills, or live trades.
- The outbox has delivery attempts with HTTP 200 `DELIVERED` results, including the confirmed signal and daily report/connection events. One historical retry recorded “Telegram transport is unavailable” and later delivery attempts succeeded. This is database delivery evidence; the inspection environment did not independently read the destination chat.
- Missed entry alerts are not replayed as fresh live alerts: the existing scheduler applies its age and cutoff filters. No historical alert was sent by this acceptance work.

## 6. Tomorrow preparation and Vercel

The 29 December 20:05 IST durable job completed once and prepared the 30 December records. A later 30 December `HISTORICAL_BROKER` forecast event stored the 30 December target with 25400 CE / 25200 PE reference contracts, 5 January expiry, and SNIPPER 113.425. This verifies the formula output for that record, not the next (31 December) record.

At 19:09 IST there was no durable 30 December 20:05 job row yet; the slot had not occurred. The next-session code computes the next exchange trading date, obtains final cash-session data and matching contract candles, and stores a deduplicated local job/outbox record. Existing tests verify expiry rollover, source requirements, durable claims, and restart recovery with fixtures. For 31 December, expiry selection is expected to use 5 January; the actual selected keys, final inputs, persistence, and restart recovery remain unverified until the 20:05 job runs with authenticated Upstox data. The flow fails closed when broker auth, expiry metadata, or complete closing candles are unavailable; current token validity could not be confirmed here.

The linked Vercel project is `edrtrade` (`prj_xM3JEyTiFEE6LplRVHOORG2q2oq3`). Its latest production deployment is `READY` at `edrtrade-b0ztk38vs-sivdev-techs-projects.vercel.app`, from main commit `d6e7bb23ca25298dfa821d7ec68dd7ffc2e8d2a2` (`fix(ui): improve terminal mobile layout and local automation status`). Vercel reported no runtime error clusters in the preceding 24 hours. The checkout changes in this acceptance are local and were not deployed. Hosted mode reports the local scheduler unavailable; the SQLite worker and archive remain local-only.

## 7. Safety and verification

Current `data/algo-state.json` state is PAPER, `armed:false`, `killSwitch:true`, and `acceptAllSignals:false`. No order API was called and trade history was preserved. No deployment was made.

| Check | Result |
| --- | --- |
| `rtk npm run typecheck` | Passed |
| `rtk npm test` with local test listeners enabled | **68 passed, 0 failed, 0 skipped** |
| `rtk npm run build` | Passed; existing Vite `__dirname` native-config warning remains |
| `rtk git diff --check` | Passed |

## Remaining acceptance blockers

1. Authenticate the current Upstox token from the local worker and retrieve complete 30 December 5-minute history for NIFTY spot and exact 25300 CE/PE keys, including contract metadata and expiry.
2. Re-run the existing Dual Sniper engine on the full synchronized set with no look-ahead, recording mode-specific signal availability, next eligible entry price, MFE/MAE, fees/slippage, exits, break-even/trailing behavior, and independent reversal approval.
3. Confirm the screenshot's 25300 chart, 25100 panel, 25400/25200 reference inputs, and actual monitored keys/expiry in one fresh authenticated UI session; correct any remaining mapping discrepancy.
4. Let the 30 December 20:05 IST job execute with the worker alive, then verify 31 December inputs, 5 January expiry, exact keys, persisted job/run/notification, and restart recovery. Confirm the Upstox token survives or fails closed after expiry.
5. Recheck the Vercel production deployment after a separately approved deploy; this acceptance left the existing `edrtrade` production deployment unchanged.
