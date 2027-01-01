# QuantAxis Forecast Source-Provenance Audit — 2027-01-04

Audit time: 2027-01-01 19:12 IST  
Scope: read-only verification of the completed 2027-01-01 20:05 IST forecast job for target session 2027-01-04.  
Runtime preserved: service PID 67662; no restart, source edit, database write, order, fill, position change, or deployment was performed.

## Conclusion

The persisted NIFTY50 forecast is arithmetically consistent with the broker-backed closing-window values now returned by the authenticated local Upstox proxy:

- Underlying: 25275.50
- 25400 CE (`NSE_FO|44055`): ₹51.55 at 15:40 IST
- 25200 PE (`NSE_FO|44005`): ₹74.40 at 15:40 IST

The PE value of ₹69.00 is an earlier 15:25 archived candle, not the closing-window candle selected by the forecast. The CE 15:40 candle is available from the broker proxy but was not persisted in the local candle archive.

Final acceptance is **BLOCKED** for a fully authoritative provenance sign-off because the raw CE candle is absent from the local archive and the raw v3 daily-OHLC response, including its broker `live_ohlc.ts`, was not retained in the forecast record. The persisted calculation should not be treated as having complete replayable source evidence until those retention gaps are addressed.

## Forecast job and persisted record

The job row is `2027-01-01:snipper_forecast:20:05`, type `snipper_forecast`, scheduled for `2027-01-01T20:05:00+05:30`. It executed once and completed at `2027-01-01T14:41:43.167Z` (20:11:43 IST) with payload status `READY`, target date `2027-01-04`, input/source date `2027-01-01`, and `ordersCreated: 0`, `fillsCreated: 0`.

Persisted NIFTY50 preparation:

| Field | Value |
|---|---:|
| Previous close | 25275.50 |
| Fund Flow | 25300 |
| Reference CE | 25400 CE, `NSE_FO|44055`, ₹51.55 |
| Reference PE | 25200 PE, `NSE_FO|44005`, ₹74.40 |
| Expiry | 2027-01-05 |
| Monitored CE | `NSE_FO|44014` |
| Monitored PE | `NSE_FO|44042` |
| SNIPPER | 62.975 |
| H1 / H2 | 25362.975 / 25316.4427725 |
| L1 / L2 | 25237.025 / 25283.5572275 |
| Opposite-premium tolerance | 8 points |

The December 31 preparation values (25275.50 was not used as a December 31 premium source; the prior record used CE ₹70.85 and PE ₹96.30) were not reused for this January 1 source session. The current record explicitly has `inputDate: 2027-01-01`.

## Exact implementation provenance

The relevant implementation is in `server.ts` and `src/engine/sessionCandles.ts`.

| Input | Function and endpoint | Response field / selection | Session and interval | Timestamp evidence | Cache / classification |
|---|---|---|---|---|---|
| Underlying close 25275.50 | `runSnipperAutomation` → `getVerifiedFinalIndexOhlc`; `GET https://api.upstox.com/v3/market-quote/ohlc?instrument_key=NSE_INDEX%7CNifty%2050&interval=1d` | `data[*].live_ohlc.close`, after matching `instrument_token` and validating `live_ohlc.ts` is Jan 1 IST | Source session 2027-01-01; official daily OHLC | Raw broker `live_ohlc.ts` was not persisted. The code requires it to map to Jan 1. | No cache marker in the persisted record; classified `UPSTOX_DAILY_OHLC` |
| Reference CE ₹51.55 | `getVerifiedOptionCloses` → `fetchUpstoxSeries` for `NSE_FO|44055`; Upstox v2 historical/intraday candle endpoints | Candle tuple field `[4]` → `close`; `verifiedOptionSessionClose` selects the latest Jan 1 candle in 15:40–15:44 IST for a non-expiring contract | Source session 2027-01-01; 5-minute candles aggregated from 1-minute data | Broker candle epoch `1798798200` = 2027-01-01 15:40 IST; local proxy retrieval `2027-01-01T13:41:39.221Z` | Live broker response, `archive: not_written`; persisted classification `UPSTOX_HISTORICAL_CANDLES` |
| Reference PE ₹74.40 | `getVerifiedOptionCloses` → `fetchUpstoxSeries` for `NSE_FO|44005`; same v2 historical/intraday candle path | Candle tuple field `[4]` → `close`; same 15:40–15:44 IST selection | Source session 2027-01-01; 5-minute candles aggregated from 1-minute data | Broker candle epoch `1798798200` = 2027-01-01 15:40 IST; local proxy retrieval `2027-01-01T13:41:39.381Z` | Live broker response, `archive: not_written`; persisted classification `UPSTOX_HISTORICAL_CANDLES` |

The 5-minute series uses Upstox v2 historical candles plus the intraday endpoint, deduplicates by epoch timestamp, aggregates 1-minute rows into 5-minute bars, and reads the close field. For expiry after the source session (`2027-01-05` versus `2027-01-01`), `verifiedOptionSessionClose` accepts minutes 15:40 through 15:44 and chooses the latest eligible bar.

Contract resolution was performed by `resolveContractMeta` using `GET https://api.upstox.com/v2/option/contract?instrument_key=NSE_INDEX%7CNifty%2050`, followed by `GET https://api.upstox.com/v2/option/chain?instrument_key=NSE_INDEX%7CNifty%2050&expiry_date=2027-01-05`. The chain response's `strike_price`, `call_options.instrument_key`, and `put_options.instrument_key` produced the exact reference and monitored keys above.

## Independent broker-proxy verification

The read-only local endpoint `/api/upstox/contract-candles` returned `source: upstox_live`, `archive: not_written`, and did not write an archive during this audit. The relevant Jan 1 bars were:

| Instrument | 15:25 close | 15:30 close | 15:35 close | 15:40 close | Volume flag |
|---|---:|---:|---:|---:|---|
| `NSE_INDEX|Nifty 50` | 25292.80 | 25292.80 | **25275.50** | no row returned | estimated |
| `NSE_FO|44055` | 55.25 | 53.10 | 50.95 | **51.55** | broker volume |
| `NSE_FO|44005` | **69.00** | 70.20 | 72.70 | **74.40** | broker volume |

This independently confirms the two option premiums used by the forecast. The underlying daily-OHLC value is present in the persisted record with `closeSource: UPSTOX_DAILY_OHLC`, and the current broker 5-minute series independently reaches the same 25275.50 at 15:35 IST. The direct v3 daily-OHLC payload and its `live_ohlc.ts` were not retained, so the exact daily broker timestamp cannot be reconstructed without rerunning the forecast path or adding a non-mutating broker audit endpoint; neither was done here.

## Discrepancy reconciliation

| Discrepancy | Finding | Classification |
|---|---|---|
| Official/persisted spot 25275.50 vs archived 15:25 close 25293.15 | The local archive stops at 15:25 for the NIFTY index. The current broker series has 25275.50 at 15:35. The old archive row is not the final available session bar. | Legitimate closing-window/timestamp difference plus incomplete archive; not evidence of a wrong price field |
| Forecast PE ₹74.40 vs archived PE ₹69.00 | The archive stops at 15:25. The current broker series has ₹74.40 at 15:40, which is the exact non-expiry closing-window bar selected by `verifiedOptionSessionClose`. | Legitimate methodology/timestamp difference plus incomplete archive |
| Forecast CE ₹51.55 vs no archived CE candles | The current broker endpoint returns ₹51.55 at 15:40 for the exact key `NSE_FO|44055`, but neither local candle archive contains CE rows for that key. | Missing archive evidence; persistence defect, not a wrong contract or wrong field |

There is no evidence in this audit of a cache substitution, contract mismatch, LTP use, or silent one-unit fallback for these three values. The current broker-proxy responses were live and explicitly reported `archive: not_written`.

## READY semantics and consumption risk

`runSnipperAutomation` assigns `READY` when all three symbols complete the broker calls and the preparation records are generated. It does not require the raw option candles or the daily-OHLC response timestamp to be retained in the local archive. The persisted `app_state` preparation is therefore consumable by a loader keyed as `fundflow_opposite_premium_sniper:NIFTY50:2027-01-04` even though independent archival acceptance remains incomplete.

That is a validation-semantics defect: `READY` currently means “forecast generation completed,” not “all source provenance is independently replayable and accepted.” In the present runtime the risk is contained by PAPER mode, `killSwitch=true`, `armed=false`, `manualPaperEnabled=false`, `acceptAllSignals=false`, live trading disabled, and observation-only operation. No order was created by the forecast job.

## Runtime and ledger checks

- Service: active; systemd launcher PID 67638; authoritative Node worker PID **67662**; started 2027-01-01 18:29:03 IST.
- Binding: `127.0.0.1:3000` only; `/api/health` returned `status: ok` and `liveTradingEnabled: false`.
- Worker: PID 67662, status `RUNNING`, broker `AUTHENTICATED`, `armed: false`, `marketOpen: false`.
- SQLite integrity: `ok`.
- Safety: PAPER; kill switch ON; manual paper OFF; disarmed; signal acceptance OFF; observation enabled; Telegram disabled.
- Ledger unchanged: 7 paper orders, 7 fills, 5 positions (3 open, 2 closed), 0 execution intents.

## Acceptance matrix

| Check | Result |
|---|---|
| Forecast job executed once and completed | PASS |
| Target/source date separation | PASS — target Jan 4, source Jan 1 |
| Exact contract keys and expiry | PASS |
| CE and PE values independently supported by broker 5m data | PASS |
| Spot value independently supported by current 5m data | PASS; daily raw timestamp not retained |
| Complete replayable raw provenance archive | **BLOCKED** — CE absent; daily response timestamp absent |
| READY status reflects full authoritative acceptance | FAIL — validation semantics are too permissive |
| Worker, safety, ledger, and observation-only constraints | PASS |

Overall assessment: **BLOCKED for authoritative forecast approval; PASS for observation-only runtime safety and broker-value corroboration.** No forecast values were fabricated and no persisted financial or preparation record was modified during this audit.
