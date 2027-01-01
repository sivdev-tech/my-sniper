# QuantAxis ML — Feature Dictionary (Planned Phase 3 Specification)

Date: 2027-01-01  
Status: **SPECIFICATION ONLY — NOT YET COMPUTED** (awaiting Phase 2 data expansion & `pandas`/`numpy` approval).  
Causality rule: Every feature at decision timestamp `t` may use **only** closed bars with `bar_close_time <= t` and verified prior-session provenance.

## Explicitly Excluded / Forbidden Features

| Field / Pattern | Reason Excluded |
|---|---|
| `NSE_INDEX\|*` / `BSE_INDEX\|*` `volume` | **Non-authoritative** (`spot_volume_authoritative=False`). Inconsistent between `HISTORICAL_BROKER` (0.0) and `LIVE_BROKER` (non-zero). |
| Future bar OHLCV (`bar_time > t`) | Lookahead leakage. Strictly banned by chronological purge/embargo checks. |
| Realized P&L / fill price of the same trade | Target leakage. |
| Unverified / legacy `READY` forecast values | Only `VERIFIED` provenance bundles may supply `H1/H2/L1/L2/FF/SNIPPER` features. |
| `lot_size = 1` fallback values | Misstates notional risk; missing canonical lot size must abort/abstain. |
| `yahoo_live` delayed bars for option execution | Must not mix delayed spot with broker option premiums without explicit source tagging. |

## Feature Group A — Strategy Context (Prior-Session Verified)

| Feature | Type | Source | Causality | Notes |
|---|---|---|---|---|
| `ff_distance_spot_pts` | float | Spot close − Fund Flow strike | `t` closed bar | Signed distance from FF anchor |
| `ff_distance_snipper_norm` | float | `(spot_close - FF) / SNIPPER` | `t` closed bar | Normalized across volatility regimes |
| `snipper_value` | float | Verified `0.5 * (ref_ce + ref_pe)` | Prior session close (`VERIFIED`) | Range scaling factor |
| `dist_to_h2_norm` / `dist_to_l2_norm` | float | `(spot_close - H2) / SNIPPER` | `t` closed bar | Breakout trigger proximity |
| `dist_to_h1_norm` / `dist_to_l1_norm` | float | `(spot_close - H1) / SNIPPER` | `t` closed bar | Exhaustion / target room |
| `ce_pe_ref_skew_ratio` | float | `(ref_ce - ref_pe) / (ref_ce + ref_pe)` | Prior session close (`VERIFIED`) | Prior-session premium imbalance |
| `days_to_expiry` | int | `expiry - session_date` (trading days) | Known pre-open | Captures gamma/theta regime |

## Feature Group B — Exact Option Pair Microstructure (Broker Verified)

| Feature | Type | Source | Causality | Notes |
|---|---|---|---|---|
| `opt_ce_ret_1`, `opt_ce_ret_3`, `opt_ce_ret_6` | float | Exact monitored CE 5m closes | `t` closed bar | Short-horizon momentum |
| `opt_pe_ret_1`, `opt_pe_ret_3`, `opt_pe_ret_6` | float | Exact monitored PE 5m closes | `t` closed bar | Opposite premium reaction |
| `opp_premium_delta_spread` | float | `abs(ce_close - pe_close)` vs tolerance (8 pts) | `t` closed bar | Core Fund Flow opposite-premium cue |
| `opt_ce_vol_zscore_20` / `opt_pe_vol_zscore_20` | float | **Option** contract broker volume only | Rolling `<= t` | Valid only for `NSE_FO\|*` (`volume_authoritative=True`) |
| `opt_range_pct_of_close` | float | `(high - low) / close` of trigger bar | `t` closed bar | Spread/whipsaw proxy |
| `quote_age_seconds` | float | Feed retrieval timestamp − broker ts | At decision `t` | Must be `<= 30s`; stale forces abstention |

## Feature Group C — Spot Price-Action & Volatility Regime (No Spot Volume!)

| Feature | Type | Source | Causality | Notes |
|---|---|---|---|---|
| `spot_atr_14_norm` | float | Spot ATR(14) / spot close | Rolling `<= t` | Intraday volatility regime |
| `spot_body_to_range_ratio` | float | `abs(close - open) / max(high - low, eps)` | `t` closed bar | Breakout conviction vs wick rejection |
| `spot_upper_wick_ratio` / `spot_lower_wick_ratio` | float | Candle wick / total range | `t` closed bar | False-breakout / sweep proxy |
| `spot_opening_range_width_norm` | float | First 30m high−low / SNIPPER | Available `>= 09:45 IST` | Expansion vs chop regime |
| `minutes_from_open_ist` | int | Elapsed minutes since `09:15 IST` | Known at `t` | Time-of-day seasonality |
| `prev_session_range_norm` | float | Prior day `(H - L) / close` | Known pre-open | Overnight regime context |

## Planned Target Labels (Phase 3 — Triple-Barrier / Causal Forward Window)

| Label | Definition | Horizon | Evaluation Metric |
|---|---|---|---|
| `y_target_before_stop` | `1` if exact option hits configured target before stop (net of slippage + brokerage), else `0` | Same session, `<= 15:15 IST` | ROC-AUC, PR-AUC, Brier score, log-loss |
| `y_false_breakout` | `1` if candidate reverses through trigger within `k` bars (`k ∈ {3, 6}`) | `15m–30m` | Precision@K, recall, calibration slope |
| `y_expected_move_pts` | Realized max favorable − adverse excursion / exit delta in option premium pts | Same session | MAE, RMSE, rank IC |
