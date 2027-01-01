# QUANTAXIS Next-Session Preparation — 2027-01-04

## Calendar and scheduler

The supported exchange calendar skips Saturday 2027-01-02 and Sunday 2027-01-03. The next valid regular session is **Monday 2027-01-04**.

The next persisted monitoring job is:

- `health` — 2027-01-04 08:45 IST.
- The regular sequence then continues with calendar, prepare, observe-start, candle checks, cutoff, finalize, archive, report, and Telegram-summary jobs.
- The independent SNIPPER preparation workflow runs after 20:05 IST and selects the next exchange session through the supported calendar.

## Verified Jan 1 evidence

The archived NIFTY50 record is authoritative and not based on the approximately 25,275.50 terminal screenshot:

- Source: `UPSTOX_DAILY_OHLC`.
- Session: 2027-01-01.
- Official close stored: **25,309.90**.
- Existing Jan 1 preparation: Fund Flow 25,300, expiry 2027-01-05, reference CE 25,400 / PE 25,200, premiums 70.85 / 96.30, SNIPPER 83.575, H1 25,383.575, H2 25,321.8214325, L2 25,278.1785675, L1 25,216.425, tolerance +8.

These are the Jan 1 record’s inputs and are not silently relabeled as a Jan 4 preparation.

## Why Jan 4 is not yet persisted

The application reports Upstox `CONNECTED` with a verified read-only session and server-side credentials. The missing dependency is the Jan 4 forecast refresh itself: the scheduled 20:05 IST workflow has not run yet, and the Jan 1 archive does not contain the exact Jan 1 closing CE candle for the next forecast’s reference contract `NSE_FO|44055` (25,400 CE). The corresponding 25,200 PE archive is present, but a single missing reference leg is sufficient to block authoritative preparation.

Therefore the following Jan 4 values are intentionally **not claimed or persisted** yet:

- Previous official close as a Jan 4 input record.
- Reference CE/PE closing premiums.
- Premium SNIPPER.
- H1, H2, L1, L2.
- Exact monitored contracts, tolerance, and verified forecast record.

## Supported recovery procedure

Leave the safety state unchanged and allow the existing shared worker to run the 20:05 IST SNIPPER forecast job. It must fetch the latest complete Upstox daily/candle inputs, resolve the Jan 4 expiry and exact contracts, reject any missing or ambiguous leg, and persist only a verified record. If the CE historical candle remains unavailable, the workflow must remain BLOCKED and report that missing contract rather than substitute a nearby strike or estimate a premium.

No new orders, fills, execution intents, or position changes are part of this preparation.
