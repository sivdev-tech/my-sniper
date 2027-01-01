# QuantAxis Strategy Optimization Report — Controlled Research

Status: **PASS for comparison reproducibility; BLOCKED for promotion or broad strategy conclusions.**

## Chronological comparison

These three sessions are development data, not an independent holdout. Native replay costs are brokerage plus adverse slippage; January 1 adjusted values additionally include estimated statutory charges.

| Session | Synchronized | Balanced trades | Balanced native net | Conservative trades | Conservative native net |
|---|---:|---:|---:|---:|---:|
| 2026-12-30 | 75/75 | 1 | -₹853.00 | 0 | n/a |
| 2026-12-31 | 75/75 | 5 | ₹3,603.25 | 3 | ₹7,122.75 |
| 2027-01-01 | 75/75 | 2 | -₹1,706.00 | 1 | -₹853.00 |

Balanced across the three sessions: 8 trades, 3 wins, 5 losses, native net **₹1,044.25**, gross profit factor approximately **1.91**, and chronological peak-to-trough drawdown approximately **₹1,706**. Conservative: 4 trades, 2 wins, 2 losses, native net **₹6,269.75**, gross profit factor approximately **10.14**, and chronological peak-to-trough drawdown approximately **₹853**. These tiny samples are not evidence of a stable edge.

## January 1 exit-policy matrix

The tested variants used the exact archived session, one lot, and the same signal stream. No exit variant improved the two-trade Balanced baseline on January 1.

| Stop family | Exit policy | Trades | Native net | Max DD | Result |
|---|---|---:|---:|---:|---|
| Fixed option points | Underlying level / fixed premium RR / break-even-R / target trail / ATR trail | 2 | -₹1,706.00 | ₹1,706.00 | No improvement |
| Fixed option points | Swing trail | 3 | -₹1,873.25 | ₹1,873.25 | Worse; extra trade |
| Option swing low | Normal target policy | 2 | -₹2,141.50 | ₹2,141.50 | Worse |
| Option swing low | Swing trail | 3 | -₹2,224.25 | ₹2,224.25 | Worse |
| Option ATR | Normal target policy | 2 | -₹2,131.75 | ₹2,131.75 | Worse |
| Option ATR | Swing trail | 3 | -₹2,079.95 | ₹2,079.95 | Worse |

The matrix does not prove that fixed premium stops are optimal. It proves only that these alternatives did not rescue this session. No martingale, automatic reversal, retrospective stop widening, or live activation was used.

## Missed movements without hindsight entries

| Movement | Structural context | Validity assessment |
|---|---|---|
| 09:15 opening gap down and morning low | Prior close 25,309.90 to 25,206.30 open; low 25,138.80 near the lower zone | Movement is real, but a valid option confirmation after the move was not established; no idealized entry counted. |
| Recovery into the H2 band | Spot recovered toward 25,278.18 and later above H2 25,321.82 | The replay generated the 12:50 CE confirmation, but it lost; this is not a missed profitable trade. |
| 13:30 rejection / afternoon decline | High 25,339.95 below H1, then 13:30 low 25,277.45 around L2 | The 13:20 CE entry was live under the replay rule and stopped; continuation was not objectively known. |
| 13:50 onward recovery | PE candidate at 13:45 entered 13:50, then failed | Conservative captured a valid research candidate, but it stopped; later recovery cannot justify a hindsight reversal. |

## Supported next research

The only supported next step is more chronological, session-scoped paper research: prior-session H1/L1 reaction features, cooldown policy, and a fresh-broker quote recovery audit. The chart formula identity should be verified in an authenticated UI session. No experimental setup is ready for activation from three sessions.

## Evidence status

- Three-session data completeness: **PASS**.
- Exit matrix reproducibility: **PASS**.
- Profitability claim: **BLOCKED** by sample size and development-data bias.
- Strategy promotion: **BLOCKED**.
- 144-test baseline: **PASS**, preserved.
