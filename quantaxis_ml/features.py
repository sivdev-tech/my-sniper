"""Timestamp-safe, strictly causal feature engineering for QuantAxis ML (Phase 3).

Safety invariants:
- At decision timestamp `decision_ts` (epoch seconds), ONLY closed bars with
  `bar_close_time <= decision_ts` are visible. No forward-looking data is ever read.
- Index spot volume (`NSE_INDEX|*`, `BSE_INDEX|*`) is ALWAYS excluded.
- Delayed / simulated / synthetic / preview sources (`yahoo_live`, etc.) are rejected.
- Missing features remain `None` (never forward-filled from future bars or fabricated).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from math import sqrt
from typing import Dict, List, Optional, Sequence

from .schemas import CandleRow


IST = timezone(timedelta(hours=5, minutes=30))
DISALLOWED_SOURCES = ("yahoo_live", "simulated", "synthetic", "modelled", "preview", "estimated")
BAR_SECONDS_5M = 300


@dataclass(frozen=True)
class CausalFeatureVector:
    """Point-in-time feature vector for a single Fund Flow candidate timestamp."""

    candidate_id: str
    session_date: str
    decision_ts: int
    decision_ist: str
    symbol: str
    ce_instrument_key: str
    pe_instrument_key: str
    lot_size: Optional[int]
    forecast_verified: bool
    spot_volume_excluded: bool
    features: Dict[str, Optional[float]]
    exclusion_reasons: List[str]

    def to_dict(self) -> Dict[str, object]:
        return asdict(self)


def _is_authoritative_bar(bar: CandleRow) -> bool:
    src = f"{bar.data_source}:{bar.quality}".lower()
    return not any(bad in src for bad in DISALLOWED_SOURCES)


def _closed_bars_upto(bars: Sequence[CandleRow], decision_ts: int, bar_seconds: int = BAR_SECONDS_5M) -> List[CandleRow]:
    """Return authoritative bars strictly closed at or before `decision_ts`, sorted ascending."""
    eligible = [
        b
        for b in bars
        if (b.candle_time + bar_seconds) <= decision_ts and _is_authoritative_bar(b)
    ]
    eligible.sort(key=lambda b: b.candle_time)
    return eligible


def _pct_return(bars: Sequence[CandleRow], lag: int) -> Optional[float]:
    if len(bars) <= lag:
        return None
    prev = bars[-1 - lag].close
    curr = bars[-1].close
    if prev <= 0:
        return None
    return (curr - prev) / prev


def _atr(bars: Sequence[CandleRow], period: int = 14) -> Optional[float]:
    if len(bars) < period + 1:
        return None
    trs: List[float] = []
    for i in range(len(bars) - period, len(bars)):
        b = bars[i]
        prev_close = bars[i - 1].close
        tr = max(b.high - b.low, abs(b.high - prev_close), abs(b.low - prev_close))
        trs.append(tr)
    return sum(trs) / len(trs)


def _volume_zscore(bars: Sequence[CandleRow], window: int = 20) -> Optional[float]:
    """Compute option-only volume z-score. Returns None if any bar lacks authoritative volume."""
    if len(bars) < window:
        return None
    recent = bars[-window:]
    if any((not b.volume_authoritative) or b.volume is None for b in recent):
        return None
    vals = [float(b.volume) for b in recent if b.volume is not None]
    mean = sum(vals) / len(vals)
    var = sum((v - mean) ** 2 for v in vals) / len(vals)
    std = sqrt(var)
    if std <= 1e-12:
        return None
    return (vals[-1] - mean) / std


def _minutes_from_open_ist(ts: int) -> int:
    dt = datetime.fromtimestamp(ts, tz=IST)
    open_dt = dt.replace(hour=9, minute=15, second=0, microsecond=0)
    return int((dt - open_dt).total_seconds() // 60)


def build_causal_feature_vector(
    *,
    candidate_id: str,
    symbol: str,
    session_date: str,
    decision_ts: int,
    spot_bars: Sequence[CandleRow],
    ce_bars: Sequence[CandleRow],
    pe_bars: Sequence[CandleRow],
    fund_flow: Optional[float],
    snipper: Optional[float],
    h1: Optional[float],
    h2: Optional[float],
    l1: Optional[float],
    l2: Optional[float],
    ref_ce_close: Optional[float],
    ref_pe_close: Optional[float],
    lot_size: Optional[int],
    forecast_verified: bool,
    quote_age_seconds: Optional[float],
    days_to_expiry: Optional[int] = None,
    bar_seconds: int = BAR_SECONDS_5M,
) -> CausalFeatureVector:
    """Build strictly causal features using ONLY closed bars at or before `decision_ts`."""
    exclusions: List[str] = []
    if not forecast_verified:
        exclusions.append("FORECAST_NOT_VERIFIED")
    if lot_size is None or lot_size <= 1:
        exclusions.append("MISSING_CANONICAL_LOT_SIZE")

    spot_c = _closed_bars_upto(spot_bars, decision_ts, bar_seconds)
    ce_c = _closed_bars_upto(ce_bars, decision_ts, bar_seconds)
    pe_c = _closed_bars_upto(pe_bars, decision_ts, bar_seconds)

    if not spot_c:
        exclusions.append("NO_CLOSED_SPOT_BARS")
    if not ce_c or not pe_c:
        exclusions.append("NO_CLOSED_OPTION_PAIR_BARS")

    last_spot = spot_c[-1] if spot_c else None
    last_ce = ce_c[-1] if ce_c else None
    last_pe = pe_c[-1] if pe_c else None

    # Safe spot candle geometry (explicitly NO spot volume!)
    spot_close = last_spot.close if last_spot else None
    spot_range = (last_spot.high - last_spot.low) if last_spot else None
    safe_range = spot_range if (spot_range is not None and spot_range > 1e-9) else None

    spot_body_ratio = (
        abs(last_spot.close - last_spot.open) / safe_range if (last_spot and safe_range) else None
    )
    spot_upper_wick_ratio = (
        (last_spot.high - max(last_spot.open, last_spot.close)) / safe_range
        if (last_spot and safe_range)
        else None
    )
    spot_lower_wick_ratio = (
        (min(last_spot.open, last_spot.close) - last_spot.low) / safe_range
        if (last_spot and safe_range)
        else None
    )

    atr_14 = _atr(spot_c, 14)
    spot_atr_14_norm = (atr_14 / spot_close) if (atr_14 is not None and spot_close and spot_close > 0) else None

    # Opening range (first 30m = 09:15..09:45 IST, strictly only once closed!)
    or_bars = [b for b in spot_c if 0 <= _minutes_from_open_ist(b.candle_time) < 30]
    or_width_norm: Optional[float] = None
    if len(or_bars) >= 6 and snipper and snipper > 0:
        or_width_norm = (max(b.high for b in or_bars) - min(b.low for b in or_bars)) / snipper

    # Verified strategy level distances
    use_levels = forecast_verified and spot_close is not None
    valid_snipper = snipper if (snipper is not None and snipper > 0) else None

    def _dist_norm(level: Optional[float]) -> Optional[float]:
        if not use_levels or level is None or valid_snipper is None or spot_close is None:
            return None
        return (spot_close - level) / valid_snipper

    ce_pe_ref_skew = None
    if (
        forecast_verified
        and ref_ce_close is not None
        and ref_pe_close is not None
        and (ref_ce_close + ref_pe_close) > 0
    ):
        ce_pe_ref_skew = (ref_ce_close - ref_pe_close) / (ref_ce_close + ref_pe_close)

    opp_spread = abs(last_ce.close - last_pe.close) if (last_ce and last_pe) else None
    ce_range_pct = (
        (last_ce.high - last_ce.low) / last_ce.close if (last_ce and last_ce.close > 0) else None
    )
    pe_range_pct = (
        (last_pe.high - last_pe.low) / last_pe.close if (last_pe and last_pe.close > 0) else None
    )

    # Option volume z-score (ONLY authoritative NSE_FO option series, never index spot!)
    ce_vol_z = _volume_zscore(ce_c, 20)
    pe_vol_z = _volume_zscore(pe_c, 20)

    features: Dict[str, Optional[float]] = {
        "ff_distance_spot_pts": (spot_close - fund_flow) if (use_levels and fund_flow is not None and spot_close is not None) else None,
        "ff_distance_snipper_norm": _dist_norm(fund_flow),
        "snipper_value": valid_snipper if forecast_verified else None,
        "dist_to_h1_norm": _dist_norm(h1),
        "dist_to_h2_norm": _dist_norm(h2),
        "dist_to_l1_norm": _dist_norm(l1),
        "dist_to_l2_norm": _dist_norm(l2),
        "ce_pe_ref_skew_ratio": ce_pe_ref_skew,
        "days_to_expiry": float(days_to_expiry) if days_to_expiry is not None else None,
        "opt_ce_ret_1": _pct_return(ce_c, 1),
        "opt_ce_ret_3": _pct_return(ce_c, 3),
        "opt_ce_ret_6": _pct_return(ce_c, 6),
        "opt_pe_ret_1": _pct_return(pe_c, 1),
        "opt_pe_ret_3": _pct_return(pe_c, 3),
        "opt_pe_ret_6": _pct_return(pe_c, 6),
        "opp_premium_delta_spread": opp_spread,
        "opt_ce_range_pct": ce_range_pct,
        "opt_pe_range_pct": pe_range_pct,
        "opt_ce_vol_zscore_20": ce_vol_z,
        "opt_pe_vol_zscore_20": pe_vol_z,
        "spot_atr_14_norm": spot_atr_14_norm,
        "spot_body_to_range_ratio": spot_body_ratio,
        "spot_upper_wick_ratio": spot_upper_wick_ratio,
        "spot_lower_wick_ratio": spot_lower_wick_ratio,
        "spot_opening_range_width_norm": or_width_norm,
        "minutes_from_open_ist": float(_minutes_from_open_ist(decision_ts)),
        "quote_age_seconds": float(quote_age_seconds) if quote_age_seconds is not None else None,
    }

    # Explicit assertion: no spot_volume key may ever sneak into features.
    assert not any("spot_vol" in k for k in features), "spot volume feature is forbidden!"

    dt_ist = datetime.fromtimestamp(decision_ts, tz=IST).strftime("%Y-%m-%d %H:%M")
    return CausalFeatureVector(
        candidate_id=candidate_id,
        session_date=session_date,
        decision_ts=decision_ts,
        decision_ist=dt_ist,
        symbol=symbol,
        ce_instrument_key=ce_c[-1].instrument_key if ce_c else "",
        pe_instrument_key=pe_c[-1].instrument_key if pe_c else "",
        lot_size=lot_size,
        forecast_verified=forecast_verified,
        spot_volume_excluded=True,
        features=features,
        exclusion_reasons=exclusions,
    )
