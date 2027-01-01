# QUANTAXIS Final Runtime Readiness

Date: 2027-01-01 (IST)  
Project: `/home/venkat/my-sniper`

## Executive assessment

The local service is running the latest reliability fixes in observation-only PAPER mode. The safety state is persisted and survived the one authorized restart. No new paper or live orders were created, no position was closed, and the financial ledger counts are unchanged.

Readiness for the next observation-only session is **BLOCKED for session preparation**, not for safety: the January 1 20:05 IST job completed and persisted a `READY` payload for January 4, but the raw-candle audit cannot independently verify the reference premiums. The exact 25,400 CE candle remains absent and the persisted PE premium disagrees with the available raw PE close. No values were promoted as authoritative.

## Post-forecast verification

Verification time: 2027-01-01 19:04 IST. The job key `2027-01-01:snipper_forecast:20:05` completed once at `2027-01-01T14:41:43.167Z` with `observationOnly=true`, `ordersCreated=0`, and `fillsCreated=0`. Its payload claims `READY` for target date 2027-01-04 and reference date 2027-01-01.

The monitoring scheduler and the forecast scheduler are independent. The regular monitoring sequence persists jobs such as `health`, `calendar`, `prepare`, `observe_start`, and `archive`; the forecast has its own `snipper_forecast` job key and is claimed by a separate 20:05 branch in the shared fenced worker.

The December 31 source-session / January 1 target-session NIFTY record reports source `UPSTOX_DAILY_OHLC` / `UPSTOX_HISTORICAL_CANDLES`: close `25309.90`, Fund Flow `25300`, reference 25400 CE `₹70.85` (`NSE_FO|44055`), reference 25200 PE `₹96.30` (`NSE_FO|44005`), expiry `2027-01-05`, Premium SNIPPER `83.575`, H1 `25383.575`, H2 `25321.8214325`, L2 `25278.1785675`, L1 `25216.425`, and opposite-premium threshold `91.575`. The monitored contracts are CE `NSE_FO|44014` and PE `NSE_FO|44042`. These values are retained only as the January 1 target preparation record and are not reused for January 4.

For the January 4 target, the required reference/source session is January 1. The January 1 raw archive contains the official underlying session candles through 15:25 IST, with the final historical underlying candle closing at `25293.15`; this is not an official daily OHLC close and is not substituted for one. The raw 25200 PE `NSE_FO|44005` has 69 `HISTORICAL_BROKER` candles from 09:35 through 15:25 IST; its final 15:25 close is `₹69.00`. The raw 25400 CE `NSE_FO|44055` has **zero** persisted candles. The completed payload reports January 1 close `25275.50`, Fund Flow `25300`, reference 25400 CE `₹51.55`, reference 25200 PE `₹74.40`, Premium SNIPPER `62.975`, H1 `25362.975`, H2 `25316.4427725`, L2 `25283.5572275`, L1 `25237.025`, and opposite-premium threshold `70.975`. It maps monitored CE `NSE_FO|44014` and PE `NSE_FO|44042`, expiry `2027-01-05`.

The scheduler payload is not sufficient for authoritative acceptance. The raw archive still has zero candles for `NSE_FO|44055` 25,400 CE. It has 69 `HISTORICAL_BROKER` candles for `NSE_FO|44005` 25,200 PE, ending at 15:25 IST with close `₹69.00`, which conflicts with the persisted forecast premium `₹74.40`. Therefore the January 4 forecast remains **BLOCKED**: exact CE recovery is not evidenced and the PE provenance/value is inconsistent. No December 31 premium, nearby strike, stale value, synthetic premium, or substituted broker response was used.

### Preparation comparison

| Field | January 1 target preparation | January 4 target preparation |
|---|---|---|
| Target session | 2027-01-01 | 2027-01-04 |
| Reference/source session | 2026-12-31 | 2027-01-01 |
| Official close input | 25309.90, persisted from the Dec 31 forecast | **Unavailable**; 25293.15 is only the final raw 15:25 candle, not official daily OHLC |
| Rounded Fund Flow | 25300 | **BLOCKED** |
| Reference contracts | 25400 CE `NSE_FO|44055` / 25200 PE `NSE_FO|44005` | Same strike pattern is not promoted until the Jan 1 close is authoritative |
| Reference premiums | CE ₹70.85 / PE ₹96.30 | CE **missing** / PE raw 15:25 close ₹69.00 |
| Expiry | 2027-01-05 | Contract metadata points to 2027-01-05, but forecast remains unprepared |
| Premium SNIPPER and levels | Persisted: 83.575; H1 25383.575; H2 25321.8214325; L1 25216.425; L2 25278.1785675; threshold 91.575 | **BLOCKED** |
| Monitored contracts | CE `NSE_FO|44014` / PE `NSE_FO|44042` | **BLOCKED** pending the complete January 1 source inputs |

## Active runtime

- Git revision at inspection: `3838619`; worktree changes were preserved.
- Service: `niftydesk.service`, active.
- Service main PID: `67638` (`npm` launcher).
- Authoritative server PID: `67662` (`tsx server.ts`).
- Started: `2027-01-01 18:29:03 IST`.
- Port: `127.0.0.1:3000` only.
- Worker ownership: one authoritative server worker; the esbuild helper is a runtime support process, not a second application worker.
- Health/UI status: local worker RUNNING; SQLite persistent state; supported Automation health check completed.
- Loaded fixes verified in the active source/build: REST fallback checks recent tick freshness, Fund Flow evaluation uses completed synchronized current-session candle prefixes with no future bars, and the active research endpoint canonically resolves `lotSize`/`lot_size` without a one-unit fallback.

## Safety and ledger

The settings were restored and saved through the authenticated application UI:

- PAPER mode: enabled.
- `killSwitch`: `true`.
- `manualPaperEnabled`: `false`.
- `armed`: `false`.
- `acceptAllSignals`: `false`.
- Live execution: disabled.
- Observation monitoring: enabled.
- Telegram: disabled (`telegramEnabled=false`, `snipperForecastTelegramEnabled=false`).

SQLite integrity is `ok`. Counts before and after restart remain:

| Ledger | Count |
|---|---:|
| Paper orders | 7 |
| Fills | 7 |
| Positions | 5 |
| Execution intents | 0 |

Position status is 3 open and 2 closed. The three open positions are preserved NIFTY 05 Jan 25300 PE paper fills (three 65-lot fills, 195 contracts total, recorded entry prices ₹120.80–₹121.15). No closure or modification was attempted.

Fresh backup created before activation: [niftydesk-pre-lotsize-20270101-182835.sqlite](/home/venkat/my-sniper/data/backups/niftydesk-pre-lotsize-20270101-182835.sqlite), mode `0600`, integrity `ok`, SHA-256 `15328148bda5cca493967e76a61064c6d16f21c1b89c337d9b4c9e2a0d22c95f`.

## Jan 1 replay

The exact archived Jan 1 75 Spot / 75 CE / 75 PE set was replayed from the Actual Option Research UI using the same evaluator. The replay remained hypothetical and separate from orders, fills, positions, and execution intents.

- Dataset: 1 complete session, 75/75 candles per leg, 75 synchronized bars.
- Balanced corrected 65-lot replay: 2 trades, 0W/2L, native net `-₹1,706.00`; prior documented adjusted net `-₹1,766.75`.
- Conservative corrected 65-lot replay: 1 trade, 0W/1L, native net `-₹853.00`; prior documented adjusted net `-₹884.38`.
- The UI’s earlier `-₹144.40`/`-₹72.20` output was an invalid one-unit route result caused by metadata casing, not a supported P&L result.
- Rejections: 4 PE opportunities; 2 rejected because the move was already extended beyond H1/L1, and 2 rejected by cooldown after the previous research trade.
- Historical replay events did not create delayed trades or execution records.

The previous UI discrepancy is resolved: the research API had read `lot_size` while the persisted mapping used `lotSize`, so it replayed one unit and showed `-₹144.40`/`-₹72.20`. The canonical normalizer now accepts both spellings, rejects conflicts and invalid/missing values, and regression coverage includes a valid non-NIFTY lot size. The active post-restart endpoint reproduces the corrected native results exactly.

## Next-session preparation

- Official supported scheduler: next valid regular session is **Monday 2027-01-04**; Saturday Jan 2 and Sunday Jan 3 were skipped by the calendar.
- Next scheduled monitoring job: `health` at `2027-01-04 08:45 IST`; subsequent jobs remain the persisted local schedule.
- Existing Jan 1 preparation remains visible for NIFTY50, Fund Flow 25300, expiry 2027-01-05, CE `NSE_FO|44014`, and PE `NSE_FO|44042`.
- Jan 4 preparation is **BLOCKED** despite the scheduler payload being marked READY. The existing Jan 1 archive has no `HISTORICAL_BROKER` candle for reference `NSE_FO|44055` 25,400 CE, and the available PE close conflicts with the persisted ₹74.40 premium. No substituted premium is accepted.
- Hybrid and Fund Flow formulas remain separate.

## UI and runtime validation

DOM/browser verification reached the existing Terminal, Orders, Positions, Signals, Performance, Actual Option Research, Automation, Intel, and Settings pages. Safety controls showed live execution disabled, kill switch active, manual paper blocked, and observation-only monitoring. The isolated execution test suite verified manual ticket rejection, fresh-quote exit controls, duplicate protection, and restart recovery without mutating the active ledger.

The Orders/Positions/Performance views showed the preserved canonical SQLite state, including the three open paper fills. No destructive UI control was activated.

## Acceptance matrix

| Check | Result | Evidence / limitation |
|---|---|---|
| Authenticated application login | PASS | Existing application login/session; no password exposed or stored by this task |
| Safety settings before restart | PASS | UI save plus SQLite verification |
| Single controlled restart | PASS | One restart at 18:29:03 IST; new authoritative PID 67662 |
| Single authoritative worker and loopback port | PASS | One server worker; `127.0.0.1:3000` only |
| Broker session | PASS | UI reports Upstox CONNECTED (verified), read-only |
| SQLite integrity and ledger preservation | PASS | `ok`; 7 / 7 / 5 / 0 unchanged |
| Open-position investigation | PASS | 3 open, 2 closed; all preserved |
| Reliability fixtures | PASS | Included in 146 deterministic tests: fallback/recovery, auth/token/rate handling, candle completeness, chronology, duplicates, restart recovery |
| Jan 1 exact replay | PASS | 75/75/75 synchronized archive replayed with no execution side effects |
| Live/replay financial parity | PASS | Discrepancy traced to one-unit metadata fallback; corrected 65-lot replay matches prior evidence |
| January 1 20:05 forecast | PASS (scheduler) / BLOCKED (data audit) | Completed once for target 2027-01-04, but raw candle verification fails |
| Session-date separation | PASS | Dec 31 source → Jan 1 target record is not reused for Jan 4; Jan 1 source → Jan 4 target remains separate |
| Forecast input verification | BLOCKED | Raw Jan 1 `NSE_FO|44055` CE candles are absent; raw PE ₹69.00 conflicts with persisted ₹74.40 |
| Scheduler independence | PASS | Separate `snipper_forecast` job branch/key from regular monitoring jobs |
| Jan 4 calendar eligibility | PASS | Supported calendar skips Jan 2–3 weekend; Jan 4 is the next regular session |
| Next-session preparation | BLOCKED | Forecast ran, but exact 25,400 CE evidence remains unavailable and PE provenance conflicts |
| Live market freshness validation | BLOCKED | Market closed; no live freshness claim made |
| Full existing UI DOM coverage | PASS | Existing pages and safety/action surfaces rendered and inspected; destructive actions were not invoked |
| `npm test` | PASS | 146/146, including canonical lot-size cases |
| TypeScript check | PASS | `tsc --noEmit` |
| Production build | PASS | Vite production build and API artifact build |
| `git diff --check` | PASS | No whitespace errors |

## Final readiness

**Safety readiness: PASS.**  
**Observation runtime readiness: PASS, subject to closed-market limitation.**  
**Next-session activation readiness: BLOCKED** until the supported 20:05 application workflow obtains and verifies the authoritative Jan 4 preparation inputs, including the exact 25,400 CE reference candle. The lot-size correction is active and verified. Live and paper execution remain disabled; the service is left running in observation-only mode.
