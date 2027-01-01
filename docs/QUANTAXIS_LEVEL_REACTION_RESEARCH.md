# QuantAxis Level-Reaction Research — 30 December 2026 to 1 January 2027

Status: **Research-only. Do not activate.**

All levels below use the Fund Flow formula unless explicitly labeled as retrospective market profile. Hybrid levels are not mixed into the Fund Flow replay. POC, VAH and VAL are full-session retrospective measurements and therefore cannot be treated as known before that session completed.

## Session profiles

| Session | High | Low | POC* | VAH* | VAL* | VWAP* | ORB high / low |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-30 | 25,496.30 | 25,027.25 | 25,445.00 | 25,496.30 | 25,408.35 | 25,430.34 | 25,484.75 / 25,284.80 |
| 2026-12-31 | 25,275.60 | 25,045.10 | 25,077.51 | 25,167.55 | 25,059.51 | 25,135.68 | 25,144.65 / 25,045.10 |
| 2027-01-01 | 25,339.95 | 25,138.80 | 25,280.23 | 25,321.09 | 25,233.09 | 25,265.52 | 25,218.15 / 25,138.80 |

\*Retrospective completed-session values; not valid intraday inputs for the same session.

## Fund Flow level inputs

| Session | Fund Flow | H1 | H2 | L2 | L1 | Formula identifier |
|---|---:|---:|---:|---:|---:|---|
| 2026-12-30 | 25,300.00 | 25,413.425 | 25,329.6153 | 25,270.3847 | 25,186.575 | `snipper_2611` |
| 2026-12-31 | 25,100.00 | 25,209.075 | 25,128.4795 | 25,071.5205 | 24,990.925 | `snipper_2611` |
| 2027-01-01 | 25,300.00 | 25,383.575 | 25,321.8214 | 25,278.1786 | 25,216.425 | `snipper_2611` |

## 1 January reactions

The session opened at 25,206.30 versus the 25,309.90 prior close, a gap down of 103.60 points. It first moved toward the lower zone, then recovered through the L2 area. The high of 25,339.95 exceeded H2 but stayed below H1. The 13:30 candle printed a low of 25,277.45, directly around the L2 region, before a later recovery. The close was 25,293.15, back inside the H2–L2 zone.

Observed research patterns:

- **H1 breakout continuation:** not evidenced; the session never closed above H1.
- **H1 rejection / bearish reversal:** the upper-band rejection below H1 is consistent with the two CE failures, but this is an association, not proof that CE entries were invalid before the fact.
- **L1 breakdown continuation:** the 09:30 PE candidate was already extended beyond L1 and was correctly rejected.
- **L1 failed breakdown / bullish reversal:** opening-gap recovery is visible, but no trade is counted without an objectively eligible option confirmation.
- **H2/L2 retest:** the 13:30–13:50 sequence interacted with the H2/L2 zone; the Conservative PE entry subsequently stopped.
- **Previous-session reclaim/rejection:** previous-session levels are valid research inputs only after the prior session closes. They should be modeled as a separate feature family, not substituted into current Fund Flow levels.
- **Inside-zone directional opportunity:** the 1 January close and much of the afternoon remained inside the H2–L2 band; current S3 rules did not provide a proven edge there.

## Experimental test rules

Future research may test: H1 rejection plus opposite-premium confirmation; L1 failed-breakdown reclaim; prior-session H1/L1 retest; H2/L2 retest with a fresh confirmation; and opening-gap recovery. Each test must use the exact completed option candle, a predeclared stop/target, no current-session retrospective POC/VAH/VAL, and chronological evaluation. These are hypotheses only.

## Formula consistency finding

Source-level tests preserve explicit Hybrid-versus-Fund-Flow formula identity, including a regression test that keeps the Hybrid display separate from Fund Flow Opposite Sniper. The January 1 screenshot’s Hybrid H2/L2 overlay while Fund Flow was selected could not be reverified in an authenticated browser pass. Treat this as **UI verification BLOCKED**, not as evidence to change execution configuration.
