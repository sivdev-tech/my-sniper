"""Model adapter interfaces and non-fabricated training result contracts."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Dict, List, Optional, Protocol, Sequence

from ..schemas import ModelReadinessStatus


@dataclass(frozen=True)
class ModelTrainingResult:
    """Structured training output. Strictly returns MODEL_NOT_READY when gated or deps missing."""

    model_name: str
    backend: str
    status: ModelReadinessStatus
    trained: bool
    feature_names: List[str]
    train_samples: int
    metrics: Dict[str, Optional[float]] = field(default_factory=dict)
    dependency_available: bool = True
    reasons: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, object]:
        return {
            **asdict(self),
            "status": self.status.value,
        }


class QuantAxisModelAdapter(Protocol):
    """Uniform CPU-first interface across Logistic Regression, Random Forest, XGBoost, LightGBM."""

    name: str
    backend: str

    def is_available(self) -> bool:
        ...

    def fit(
        self,
        rows: Sequence[Dict[str, Optional[float]]],
        y_true: Sequence[int],
        feature_names: Sequence[str],
        *,
        readiness_status: ModelReadinessStatus,
    ) -> ModelTrainingResult:
        ...

    def predict_proba(self, row: Dict[str, Optional[float]]) -> Optional[float]:
        ...
