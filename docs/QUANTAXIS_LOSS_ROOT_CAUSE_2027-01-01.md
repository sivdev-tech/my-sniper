# QuantAxis Loss Root Cause — 1 January 2027

Status: **PASS for retrospective reconstruction; BLOCKED for safety restoration through the supported authenticated control.**

## Executive conclusion

The supported one-lot Fund Flow replay lost money because all eligible trades were directional continuation/reversal attempts that failed quickly after entry. Balanced had two CE trades and finished at **-₹1,766.75 adjusted**. Conservative had one PE trade and finished at **-₹884.38 adjusted**. The native replay result before statutory estimates was **-₹1,706** and **-₹853**, respectively. No paper or real order was created by this audit.

The losses are primarily strategy-outcome losses, not transaction-cost losses: gross premium P&L was **-₹1,560** for Balanced and **-₹780** for Conservative. Brokerage, adverse slippage and estimated statutory charges added ₹206.75 and ₹104.38. The fixed 12-point premium stop was reached on every eligible trade; no evidence supports widening it retrospectively.

## Losing-trade reconstruction

| Trade | Mode / instrument | Signal → entry → exit (IST) | Spot trigger | Entry → exit premium | Stop / target | Gross | Total costs | Adjusted net | MFE / MAE | Assessment |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| FF-B1 | Balanced / 25300 CE `NSE_FO\|44014` | 12:50 → 12:55 → 12:55 | 25,332.85 | ₹138.90 → ₹126.90 | ₹126.90 / policy target | -₹780.00 | ₹103.71 | **-₹883.71** | 0.80 / 17.40 | Immediate failure; stop was reached in the entry candle. |
| FF-B2 | Balanced / 25300 CE `NSE_FO\|44014` | 13:20 → 13:25 → 13:30 | 25,325.25 | ₹134.55 → ₹122.55 | ₹122.55 / policy target | -₹780.00 | ₹103.04 | **-₹883.04** | 6.40 / 30.55 | Five-minute hold; adverse move overwhelmed the small favorable excursion. |
| FF-C1 | Conservative / 25300 PE `NSE_FO\|44042` | 13:45 → 13:50 → 13:55 | 25,233.00 | ₹143.25 → ₹131.25 | ₹131.25 / policy target | -₹780.00 | ₹104.38 | **-₹884.38** | 8.95 / 17.15 | Breakdown/recovery attempt failed after entry. |

The opposite premium at confirmation was above the configured threshold for each accepted S3 confirmation; the exact value is retained in the archived replay inputs rather than fabricated here where the trade ledger did not persist a separate numeric field. Each trade used 65 units, expiry 5 January 2027, and the exact monitored option mapping above.

## Root-cause classification

- **Strategy loss — confirmed:** all three eligible trades stopped. The market did not continue in the selected option direction sufficiently to reach the structural target.
- **Stop policy — contributing, not proven defective:** the 12-point premium stop is tight relative to the observed MAE, but a wider stop is not automatically better; the tested wider/alternative exit variants did not improve 1 January.
- **Entry timing — contributing:** each entry was the next five-minute option candle after confirmation. This is valid completed-candle execution, but it is exposed to gap-through and immediate adverse movement.
- **Extension/consolidation — mixed:** the 12:50 and 13:20 CE entries occurred near the upper Fund Flow band after a recovery. The 13:45 PE setup followed an upper-band rejection and was eligible under Conservative, but it was not a guaranteed continuation. The 09:30 PE signal was correctly rejected because it had already extended beyond L1.
- **Transaction costs — secondary:** costs increased each loss by roughly ₹103–₹104, but removing costs would still leave every trade negative.
- **Execution model — not a paper-loss cause:** there were zero new paper fills. These are completed-candle research results, not broker execution losses.

## What was avoidable under valid rules

The first two CE losses were not retrospectively avoidable without changing the entry rule or using future information. A valid pre-entry filter could have rejected the second CE after the first loss or required stronger continuation confirmation, but that is an untested strategy change. The Conservative PE was a valid mode-specific entry under the current replay contract; rejecting it because it later lost would be hindsight.

The 09:30 PE signal was an avoidable chase and was rejected correctly. The later 13:45 PE was rejected by Balanced/Aggressive cooldown but accepted by Conservative; this is a genuine policy difference, not a replay error.

## Safety state

The persisted state at audit time was PAPER, `armed=false`, `acceptAllSignals=false`, live trading disabled, observation enabled, and Telegram disabled. However, `killSwitch=false` and `manualPaperEnabled=true`. The application endpoint returned **401 Application login required** for the requested config update, and no authenticated browser control was available. Therefore:

- Safety restore to the exact requested state: **BLOCKED**.
- Reason kill switch was false: **the persisted `app_state.algo` payload and final report both contain `killSwitch:false`; no actor-level audit trail was available to identify who changed it.** The inspected scheduler did not show an automatic self-enable event.
- No direct database bypass, restart, order, deployment, or unrelated setting change was made.

## Evidence disposition

Data completeness, exact instrument mapping, completed-candle replay, and the 144-test baseline: **PASS**. Kill-switch restoration and authenticated UI formula verification: **BLOCKED**. No strategy should be promoted from this one session.
