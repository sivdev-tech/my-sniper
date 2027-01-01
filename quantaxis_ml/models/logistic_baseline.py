"""Pure-Python stdlib L2 Logistic Regression baseline (Phase 3/4 CPU-first).

Safety invariant:
- Strictly refuses to train or emit probabilities whenever
  `readiness_status != SHADOW_ELIGIBLE` unless `allow_unit_test_fixture=True`
  is explicitly passed inside isolated unit tests (never persisted or promoted).
"""

from __future__ import annotations

import math
from typing import Dict, List, Optional, Sequence

from ..schemas import ModelReadinessStatus
from ..validation import compute_binary_metrics
from .base import ModelTrainingResult


def _sigmoid(z: float) -> float:
    if z >= 35.0:
        return 1.0
    if z <= -35.0:
        return 0.0
    return 1.0 / (1.0 + math.exp(-z))


class LogisticRegressionBaseline:
    """Dependency-free L2-regularized logistic regression with z-score standardization."""

    name = "logistic_regression_baseline"
    backend = "python_stdlib_cpu"

    def __init__(
        self,
        learning_rate: float = 0.05,
        l2_lambda: float = 0.1,
        epochs: int = 300,
    ) -> None:
        self.learning_rate = learning_rate
        self.l2_lambda = l2_lambda
        self.epochs = epochs
        self._feature_names: List[str] = []
        self._means: List[float] = []
        self._stds: List[float] = []
        self._weights: List[float] = []
        self._bias: float = 0.0
        self._trained: bool = False

    def is_available(self) -> bool:
        return True

    def fit(
        self,
        rows: Sequence[Dict[str, Optional[float]]],
        y_true: Sequence[int],
        feature_names: Sequence[str],
        *,
        readiness_status: ModelReadinessStatus = ModelReadinessStatus.MODEL_NOT_READY,
        allow_unit_test_fixture: bool = False,
    ) -> ModelTrainingResult:
        if readiness_status != ModelReadinessStatus.SHADOW_ELIGIBLE and not allow_unit_test_fixture:
            return ModelTrainingResult(
                model_name=self.name,
                backend=self.backend,
                status=ModelReadinessStatus.MODEL_NOT_READY,
                trained=False,
                feature_names=list(feature_names),
                train_samples=len(rows),
                metrics={},
                dependency_available=True,
                reasons=[
                    f"Training refused: readiness_status={readiness_status.value} (requires SHADOW_ELIGIBLE)."
                ],
            )

        if not rows or len(rows) != len(y_true) or not feature_names:
            return ModelTrainingResult(
                model_name=self.name,
                backend=self.backend,
                status=ModelReadinessStatus.MODEL_NOT_READY,
                trained=False,
                feature_names=list(feature_names),
                train_samples=len(rows),
                reasons=["Empty or misaligned training rows/labels/features."],
            )

        # Reject rows containing any missing/non-finite feature value rather than fabricating values.
        clean_x: List[List[float]] = []
        clean_y: List[int] = []
        for row, y in zip(rows, y_true):
            vec: List[float] = []
            valid = True
            for fname in feature_names:
                val = row.get(fname)
                if val is None or not math.isfinite(float(val)):
                    valid = False
                    break
                vec.append(float(val))
            if valid:
                clean_x.append(vec)
                clean_y.append(1 if int(y) > 0 else 0)

        n = len(clean_x)
        if n < 10 or len(set(clean_y)) < 2:
            return ModelTrainingResult(
                model_name=self.name,
                backend=self.backend,
                status=ModelReadinessStatus.MODEL_NOT_READY,
                trained=False,
                feature_names=list(feature_names),
                train_samples=n,
                reasons=["Insufficient complete rows (>=10) or single-class target after dropping nulls."],
            )

        d = len(feature_names)
        means = [sum(r[j] for r in clean_x) / n for j in range(d)]
        stds = [
            max(1e-8, math.sqrt(sum((r[j] - means[j]) ** 2 for r in clean_x) / n))
            for j in range(d)
        ]
        xs = [[(r[j] - means[j]) / stds[j] for j in range(d)] for r in clean_x]

        weights = [0.0] * d
        bias = 0.0
        for _ in range(self.epochs):
            grad_w = [0.0] * d
            grad_b = 0.0
            for xi, yi in zip(xs, clean_y):
                z = bias + sum(wj * xj for wj, xj in zip(weights, xi))
                err = _sigmoid(z) - yi
                grad_b += err
                for j in range(d):
                    grad_w[j] += err * xi[j]
            bias -= self.learning_rate * (grad_b / n)
            for j in range(d):
                weights[j] -= self.learning_rate * ((grad_w[j] / n) + (self.l2_lambda * weights[j] / n))

        self._feature_names = list(feature_names)
        self._means = means
        self._stds = stds
        self._weights = weights
        self._bias = bias
        self._trained = True

        probs = [_sigmoid(bias + sum(wj * xj for wj, xj in zip(weights, xi))) for xi in xs]
        metrics = compute_binary_metrics(clean_y, probs)
        return ModelTrainingResult(
            model_name=self.name,
            backend=self.backend,
            status=readiness_status,
            trained=True,
            feature_names=list(feature_names),
            train_samples=n,
            metrics=metrics,
            dependency_available=True,
            reasons=[] if not allow_unit_test_fixture else ["UNIT_TEST_FIXTURE_ONLY_NOT_PRODUCTION_MODEL"],
        )

    def predict_proba(self, row: Dict[str, Optional[float]]) -> Optional[float]:
        if not self._trained:
            return None
        z = self._bias
        for j, fname in enumerate(self._feature_names):
            val = row.get(fname)
            if val is None or not math.isfinite(float(val)):
                return None  # Fail closed on missing features
            z += self._weights[j] * ((float(val) - self._means[j]) / self._stds[j])
        return _sigmoid(z)
