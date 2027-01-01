"""CPU-only optional adapters for Random Forest, XGBoost, and LightGBM.

Never installs packages automatically. Checks presence with `importlib.util.find_spec`
and fails closed with `MODEL_NOT_READY` + `DEPENDENCY_MISSING` when absent or gated.
"""

from __future__ import annotations

import importlib.util
from typing import Dict, List, Optional, Sequence

from ..schemas import ModelReadinessStatus
from .base import ModelTrainingResult


class _OptionalTabularAdapter:
    """Shared safe gating wrapper for optional CPU tree ensembles."""

    name: str = ""
    backend: str = ""
    required_package: str = ""

    def __init__(self, params: Optional[Dict[str, object]] = None) -> None:
        self.params = dict(params or {})
        self._estimator: object = None
        self._feature_names: List[str] = []

    def is_available(self) -> bool:
        return importlib.util.find_spec(self.required_package) is not None and (
            importlib.util.find_spec("numpy") is not None
        )

    def _build_estimator(self) -> object:
        raise NotImplementedError

    def fit(
        self,
        rows: Sequence[Dict[str, Optional[float]]],
        y_true: Sequence[int],
        feature_names: Sequence[str],
        *,
        readiness_status: ModelReadinessStatus = ModelReadinessStatus.MODEL_NOT_READY,
    ) -> ModelTrainingResult:
        if not self.is_available():
            return ModelTrainingResult(
                model_name=self.name,
                backend=self.backend,
                status=ModelReadinessStatus.MODEL_NOT_READY,
                trained=False,
                feature_names=list(feature_names),
                train_samples=len(rows),
                dependency_available=False,
                reasons=[
                    f"DEPENDENCY_MISSING: '{self.required_package}' (and numpy) not installed. "
                    "Install locally via quantaxis_ml/requirements-optional.txt."
                ],
            )
        if readiness_status != ModelReadinessStatus.SHADOW_ELIGIBLE:
            return ModelTrainingResult(
                model_name=self.name,
                backend=self.backend,
                status=ModelReadinessStatus.MODEL_NOT_READY,
                trained=False,
                feature_names=list(feature_names),
                train_samples=len(rows),
                dependency_available=True,
                reasons=[
                    f"Training refused: readiness_status={readiness_status.value} (requires SHADOW_ELIGIBLE)."
                ],
            )

        import numpy as np  # type: ignore

        clean_x = []
        clean_y = []
        for row, y in zip(rows, y_true):
            vals = [row.get(f) for f in feature_names]
            if any(v is None for v in vals):
                continue
            clean_x.append([float(v) for v in vals])  # type: ignore[arg-type]
            clean_y.append(1 if int(y) > 0 else 0)

        if len(clean_x) < 20 or len(set(clean_y)) < 2:
            return ModelTrainingResult(
                model_name=self.name,
                backend=self.backend,
                status=ModelReadinessStatus.MODEL_NOT_READY,
                trained=False,
                feature_names=list(feature_names),
                train_samples=len(clean_x),
                dependency_available=True,
                reasons=["Insufficient complete rows or single-class target."],
            )

        x_arr = np.asarray(clean_x, dtype=np.float32)
        y_arr = np.asarray(clean_y, dtype=np.int32)
        est = self._build_estimator()
        est.fit(x_arr, y_arr)  # type: ignore[attr-defined]
        self._estimator = est
        self._feature_names = list(feature_names)
        return ModelTrainingResult(
            model_name=self.name,
            backend=self.backend,
            status=readiness_status,
            trained=True,
            feature_names=list(feature_names),
            train_samples=len(clean_x),
            dependency_available=True,
            reasons=[],
        )

    def predict_proba(self, row: Dict[str, Optional[float]]) -> Optional[float]:
        if self._estimator is None:
            return None
        import numpy as np  # type: ignore

        vals = [row.get(f) for f in self._feature_names]
        if any(v is None for v in vals):
            return None
        x_arr = np.asarray([[float(v) for v in vals]], dtype=np.float32)  # type: ignore[arg-type]
        probs = self._estimator.predict_proba(x_arr)  # type: ignore[attr-defined]
        return float(probs[0][1])


class RandomForestAdapter(_OptionalTabularAdapter):
    name = "random_forest_cpu"
    backend = "scikit-learn"
    required_package = "sklearn"

    def _build_estimator(self) -> object:
        from sklearn.ensemble import RandomForestClassifier  # type: ignore

        defaults = {
            "n_estimators": 200,
            "max_depth": 6,
            "min_samples_leaf": 15,
            "n_jobs": 2,
            "random_state": 42,
        }
        defaults.update(self.params)
        return RandomForestClassifier(**defaults)


class XGBoostAdapter(_OptionalTabularAdapter):
    name = "xgboost_cpu_hist"
    backend = "xgboost"
    required_package = "xgboost"

    def _build_estimator(self) -> object:
        from xgboost import XGBClassifier  # type: ignore

        defaults = {
            "n_estimators": 150,
            "max_depth": 4,
            "learning_rate": 0.05,
            "subsample": 0.8,
            "colsample_bytree": 0.8,
            "tree_method": "hist",
            "device": "cpu",
            "n_jobs": 2,
            "eval_metric": "logloss",
            "random_state": 42,
        }
        defaults.update(self.params)
        return XGBClassifier(**defaults)


class LightGBMAdapter(_OptionalTabularAdapter):
    name = "lightgbm_cpu"
    backend = "lightgbm"
    required_package = "lightgbm"

    def _build_estimator(self) -> object:
        from lightgbm import LGBMClassifier  # type: ignore

        defaults = {
            "n_estimators": 150,
            "max_depth": 4,
            "num_leaves": 15,
            "learning_rate": 0.05,
            "min_child_samples": 20,
            "n_jobs": 2,
            "random_state": 42,
            "verbose": -1,
        }
        defaults.update(self.params)
        return LGBMClassifier(**defaults)


def list_model_adapter_statuses() -> List[Dict[str, object]]:
    """Return honest availability inventory for all supported CPU-first model adapters."""
    from .logistic_baseline import LogisticRegressionBaseline

    adapters = [
        LogisticRegressionBaseline(),
        RandomForestAdapter(),
        XGBoostAdapter(),
        LightGBMAdapter(),
    ]
    return [
        {
            "name": a.name,
            "backend": a.backend,
            "available": a.is_available(),
            "status": ModelReadinessStatus.MODEL_NOT_READY.value,
            "note": "No validated production model trained or promoted.",
        }
        for a in adapters
    ]
