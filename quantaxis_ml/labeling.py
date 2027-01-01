"""Causal triple-barrier / target-before-stop outcome labeling (Phase 3).

Safety rules:
- Operates strictly on forward bars AFTER `entry_ts` inside the SAME IST session
  up to `15:15 IST` auto-square-off cutoff.
- Conservative tie-breaker: if both target and stop are touched within the same
  5m bar, stop is assumed hit first (never optimistic).
- Deducts configured slippage points and per-trade round-trip brokerage converted
  into option premium points using canonical `lot_size > 1`.
- Refuses to label candidates lacking canonical lot size or authoritative broker bars.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Sequence

from .schemas import CandleRow


IST = timezone(timedelta(hours=5, minutes=30))
DISALLOWED_SOURCES = ("yahoo_live", "simulated", "synthetic", "modelled", "preview", "estimated")


@dataclass(frozen=True)
class OutcomeLabel:
    """Deterministic causal label for a single candidate entry."""

    candidate_id: str
    session_date: str
    entry_ts: int
    entry_price: float
    target_pts: float
    stop_pts: float
    lot_size: int
    y_target_before_stop: Optional[int]  # 1 = target hit first, 0 = stop/cutoff
    y_false_breakout: Optional[int]  # 1 = reversed below stop within breakout_bars
    y_expected_move_pts: Optional[float]  # net option premium delta after costs
    exit_reason: str  # "TARGET" | "STOP" | "AMBIGUOUS_BAR_STOP" | "EOD_CUTOFF" | "UNLABELABLE"
    exit_ts: Optional[int]
    exit_price: Optional[float]
    cost_pts_round_trip: Optional[float]
    bars_held: int
    rejection_reason: Optional[str] = None

    def to_dict(self) -> Dict[str, object]:
        return asdict(self)


def _is_authoritative(bar: CandleRow) -> bool:
    src = f"{bar.data_source}:{bar.quality}".lower()
    return not any(bad in src for bad in DISALLOWED_SOURCES)


def _is_before_or_at_cutoff(ts: int, session_date: str, cutoff_hour: int = 15, cutoff_minute: int = 15) -> bool:
    dt = datetime.fromtimestamp(ts, tz=IST)
    if dt.strftime("%Y-%m-%d") != session_date:
        return False
    return (dt.hour, dt.minute) <= (cutoff_hour, cutoff_minute)


def label_option_candidate(
    *,
    candidate_id: str,
    session_date: str,
    entry_ts: int,
    entry_price: float,
    target_pts: float,
    stop_pts: float,
    lot_size: Optional[int],
    option_bars: Sequence[CandleRow],
    slippage_pts_per_side: float = 1.0,
    brokerage_round_trip_rs: float = 60.0,
    false_breakout_bars: int = 3,
    cutoff_hour: int = 15,
    cutoff_minute: int = 15,
) -> OutcomeLabel:
    """Compute conservative, net-of-cost outcome labels strictly from future same-session bars."""
    def _reject(reason: str) -> OutcomeLabel:
        return OutcomeLabel(
            candidate_id=candidate_id,
            session_date=session_date,
            entry_ts=entry_ts,
            entry_price=entry_price,
            target_pts=target_pts,
            stop_pts=stop_pts,
            lot_size=int(lot_size or 0),
            y_target_before_stop=None,
            y_false_breakout=None,
            y_expected_move_pts=None,
            exit_reason="UNLABELABLE",
            exit_ts=None,
            exit_price=None,
            cost_pts_round_trip=None,
            bars_held=0,
            rejection_reason=reason,
        )

    if lot_size is None or not isinstance(lot_size, int) or lot_size <= 1:
        return _reject("MISSING_CANONICAL_LOT_SIZE")
    if entry_price <= 0 or target_pts <= 0 or stop_pts <= 0:
        return _reject("INVALID_PRICE_OR_BARRIER")

    future_bars: List[CandleRow] = sorted(
        [
            b
            for b in option_bars
            if b.candle_time > entry_ts
            and _is_before_or_at_cutoff(b.candle_time, session_date, cutoff_hour, cutoff_minute)
            and _is_authoritative(b)
        ],
        key=lambda b: b.candle_time,
    )
    if not future_bars:
        return _reject("NO_FUTURE_SAME_SESSION_BARS")

    cost_pts = (2.0 * max(0.0, slippage_pts_per_side)) + (max(0.0, brokerage_round_trip_rs) / lot_size)
    target_level = entry_price + target_pts
    stop_level = entry_price - stop_pts

    exit_reason = "EOD_CUTOFF"
    exit_bar = future_bars[-1]
    exit_price = exit_bar.close
    bars_held = len(future_bars)
    y_target = 0
    false_bo = 0

    for idx, bar in enumerate(future_bars, start=1):
        hit_stop = bar.low <= stop_level
        hit_target = bar.high >= target_level
        if idx <= false_breakout_bars and hit_stop:
            false_bo = 1
        if hit_stop and hit_target:
            # Conservative tie-breaker: stop wins inside same bar.
            exit_reason = "AMBIGUOUS_BAR_STOP"
            exit_bar = bar
            exit_price = stop_level
            bars_held = idx
            y_target = 0
            break
        if hit_stop:
            exit_reason = "STOP"
            exit_bar = bar
            exit_price = stop_level
            bars_held = idx
            y_target = 0
            break
        if hit_target:
            exit_reason = "TARGET"
            exit_bar = bar
            exit_price = target_level
            bars_held = idx
            y_target = 1
            break

    net_move_pts = round((exit_price - entry_price) - cost_pts, 4)
    return OutcomeLabel(
        candidate_id=candidate_id,
        session_date=session_date,
        entry_ts=entry_ts,
        entry_price=round(entry_price, 4),
        target_pts=round(target_pts, 4),
        stop_pts=round(stop_pts, 4),
        lot_size=lot_size,
        y_target_before_stop=y_target,
        y_false_breakout=false_bo,
        y_expected_move_pts=net_move_pts,
        exit_reason=exit_reason,
        exit_ts=exit_bar.candle_time,
        exit_price=round(exit_price, 4),
        cost_pts_round_trip=round(cost_pts, 4),
        bars_held=bars_held,
        rejection_reason=None,
    )
