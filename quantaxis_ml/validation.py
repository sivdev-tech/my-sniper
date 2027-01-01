"""Chronological walk-forward validation with strict purge and embargo gaps (Phase 3).

Pure Python 3.11 stdlib so tests run even without numpy/pandas/sklearn installed.
Never performs random shuffling or allows future sessions into training folds.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from typing import Dict, List, Optional, Sequence, Tuple


@dataclass(frozen=True)
class WalkForwardFold:
    """Single chronological train -> purge/embargo -> validation split by session date."""

    fold_index: int
    train_sessions: List[str]
    purged_sessions: List[str]
    val_sessions: List[str]

    def to_dict(self) -> Dict[str, object]:
        return asdict(self)


def build_walk_forward_folds(
    session_dates: Sequence[str],
    *,
    min_train_sessions: int = 20,
    val_sessions_per_fold: int = 10,
    embargo_sessions: int = 1,
    expanding: bool = True,
    window_sessions: Optional[int] = None,
) -> List[WalkForwardFold]:
    """Generate leak-free chronological walk-forward folds over unique sorted session dates."""
    unique_dates = sorted(set(session_dates))
    if len(unique_dates) < (min_train_sessions + embargo_sessions + val_sessions_per_fold):
        return []

    folds: List[WalkForwardFold] = []
    train_end = min_train_sessions
    fold_idx = 0
    while (train_end + embargo_sessions + val_sessions_per_fold) <= len(unique_dates):
        train_start = 0 if expanding or window_sessions is None else max(0, train_end - window_sessions)
        train_slice = unique_dates[train_start:train_end]
        purge_slice = unique_dates[train_end : train_end + embargo_sessions]
        val_slice = unique_dates[
            train_end + embargo_sessions : train_end + embargo_sessions + val_sessions_per_fold
        ]
        folds.append(
            WalkForwardFold(
                fold_index=fold_idx,
                train_sessions=list(train_slice),
                purged_sessions=list(purge_slice),
                val_sessions=list(val_slice),
            )
        )
        fold_idx += 1
        train_end += val_sessions_per_fold
    return folds


def compute_binary_metrics(
    y_true: Sequence[int],
    y_prob: Sequence[float],
    threshold: float = 0.5,
) -> Dict[str, Optional[float]]:
    """Compute honest classification & calibration metrics (no fabricated numbers)."""
    n = len(y_true)
    if n == 0 or n != len(y_prob):
        return {
            "n": 0.0,
            "base_rate": None,
            "accuracy": None,
            "brier_score": None,
            "log_loss": None,
            "roc_auc": None,
        }

    eps = 1e-12
    clipped = [min(1.0 - eps, max(eps, float(p))) for p in y_prob]
    ys = [1 if int(y) > 0 else 0 for y in y_true]

    base_rate = sum(ys) / n
    accuracy = sum(1 for y, p in zip(ys, clipped) if (p >= threshold) == (y == 1)) / n
    brier = sum((p - y) ** 2 for y, p in zip(ys, clipped)) / n
    logloss = -sum(y * math.log(p) + (1 - y) * math.log(1.0 - p) for y, p in zip(ys, clipped)) / n

    # Exact rank-based ROC-AUC
    pos = [p for y, p in zip(ys, clipped) if y == 1]
    neg = [p for y, p in zip(ys, clipped) if y == 0]
    roc_auc: Optional[float] = None
    if pos and neg:
        wins = 0.0
        for pp in pos:
            for np_ in neg:
                if pp > np_:
                    wins += 1.0
                elif pp == np_:
                    wins += 0.5
        roc_auc = wins / (len(pos) * len(neg))

    return {
        "n": float(n),
        "base_rate": round(base_rate, 6),
        "accuracy": round(accuracy, 6),
        "brier_score": round(brier, 6),
        "log_loss": round(logloss, 6),
        "roc_auc": round(roc_auc, 6) if roc_auc is not None else None,
    }


def validate_no_fold_leakage(folds: Sequence[WalkForwardFold]) -> Tuple[bool, str]:
    """Assert strict chronological ordering and disjoint train/purge/val sets."""
    for f in folds:
        ts, ps, vs = set(f.train_sessions), set(f.purged_sessions), set(f.val_sessions)
        if ts & vs or ts & ps or ps & vs:
            return False, f"Fold {f.fold_index} has overlapping train/purge/val sessions."
        if f.train_sessions and f.val_sessions and max(f.train_sessions) >= min(f.val_sessions):
            return False, f"Fold {f.fold_index} violates chronological order."
    return True, "All folds strictly chronological and leak-free."
