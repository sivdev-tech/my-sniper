# QuantAxis Market-Regime Research

Status: **Research-only; no production strategy or execution setting changed.**

## Causal classification

Regime labels must be computed from the prefix available at each decision timestamp. Current-session POC, VAH and VAL are retrospective and are not used as intraday inputs. The classification vocabulary is:

| Regime | Causal evidence |
|---|---|
| Bullish trend | rising confirmed closes, higher structure and positive directional movement |
| Bearish trend | falling confirmed closes, lower structure and negative directional movement |
| Sideways consolidation | compressed range and low directional movement |
| Opening gap recovery | opening gap versus prior close followed by a causal reclaim toward the prior close |
| Failed breakout | break of a causal level followed by a close back inside |
| Volatility expansion | range/absolute movement materially above the preceding causal baseline |
| Low-volatility chop | low range and low absolute movement without directional confirmation |

## January 1 observations

The session had a material opening gap down, a morning low, recovery toward the Fund Flow/H2 region, an upper-band rejection and an afternoon decline/recovery sequence. It therefore contains gap recovery, failed-breakout/rejection and volatility-transition characteristics. These labels do not convert the two losing CE entries or the losing Conservative PE into hindsight winners.

The existing research classifier is retrospective at session-summary level and is suitable for report grouping, but it is not evidence for production filtering. A regime-filtered Fund Flow variant needs a chronological session-by-session ledger with predeclared thresholds before it can be evaluated.

## Controlled comparison status

The three synchronized development sessions remain the only validated exact Spot/CE/PE sample: 30 December, 31 December and 1 January. Original Balanced native net was ₹1,044.25 across eight trades; Conservative native net was ₹6,269.75 across four trades. These figures are development data, not holdout validation. Regime-filtered performance is **BLOCKED** until the exact chronological research run is persisted for each label and rule.

No automatic regime filter, stop widening, martingale or reversal activation was introduced.
